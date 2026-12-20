import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { SyncAction, SyncDirection, SyncStatus } from '../../contracts/sync';
import { isSafeFileName, wsPathFromAbsolute } from '../../shared/workspace-path';
import { moveAside, readJsonFile, reportDamaged } from '../app-data';
import { statOrNull } from '../fs-stat';
import type { WritePath } from '../write-path';
import { cloudWriter, diskFolder, manifest, marker, type Folder } from './folder';
import { addresses, listen, newKey, parseCode, peer } from './network';
import { answerProbes, locateMain } from './discovery';
import { reconcile } from './reconcile';

interface Options {
  root: string;
  cloned?: State;
  file: string;
  writer: WritePath;
  trash(path: string): Promise<void>;
  changed(status: SyncStatus): void;
  copy(code: string): void;
}

type Connection =
  | { mode: 'host'; address: string; port: number; key: string; paused?: boolean }
  | { mode: 'pair'; code: string }
  | { mode: 'cloud'; folder: string; cloudId: string };

interface State {
  root: string;
  id: string;
  connection: Connection;
  entries: [string, string][];
  last?: number;
  direction?: SyncDirection;
  changes?: SyncStatus['changes'];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** A saved profile with every field restore, status and sync read; anything else is treated as damaged. */
function validState(v: unknown): v is State {
  if (!isRecord(v) || !isText(v.root) || !isText(v.id) || !isRecord(v.connection)) return false;
  if (!Array.isArray(v.entries) || !v.entries.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && typeof e[1] === 'string')) return false;
  const c = v.connection;
  switch (c.mode) {
    case 'host':
      return isText(c.address) && typeof c.port === 'number' && Number.isInteger(c.port) && isText(c.key) && (c.paused === undefined || typeof c.paused === 'boolean');
    case 'pair':
      return isText(c.code);
    case 'cloud':
      return isText(c.folder) && isText(c.cloudId);
    default:
      return false;
  }
}

async function mark(root: string, kind: 'workspace' | 'cloud') {
  const id = randomUUID();
  await writeFile(join(root, marker), JSON.stringify({ version: 1, id, kind }), { flag: 'wx' });
  return id;
}

async function markerId(root: string, kind: 'workspace' | 'cloud' = 'workspace') {
  const path = join(root, marker);
  const stat = await statOrNull(path);
  if (!stat?.isFile() || stat.size > 1024 || (await realpath(root)).normalize('NFC') !== root.normalize('NFC')) {
    throw new Error('Sync folder unavailable. Check the folder and its .notes-sync.json marker.');
  }
  const data = JSON.parse(await readFile(path, 'utf8'));
  if (data?.kind !== kind) throw new Error(kind === 'cloud' ? 'Choose the cloud copy created by Notes App.' : 'Invalid workspace sync marker.');
  if (data?.version !== 1 || typeof data.id !== 'string' || !data.id) throw new Error('Invalid sync folder.');
  return data.id as string;
}

function separate(a: string, b: string) {
  if (wsPathFromAbsolute(a, b, true) !== null || wsPathFromAbsolute(b, a, true) !== null) {
    throw new Error('Choose separate folders. The workspace, app profile and cloud copy cannot contain one another.');
  }
}

/** The remote supplies a display name only. The native picker grants the parent,
 * and an exclusive mkdir prevents an unrelated existing folder from being linked. */
export async function cloneSource(source: { code: string } | { folder: string }) {
  let connection: Connection;
  let remote: Folder;
  let name: string;
  if ('code' in source) {
    const client = peer(source.code.trim(), new AbortController().signal);
    name = await client.name();
    connection = { mode: 'pair', code: source.code.trim() };
    remote = client;
  } else {
    const folder = await realpath(source.folder);
    const cloudId = await markerId(folder, 'cloud');
    name = basename(folder);
    connection = { mode: 'cloud', folder, cloudId };
    remote = cloudFolder(folder, cloudId, async () => { throw new Error('Clone is read-only.'); }, () => {});
  }
  if (!isSafeFileName(name) || name.startsWith('.')) throw new Error('Choose a workspace with a portable, visible folder name.');

  return {
    name,
    async download(parent: string, profile: string): Promise<State> {
      const root = join(await realpath(parent), name);
      separate(profile, root);
      if (connection.mode === 'cloud') separate(connection.folder, root);
      for (let dir = dirname(root); dir !== dirname(dir); dir = dirname(dir)) {
        if (await statOrNull(join(dir, marker))) throw new Error('Choose a destination outside any synced workspace.');
      }
      if (await statOrNull(root)) throw new Error(`“${name}” already exists. Choose another parent folder.`);
      const entries = [...await remote.list()].sort(([a], [b]) => a.length - b.length);
      await mkdir(root);
      // Only copy into the new directory. Never list or upload the parent's files.
      const local = diskFolder(root, cloudWriter(root, async () => { throw new Error('Cannot delete while cloning.'); }), async () => {});
      try {
        for (const [path, revision] of entries) {
          const bytes = revision === 'dir' ? undefined : await remote.read(path, revision);
          await local.apply(path, null, revision, bytes);
        }
        const id = await mark(root, 'workspace');
        return { root, id, connection, entries, last: Date.now(), changes: { pulled: entries.length, pushed: 0, conflicts: [] } };
      } catch (cause) {
        throw new Error(`Clone interrupted. A partial copy remains in ${root}. ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
    },
  };
}

export type Clone = Awaited<ReturnType<typeof cloneSource>>;

function cloudFolder(folder: string, cloudId: string, trash: Options['trash'], active: () => void) {
  return diskFolder(folder, cloudWriter(folder, trash), async () => {
    active();
    if (await markerId(folder, 'cloud') !== cloudId) throw new Error('The selected cloud copy has changed. Check your cloud folder.');
    active();
  });
}

export function createSync({ root, file, cloned, writer, trash, changed, copy }: Options) {
  let state: State | undefined;
  let server: Awaited<ReturnType<typeof listen>> | undefined;
  let responder: Awaited<ReturnType<typeof answerProbes>>;
  let remote: Folder | undefined;
  let closed = false;
  let busy = false;
  let error: string | undefined;
  let pending: Promise<void> = Promise.resolve();
  let controller = new AbortController();
  const profile = dirname(dirname(file));

  function active() {
    if (closed || controller.signal.aborted) throw new Error('Sync stopped.');
  }

  const local = diskFolder(root, writer, async () => {
    active();
    if (state?.root !== root || await markerId(root) !== state.id) throw new Error('Workspace sync marker changed. Disconnect and set up sync again.');
    active();
  });

  function status(): SyncStatus {
    const connection = state?.connection;
    const destination = connection?.mode === 'cloud' ? connection.folder :
      connection?.mode === 'host' ? connection.address : connection?.code.split(':')[1];
    const available = addresses().map(item => item.address);
    const moved = server && connection?.mode === 'host' && !available.includes(connection.address);
    return {
      mode: connection?.mode ?? 'off', destination, busy,
      error: moved ? 'The listening address is unavailable. Pause listening, then start again on the current network.' : error,
      listening: !!server, discovery: !!responder, direction: state?.direction,
      addresses: available,
      last: state?.last, changes: state?.changes,
    };
  }

  async function save(next: State) {
    const tmp = file + '.' + randomUUID();
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(tmp, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
    await rename(tmp, file);
    state = next;
  }

  async function host(connection: Extract<Connection, { mode: 'host' }>) {
    if (!addresses().some(item => item.address === connection.address)) throw new Error('Choose a current private network address and start listening again.');
    server = await listen(local, connection.address, connection.port, connection.key, () => {
      if (!closed && state) {
        state.last = Date.now();
        changed(status());
      }
    }, basename(root));
    connection.port = server.port;
    const socket = await answerProbes(connection.address, server.port, connection.key);
    responder = socket;
    socket?.once('error', () => {
      if (responder !== socket) return;
      socket.close();
      responder = undefined;
      if (!closed) changed(status());
    });
  }

  async function run(direction: SyncDirection = 'now', setup = false) {
    if (!state) return;
    active();
    let { connection } = state;
    if (state.root !== root || await markerId(root) !== state.id) throw new Error('Workspace sync marker changed. Disconnect and set up sync again.');
    if (connection.mode === 'host') {
      if (!server && !connection.paused) await host(connection);
      return;
    }
    if (connection.mode === 'cloud') {
      const { folder, cloudId } = connection;
      separate(root, folder);
      separate(profile, folder);
      remote ??= cloudFolder(folder, cloudId, trash, active);
    } else {
      const code = setup ? connection.code : await locateMain(connection.code, controller.signal);
      connection = { mode: 'pair', code };
      remote = peer(code, controller.signal);
    }
    const { baseline, ...changes } = await reconcile(local, remote, manifest(state.entries), direction);
    active();
    const entries = [...baseline];
    await save({ ...state, connection, entries, last: Date.now(), changes, direction });
  }

  async function start(action: SyncAction, picked?: string) {
    if (state) throw new Error('Disconnect this workspace first.');
    separate(profile, root);
    if (await statOrNull(join(root, marker))) throw new Error('This folder already has a .notes-sync.json marker. Use another workspace or move the old marker aside.');
    let connection: Connection;
    if (action.kind === 'host') {
      connection = { mode: 'host', address: action.address, port: 0, key: newKey() };
      await host(connection);
    } else if (action.kind === 'pair') {
      parseCode(action.code);
      connection = { mode: 'pair', code: action.code.trim() };
      remote = peer(connection.code, controller.signal);
      // Verify the invitation before remembering anything or sending local content.
      await remote.list();
    } else if ((action.kind === 'createCloud' || action.kind === 'joinCloud') && picked) {
      const parent = await realpath(picked);
      if (!(await lstat(parent)).isDirectory()) throw new Error('Choose a folder.');
      const create = action.kind === 'createCloud';
      const folder = create ? join(parent, basename(root)) : parent;
      separate(root, folder);
      separate(profile, folder);
      if (create) {
        if (await statOrNull(folder)) throw new Error('A folder with this name already exists. Join that copy or choose a different location.');
        await mkdir(folder);
      }
      const cloudId = create ? await mark(folder, 'cloud') : await markerId(folder, 'cloud');
      connection = { mode: 'cloud', folder, cloudId };
    } else throw new Error('Unknown sync option.');
    active();
    const id = await mark(root, 'workspace');
    try {
      await save({ root, id, connection, entries: [] });
    } catch (cause) {
      if (await markerId(root) === id) await unlink(join(root, marker));
      throw cause;
    }
    await run('now', true);
  }

  async function stop() {
    controller.abort();
    responder?.close();
    responder = undefined;
    await server?.close();
    server = undefined;
    remote = undefined;
    controller = new AbortController();
  }

  async function execute(action: SyncAction | { kind: 'restore' }, picked?: string) {
    switch (action.kind) {
      case 'restore':
        if (cloned) {
          if (cloned.root !== root || await markerId(root) !== cloned.id) throw new Error('The cloned folder changed before opening.');
          await save(cloned);
          cloned = undefined;
          return;
        }
        {
          const loaded = await readJsonFile<unknown>(file);
          if (loaded.state === 'missing') return;
          if (loaded.state !== 'ok' || !validState(loaded.value)) {
            reportDamaged({ file, backup: loaded.state === 'corrupt' ? loaded.backup : await moveAside(file) });
            return;
          }
          state = loaded.value;
        }
        separate(profile, root);
        // A host waits for explicit requests. Clients never contact a peer or
        // inspect the cloud copy just because this workspace was opened.
        if (state.connection.mode === 'host') await run();
        return;
      case 'pause':
        if (state?.connection.mode !== 'host') throw new Error('Only the main computer can pause listening.');
        await stop();
        await save({ ...state, connection: { ...state.connection, paused: true } });
        return;
      case 'listen': {
        if (state?.connection.mode !== 'host' || server) throw new Error('Pause listening before changing networks.');
        if (state.root !== root || await markerId(root) !== state.id) throw new Error('Workspace sync marker changed. Disconnect and set up sync again.');
        const connection = { ...state.connection, address: action.address, paused: false };
        await host(connection);
        try {
          await save({ ...state, connection });
        } catch (cause) {
          await stop();
          throw cause;
        }
        return;
      }
      case 'pull':
      case 'push':
        if (state?.connection.mode !== 'pair') throw new Error('Use a paired workspace to pull or push.');
        return run(action.kind);
      case 'now': return run();
      case 'copyCode':
        if (!server || status().error) throw new Error('Start listening on the current network first.');
        copy(server.code);
        return;
      case 'disconnect':
        await stop();
        if (state) {
          if (await markerId(root).catch(() => null) === state.id) await unlink(join(root, marker));
          await unlink(file);
          state = undefined;
        }
        return;
      default: return start(action, picked);
    }
  }

  async function action(input: SyncAction | { kind: 'restore' }, picked?: string) {
    if (closed) throw new Error('Workspace session has ended.');
    if (busy) {
      if (input.kind !== 'disconnect') throw new Error('Sync in progress.');
      controller.abort();
      await pending;
    }
    error = undefined;
    busy = true;
    if (input.kind !== 'restore') changed(status());
    pending = execute(input, picked).catch(async cause => {
      error = cause instanceof Error ? cause.message : String(cause);
      if (!state) await stop();
    }).finally(() => {
      busy = false;
      if (closed) return;
      changed(status());
    });
    await pending;
    return status();
  }

  return {
    status,
    restore: () => action({ kind: 'restore' }),
    action: (input: SyncAction, picked?: string) => {
      if ((input.kind as string) === 'restore') throw new Error('Invalid sync action.');
      return action(input, picked);
    },
    async close() {
      closed = true;
      controller.abort();
      await pending;
      await stop();
    },
  };
}
