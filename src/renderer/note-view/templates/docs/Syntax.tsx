import type { ReactNode } from 'react';
import { cssLanguage } from '@codemirror/lang-css';
import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import { jsonLanguage } from '@codemirror/lang-json';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { parser as html } from '@lezer/html';

function parserFor(language: string) {
  switch (language.toLowerCase()) {
    case 'js': case 'javascript': return javascriptLanguage.parser;
    case 'ts': case 'typescript': return typescriptLanguage.parser;
    case 'jsx': return jsxLanguage.parser;
    case 'tsx': return tsxLanguage.parser;
    case 'json': return jsonLanguage.parser;
    case 'css': return cssLanguage.parser;
    case 'html': return html;
  }
}

export default function Syntax({ source, language, lines }: { source: string; language: string; lines: string }) {
  const parser = parserFor(language);
  const ranges = lines.split(',').slice(0, 64).map(range => range.split('-').map(Number));
  const parts: ReactNode[] = [];
  let offset = 0;
  let line = 1;
  function emit(end: number, classes = '') {
    const tokens = source.slice(offset, end).split('\n');
    tokens.forEach((value, i) => {
      if (i) {
        parts.push('\n');
        line++;
      }
      const marked = lines && ranges.some(([start = 0, stop = start]) => start <= line && line <= stop);
      const style = marked ? classes + ' docs-mark' : classes;
      if (value) parts.push(style ? <span key={parts.length} className={style}>{value}</span> : value);
    });
    offset = end;
  }
  if (parser) highlightTree(parser.parse(source), classHighlighter, (from, to, classes) => {
    emit(from);
    emit(to, classes);
  });
  emit(source.length);
  return <>{parts}</>;
}
