/**
 * `config/behavior.json#watcherIgnoreGlobs` matching, shared by the scanner and
 * the watcher. A pattern matches any single path segment (`node_modules`,
 * `dist-*`), so it applies at every depth. `*` matches any run of characters
 * within a segment.
 */
export type IgnoreMatcher = (workspacePath: string) => boolean;

export function createIgnoreMatcher(patterns: readonly string[]): IgnoreMatcher {
  const regexes = patterns.map((p) => new RegExp(`^${p.split('*').map(escape).join('[^/]*')}$`));
  return (workspacePath) => workspacePath.split('/').some((segment) => regexes.some((r) => r.test(segment)));
}

function escape(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/** The same patterns as `@parcel/watcher` globs, so ignored folders are never watched. */
export function toWatcherGlobs(patterns: readonly string[]): string[] {
  return patterns.flatMap((p) => [`**/${p}`, `**/${p}/**`]);
}

/** Name prefix of write-path's temp files. The watcher and scanner never report them. */
export const WRITE_TEMP_PREFIX = '.notesapp-tmp-';

export function isWriteTemp(name: string): boolean {
  return name.startsWith(WRITE_TEMP_PREFIX);
}
