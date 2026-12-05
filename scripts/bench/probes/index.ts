import type { Probe } from '../probe';
import { coldStart } from './cold-start';
import { externalChangeVisible } from './external-change';
import { idleCpu } from './idle-cpu';
import { openNote } from './open-note';
import { boardMemory } from './board-memory';
import { enterCardMonaco } from './enter-card-monaco';
import { panZoom } from './pan-zoom';
import { enterCardRich } from './enter-card-rich';
import { keystrokeToPaint } from './keystroke-to-paint';
import { indexOnOpen, searchFirstResults } from './search';

/** Registered probes. Rows without one report "not yet measured". */
export const PROBES: Probe[] = [coldStart, openNote, keystrokeToPaint, externalChangeVisible, idleCpu, panZoom, enterCardRich, boardMemory, enterCardMonaco, searchFirstResults, indexOnOpen];
