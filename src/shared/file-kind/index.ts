import type { WsPath } from '../../contracts/paths';

/**
 * What kind of file a path names, by extension: how a board's file card and a
 * pane's default view show it (VISION Clarification 3). Media kinds match
 * media-protocol's allowlist. Not a block: a shared lookup for whiteboard-view
 * and view-renderers.
 */
export type FileKind = 'note' | 'text' | 'image' | 'video' | 'audio' | 'html' | 'board' | 'csv' | 'pdf' | 'other';

const BY_EXTENSION: Record<string, FileKind> = {
  md: 'note',
  markdown: 'note',
  csv: 'csv',
  canvas: 'board',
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
  pdf: 'pdf',
  zip: 'other',
  exe: 'other',
  dll: 'other',
};

/** Anything not listed is read as text; a binary file shows as `other` once its preview read says so. */
export function fileKindOf(path: WsPath | string): FileKind {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? (BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? 'text') : 'text';
}

export const isCanvasPath = (path: string) => fileKindOf(path) === 'board';
