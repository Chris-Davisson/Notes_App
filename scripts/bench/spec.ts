/**
 * Bench workspace composition. Mirrors VISION §1 "Bench Workspace"; when one
 * changes, change the other in the same commit.
 */
export const BENCH_SPEC = {
  seed: 20261124,
  notes: {
    count: 10_000,
    folders: 400,
    maxDepth: 8,
    /** Fraction of notes per size band, [min, max) bytes. */
    sizeBands: [
      { share: 0.9, min: 400, max: 10 * 1024 },
      { share: 0.09, min: 10 * 1024, max: 100 * 1024 },
      { share: 0.01, min: 100 * 1024, max: 2 * 1024 * 1024 - 4096 },
    ],
    avgLinks: 3,
    frontmatterShare: 0.05,
    crlfShare: 0.05,
    bomShare: 0.01,
    nonAsciiShare: 0.02,
  },
  board: { textNodes: 600, fileNodes: 280, codeNodes: 20, htmlNodes: 20, groups: 80, edges: 800, labeledEdges: 200 },
  html: { pages: 20, animated: 5 },
  media: { totalBytes: 50 * 1024 * 1024, svgs: 20, pdfs: 5, pdfBytes: 2 * 1024 * 1024, mp4Bytes: 5 * 1024 * 1024, pngs: 40 },
} as const;

export type BenchSpec = typeof BENCH_SPEC;
