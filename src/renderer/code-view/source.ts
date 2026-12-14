import { extensionOf } from '../../shared/mime';

const parsers = new Map([
  ['json', 'json'], ['jsonc', 'json'], ['har', 'json'], ['webmanifest', 'json'],
  ['js', 'babel'], ['jsx', 'babel'], ['mjs', 'babel'], ['cjs', 'babel'],
  ['ts', 'typescript'], ['tsx', 'typescript'], ['cts', 'typescript'], ['mts', 'typescript'],
  ['css', 'css'], ['scss', 'scss'], ['less', 'less'],
  ['html', 'html'], ['htm', 'html'], ['vue', 'vue'], ['yaml', 'yaml'], ['yml', 'yaml'],
  ['graphql', 'graphql'], ['gql', 'graphql'],
]);

export const parserFor = (path: string) => parsers.get(extensionOf(path) ?? '');

/** Avoid restyling source that already has line breaks and indentation. */
export function compactSource(text: string, parser: string) {
  const source = text.trim();
  if (!source) return false;
  if (parser === 'json') return true;
  if (parser === 'yaml') return false;
  return !source.includes('\n') || !/\n[ \t]+\S/.test(source) || source.split('\n').some((line) => line.length >= 500);
}
