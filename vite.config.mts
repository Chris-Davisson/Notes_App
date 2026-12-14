/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { APP_CSP } from './src/shared/security/csp.ts';

// The CSP is injected at build time only: the dev server needs inline scripts
// and a websocket for hot reload.
const cspPlugin = (): Plugin => ({
  name: 'notes-app-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${APP_CSP}" />`,
    );
  },
});

// Workers have no DOM: packages with a DOM-only `browser` build (micromark's entity decoder,
// used by md-bridge in the rich editor's worker) resolve to their `worker` build there.
const DOM_ONLY_BROWSER_BUILDS = ['decode-named-character-reference'];
const workerConditions = (): Plugin => ({
  name: 'notes-app-worker-conditions',
  enforce: 'pre',
  resolveId(id) {
    return DOM_ONLY_BROWSER_BUILDS.includes(id) ? fileURLToPath(new URL(`./node_modules/${id}/index.js`, import.meta.url)) : null;
  },
});

export default defineConfig({
  plugins: [react(), cspPlugin()],
  worker: { plugins: () => [workerConditions()] },
  base: './',
  resolve: {
    alias: {
      // Monaco 0.58 imports its own copy of DOMPurify. Use the patched package in the renderer too.
      './dompurify/dompurify.js': 'dompurify',
      // monaco-vim imports the legacy paths. Monaco now maps subpaths into esm/vs itself.
      'monaco-editor/esm/vs': 'monaco-editor',
      // Monaco's icon font CSS; the package's exports map only exposes .js files.
      'monaco-codicon.css': fileURLToPath(new URL('./node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css', import.meta.url)),
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5173, strictPort: true },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts', 'eslint-rules/**/*.test.mjs'],
    environment: 'node',
  },
});
