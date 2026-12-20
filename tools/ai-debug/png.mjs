/* Minimal PNG decode/encode and GIF encoder for visual comparisons. */
import zlib from 'node:zlib';

// Minimal PNG decode/encode (8-bit, non-interlaced) for --compare

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('baseline is not a PNG image');
  }
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (!width || !height) throw new Error('bad PNG (no IHDR)');
  if (bitDepth !== 8 || interlace !== 0) throw new Error('only 8-bit non-interlaced PNG is supported');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error('unsupported PNG color type ' + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const row = new Uint8Array(stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    for (let x = 0; x < stride; x++) {
      const cur = raw[p++];
      const left = x >= channels ? row[x - channels] : 0;
      const up = prev[x];
      const upLeft = x >= channels ? prev[x - channels] : 0;
      let val;
      if (filter === 0) val = cur;
      else if (filter === 1) val = cur + left;
      else if (filter === 2) val = cur + up;
      else if (filter === 3) val = cur + ((left + up) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(up - upLeft), pb = Math.abs(left - upLeft), pc = Math.abs(left + up - 2 * upLeft);
        val = cur + ((pa <= pb && pa <= pc) ? left : (pb <= pc ? up : upLeft));
      } else throw new Error('bad PNG filter ' + filter);
      row[x] = val & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (channels === 4) { out[o] = row[x * 4]; out[o + 1] = row[x * 4 + 1]; out[o + 2] = row[x * 4 + 2]; out[o + 3] = row[x * 4 + 3]; }
      else if (channels === 3) { out[o] = row[x * 3]; out[o + 1] = row[x * 3 + 1]; out[o + 2] = row[x * 3 + 2]; out[o + 3] = 255; }
      else if (channels === 2) { out[o] = out[o + 1] = out[o + 2] = row[x * 2]; out[o + 3] = row[x * 2 + 1]; }
      else { out[o] = out[o + 1] = out[o + 2] = row[x]; out[o + 3] = 255; }
    }
    row.copy ? row.copy(prev) : prev.set(row);
  }
  return { width, height, data: out };
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function comparePng(newBuf, baseBuf, { tolerance = 24 } = {}) {
  const a = decodePng(newBuf), b = decodePng(baseBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, width: a.width, height: a.height, baseWidth: b.width, baseHeight: b.height, ratio: 1, diffBuf: null };
  }
  const n = a.width * a.height;
  const diff = new Uint8Array(n * 4);
  let changed = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]), Math.abs(a.data[o + 3] - b.data[o + 3]));
    if (d > tolerance) changed++;
    const g = Math.round((0.299 * a.data[o] + 0.587 * a.data[o + 1] + 0.114 * a.data[o + 2]) * 0.25 + 140);
    if (d > tolerance) { diff[o] = 255; diff[o + 1] = 32; diff[o + 2] = 32; diff[o + 3] = 255; }
    else { diff[o] = diff[o + 1] = diff[o + 2] = g; diff[o + 3] = 255; }
  }
  const ratio = n ? changed / n : 0;
  return { sameSize: true, width: a.width, height: a.height, changedPixels: changed, totalPixels: n, ratio, diffBuf: encodePng(a.width, a.height, diff) };
}

function encodeGif(frames, width, height, delayCs) {
  // Fixed 6x6x6 web-safe global palette (216 colors, indices rounded to 51).
  const palette = Buffer.alloc(256 * 3);
  for (let i = 0; i < 256; i++) {
    if (i < 216) {
      palette[i * 3] = Math.floor(i / 36) * 51;
      palette[i * 3 + 1] = (Math.floor(i / 6) % 6) * 51;
      palette[i * 3 + 2] = (i % 6) * 51;
    } else {
      palette[i * 3] = palette[i * 3 + 1] = palette[i * 3 + 2] = 0;
    }
  }
  function lzw(indices) {
    const minCodeSize = 8;
    const clearCode = 256, eoiCode = 257;
    let codeSize = 9, nextCode = 258;
    let dict = new Map();
    let bitBuf = 0, bitCount = 0;
    const out = [];
    const emit = (code) => {
      bitBuf |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) { out.push(bitBuf & 0xff); bitBuf >>>= 8; bitCount -= 8; }
    };
    emit(clearCode);
    if (!indices.length) { emit(eoiCode); return pack(); }
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          dict.set(key, nextCode);
          nextCode++;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          emit(clearCode);
          dict = new Map();
          codeSize = 9;
          nextCode = 258;
        }
        prefix = k;
      }
    }
    emit(prefix);
    emit(eoiCode);
    if (bitCount > 0) out.push(bitBuf & 0xff);
    return pack();
    function pack() {
      const bytes = [minCodeSize];
      for (let i = 0; i < out.length; i += 255) {
        const chunk = out.slice(i, i + 255);
        bytes.push(chunk.length, ...chunk);
      }
      bytes.push(0);
      return Uint8Array.from(bytes);
    }
  }
  const parts = [];
  const u16 = (v) => Buffer.from([v & 0xff, (v >> 8) & 0xff]);
  parts.push(Buffer.from('GIF89a', 'ascii'));
  parts.push(u16(width), u16(height), Buffer.from([0x80 | 0x70 | 0x07, 0, 0]));
  parts.push(palette);
  parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'ascii'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
  for (const rgba of frames) {
    const indices = new Uint8Array(width * height);
    for (let i = 0, o = 0; i < indices.length; i++, o += 4) {
      const r = Math.round(rgba[o] / 51), g = Math.round(rgba[o + 1] / 51), b = Math.round(rgba[o + 2] / 51);
      indices[i] = r * 36 + g * 6 + b;
    }
    parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x04]), u16(delayCs), Buffer.from([0x00, 0x00]));
    parts.push(Buffer.from([0x2c]), u16(0), u16(0), u16(width), u16(height), Buffer.from([0x00]));
    parts.push(Buffer.from(lzw(indices)));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

export { decodePng, encodePng, comparePng, encodeGif };
