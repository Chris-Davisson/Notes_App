import type { Bundle, BundleFile } from '../../contracts/context-bundler';
import type { LinkedTask } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../config';

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).byteLength;

/** Build a preview entirely from the captured selection. The source and task
 * are independent excerpts. Neither follows links or reads a whole document. */
export function taskBundle(
  input: { source: WsPath; excerpt: string; task: LinkedTask; unsaved: boolean },
  exclude: WsPath[],
): Bundle {
  const { source, excerpt, task, unsaved } = input;
  const files: BundleFile[] = [];
  const sections: string[] = [];
  if (!exclude.includes(task.board)) {
    const card = `- [${task.checked ? 'x' : ' '}] ${task.title}`;
    sections.push(`## Task in \`${task.board}\` · ${task.lane}\n\n${card}`);
    files.push({ path: task.board, role: 'start', bytes: bytes(card), cut: true, unsaved: false });
  }
  if (!exclude.includes(source) && excerpt) {
    sections.push(`## Source excerpt from \`${source}\`${unsaved ? ' (unsaved)' : ''}\n\n${excerpt}`);
    files.push({ path: source, role: 'start', bytes: bytes(excerpt), cut: true, unsaved });
  }
  const text = sections.join('\n\n');
  const size = bytes(text);
  return {
    text, files, bytes: size, overBudget: size > behavior('bundleMaxBytes'),
    estimatedTokens: Math.ceil(text.length / 4), leftOut: [], skipped: [], relationships: 0, cards: 0,
  };
}
