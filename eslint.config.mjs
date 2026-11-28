import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import notesApp from './eslint-rules/index.mjs';

export default tseslint.config(
  { ignores: ['dist/**', 'dist-electron/**', 'release/**', 'bench/**', 'node_modules/**', 'src/renderer/generated/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
    },
  },
  {
    // Tunable-literal rules apply to production source only (VISION §1).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.ts'],
    plugins: { 'notes-app': notesApp },
    rules: {
      'notes-app/no-px-literal': 'error',
      'notes-app/no-color-literal': 'error',
      'notes-app/no-timer-literal': 'error',
    },
  },
);
