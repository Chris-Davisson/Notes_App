/** CodeMirror uses LF offsets internally even when its output uses CRLF. */
export function footnoteInsertion(source: string, at: number, note: string, nl: string) {
  const used = new Set(source.match(/\[\^\d+\]/g));
  let number = 1;
  while (used.has('[^' + number + ']')) number++;
  const marker = '[^' + number + ']';
  const tail = source.slice(at);
  const gap = /(?:\r?\n){2}$/.test(tail) ? '' : tail.endsWith('\n') ? nl : nl + nl;
  const definition = gap + marker + ': ' + note.trim().replace(/\r?\n/g, nl + '    ') + nl;
  return { marker, definition };
}
