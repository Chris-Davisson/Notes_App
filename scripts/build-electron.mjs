// Bundles the main process and the preload script. The preload must be a single
// file: sandboxed preloads cannot require local modules.
//
// md-bridge (remark) goes in its own file, md.cjs, loaded on first use. esbuild
// cannot split a CJS bundle, so a dynamic import() of it from main would still
// put all of remark into main.cjs, which every start reads and compiles.
import { build } from 'esbuild';

const LAZY_MARKDOWN = /(^|\/)(references\/rewrite|md-bridge\/(links|parse)|rich-docs\/index)$/;

const lazyMarkdown = {
  name: 'lazy-markdown',
  setup(b) {
    b.onResolve({ filter: LAZY_MARKDOWN }, (args) =>
      args.kind === 'dynamic-import' ? { path: './md.cjs', external: true } : undefined,
    );
  },
};

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  external: ['electron', '@parcel/watcher', 'node-pty', 'node:sqlite'],
  logLevel: 'info',
};

await Promise.all([
  build({
    ...common,
    entryPoints: ['src/main/index.ts'],
    define: { __BUILD_COMMIT__: JSON.stringify(process.env.GITHUB_SHA ?? '') },
    outfile: 'dist-electron/main.cjs',
    plugins: [lazyMarkdown],
    // Keep import() of md.cjs a plain require, which works inside the asar archive.
    supported: { 'dynamic-import': false },
  }),
  build({
    ...common,
    stdin: {
      contents: "export * from './src/shared/references/rewrite';\nexport * from './src/shared/md-bridge/links';\nexport * from './src/shared/md-bridge/parse';\nexport * from './src/main/rich-docs/index';\n",
      resolveDir: process.cwd(),
      sourcefile: 'md-entry.ts',
      loader: 'ts',
    },
    outfile: 'dist-electron/md.cjs',
  }),
  build({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist-electron/preload.cjs' }),
  // Standalone stdio entry point launched by the user's MCP client.
  build({ ...common, entryPoints: ['src/main/agent-support/bridge.ts'], outfile: 'dist-electron/notes-mcp.cjs' }),
  // The text index's worker thread (Phase 6 decision 1).
  build({ ...common, entryPoints: ['src/main/text-index/worker.ts'], outfile: 'dist-electron/text-index-worker.cjs' }),
  // One worker per PDF, archive or SQLite read, ended on its time or memory limit (write-path/inspect.ts).
  build({ ...common, entryPoints: ['src/main/write-path/inspect-worker.ts'], outfile: 'dist-electron/inspect-worker.cjs' }),
]);
