/** PDFs, archives and SQLite files are read in their own worker, under limits: prove the built (or packaged) worker answers. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';

export async function checkInspection(page, workspace) {
  const db = new DatabaseSync(join(workspace, 'Inspect.sqlite'));
  db.exec("CREATE TABLE notes (title TEXT); INSERT INTO notes VALUES ('one'), ('two');");
  db.close();
  await writeFile(join(workspace, 'Inspect.txt.gz'), gzipSync('Packed text'));
  // A small gzip that would expand far past inspectExpandedLimitBytes.
  await writeFile(join(workspace, 'Bomb.tgz'), gzipSync(Buffer.alloc(300 * 1024 * 1024)));
  const results = await page.evaluate(async () => ({
    tables: await window.notesApi.invoke('fs:inspectSqlite', 'Inspect.sqlite'),
    query: await window.notesApi.invoke('fs:querySqlite', 'Inspect.sqlite', 'SELECT title FROM notes ORDER BY title', 1),
    archive: await window.notesApi.invoke('fs:inspectArchive', 'Inspect.txt.gz'),
    entry: await window.notesApi.invoke('fs:readArchiveEntry', 'Inspect.txt.gz', 'Inspect.txt'),
    bomb: await window.notesApi.invoke('fs:inspectArchive', 'Bomb.tgz'),
  }));
  assert.deepEqual(results.tables.ok && results.tables.tables.map((t) => [t.name, t.rowCount]), [['notes', 2]]);
  assert.deepEqual(results.query.ok && [results.query.rows, results.query.truncated], [[['one']], true]);
  assert.equal(results.archive.ok && results.archive.archive.format, 'gzip');
  assert.equal(results.entry.ok && results.entry.text, 'Packed text');
  assert.equal(results.bomb.ok, false);
  assert.equal(results.bomb.reason, 'tooLarge');
}
