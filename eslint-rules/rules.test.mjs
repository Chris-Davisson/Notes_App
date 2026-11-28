import { describe, it, expect } from 'vitest';
import { RuleTester } from 'eslint';
import stylelint from 'stylelint';
import plugin from './index.mjs';
import stylelintConfig from '../stylelint.config.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;
const tester = new RuleTester({ languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } });

tester.run('no-px-literal', plugin.rules['no-px-literal'], {
  valid: ['const a = "0px"', 'const a = "1px solid"', 'const a = "var(--space-2)"', 'const a = "img-12px.png"', 'const a = `${x}`'],
  invalid: [
    { code: 'const a = "12px"', errors: [{ messageId: 'px' }] },
    { code: 'const a = "0 0 4px black"', errors: [{ messageId: 'px' }] },
    { code: 'const a = `${w}px ${h} 10px`', errors: [{ messageId: 'px' }] },
    { code: 'const a = "0.5px"', errors: [{ messageId: 'px' }] },
  ],
});

tester.run('no-color-literal', plugin.rules['no-color-literal'], {
  valid: ['const a = "var(--color-bg)"', 'const a = "#section-two"', 'const a = "issue #42"', 'const a = "rgbaFoo"'],
  invalid: [
    { code: 'const a = "#090d16"', errors: [{ messageId: 'color' }] },
    { code: 'const a = "#fff"', errors: [{ messageId: 'color' }] },
    { code: 'const a = "1px solid #33415580"', errors: [{ messageId: 'color' }] },
    { code: 'const a = "rgba(0, 0, 0, 0.4)"', errors: [{ messageId: 'color' }] },
    { code: 'const a = "hsl(200 50% 50%)"', errors: [{ messageId: 'color' }] },
  ],
});

tester.run('no-timer-literal', plugin.rules['no-timer-literal'], {
  valid: [
    'setTimeout(fn, 0)',
    'setTimeout(fn, delayMs)',
    'setTimeout(fn)',
    'window.setInterval(fn, config.intervalMs)',
    'debounce(fn, behavior("autosaveDebounceMs"))',
    'requestIdleCallback(fn, { timeout: idleMs })',
    'const n = 1024; arr[3] = 200;',
  ],
  invalid: [
    { code: 'setTimeout(fn, 500)', errors: [{ messageId: 'timer' }] },
    { code: 'window.setInterval(fn, 1000)', errors: [{ messageId: 'timer' }] },
    { code: 'debounce(save, 300)', errors: [{ messageId: 'timer' }] },
    { code: 'lodash.throttle(save, 16)', errors: [{ messageId: 'timer' }] },
    { code: 'requestIdleCallback(fn, { timeout: 2000 })', errors: [{ messageId: 'timer' }] },
  ],
});

describe('stylelint token rules', () => {
  const lint = async (code) => (await stylelint.lint({ code, config: stylelintConfig })).results[0].warnings;

  it('accepts token-based styles, 0px and 1px', async () => {
    expect(await lint('a { color: var(--color-text); margin: 0px; border: 1px solid var(--color-border); }')).toEqual([]);
  });

  it.each([
    ['a { color: #fff; }', 'color-no-hex'],
    ['a { color: rgb(0 0 0); }', 'function-disallowed-list'],
    ['a { box-shadow: 0 0 4px hsl(0 0% 0%); }', 'function-disallowed-list'],
    ['a { padding: 12px; }', 'declaration-property-value-disallowed-list'],
  ])('rejects %s', async (code, rule) => {
    const warnings = await lint(code);
    expect(warnings.map((w) => w.rule)).toContain(rule);
  });
});
