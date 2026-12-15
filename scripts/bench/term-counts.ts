import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { noteBody, rng } from './generate';
import { BENCH_SPEC } from './spec';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { termCounts } from '../../src/main/text-index/query';

type Counts = [Record<string, number>, number];
const root = 'native/term-counts';
const binary = root + '/target/release/notes-term-counts' + (process.platform === 'win32' ? '.exe' : '');
const fixtures: [string, Counts][] = JSON.parse(readFileSync(root + '/fixtures.json', 'utf8'));
function reference(text: string): Counts {
  const { counts, length } = termCounts(text);
  return [Object.fromEntries(counts), length];
}

function native(docs: string[]): [Counts[], number] {
  return JSON.parse(execFileSync(binary, {
    input: JSON.stringify(docs), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  }));
}

for (const [text, expected] of fixtures) assert.deepEqual(reference(text), expected);
const corpus = readdirSync('fixtures/md-corpus').filter((f) => f.endsWith('.md')).sort()
  .map((f) => readFileSync('fixtures/md-corpus/' + f, 'utf8'));
const cases = [...fixtures.map(([s]) => s), ...corpus];
for (const ch of ['a', 'é', '𐐀', '界']) {
  for (let i = 30; i <= 66; i++) cases.push(ch.repeat(i) + ' End');
}
let seed = 113;
const alphabet = Array.from('aZ_19½\n\r!éè\u0301İ Ελληνικά 中文 Кириллица 🐋 𐐀 हिन्दी カタカナ');
for (let i = 0; i < 1000; i++) {
  cases.push(Array.from({ length: 128 }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return alphabet[seed % alphabet.length];
  }).join(''));
}
type Reply = [Counts[], number];
const start = performance.now();
const child = spawn(binary, ['--worker'], { stdio: ['pipe', 'pipe', 'inherit'] });
const closed = once(child, 'close');
const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
child.stdin.on('error', () => child.kill());

async function response() {
  const timeout = setTimeout(() => child.kill(), 30_000);
  try {
    const line = await lines.next();
    assert.ok(!line.done, 'Rust worker stopped before returning a reply');
    return JSON.parse(line.value);
  } finally {
    clearTimeout(timeout);
  }
}

async function persistent(docs: string[]): Promise<Reply> {
  child.stdin.write(JSON.stringify(docs) + '\n');
  const reply = await response();
  assert.ok(Array.isArray(reply), reply.error);
  return reply as Reply;
}

// Include the conversion back to the Map that SearchIndex.set consumes.
function unpack([results, compute]: Reply) {
  return { counts: results.map(([terms, length]) => ({ counts: new Map(Object.entries(terms)), length })), compute };
}

async function benchmark(label: string, docs: string[], rounds: number) {
  const samples = { typescript: [] as number[], oneShot: [] as number[], persistent: [] as number[], workerCompute: [] as number[] };
  const baseline = docs.map(termCounts);
  // Rotate order to avoid consistently charging the same variant for GC.
  for (let i = -3; i < rounds; i++) {
    for (let j = 0; j < 3; j++) {
      const variant = (i + j + 3) % 3;
      const before = performance.now();
      const result = variant === 0 ? { counts: docs.map(termCounts), compute: 0 }
        : unpack(variant === 1 ? native(docs) : await persistent(docs));
      const elapsed = performance.now() - before;
      assert.deepEqual(result.counts, baseline);
      if (i < 0) continue;
      if (variant === 0) samples.typescript.push(elapsed);
      else if (variant === 1) samples.oneShot.push(elapsed);
      else {
        samples.persistent.push(elapsed);
        samples.workerCompute.push(result.compute);
      }
    }
  }
  console.log(`${label}: ${docs.length} docs / ${Buffer.byteLength(docs.join(''))} bytes, ${rounds} samples (median / p95 ms)`);
  for (const [key, values] of Object.entries(samples)) {
    values.sort((a, b) => a - b);
    console.log(key, values[Math.floor(rounds / 2)]!.toFixed(3), values[Math.ceil(0.95 * rounds) - 1]!.toFixed(3));
  }
}

try {
  assert.deepEqual(await response(), { version: 1 });
  console.log('Worker startup ms', (performance.now() - start).toFixed(3));
  const expected = cases.map(reference);
  assert.deepEqual(native(cases)[0], expected);
  assert.deepEqual((await persistent(cases))[0], expected);
  console.log(`Verified both modes on ${cases.length} cases (Node ${process.version}, Unicode ${process.versions.unicode}).`);
  const random = rng(BENCH_SPEC.seed);
  const notes = Array.from({ length: 256 }, (_, i) => {
    const band = BENCH_SPEC.notes.sizeBands[i < 230 ? 0 : i < 253 ? 1 : 2];
    return noteBody(random, `Notes/${i}.md`, random.int(band.min, band.max), ['A.md', 'Notes/B.md'], random.chance(BENCH_SPEC.notes.nonAsciiShare));
  });
  const batch = corpus.join('\n');
  const single = readFileSync('fixtures/md-corpus/github-readme.md', 'utf8');
  await benchmark('Single note', [single], 99);
  await benchmark('Small batch', notes.slice(0, 16), 51);
  await benchmark('Repeated corpus', Array<string>(Math.ceil(4 * 1024 * 1024 / Buffer.byteLength(batch))).fill(batch), 21);
  await benchmark('Mixed workspace', notes, 21);
  // An alternating stream checks that earlier requests never leak into later results.
  for (let i = 0; i < 100; i++) {
    const edit = single + '\nRevision ' + i;
    assert.deepEqual((await persistent([edit]))[0], [reference(edit)]);
  }
  child.stdin.end();
  assert.equal((await closed)[0], 0);
} finally {
  if (child.exitCode === null) child.kill();
}
