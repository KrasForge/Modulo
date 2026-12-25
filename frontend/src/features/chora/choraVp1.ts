import type { GraphData } from './GraphPicture';

export const CHORAVP1_PLUGIN_ID = 'knowledge.chora_graph_explorer';
export const CHORAVP1_MAGIC = 'CHORAVP1';
export const CHORAVP1_VERSION = 1;
export const CHORAVP1_HEADER_BYTES = 64;
export const CHORAVP1_RECORD_BYTES = 64;
export const CHORAVP1_RECORD_TYPE_NODE = 1;
export const CHORAVP1_RECORD_TYPE_EDGE = 2;

export const CHORAVP1_FLAG_BITEMPORAL = 1 << 0;
export const CHORAVP1_FLAG_CENTRALITY_OVERLAY = 1 << 1;

export const CHORAVP1_NODE_FLAG_ACTIVE = 1 << 0;
export const CHORAVP1_NODE_FLAG_CONTRADICTED = 1 << 1;
export const CHORAVP1_NODE_FLAG_LOGOS_INFERRED = 1 << 2;

export const CHORAVP1_EDGE_FLAG_REFUTES = 1 << 0;
export const CHORAVP1_EDGE_FLAG_CONTRADICTED = 1 << 1;
export const CHORAVP1_EDGE_FLAG_LOGOS_INFERRED = 1 << 2;

export interface ChoraVp1Header {
  version: number;
  flags: number;
  nodeCount: number;
  edgeCount: number;
  frameTick: number;
  validAtEpochMs: number;
  knownAtEpochMs: number;
  masterSeed: bigint;
  digestPrefixHex: string;
  recordStride: number;
}

export interface ChoraVp1Node {
  nodeId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  centrality: number;
  clusterId: number;
  statusFlags: number;
  label: string;
}

export interface ChoraVp1Edge {
  edgeId: number;
  sourceNodeId: number;
  targetNodeId: number;
  weight: number;
  confidence: number;
  edgeFlags: number;
  predicate: string;
}

export interface ChoraVp1Frame {
  pluginId: typeof CHORAVP1_PLUGIN_ID;
  storage: 'stateless_projector';
  readOnly: true;
  dbWrites: 0;
  frameBytes: number;
  header: ChoraVp1Header;
  nodes: ChoraVp1Node[];
  edges: ChoraVp1Edge[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function writeFixedUtf8(target: Uint8Array, offset: number, width: number, text: string): void {
  const bytes = encoder.encode(text ?? '');
  let len = Math.min(bytes.length, width);
  while (len > 0 && len < bytes.length && (bytes[len] & 0xc0) === 0x80) {
    len -= 1;
  }
  target.fill(0, offset, offset + width);
  target.set(bytes.subarray(0, len), offset);
}

function readFixedUtf8(source: Uint8Array, offset: number, width: number): string {
  let end = 0;
  while (end < width && source[offset + end] !== 0) {
    end += 1;
  }
  return decoder.decode(source.subarray(offset, offset + end));
}

function assertFinite(value: number, field: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`CHORAVP1 non-finite float in ${field}`);
  }
}

/**
 * Encodes a cache-line-aligned 64-byte-strided `CHORAVP1` bitemporal KG layout frame.
 * Matches `com.modulo.chora.ChoraVp1Codec` byte-for-byte.
 */
export function encodeChoraVp1Frame(input: {
  flags?: number;
  frameTick?: number;
  validAtEpochMs: number;
  knownAtEpochMs: number;
  masterSeed?: bigint | number;
  nodes: readonly ChoraVp1Node[];
  edges: readonly ChoraVp1Edge[];
}): ArrayBuffer {
  const totalBytes = CHORAVP1_HEADER_BYTES + (input.nodes.length + input.edges.length) * CHORAVP1_RECORD_BYTES;
  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Header (64 bytes, little-endian)
  writeFixedUtf8(bytes, 0, 8, CHORAVP1_MAGIC);
  view.setUint16(8, CHORAVP1_VERSION, true);
  view.setUint16(10, (input.flags ?? (CHORAVP1_FLAG_BITEMPORAL | CHORAVP1_FLAG_CENTRALITY_OVERLAY)) & 0xffff, true);
  view.setUint32(12, input.nodes.length, true);
  view.setUint32(16, input.edges.length, true);
  view.setUint32(20, input.frameTick ?? 0, true);
  view.setBigInt64(24, BigInt(Math.trunc(input.validAtEpochMs)), true);
  view.setBigInt64(32, BigInt(Math.trunc(input.knownAtEpochMs)), true);
  view.setBigInt64(40, BigInt(input.masterSeed ?? 0), true);
  view.setBigUint64(48, 0n, true);
  view.setUint32(56, CHORAVP1_RECORD_BYTES, true);
  view.setUint32(60, 0, true);

  let offset = CHORAVP1_HEADER_BYTES;
  for (const node of input.nodes) {
    assertFinite(node.x, 'node.x');
    assertFinite(node.y, 'node.y');
    assertFinite(node.z, 'node.z');
    assertFinite(node.radius, 'node.radius');
    assertFinite(node.centrality, 'node.centrality');
    view.setUint32(offset + 0, CHORAVP1_RECORD_TYPE_NODE, true);
    view.setUint32(offset + 4, node.nodeId >>> 0, true);
    view.setFloat32(offset + 8, node.x, true);
    view.setFloat32(offset + 12, node.y, true);
    view.setFloat32(offset + 16, node.z, true);
    view.setFloat32(offset + 20, node.radius, true);
    view.setFloat32(offset + 24, node.centrality, true);
    view.setUint32(offset + 28, node.clusterId >>> 0, true);
    view.setUint32(offset + 32, node.statusFlags >>> 0, true);
    writeFixedUtf8(bytes, offset + 36, 28, node.label);
    offset += CHORAVP1_RECORD_BYTES;
  }

  for (const edge of input.edges) {
    assertFinite(edge.weight, 'edge.weight');
    assertFinite(edge.confidence, 'edge.confidence');
    view.setUint32(offset + 0, CHORAVP1_RECORD_TYPE_EDGE, true);
    view.setUint32(offset + 4, edge.edgeId >>> 0, true);
    view.setUint32(offset + 8, edge.sourceNodeId >>> 0, true);
    view.setUint32(offset + 12, edge.targetNodeId >>> 0, true);
    view.setFloat32(offset + 16, edge.weight, true);
    view.setFloat32(offset + 20, edge.confidence, true);
    view.setUint32(offset + 24, edge.edgeFlags >>> 0, true);
    view.setUint32(offset + 28, 0, true);
    writeFixedUtf8(bytes, offset + 32, 32, edge.predicate);
    offset += CHORAVP1_RECORD_BYTES;
  }

  // Deterministic 64-bit FNV-1a body digest prefix when encoding on client
  let fnv = 0xcbf29ce484222325n;
  for (let i = CHORAVP1_HEADER_BYTES; i < bytes.length; i += 1) {
    fnv ^= BigInt(bytes[i]);
    fnv = (fnv * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  view.setBigUint64(48, fnv, true);

  return buffer;
}

/**
 * Decodes and validates a 64-byte-strided `CHORAVP1` binary viewport buffer strictly in memory
 * (stateless projector: zero database writes).
 */
export function decodeChoraVp1Frame(input: ArrayBuffer | Uint8Array): ChoraVp1Frame {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < CHORAVP1_HEADER_BYTES || bytes.byteLength % CHORAVP1_RECORD_BYTES !== 0) {
    throw new Error(`Invalid CHORAVP1 alignment: expected multiple of 64 bytes, got ${bytes.byteLength}.`);
  }
  const magic = decoder.decode(bytes.subarray(0, 8));
  if (magic !== CHORAVP1_MAGIC) {
    throw new Error(`Invalid CHORAVP1 magic: expected "${CHORAVP1_MAGIC}", got "${magic}".`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(8, true);
  if (version !== CHORAVP1_VERSION) {
    throw new Error(`Unsupported CHORAVP1 version: ${version}.`);
  }
  const flags = view.getUint16(10, true);
  const nodeCount = view.getUint32(12, true);
  const edgeCount = view.getUint32(16, true);
  const frameTick = view.getUint32(20, true);
  const validAtEpochMs = Number(view.getBigInt64(24, true));
  const knownAtEpochMs = Number(view.getBigInt64(32, true));
  const masterSeed = view.getBigInt64(40, true);
  const digestPrefix = view.getBigUint64(48, true);
  const recordStride = view.getUint32(56, true);

  if (recordStride !== CHORAVP1_RECORD_BYTES) {
    throw new Error(`Invalid CHORAVP1 record stride: expected 64, got ${recordStride}.`);
  }
  const expectedLength = CHORAVP1_HEADER_BYTES + (nodeCount + edgeCount) * CHORAVP1_RECORD_BYTES;
  if (bytes.byteLength !== expectedLength) {
    throw new Error(`CHORAVP1 length mismatch: header declares ${expectedLength} bytes, buffer has ${bytes.byteLength}.`);
  }

  const nodes: ChoraVp1Node[] = [];
  const nodeIds = new Set<number>();
  let offset = CHORAVP1_HEADER_BYTES;
  for (let i = 0; i < nodeCount; i += 1) {
    const recType = view.getUint32(offset + 0, true);
    if (recType !== CHORAVP1_RECORD_TYPE_NODE) {
      throw new Error(`Invalid CHORAVP1 node record type at index ${i}: ${recType}.`);
    }
    const node: ChoraVp1Node = {
      nodeId: view.getUint32(offset + 4, true),
      x: view.getFloat32(offset + 8, true),
      y: view.getFloat32(offset + 12, true),
      z: view.getFloat32(offset + 16, true),
      radius: view.getFloat32(offset + 20, true),
      centrality: view.getFloat32(offset + 24, true),
      clusterId: view.getUint32(offset + 28, true),
      statusFlags: view.getUint32(offset + 32, true),
      label: readFixedUtf8(bytes, offset + 36, 28),
    };
    assertFinite(node.x, 'node.x');
    assertFinite(node.y, 'node.y');
    assertFinite(node.z, 'node.z');
    assertFinite(node.radius, 'node.radius');
    assertFinite(node.centrality, 'node.centrality');
    nodeIds.add(node.nodeId);
    nodes.push(node);
    offset += CHORAVP1_RECORD_BYTES;
  }

  const edges: ChoraVp1Edge[] = [];
  for (let i = 0; i < edgeCount; i += 1) {
    const recType = view.getUint32(offset + 0, true);
    if (recType !== CHORAVP1_RECORD_TYPE_EDGE) {
      throw new Error(`Invalid CHORAVP1 edge record type at index ${i}: ${recType}.`);
    }
    const edge: ChoraVp1Edge = {
      edgeId: view.getUint32(offset + 4, true),
      sourceNodeId: view.getUint32(offset + 8, true),
      targetNodeId: view.getUint32(offset + 12, true),
      weight: view.getFloat32(offset + 16, true),
      confidence: view.getFloat32(offset + 20, true),
      edgeFlags: view.getUint32(offset + 24, true),
      predicate: readFixedUtf8(bytes, offset + 32, 32),
    };
    assertFinite(edge.weight, 'edge.weight');
    assertFinite(edge.confidence, 'edge.confidence');
    if (nodeIds.size > 0 && (!nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId))) {
      throw new Error(`CHORAVP1 edge ${edge.edgeId} references unknown node endpoint.`);
    }
    edges.push(edge);
    offset += CHORAVP1_RECORD_BYTES;
  }

  return {
    pluginId: CHORAVP1_PLUGIN_ID,
    storage: 'stateless_projector',
    readOnly: true,
    dbWrites: 0,
    frameBytes: bytes.byteLength,
    header: {
      version,
      flags,
      nodeCount,
      edgeCount,
      frameTick,
      validAtEpochMs,
      knownAtEpochMs,
      masterSeed,
      digestPrefixHex: digestPrefix.toString(16).padStart(16, '0'),
      recordStride,
    },
    nodes,
    edges,
  };
}

/** Projects a decoded `CHORAVP1` frame into `<GraphPicture />` typed arrays with zero DB writes. */
export function choraVp1ToGraphData(frame: ChoraVp1Frame): GraphData {
  const indexById = new Map<number, number>();
  const positions = new Float32Array(frame.nodes.length * 2);
  const sizes = new Float32Array(frame.nodes.length);
  const clusters = new Uint32Array(frame.nodes.length);
  const names: string[] = [];

  frame.nodes.forEach((node, idx) => {
    indexById.set(node.nodeId, idx);
    positions[idx * 2] = node.x;
    positions[idx * 2 + 1] = node.y;
    sizes[idx] = Math.max(1, node.radius);
    clusters[idx] = node.clusterId;
    names.push(node.label || `Node ${node.nodeId}`);
  });

  const edgeIndices: number[] = [];
  for (const edge of frame.edges) {
    const from = indexById.get(edge.sourceNodeId);
    const to = indexById.get(edge.targetNodeId);
    if (from !== undefined && to !== undefined) {
      edgeIndices.push(from, to);
    }
  }

  return {
    positions,
    edges: Uint32Array.from(edgeIndices),
    sizes,
    clusters,
    names,
  };
}
