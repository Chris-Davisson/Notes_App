import { join } from 'node:path';
import { generateBench } from './bench/generate';

const root = join(process.cwd(), 'bench', 'workspace');
const started = Date.now();
const result = generateBench(root);
console.log(`bench → ${root}: ${result.files} files, ${result.notes} notes, ${(result.mediaBytes / 1048576).toFixed(1)} MB media in ${Date.now() - started} ms`);
