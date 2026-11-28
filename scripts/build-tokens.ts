import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getConfig } from '../src/shared/config';
import { compileTokens } from '../src/shared/tokens/compile';

const out = join(process.cwd(), 'src', 'renderer', 'generated', 'tokens.css');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, compileTokens(getConfig().tokens));
console.log(`tokens → ${out}`);
