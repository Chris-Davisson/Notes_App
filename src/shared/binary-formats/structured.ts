/**
 * Parsers and lossless/clean serializers for tabular (.csv, .tsv, .psv, .jsonl,
 * .ndjson), GeoJSON vector maps, iCalendar (.ics), vCard (.vcf), and RFC 822
 * email (.eml) files.
 */

export function delimiterForPath(path: string): ',' | '\t' | '|' | 'jsonl' {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tsv')) return '\t';
  if (lower.endsWith('.psv')) return '|';
  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) return 'jsonl';
  return ',';
}

export function parseDelimited(text: string, sep: ',' | '\t' | '|'): string[][] {
  if (text.length === 0) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function serializeDelimited(rows: readonly (readonly string[])[], sep: ',' | '\t' | '|', eol = '\n'): string {
  const escapeCell = (val: string) => {
    if (val.includes(sep) || val.includes('"') || val.includes('\n') || val.includes('\r')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  return rows.map((r) => r.map((c) => escapeCell(c ?? '')).join(sep)).join(eol) + eol;
}

export function parseJsonLinesTable(text: string): { rows: string[][]; objects: Record<string, unknown>[] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const objects: Record<string, unknown>[] = [];
  const keys: string[] = [];
  const keySet = new Set<string>();

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as unknown;
      const obj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { value: parsed };
      objects.push(obj);
      for (const k of Object.keys(obj)) {
        if (!keySet.has(k)) {
          keySet.add(k);
          keys.push(k);
        }
      }
    } catch {
      if (!keySet.has('_raw')) {
        keySet.add('_raw');
        keys.push('_raw');
      }
      objects.push({ _raw: line });
    }
  }

  if (keys.length === 0) return { rows: [], objects: [] };
  const rows: string[][] = [
    keys,
    ...objects.map((o) =>
      keys.map((k) => {
        const v = o[k];
        if (v === undefined || v === null) return '';
        return typeof v === 'object' ? JSON.stringify(v) : String(v);
      }),
    ),
  ];
  return { rows, objects };
}

export function serializeJsonLinesTable(rows: readonly (readonly string[])[], eol = '\n'): string {
  if (rows.length <= 1) return '';
  const headers = rows[0]!;
  const coerce = (s: string): unknown => {
    if (s === '') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) return Number(s);
    if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
      try {
        return JSON.parse(s);
      } catch {
        return s;
      }
    }
    return s;
  };
  return (
    rows
      .slice(1)
      .map((r) => {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          if (h) obj[h] = coerce(r[idx] ?? '');
        });
        return JSON.stringify(obj);
      })
      .join(eol) + eol
  );
}

/* ---------------------------------------------------------------- GeoJSON */

export interface GeoFeatureShape {
  id: string;
  label: string;
  properties: Record<string, string>;
  svgPaths: string[];
  points: { x: number; y: number }[];
}

export interface ProjectedGeoJson {
  featureCount: number;
  bbox: [number, number, number, number];
  features: GeoFeatureShape[];
}

type CoordRing = number[][];

function collectRings(geom: unknown, rings: { closed: boolean; coords: CoordRing }[], pts: number[][]): void {
  if (typeof geom !== 'object' || geom === null) return;
  const g = geom as { type?: string; coordinates?: unknown; geometries?: unknown[] };
  switch (g.type) {
    case 'Point':
      if (Array.isArray(g.coordinates) && typeof g.coordinates[0] === 'number') pts.push(g.coordinates as number[]);
      break;
    case 'MultiPoint':
      if (Array.isArray(g.coordinates)) for (const c of g.coordinates as number[][]) pts.push(c);
      break;
    case 'LineString':
      if (Array.isArray(g.coordinates)) rings.push({ closed: false, coords: g.coordinates as CoordRing });
      break;
    case 'MultiLineString':
      if (Array.isArray(g.coordinates)) for (const r of g.coordinates as CoordRing[]) rings.push({ closed: false, coords: r });
      break;
    case 'Polygon':
      if (Array.isArray(g.coordinates)) for (const r of g.coordinates as CoordRing[]) rings.push({ closed: true, coords: r });
      break;
    case 'MultiPolygon':
      if (Array.isArray(g.coordinates)) {
        for (const poly of g.coordinates as CoordRing[][]) {
          for (const r of poly) rings.push({ closed: true, coords: r });
        }
      }
      break;
    case 'GeometryCollection':
      if (Array.isArray(g.geometries)) for (const sub of g.geometries) collectRings(sub, rings, pts);
      break;
  }
}

export function parseGeoJson(raw: unknown): ProjectedGeoJson | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as { type?: string; features?: unknown[]; geometry?: unknown; properties?: unknown };
  const rawFeatures: { geometry: unknown; properties: Record<string, unknown>; id?: unknown }[] = [];
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    for (const f of obj.features) {
      if (typeof f === 'object' && f !== null) {
        const fo = f as { geometry?: unknown; properties?: unknown; id?: unknown };
        rawFeatures.push({ geometry: fo.geometry, properties: (typeof fo.properties === 'object' && fo.properties !== null ? fo.properties : {}) as Record<string, unknown>, id: fo.id });
      }
    }
  } else if (obj.type === 'Feature' && obj.geometry) {
    rawFeatures.push({ geometry: obj.geometry, properties: (typeof obj.properties === 'object' && obj.properties !== null ? obj.properties : {}) as Record<string, unknown> });
  } else if (typeof obj.type === 'string' && ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].includes(obj.type)) {
    rawFeatures.push({ geometry: obj, properties: {} });
  } else {
    return null;
  }
  if (rawFeatures.length === 0) return null;

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  const extracted = rawFeatures.map((rf, idx) => {
    const rings: { closed: boolean; coords: CoordRing }[] = [];
    const pts: number[][] = [];
    collectRings(rf.geometry, rings, pts);
    for (const r of rings) {
      for (const c of r.coords) {
        if (typeof c[0] === 'number' && typeof c[1] === 'number') {
          if (c[0] < minLon) minLon = c[0];
          if (c[1] < minLat) minLat = c[1];
          if (c[0] > maxLon) maxLon = c[0];
          if (c[1] > maxLat) maxLat = c[1];
        }
      }
    }
    for (const c of pts) {
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        if (c[0] < minLon) minLon = c[0];
        if (c[1] < minLat) minLat = c[1];
        if (c[0] > maxLon) maxLon = c[0];
        if (c[1] > maxLat) maxLat = c[1];
      }
    }
    return { rf, rings, pts, idx };
  });

  if (!Number.isFinite(minLon)) return null;
  const spanX = maxLon - minLon || 1;
  const spanY = maxLat - minLat || 1;
  const scale = 800 / Math.max(spanX, spanY);
  const project = (lon: number, lat: number) => ({
    x: Math.round((lon - minLon) * scale * 100) / 100,
    y: Math.round((maxLat - lat) * scale * 100) / 100,
  });

  const features: GeoFeatureShape[] = extracted.map(({ rf, rings, pts, idx }) => {
    const props: Record<string, string> = {};
    for (const [k, v] of Object.entries(rf.properties)) {
      if (v !== null && v !== undefined) props[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
    const label = props.name ?? props.NAME ?? props.title ?? props.label ?? String(rf.id ?? `Feature ${idx + 1}`);
    const svgPaths = rings
      .filter((r) => r.coords.length >= 2)
      .map((r) => {
        const segs = r.coords.map((c, i) => {
          const p = project(c[0] ?? 0, c[1] ?? 0);
          return `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`;
        });
        return r.closed ? `${segs.join(' ')} Z` : segs.join(' ');
      });
    const points = pts.map((c) => project(c[0] ?? 0, c[1] ?? 0));
    return { id: `feat-${idx}`, label, properties: props, svgPaths, points };
  });

  return { featureCount: features.length, bbox: [minLon, minLat, maxLon, maxLat], features };
}

/* ---------------------------------------------------------------- Calendar, Contacts, Email */

export interface CalendarEventItem {
  summary: string;
  start: string;
  end: string;
  location: string;
  description: string;
}

export function parseIcs(text: string): CalendarEventItem[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const events: CalendarEventItem[] = [];
  for (const m of unfolded.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/gi)) {
    const body = m[1] ?? '';
    const field = (name: string) => {
      const rx = new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'im');
      return (rx.exec(body)?.[1] ?? '').trim().replace(/\\n/g, '\n').replace(/\\,/g, ',');
    };
    events.push({
      summary: field('SUMMARY') || 'Untitled Event',
      start: field('DTSTART'),
      end: field('DTEND'),
      location: field('LOCATION'),
      description: field('DESCRIPTION'),
    });
  }
  return events;
}

export interface VCardItem {
  fullName: string;
  org: string;
  title: string;
  emails: string[];
  phones: string[];
  note: string;
}

export function parseVcf(text: string): VCardItem[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const cards: VCardItem[] = [];
  for (const m of unfolded.matchAll(/BEGIN:VCARD([\s\S]*?)END:VCARD/gi)) {
    const body = m[1] ?? '';
    const all = (name: string) =>
      [...body.matchAll(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'gim'))].map((x) => x[1]!.trim()).filter(Boolean);
    cards.push({
      fullName: all('FN')[0] ?? all('N')[0] ?? 'Unnamed Contact',
      org: all('ORG')[0] ?? '',
      title: all('TITLE')[0] ?? '',
      emails: all('EMAIL'),
      phones: all('TEL'),
      note: all('NOTE')[0] ?? '',
    });
  }
  return cards;
}

export interface ParsedEmail {
  subject: string;
  from: string;
  to: string;
  date: string;
  body: string;
}

export function parseEml(text: string): ParsedEmail {
  const splitIdx = text.search(/\r?\n\r?\n/);
  const rawHeaders = splitIdx >= 0 ? text.slice(0, splitIdx).replace(/\r?\n[ \t]+/g, ' ') : text;
  const body = splitIdx >= 0 ? text.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';
  const header = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(rawHeaders)?.[1]?.trim() ?? '';
  return {
    subject: header('Subject') || '(No Subject)',
    from: header('From'),
    to: header('To'),
    date: header('Date'),
    body,
  };
}
