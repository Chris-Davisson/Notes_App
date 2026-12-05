import { describe, expect, it } from 'vitest';
import {
  extractArchiveEntry,
  extractStrings,
  identifyBinary,
  inspectOffset,
  listArchive,
  parseDelimited,
  parseDocx,
  parseEml,
  parseExcalidraw,
  parseGeoJson,
  parseIcs,
  parseJsonLinesTable,
  parseMermaid,
  parseMesh3D,
  parsePptx,
  parseVcf,
  parseWasmModule,
  parseXlsx,
  serializeDelimited,
  serializeJsonLinesTable,
} from '.';

const enc = new TextEncoder();

/** Builds a minimal valid Stored ZIP container in memory (pure, no node:zlib). */
function makeZip(files: Record<string, string>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;
  let count = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const raw = enc.encode(content);
    const method = 0;

    const local = new Uint8Array(30 + nameBytes.length + raw.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, raw.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(raw, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, raw.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
    count++;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, count, true);
  ev.setUint16(10, count, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

describe('binary-formats', () => {
  it('identifies magic signatures, extracts printable strings, and decodes offsets', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(png.buffer);
    dv.setUint32(16, 1920, false);
    dv.setUint32(20, 1080, false);
    expect(identifyBinary(png)).toMatchObject({ format: 'PNG Image', detail: '1920 × 1080 IHDR' });

    const withStr = enc.encode('\0\0hello_notes_world\0\0');
    expect(extractStrings(withStr, 5)).toEqual([{ offset: 2, text: 'hello_notes_world' }]);
    expect(inspectOffset(png, 16)?.uint32BE).toBe(1920);
  });

  it('parses WebAssembly binary modules with types, imports, exports, and memories', () => {
    // Minimal valid WASM module: type (i32, i32) -> i32, 1 defined func, memory(1), export "add" -> func 0
    const wasmBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      // Section 1: Type (1 func: (i32, i32) -> i32)
      0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
      // Section 3: Function (1 func of type 0)
      0x03, 0x02, 0x01, 0x00,
      // Section 5: Memory (1 mem, min 2 pages)
      0x05, 0x03, 0x01, 0x00, 0x02,
      // Section 7: Export ("add" -> func 0)
      0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00,
    ]);
    const parsed = parseWasmModule(wasmBytes);
    expect(parsed).not.toBeNull();
    expect(parsed!.definedFunctions).toBe(1);
    expect(parsed!.memories).toEqual([{ minPages: 2, maxPages: null, shared: false }]);
    expect(parsed!.exports).toEqual([{ name: 'add', kind: 'func', index: 0, signature: '(i32, i32) -> i32' }]);
  });

  it('reads ZIP and GZIP archives and parses DOCX, XLSX, and PPTX containers', () => {
    const zip = makeZip({
      'word/document.xml':
        '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Spec Title</w:t></w:r></w:p><w:p><w:r><w:b/><w:t>Important</w:t></w:r></w:p></w:body></w:document>',
      'xl/workbook.xml': '<workbook><sheets><sheet name="Metrics" r:id="rId1"/></sheets></workbook>',
      'xl/sharedStrings.xml': '<sst><si><t>Latency</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>42</v></c></row></sheetData></worksheet>',
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:t>Kickoff</a:t></a:p><a:p><a:t>Point one</a:t></a:p></p:sld>',
    });

    const rawInf = (c: Uint8Array) => c;
    const gunzip = (c: Uint8Array) => c;
    const storedZip = makeZip({ 'hello.txt': 'world' });
    const listing = listArchive(storedZip, rawInf, gunzip);
    expect(listing?.entries[0]).toMatchObject({ path: 'hello.txt', uncompressedSize: 5 });
    expect(new TextDecoder().decode(extractArchiveEntry(storedZip, 'hello.txt', 100, rawInf, gunzip)!)).toBe('world');

    const gzHeader = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0, 3, 1, 2]);
    expect(listArchive(gzHeader, rawInf, () => enc.encode('compressed note'), 'note.txt.gz')?.format).toBe('gzip');

    const readFromMap = (map: Record<string, string>) => (p: string) => map[p] ?? null;
    const doc = parseDocx(
      readFromMap({
        'word/document.xml':
          '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Spec Title</w:t></w:r></w:p><w:p><w:r><w:b/><w:t>Important</w:t></w:r></w:p></w:body></w:document>',
      }),
    );
    expect(doc?.markdown).toContain('# Spec Title');
    expect(doc?.markdown).toContain('**Important**');

    const wb = parseXlsx(
      readFromMap({
        'xl/workbook.xml': '<workbook><sheets><sheet name="Metrics" r:id="rId1"/></sheets></workbook>',
        'xl/sharedStrings.xml': '<sst><si><t>Latency</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>42</v></c></row></sheetData></worksheet>',
      }),
      () => ['xl/worksheets/sheet1.xml'],
    );
    expect(wb?.sheets).toEqual([{ name: 'Metrics', rows: [['Latency', '', '42']] }]);

    const deck = parsePptx(
      readFromMap({ 'ppt/slides/slide1.xml': '<p:sld><a:p><a:t>Kickoff</a:t></a:p><a:p><a:t>Point one</a:t></a:p></p:sld>' }),
      () => ['ppt/slides/slide1.xml'],
    );
    expect(deck?.slides[0]).toMatchObject({ number: 1, title: 'Kickoff', bullets: ['Point one'] });
    void zip;
  });

  it('parses OBJ, Binary STL, and PLY 3D meshes', () => {
    const obj = enc.encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nf 1 2 4 3\n');
    const meshObj = parseMesh3D('obj', obj);
    expect(meshObj?.vertexCount).toBe(4);
    expect(meshObj?.triangleCount).toBe(2);

    const stl = new Uint8Array(84 + 50);
    const dv = new DataView(stl.buffer);
    dv.setUint32(80, 1, true);
    dv.setFloat32(96, 0, true);
    dv.setFloat32(108, 2, true);
    dv.setFloat32(124, 3, true);
    const meshStl = parseMesh3D('stl', stl);
    expect(meshStl?.triangleCount).toBe(1);

    const ply = enc.encode('ply\nformat ascii 1.0\nelement vertex 3\nelement face 1\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n');
    expect(parseMesh3D('ply', ply)?.triangleCount).toBe(1);
  });

  it('parses Mermaid & Excalidraw diagrams and converts them to JSON Canvas', () => {
    const mmd = parseMermaid('flowchart LR\n  A[Client] -->|HTTP| B{Gateway}\n  B --> C((DB))');
    expect(mmd.canvas.nodes.length).toBe(3);
    expect(mmd.canvas.edges[0]).toMatchObject({ fromNode: 'A', toNode: 'B', label: 'HTTP' });

    const ex = parseExcalidraw(
      JSON.stringify({
        elements: [
          { id: 'r1', type: 'rectangle', x: 10, y: 20, width: 180, height: 80 },
          { id: 't1', type: 'text', containerId: 'r1', text: 'Service A' },
          { id: 'r2', type: 'ellipse', x: 300, y: 20, width: 160, height: 80 },
          { id: 'a1', type: 'arrow', x: 190, y: 60, points: [[0, 0], [110, 0]], startBinding: { elementId: 'r1' }, endBinding: { elementId: 'r2' } },
        ],
      }),
    );
    expect(ex?.canvas.nodes.length).toBe(2);
    expect(ex?.canvas.edges).toEqual([{ id: 'a1', fromNode: 'r1', toNode: 'r2' }]);
  });

  it('round-trips TSV/JSONL tables and parses GeoJSON, iCalendar, vCard, and EML', () => {
    const rows = [
      ['name', 'score'],
      ['Ada', '99'],
      ['Grace\tHopper', '100'],
    ];
    const tsv = serializeDelimited(rows, '\t');
    expect(parseDelimited(tsv, '\t')).toEqual(rows);

    const jsonl = serializeJsonLinesTable([
      ['host', 'ms'],
      ['edge-1', '12'],
    ]);
    expect(parseJsonLinesTable(jsonl).objects).toEqual([{ host: 'edge-1', ms: 12 }]);

    const geo = parseGeoJson({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { name: 'HQ' }, geometry: { type: 'Point', coordinates: [-122.4, 37.8] } }],
    });
    expect(geo?.featureCount).toBe(1);
    expect(geo?.features[0]?.label).toBe('HQ');

    expect(parseIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Ship Day\nDTSTART:20261205\nEND:VEVENT\nEND:VCALENDAR')[0]?.summary).toBe('Ship Day');
    expect(parseVcf('BEGIN:VCARD\nFN:Ada Lovelace\nEMAIL:ada@example.com\nEND:VCARD')[0]?.emails).toEqual(['ada@example.com']);
    expect(parseEml('Subject: Launch\r\nFrom: team@example.com\r\n\r\nAll systems go.')).toMatchObject({ subject: 'Launch', body: 'All systems go.' });
  });
});
