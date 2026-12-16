import type { WsPath } from '../../contracts/paths';

/**
 * What kind of file a path names, by extension: how a board's file card and a
 * pane's default view show it (VISION Clarification 3). Media kinds match
 * media-protocol's allowlist. Not a block: a shared lookup for whiteboard-view
 * and view-renderers.
 */
export type FileKind =
  | 'note'
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'html'
  | 'board'
  | 'page'
  | 'kanban'
  | 'csv'
  | 'pdf'
  | 'font'
  | 'archive'
  | 'office'
  | 'sqlite'
  | 'model3d'
  | 'notebook'
  | 'diagram'
  | 'wasm'
  | 'data'
  | 'other';

const BY_EXTENSION: Record<string, FileKind> = {
  md: 'note',
  markdown: 'note',
  mdx: 'note',
  csv: 'csv',
  tsv: 'csv',
  psv: 'csv',
  jsonl: 'csv',
  ndjson: 'csv',
  canvas: 'board',
  page: 'page',
  kanban: 'kanban',
  html: 'html',
  htm: 'html',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  avif: 'image',
  bmp: 'image',
  ico: 'image',
  svg: 'image',
  mp4: 'video',
  m4v: 'video',
  webm: 'video',
  ogv: 'video',
  mov: 'video',
  mp3: 'audio',
  m4a: 'audio',
  wav: 'audio',
  ogg: 'audio',
  oga: 'audio',
  flac: 'audio',
  aac: 'audio',
  opus: 'audio',
  pdf: 'pdf',
  ttf: 'font',
  otf: 'font',
  woff: 'font',
  woff2: 'font',
  zip: 'archive',
  tar: 'archive',
  tgz: 'archive',
  gz: 'archive',
  jar: 'archive',
  whl: 'archive',
  vsix: 'archive',
  apk: 'archive',
  ipa: 'archive',
  docx: 'office',
  odt: 'office',
  xlsx: 'office',
  pptx: 'office',
  epub: 'office',
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  db: 'sqlite',
  db3: 'sqlite',
  obj: 'model3d',
  stl: 'model3d',
  ply: 'model3d',
  ipynb: 'notebook',
  excalidraw: 'diagram',
  mermaid: 'diagram',
  mmd: 'diagram',
  wasm: 'wasm',
  geojson: 'data',
  ics: 'data',
  vcf: 'data',
  eml: 'data',
  exe: 'other',
  dll: 'other',
  so: 'other',
  dylib: 'other',
  bin: 'other',
  dat: 'other',
  class: 'other',
  o: 'other',
  pyc: 'other',
  dmg: 'other',
  iso: 'other',
};

export const knownExtensions = Object.keys(BY_EXTENSION);

/** Anything not listed is read as text; a binary file shows in the universal binary inspector once its read says so. */
export function fileKindOf(path: WsPath | string): FileKind {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? (BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? 'text') : 'text';
}

export const isCanvasPath = (path: string) => {
  const kind = fileKindOf(path);
  return kind === 'board' || kind === 'page';
};
