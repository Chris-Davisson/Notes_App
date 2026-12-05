import { deflateRawSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { Access } from '../access';
import { findSelfSourceRoot, inspectSelfStatus, synthesizeArchitectureCanvas } from '../self-host';
import { createWritePath, NO_HOOKS } from '.';

let dir: string;
let access: Access;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'inspect-'));
  access = await Access.create({ registryFile: join(dir, 'reg.json'), caseInsensitive: false });
  await access.open(dir);
});

afterEach(async () => {
  access.close();
  await rm(dir, { recursive: true, force: true });
});

function makeStoredZip(name: string, text: string): Uint8Array {
  const enc = new TextEncoder();
  const nb = enc.encode(name);
  const raw = enc.encode(text);
  const comp = new Uint8Array(deflateRawSync(raw));

  const local = new Uint8Array(30 + nb.length + comp.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(18, comp.length, true);
  lv.setUint32(22, raw.length, true);
  lv.setUint16(26, nb.length, true);
  local.set(nb, 30);
  local.set(comp, 30 + nb.length);

  const cd = new Uint8Array(46 + nb.length);
  const cv = new DataView(cd.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, comp.length, true);
  cv.setUint32(24, raw.length, true);
  cv.setUint16(28, nb.length, true);
  cv.setUint32(42, 0, true);
  cd.set(nb, 46);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, cd.length, true);
  ev.setUint32(16, local.length, true);

  const out = new Uint8Array(local.length + cd.length + eocd.length);
  out.set(local, 0);
  out.set(cd, local.length);
  out.set(eocd, local.length + cd.length);
  return out;
}

describe('write-path binary, archive, SQLite, and self-host inspection', () => {
  it('reads bounded byte slices, inspects ZIP/DOCX containers, and queries SQLite read-only', async () => {
    const wp = createWritePath({
      access,
      watcher: { expectSelfChange: () => {} },
      hooks: NO_HOOKS,
      trash: async () => {},
      textSizeLimitBytes: 1024 * 1024,
      renameRetryCount: 1,
      renameRetryBackoffMs: 1,
      caseInsensitive: false,
    });

    // 1. Byte slice reads
    await writeFile(join(dir, 'sample.bin'), new Uint8Array([10, 20, 30, 40, 50, 60]));
    const slice = await wp.readBytes('sample.bin' as WsPath, 2, 3);
    expect(slice.ok).toBe(true);
    if (slice.ok) {
      expect(Array.from(slice.bytes)).toEqual([30, 40, 50]);
      expect(slice.totalSize).toBe(6);
    }

    // 2. Archive + DOCX inspection
    const docx = makeStoredZip(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Hello from DOCX</w:t></w:r></w:p></w:body></w:document>',
    );
    await writeFile(join(dir, 'doc.docx'), docx);
    const arch = await wp.inspectArchive('doc.docx' as WsPath);
    expect(arch.ok).toBe(true);
    if (arch.ok) {
      expect(arch.archive.totalEntries).toBe(1);
      expect(arch.office?.type).toBe('document');
      if (arch.office?.type === 'document') expect(arch.office.markdown).toContain('Hello from DOCX');
    }

    const entry = await wp.readArchiveEntry('doc.docx' as WsPath, 'word/document.xml');
    expect(entry.ok && entry.kind === 'text' && entry.text?.includes('Hello from DOCX')).toBe(true);

    // 3. SQLite inspection and read-only enforcement
    const dbPath = join(dir, 'notes.sqlite');
    const seedDb = new DatabaseSync(dbPath);
    seedDb.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT NOT NULL); INSERT INTO items (title) VALUES ('First'), ('Second');");
    seedDb.close();

    const meta = await wp.inspectSqlite('notes.sqlite' as WsPath);
    expect(meta.ok).toBe(true);
    if (meta.ok) {
      expect(meta.tables).toHaveLength(1);
      expect(meta.tables[0]).toMatchObject({ name: 'items', rowCount: 2 });
    }

    const rows = await wp.querySqlite('notes.sqlite' as WsPath, 'SELECT id, title FROM items ORDER BY id', 50);
    expect(rows.ok).toBe(true);
    if (rows.ok) {
      expect(rows.columns).toEqual(['id', 'title']);
      expect(rows.rows).toEqual([
        ['1', 'First'],
        ['2', 'Second'],
      ]);
    }

    const denied = await wp.querySqlite('notes.sqlite' as WsPath, 'DROP TABLE items', 50);
    expect(denied).toMatchObject({ ok: false, reason: 'denied' });
  });

  it('discovers Notes App self-source root and synthesizes a valid live architecture .canvas', async () => {
    const repoRoot = resolve(process.cwd());
    const found = findSelfSourceRoot([join(repoRoot, 'src', 'main')]);
    expect(found).toBe(repoRoot);

    const status = await inspectSelfStatus(found, found, true);
    expect(status.available).toBe(true);
    expect(status.isSelfWorkspace).toBe(true);
    expect(status.blockCount).toBeGreaterThanOrEqual(30);
    expect(status.themeCount).toBe(6);

    const canvasJson = await synthesizeArchitectureCanvas(repoRoot);
    const parsed = JSON.parse(canvasJson) as { nodes: { id: string; type: string }[]; edges: unknown[] };
    expect(parsed.nodes.some((n) => n.id === 'block-write-path')).toBe(true);
    expect(parsed.nodes.some((n) => n.id === 'block-whiteboard-view')).toBe(true);
    expect(parsed.edges.length).toBeGreaterThan(10);
  });
});
