import type { MdBridge } from '../../contracts';
import { extractLinks } from './links';
import { load, open, save } from './session';
import { loadText, saveText } from './text';

export { schema, schemaSpec, textSchema, textSchemaSpec } from './schema';
export { semanticGate, detectEol } from './session';
export { compareMdast } from './compare';
export { parseMarkdown } from './parse';
export { isRelativeTarget } from './links';

/** The md-bridge block (`src/contracts/md-bridge.ts`). */
export const mdBridge: MdBridge = { load, open, save, loadText, saveText, extractLinks };
