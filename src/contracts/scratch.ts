export const scratchLifetime = 14 * 86_400_000;

export interface ScratchDraft {
  id: string;
  body: string;
  margin: string;
  marginScroll: number;
  marginStart: number;
  marginEnd: number;
  original: { kind: 'pristine' | 'typed' } | { kind: 'captured'; text: string };
  activity: number;
  anchor: number;
  head: number;
  scroll: number;
}

export interface ScratchPage {
  draft: ScratchDraft;
  width: number;
  lease: string;
  recent: { id: string; preview: string; activity: number }[];
}

export interface ScratchInvoke {
  'scratch:leave': { args: [session: string, lease: string]; result: void };
  'scratch:open': { args: [session: string, switchTo?: { lease: string; id: string | null }]; result: ScratchPage };
  'scratch:save': { args: [session: string, page: Omit<ScratchPage, 'recent'>, revision: number]; result: void };
}
