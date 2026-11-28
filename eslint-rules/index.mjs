import { COLOR_FN_PATTERN, HEX_PATTERN, PX_PATTERN, TIMER_DELAY_ARG } from './patterns.mjs';

/** Every string-ish piece of source text a literal can hide in. */
function checkStrings(context, test, messageId) {
  const check = (node, value) => {
    if (typeof value === 'string' && test(value)) context.report({ node, messageId });
  };
  return {
    Literal: (node) => check(node, node.value),
    TemplateElement: (node) => check(node, node.value.cooked ?? node.value.raw),
  };
}

const noPxLiteral = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow pixel lengths other than 0px and 1px; use a token from config/tokens.json.' },
    messages: { px: 'Pixel literal: read it from a token in config/tokens.json.' },
    schema: [],
  },
  create: (context) => checkStrings(context, (v) => PX_PATTERN.test(v), 'px'),
};

const noColorLiteral = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow hex, rgb() and hsl() colors; use a color token.' },
    messages: { color: 'Color literal: read it from a color token in config/tokens.json.' },
    schema: [],
  },
  create: (context) => checkStrings(context, (v) => HEX_PATTERN.test(v) || COLOR_FN_PATTERN.test(v), 'color'),
};

function calleeName(callee) {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
    return callee.property.name;
  }
  return null;
}

function isNonZeroNumber(node) {
  if (!node) return false;
  if (node.type === 'Literal' && typeof node.value === 'number') return node.value !== 0;
  if (node.type === 'UnaryExpression' && node.argument.type === 'Literal') return isNonZeroNumber(node.argument);
  return false;
}

const noTimerLiteral = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow numeric delay literals (other than 0) in timer calls; use config/behavior.json.' },
    messages: { timer: 'Timer delay literal: read it from config/behavior.json.' },
    schema: [],
  },
  create: (context) => ({
    CallExpression(node) {
      const name = calleeName(node.callee);
      if (!name) return;
      if (name === 'requestIdleCallback') {
        const opts = node.arguments[1];
        if (opts?.type !== 'ObjectExpression') return;
        for (const prop of opts.properties) {
          if (prop.type === 'Property' && prop.key.type === 'Identifier' && prop.key.name === 'timeout' && isNonZeroNumber(prop.value)) {
            context.report({ node: prop.value, messageId: 'timer' });
          }
        }
        return;
      }
      const index = TIMER_DELAY_ARG.get(name);
      if (index === undefined) return;
      const arg = node.arguments[index];
      if (isNonZeroNumber(arg)) context.report({ node: arg, messageId: 'timer' });
    },
  }),
};

export default {
  meta: { name: 'notes-app' },
  rules: {
    'no-px-literal': noPxLiteral,
    'no-color-literal': noColorLiteral,
    'no-timer-literal': noTimerLiteral,
  },
};
