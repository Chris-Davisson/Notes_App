import { shows } from '../../contracts/theme-engine';
import { behavior } from '../../shared/config';
import type { ThemeEngine } from '../theme-engine';
import TokenWorker from './token-count.worker?worker';
import './writing-status.css';

let worker: Worker | undefined;
let sequence = 0;
let consumers = 0;
let idle: number | undefined;

// Keep the tokenizer warm across tab switches, then release its tables.
function counting(enabled: boolean) {
  consumers += enabled ? 1 : -1;
  window.clearTimeout(idle);
  if (!consumers && worker) idle = window.setTimeout(() => {
    worker?.terminate();
    worker = undefined;
    pending.clear();
  }, behavior('tokenWorkerIdleMs'));
}

const pending = new Map<number, (count: number) => void>();

function counter() {
  if (!worker) {
    worker = new TokenWorker();
    worker.onerror = () => {
      worker?.terminate();
      worker = undefined;
      pending.clear();
    };
    worker.onmessage = ({ data }: MessageEvent<{ id: number; count: number }>) => {
      pending.get(data.id)?.(data.count);
      pending.delete(data.id);
    };
  }
  return worker;
}

const number = new Intl.NumberFormat();
const words = (n: number) => number.format(n) + (n === 1 ? ' word' : ' words');

export function writingStatus(dom: HTMLElement, engine: ThemeEngine | null, read: () => string[]) {
  dom.className = 'writing-status';
  dom.dataset.testid = 'writing-status';
  const size = document.createElement('span');
  const tokens = document.createElement('bdi');
  tokens.title = 'Tokens using o200k_base';
  const cursor = document.createElement('span');
  dom.replaceChildren(size, cursor);
  const label = document.createTextNode('');
  size.append(label, tokens);
  let timer: number | undefined;
  let id = 0;
  // Settings → Display → Interface: words, tokens and Ln/Col each switch off; with all three off the footer goes.
  const flags = () => {
    const s = engine?.settings();
    return { words: shows(s, 'showWordCount'), tokens: shows(s, 'showTokenCount'), cursor: shows(s, 'showCursorPosition') };
  };
  let shown = flags();
  if (shown.tokens) counting(true);
  const apply = () => {
    size.hidden = !shown.words && !shown.tokens;
    cursor.hidden = !shown.cursor;
    dom.hidden = !shown.words && !shown.tokens && !shown.cursor;
  };
  const cancel = () => {
    window.clearTimeout(timer);
    pending.delete(id);
    tokens.textContent = '';
  };
  const recount = () => {
    cancel();
    if (!shown.tokens) return;
    timer = window.setTimeout(() => {
      id = ++sequence;
      pending.set(id, (n) => { tokens.textContent = (shown.words ? ' · ' : '') + number.format(n) + (n === 1 ? ' token' : ' tokens'); });
      counter().postMessage({ id, parts: read() });
    }, behavior('tokenCountDebounceMs'));
  };
  let last: { total: number; selection: number | null } = { total: 0, selection: null };
  const showWords = () => {
    label.data = !shown.words ? '' : last.selection === null ? words(last.total) : words(last.selection) + ' selected';
  };
  const stop = engine?.subscribe(() => {
    const next = flags();
    if (next.words === shown.words && next.tokens === shown.tokens && next.cursor === shown.cursor) return;
    if (next.tokens !== shown.tokens) counting(next.tokens);
    shown = next;
    apply();
    showWords();
    recount();
  });
  apply();
  let wasSelected = false;
  return {
    render(total: number, selection: number | null, line: number, col: number, changed: boolean) {
      last = { total, selection };
      showWords();
      size.title = selection === null ? 'Estimated word count' : words(total) + ' in this file';
      cursor.textContent = 'Ln ' + number.format(line) + ', Col ' + number.format(col);
      dom.title = cursor.textContent;
      if (changed || wasSelected || selection !== null) recount();
      wasSelected = selection !== null;
    },
    destroy() {
      stop?.();
      cancel();
      if (shown.tokens) counting(false);
    },
  };
}
