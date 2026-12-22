import { z } from 'zod';

/** Schemas for config/*.json (VISION §1, "Nothing visual or tunable is hardcoded"). */

const ms = z.number().int().nonnegative();
const bytes = z.number().int().nonnegative();
const count = z.number().int().positive();
const cardSize = z.object({ width: z.number().positive(), height: z.number().positive() }).strict();

export const behaviorSchema = z
  .object({
    autosaveDebounceMs: ms,
    tokenCountDebounceMs: ms,
    tokenWorkerIdleMs: ms,
    richSaveDebounceMs: ms,
    closeFlushTimeoutMs: ms,
    windowStateDebounceMs: ms,
    rendererReloadWindowMs: ms,
    indexRestartLimit: count,
    indexRestartBackoffMs: ms,
    indexStableResetMs: ms,
    watcherRestartLimit: count,
    watcherRestartBackoffMs: ms,
    watcherStableResetMs: ms,
    diagnosticsLogLimitBytes: bytes,
    syncTimeoutMs: count,
    llmTimeoutMs: count,
    syncDiscoveryMs: count,
    syncFileLimitBytes: count,
    updateCheckTimeoutMs: ms,
    textSizeLimitBytes: bytes,
    watcherIgnoreGlobs: z.array(z.string().min(1)),
    renameRetryCount: count,
    renameRetryBackoffMs: ms,
    conflictFatigueCount: count,
    conflictFatigueWindowMs: ms,
    externalReviewLimit: count,
    externalReviewGroupMs: ms,
    conflictQuietMs: ms,
    editorHistoryMaxBytes: count,
    operationHistoryMaxBytes: count,
    historyMaxBytes: count,
    trashUndoMaxBytes: count,
    tombstoneWindowMs: ms,
    tombstoneMinBytes: bytes,
    largeFileHashEdgeBytes: bytes,
    cullingMarginPx: z.number().nonnegative(),
    lowDetailZoom: z.number().positive().max(1),
    /** Below this zoom, live cards (pages, PDFs, video, YouTube) render placeholders (Phase 5 decision 27). */
    liveCardZoom: z.number().positive().max(1),
    canvasMinZoom: z.number().positive().max(1),
    canvasMaxZoom: z.number().min(1),
    dragThresholdPx: z.number().nonnegative(),
    newCardSize: cardSize,
    /** A new outline shape or block on a board. */
    newShapeSize: cardSize,
    /** A new sticky note on a board. */
    newStickySize: cardSize,
    minCardSize: cardSize,
    bundleMaxBytes: bytes,
    cardPreviewBytes: bytes,
    cardUpgradesPerFrame: count,
    /** A board with fewer cards than this keeps detail further out: the detail zooms scale by cards / budget, the culling margin by its inverse. */
    detailCardBudget: count,
    minPaneSizePx: z.number().nonnegative(),
    /** A tree double-click within this of its first click undoes that click's tab replace (Phase 3 decision 1). */
    treeDoubleClickMs: ms,
    svgFrameMs: count.min(100).max(60000),
    readingPlacePollMs: ms,
    readingPageFrameMs: ms,
    readingPagePauseMs: ms,
    codeCopyFeedbackMs: ms,
    /** Narrowest and widest the sidebar can be dragged; main's area keeps `minPaneSizePx` too. */
    sidebarWidthRange: z.tuple([z.number().positive(), z.number().positive()]),
    fontScaleRange: z.tuple([z.number().positive(), z.number().positive()]),
    /** Command id → default binding (src/contracts/command-palette.ts). */
    keymap: z.record(z.string().min(1), z.string().min(1)),
    /** Quiet time after a Live Web page's files change before it reloads (Phase 5 decision 6). */
    webReloadDebounceMs: ms,
    /** The terminal's shell; empty: PowerShell on Windows, the login shell elsewhere (Phase 7 decision 3). */
    terminalShell: z.string(),
    /** Most shells running at once; another Start is refused (Phase 7 decision 5). */
    terminalMaxSessions: count,
    /** Lines a terminal keeps above the screen. */
    terminalScrollback: count,
    /** Bytes read per chunk in the universal binary/hex inspector. */
    binaryChunkBytes: bytes,
    /** Largest uncompressed entry previewed inline from an archive or Office container. */
    archivePreviewLimitBytes: bytes,
    archiveEntryLimit: count,
    inspectFileLimitBytes: bytes,
    inspectExpandedLimitBytes: bytes,
    inspectTimeoutMs: ms,
    inspectMemoryLimitMb: count,
    inspectMaxConcurrent: count,
    /** Default row limit returned per SQLite table or read-only query preview. */
    sqliteMaxRows: count,
    sqliteCountLimit: count,
    /** Screen-pixel snap distance for smart alignment guides on boards. */
    canvasSnapPx: z.number().nonnegative(),
    /** World-unit offset applied when duplicating or pasting board cards. */
    canvasCloneOffsetPx: z.number().positive(),
    /** Camera animation duration when stepping between frames in Canvas Presentation Mode. */
    presentationStepMs: ms,
    /** Default width in CSS px for a new click-anywhere text column on a Notebook `.page`. */
    pageColumnWidthPx: z.number().positive(),
  })
  .strict();

const limit = z
  .object({ min: z.number().optional(), max: z.number().optional() })
  .strict()
  .refine((l) => l.min !== undefined || l.max !== undefined, 'A limit needs min or max');

export const BUDGET_ROWS = [
  'coldStart',
  'openNote',
  'keystrokeToPaint',
  'panZoom',
  'enterCardRich',
  'enterCardMonaco',
  'externalChangeVisible',
  'searchFirstResults',
  'indexOnOpen',
  'idleCpu',
  'boardMemory',
] as const;
export type BudgetRow = (typeof BUDGET_ROWS)[number];

const budgetRowSchema = z
  .object({
    description: z.string().min(1),
    /** Metric name → limit. Metric names are units: ms, fps, frameMs, cpuPercent, bytes. */
    limits: z
      .partialRecord(z.enum(['ms', 'fps', 'frameMs', 'cpuPercent', 'bytes']), limit)
      .refine((l) => Object.keys(l).length > 0, 'A row needs at least one limit'),
  })
  .strict();

export const budgetsSchema = z
  .object(Object.fromEntries(BUDGET_ROWS.map((r) => [r, budgetRowSchema])) as Record<BudgetRow, typeof budgetRowSchema>)
  .strict();

const tokenValue = z.union([z.string().min(1), z.number()]);
const tokenGroup = z.record(z.string().regex(/^[a-z0-9-]+$/), tokenValue);
const tokenSection = z.record(z.string().regex(/^[a-z0-9-]+$/), tokenGroup);

export const tokensSchema = z
  .object({
    defaultTheme: z.string().min(1),
    /** Theme-independent tokens: font, size, space, radius, shadow, z, motion. */
    base: tokenSection,
    /** Per-theme overrides; every theme must define the same keys as the default theme. */
    themes: z.record(z.string().regex(/^[a-z0-9-]+$/), tokenSection),
  })
  .strict()
  .superRefine((t, ctx) => {
    const def = t.themes[t.defaultTheme];
    if (!def) {
      ctx.addIssue({ code: 'custom', message: `defaultTheme "${t.defaultTheme}" is not in themes` });
      return;
    }
    const keys = (s: Record<string, Record<string, unknown>>) =>
      Object.entries(s).flatMap(([g, vals]) => Object.keys(vals).map((k) => `${g}.${k}`)).sort().join(',');
    const expected = keys(def);
    for (const [name, theme] of Object.entries(t.themes)) {
      if (keys(theme) !== expected) {
        ctx.addIssue({ code: 'custom', message: `Theme "${name}" does not define the same tokens as "${t.defaultTheme}"` });
      }
    }
  });

export type BehaviorConfig = z.infer<typeof behaviorSchema>;
export type BudgetsConfig = z.infer<typeof budgetsSchema>;
export type TokensConfig = z.infer<typeof tokensSchema>;
