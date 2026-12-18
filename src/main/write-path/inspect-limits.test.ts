import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type InspectLimits, runInspection } from './inspect-core';
import { workerInspector } from './inspect';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'inspect-limits-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const limits: InspectLimits = { fileBytes: 1 << 20, expandedBytes: 64 * 1024, archiveEntries: 3, sqliteCount: 5 };

/** A ZIP of deflated entries, sizes stated honestly unless `claim` says otherwise. */
function zip(entries: { name: string; data: Uint8Array; claim?: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data, claim } of entries) {
    const nameBytes = enc.encode(name);
    const comp = new Uint8Array(deflateRawSync(data));
    const local = new Uint8Array(30 + nameBytes.length + comp.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, claim ?? data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(comp, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, claim ?? data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe('inspection limits', () => {
  it('refuses files over the size limit and stops a gzip bomb at the expansion limit', async () => {
    const big = join(dir, 'big.zip');
    await writeFile(big, new Uint8Array(limits.fileBytes + 1));
    expect(await runInspection({ kind: 'inspectArchive', absolute: big, name: 'big.zip', entryMaxBytes: 1024 }, limits))
      .toMatchObject({ ok: false, reason: 'tooLarge' });

    const bomb = join(dir, 'bomb.tgz');
    await writeFile(bomb, gzipSync(new Uint8Array(10 * 1024 * 1024)));
    expect(await runInspection({ kind: 'inspectArchive', absolute: bomb, name: 'bomb.tgz', entryMaxBytes: 1024 }, limits))
      .toMatchObject({ ok: false, reason: 'tooLarge', message: expect.stringMatching(/expands to more than/) });
    expect(await runInspection({ kind: 'readArchiveEntry', absolute: bomb, name: 'bomb.tgz', entryPath: 'bomb.tar', maxBytes: 1024 }, limits))
      .toMatchObject({ ok: false, reason: 'tooLarge' });

    // A valid gzip expanding past half the budget (48 KB of 64 KB) must not be gunzipped twice in readArchiveEntry.
    const mediumText = 'a'.repeat(48 * 1024);
    const medium = join(dir, 'medium.txt.gz');
    await writeFile(medium, gzipSync(mediumText));
    expect(await runInspection({ kind: 'readArchiveEntry', absolute: medium, name: 'medium.txt.gz', entryPath: 'medium.txt', maxBytes: limits.expandedBytes }, limits))
      .toMatchObject({ ok: true, kind: 'text', text: mediumText });
  });

  it('lists at most the entry limit, keeps the true total, and will not inflate an entry that lies about its size', async () => {
    const small = new TextEncoder().encode('hello');
    const file = join(dir, 'many.zip');
    await writeFile(file, zip([
      ...['a', 'b', 'c', 'd', 'e'].map((name) => ({ name: `${name}.txt`, data: small })),
      { name: 'liar.bin', data: new Uint8Array(1024 * 1024), claim: 10 },
    ]));
    const listed = await runInspection({ kind: 'inspectArchive', absolute: file, name: 'many.zip', entryMaxBytes: 1024 }, limits);
    expect(listed.ok && listed.archive.entries.length).toBe(3);
    expect(listed.ok && listed.archive.totalEntries).toBe(6);
    expect(await runInspection({ kind: 'readArchiveEntry', absolute: file, name: 'many.zip', entryPath: 'a.txt', maxBytes: 1024 }, limits))
      .toMatchObject({ ok: true, kind: 'text', text: 'hello' });
    expect(await runInspection({ kind: 'readArchiveEntry', absolute: file, name: 'many.zip', entryPath: 'liar.bin', maxBytes: 1024 }, limits))
      .toMatchObject({ ok: false, reason: 'tooLarge' });
  });

  it('enforces the same file limit for SQLite previews and queries, including the exact boundary', async () => {
    const absolute = join(dir, 'boundary.sqlite');
    const db = new DatabaseSync(absolute);
    db.exec('CREATE TABLE notes (id INTEGER)');
    db.close();
    const { size } = await stat(absolute);
    for (const request of [
      { kind: 'inspectSqlite', absolute },
      { kind: 'querySqlite', absolute, sql: 'SELECT * FROM notes', maxRows: 5 },
    ] as const) {
      expect(await runInspection(request, { ...limits, fileBytes: size - 1 })).toMatchObject({ ok: false, reason: 'tooLarge' });
      expect(await runInspection(request, { ...limits, fileBytes: size })).toMatchObject({ ok: true });
    }
  });

  it('counts SQLite rows only up to the limit and stops reading query rows at the cap', async () => {
    const file = join(dir, 'data.sqlite');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE t (n INTEGER); CREATE TABLE few (n INTEGER); INSERT INTO few VALUES (1), (2);');
    const insert = db.prepare('INSERT INTO t VALUES (?)');
    for (let i = 0; i < 50; i++) insert.run(i);
    db.close();
    const inspected = await runInspection({ kind: 'inspectSqlite', absolute: file }, limits);
    expect(inspected.ok && inspected.tables.map(({ name, rowCount, rowCountCapped }) => ({ name, rowCount, rowCountCapped }))).toEqual([
      { name: 'few', rowCount: 2, rowCountCapped: undefined },
      { name: 't', rowCount: 5, rowCountCapped: true },
    ]);
    const queried = await runInspection({ kind: 'querySqlite', absolute: file, sql: 'SELECT n FROM t ORDER BY n', maxRows: 4 }, limits);
    expect(queried).toMatchObject({ ok: true, columns: ['n'], rows: [['0'], ['1'], ['2'], ['3']], truncated: true });
    expect(await runInspection({ kind: 'inspectSqlite', absolute: join(dir, 'missing.sqlite') }, limits)).toMatchObject({ ok: false });
  });

  it('stops a worker that runs too long or exits without answering, and passes a reply through', async () => {
    const script = async (name: string, body: string) => {
      const path = join(dir, name);
      await writeFile(path, body);
      return path;
    };
    const settings = () => ({ timeoutMs: 300, memoryMb: 64, limits });
    const hang = workerInspector(await script('hang.cjs', 'setInterval(() => {}, 1000);'), settings);
    const started = Date.now();
    expect(await hang({ kind: 'pdfPages', absolute: 'x' })).toMatchObject({ ok: false, reason: 'tooLarge', message: expect.stringMatching(/took longer/) });
    expect(Date.now() - started).toBeLessThan(5000);

    const quit = workerInspector(await script('quit.cjs', 'process.exit(3);'), settings);
    expect(await quit({ kind: 'pdfPages', absolute: 'x' })).toMatchObject({ ok: false, reason: 'error' });

    const reply = workerInspector(await script('reply.cjs',
      "const { parentPort, workerData } = require('node:worker_threads'); parentPort.postMessage({ ok: true, pages: [{ width: workerData.limits.archiveEntries, height: 1 }] });"), settings);
    expect(await reply({ kind: 'pdfPages', absolute: 'x' })).toEqual({ ok: true, pages: [{ width: 3, height: 1 }] });

    // Concurrency cap serializes bursty requests rather than spawning all workers at once.
    const logPath = join(dir, 'order.log');
    const queued = workerInspector(await script('serial.cjs', `
      const fs = require('node:fs');
      const { parentPort, workerData } = require('node:worker_threads');
      const id = workerData.request.absolute;
      fs.appendFileSync(${JSON.stringify(logPath)}, 'start:' + id + '\\n');
      setTimeout(() => {
        fs.appendFileSync(${JSON.stringify(logPath)}, 'end:' + id + '\\n');
        parentPort.postMessage({ ok: true, pages: [] });
      }, 40);
    `), () => ({ timeoutMs: 2000, memoryMb: 64, maxConcurrent: 1, limits }));
    const replies = await Promise.all([
      queued({ kind: 'pdfPages', absolute: '1' }),
      queued({ kind: 'pdfPages', absolute: '2' }),
      queued({ kind: 'pdfPages', absolute: '3' }),
    ]);
    expect(replies.every((r) => r.ok)).toBe(true);
    const { readFile } = await import('node:fs/promises');
    const lines = (await readFile(logPath, 'utf8')).trim().split('\n');
    expect(lines).toEqual(['start:1', 'end:1', 'start:2', 'end:2', 'start:3', 'end:3']);
  });
});
