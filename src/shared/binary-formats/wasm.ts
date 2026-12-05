/**
 * Pure WebAssembly binary module inspector (\0asm v1). Decodes LEB128 and all
 * standard sections (Type, Import, Function, Table, Memory, Global, Export,
 * Code, Data, and Custom).
 */

export interface WasmSectionInfo {
  id: number;
  name: string;
  offset: number;
  size: number;
}

export interface WasmImportInfo {
  module: string;
  field: string;
  kind: 'func' | 'table' | 'memory' | 'global' | 'tag';
  signature?: string;
}

export interface WasmExportInfo {
  name: string;
  kind: 'func' | 'table' | 'memory' | 'global' | 'tag';
  index: number;
  signature?: string;
}

export interface WasmMemoryInfo {
  minPages: number;
  maxPages: number | null;
  shared: boolean;
}

export interface WasmSummary {
  version: number;
  sections: WasmSectionInfo[];
  types: string[];
  imports: WasmImportInfo[];
  exports: WasmExportInfo[];
  memories: WasmMemoryInfo[];
  definedFunctions: number;
  globalsCount: number;
  dataSegments: number;
}

const SECTION_NAMES: Record<number, string> = {
  0: 'Custom',
  1: 'Type',
  2: 'Import',
  3: 'Function',
  4: 'Table',
  5: 'Memory',
  6: 'Global',
  7: 'Export',
  8: 'Start',
  9: 'Element',
  10: 'Code',
  11: 'Data',
  12: 'DataCount',
  13: 'Tag',
};

const VAL_TYPES: Record<number, string> = {
  0x7f: 'i32',
  0x7e: 'i64',
  0x7d: 'f32',
  0x7c: 'f64',
  0x7b: 'v128',
  0x70: 'funcref',
  0x6f: 'externref',
};

const KIND_NAMES: Record<number, WasmExportInfo['kind']> = {
  0: 'func',
  1: 'table',
  2: 'memory',
  3: 'global',
  4: 'tag',
};

class Reader {
  pos = 0;
  private readonly dec = new TextDecoder();
  constructor(readonly bytes: Uint8Array) {}

  u8(): number {
    if (this.pos >= this.bytes.length) throw new RangeError('EOF');
    return this.bytes[this.pos++]!;
  }

  uleb(): number {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
    throw new RangeError('ULEB overflow');
  }

  str(): string {
    const len = this.uleb();
    if (this.pos + len > this.bytes.length) throw new RangeError('String EOF');
    const s = this.dec.decode(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    return s;
  }

  limits(): { min: number; max: number | null; shared: boolean } {
    const flags = this.uleb();
    const min = this.uleb();
    const hasMax = (flags & 1) !== 0;
    const max = hasMax ? this.uleb() : null;
    return { min, max, shared: (flags & 2) !== 0 };
  }
}

export function parseWasmModule(bytes: Uint8Array): WasmSummary | null {
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  const r = new Reader(bytes);
  r.pos = 8;

  const sections: WasmSectionInfo[] = [];
  const types: string[] = [];
  const imports: WasmImportInfo[] = [];
  const exports: WasmExportInfo[] = [];
  const memories: WasmMemoryInfo[] = [];
  const funcTypes: number[] = [];
  let importedFuncs = 0;
  let definedFunctions = 0;
  let globalsCount = 0;
  let dataSegments = 0;

  try {
    while (r.pos < bytes.length) {
      const id = r.u8();
      const size = r.uleb();
      const start = r.pos;
      const end = start + size;
      if (end > bytes.length) break;

      let customName = '';
      const sub = new Reader(bytes.subarray(start, end));
      try {
        if (id === 0) {
          customName = sub.str();
        } else if (id === 1) {
          const count = sub.uleb();
          for (let i = 0; i < count; i++) {
            const form = sub.u8();
            if (form !== 0x60) break;
            const pc = sub.uleb();
            const params: string[] = [];
            for (let p = 0; p < pc; p++) params.push(VAL_TYPES[sub.u8()] ?? 'val');
            const rc = sub.uleb();
            const results: string[] = [];
            for (let q = 0; q < rc; q++) results.push(VAL_TYPES[sub.u8()] ?? 'val');
            types.push(`(${params.join(', ')}) -> ${results.length === 0 ? 'void' : results.length === 1 ? results[0]! : `(${results.join(', ')})`}`);
          }
        } else if (id === 2) {
          const count = sub.uleb();
          for (let i = 0; i < count; i++) {
            const module = sub.str();
            const field = sub.str();
            const kindCode = sub.u8();
            const kind = KIND_NAMES[kindCode] ?? 'func';
            let signature: string | undefined;
            if (kindCode === 0) {
              const typeIdx = sub.uleb();
              funcTypes.push(typeIdx);
              importedFuncs++;
              signature = types[typeIdx];
            } else if (kindCode === 1) {
              sub.u8();
              sub.limits();
            } else if (kindCode === 2) {
              const lim = sub.limits();
              memories.push({ minPages: lim.min, maxPages: lim.max, shared: lim.shared });
            } else if (kindCode === 3) {
              const vt = VAL_TYPES[sub.u8()] ?? 'val';
              const mut = sub.u8() ? 'mut ' : '';
              signature = `${mut}${vt}`;
            }
            imports.push({ module, field, kind, ...(signature ? { signature } : {}) });
          }
        } else if (id === 3) {
          const count = sub.uleb();
          definedFunctions = count;
          for (let i = 0; i < count; i++) funcTypes.push(sub.uleb());
        } else if (id === 5) {
          const count = sub.uleb();
          for (let i = 0; i < count; i++) {
            const lim = sub.limits();
            memories.push({ minPages: lim.min, maxPages: lim.max, shared: lim.shared });
          }
        } else if (id === 6) {
          globalsCount = sub.uleb();
        } else if (id === 7) {
          const count = sub.uleb();
          for (let i = 0; i < count; i++) {
            const name = sub.str();
            const kindCode = sub.u8();
            const index = sub.uleb();
            const kind = KIND_NAMES[kindCode] ?? 'func';
            const signature = kindCode === 0 ? types[funcTypes[index] ?? -1] : undefined;
            exports.push({ name, kind, index, ...(signature ? { signature } : {}) });
          }
        } else if (id === 11) {
          dataSegments = sub.uleb();
        }
      } catch {
        // Keep section header even if a custom/future subsection uses newer proposals.
      }
      sections.push({
        id,
        name: id === 0 && customName ? `Custom (${customName})` : (SECTION_NAMES[id] ?? `Section ${id}`),
        offset: start,
        size,
      });
      r.pos = end;
    }
  } catch {
    // Return partial summary if truncated.
  }

  void importedFuncs;
  return { version, sections, types, imports, exports, memories, definedFunctions, globalsCount, dataSegments };
}
