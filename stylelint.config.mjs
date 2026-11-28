import { PX_PATTERN } from './eslint-rules/patterns.mjs';

/** Styles reference tokens only (VISION §1). Generated tokens.css is the one place values live. */
export default {
  ignoreFiles: ['src/renderer/generated/**', 'dist/**', 'node_modules/**'],
  rules: {
    'color-no-hex': true,
    'function-disallowed-list': ['rgb', 'rgba', 'hsl', 'hsla'],
    'declaration-property-value-disallowed-list': { '/.*/': [new RegExp(PX_PATTERN.source)] },
  },
};
