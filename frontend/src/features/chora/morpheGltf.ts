/**
 * Zero-copy glTF 2.0 (.glb / .gltf) and STEP (ISO-10303-21) parser for 3D Morphe assemblies
 * (e.g. colliders.glb) rendered inside <ChoraCanvas /> in Work & Missions.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMP_UBYTE = 5121;
const COMP_USHORT = 5123;
const COMP_UINT = 5125;
const COMP_FLOAT = 5126;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoundingBox {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
  radius: number;
}

export interface MorpheMeshPart {
  id: string;
  name: string;
  /** Flat XYZ vertex positions (zero-copy Float32Array when untransformed in a GLB). */
  positions: Float32Array;
  /** Optional flat XYZ vertex normals. */
  normals?: Float32Array;
  /** Triangle index buffer (zero-copy Uint16Array or Uint32Array from GLB BIN chunk). */
  indices?: Uint16Array | Uint32Array;
  /** RGB color in [0, 1]. */
  color: [number, number, number];
  vertexCount: number;
  triangleCount: number;
  bounds: BoundingBox;
}

export interface MorpheScene {
  name: string;
  format: 'glb' | 'gltf' | 'step';
  generator?: string;
  parts: MorpheMeshPart[];
  bounds: BoundingBox;
  totalVertices: number;
  totalTriangles: number;
  /** Set when a STEP file is inspected without tessellated mesh geometry. */
  notice?: string;
}

interface GltfJson {
  asset?: { version?: string; generator?: string };
  buffers?: { byteLength: number; uri?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  materials?: { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  meshes?: { name?: string; primitives?: { attributes?: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  nodes?: { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  scenes?: { name?: string; nodes?: number[] }[];
  scene?: number;
}

export function isGlbBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === GLB_MAGIC && view.getUint32(4, true) === GLB_VERSION;
}

export function isStepText(text: string): boolean {
  return /^\s*ISO-10303-21\s*;/.test(text);
}

function emptyBounds(): BoundingBox {
  const zero = { x: 0, y: 0, z: 0 };
  return { min: zero, max: zero, center: zero, size: zero, radius: 1 };
}

function boundsOf(positions: Float32Array): BoundingBox {
  if (positions.length < 3) return emptyBounds();
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
  const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
  const radius = Math.max(0.001, Math.hypot(size.x, size.y, size.z) / 2);
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ }, center, size, radius };
}

function mergeBounds(boxes: BoundingBox[]): BoundingBox {
  if (!boxes.length) return emptyBounds();
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const b of boxes) {
    if (b.min.x < minX) minX = b.min.x; if (b.max.x > maxX) maxX = b.max.x;
    if (b.min.y < minY) minY = b.min.y; if (b.max.y > maxY) maxY = b.max.y;
    if (b.min.z < minZ) minZ = b.min.z; if (b.max.z > maxZ) maxZ = b.max.z;
  }
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
  const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
  const radius = Math.max(0.001, Math.hypot(size.x, size.y, size.z) / 2);
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ }, center, size, radius };
}

type Mat4 = Float32Array;
function identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}
function isIdentity(m: Mat4): boolean {
  return m[0] === 1 && m[5] === 1 && m[10] === 1 && m[15] === 1
    && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 0
    && m[6] === 0 && m[7] === 0 && m[8] === 0 && m[9] === 0
    && m[11] === 0 && m[12] === 0 && m[13] === 0 && m[14] === 0;
}
function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] = a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
    }
  }
  return out;
}
function trsMatrix(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]): Mat4 {
  const [x, y, z, w] = q;
  const [sx, sy, sz] = s;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return new Float32Array([
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]);
}
function nodeMatrix(node: NonNullable<GltfJson['nodes']>[number]): Mat4 {
  if (node.matrix && node.matrix.length === 16) return Float32Array.from(node.matrix);
  if (node.translation || node.rotation || node.scale) return trsMatrix(node.translation, node.rotation, node.scale);
  return identity();
}
function transformPositions(positions: Float32Array, m: Mat4): Float32Array {
  if (isIdentity(m)) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

const PALETTE: [number, number, number][] = [
  [0.28, 0.56, 0.85],
  [0.24, 0.68, 0.54],
  [0.86, 0.52, 0.24],
  [0.64, 0.45, 0.82],
  [0.78, 0.36, 0.42],
  [0.36, 0.68, 0.78],
];

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(',');
  if (comma < 0) throw new Error('Invalid glTF data URI.');
  const raw = atob(uri.slice(comma + 1));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function readVec3Float(gltf: GltfJson, accessorIndex: number, bin: { buffer: ArrayBuffer; byteOffset: number; byteLength: number }): Float32Array {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) throw new Error(`Missing glTF accessor ${accessorIndex}.`);
  if (acc.componentType !== COMP_FLOAT || acc.type !== 'VEC3') {
    throw new Error(`glTF accessor ${accessorIndex} must be FLOAT VEC3.`);
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`Missing glTF bufferView ${acc.bufferView}.`);
  const byteOffset = bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? 12;
  if (stride === 12 && byteOffset % 4 === 0 && byteOffset + acc.count * 12 <= bin.buffer.byteLength) {
    return new Float32Array(bin.buffer, byteOffset, acc.count * 3);
  }
  const view = new DataView(bin.buffer);
  const out = new Float32Array(acc.count * 3);
  for (let i = 0; i < acc.count; i++) {
    const at = byteOffset + i * stride;
    out[i * 3] = view.getFloat32(at, true);
    out[i * 3 + 1] = view.getFloat32(at + 4, true);
    out[i * 3 + 2] = view.getFloat32(at + 8, true);
  }
  return out;
}

function readIndices(gltf: GltfJson, accessorIndex: number, bin: { buffer: ArrayBuffer; byteOffset: number; byteLength: number }): Uint16Array | Uint32Array {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) throw new Error(`Missing glTF index accessor ${accessorIndex}.`);
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`Missing glTF bufferView ${acc.bufferView}.`);
  const byteOffset = bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (acc.componentType === COMP_USHORT) {
    if (byteOffset % 2 === 0) return new Uint16Array(bin.buffer, byteOffset, acc.count);
    const view = new DataView(bin.buffer);
    const out = new Uint16Array(acc.count);
    for (let i = 0; i < acc.count; i++) out[i] = view.getUint16(byteOffset + i * 2, true);
    return out;
  }
  if (acc.componentType === COMP_UINT) {
    if (byteOffset % 4 === 0) return new Uint32Array(bin.buffer, byteOffset, acc.count);
    const view = new DataView(bin.buffer);
    const out = new Uint32Array(acc.count);
    for (let i = 0; i < acc.count; i++) out[i] = view.getUint32(byteOffset + i * 4, true);
    return out;
  }
  if (acc.componentType === COMP_UBYTE) {
    const bytes = new Uint8Array(bin.buffer, byteOffset, acc.count);
    const out = new Uint16Array(acc.count);
    for (let i = 0; i < acc.count; i++) out[i] = bytes[i];
    return out;
  }
  throw new Error(`Unsupported glTF index component type ${acc.componentType}.`);
}

function parseGltfScene(gltf: GltfJson, bin: { buffer: ArrayBuffer; byteOffset: number; byteLength: number }, name: string, format: 'glb' | 'gltf'): MorpheScene {
  const parts: MorpheMeshPart[] = [];
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];

  const emitMesh = (meshIndex: number, world: Mat4, label?: string) => {
    const mesh = meshes[meshIndex];
    if (!mesh?.primitives?.length) return;
    mesh.primitives.forEach((prim, pIdx) => {
      const posAcc = prim.attributes?.POSITION;
      if (posAcc === undefined) return;
      const rawPos = readVec3Float(gltf, posAcc, bin);
      const positions = transformPositions(rawPos, world);
      const normals = prim.attributes?.NORMAL !== undefined ? readVec3Float(gltf, prim.attributes.NORMAL, bin) : undefined;
      const indices = prim.indices !== undefined ? readIndices(gltf, prim.indices, bin) : undefined;
      const matColor = prim.material !== undefined ? gltf.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor : undefined;
      const color: [number, number, number] = matColor && matColor.length >= 3
        ? [matColor[0], matColor[1], matColor[2]]
        : PALETTE[parts.length % PALETTE.length];
      const vertexCount = Math.floor(positions.length / 3);
      const triangleCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);
      const partName = label || mesh.name || `Collider ${parts.length + 1}`;
      parts.push({
        id: `${meshIndex}-${pIdx}-${parts.length}`,
        name: mesh.primitives!.length > 1 ? `${partName} #${pIdx + 1}` : partName,
        positions,
        normals,
        indices,
        color,
        vertexCount,
        triangleCount,
        bounds: boundsOf(positions),
      });
    });
  };

  if (nodes.length) {
    const sceneIdx = gltf.scene ?? 0;
    const roots = gltf.scenes?.[sceneIdx]?.nodes ?? nodes.map((_, i) => i);
    const visit = (idx: number, parent: Mat4) => {
      const node = nodes[idx];
      if (!node) return;
      const world = mulMat4(parent, nodeMatrix(node));
      if (node.mesh !== undefined) emitMesh(node.mesh, world, node.name);
      node.children?.forEach((child) => visit(child, world));
    };
    roots.forEach((root) => visit(root, identity()));
  } else {
    meshes.forEach((_, idx) => emitMesh(idx, identity()));
  }

  const bounds = mergeBounds(parts.map((p) => p.bounds));
  return {
    name,
    format,
    generator: gltf.asset?.generator,
    parts,
    bounds,
    totalVertices: parts.reduce((sum, p) => sum + p.vertexCount, 0),
    totalTriangles: parts.reduce((sum, p) => sum + p.triangleCount, 0),
  };
}

/** Parses a binary glTF 2.0 (.glb) buffer with zero-copy buffer views where untransformed. */
export function parseGlb(buffer: ArrayBuffer, name = 'colliders.glb'): MorpheScene {
  if (!isGlbBuffer(buffer)) throw new Error('File is not a valid glTF 2.0 binary (.glb).');
  const view = new DataView(buffer);
  const totalLen = view.getUint32(8, true);
  if (totalLen > buffer.byteLength) throw new Error('GLB header length exceeds buffer size.');

  let offset = 12;
  let gltf: GltfJson | undefined;
  let bin: { buffer: ArrayBuffer; byteOffset: number; byteLength: number } = { buffer, byteOffset: 0, byteLength: 0 };

  while (offset + 8 <= totalLen) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLen > totalLen) throw new Error('GLB chunk exceeds container length.');
    if (chunkType === CHUNK_JSON) {
      const jsonText = new TextDecoder('utf-8').decode(new Uint8Array(buffer, offset, chunkLen));
      gltf = JSON.parse(jsonText) as GltfJson;
    } else if (chunkType === CHUNK_BIN) {
      bin = { buffer, byteOffset: offset, byteLength: chunkLen };
    }
    offset += chunkLen;
  }
  if (!gltf) throw new Error('GLB file is missing its JSON chunk.');
  return parseGltfScene(gltf, bin, name, 'glb');
}

/** Parses a JSON .gltf document with embedded data URI buffer. */
export function parseGltfJson(text: string, name = 'assembly.gltf'): MorpheScene {
  const gltf = JSON.parse(text) as GltfJson;
  const uri = gltf.buffers?.[0]?.uri;
  if (!uri || !uri.startsWith('data:')) {
    throw new Error('Standalone .gltf files must embed their binary buffer as a data URI, or export as .glb.');
  }
  const bytes = decodeDataUri(uri);
  return parseGltfScene(gltf, { buffer: bytes.buffer as ArrayBuffer, byteOffset: bytes.byteOffset, byteLength: bytes.byteLength }, name, 'gltf');
}

/** Inspects an ISO-10303-21 STEP CAD file header and extracts solid/product part records for preview. */
export function parseStepMetadata(text: string, name = 'assembly.step'): MorpheScene {
  if (!isStepText(text)) throw new Error('File is not a valid ISO-10303-21 STEP file.');
  const products: string[] = [];
  const productRe = /PRODUCT\s*\(\s*'([^']*)'\s*,\s*'([^']*)'/gi;
  let match: RegExpExecArray | null;
  while ((match = productRe.exec(text)) !== null) {
    const label = (match[2] || match[1]).trim();
    if (label && !products.includes(label)) products.push(label);
  }
  const solids = (text.match(/MANIFOLD_SOLID_BREP\s*\(/gi) ?? []).length;
  const generatorMatch = /FILE_NAME\s*\([^)]*,'([^']*)'\s*,\s*'([^']*)'\s*\)/i.exec(text);
  const parts: MorpheMeshPart[] = (products.length ? products : ['STEP Assembly']).map((partName, i) => {
    const box = makeBoxGeometry(1.0, 0.6, 0.4, i * 1.4, 0, 0);
    return {
      id: `step-${i}`,
      name: partName,
      positions: box.positions,
      indices: box.indices,
      color: PALETTE[i % PALETTE.length],
      vertexCount: box.positions.length / 3,
      triangleCount: box.indices.length / 3,
      bounds: boundsOf(box.positions),
    };
  });
  return {
    name,
    format: 'step',
    generator: generatorMatch?.[1] || 'ISO-10303-21 STEP',
    parts,
    bounds: mergeBounds(parts.map((p) => p.bounds)),
    totalVertices: parts.reduce((sum, p) => sum + p.vertexCount, 0),
    totalTriangles: parts.reduce((sum, p) => sum + p.triangleCount, 0),
    notice: `STEP B-Rep (${solids} solid${solids === 1 ? '' : 's'}, ${products.length || 1} product${products.length === 1 ? '' : 's'}): showing schematic proxy bounds; export colliders.glb from Morphe for exact mesh tessellation.`,
  };
}

/** Auto-detects .glb, .gltf, or .step buffer and parses into a MorpheScene. */
export function parseMorpheAssembly(buffer: ArrayBuffer, name = 'colliders.glb', format?: 'glb' | 'gltf' | 'step'): MorpheScene {
  if (format === 'glb' || isGlbBuffer(buffer)) return parseGlb(buffer, name);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  if (format === 'step' || isStepText(text)) return parseStepMetadata(text, name);
  return parseGltfJson(text, name);
}

function makeBoxGeometry(w: number, h: number, d: number, cx = 0, cy = 0, cz = 0): { positions: Float32Array; indices: Uint16Array } {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const positions = new Float32Array([
    cx - hx, cy - hy, cz + hz, cx + hx, cy - hy, cz + hz, cx + hx, cy + hy, cz + hz, cx - hx, cy + hy, cz + hz,
    cx - hx, cy - hy, cz - hz, cx + hx, cy - hy, cz - hz, cx + hx, cy + hy, cz - hz, cx - hx, cy + hy, cz - hz,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, // front
    5, 4, 7, 5, 7, 6, // back
    4, 0, 3, 4, 3, 7, // left
    1, 5, 6, 1, 6, 2, // right
    3, 2, 6, 3, 6, 7, // top
    4, 5, 1, 4, 1, 0, // bottom
  ]);
  return { positions, indices };
}

/** Builds a valid binary glTF 2.0 (.glb) buffer from named box colliders (useful for Morphe previews and tests). */
export function encodeGlbBoxes(
  boxes: { name: string; size: [number, number, number]; offset?: [number, number, number]; color?: [number, number, number] }[],
  generator = 'Morphe Collider Exporter',
): ArrayBuffer {
  const binChunks: Uint8Array[] = [];
  let binLen = 0;
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const accessors: { bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[] = [];
  const materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[] } }[] = [];
  const meshes: { name: string; primitives: { attributes: { POSITION: number }; indices: number; material: number }[] }[] = [];
  const nodes: { name: string; mesh: number; translation?: number[] }[] = [];

  const appendBin = (typed: ArrayBufferView): number => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { binChunks.push(new Uint8Array(pad)); binLen += pad; }
    const idx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: typed.byteLength });
    binChunks.push(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength));
    binLen += typed.byteLength;
    return idx;
  };

  boxes.forEach((box, i) => {
    const [w, h, d] = box.size;
    const geom = makeBoxGeometry(w, h, d);
    const posView = appendBin(geom.positions);
    const idxView = appendBin(geom.indices);
    const b = boundsOf(geom.positions);
    const posAcc = accessors.length;
    accessors.push({ bufferView: posView, componentType: COMP_FLOAT, count: geom.positions.length / 3, type: 'VEC3', min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxView, componentType: COMP_USHORT, count: geom.indices.length, type: 'SCALAR' });
    const col = box.color ?? PALETTE[i % PALETTE.length];
    materials.push({ name: box.name, pbrMetallicRoughness: { baseColorFactor: [col[0], col[1], col[2], 1] } });
    meshes.push({ name: box.name, primitives: [{ attributes: { POSITION: posAcc }, indices: idxAcc, material: i }] });
    nodes.push({ name: box.name, mesh: i, ...(box.offset ? { translation: box.offset } : {}) });
  });

  const binPad = (4 - (binLen % 4)) % 4;
  if (binPad) { binChunks.push(new Uint8Array(binPad)); binLen += binPad; }

  const gltf: GltfJson = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ name: 'MorpheAssembly', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    buffers: [{ byteLength: binLen }],
    bufferViews,
    accessors,
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonLen = jsonRaw.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLen, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonRaw.byteLength + i] = 0x20;
  const binHeader = 20 + jsonLen;
  view.setUint32(binHeader, binLen, true);
  view.setUint32(binHeader + 4, CHUNK_BIN, true);
  let at = binHeader + 8;
  for (const chunk of binChunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out.buffer;
}

/** Sample Morphe enclosure + PCB + heatsink collider assembly (colliders.glb) for Work & Missions preview. */
export function demoMorpheGlb(): ArrayBuffer {
  return encodeGlbBoxes([
    { name: 'enclosure_base', size: [1.6, 0.18, 1.1], offset: [0, -0.35, 0], color: [0.32, 0.44, 0.58] },
    { name: 'main_pcb', size: [1.4, 0.06, 0.92], offset: [0, -0.18, 0], color: [0.18, 0.62, 0.42] },
    { name: 'heatsink_fin_array', size: [0.55, 0.36, 0.55], offset: [-0.28, 0.08, 0], color: [0.76, 0.56, 0.28] },
    { name: 'power_stage_collider', size: [0.42, 0.26, 0.64], offset: [0.38, 0.03, 0], color: [0.68, 0.36, 0.44] },
  ]);
}
