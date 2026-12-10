/**
 * Zero-dependency browser PDF 1.4-1.7 parser, serializer, and manipulation engine.
 * Supports classic xref tables, PDF 1.5+ /XRef streams, /ObjStm compressed objects,
 * Merge, Split/Extract, Rotate/Organize, Watermark/Page Numbers, Image Extraction,
 * and Stream + Image Compression.
 */

import { loadImageFile, renderResizedCanvas, findBestQualityBlob } from './image-engine.js';
import { parseJpegMeta } from './pdf-engine.js';

const asciiEncoder = new TextEncoder();
const latin1Decoder = new TextDecoder('latin1');

export class PdfRef {
  constructor(num, gen = 0) {
    this.num = num;
    this.gen = gen;
  }
}

export class PdfName {
  constructor(name) {
    this.name = name.startsWith('/') ? name : `/${name}`;
  }
}

export class PdfLiteralStr {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : asciiEncoder.encode(String(bytes));
  }
}

export class PdfHexStr {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  }
}

export class PdfDict {
  constructor(entries = []) {
    this.map = new Map(entries);
  }
  get(key) {
    const clean = key.startsWith('/') ? key.slice(1) : key;
    return this.map.get(clean);
  }
  set(key, val) {
    const clean = key.startsWith('/') ? key.slice(1) : key;
    this.map.set(clean, val);
    return this;
  }
  has(key) {
    const clean = key.startsWith('/') ? key.slice(1) : key;
    return this.map.has(clean);
  }
  delete(key) {
    const clean = key.startsWith('/') ? key.slice(1) : key;
    return this.map.delete(clean);
  }
  entries() {
    return this.map.entries();
  }
  cloneShallow() {
    return new PdfDict(this.map.entries());
  }
}

export class PdfStream {
  constructor(dict, data) {
    this.dict = dict instanceof PdfDict ? dict : new PdfDict();
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  }
}

async function runStreamCodec(bytes, format, compress) {
  const StreamCtor = compress ? globalThis.CompressionStream : globalThis.DecompressionStream;
  if (typeof StreamCtor !== 'function') {
    throw new Error('This browser does not support built-in CompressionStream APIs.');
  }
  const stream = new StreamCtor(format);
  const writer = stream.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const resp = new Response(stream.readable);
  return new Uint8Array(await resp.arrayBuffer());
}

export async function inflateFlate(bytes) {
  try {
    return await runStreamCodec(bytes, 'deflate', false);
  } catch {
    return await runStreamCodec(bytes, 'deflate-raw', false);
  }
}

export async function deflateZlib(bytes) {
  return await runStreamCodec(bytes, 'deflate', true);
}

function unfilterPngPredictor(data, columns, colors = 1, bpc = 8) {
  const bytesPerPixel = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((columns * colors * bpc) / 8);
  const stride = rowBytes + 1;
  const rows = Math.floor(data.length / stride);
  const out = new Uint8Array(rows * rowBytes);

  for (let r = 0; r < rows; r++) {
    const filterType = data[r * stride];
    const srcStart = r * stride + 1;
    const dstStart = r * rowBytes;

    for (let c = 0; c < rowBytes; c++) {
      const x = data[srcStart + c];
      const a = c >= bytesPerPixel ? out[dstStart + c - bytesPerPixel] : 0;
      const b = r > 0 ? out[(r - 1) * rowBytes + c] : 0;
      const ul = r > 0 && c >= bytesPerPixel ? out[(r - 1) * rowBytes + c - bytesPerPixel] : 0;

      let recon = x;
      if (filterType === 1) {
        recon = (x + a) & 0xff;
      } else if (filterType === 2) {
        recon = (x + b) & 0xff;
      } else if (filterType === 3) {
        recon = (x + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        const p = a + b - ul;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - ul);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : ul;
        recon = (x + pr) & 0xff;
      }
      out[dstStart + c] = recon;
    }
  }
  return out;
}

function isWhitespace(b) {
  return b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32;
}

function isDelimiter(b) {
  return (
    b === 0x28 || b === 0x29 || // ( )
    b === 0x3c || b === 0x3e || // < >
    b === 0x5b || b === 0x5d || // [ ]
    b === 0x7b || b === 0x7d || // { }
    b === 0x2f || b === 0x25    // / %
  );
}

function bytesIndexOf(haystack, needleStr, fromIndex = 0) {
  const needle = asciiEncoder.encode(needleStr);
  const limit = haystack.length - needle.length;
  for (let i = Math.max(0, fromIndex); i <= limit; i++) {
    let match = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

function bytesLastIndexOf(haystack, needleStr, minIndex = 0) {
  const needle = asciiEncoder.encode(needleStr);
  const start = haystack.length - needle.length;
  const floor = Math.max(0, minIndex);
  for (let i = start; i >= floor; i--) {
    let match = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

class ByteReader {
  constructor(bytes, pos = 0) {
    this.bytes = bytes;
    this.pos = pos;
  }

  skipWsAndComments() {
    const b = this.bytes;
    while (this.pos < b.length) {
      const ch = b[this.pos];
      if (isWhitespace(ch)) {
        this.pos++;
      } else if (ch === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) {
          this.pos++;
        }
      } else {
        break;
      }
    }
  }

  peekByte() {
    this.skipWsAndComments();
    return this.pos < this.bytes.length ? this.bytes[this.pos] : -1;
  }

  readTokenStr() {
    this.skipWsAndComments();
    const start = this.pos;
    while (this.pos < this.bytes.length) {
      const ch = this.bytes[this.pos];
      if (isWhitespace(ch) || isDelimiter(ch)) break;
      this.pos++;
    }
    return latin1Decoder.decode(this.bytes.subarray(start, this.pos));
  }

  readName() {
    this.pos++; // skip '/'
    const chars = [];
    while (this.pos < this.bytes.length) {
      const ch = this.bytes[this.pos];
      if (isWhitespace(ch) || isDelimiter(ch)) break;
      if (ch === 0x23 && this.pos + 2 < this.bytes.length) {
        const hex = latin1Decoder.decode(this.bytes.subarray(this.pos + 1, this.pos + 3));
        const parsed = parseInt(hex, 16);
        if (!Number.isNaN(parsed)) {
          chars.push(parsed);
          this.pos += 3;
          continue;
        }
      }
      chars.push(ch);
      this.pos++;
    }
    return new PdfName('/' + latin1Decoder.decode(new Uint8Array(chars)));
  }

  readLiteralString() {
    this.pos++; // skip '('
    const out = [];
    let depth = 1;
    while (this.pos < this.bytes.length && depth > 0) {
      const ch = this.bytes[this.pos++];
      if (ch === 0x28) {
        depth++;
        out.push(ch);
      } else if (ch === 0x29) {
        depth--;
        if (depth > 0) out.push(ch);
      } else if (ch === 0x5c) {
        if (this.pos >= this.bytes.length) break;
        const esc = this.bytes[this.pos++];
        if (esc === 110) out.push(10); // \n
        else if (esc === 114) out.push(13); // \r
        else if (esc === 116) out.push(9); // \t
        else if (esc === 98) out.push(8); // \b
        else if (esc === 102) out.push(12); // \f
        else if (esc === 13) {
          if (this.bytes[this.pos] === 10) this.pos++;
        } else if (esc === 10) {
          // line continuation
        } else if (esc >= 48 && esc <= 55) {
          let oct = String.fromCharCode(esc);
          for (let k = 0; k < 2 && this.pos < this.bytes.length; k++) {
            const next = this.bytes[this.pos];
            if (next >= 48 && next <= 55) {
              oct += String.fromCharCode(next);
              this.pos++;
            } else {
              break;
            }
          }
          out.push(parseInt(oct, 8) & 0xff);
        } else {
          out.push(esc);
        }
      } else {
        out.push(ch);
      }
    }
    return new PdfLiteralStr(new Uint8Array(out));
  }

  readHexString() {
    this.pos++; // skip '<'
    let hex = '';
    while (this.pos < this.bytes.length) {
      const ch = this.bytes[this.pos++];
      if (ch === 0x3e) break; // '>'
      if (!isWhitespace(ch)) {
        hex += String.fromCharCode(ch);
      }
    }
    if (hex.length % 2 === 1) hex += '0';
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
    }
    return new PdfHexStr(out);
  }

  readObject(resolveLengthFn = null) {
    this.skipWsAndComments();
    if (this.pos >= this.bytes.length) return null;

    const ch = this.bytes[this.pos];
    if (ch === 0x2f) return this.readName();
    if (ch === 0x28) return this.readLiteralString();
    if (ch === 0x3c) {
      if (this.bytes[this.pos + 1] === 0x3c) {
        return this.readDictOrStream(resolveLengthFn);
      }
      return this.readHexString();
    }
    if (ch === 0x5b) return this.readArray(resolveLengthFn);

    const savedPos = this.pos;
    const tok = this.readTokenStr();
    if (tok === 'null') return null;
    if (tok === 'true') return true;
    if (tok === 'false') return false;

    if (/^[+-]?\d+$/.test(tok)) {
      const n1 = parseInt(tok, 10);
      const afterFirst = this.pos;
      const tok2 = this.readTokenStr();
      if (/^\d+$/.test(tok2)) {
        const tok3 = this.readTokenStr();
        if (tok3 === 'R') {
          return new PdfRef(n1, parseInt(tok2, 10));
        }
      }
      this.pos = afterFirst;
      return n1;
    }

    if (/^[+-]?(\d+\.\d*|\.\d+)$/.test(tok)) {
      return parseFloat(tok);
    }

    this.pos = savedPos;
    return this.readTokenStr();
  }

  readArray(resolveLengthFn = null) {
    this.pos++; // skip '['
    const arr = [];
    while (this.pos < this.bytes.length) {
      const next = this.peekByte();
      if (next === -1) break;
      if (next === 0x5d) {
        this.pos++;
        break;
      }
      arr.push(this.readObject(resolveLengthFn));
    }
    return arr;
  }

  readDictOrStream(resolveLengthFn = null) {
    this.pos += 2; // skip '<<'
    const dict = new PdfDict();
    while (this.pos < this.bytes.length) {
      const next = this.peekByte();
      if (next === -1) break;
      if (next === 0x3e && this.bytes[this.pos + 1] === 0x3e) {
        this.pos += 2;
        break;
      }
      const key = this.readObject(resolveLengthFn);
      if (!(key instanceof PdfName)) {
        break;
      }
      const val = this.readObject(resolveLengthFn);
      dict.set(key.name, val);
    }

    const saveBeforeStream = this.pos;
    this.skipWsAndComments();
    const maybeStream = latin1Decoder.decode(this.bytes.subarray(this.pos, this.pos + 6));
    if (maybeStream === 'stream') {
      const afterKeyword = this.bytes[this.pos + 6];
      if (afterKeyword === 13 || afterKeyword === 10 || isWhitespace(afterKeyword)) {
        this.pos += 6;
        if (this.bytes[this.pos] === 13 && this.bytes[this.pos + 1] === 10) {
          this.pos += 2;
        } else if (this.bytes[this.pos] === 10 || this.bytes[this.pos] === 13) {
          this.pos += 1;
        }
        const startData = this.pos;
        let len = dict.get('Length');
        if (len instanceof PdfRef && resolveLengthFn) {
          len = resolveLengthFn(len);
        }
        let endData;
        if (typeof len === 'number' && len >= 0 && startData + len <= this.bytes.length) {
          endData = startData + len;
          this.pos = endData;
        } else {
          const idx = bytesIndexOf(this.bytes, 'endstream', startData);
          endData = idx !== -1 ? idx : this.bytes.length;
          while (endData > startData && (this.bytes[endData - 1] === 10 || this.bytes[endData - 1] === 13)) {
            endData--;
          }
          this.pos = idx !== -1 ? idx + 9 : this.bytes.length;
        }
        const data = this.bytes.slice(startData, endData);
        return new PdfStream(dict, data);
      }
    }

    this.pos = saveBeforeStream;
    return dict;
  }
}

export class PdfDocument {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.xref = new Map(); // objNum -> { type: 1|2, offset|streamNum, gen|index }
    this.cache = new Map(); // objNum -> parsed value
    this.objStmCache = new Map(); // streamObjNum -> Map(objNum -> parsedValue)
    this.trailer = new PdfDict();
  }

  static async load(bytes) {
    const doc = new PdfDocument(bytes);
    await doc.init();
    return doc;
  }

  async init() {
    const searchStart = Math.max(0, this.bytes.length - 4096);
    const sIdx = bytesLastIndexOf(this.bytes, 'startxref', searchStart);
    if (sIdx === -1) {
      throw new Error('Could not locate PDF startxref table. The file may be corrupted.');
    }

    const r = new ByteReader(this.bytes, sIdx + 9);
    const startOffset = r.readObject();
    if (typeof startOffset !== 'number') {
      throw new Error('Invalid startxref offset in PDF.');
    }

    const visitedOffsets = new Set();
    let nextOffset = startOffset;
    let firstTrailer = null;

    while (typeof nextOffset === 'number' && nextOffset >= 0 && !visitedOffsets.has(nextOffset)) {
      visitedOffsets.add(nextOffset);
      const section = await this.parseXrefSection(nextOffset);
      if (!firstTrailer) firstTrailer = section.trailer;
      nextOffset = section.trailer.get('Prev');
    }

    if (firstTrailer) {
      this.trailer = firstTrailer;
    }

    if (this.trailer.has('Encrypt')) {
      throw new Error('This PDF is encrypted or password-protected. Please remove the password before processing.');
    }
  }

  async parseXrefSection(offset) {
    const reader = new ByteReader(this.bytes, offset);
    reader.skipWsAndComments();
    const head = latin1Decoder.decode(this.bytes.subarray(reader.pos, reader.pos + 4));

    if (head === 'xref') {
      reader.pos += 4;
      while (reader.pos < this.bytes.length) {
        reader.skipWsAndComments();
        const peek = latin1Decoder.decode(this.bytes.subarray(reader.pos, reader.pos + 7));
        if (peek === 'trailer') {
          reader.pos += 7;
          break;
        }
        const firstId = reader.readObject();
        const count = reader.readObject();
        if (typeof firstId !== 'number' || typeof count !== 'number') break;

        for (let i = 0; i < count; i++) {
          reader.skipWsAndComments();
          const entryStr = latin1Decoder.decode(this.bytes.subarray(reader.pos, reader.pos + 18));
          const m = entryStr.match(/^(\d{10})\s+(\d{5})\s+([nf])/);
          if (m) {
            const objId = firstId + i;
            if (!this.xref.has(objId)) {
              if (m[3] === 'n') {
                this.xref.set(objId, { type: 1, offset: parseInt(m[1], 10), gen: parseInt(m[2], 10) });
              } else {
                this.xref.set(objId, { type: 0, offset: 0, gen: 65535 });
              }
            }
            reader.pos += 18;
            while (reader.pos < this.bytes.length && (this.bytes[reader.pos] === 32 || this.bytes[reader.pos] === 10 || this.bytes[reader.pos] === 13)) {
              reader.pos++;
            }
          } else {
            break;
          }
        }
      }
      const trailer = reader.readObject();
      if (trailer instanceof PdfDict && trailer.has('XRefStm')) {
        const stmOffset = trailer.get('XRefStm');
        if (typeof stmOffset === 'number') {
          await this.parseXrefSection(stmOffset);
        }
      }
      return { trailer: trailer instanceof PdfDict ? trailer : new PdfDict() };
    }

    // PDF 1.5+ Cross-Reference Stream
    const objId = reader.readObject();
    const gen = reader.readObject();
    const objKw = reader.readTokenStr();
    if (typeof objId !== 'number' || objKw !== 'obj') {
      throw new Error('Malformed PDF cross-reference stream.');
    }
    const stm = reader.readObject();
    if (!(stm instanceof PdfStream)) {
      throw new Error('Expected XRef stream object.');
    }

    const dict = stm.dict;
    let raw = stm.data;
    const rawFilter = dict.get('Filter');
    const filter = Array.isArray(rawFilter) ? rawFilter[0] : rawFilter;
    if (filter instanceof PdfName && filter.name === '/FlateDecode') {
      raw = await inflateFlate(raw);
    }

    const decodeParms = dict.get('DecodeParms');
    const wArr = dict.get('W') || [1, 2, 1];
    const rowWidth = wArr.reduce((s, n) => s + n, 0);
    if (decodeParms instanceof PdfDict) {
      const predictor = decodeParms.get('Predictor') || 1;
      if (predictor >= 10) {
        const cols = decodeParms.get('Columns') || rowWidth;
        raw = unfilterPngPredictor(raw, cols, decodeParms.get('Colors') || 1, decodeParms.get('BitsPerComponent') || 8);
      }
    }

    const size = dict.get('Size') || 0;
    const indexArr = dict.get('Index') || [0, size];

    const readUint = (buf, pos, width) => {
      let v = 0;
      for (let i = 0; i < width; i++) {
        v = v * 256 + (buf[pos + i] || 0);
      }
      return v;
    };

    let cursor = 0;
    for (let idx = 0; idx + 1 < indexArr.length; idx += 2) {
      const startObj = indexArr[idx];
      const count = indexArr[idx + 1];
      for (let k = 0; k < count && cursor + rowWidth <= raw.length; k++) {
        const type = wArr[0] === 0 ? 1 : readUint(raw, cursor, wArr[0]);
        const f2 = readUint(raw, cursor + wArr[0], wArr[1]);
        const f3 = readUint(raw, cursor + wArr[0] + wArr[1], wArr[2]);
        cursor += rowWidth;

        const id = startObj + k;
        if (!this.xref.has(id)) {
          if (type === 0) {
            this.xref.set(id, { type: 0 });
          } else if (type === 1) {
            this.xref.set(id, { type: 1, offset: f2, gen: f3 });
          } else if (type === 2) {
            this.xref.set(id, { type: 2, streamNum: f2, index: f3 });
          }
        }
      }
    }

    return { trailer: dict };
  }

  resolveLengthSync(ref) {
    if (!(ref instanceof PdfRef)) return ref;
    const entry = this.xref.get(ref.num);
    if (!entry || entry.type !== 1) return null;
    const r = new ByteReader(this.bytes, entry.offset);
    r.readObject();
    r.readObject();
    r.readTokenStr(); // obj
    const val = r.readObject();
    return typeof val === 'number' ? val : null;
  }

  async loadObjStm(streamNum) {
    if (this.objStmCache.has(streamNum)) {
      return this.objStmCache.get(streamNum);
    }
    const stm = await this.getObject(streamNum);
    if (!(stm instanceof PdfStream)) {
      throw new Error(`Object stream ${streamNum} could not be parsed.`);
    }
    let data = stm.data;
    const rawFilter = stm.dict.get('Filter');
    const filter = Array.isArray(rawFilter) ? rawFilter[0] : rawFilter;
    if (filter instanceof PdfName && filter.name === '/FlateDecode') {
      data = await inflateFlate(data);
    }
    const n = stm.dict.get('N') || 0;
    const first = stm.dict.get('First') || 0;
    const headerReader = new ByteReader(data, 0);
    const pairs = [];
    for (let i = 0; i < n; i++) {
      const id = headerReader.readObject();
      const relOffset = headerReader.readObject();
      pairs.push([id, first + relOffset]);
    }
    const map = new Map();
    for (let i = 0; i < pairs.length; i++) {
      const [id, off] = pairs[i];
      const objReader = new ByteReader(data, off);
      map.set(id, objReader.readObject((r) => this.resolveLengthSync(r)));
    }
    this.objStmCache.set(streamNum, map);
    return map;
  }

  async getObject(objNum) {
    if (this.cache.has(objNum)) return this.cache.get(objNum);
    const entry = this.xref.get(objNum);
    if (!entry || entry.type === 0) return null;

    if (entry.type === 1) {
      const r = new ByteReader(this.bytes, entry.offset);
      r.readObject();
      r.readObject();
      const kw = r.readTokenStr();
      if (kw !== 'obj') return null;
      const val = r.readObject((ref) => this.resolveLengthSync(ref));
      this.cache.set(objNum, val);
      return val;
    }

    if (entry.type === 2) {
      const stmMap = await this.loadObjStm(entry.streamNum);
      const val = stmMap.get(objNum) ?? null;
      this.cache.set(objNum, val);
      return val;
    }
    return null;
  }

  async deref(val) {
    let curr = val;
    for (let depth = 0; depth < 8 && curr instanceof PdfRef; depth++) {
      curr = await this.getObject(curr.num);
    }
    return curr;
  }

  async mergeResources(parentRes, childRes) {
    const p = await this.deref(parentRes);
    const c = await this.deref(childRes);
    if (!(p instanceof PdfDict)) return c instanceof PdfDict ? c : new PdfDict();
    if (!(c instanceof PdfDict)) return p;

    const merged = p.cloneShallow();
    for (const [k, v] of c.entries()) {
      const pSub = await this.deref(merged.get(k));
      const cSub = await this.deref(v);
      if (pSub instanceof PdfDict && cSub instanceof PdfDict) {
        const sub = pSub.cloneShallow();
        for (const [sk, sv] of cSub.entries()) sub.set(sk, sv);
        merged.set(k, sub);
      } else {
        merged.set(k, v);
      }
    }
    return merged;
  }

  async getPages() {
    const root = await this.deref(this.trailer.get('Root'));
    if (!(root instanceof PdfDict)) throw new Error('Invalid PDF Catalog.');
    const pagesRoot = await this.deref(root.get('Pages'));
    if (!(pagesRoot instanceof PdfDict)) throw new Error('Missing PDF Pages tree.');

    const pages = [];
    const walk = async (node, inherited) => {
      const dict = await this.deref(node);
      if (!(dict instanceof PdfDict)) return;

      const nextInherited = {
        MediaBox: dict.has('MediaBox') ? await this.deref(dict.get('MediaBox')) : inherited.MediaBox,
        CropBox: dict.has('CropBox') ? await this.deref(dict.get('CropBox')) : inherited.CropBox,
        Rotate: dict.has('Rotate') ? await this.deref(dict.get('Rotate')) : inherited.Rotate,
        Resources: dict.has('Resources')
          ? await this.mergeResources(inherited.Resources, dict.get('Resources'))
          : inherited.Resources
      };

      const type = await this.deref(dict.get('Type'));
      const typeName = type instanceof PdfName ? type.name : '';
      if (typeName === '/Pages' || dict.has('Kids')) {
        const kids = (await this.deref(dict.get('Kids'))) || [];
        for (const kid of kids) {
          await walk(kid, nextInherited);
        }
      } else {
        pages.push({
          ref: node instanceof PdfRef ? node : null,
          dict,
          inherited: nextInherited
        });
      }
    };

    await walk(root.get('Pages'), {
      MediaBox: [0, 0, 595.28, 841.89],
      CropBox: null,
      Rotate: 0,
      Resources: new PdfDict()
    });
    return pages;
  }
}

function escapeName(nameStr) {
  const body = nameStr.startsWith('/') ? nameStr.slice(1) : nameStr;
  let out = '/';
  for (let i = 0; i < body.length; i++) {
    const code = body.charCodeAt(i);
    if (code <= 32 || code >= 127 || isDelimiter(code) || code === 0x23) {
      out += '#' + code.toString(16).padStart(2, '0').toUpperCase();
    } else {
      out += body[i];
    }
  }
  return out;
}

function serializeLiteralBytes(bytes) {
  const parts = [0x28]; // '('
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      parts.push(0x5c, b);
    } else if (b === 10) {
      parts.push(0x5c, 110);
    } else if (b === 13) {
      parts.push(0x5c, 114);
    } else {
      parts.push(b);
    }
  }
  parts.push(0x29); // ')'
  return new Uint8Array(parts);
}

class PdfWriter {
  constructor() {
    this.objects = []; // 1-indexed via objects[id - 1]
    this.docRefMaps = new WeakMap();
    this.allocate(); // 1: Catalog placeholder
    this.allocate(); // 2: Pages placeholder
  }

  allocate(val = null) {
    this.objects.push(val);
    return new PdfRef(this.objects.length, 0);
  }

  setObj(ref, val) {
    this.objects[ref.num - 1] = val;
  }

  async cloneValue(doc, val, options = {}) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'boolean' || typeof val === 'number') return val;
    if (val instanceof PdfName || val instanceof PdfLiteralStr || val instanceof PdfHexStr) return val;
    if (typeof val === 'string') return new PdfName(val);

    if (Array.isArray(val)) {
      const out = [];
      for (const item of val) {
        out.push(await this.cloneValue(doc, item, options));
      }
      return out;
    }

    if (val instanceof PdfRef) {
      let refMap = this.docRefMaps.get(doc);
      if (!refMap) {
        refMap = new Map();
        this.docRefMaps.set(doc, refMap);
      }
      if (refMap.has(val.num)) return refMap.get(val.num);

      const newRef = this.allocate(null);
      refMap.set(val.num, newRef);
      const resolved = await doc.getObject(val.num);
      const cloned = await this.cloneValue(doc, resolved, options);
      this.setObj(newRef, cloned);
      return newRef;
    }

    if (val instanceof PdfStream) {
      const clonedDict = await this.cloneValue(doc, val.dict, options);
      let data = val.data;
      if (options.onStream) {
        const replaced = await options.onStream(clonedDict, data);
        if (replaced) {
          return new PdfStream(replaced.dict, replaced.data);
        }
      }
      return new PdfStream(clonedDict, data);
    }

    if (val instanceof PdfDict) {
      const out = new PdfDict();
      const dictType = val.get('Type');
      const isPage = dictType instanceof PdfName && dictType.name === '/Page';
      for (const [k, v] of val.entries()) {
        if (isPage && (k === 'Parent' || k === 'StructParents' || k === 'B')) continue;
        out.set(k, await this.cloneValue(doc, v, options));
      }
      return out;
    }

    return val;
  }

  async clonePage(doc, pageEntry, pagesRootRef, options = {}) {
    const pageDict = await this.cloneValue(doc, pageEntry.dict, options);
    pageDict.set('Type', new PdfName('/Page'));
    pageDict.set('Parent', pagesRootRef);

    if (!pageDict.has('MediaBox') && pageEntry.inherited.MediaBox) {
      pageDict.set('MediaBox', await this.cloneValue(doc, pageEntry.inherited.MediaBox, options));
    }
    if (!pageDict.has('CropBox') && pageEntry.inherited.CropBox) {
      pageDict.set('CropBox', await this.cloneValue(doc, pageEntry.inherited.CropBox, options));
    }
    if (!pageDict.has('Rotate') && pageEntry.inherited.Rotate) {
      pageDict.set('Rotate', pageEntry.inherited.Rotate);
    }
    if (pageEntry.inherited.Resources) {
      pageDict.set('Resources', await this.cloneValue(doc, pageEntry.inherited.Resources, options));
    }
    if (options.rotateDelta) {
      const currRot = Number(pageDict.get('Rotate')) || 0;
      pageDict.set('Rotate', ((currRot + options.rotateDelta) % 360 + 360) % 360);
    }

    const pageRef = this.allocate(pageDict);
    return { pageRef, pageDict };
  }

  serialize(pageRefs) {
    const catalogRef = new PdfRef(1, 0);
    const pagesRef = new PdfRef(2, 0);
    this.setObj(catalogRef, new PdfDict([['Type', new PdfName('/Catalog')], ['Pages', pagesRef]]));
    this.setObj(pagesRef, new PdfDict([['Type', new PdfName('/Pages')], ['Kids', pageRefs], ['Count', pageRefs.length]]));

    const chunks = [];
    let cursor = 0;
    const pushBytes = (u8) => {
      chunks.push(u8);
      cursor += u8.byteLength;
    };
    const pushStr = (s) => pushBytes(asciiEncoder.encode(s));

    const writeVal = (v) => {
      if (v === null || v === undefined) {
        pushStr('null');
      } else if (typeof v === 'boolean') {
        pushStr(v ? 'true' : 'false');
      } else if (typeof v === 'number') {
        pushStr(Number.isInteger(v) ? String(v) : Number(v.toFixed(4)).toString());
      } else if (v instanceof PdfRef) {
        pushStr(`${v.num} ${v.gen} R`);
      } else if (v instanceof PdfName) {
        pushStr(escapeName(v.name));
      } else if (v instanceof PdfLiteralStr) {
        pushBytes(serializeLiteralBytes(v.bytes));
      } else if (v instanceof PdfHexStr) {
        let hex = '<';
        for (let i = 0; i < v.bytes.length; i++) {
          hex += v.bytes[i].toString(16).padStart(2, '0');
        }
        pushStr(hex + '>');
      } else if (Array.isArray(v)) {
        pushStr('[');
        for (let i = 0; i < v.length; i++) {
          if (i > 0) pushStr(' ');
          writeVal(v[i]);
        }
        pushStr(']');
      } else if (v instanceof PdfDict) {
        pushStr('<<');
        for (const [k, dv] of v.entries()) {
          pushStr(' ' + escapeName(k) + ' ');
          writeVal(dv);
        }
        pushStr(' >>');
      } else if (v instanceof PdfStream) {
        const d = v.dict.cloneShallow();
        d.set('Length', v.data.byteLength);
        writeVal(d);
        pushStr('\nstream\n');
        pushBytes(v.data);
        pushStr('\nendstream');
      } else {
        pushStr(String(v));
      }
    };

    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const offsets = [0];
    for (let i = 0; i < this.objects.length; i++) {
      offsets.push(cursor);
      pushStr(`${i + 1} 0 obj\n`);
      writeVal(this.objects[i]);
      pushStr('\nendobj\n');
    }

    const xrefOffset = cursor;
    const total = this.objects.length + 1;
    pushStr(`xref\n0 ${total}\n`);
    pushStr('0000000000 65535 f \n');
    for (let i = 1; i < total; i++) {
      pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    pushStr(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const out = new Uint8Array(cursor);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  }
}

export function parsePageRangeExpression(expr, totalPages) {
  const clean = (expr || '').trim();
  if (!clean) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const indices = [];
  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        throw new Error(`Page range "${part}" is outside 1-${totalPages}.`);
      }
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        indices.push(p - 1);
      }
    } else if (/^\d+$/.test(part)) {
      const pageNum = parseInt(part, 10);
      if (pageNum < 1 || pageNum > totalPages) {
        throw new Error(`Page ${pageNum} is outside 1-${totalPages}.`);
      }
      indices.push(pageNum - 1);
    } else {
      throw new Error(`Invalid page specification "${part}". Use numbers like "1-3, 5".`);
    }
  }
  if (indices.length === 0) {
    throw new Error('Select at least one valid page.');
  }
  return indices;
}

export async function inspectPdf(bytes) {
  const doc = await PdfDocument.load(bytes);
  const pages = await doc.getPages();
  let totalImages = 0;

  const pagesMeta = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const box = p.dict.get('CropBox') || p.dict.get('MediaBox') || p.inherited.MediaBox || [0, 0, 595.28, 841.89];
    const widthPt = Math.abs((box[2] || 595.28) - (box[0] || 0));
    const heightPt = Math.abs((box[3] || 841.89) - (box[1] || 0));
    const rotate = Number(p.dict.get('Rotate') ?? p.inherited.Rotate ?? 0);

    let imageCount = 0;
    const res = await doc.deref(p.dict.get('Resources') || p.inherited.Resources);
    if (res instanceof PdfDict) {
      const xobjs = await doc.deref(res.get('XObject'));
      if (xobjs instanceof PdfDict) {
        for (const [, xRef] of xobjs.entries()) {
          const x = await doc.deref(xRef);
          if (x instanceof PdfStream) {
            const sub = x.dict.get('Subtype');
            if (sub instanceof PdfName && sub.name === '/Image') imageCount++;
          }
        }
      }
    }
    totalImages += imageCount;
    pagesMeta.push({ pageNumber: i + 1, widthPt, heightPt, rotate, imageCount });
  }

  return {
    pageCount: pages.length,
    totalImages,
    fileSizeBytes: bytes.byteLength,
    pagesMeta
  };
}

export async function mergePdfs(items) {
  if (!items || items.length === 0) {
    throw new Error('Add at least one PDF file to merge.');
  }
  const writer = new PdfWriter();
  const pagesRef = new PdfRef(2, 0);
  const finalPageRefs = [];

  for (const item of items) {
    const doc = await PdfDocument.load(item.bytes);
    const pages = await doc.getPages();
    const indices = item.rangeExpr
      ? parsePageRangeExpression(item.rangeExpr, pages.length)
      : Array.from({ length: pages.length }, (_, i) => i);

    for (const idx of indices) {
      const { pageRef } = await writer.clonePage(doc, pages[idx], pagesRef);
      finalPageRefs.push(pageRef);
    }
  }

  return writer.serialize(finalPageRefs);
}

function escapePdfTextString(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function applyOverlayToPage(writer, pageDict, pageIndex, totalPages, watermark, pageNumbers) {
  const box = pageDict.get('CropBox') || pageDict.get('MediaBox') || [0, 0, 595.28, 841.89];
  const x0 = Number(box[0]) || 0;
  const y0 = Number(box[1]) || 0;
  const w = Math.abs((Number(box[2]) || 595.28) - x0);
  const h = Math.abs((Number(box[3]) || 841.89) - y0);

  let res = pageDict.get('Resources');
  if (res instanceof PdfRef) {
    res = writer.objects[res.num - 1];
  }
  res = res instanceof PdfDict ? res.cloneShallow() : new PdfDict();
  pageDict.set('Resources', res);

  let fontDict = res.get('Font');
  if (fontDict instanceof PdfRef) fontDict = writer.objects[fontDict.num - 1];
  fontDict = fontDict instanceof PdfDict ? fontDict.cloneShallow() : new PdfDict();
  res.set('Font', fontDict);

  const helvRef = writer.allocate(
    new PdfDict([
      ['Type', new PdfName('/Font')],
      ['Subtype', new PdfName('/Type1')],
      ['BaseFont', new PdfName('/Helvetica')],
      ['Encoding', new PdfName('/WinAnsiEncoding')]
    ])
  );
  fontDict.set('F_FP1', helvRef);

  let gsDict = res.get('ExtGState');
  if (gsDict instanceof PdfRef) gsDict = writer.objects[gsDict.num - 1];
  gsDict = gsDict instanceof PdfDict ? gsDict.cloneShallow() : new PdfDict();
  res.set('ExtGState', gsDict);

  const commands = [];

  if (watermark && watermark.text && watermark.text.trim()) {
    const opacity = Math.min(0.85, Math.max(0.08, Number(watermark.opacity) || 0.22));
    const fontSize = Math.min(96, Math.max(14, Number(watermark.fontSize) || 44));
    const gsRef = writer.allocate(
      new PdfDict([
        ['Type', new PdfName('/ExtGState')],
        ['ca', opacity],
        ['CA', opacity]
      ])
    );
    gsDict.set('GS_FPW', gsRef);

    const text = watermark.text.trim();
    const angle = Math.PI / 4;
    const cos = Math.cos(angle).toFixed(4);
    const sin = Math.sin(angle).toFixed(4);
    const negSin = (-Math.sin(angle)).toFixed(4);
    // Approximate text center offset for Helvetica
    const estWidth = text.length * fontSize * 0.52;
    const cx = x0 + w / 2 - (estWidth / 2) * Math.cos(angle);
    const cy = y0 + h / 2 - (estWidth / 2) * Math.sin(angle);

    commands.push(
      `q\n/GS_FPW gs\n0.15 0.2 0.28 rg\nBT\n/F_FP1 ${fontSize} Tf\n` +
        `${cos} ${sin} ${negSin} ${cos} ${cx.toFixed(2)} ${cy.toFixed(2)} Tm\n` +
        `(${escapePdfTextString(text)}) Tj\nET\nQ\n`
    );
  }

  if (pageNumbers && pageNumbers.enabled) {
    const label =
      pageNumbers.format === 'short'
        ? `${pageIndex + 1} / ${totalPages}`
        : `Page ${pageIndex + 1} of ${totalPages}`;
    const fontSize = 10;
    const estW = label.length * fontSize * 0.48;
    const px =
      pageNumbers.position === 'bottom-right'
        ? x0 + w - estW - 28
        : x0 + (w - estW) / 2;
    const py = y0 + 18;
    commands.push(
      `q\n0.22 0.26 0.34 rg\nBT\n/F_FP1 ${fontSize} Tf\n` +
        `1 0 0 1 ${px.toFixed(2)} ${py.toFixed(2)} Tm\n` +
        `(${escapePdfTextString(label)}) Tj\nET\nQ\n`
    );
  }

  if (commands.length === 0) return;

  const existing = pageDict.get('Contents');
  const qPrefix = writer.allocate(new PdfStream(new PdfDict(), asciiEncoder.encode('q\n')));
  const qSuffix = writer.allocate(
    new PdfStream(new PdfDict(), asciiEncoder.encode('\nQ\n' + commands.join('\n')))
  );

  if (Array.isArray(existing)) {
    pageDict.set('Contents', [qPrefix, ...existing, qSuffix]);
  } else if (existing) {
    pageDict.set('Contents', [qPrefix, existing, qSuffix]);
  } else {
    pageDict.set('Contents', [qSuffix]);
  }
}

export async function transformPdfPages(bytes, pageSpecs, options = {}) {
  const doc = await PdfDocument.load(bytes);
  const pages = await doc.getPages();
  const writer = new PdfWriter();
  const pagesRef = new PdfRef(2, 0);
  const finalPageRefs = [];

  for (let i = 0; i < pageSpecs.length; i++) {
    const spec = pageSpecs[i];
    if (spec.pageIndex < 0 || spec.pageIndex >= pages.length) {
      throw new Error(`Invalid page index ${spec.pageIndex + 1}.`);
    }
    const { pageRef, pageDict } = await writer.clonePage(doc, pages[spec.pageIndex], pagesRef, {
      rotateDelta: spec.rotateDelta || 0
    });

    if (options.watermark || options.pageNumbers) {
      applyOverlayToPage(writer, pageDict, i, pageSpecs.length, options.watermark, options.pageNumbers);
    }
    finalPageRefs.push(pageRef);
  }

  return writer.serialize(finalPageRefs);
}

export async function splitPdfToIndividualPdfs(bytes, pageIndices = null) {
  const doc = await PdfDocument.load(bytes);
  const pages = await doc.getPages();
  const targets =
    pageIndices && pageIndices.length > 0
      ? pageIndices
      : Array.from({ length: pages.length }, (_, i) => i);

  const outputs = [];
  for (const idx of targets) {
    const writer = new PdfWriter();
    const pagesRef = new PdfRef(2, 0);
    const { pageRef } = await writer.clonePage(doc, pages[idx], pagesRef);
    outputs.push({
      pageNumber: idx + 1,
      bytes: writer.serialize([pageRef])
    });
  }
  return outputs;
}

async function decodeImageXObjectToCanvas(stream) {
  const dict = stream.dict;
  const filterVal = dict.get('Filter');
  const filter = Array.isArray(filterVal) ? filterVal[0] : filterVal;
  const filterName = filter instanceof PdfName ? filter.name : '';

  if (filterName === '/DCTDecode') {
    const blob = new Blob([stream.data], { type: 'image/jpeg' });
    return await loadImageFile(blob);
  }

  // Handle uncompressed or /FlateDecode 8-bit RGB / Grayscale image streams
  if (filterName === '' || filterName === '/FlateDecode') {
    const bpc = Number(dict.get('BitsPerComponent')) || 8;
    const width = Number(dict.get('Width')) || 0;
    const height = Number(dict.get('Height')) || 0;
    const cs = dict.get('ColorSpace');
    const csName = cs instanceof PdfName ? cs.name : '';

    if (bpc === 8 && width > 0 && height > 0 && (csName === '/DeviceRGB' || csName === '/DeviceGray')) {
      const raw = filterName === '/FlateDecode' ? await inflateFlate(stream.data) : stream.data;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      const imgData = ctx.createImageData(width, height);
      const px = imgData.data;

      if (csName === '/DeviceRGB') {
        for (let i = 0, p = 0; i < width * height && p + 2 < raw.length; i++, p += 3) {
          px[i * 4] = raw[p];
          px[i * 4 + 1] = raw[p + 1];
          px[i * 4 + 2] = raw[p + 2];
          px[i * 4 + 3] = 255;
        }
      } else {
        for (let i = 0; i < width * height && i < raw.length; i++) {
          const g = raw[i];
          px[i * 4] = g;
          px[i * 4 + 1] = g;
          px[i * 4 + 2] = g;
          px[i * 4 + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return { source: canvas, width, height, cleanup: () => {} };
    }
  }

  return null;
}

export async function extractImagesFromPdf(bytes, options = {}) {
  const { format = 'image/jpeg', quality = 0.92 } = options;
  const doc = await PdfDocument.load(bytes);
  const pages = await doc.getPages();
  const extracted = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const res = await doc.deref(page.dict.get('Resources') || page.inherited.Resources);
    if (!(res instanceof PdfDict)) continue;
    const xobjs = await doc.deref(res.get('XObject'));
    if (!(xobjs instanceof PdfDict)) continue;

    let imgIdx = 0;
    for (const [, xRef] of xobjs.entries()) {
      const x = await doc.deref(xRef);
      if (!(x instanceof PdfStream)) continue;
      const sub = x.dict.get('Subtype');
      if (!(sub instanceof PdfName) || sub.name !== '/Image') continue;

      imgIdx++;
      const filterVal = x.dict.get('Filter');
      const filter = Array.isArray(filterVal) ? filterVal[0] : filterVal;
      const filterName = filter instanceof PdfName ? filter.name : '';

      // Fast path: raw JPEG bytes directly when requesting JPEG
      if (filterName === '/DCTDecode' && format === 'image/jpeg') {
        const meta = parseJpegMeta(x.data);
        extracted.push({
          pageNumber: i + 1,
          imageIndex: imgIdx,
          width: meta.width,
          height: meta.height,
          mimeType: 'image/jpeg',
          ext: 'jpg',
          bytes: x.data
        });
        continue;
      }

      const decoded = await decodeImageXObjectToCanvas(x);
      if (!decoded) continue;
      try {
        const canvas = renderResizedCanvas({
          source: decoded.source,
          srcWidth: decoded.width,
          srcHeight: decoded.height,
          targetWidth: decoded.width,
          targetHeight: decoded.height,
          fitMode: 'stretch'
        });
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, format, quality));
        if (blob) {
          extracted.push({
            pageNumber: i + 1,
            imageIndex: imgIdx,
            width: decoded.width,
            height: decoded.height,
            mimeType: format,
            ext: format === 'image/png' ? 'png' : 'jpg',
            bytes: new Uint8Array(await blob.arrayBuffer())
          });
        }
      } finally {
        decoded.cleanup();
      }
    }
  }

  return extracted;
}

export async function compressPdf(bytes, options = {}) {
  const { targetKB = 250, maxEdgePx = 1650 } = options;
  const doc = await PdfDocument.load(bytes);
  const pages = await doc.getPages();

  // Count total embedded image streams first to divide image byte budget fairly
  const imageRefSet = new Set();
  for (const p of pages) {
    const res = await doc.deref(p.dict.get('Resources') || p.inherited.Resources);
    if (!(res instanceof PdfDict)) continue;
    const xobjs = await doc.deref(res.get('XObject'));
    if (!(xobjs instanceof PdfDict)) continue;
    for (const [, xRef] of xobjs.entries()) {
      const resolved = await doc.deref(xRef);
      if (resolved instanceof PdfStream) {
        const sub = resolved.dict.get('Subtype');
        if (sub instanceof PdfName && sub.name === '/Image' && xRef instanceof PdfRef) {
          imageRefSet.add(xRef.num);
        }
      }
    }
  }

  const targetBytes = Math.max(15 * 1024, Math.round(targetKB * 1024));
  const estOverhead = 1500 + pages.length * 900;
  const imageCount = Math.max(1, imageRefSet.size);
  const perImageBudget = Math.max(8 * 1024, Math.floor((targetBytes - estOverhead) / imageCount));

  const runCompressionPass = async (budgetPerImg, edgeCap) => {
    const writer = new PdfWriter();
    const pagesRef = new PdfRef(2, 0);
    const finalPageRefs = [];
    let imagesRecompressed = 0;

    const onStream = async (clonedDict, streamData) => {
      const sub = clonedDict.get('Subtype');
      if (sub instanceof PdfName && sub.name === '/Image') {
        const hasSoftMask = clonedDict.has('SMask') || clonedDict.has('Mask');
        if (hasSoftMask) return null;

        const decoded = await decodeImageXObjectToCanvas(new PdfStream(clonedDict, streamData));
        if (!decoded) return null;

        try {
          const scale = Math.min(1, edgeCap / Math.max(decoded.width, decoded.height));
          let w = Math.max(60, Math.round(decoded.width * scale));
          let h = Math.max(60, Math.round(decoded.height * scale));

          let canvas = renderResizedCanvas({
            source: decoded.source,
            srcWidth: decoded.width,
            srcHeight: decoded.height,
            targetWidth: w,
            targetHeight: h,
            fitMode: 'stretch'
          });

          let { blob } = await findBestQualityBlob(canvas, 'image/jpeg', 0, budgetPerImg);
          for (let step = 0; step < 5 && blob.size > budgetPerImg; step++) {
            w = Math.max(80, Math.round(w * 0.82));
            h = Math.max(80, Math.round(h * 0.82));
            canvas = renderResizedCanvas({
              source: decoded.source,
              srcWidth: decoded.width,
              srcHeight: decoded.height,
              targetWidth: w,
              targetHeight: h,
              fitMode: 'stretch'
            });
            ({ blob } = await findBestQualityBlob(canvas, 'image/jpeg', 0, budgetPerImg));
          }

          // Only replace if new JPEG is actually smaller or input wasn't JPEG
          const wasJpeg =
            clonedDict.get('Filter') instanceof PdfName && clonedDict.get('Filter').name === '/DCTDecode';
          if (wasJpeg && blob.size >= streamData.byteLength) {
            return null;
          }

          const jpegBytes = new Uint8Array(await blob.arrayBuffer());
          const meta = parseJpegMeta(jpegBytes);
          const nextDict = clonedDict.cloneShallow();
          nextDict.set('Width', meta.width);
          nextDict.set('Height', meta.height);
          nextDict.set('ColorSpace', new PdfName(meta.colorSpace));
          nextDict.set('BitsPerComponent', 8);
          nextDict.set('Filter', new PdfName('/DCTDecode'));
          nextDict.delete('DecodeParms');
          imagesRecompressed++;
          return { dict: nextDict, data: jpegBytes };
        } finally {
          decoded.cleanup();
        }
      }

      // Compress uncompressed non-image streams cleanly with zlib deflate
      if (!clonedDict.has('Filter') && streamData.byteLength > 128) {
        try {
          const zipped = await deflateZlib(streamData);
          if (zipped.byteLength < streamData.byteLength) {
            const nextDict = clonedDict.cloneShallow();
            nextDict.set('Filter', new PdfName('/FlateDecode'));
            return { dict: nextDict, data: zipped };
          }
        } catch {
          // Keep original uncompressed stream if CompressionStream is unavailable
        }
      }

      return null;
    };

    for (const p of pages) {
      const { pageRef } = await writer.clonePage(doc, p, pagesRef, { onStream });
      finalPageRefs.push(pageRef);
    }

    const outBytes = writer.serialize(finalPageRefs);
    return { outBytes, imagesRecompressed };
  };

  let { outBytes, imagesRecompressed } = await runCompressionPass(perImageBudget, maxEdgePx);

  if (outBytes.byteLength > targetBytes && imageRefSet.size > 0) {
    const ratio = (targetBytes - estOverhead) / Math.max(1, outBytes.byteLength - estOverhead);
    const tighterBudget = Math.max(6 * 1024, Math.floor(perImageBudget * Math.max(0.5, ratio * 0.9)));
    ({ outBytes, imagesRecompressed } = await runCompressionPass(tighterBudget, Math.round(maxEdgePx * 0.85)));
  }

  return {
    bytes: outBytes,
    originalBytes: bytes.byteLength,
    compressedBytes: outBytes.byteLength,
    pageCount: pages.length,
    imagesFound: imageRefSet.size,
    imagesRecompressed,
    metTarget: outBytes.byteLength <= targetBytes
  };
}
