import { fileKindOf } from './file-kind';
import { isSafeFileName } from './workspace-path';

export function agentPath(path: string) {
  return path.length <= 1024 && path.split('/').every((part) => !part.startsWith('.') && isSafeFileName(part));
}

export function agentDocument(path: string) {
  return agentPath(path) && ['note', 'page', 'board', 'kanban'].includes(fileKindOf(path));
}
