import { describe, expect, it } from 'vitest';
import { pretty } from './pretty';
import { compactSource, parserFor } from './source';

describe('source formatting', () => {
  it('indents JSON without converting numbers, changing escapes, or losing duplicate keys', async () => {
    const input = String.raw`{"n":9007199254740993,"n":"\u0041","data":[true,null]}`;
    const result = await pretty(input, 'json');
    expect(result).toContain('\n  "n": 9007199254740993,');
    expect(result.replace(/\s/g, '')).toBe(input);
    expect(await pretty('{"unfinished":', 'json')).toBe('{"unfinished":');
    expect(await pretty('{"n":1}\r\n', 'json')).toBe('{\r\n  "n": 1\r\n}\r\n');
  });

  it.each([
    ['app.JS', 'function f(){return 1;}', '  return 1;'],
    ['theme.css', 'main{color:red;}', '  color: red;'],
    ['index.ts', 'function f(n:number){return n;}', '  return n;'],
  ])('expands compact %s', async (file, text, expected) => {
    const parser = parserFor(file)!;
    expect(compactSource(text, parser)).toBe(true);
    const output = await pretty(text, parser);
    expect(output).toContain(expected);
    expect(compactSource(output, parser)).toBe(false);
  });
});
