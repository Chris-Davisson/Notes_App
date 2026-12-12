import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { AddTaskRequest, AddTaskResult, LinkedTask } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { isSafeFileName, wsBasename, wsDirname, wsJoin } from '../../shared/workspace-path';
import { isTaskBoard, TASK_BOARD } from '../../shared/kanban-format/tasks';
import { parseKanban } from '../../shared/kanban-format';
import { api } from '../ipc';
import type { TaskSource } from '../view-renderers/task-source';
import './task-prompt.css';

interface Props {
  source: TaskSource;
  sessionId: string;
  preferred?: WsPath;
  buffers: BufferStore;
  exists(path: WsPath): boolean;
  onAdded(result: Extract<AddTaskResult, { ok: true }>): void;
  onOpen(task: LinkedTask): void;
  onClose(): void;
}

interface Destination {
  board: WsPath | '';
  version: AddTaskRequest['version'];
  lanes: { title: string; complete: boolean; count: number; limit?: number }[];
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function TaskPrompt({ source, sessionId, preferred, buffers, exists, onAdded, onOpen, onClose }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(() => source.excerpt.trim().replace(/^[-*+]\s+\[[ xX]\]\s+/, '').replace(/\s+/g, ' '));
  const [boards, setBoards] = useState<WsPath[]>([]);
  const [tasks, setTasks] = useState<LinkedTask[]>([]);
  const [selected, setSelected] = useState<WsPath | '' | null>(null);
  const [name, setName] = useState('Tasks');
  const [destination, setDestination] = useState<Destination | null>(null);
  const [lane, setLane] = useState(0);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const folder = wsDirname(source.path);
  const stem = name.trim().replace(/\.kanban$/i, '');
  const board = selected || (stem && isSafeFileName(stem + '.kanban') ? wsJoin(folder, stem + '.kanban') : null);
  const list = destination?.lanes[lane];
  const warning = !selected && selected !== null && (!board ? 'Enter a valid board name.' : exists(board) ? 'This file already exists. Choose it above or use another name.' : '');
  const ready = destination && destination.board === selected && list && !list.complete && board && !warning && title.trim();

  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    input.current?.select();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    let live = true;
    void api.invoke('refs:tasks', source.path, sessionId).then(({ boards, tasks }) => {
      if (!live) return;
      setBoards(boards);
      setTasks(tasks);
      const last = preferred && boards.includes(preferred) ? preferred : undefined;
      setSelected((current) => current && boards.includes(current) ? current : last ?? boards.find((p) => wsDirname(p) === folder) ?? boards[0] ?? '');
    }, (error: unknown) => { if (live) setError(message(error)); });
    return () => { live = false; };
  }, [source.path, sessionId, folder, preferred, retry]);

  useEffect(() => {
    let live = true;
    setDestination(null);
    if (selected === null) return;
    const read = async () => {
      let version: Destination['version'] = null;
      let text = TASK_BOARD;
      if (selected) {
        const result = await api.invoke('fs:readText', selected, sessionId);
        if (!result.ok || result.content.readOnly || !result.content.contentHash || !isTaskBoard(selected, result.content.text)) {
          throw new Error('Could not load this board. Choose another or create a new one.');
        }
        text = result.content.text;
        version = { hash: result.content.contentHash, mtimeMs: result.content.mtimeMs };
      }
      if (!live) return;
      const lanes = parseKanban(text).lanes.map((l) => ({
        title: l.title, complete: l.complete, count: l.cards.length, ...(l.wipLimit ? { limit: l.wipLimit } : {}),
      }));
      const first = lanes.findIndex((l) => !l.complete);
      if (first < 0) throw new Error('This board needs an open list. Choose another board or create a new one.');
      setLane(first);
      setDestination({ board: selected, version, lanes });
    };
    void read().catch((error: unknown) => { if (live) setError(message(error)); });
    return () => { live = false; };
  }, [sessionId, selected, retry]);

  const submit = async () => {
    if (!ready || !board || !destination || saving) return;
    if (buffers.unsavedPaths().includes(board)) {
      setError('Save the open board or resolve its conflict before adding a task.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const result = await api.invoke('ops:addTask', { source: source.path, anchor: source.anchor, board, lane, title: title.trim(), version: destination.version }, sessionId);
      if (!result.ok) {
        setError(result.message ?? (result.reason === 'conflict' ? 'The board changed. Reload it and choose the list again.' : 'Could not save this task.'));
        return;
      }
      onAdded(result);
    } catch (error) {
      setError(message(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={modal} className="task-prompt" aria-labelledby="task-heading" data-testid="task-prompt"
      onCancel={(e) => { e.preventDefault(); if (!saving) onClose(); }}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h2 id="task-heading">Make a linked task</h2>
        <div className="task-prompt__source">
          <span title={source.path}>{wsBasename(source.path)}</span>
          {source.anchor.kind === 'line' ? 'Line ' + source.anchor.line : source.anchor.kind === 'node' ? 'Page column' : 'Page'}
          {buffers.unsavedPaths().includes(source.path) && ' · Unsaved edits'}
        </div>
        <label>Task
          <input ref={input} data-testid="task-title" placeholder="What needs to happen?" value={title} disabled={saving} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="task-prompt__destination">
          <label>Board
            <select data-testid="task-board" disabled={saving || selected === null} value={selected ?? ''}
              onChange={(e) => { setSelected(e.target.value as WsPath | ''); setError(''); }}>
              {boards.map((p) => <option key={p} value={p}>{p}</option>)}
              <option value="">{selected === null ? 'Finding boards…' : '+ New board'}</option>
            </select>
          </label>
          <label>List
            <select data-testid="task-lane" disabled={!destination || saving} value={lane} onChange={(e) => setLane(Number(e.target.value))}>
              {destination?.lanes.map((l, i) => <option key={i} disabled={l.complete} value={i}>{l.title || 'Untitled'}{l.complete ? ' (completed)' : ''}</option>)}
            </select>
          </label>
        </div>
        {selected === '' && <label>New board name
          <input value={name} data-testid="task-board-name" disabled={saving} onChange={(e) => setName(e.target.value)} />
          <small>{board}</small>
        </label>}
        {list?.limit && list.count >= list.limit && <p role="status">This list has reached its limit of {list.limit} tasks.</p>}
        <p>The board stores the task and links back here. Your note stays unchanged.</p>
        {(warning || error) && <div role="alert">{warning || error} {error && <button type="button" className="app-shell__link" onClick={() => {
          setError(''); setRetry((n) => n + 1);
        }}>Reload boards</button>}</div>}
        <div className="move-prompt__actions">
          <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button className="is-primary" type="submit" data-testid="task-submit" disabled={!ready || saving}>{saving ? 'Adding…' : 'Add task'}</button>
        </div>
      </form>
      {tasks.length > 0 && <section aria-label="Linked tasks">
        <h3>Linked tasks <span>{tasks.length}</span></h3>
        {tasks.map((task) => <button type="button" key={task.board + ':' + task.line} disabled={saving} data-testid="linked-task" onClick={() => onOpen(task)}>
          <span aria-label={task.checked ? 'Done' : 'Open'}>{task.checked ? '✓' : '○'}</span>
          <span>{task.title}<small>{task.board} · {task.lane}</small></span>
          <span aria-hidden>↗</span>
        </button>)}
      </section>}
    </dialog>
  );
}
