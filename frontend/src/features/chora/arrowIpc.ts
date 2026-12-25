/**
 * Zero-copy Apache Arrow IPC (File & Stream) reader and writer for <ChoraCanvas />.
 *
 * Numeric column data buffers are exposed directly as TypedArray views over the caller's
 * ArrayBuffer (view.buffer === inputBuffer) with zero intermediate copies.
 */
import type { Timeline } from '@/vendor/chora';
import type { GraphData } from './GraphPicture';

const ARROW_FILE_MAGIC = 'ARROW1';
const CONTINUATION_MARKER = 0xffffffff;
const HEADER_SCHEMA = 1;
const HEADER_RECORD_BATCH = 3;

const TYPE_INT = 2;
const TYPE_FLOATING_POINT = 3;
const TYPE_UTF8 = 5;
const TYPE_FIXED_SIZE_LIST = 16;

const PRECISION_SINGLE = 1;
const PRECISION_DOUBLE = 2;

export type ArrowNumericArray = Float32Array | Float64Array | Int32Array | Uint32Array | Uint8Array;
export type ArrowColumnData = ArrowNumericArray | string[];

export interface ArrowColumn {
  name: string;
  type: 'float32' | 'float64' | 'int32' | 'uint32' | 'uint8' | 'utf8' | 'fixed_size_list_float32';
  listSize?: number;
  length: number;
  data: ArrowColumnData;
}

export interface ArrowTable {
  rowCount: number;
  columns: Record<string, ArrowColumn>;
  metadata: Record<string, string>;
}

interface ParsedField {
  name: string;
  type: ArrowColumn['type'];
  listSize?: number;
}

interface Flatbuf {
  view: DataView;
  bytes: Uint8Array;
}

function fbRoot(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return offset + view.getUint32(offset, true);
}

function fbFieldPos(fb: Flatbuf, table: number, index: number): number {
  const vtable = table - fb.view.getInt32(table, true);
  const vtableLen = fb.view.getUint16(vtable, true);
  const slot = 4 + index * 2;
  if (slot >= vtableLen) return 0;
  const rel = fb.view.getUint16(vtable + slot, true);
  return rel === 0 ? 0 : table + rel;
}

function fbUint8(fb: Flatbuf, table: number, index: number, fallback = 0): number {
  const pos = fbFieldPos(fb, table, index);
  return pos ? fb.view.getUint8(pos) : fallback;
}

function fbInt16(fb: Flatbuf, table: number, index: number, fallback = 0): number {
  const pos = fbFieldPos(fb, table, index);
  return pos ? fb.view.getInt16(pos, true) : fallback;
}

function fbInt32(fb: Flatbuf, table: number, index: number, fallback = 0): number {
  const pos = fbFieldPos(fb, table, index);
  return pos ? fb.view.getInt32(pos, true) : fallback;
}

function fbBool(fb: Flatbuf, table: number, index: number, fallback = false): boolean {
  return fbUint8(fb, table, index, fallback ? 1 : 0) !== 0;
}

function fbInt64(fb: Flatbuf, table: number, index: number, fallback = 0): number {
  const pos = fbFieldPos(fb, table, index);
  if (!pos) return fallback;
  const lo = fb.view.getUint32(pos, true);
  const hi = fb.view.getInt32(pos + 4, true);
  return hi * 0x100000000 + lo;
}

function fbTable(fb: Flatbuf, table: number, index: number): number {
  const pos = fbFieldPos(fb, table, index);
  return pos ? pos + fb.view.getUint32(pos, true) : 0;
}

function fbString(fb: Flatbuf, table: number, index: number): string {
  const pos = fbFieldPos(fb, table, index);
  if (!pos) return '';
  const start = pos + fb.view.getUint32(pos, true);
  const len = fb.view.getUint32(start, true);
  return new TextDecoder('utf-8').decode(fb.bytes.subarray(start + 4, start + 4 + len));
}

function fbVector(fb: Flatbuf, table: number, index: number): { start: number; length: number } {
  const pos = fbFieldPos(fb, table, index);
  if (!pos) return { start: 0, length: 0 };
  const vec = pos + fb.view.getUint32(pos, true);
  return { start: vec + 4, length: fb.view.getUint32(vec, true) };
}

function readMetadataMap(fb: Flatbuf, table: number, fieldIndex: number): Record<string, string> {
  const out: Record<string, string> = {};
  const vec = fbVector(fb, table, fieldIndex);
  for (let i = 0; i < vec.length; i++) {
    const elemPos = vec.start + i * 4;
    const kv = elemPos + fb.view.getUint32(elemPos, true);
    const key = fbString(fb, kv, 0);
    if (key) out[key] = fbString(fb, kv, 1);
  }
  return out;
}

function parseField(fb: Flatbuf, fieldTable: number): ParsedField {
  const name = fbString(fb, fieldTable, 0);
  const typeTag = fbUint8(fb, fieldTable, 2);
  const typeTable = fbTable(fb, fieldTable, 3);
  if (typeTag === TYPE_FLOATING_POINT) {
    const precision = fbInt16(fb, typeTable, 0, PRECISION_SINGLE);
    if (precision === PRECISION_SINGLE) return { name, type: 'float32' };
    if (precision === PRECISION_DOUBLE) return { name, type: 'float64' };
    throw new Error(`Unsupported Arrow float precision ${precision} on column "${name}".`);
  }
  if (typeTag === TYPE_INT) {
    const bitWidth = fbInt32(fb, typeTable, 0, 32);
    const signed = fbBool(fb, typeTable, 1, false);
    if (bitWidth === 32 && !signed) return { name, type: 'uint32' };
    if (bitWidth === 32 && signed) return { name, type: 'int32' };
    if (bitWidth === 8 && !signed) return { name, type: 'uint8' };
    throw new Error(`Unsupported Arrow integer (${signed ? 'i' : 'u'}${bitWidth}) on column "${name}".`);
  }
  if (typeTag === TYPE_UTF8) return { name, type: 'utf8' };
  if (typeTag === TYPE_FIXED_SIZE_LIST) {
    const listSize = fbInt32(fb, typeTable, 0, 0);
    const children = fbVector(fb, fieldTable, 5);
    if (children.length !== 1) throw new Error(`FixedSizeList column "${name}" must have one child field.`);
    const childPos = children.start;
    const child = parseField(fb, childPos + fb.view.getUint32(childPos, true));
    if (child.type !== 'float32') throw new Error(`Only FixedSizeList<Float32> is supported on column "${name}".`);
    return { name, type: 'fixed_size_list_float32', listSize };
  }
  throw new Error(`Unsupported Arrow column type ${typeTag} on column "${name}".`);
}

/** Detects Apache Arrow IPC File ("ARROW1\0\0") or IPC Stream (0xFFFFFFFF continuation) buffers. */
export function isArrowIpc(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const bytes = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  if (bytes[0] === 0x41 && bytes[1] === 0x52 && bytes[2] === 0x52 && bytes[3] === 0x4f && bytes[4] === 0x57 && bytes[5] === 0x31) {
    return true;
  }
  const view = new DataView(buffer);
  if (view.getUint32(0, true) === CONTINUATION_MARKER) {
    const metaSize = view.getInt32(4, true);
    return metaSize > 0 && 8 + metaSize <= buffer.byteLength;
  }
  return false;
}

/**
 * Parses an Apache Arrow IPC File or Stream buffer into zero-copy typed-array column views.
 * Every numeric column view shares the caller's underlying ArrayBuffer without copying.
 */
export function readArrowIpc(buffer: ArrayBuffer): ArrowTable {
  if (buffer.byteLength < 12) throw new Error('Arrow IPC buffer is too small.');
  const allBytes = new Uint8Array(buffer);
  const fullView = new DataView(buffer);
  let pos = 0;
  let end = buffer.byteLength;

  // Arrow IPC File format: 6-byte magic + 2-byte padding, footer + 4-byte footer len + 6-byte magic at end.
  if (new TextDecoder().decode(allBytes.subarray(0, 6)) === ARROW_FILE_MAGIC) {
    if (buffer.byteLength < 18 || new TextDecoder().decode(allBytes.subarray(buffer.byteLength - 6)) !== ARROW_FILE_MAGIC) {
      throw new Error('Arrow IPC file is missing its trailing ARROW1 magic.');
    }
    const footerLen = fullView.getInt32(buffer.byteLength - 10, true);
    if (footerLen < 0 || buffer.byteLength - 10 - footerLen < 8) {
      throw new Error('Arrow IPC file footer length is out of bounds.');
    }
    pos = 8;
    end = buffer.byteLength - 10 - footerLen;
  }

  let fields: ParsedField[] | undefined;
  let metadata: Record<string, string> = {};
  let rowCount = 0;
  let columns: Record<string, ArrowColumn> | undefined;

  while (pos + 4 <= end) {
    let metaLen = fullView.getInt32(pos, true);
    pos += 4;
    if ((metaLen >>> 0) === CONTINUATION_MARKER) {
      if (pos + 4 > end) break;
      metaLen = fullView.getInt32(pos, true);
      pos += 4;
    }
    if (metaLen === 0) break;
    if (metaLen < 0 || pos + metaLen > end) throw new Error('Arrow IPC message metadata length is out of bounds.');

    const metaBytes = allBytes.subarray(pos, pos + metaLen);
    const fb: Flatbuf = { view: new DataView(buffer, pos, metaLen), bytes: metaBytes };
    const message = fbRoot(metaBytes, 0);
    const headerType = fbUint8(fb, message, 1);
    const header = fbTable(fb, message, 2);
    const bodyLength = fbInt64(fb, message, 3, 0);
    pos += metaLen;
    if (bodyLength < 0 || pos + bodyLength > end) throw new Error('Arrow IPC message body length is out of bounds.');
    const bodyStart = pos;
    pos += bodyLength;

    if (headerType === HEADER_SCHEMA) {
      const vec = fbVector(fb, header, 1);
      fields = [];
      for (let i = 0; i < vec.length; i++) {
        const elemPos = vec.start + i * 4;
        fields.push(parseField(fb, elemPos + fb.view.getUint32(elemPos, true)));
      }
      metadata = { ...metadata, ...readMetadataMap(fb, header, 2) };
    } else if (headerType === HEADER_RECORD_BATCH) {
      if (!fields) throw new Error('Arrow IPC RecordBatch arrived before Schema.');
      if (fbTable(fb, header, 3) !== 0) {
        throw new Error('Compressed Arrow IPC record batches cannot be ingested zero-copy.');
      }
      const batchRows = fbInt64(fb, header, 0, 0);
      const bufVec = fbVector(fb, header, 2);
      const buffers: { offset: number; length: number }[] = [];
      for (let i = 0; i < bufVec.length; i++) {
        const structPos = bufVec.start + i * 16;
        const offLo = fb.view.getUint32(structPos, true);
        const offHi = fb.view.getInt32(structPos + 4, true);
        const lenLo = fb.view.getUint32(structPos + 8, true);
        const lenHi = fb.view.getInt32(structPos + 12, true);
        buffers.push({ offset: offHi * 0x100000000 + offLo, length: lenHi * 0x100000000 + lenLo });
      }

      const batchCols: Record<string, ArrowColumn> = {};
      let bufIdx = 0;
      const takeBuf = () => {
        if (bufIdx >= buffers.length) throw new Error('Arrow IPC RecordBatch has fewer buffers than required by its schema.');
        const entry = buffers[bufIdx++];
        const absStart = bodyStart + entry.offset;
        if (entry.offset < 0 || entry.length < 0 || absStart + entry.length > bodyStart + bodyLength) {
          throw new Error('Arrow IPC buffer slice exceeds record batch body.');
        }
        return { absStart, length: entry.length };
      };

      for (const field of fields) {
        if (field.type === 'utf8') {
          takeBuf(); // validity bitmap
          const offBuf = takeBuf();
          const dataBuf = takeBuf();
          const offsets = new Int32Array(buffer, offBuf.absStart, batchRows + 1);
          const decoder = new TextDecoder('utf-8');
          const strings: string[] = new Array<string>(batchRows);
          for (let r = 0; r < batchRows; r++) {
            strings[r] = decoder.decode(allBytes.subarray(dataBuf.absStart + offsets[r], dataBuf.absStart + offsets[r + 1]));
          }
          batchCols[field.name] = { name: field.name, type: 'utf8', length: batchRows, data: strings };
          continue;
        }
        if (field.type === 'fixed_size_list_float32') {
          takeBuf(); // parent validity bitmap
          takeBuf(); // child validity bitmap
          const valuesBuf = takeBuf();
          const count = batchRows * (field.listSize ?? 0);
          if (valuesBuf.absStart % 4 !== 0 || valuesBuf.length < count * 4) {
            throw new Error(`Arrow FixedSizeList column "${field.name}" is misaligned or truncated.`);
          }
          batchCols[field.name] = {
            name: field.name,
            type: 'fixed_size_list_float32',
            listSize: field.listSize,
            length: batchRows,
            data: new Float32Array(buffer, valuesBuf.absStart, count),
          };
          continue;
        }
        takeBuf(); // validity bitmap
        const valuesBuf = takeBuf();
        let data: ArrowNumericArray;
        if (field.type === 'float32') {
          if (valuesBuf.absStart % 4 !== 0 || valuesBuf.length < batchRows * 4) throw new Error(`Arrow Float32 column "${field.name}" is misaligned or truncated.`);
          data = new Float32Array(buffer, valuesBuf.absStart, batchRows);
        } else if (field.type === 'float64') {
          if (valuesBuf.absStart % 8 !== 0 || valuesBuf.length < batchRows * 8) throw new Error(`Arrow Float64 column "${field.name}" is misaligned or truncated.`);
          data = new Float64Array(buffer, valuesBuf.absStart, batchRows);
        } else if (field.type === 'uint32') {
          if (valuesBuf.absStart % 4 !== 0 || valuesBuf.length < batchRows * 4) throw new Error(`Arrow Uint32 column "${field.name}" is misaligned or truncated.`);
          data = new Uint32Array(buffer, valuesBuf.absStart, batchRows);
        } else if (field.type === 'int32') {
          if (valuesBuf.absStart % 4 !== 0 || valuesBuf.length < batchRows * 4) throw new Error(`Arrow Int32 column "${field.name}" is misaligned or truncated.`);
          data = new Int32Array(buffer, valuesBuf.absStart, batchRows);
        } else {
          if (valuesBuf.length < batchRows) throw new Error(`Arrow Uint8 column "${field.name}" is truncated.`);
          data = new Uint8Array(buffer, valuesBuf.absStart, batchRows);
        }
        batchCols[field.name] = { name: field.name, type: field.type, length: batchRows, data };
      }

      rowCount = batchRows;
      columns = batchCols;
      break;
    }
  }

  if (!fields || !columns) throw new Error('Arrow IPC buffer contains no Schema and RecordBatch.');
  return { rowCount, columns, metadata };
}

/** Converts a parsed zero-copy ArrowTable into a Graph, Field, or Timeline source for <ChoraCanvas />. */
export function arrowTableToPicture(table: ArrowTable):
  | { kind: 'graph'; graph: GraphData }
  | { kind: 'field'; size: [number, number]; values: Float32Array }
  | { kind: 'timeline'; timeline: Timeline } {
  const kind = table.metadata['chora.kind'];
  const cols = table.columns;

  if (kind === 'field' || cols['field.value']) {
    const col = cols['field.value'] ?? cols.value;
    if (!col || !(col.data instanceof Float32Array)) throw new Error('Arrow field table requires a Float32 "field.value" or "value" column.');
    const width = Number(table.metadata['chora.width'] ?? 0);
    const height = Number(table.metadata['chora.height'] ?? 0);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > col.data.length) {
      throw new Error('Arrow field metadata requires valid positive "chora.width" and "chora.height".');
    }
    return { kind: 'field', size: [width, height], values: col.data };
  }

  if (kind === 'graph' || cols['node.position'] || (cols.x && cols.y)) {
    let positions: Float32Array;
    const posCol = cols['node.position'];
    if (posCol && posCol.data instanceof Float32Array) {
      positions = posCol.data;
    } else if (cols.x?.data instanceof Float32Array && cols.y?.data instanceof Float32Array) {
      const n = Math.min(cols.x.data.length, cols.y.data.length);
      positions = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        positions[i * 2] = cols.x.data[i];
        positions[i * 2 + 1] = cols.y.data[i];
      }
    } else {
      throw new Error('Arrow graph table requires Float32 "node.position" or "x"/"y" columns.');
    }
    const sizesCol = cols['node.size'] ?? cols.size;
    const clustersCol = cols['node.cluster'] ?? cols.cluster;
    const edgesCol = cols['edge.nodes'] ?? cols.edges;
    const namesCol = cols['node.name'] ?? cols.name;
    return {
      kind: 'graph',
      graph: {
        positions,
        sizes: sizesCol?.data instanceof Float32Array ? sizesCol.data : undefined,
        clusters: clustersCol?.data instanceof Uint32Array ? clustersCol.data : undefined,
        edges: edgesCol?.data instanceof Uint32Array ? edgesCol.data : undefined,
        names: Array.isArray(namesCol?.data) ? namesCol.data : undefined,
      },
    };
  }

  const series = Object.values(cols)
    .filter((col) => col.name !== 'tick' && (col.data instanceof Float32Array || col.data instanceof Float64Array || col.data instanceof Int32Array || col.data instanceof Uint32Array))
    .map((col) => ({
      name: col.name,
      unit: table.metadata[`chora.unit.${col.name}`] ?? '',
      values: col.data as ArrayLike<number>,
    }));
  if (!series.length) throw new Error('Arrow table has no numeric series, graph positions, or field values.');
  const length = table.rowCount;
  const unit = table.metadata['chora.time_unit'] ?? 'tick';
  return {
    kind: 'timeline',
    timeline: {
      source: 'chora',
      length,
      series,
      events: [],
      lanes: [],
      marks: [],
      where: (position: number) => `${unit} ${position}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Minimal standards-compliant Apache Arrow IPC encoder (File or Stream format)
// ---------------------------------------------------------------------------

export interface ArrowEncodeColumn {
  name: string;
  data: Float32Array | Float64Array | Int32Array | Uint32Array | Uint8Array | string[];
  /** When set on a Float32Array, encodes as FixedSizeList<Float32>(listSize) for zero-copy pairs/vectors. */
  listSize?: number;
}

class FlatBuilder {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  private space = 256;
  private vtable: number[] = [];
  private objectStart = 0;

  private grow(needed: number) {
    while (this.space < needed) {
      const next = new Uint8Array(this.buf.length * 2);
      const offset = next.length - this.buf.length;
      next.set(this.buf, offset);
      this.space += offset;
      this.buf = next;
      this.view = new DataView(this.buf.buffer);
    }
  }

  private prep(size: number, additional = 0) {
    const align = (~(this.buf.length - this.space + additional) + 1) & (size - 1);
    this.grow(align + size + additional);
    this.space -= align;
  }

  offset(): number { return this.buf.length - this.space; }
  addUint8(v: number) { this.prep(1); this.view.setUint8(--this.space, v); }
  addInt16(v: number) { this.prep(2); this.space -= 2; this.view.setInt16(this.space, v, true); }
  addUint16(v: number) { this.prep(2); this.space -= 2; this.view.setUint16(this.space, v, true); }
  addInt32(v: number) { this.prep(4); this.space -= 4; this.view.setInt32(this.space, v, true); }
  addUint32(v: number) { this.prep(4); this.space -= 4; this.view.setUint32(this.space, v, true); }
  addInt64(v: number) {
    this.prep(8);
    this.space -= 8;
    const lo = v >>> 0;
    const hi = Math.floor(v / 0x100000000);
    this.view.setUint32(this.space, lo, true);
    this.view.setInt32(this.space + 4, hi, true);
  }
  addOffset(ref: number) { this.prep(4); this.addUint32(this.offset() - ref + 4); }

  createString(text: string): number {
    const encoded = new TextEncoder().encode(text);
    this.addUint8(0);
    this.prep(4, encoded.length);
    this.space -= encoded.length;
    this.buf.set(encoded, this.space);
    this.addUint32(encoded.length);
    return this.offset();
  }

  createOffsetVector(refs: number[]): number {
    this.prep(4, refs.length * 4);
    for (let i = refs.length - 1; i >= 0; i--) this.addOffset(refs[i]);
    this.addUint32(refs.length);
    return this.offset();
  }

  createPair64Vector(pairs: [number, number][]): number {
    this.prep(8, pairs.length * 16);
    for (let i = pairs.length - 1; i >= 0; i--) {
      this.addInt64(pairs[i][1]);
      this.addInt64(pairs[i][0]);
    }
    this.addUint32(pairs.length);
    return this.offset();
  }

  startObject(numFields: number) {
    this.vtable = new Array<number>(numFields).fill(0);
    this.objectStart = this.offset();
  }

  slot(index: number) { this.vtable[index] = this.offset(); }
  addFieldUint8(i: number, v: number, def = 0) { if (v !== def) { this.addUint8(v); this.slot(i); } }
  addFieldInt16(i: number, v: number, def = 0) { if (v !== def) { this.addInt16(v); this.slot(i); } }
  addFieldInt32(i: number, v: number, def = 0) { if (v !== def) { this.addInt32(v); this.slot(i); } }
  addFieldInt64(i: number, v: number, def = 0) { if (v !== def) { this.addInt64(v); this.slot(i); } }
  addFieldOffset(i: number, ref: number) { if (ref) { this.addOffset(ref); this.slot(i); } }

  endObject(): number {
    this.addInt32(0);
    const objectEnd = this.offset();
    const objectSize = objectEnd - this.objectStart;
    for (let i = this.vtable.length - 1; i >= 0; i--) {
      this.addUint16(this.vtable[i] ? objectEnd - this.vtable[i] : 0);
    }
    this.addUint16(objectSize);
    this.addUint16((this.vtable.length + 2) * 2);
    const vtableLoc = this.offset();
    const tablePos = this.buf.length - objectEnd;
    this.view.setInt32(tablePos, vtableLoc - objectEnd, true);
    return objectEnd;
  }

  finish(root: number): Uint8Array {
    this.prep(4, 4);
    this.addOffset(root);
    return this.buf.slice(this.space);
  }
}

const align8 = (n: number) => (n + 7) & ~7;

function buildMetadataVector(b: FlatBuilder, metadata?: Record<string, string>): number {
  const entries = Object.entries(metadata ?? {});
  if (!entries.length) return 0;
  const kvs = entries.map(([k, v]) => {
    const kRef = b.createString(k);
    const vRef = b.createString(v);
    b.startObject(2);
    b.addFieldOffset(0, kRef);
    b.addFieldOffset(1, vRef);
    return b.endObject();
  });
  return b.createOffsetVector(kvs);
}

function buildField(b: FlatBuilder, col: ArrowEncodeColumn): number {
  const nameRef = b.createString(col.name);
  let typeTag = TYPE_FLOATING_POINT;
  let typeRef = 0;
  let childrenRef = 0;

  if (col.data instanceof Float32Array && col.listSize) {
    const itemName = b.createString('item');
    b.startObject(1);
    b.addFieldInt16(0, PRECISION_SINGLE, 0);
    const itemType = b.endObject();
    b.startObject(7);
    b.addFieldOffset(0, itemName);
    b.addFieldUint8(2, TYPE_FLOATING_POINT, 0);
    b.addFieldOffset(3, itemType);
    const childField = b.endObject();
    childrenRef = b.createOffsetVector([childField]);
    b.startObject(1);
    b.addFieldInt32(0, col.listSize, 0);
    typeTag = TYPE_FIXED_SIZE_LIST;
    typeRef = b.endObject();
  } else if (col.data instanceof Float32Array || col.data instanceof Float64Array) {
    b.startObject(1);
    b.addFieldInt16(0, col.data instanceof Float64Array ? PRECISION_DOUBLE : PRECISION_SINGLE, 0);
    typeTag = TYPE_FLOATING_POINT;
    typeRef = b.endObject();
  } else if (col.data instanceof Uint32Array || col.data instanceof Int32Array || col.data instanceof Uint8Array) {
    b.startObject(2);
    b.addFieldInt32(0, col.data instanceof Uint8Array ? 8 : 32, 0);
    b.addFieldUint8(1, col.data instanceof Int32Array ? 1 : 0, 0);
    typeTag = TYPE_INT;
    typeRef = b.endObject();
  } else {
    b.startObject(0);
    typeTag = TYPE_UTF8;
    typeRef = b.endObject();
  }

  b.startObject(7);
  b.addFieldOffset(0, nameRef);
  b.addFieldUint8(2, typeTag, 0);
  b.addFieldOffset(3, typeRef);
  b.addFieldOffset(5, childrenRef);
  return b.endObject();
}

function encapsulateMessage(meta: Uint8Array, body?: Uint8Array): Uint8Array {
  const paddedMeta = align8(meta.byteLength);
  const bodyLen = body ? align8(body.byteLength) : 0;
  const out = new Uint8Array(8 + paddedMeta + bodyLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, CONTINUATION_MARKER, true);
  view.setInt32(4, paddedMeta, true);
  out.set(meta, 8);
  if (body) out.set(body, 8 + paddedMeta);
  return out;
}

/** Encodes columns and metadata into an 8-byte aligned Apache Arrow IPC File or Stream ArrayBuffer. */
export function encodeArrowIpc(
  columns: ArrowEncodeColumn[],
  options: { metadata?: Record<string, string>; format?: 'file' | 'stream' } = {},
): ArrayBuffer {
  const format = options.format ?? 'file';
  const rowCount = columns.length
    ? columns[0].data instanceof Float32Array && columns[0].listSize
      ? Math.floor(columns[0].data.length / columns[0].listSize)
      : columns[0].data.length
    : 0;

  // 1. Schema message
  const sb = new FlatBuilder();
  const fieldRefs = columns.map((col) => buildField(sb, col));
  const fieldsVec = sb.createOffsetVector(fieldRefs);
  const metaVec = buildMetadataVector(sb, options.metadata);
  sb.startObject(3);
  sb.addFieldOffset(1, fieldsVec);
  sb.addFieldOffset(2, metaVec);
  const schemaRef = sb.endObject();
  sb.startObject(5);
  sb.addFieldInt16(0, 4, 0); // MetadataVersion.V5
  sb.addFieldUint8(1, HEADER_SCHEMA, 0);
  sb.addFieldOffset(2, schemaRef);
  sb.addFieldInt64(3, 0, 0);
  const schemaMsg = encapsulateMessage(sb.finish(sb.endObject()));

  // 2. RecordBatch body + buffer descriptors (8-byte aligned)
  const chunks: Uint8Array[] = [];
  const bufferDescs: [number, number][] = [];
  const nodeDescs: [number, number][] = [];
  let cursor = 0;
  const pushChunk = (bytes: Uint8Array) => {
    bufferDescs.push([cursor, bytes.byteLength]);
    const padded = align8(bytes.byteLength);
    chunks.push(bytes);
    if (padded > bytes.byteLength) chunks.push(new Uint8Array(padded - bytes.byteLength));
    cursor += padded;
  };

  for (const col of columns) {
    nodeDescs.push([rowCount, 0]);
    if (col.data instanceof Float32Array && col.listSize) {
      nodeDescs.push([col.data.length, 0]);
      bufferDescs.push([cursor, 0]); // parent validity
      bufferDescs.push([cursor, 0]); // child validity
      pushChunk(new Uint8Array(col.data.buffer, col.data.byteOffset, col.data.byteLength));
    } else if (Array.isArray(col.data)) {
      bufferDescs.push([cursor, 0]); // validity
      const encoded = col.data.map((s) => new TextEncoder().encode(s));
      const offsets = new Int32Array(col.data.length + 1);
      let total = 0;
      for (let i = 0; i < encoded.length; i++) {
        offsets[i] = total;
        total += encoded[i].byteLength;
      }
      offsets[encoded.length] = total;
      const flat = new Uint8Array(total);
      let at = 0;
      for (const e of encoded) { flat.set(e, at); at += e.byteLength; }
      pushChunk(new Uint8Array(offsets.buffer));
      pushChunk(flat);
    } else {
      bufferDescs.push([cursor, 0]); // validity
      pushChunk(new Uint8Array(col.data.buffer, col.data.byteOffset, col.data.byteLength));
    }
  }

  const body = new Uint8Array(cursor);
  let bodyAt = 0;
  for (const chunk of chunks) { body.set(chunk, bodyAt); bodyAt += chunk.byteLength; }

  const rb = new FlatBuilder();
  const nodesVec = rb.createPair64Vector(nodeDescs);
  const bufsVec = rb.createPair64Vector(bufferDescs);
  rb.startObject(4);
  rb.addFieldInt64(0, rowCount, 0);
  rb.addFieldOffset(1, nodesVec);
  rb.addFieldOffset(2, bufsVec);
  const batchRef = rb.endObject();
  rb.startObject(5);
  rb.addFieldInt16(0, 4, 0);
  rb.addFieldUint8(1, HEADER_RECORD_BATCH, 0);
  rb.addFieldOffset(2, batchRef);
  rb.addFieldInt64(3, body.byteLength, 0);
  const batchMsg = encapsulateMessage(rb.finish(rb.endObject()), body);

  if (format === 'stream') {
    const eos = new Uint8Array(8);
    new DataView(eos.buffer).setUint32(0, CONTINUATION_MARKER, true);
    const out = new Uint8Array(schemaMsg.byteLength + batchMsg.byteLength + eos.byteLength);
    out.set(schemaMsg, 0);
    out.set(batchMsg, schemaMsg.byteLength);
    out.set(eos, schemaMsg.byteLength + batchMsg.byteLength);
    return out.buffer;
  }

  const magic = new Uint8Array([0x41, 0x52, 0x52, 0x4f, 0x57, 0x31, 0x00, 0x00]);
  const footer = new Uint8Array(0);
  const tail = new Uint8Array(10);
  new DataView(tail.buffer).setInt32(0, footer.byteLength, true);
  tail.set(magic.subarray(0, 6), 4);
  const total = magic.byteLength + schemaMsg.byteLength + batchMsg.byteLength + footer.byteLength + tail.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  out.set(magic, off); off += magic.byteLength;
  out.set(schemaMsg, off); off += schemaMsg.byteLength;
  out.set(batchMsg, off); off += batchMsg.byteLength;
  out.set(footer, off); off += footer.byteLength;
  out.set(tail, off);
  return out.buffer;
}
