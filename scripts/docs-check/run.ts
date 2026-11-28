import { fileURLToPath } from 'node:url';
import { checkDocs } from './check';

/** `npm run docs:check`: prints each finding as `file:line message`; exit code 1 when there are any. */
const root = fileURLToPath(new URL('../..', import.meta.url));
const findings = checkDocs(root);
for (const f of findings) console.log(`${f.file}${f.line ? `:${f.line}` : ''}  ${f.message}`);
console.log(findings.length ? `docs:check: ${findings.length} finding${findings.length === 1 ? '' : 's'}` : 'docs:check: ok');
process.exit(findings.length ? 1 : 0);
