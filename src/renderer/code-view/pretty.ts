import { applyEdits, format as indentJson, parseTree, type ParseError } from 'jsonc-parser';
import { format } from 'prettier/standalone';
import babel from 'prettier/plugins/babel';
import estree from 'prettier/plugins/estree';
import typescript from 'prettier/plugins/typescript';
import postcss from 'prettier/plugins/postcss';
import html from 'prettier/plugins/html';
import yaml from 'prettier/plugins/yaml';
import graphql from 'prettier/plugins/graphql';

export async function pretty(text: string, parser: string): Promise<string> {
  const crlf = text.includes('\r\n');
  if (parser === 'json') {
    // Only edit whitespace. Re-serializing would lose large integers, duplicate keys and escapes.
    const errors: ParseError[] = [];
    parseTree(text, errors, { allowTrailingComma: true });
    if (errors.length) return text;
    return applyEdits(text, indentJson(text, undefined, { insertFinalNewline: text.endsWith('\n'), insertSpaces: true, tabSize: 2, eol: crlf ? '\r\n' : '\n' }));
  }
  const output = await format(text, {
    parser, plugins: [babel, estree, typescript, postcss, html, yaml, graphql],
    tabWidth: 2, endOfLine: crlf ? 'crlf' : 'lf',
  });
  return text.endsWith('\n') ? output : output.replace(/\r?\n$/, '');
}
