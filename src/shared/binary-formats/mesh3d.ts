/**
 * 3D mesh parser for Wavefront .obj, Binary & ASCII .stl, and ASCII .ply.
 * Computes triangle indices, face normals, bounding box, and bounding sphere
 * radius for 60fps interactive 3D viewport rendering.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Mesh3D {
  format: 'obj' | 'stl' | 'ply';
  /** Flat [x0, y0, z0, x1, y1, z1, ...] vertex positions. */
  vertices: Float32Array;
  /** Flat [i0, i1, i2, ...] triangle vertex indices. */
  triangles: Uint32Array;
  /** Flat [nx, ny, nz, ...] per-triangle unit normals. */
  faceNormals: Float32Array;
  vertexCount: number;
  triangleCount: number;
  min: Vec3;
  max: Vec3;
  center: Vec3;
  radius: number;
}

const dec = new TextDecoder('utf-8', { fatal: false });

function finalizeMesh(format: Mesh3D['format'], verts: number[], tris: number[]): Mesh3D | null {
  const vertexCount = Math.floor(verts.length / 3);
  const triangleCount = Math.floor(tris.length / 3);
  if (vertexCount === 0) return null;

  const vertices = new Float32Array(verts);
  const triangles = new Uint32Array(tris);
  const faceNormals = new Float32Array(triangleCount * 3);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const x = vertices[i * 3]!;
    const y = vertices[i * 3 + 1]!;
    const z = vertices[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  for (let t = 0; t < triangleCount; t++) {
    const a = triangles[t * 3]! * 3;
    const b = triangles[t * 3 + 1]! * 3;
    const c = triangles[t * 3 + 2]! * 3;
    const ux = (vertices[b] ?? 0) - (vertices[a] ?? 0);
    const uy = (vertices[b + 1] ?? 0) - (vertices[a + 1] ?? 0);
    const uz = (vertices[b + 2] ?? 0) - (vertices[a + 2] ?? 0);
    const vx = (vertices[c] ?? 0) - (vertices[a] ?? 0);
    const vy = (vertices[c + 1] ?? 0) - (vertices[a + 1] ?? 0);
    const vz = (vertices[c + 2] ?? 0) - (vertices[a + 2] ?? 0);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    faceNormals[t * 3] = nx / len;
    faceNormals[t * 3 + 1] = ny / len;
    faceNormals[t * 3 + 2] = nz / len;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 || 1;

  return {
    format,
    vertices,
    triangles,
    faceNormals,
    vertexCount,
    triangleCount,
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    center: { x: cx, y: cy, z: cz },
    radius,
  };
}

function parseObj(text: string): Mesh3D | null {
  const verts: number[] = [];
  const tris: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('v ')) {
      const parts = line.slice(2).trim().split(/\s+/);
      if (parts.length >= 3) {
        const x = Number(parts[0]);
        const y = Number(parts[1]);
        const z = Number(parts[2]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) verts.push(x, y, z);
      }
    } else if (line.startsWith('f ')) {
      const count = verts.length / 3;
      const idx = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((tok) => {
          const n = Number.parseInt(tok.split('/')[0]!, 10);
          return n < 0 ? count + n : n - 1;
        })
        .filter((n) => Number.isInteger(n) && n >= 0 && n < count);
      for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0]!, idx[i]!, idx[i + 1]!);
    }
  }
  return finalizeMesh('obj', verts, tris);
}

function parseStl(bytes: Uint8Array): Mesh3D | null {
  if (bytes.length >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    const head = dec.decode(bytes.subarray(0, Math.min(80, bytes.length)));
    if (triCount > 0 && triCount <= 2_000_000 && 84 + triCount * 50 === bytes.length && !/^solid\s[\s\S]*facet/i.test(head)) {
      const verts: number[] = [];
      const tris: number[] = [];
      let off = 84;
      for (let t = 0; t < triCount; t++) {
        // 12 bytes normal, then 3 × 12 bytes vertices, 2 bytes attr
        const base = t * 3;
        for (let v = 0; v < 3; v++) {
          const vo = off + 12 + v * 12;
          verts.push(view.getFloat32(vo, true), view.getFloat32(vo + 4, true), view.getFloat32(vo + 8, true));
        }
        tris.push(base, base + 1, base + 2);
        off += 50;
      }
      return finalizeMesh('stl', verts, tris);
    }
  }
  // ASCII STL
  const text = dec.decode(bytes);
  const verts: number[] = [];
  const tris: number[] = [];
  const matches = [...text.matchAll(/vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi)];
  for (let i = 0; i + 2 < matches.length; i += 3) {
    const base = verts.length / 3;
    for (let k = 0; k < 3; k++) {
      const m = matches[i + k]!;
      verts.push(Number(m[1]), Number(m[2]), Number(m[3]));
    }
    tris.push(base, base + 1, base + 2);
  }
  return finalizeMesh('stl', verts, tris);
}

function parsePly(bytes: Uint8Array): Mesh3D | null {
  const text = dec.decode(bytes);
  const lines = text.split(/\r?\n/);
  if (!lines[0]?.trim().startsWith('ply')) return null;
  let vertexCount = 0;
  let faceCount = 0;
  let headerEnd = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trim();
    const vm = /^element\s+vertex\s+(\d+)/i.exec(l);
    if (vm) vertexCount = Number(vm[1]);
    const fm = /^element\s+face\s+(\d+)/i.exec(l);
    if (fm) faceCount = Number(fm[1]);
    if (l === 'end_header') {
      headerEnd = i + 1;
      break;
    }
  }
  if (headerEnd < 0 || vertexCount === 0) return null;
  const verts: number[] = [];
  const tris: number[] = [];
  let row = headerEnd;
  for (let v = 0; v < vertexCount && row < lines.length; row++) {
    const l = lines[row]!.trim();
    if (!l) continue;
    const parts = l.split(/\s+/);
    if (parts.length >= 3) {
      verts.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
      v++;
    }
  }
  for (let f = 0; f < faceCount && row < lines.length; row++) {
    const l = lines[row]!.trim();
    if (!l) continue;
    const nums = l.split(/\s+/).map(Number);
    const n = nums[0] ?? 0;
    if (n >= 3 && nums.length >= n + 1) {
      for (let i = 2; i < n; i++) tris.push(nums[1]!, nums[i]!, nums[i + 1]!);
    }
    f++;
  }
  return finalizeMesh('ply', verts, tris);
}

export function parseMesh3D(ext: string, bytes: Uint8Array): Mesh3D | null {
  const e = ext.toLowerCase();
  if (e === 'obj') return parseObj(dec.decode(bytes));
  if (e === 'stl') return parseStl(bytes);
  if (e === 'ply') return parsePly(bytes);
  return null;
}
