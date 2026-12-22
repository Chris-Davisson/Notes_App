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

export default function Syntax({ source, language }: { source: string; language: string }) {
  const parser = parserFor(language);
  if (!parser) return source;
  const parts: ReactNode[] = [];
  let offset = 0;
  highlightTree(parser.parse(source), classHighlighter, (from, to, classes) => {
    parts.push(source.slice(offset, from), <span key={from} className={classes}>{source.slice(from, to)}</span>);
    offset = to;
  });
  parts.push(source.slice(offset));
  return <>{parts}</>;
}
