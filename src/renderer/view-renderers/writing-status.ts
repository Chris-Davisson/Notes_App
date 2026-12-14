import { behavior } from '../../shared/config';
import type { ThemeEngine } from '../theme-engine';
import TokenWorker from './token-count.worker?worker';
import './writing-status.css';

let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, (count: number) => void>();

function counter() {
  if (!worker) {
    worker = new TokenWorker();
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
  let enabled = engine?.settings()?.showTokenCount !== false;
  const cancel = () => {
    window.clearTimeout(timer);
    pending.delete(id);
    tokens.textContent = '';
  };
  const recount = () => {
    cancel();
    if (!enabled) return;
    timer = window.setTimeout(() => {
      id = ++sequence;
      pending.set(id, (n) => { tokens.textContent = ' · ' + number.format(n) + (n === 1 ? ' token' : ' tokens'); });
      counter().postMessage({ id, parts: read() });
    }, behavior('tokenCountDebounceMs'));
  };
  const stop = engine?.subscribe(() => {
    const next = engine.settings()?.showTokenCount !== false;
    if (next === enabled) return;
    enabled = next;
    recount();
  });
  let wasSelected = false;
  return {
    render(total: number, selection: number | null, line: number, col: number, changed: boolean) {
      label.data = selection === null ? words(total) : words(selection) + ' selected';
      size.title = selection === null ? 'Estimated word count' : words(total) + ' in this file';
      cursor.textContent = 'Ln ' + number.format(line) + ', Col ' + number.format(col);
      dom.title = cursor.textContent;
      if (changed || wasSelected || selection !== null) recount();
      wasSelected = selection !== null;
    },
    destroy() { stop?.(); cancel(); },
  };
}
