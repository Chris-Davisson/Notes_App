import { describe, expect, it, vi } from 'vitest';

vi.mock('../ipc', () => ({ api: { invoke: vi.fn(), send: vi.fn(), on: vi.fn() } }));

const { followSpan, revertLlmEdit } = await import('./llm-runner');

describe('app-shell/llm-runner', () => {
  it('moves an editor range through edits made while the model worked', () => {
    const then = 'alpha beta gamma';
    // Typed above the range: it shifts.
    expect(followSpan({ from: 11, to: 16 }, then, 'NEW alpha beta gamma')).toEqual({ from: 15, to: 20 });
    // Typed after the range: it stays.
    expect(followSpan({ from: 0, to: 5 }, then, 'alpha beta gamma!!')).toEqual({ from: 0, to: 5 });
    // The range itself was edited: no guess.
    expect(followSpan({ from: 6, to: 10 }, then, 'alpha BETA gamma')).toBeNull();
  });

  it('undoes only the task edit and keeps what was typed afterwards', () => {
    const before = '# Title\n\nIntro.\n\nEnd.\n';
    const after = '# Title\n\nIntro.\n\n![Icon](icon.svg)\n\nEnd.\n';
    expect(revertLlmEdit(before, after, after)).toBe(before);
    const typed = after.replace('End.', 'End. More words.') + 'A new paragraph.\n';
    expect(revertLlmEdit(before, after, typed)).toBe(before.replace('End.', 'End. More words.') + 'A new paragraph.\n');
    const typedAbove = after.replace('Intro.', 'Intro, longer.');
    expect(revertLlmEdit(before, after, typedAbove)).toBe(before.replace('Intro.', 'Intro, longer.'));
    // The inserted text itself was edited: refuse rather than guess.
    expect(revertLlmEdit(before, after, after.replace('![Icon]', '![My icon]'))).toBeNull();
  });
});
