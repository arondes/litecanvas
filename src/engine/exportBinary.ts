import type { ColorSpaceProfile, ExifMetadata } from '../types/editor';

// Standard CRC32 table for valid PNG chunk injection
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  const out = new Uint8Array(12 + len);
  const view = new DataView(out.buffer);
  view.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  view.setUint32(8 + len, crc, false);
  return out;
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0x7f;
  }
  return out;
}

function asciiNulBytes(str: string): Uint8Array {
  const clean = str.trim();
  const out = new Uint8Array(clean.length + 1);
  for (let i = 0; i < clean.length; i++) {
    out[i] = clean.charCodeAt(i) & 0x7f;
  }
  out[clean.length] = 0;
  return out;
}

/* ---------------- Pixel Color Space Conversion (sRGB -> Adobe RGB / Display P3) ---------------- */

const SRGB_BYTE_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_BYTE_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const GAMMA22_LUT_SIZE = 4096;
const LINEAR_TO_ADOBE_BYTE = new Uint8Array(GAMMA22_LUT_SIZE + 1);
for (let i = 0; i <= GAMMA22_LUT_SIZE; i++) {
  const lin = i / GAMMA22_LUT_SIZE;
  LINEAR_TO_ADOBE_BYTE[i] = Math.min(
    255,
    Math.max(0, Math.round(Math.pow(lin, 1 / 2.19921875) * 255))
  );
}

const LINEAR_TO_SRGB_BYTE = new Uint8Array(GAMMA22_LUT_SIZE + 1);
for (let i = 0; i <= GAMMA22_LUT_SIZE; i++) {
  const lin = i / GAMMA22_LUT_SIZE;
  const srgb = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
  LINEAR_TO_SRGB_BYTE[i] = Math.min(255, Math.max(0, Math.round(srgb * 255)));
}

function quantizeLut(lut: Uint8Array, lin: number): number {
  if (lin <= 0) return 0;
  if (lin >= 1) return 255;
  return lut[Math.round(lin * GAMMA22_LUT_SIZE)];
}

/**
 * Converts working-space sRGB RGBA bytes in-place to target gamut encoding:
 * - 'Adobe RGB': sRGB -> Linear sRGB -> Bradford/D65 Adobe RGB (1998) -> Gamma 2.1992
 * - 'Display P3': sRGB -> Linear sRGB -> Display P3 primaries -> sRGB TRC
 * - 'sRGB': identity no-op
 */
export function convertSrgbRgbaColorSpace(
  rgba: Uint8ClampedArray,
  target: ColorSpaceProfile
): Uint8ClampedArray {
  if (target === 'sRGB') return rgba;

  if (target === 'Adobe RGB') {
    for (let i = 0; i < rgba.length; i += 4) {
      const lr = SRGB_BYTE_TO_LINEAR[rgba[i]];
      const lg = SRGB_BYTE_TO_LINEAR[rgba[i + 1]];
      const lb = SRGB_BYTE_TO_LINEAR[rgba[i + 2]];

      // Exact Linear sRGB -> Linear Adobe RGB (D65) matrix
      const ar = 0.715158 * lr + 0.284842 * lg;
      const ag = lg;
      const ab = 0.041166 * lg + 0.958834 * lb;

      rgba[i] = quantizeLut(LINEAR_TO_ADOBE_BYTE, ar);
      rgba[i + 1] = quantizeLut(LINEAR_TO_ADOBE_BYTE, ag);
      rgba[i + 2] = quantizeLut(LINEAR_TO_ADOBE_BYTE, ab);
    }
    return rgba;
  }

  // Fallback Display P3 matrix when browser canvas lacks native display-p3 output
  for (let i = 0; i < rgba.length; i += 4) {
    const lr = SRGB_BYTE_TO_LINEAR[rgba[i]];
    const lg = SRGB_BYTE_TO_LINEAR[rgba[i + 1]];
    const lb = SRGB_BYTE_TO_LINEAR[rgba[i + 2]];

    const pr = 0.822462 * lr + 0.177538 * lg;
    const pg = 0.033194 * lr + 0.966806 * lg;
    const pb = 0.017083 * lr + 0.072397 * lg + 0.910520 * lb;

    rgba[i] = quantizeLut(LINEAR_TO_SRGB_BYTE, pr);
    rgba[i + 1] = quantizeLut(LINEAR_TO_SRGB_BYTE, pg);
    rgba[i + 2] = quantizeLut(LINEAR_TO_SRGB_BYTE, pb);
  }
  return rgba;
}

function srgbNormToLinear(u: number): number {
  return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
}

function linearToSrgbNorm(l: number): number {
  const c = l <= 0 ? 0 : l >= 1 ? 1 : l;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function linearToAdobeNorm(l: number): number {
  const c = l <= 0 ? 0 : l >= 1 ? 1 : l;
  return Math.pow(c, 256 / 563);
}

/**
 * Converts 16-bit sRGB RGBA samples (0..65535) in-place to target gamut encoding
 * without quantizing through an 8-bit intermediate buffer.
 */
export function convertSrgbRgba16ColorSpace(
  rgba16: Uint16Array,
  target: ColorSpaceProfile
): Uint16Array {
  if (target === 'sRGB') return rgba16;
  const inv65535 = 1 / 65535;
  if (target === 'Adobe RGB') {
    for (let i = 0; i < rgba16.length; i += 4) {
      const lr = srgbNormToLinear(rgba16[i] * inv65535);
      const lg = srgbNormToLinear(rgba16[i + 1] * inv65535);
      const lb = srgbNormToLinear(rgba16[i + 2] * inv65535);

      const ar = 0.715158 * lr + 0.284842 * lg;
      const ag = lg;
      const ab = 0.041166 * lg + 0.958834 * lb;

      rgba16[i] = Math.round(linearToAdobeNorm(ar) * 65535);
      rgba16[i + 1] = Math.round(linearToAdobeNorm(ag) * 65535);
      rgba16[i + 2] = Math.round(linearToAdobeNorm(ab) * 65535);
    }
    return rgba16;
  }

  for (let i = 0; i < rgba16.length; i += 4) {
    const lr = srgbNormToLinear(rgba16[i] * inv65535);
    const lg = srgbNormToLinear(rgba16[i + 1] * inv65535);
    const lb = srgbNormToLinear(rgba16[i + 2] * inv65535);

    const pr = 0.822462 * lr + 0.177538 * lg;
    const pg = 0.033194 * lr + 0.966806 * lg;
    const pb = 0.017083 * lr + 0.072397 * lg + 0.910520 * lb;

    rgba16[i] = Math.round(linearToSrgbNorm(pr) * 65535);
    rgba16[i + 1] = Math.round(linearToSrgbNorm(pg) * 65535);
    rgba16[i + 2] = Math.round(linearToSrgbNorm(pb) * 65535);
  }
  return rgba16;
}

/* ---------------- Compact ICC v2 Profile Builder ---------------- */

function writeS15Fixed16(view: DataView, offset: number, val: number): void {
  view.setInt32(offset, Math.round(val * 65536), false);
}

function buildXyzTag(x: number, y: number, z: number): Uint8Array {
  const buf = new Uint8Array(20);
  const view = new DataView(buf.buffer);
  buf.set(asciiBytes('XYZ '), 0);
  writeS15Fixed16(view, 8, x);
  writeS15Fixed16(view, 12, y);
  writeS15Fixed16(view, 16, z);
  return buf;
}

function buildDescTag(description: string): Uint8Array {
  const text = asciiNulBytes(description);
  const rawLen = 12 + text.length + 78;
  const paddedLen = (rawLen + 3) & ~3;
  const buf = new Uint8Array(paddedLen);
  const view = new DataView(buf.buffer);
  buf.set(asciiBytes('desc'), 0);
  view.setUint32(8, text.length, false);
  buf.set(text, 12);
  return buf;
}

function buildTextTag(textStr: string): Uint8Array {
  const text = asciiNulBytes(textStr);
  const paddedLen = (8 + text.length + 3) & ~3;
  const buf = new Uint8Array(paddedLen);
  buf.set(asciiBytes('text'), 0);
  buf.set(text, 8);
  return buf;
}

function buildCurvTag(colorSpace: ColorSpaceProfile): Uint8Array {
  if (colorSpace === 'Adobe RGB') {
    // 1-entry u8Fixed8 gamma = 2.19921875 (563/256)
    const buf = new Uint8Array(16);
    const view = new DataView(buf.buffer);
    buf.set(asciiBytes('curv'), 0);
    view.setUint32(8, 1, false);
    view.setUint16(12, 0x0233, false);
    return buf;
  }

  // 256-entry exact sRGB TRC curve LUT (used by both sRGB & Display P3)
  const count = 256;
  const buf = new Uint8Array(12 + count * 2);
  const view = new DataView(buf.buffer);
  buf.set(asciiBytes('curv'), 0);
  view.setUint32(8, count, false);
  for (let i = 0; i < count; i++) {
    const c = i / (count - 1);
    const lin = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    view.setUint16(12 + i * 2, Math.round(lin * 65535), false);
  }
  return buf;
}

/**
 * Generates a compact, valid ICC v2 Matrix-TRC profile for sRGB, Display P3, or Adobe RGB.
 */
export function buildIccProfileBytes(colorSpace: ColorSpaceProfile): Uint8Array {
  const profileName =
    colorSpace === 'Display P3'
      ? 'Display P3'
      : colorSpace === 'Adobe RGB'
        ? 'Adobe RGB (1998)'
        : 'sRGB IEC61966-2.1';

  // D65 -> D50 Bradford-adapted chromaticity matrices
  const primaries =
    colorSpace === 'Display P3'
      ? {
          r: [0.51512, 0.2412, -0.00105],
          g: [0.29198, 0.69225, 0.04189],
          b: [0.1571, 0.06657, 0.78407],
        }
      : colorSpace === 'Adobe RGB'
        ? {
            r: [0.60976, 0.31111, 0.01947],
            g: [0.20524, 0.62566, 0.06089],
            b: [0.14922, 0.06322, 0.74484],
          }
        : {
            r: [0.43607, 0.2225, 0.01393],
            g: [0.38506, 0.71687, 0.0971],
            b: [0.14307, 0.06061, 0.71417],
          };

  const descTag = buildDescTag(profileName);
  const cprtTag = buildTextTag('LiteCanvas Color Profile');
  // ICC v2/v4 Matrix-TRC PCS media white point is fixed at D50; primaries above are Bradford-adapted D65->D50
  const wtptTag = buildXyzTag(0.9642, 1.0, 0.8249);
  const rXyzTag = buildXyzTag(primaries.r[0], primaries.r[1], primaries.r[2]);
  const gXyzTag = buildXyzTag(primaries.g[0], primaries.g[1], primaries.g[2]);
  const bXyzTag = buildXyzTag(primaries.b[0], primaries.b[1], primaries.b[2]);
  const trcTag = buildCurvTag(colorSpace);

  const tagCount = 9;
  const headerSize = 128;
  const tagTableSize = 4 + tagCount * 12;
  const bodyStart = headerSize + tagTableSize;

  let cursor = bodyStart;
  const place = (bytes: Uint8Array) => {
    const off = cursor;
    cursor += (bytes.length + 3) & ~3;
    return { off, bytes };
  };

  const pDesc = place(descTag);
  const pCprt = place(cprtTag);
  const pWtpt = place(wtptTag);
  const pRXyz = place(rXyzTag);
  const pGXyz = place(gXyzTag);
  const pBXyz = place(bXyzTag);
  const pTrc = place(trcTag);

  const totalSize = cursor;
  const icc = new Uint8Array(totalSize);
  const view = new DataView(icc.buffer);

  // ICC v2.4 header (128 bytes)
  view.setUint32(0, totalSize, false);
  view.setUint32(4, 0, false); // CMM
  view.setUint32(8, 0x02400000, false); // v2.4.0
  icc.set(asciiBytes('mntr'), 12); // Display device
  icc.set(asciiBytes('RGB '), 16); // Color space
  icc.set(asciiBytes('XYZ '), 20); // PCS
  view.setUint16(24, 2026, false);
  view.setUint16(26, 1, false);
  view.setUint16(28, 1, false);
  icc.set(asciiBytes('acsp'), 36); // Magic signature
  icc.set(asciiBytes('APPL'), 40);
  view.setUint32(64, 0, false); // Perceptual intent
  // PCS illuminant D50
  writeS15Fixed16(view, 68, 0.9642);
  writeS15Fixed16(view, 72, 1.0);
  writeS15Fixed16(view, 76, 0.8249);
  icc.set(asciiBytes('LTCS'), 80);

  // Tag table
  view.setUint32(headerSize, tagCount, false);
  const tags: Array<[string, number, number]> = [
    ['desc', pDesc.off, pDesc.bytes.length],
    ['cprt', pCprt.off, pCprt.bytes.length],
    ['wtpt', pWtpt.off, pWtpt.bytes.length],
    ['rXYZ', pRXyz.off, pRXyz.bytes.length],
    ['gXYZ', pGXyz.off, pGXyz.bytes.length],
    ['bXYZ', pBXyz.off, pBXyz.bytes.length],
    ['rTRC', pTrc.off, pTrc.bytes.length],
    ['gTRC', pTrc.off, pTrc.bytes.length],
    ['bTRC', pTrc.off, pTrc.bytes.length],
  ];

  tags.forEach(([sig, off, len], idx) => {
    const base = headerSize + 4 + idx * 12;
    icc.set(asciiBytes(sig), base);
    view.setUint32(base + 4, off, false);
    view.setUint32(base + 8, len, false);
  });

  icc.set(pDesc.bytes, pDesc.off);
  icc.set(pCprt.bytes, pCprt.off);
  icc.set(pWtpt.bytes, pWtpt.off);
  icc.set(pRXyz.bytes, pRXyz.off);
  icc.set(pGXyz.bytes, pGXyz.off);
  icc.set(pBXyz.bytes, pBXyz.off);
  icc.set(pTrc.bytes, pTrc.off);

  return icc;
}

/* ---------------- Zlib Stored-Block Encoder (for PNG iCCP) ---------------- */

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

export function encodeZlibStored(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + blockCount * 5 + raw.length + 4);
  out[0] = 0x78; // CMF = deflate, 32K window
  out[1] = 0x01; // FCHECK valid (0x7801 % 31 === 0)

  let pos = 2;
  let offset = 0;
  for (let b = 0; b < blockCount; b++) {
    const chunkLen = Math.min(maxBlock, raw.length - offset);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    const nlen = chunkLen ^ 0xffff;
    out[pos++] = isFinal; // BFINAL + BTYPE=00 (uncompressed stored block)
    out[pos++] = chunkLen & 0xff;
    out[pos++] = (chunkLen >> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >> 8) & 0xff;
    if (chunkLen > 0) {
      out.set(raw.subarray(offset, offset + chunkLen), pos);
      pos += chunkLen;
      offset += chunkLen;
    }
  }

  const checksum = adler32(raw);
  const view = new DataView(out.buffer);
  view.setUint32(pos, checksum, false);
  return out;
}

/* ---------------- TIFF-Wrapped EXIF Builder ---------------- */

interface TiffTagEntry {
  tag: number;
  type: number; // 1=BYTE, 2=ASCII, 3=SHORT, 4=LONG, 5=RATIONAL, 7=UNDEFINED, 10=SRATIONAL
  count: number;
  data?: Uint8Array;
  inlineValue?: number;
}

function u16Le(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, true);
  return b;
}

function u32Le(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return b;
}

function rationalLe(num: number, den: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, Math.max(0, Math.round(num)) >>> 0, true);
  dv.setUint32(4, Math.max(1, Math.round(den)) >>> 0, true);
  return b;
}

function srationalLe(num: number, den: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setInt32(0, Math.round(num) | 0, true);
  dv.setInt32(4, Math.max(1, Math.round(den)) | 0, true);
  return b;
}

function parseExifFraction(raw: string | undefined, scale = 10): [number, number] | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fracMatch = trimmed.match(/([+-]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (fracMatch) {
    const n = parseFloat(fracMatch[1]);
    const d = parseFloat(fracMatch[2]);
    if (Number.isFinite(n) && Number.isFinite(d) && d > 0) {
      return [Math.round(n * scale), Math.round(d * scale)];
    }
  }
  const numMatch = trimmed.match(/([+-]?\d+(?:\.\d+)?)/);
  if (numMatch) {
    const v = parseFloat(numMatch[1]);
    if (Number.isFinite(v)) {
      return [Math.round(v * 1000), 1000];
    }
  }
  return null;
}

function normalizeExifDateTime(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}:\d{2}:\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(
    /^(\d{4})[-/:](\d{1,2})[-/:](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (match) {
    const y = match[1];
    const m = match[2].padStart(2, '0');
    const d = match[3].padStart(2, '0');
    const hh = (match[4] ?? '00').padStart(2, '0');
    const mm = (match[5] ?? '00').padStart(2, '0');
    const ss = (match[6] ?? '00').padStart(2, '0');
    return `${y}:${m}:${d} ${hh}:${mm}:${ss}`;
  }
  return trimmed.slice(0, 19);
}

function dmsRationals(decimal: number): Uint8Array {
  const abs = Math.abs(decimal);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = Math.round((minFloat - min) * 60 * 100);
  const out = new Uint8Array(24);
  out.set(rationalLe(deg, 1), 0);
  out.set(rationalLe(min, 1), 8);
  out.set(rationalLe(sec, 100), 16);
  return out;
}

function buildExifTagSets(
  exif: ExifMetadata,
  options?: { stripGps?: boolean }
): {
  ifd0Extra: TiffTagEntry[];
  exifSubTags: TiffTagEntry[];
  gpsSubTags: TiffTagEntry[];
} {
  const ifd0Extra: TiffTagEntry[] = [];
  const exifSubTags: TiffTagEntry[] = [];
  const gpsSubTags: TiffTagEntry[] = [];

  if (exif.cameraMake) {
    const b = asciiNulBytes(exif.cameraMake);
    ifd0Extra.push({ tag: 271, type: 2, count: b.length, data: b });
  }
  if (exif.cameraModel) {
    const b = asciiNulBytes(exif.cameraModel);
    ifd0Extra.push({ tag: 272, type: 2, count: b.length, data: b });
  }
  const sw = asciiNulBytes('LiteCanvas');
  ifd0Extra.push({ tag: 305, type: 2, count: sw.length, data: sw });

  const normDt = normalizeExifDateTime(exif.dateTimeOriginal);
  if (normDt) {
    const b = asciiNulBytes(normDt);
    ifd0Extra.push({ tag: 306, type: 2, count: b.length, data: b });
    exifSubTags.push({ tag: 0x9003, type: 2, count: b.length, data: b });
  }

  const shutter = parseExifFraction(exif.shutterSpeed, 1);
  if (shutter && shutter[0] >= 0) {
    exifSubTags.push({
      tag: 0x829a,
      type: 5,
      count: 1,
      data: rationalLe(shutter[0], shutter[1]),
    });
  }

  const aperture = parseExifFraction(exif.aperture, 10);
  if (aperture && aperture[0] > 0) {
    exifSubTags.push({
      tag: 0x829d,
      type: 5,
      count: 1,
      data: rationalLe(aperture[0], aperture[1]),
    });
  }

  if (typeof exif.iso === 'number' && exif.iso > 0) {
    exifSubTags.push({
      tag: 0x8827,
      type: 3,
      count: 1,
      inlineValue: Math.min(65535, Math.round(exif.iso)),
    });
  }

  const evBias = parseExifFraction(exif.exposureBias, 100);
  if (evBias) {
    exifSubTags.push({
      tag: 0x9204,
      type: 10,
      count: 1,
      data: srationalLe(evBias[0], evBias[1]),
    });
  }

  const focal = parseExifFraction(exif.focalLength, 10);
  if (focal && focal[0] > 0) {
    exifSubTags.push({
      tag: 0x920a,
      type: 5,
      count: 1,
      data: rationalLe(focal[0], focal[1]),
    });
  }

  const focal35 = parseExifFraction(exif.focalLengthIn35mm, 1);
  if (focal35 && focal35[0] > 0) {
    exifSubTags.push({
      tag: 0xa405,
      type: 3,
      count: 1,
      inlineValue: Math.min(65535, Math.round(focal35[0] / focal35[1])),
    });
  }

  if (exif.lensModel) {
    const b = asciiNulBytes(exif.lensModel);
    exifSubTags.push({ tag: 0xa434, type: 2, count: b.length, data: b });
  }

  if (
    !options?.stripGps &&
    exif.gps &&
    Number.isFinite(exif.gps.latitude) &&
    Number.isFinite(exif.gps.longitude)
  ) {
    gpsSubTags.push({
      tag: 0x0000,
      type: 1,
      count: 4,
      data: new Uint8Array([2, 3, 0, 0]),
    });
    const latRef = asciiNulBytes(exif.gps.latitude >= 0 ? 'N' : 'S');
    gpsSubTags.push({ tag: 0x0001, type: 2, count: latRef.length, data: latRef });
    gpsSubTags.push({
      tag: 0x0002,
      type: 5,
      count: 3,
      data: dmsRationals(exif.gps.latitude),
    });
    const lonRef = asciiNulBytes(exif.gps.longitude >= 0 ? 'E' : 'W');
    gpsSubTags.push({ tag: 0x0003, type: 2, count: lonRef.length, data: lonRef });
    gpsSubTags.push({
      tag: 0x0004,
      type: 5,
      count: 3,
      data: dmsRationals(exif.gps.longitude),
    });
    if (typeof exif.gps.altitudeMeters === 'number' && Number.isFinite(exif.gps.altitudeMeters)) {
      gpsSubTags.push({
        tag: 0x0005,
        type: 1,
        count: 1,
        inlineValue: exif.gps.altitudeMeters >= 0 ? 0 : 1,
      });
      gpsSubTags.push({
        tag: 0x0006,
        type: 5,
        count: 1,
        data: rationalLe(Math.abs(exif.gps.altitudeMeters) * 10, 10),
      });
    }
  }

  return { ifd0Extra, exifSubTags, gpsSubTags };
}

function serializeIfdBlock(
  entries: TiffTagEntry[],
  ifdOffset: number,
  dataStartOffset: number
): { ifdBytes: Uint8Array; extraBytes: Uint8Array; nextOffset: number } {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const ifdLen = 2 + sorted.length * 12 + 4;
  const ifdBytes = new Uint8Array(ifdLen);
  const view = new DataView(ifdBytes.buffer);
  view.setUint16(0, sorted.length, true);

  const extraChunks: Uint8Array[] = [];
  let cursor = dataStartOffset;

  sorted.forEach((entry, idx) => {
    const pos = 2 + idx * 12;
    view.setUint16(pos, entry.tag, true);
    view.setUint16(pos + 2, entry.type, true);
    view.setUint32(pos + 4, entry.count, true);

    if (entry.data && entry.data.length > 4) {
      view.setUint32(pos + 8, cursor, true);
      extraChunks.push(entry.data);
      cursor += entry.data.length;
      if (entry.data.length % 2 === 1) {
        extraChunks.push(new Uint8Array([0]));
        cursor += 1;
      }
    } else if (entry.data) {
      let packed = 0;
      for (let i = 0; i < entry.data.length; i++) {
        packed |= entry.data[i] << (i * 8);
      }
      view.setUint32(pos + 8, packed >>> 0, true);
    } else {
      view.setUint32(pos + 8, (entry.inlineValue ?? 0) >>> 0, true);
    }
  });

  view.setUint32(2 + sorted.length * 12, 0, true);

  const extraTotal = extraChunks.reduce((acc, c) => acc + c.length, 0);
  const extraBytes = new Uint8Array(extraTotal);
  let ePos = 0;
  for (const c of extraChunks) {
    extraBytes.set(c, ePos);
    ePos += c.length;
  }

  void ifdOffset;
  return { ifdBytes, extraBytes, nextOffset: cursor };
}

/**
 * Serializes ExifMetadata into a standalone little-endian TIFF payload ("II*\0...")
 * suitable for JPEG APP1 (after "Exif\0\0") and PNG `eXIf` chunk.
 */
export function buildExifTiffPayload(
  exif: ExifMetadata,
  dpi = 72,
  options?: { stripGps?: boolean }
): Uint8Array | null {
  const { ifd0Extra, exifSubTags, gpsSubTags } = buildExifTagSets(exif, options);
  if (ifd0Extra.length === 0 && exifSubTags.length === 0 && gpsSubTags.length === 0) {
    return null;
  }

  const cleanDpi = Math.max(1, Math.round(dpi || 72));
  const ifd0Tags: TiffTagEntry[] = [
    ...ifd0Extra,
    { tag: 0x0112, type: 3, count: 1, inlineValue: 1 }, // Orientation = Normal
    { tag: 0x011a, type: 5, count: 1, data: rationalLe(cleanDpi, 1) }, // XResolution
    { tag: 0x011b, type: 5, count: 1, data: rationalLe(cleanDpi, 1) }, // YResolution
    { tag: 0x0128, type: 3, count: 1, inlineValue: 2 }, // ResolutionUnit = Inch
  ];

  // Placeholder pointer slots for ExifIFD (0x8769) & GPSIFD (0x8825)
  const hasExifSub = exifSubTags.length > 0;
  const hasGpsSub = gpsSubTags.length > 0;
  if (hasExifSub) ifd0Tags.push({ tag: 0x8769, type: 4, count: 1, inlineValue: 0 });
  if (hasGpsSub) ifd0Tags.push({ tag: 0x8825, type: 4, count: 1, inlineValue: 0 });

  const headerSize = 8;
  const ifd0Len = 2 + ifd0Tags.length * 12 + 4;
  const exifIfdLen = hasExifSub ? 2 + exifSubTags.length * 12 + 4 : 0;
  const gpsIfdLen = hasGpsSub ? 2 + gpsSubTags.length * 12 + 4 : 0;

  const ifd0Off = headerSize;
  const exifIfdOff = ifd0Off + ifd0Len;
  const gpsIfdOff = exifIfdOff + exifIfdLen;
  let dataCursor = gpsIfdOff + gpsIfdLen;

  if (hasExifSub) {
    const slot = ifd0Tags.find((t) => t.tag === 0x8769)!;
    slot.inlineValue = exifIfdOff;
  }
  if (hasGpsSub) {
    const slot = ifd0Tags.find((t) => t.tag === 0x8825)!;
    slot.inlineValue = gpsIfdOff;
  }

  const b0 = serializeIfdBlock(ifd0Tags, ifd0Off, dataCursor);
  dataCursor = b0.nextOffset;
  const bExif = hasExifSub
    ? serializeIfdBlock(exifSubTags, exifIfdOff, dataCursor)
    : { ifdBytes: new Uint8Array(0), extraBytes: new Uint8Array(0), nextOffset: dataCursor };
  dataCursor = bExif.nextOffset;
  const bGps = hasGpsSub
    ? serializeIfdBlock(gpsSubTags, gpsIfdOff, dataCursor)
    : { ifdBytes: new Uint8Array(0), extraBytes: new Uint8Array(0), nextOffset: dataCursor };
  dataCursor = bGps.nextOffset;

  const out = new Uint8Array(dataCursor);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0x4949, false); // "II"
  dv.setUint16(2, 42, true);
  dv.setUint32(4, headerSize, true);

  out.set(b0.ifdBytes, ifd0Off);
  out.set(bExif.ifdBytes, exifIfdOff);
  out.set(bGps.ifdBytes, gpsIfdOff);

  let extraCursor = gpsIfdOff + gpsIfdLen;
  out.set(b0.extraBytes, extraCursor);
  extraCursor += b0.extraBytes.length;
  out.set(bExif.extraBytes, extraCursor);
  extraCursor += bExif.extraBytes.length;
  out.set(bGps.extraBytes, extraCursor);

  return out;
}

/**
 * Injects PNG `pHYs` DPI metadata chunk, real zlib-compressed `iCCP` ICC v2 profile chunk,
 * and optional `eXIf` chunk without altering image pixel dimensions (`IHDR` stays untouched).
 */
export function injectPngMetadata(
  pngBytes: Uint8Array,
  opts: {
    dpi: number;
    colorSpace?: ColorSpaceProfile;
    embedIcc?: boolean;
    preserveExif?: boolean;
    stripGps?: boolean;
    exif?: ExifMetadata;
  }
): Uint8Array {
  if (pngBytes.length < 33) return pngBytes;
  if (
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const cleanDpi = Math.max(1, Math.round(opts.dpi || 72));
  const ppm = Math.round(cleanDpi / 0.0254);

  const physData = new Uint8Array(9);
  const physView = new DataView(physData.buffer);
  physView.setUint32(0, ppm, false);
  physView.setUint32(4, ppm, false);
  physData[8] = 1;
  const extraChunks: Uint8Array[] = [makePngChunk('pHYs', physData)];

  if (opts.embedIcc) {
    const cs = opts.colorSpace ?? 'sRGB';
    const iccBytes = buildIccProfileBytes(cs);
    const compressedIcc = encodeZlibStored(iccBytes);
    const profileTitle = asciiNulBytes(cs === 'sRGB' ? 'sRGB IEC61966-2.1' : cs);
    const iccpPayload = new Uint8Array(profileTitle.length + 1 + compressedIcc.length);
    iccpPayload.set(profileTitle, 0);
    iccpPayload[profileTitle.length] = 0; // compression method 0 = zlib
    iccpPayload.set(compressedIcc, profileTitle.length + 1);
    extraChunks.push(makePngChunk('iCCP', iccpPayload));
  }

  if (opts.preserveExif && opts.exif) {
    const exifTiff = buildExifTiffPayload(opts.exif, cleanDpi, {
      stripGps: opts.stripGps,
    });
    if (exifTiff) {
      extraChunks.push(makePngChunk('eXIf', exifTiff));
    }
  }

  // Strip conflicting ancillary chunks (sRGB/iCCP/pHYs/eXIf/gAMA/cHRM) so PNG stays strictly valid
  const stripTypes = new Set(['sRGB', 'iCCP', 'pHYs', 'eXIf', 'gAMA', 'cHRM']);
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const preservedChunks: Uint8Array[] = [];
  let ihdrChunk: Uint8Array | null = null;
  let cursor = 8;

  while (cursor + 12 <= pngBytes.length) {
    const chunkLen = dv.getUint32(cursor, false);
    const totalLen = 12 + chunkLen;
    if (cursor + totalLen > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[cursor + 4],
      pngBytes[cursor + 5],
      pngBytes[cursor + 6],
      pngBytes[cursor + 7]
    );
    const slice = pngBytes.subarray(cursor, cursor + totalLen);
    if (type === 'IHDR' && !ihdrChunk) {
      ihdrChunk = slice;
    } else if (!stripTypes.has(type)) {
      preservedChunks.push(slice);
    }
    cursor += totalLen;
    if (type === 'IEND') break;
  }

  if (!ihdrChunk) return pngBytes;

  const totalOut =
    8 +
    ihdrChunk.length +
    extraChunks.reduce((s, c) => s + c.length, 0) +
    preservedChunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalOut);
  out.set(pngBytes.subarray(0, 8), 0);
  let outPos = 8;
  out.set(ihdrChunk, outPos);
  outPos += ihdrChunk.length;
  for (const c of extraChunks) {
    out.set(c, outPos);
    outPos += c.length;
  }
  for (const c of preservedChunks) {
    out.set(c, outPos);
    outPos += c.length;
  }
  return out;
}

function bytesMatchAscii(
  bytes: Uint8Array,
  offset: number,
  ascii: string,
  extraZeroCount = 0
): boolean {
  if (offset + ascii.length + extraZeroCount > bytes.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  for (let z = 0; z < extraZeroCount; z++) {
    if (bytes[offset + ascii.length + z] !== 0) return false;
  }
  return true;
}

export interface JpegSegmentSummary {
  marker: number;
  label: string;
  length: number;
}

/**
 * Lists top-level pre-SOS JPEG header segments (APP0..APP15, DQT, DHT, SOF, etc.)
 * for metadata validation and deduplication checks.
 */
export function inspectJpegSegments(jpegBytes: Uint8Array): JpegSegmentSummary[] {
  const segments: JpegSegmentSummary[] = [];
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return segments;
  }
  let cursor = 2;
  while (cursor < jpegBytes.length) {
    if (jpegBytes[cursor] !== 0xff) break;
    let ffEnd = cursor;
    while (ffEnd < jpegBytes.length && jpegBytes[ffEnd] === 0xff) ffEnd++;
    if (ffEnd >= jpegBytes.length) break;
    const marker = jpegBytes[ffEnd];
    if (marker === 0xd9) {
      segments.push({ marker, label: 'EOI', length: 2 });
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      segments.push({ marker, label: `0xFF${marker.toString(16).toUpperCase()}`, length: 2 });
      cursor = ffEnd + 1;
      continue;
    }
    if (ffEnd + 3 > jpegBytes.length) break;
    const segLen = (jpegBytes[ffEnd + 1] << 8) | jpegBytes[ffEnd + 2];
    const segEnd = ffEnd + 1 + segLen;
    if (segLen < 2 || segEnd > jpegBytes.length) break;

    const payloadOff = ffEnd + 3;
    let label = `0xFF${marker.toString(16).toUpperCase().padStart(2, '0')}`;
    if (marker === 0xe0 && bytesMatchAscii(jpegBytes, payloadOff, 'JFIF', 1)) {
      label = 'APP0/JFIF';
    } else if (marker === 0xe1 && bytesMatchAscii(jpegBytes, payloadOff, 'Exif', 2)) {
      label = 'APP1/Exif';
    } else if (marker === 0xe2 && bytesMatchAscii(jpegBytes, payloadOff, 'ICC_PROFILE', 1)) {
      label = 'APP2/ICC_PROFILE';
    } else if (marker === 0xda) {
      label = 'SOS';
    }

    segments.push({ marker, label, length: segLen });
    if (marker === 0xda) break;
    cursor = segEnd;
  }
  return segments;
}

function stripJpegConflictingMetadata(jpegBytes: Uint8Array, startOffset: number): Uint8Array {
  const kept: Uint8Array[] = [];
  let cursor = startOffset;

  while (cursor < jpegBytes.length) {
    if (jpegBytes[cursor] !== 0xff) {
      kept.push(jpegBytes.subarray(cursor));
      break;
    }
    let ffEnd = cursor;
    while (ffEnd < jpegBytes.length && jpegBytes[ffEnd] === 0xff) ffEnd++;
    if (ffEnd >= jpegBytes.length) {
      kept.push(jpegBytes.subarray(cursor));
      break;
    }

    const marker = jpegBytes[ffEnd];
    if (marker === 0xda || marker === 0xd9) {
      kept.push(jpegBytes.subarray(cursor));
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      kept.push(jpegBytes.subarray(cursor, ffEnd + 1));
      cursor = ffEnd + 1;
      continue;
    }
    if (ffEnd + 3 > jpegBytes.length) {
      kept.push(jpegBytes.subarray(cursor));
      break;
    }

    const segLen = (jpegBytes[ffEnd + 1] << 8) | jpegBytes[ffEnd + 2];
    const segEnd = ffEnd + 1 + segLen;
    if (segLen < 2 || segEnd > jpegBytes.length) {
      kept.push(jpegBytes.subarray(cursor));
      break;
    }

    const payloadOff = ffEnd + 3;
    const isJFIF = marker === 0xe0 && bytesMatchAscii(jpegBytes, payloadOff, 'JFIF', 1);
    const isExif = marker === 0xe1 && bytesMatchAscii(jpegBytes, payloadOff, 'Exif', 2);
    const isIcc = marker === 0xe2 && bytesMatchAscii(jpegBytes, payloadOff, 'ICC_PROFILE', 1);

    if (!isJFIF && !isExif && !isIcc) {
      kept.push(jpegBytes.subarray(cursor, segEnd));
    }
    cursor = segEnd;
  }

  const totalLen = kept.reduce((sum, part) => sum + part.length, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of kept) {
    combined.set(part, pos);
    pos += part.length;
  }
  return combined;
}

/**
 * Updates/injects JPEG JFIF APP0 DPI metadata plus optional APP1 EXIF/GPS & APP2 ICC_PROFILE
 * segments without altering pixel data, stripping pre-existing conflicting EXIF/ICC segments.
 */
export function injectJpegMetadata(
  jpegBytes: Uint8Array,
  opts: {
    dpi: number;
    colorSpace?: ColorSpaceProfile;
    embedIcc?: boolean;
    preserveExif?: boolean;
    stripGps?: boolean;
    exif?: ExifMetadata;
  }
): Uint8Array {
  if (jpegBytes.length < 20 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }
  const cleanDpi = Math.max(1, Math.min(65535, Math.round(opts.dpi || 72)));

  let app0Chunk: Uint8Array;
  let restOffset = 2;

  // Preserve or update existing APP0 JFIF header if immediately after SOI
  if (
    jpegBytes[2] === 0xff &&
    jpegBytes[3] === 0xe0 &&
    jpegBytes[6] === 0x4a &&
    jpegBytes[7] === 0x46 &&
    jpegBytes[8] === 0x49 &&
    jpegBytes[9] === 0x46
  ) {
    const segLen = (jpegBytes[4] << 8) | jpegBytes[5];
    const totalLen = Math.min(jpegBytes.length - 2, 2 + segLen);
    app0Chunk = new Uint8Array(jpegBytes.subarray(2, 2 + totalLen));
    if (app0Chunk.length >= 16) {
      app0Chunk[11] = 1; // units = dots per inch
      app0Chunk[12] = (cleanDpi >> 8) & 0xff;
      app0Chunk[13] = cleanDpi & 0xff;
      app0Chunk[14] = (cleanDpi >> 8) & 0xff;
      app0Chunk[15] = cleanDpi & 0xff;
    }
    restOffset = 2 + totalLen;
  } else {
    app0Chunk = new Uint8Array([
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
      (cleanDpi >> 8) & 0xff, cleanDpi & 0xff,
      (cleanDpi >> 8) & 0xff, cleanDpi & 0xff,
      0x00, 0x00,
    ]);
  }

  const insertedSegments: Uint8Array[] = [];

  if (opts.preserveExif && opts.exif) {
    const exifTiff = buildExifTiffPayload(opts.exif, cleanDpi, {
      stripGps: opts.stripGps,
    });
    if (exifTiff && exifTiff.length + 8 <= 65535) {
      const segLen = 2 + 6 + exifTiff.length;
      const app1 = new Uint8Array(2 + segLen);
      app1[0] = 0xff;
      app1[1] = 0xe1;
      app1[2] = (segLen >> 8) & 0xff;
      app1[3] = segLen & 0xff;
      app1.set(asciiNulBytes('Exif'), 4); // 'E','x','i','f',0
      app1[9] = 0;
      app1.set(exifTiff, 10);
      insertedSegments.push(app1);
    }
  }

  if (opts.embedIcc) {
    const iccBytes = buildIccProfileBytes(opts.colorSpace ?? 'sRGB');
    if (iccBytes.length + 16 <= 65535) {
      const segLen = 2 + 14 + iccBytes.length;
      const app2 = new Uint8Array(2 + segLen);
      app2[0] = 0xff;
      app2[1] = 0xe2;
      app2[2] = (segLen >> 8) & 0xff;
      app2[3] = segLen & 0xff;
      app2.set(asciiNulBytes('ICC_PROFILE'), 4); // 12 bytes including trailing \0
      app2[16] = 1; // chunk seq = 1
      app2[17] = 1; // total chunks = 1
      app2.set(iccBytes, 18);
      insertedSegments.push(app2);
    }
  }

  const rest = stripJpegConflictingMetadata(jpegBytes, restOffset);
  const totalOut =
    2 +
    app0Chunk.length +
    insertedSegments.reduce((s, c) => s + c.length, 0) +
    rest.length;
  const out = new Uint8Array(totalOut);
  out[0] = 0xff;
  out[1] = 0xd8;
  let pos = 2;
  out.set(app0Chunk, pos);
  pos += app0Chunk.length;
  for (const seg of insertedSegments) {
    out.set(seg, pos);
    pos += seg.length;
  }
  out.set(rest, pos);
  return out;
}

/**
 * Independent ICC v2 binary parser for regression verification & diagnostics.
 */
export interface ParsedIccProfileSummary {
  size: number;
  versionMajor: number;
  versionMinor: number;
  colorSpace: string;
  pcs: string;
  signature: string;
  pcsIlluminant: [number, number, number];
  description: string;
  whitePointXyz?: [number, number, number];
  redXyz?: [number, number, number];
  greenXyz?: [number, number, number];
  blueXyz?: [number, number, number];
  tags: string[];
}

export function parseIccProfileSummary(iccBytes: Uint8Array): ParsedIccProfileSummary {
  if (iccBytes.length < 132) {
    throw new Error('Invalid ICC profile: too short');
  }
  const dv = new DataView(iccBytes.buffer, iccBytes.byteOffset, iccBytes.byteLength);
  const readStr = (off: number, len: number) =>
    String.fromCharCode(...iccBytes.subarray(off, off + len)).replace(/\0+$/, '');
  const readS15Fixed16 = (off: number) => dv.getInt32(off, false) / 65536;
  const readXyzTag = (off: number, len: number): [number, number, number] | undefined => {
    if (len < 20 || readStr(off, 4) !== 'XYZ ') return undefined;
    return [
      readS15Fixed16(off + 8),
      readS15Fixed16(off + 12),
      readS15Fixed16(off + 16),
    ];
  };

  const size = dv.getUint32(0, false);
  const verRaw = dv.getUint32(8, false);
  const versionMajor = (verRaw >>> 24) & 0xff;
  const versionMinor = (verRaw >>> 20) & 0x0f;
  const colorSpace = readStr(16, 4);
  const pcs = readStr(20, 4);
  const signature = readStr(36, 4);
  const pcsIlluminant: [number, number, number] = [
    readS15Fixed16(68),
    readS15Fixed16(72),
    readS15Fixed16(76),
  ];

  const tagCount = dv.getUint32(128, false);
  const tags: string[] = [];
  let description = '';
  let whitePointXyz: [number, number, number] | undefined;
  let redXyz: [number, number, number] | undefined;
  let greenXyz: [number, number, number] | undefined;
  let blueXyz: [number, number, number] | undefined;

  for (let i = 0; i < tagCount; i++) {
    const base = 132 + i * 12;
    if (base + 12 > iccBytes.length) break;
    const sig = readStr(base, 4);
    const off = dv.getUint32(base + 4, false);
    const len = dv.getUint32(base + 8, false);
    tags.push(sig);
    if (off + len > iccBytes.length) continue;
    if (sig === 'desc' && len >= 12 && readStr(off, 4) === 'desc') {
      const asciiCount = dv.getUint32(off + 8, false);
      description = readStr(off + 12, Math.min(asciiCount, Math.max(0, len - 12)));
    } else if (sig === 'wtpt') {
      whitePointXyz = readXyzTag(off, len);
    } else if (sig === 'rXYZ') {
      redXyz = readXyzTag(off, len);
    } else if (sig === 'gXYZ') {
      greenXyz = readXyzTag(off, len);
    } else if (sig === 'bXYZ') {
      blueXyz = readXyzTag(off, len);
    }
  }

  return {
    size,
    versionMajor,
    versionMinor,
    colorSpace,
    pcs,
    signature,
    pcsIlluminant,
    description,
    whitePointXyz,
    redXyz,
    greenXyz,
    blueXyz,
    tags,
  };
}

export interface TiffEncodeOptions {
  dpi: number;
  bitDepth?: 8 | 16;
  rgba16?: Uint16Array;
  colorSpace?: ColorSpaceProfile;
  embedIcc?: boolean;
  preserveExif?: boolean;
  stripGps?: boolean;
  exif?: ExifMetadata;
}

function buildTiffHeaderAndLayout(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: TiffEncodeOptions
) {
  const bitDepth: 8 | 16 = options.bitDepth === 16 ? 16 : 8;
  const cleanDpi = Math.max(1, Math.round(options.dpi || 72));
  const bytesPerSample = bitDepth === 16 ? 2 : 1;

  // Pack compact 3-channel RGB when every pixel is fully opaque (LC-18);
  // keep 4-channel RGBA + ExtraSamples=2 (Unassociated alpha) when transparency exists.
  let hasAlpha = false;
  const pixelCount = width * height;
  if (options.rgba16 && options.rgba16.length >= pixelCount * 4) {
    for (let i = 3; i < pixelCount * 4; i += 4) {
      if (options.rgba16[i] < 65535) {
        hasAlpha = true;
        break;
      }
    }
  } else {
    for (let i = 3; i < pixelCount * 4; i += 4) {
      if (rgba[i] < 255) {
        hasAlpha = true;
        break;
      }
    }
  }
  const samplesPerPixel: 3 | 4 = hasAlpha ? 4 : 3;
  const rowBytes = width * samplesPerPixel * bytesPerSample;
  const pixelBytes = height * rowBytes;

  const targetStripBytes = 256 * 1024;
  const rowsPerStrip = Math.max(1, Math.min(height, Math.floor(targetStripBytes / Math.max(1, rowBytes))));
  const stripCount = Math.max(1, Math.ceil(height / rowsPerStrip));

  const bitsData = new Uint8Array(samplesPerPixel * 2);
  const bitsDv = new DataView(bitsData.buffer);
  for (let i = 0; i < samplesPerPixel; i++) bitsDv.setUint16(i * 2, bitDepth, true);

  const stripOffsetsData = stripCount > 1 ? new Uint8Array(stripCount * 4) : null;
  const stripCountsData = stripCount > 1 ? new Uint8Array(stripCount * 4) : null;
  const stripCountsDv = stripCountsData ? new DataView(stripCountsData.buffer) : null;
  if (stripCountsDv) {
    for (let s = 0; s < stripCount; s++) {
      const stripRows = Math.min(rowsPerStrip, height - s * rowsPerStrip);
      stripCountsDv.setUint32(s * 4, stripRows * rowBytes, true);
    }
  }

  const ifd0Tags: TiffTagEntry[] = [
    { tag: 256, type: 4, count: 1, inlineValue: width }, // ImageWidth
    { tag: 257, type: 4, count: 1, inlineValue: height }, // ImageLength
    { tag: 258, type: 3, count: samplesPerPixel, data: bitsData }, // BitsPerSample
    { tag: 259, type: 3, count: 1, inlineValue: 1 }, // Compression = None
    { tag: 262, type: 3, count: 1, inlineValue: 2 }, // PhotometricInterpretation = RGB
    stripOffsetsData
      ? { tag: 273, type: 4, count: stripCount, data: stripOffsetsData }
      : { tag: 273, type: 4, count: 1, inlineValue: 0 }, // StripOffsets
    { tag: 277, type: 3, count: 1, inlineValue: samplesPerPixel }, // SamplesPerPixel
    { tag: 278, type: 4, count: 1, inlineValue: rowsPerStrip }, // RowsPerStrip
    stripCountsData
      ? { tag: 279, type: 4, count: stripCount, data: stripCountsData }
      : { tag: 279, type: 4, count: 1, inlineValue: pixelBytes }, // StripByteCounts
    { tag: 282, type: 5, count: 1, data: rationalLe(cleanDpi, 1) }, // XResolution
    { tag: 283, type: 5, count: 1, data: rationalLe(cleanDpi, 1) }, // YResolution
    { tag: 296, type: 3, count: 1, inlineValue: 2 }, // ResolutionUnit = Inch
  ];

  if (hasAlpha) {
    // Tag 338 ExtraSamples = 2 (Unassociated alpha)
    ifd0Tags.push({ tag: 338, type: 3, count: 1, inlineValue: 2 });
  }

  let exifSubTags: TiffTagEntry[] = [];
  let gpsSubTags: TiffTagEntry[] = [];
  if (options.preserveExif && options.exif) {
    const sets = buildExifTagSets(options.exif, { stripGps: options.stripGps });
    ifd0Tags.push(...sets.ifd0Extra);
    exifSubTags = sets.exifSubTags;
    gpsSubTags = sets.gpsSubTags;
    if (exifSubTags.length > 0) {
      ifd0Tags.push({ tag: 34665, type: 4, count: 1, inlineValue: 0 });
    }
    if (gpsSubTags.length > 0) {
      ifd0Tags.push({ tag: 34853, type: 4, count: 1, inlineValue: 0 });
    }
  }

  if (options.embedIcc) {
    const iccBytes = buildIccProfileBytes(options.colorSpace ?? 'sRGB');
    ifd0Tags.push({ tag: 34675, type: 7, count: iccBytes.length, data: iccBytes });
  }

  const headerSize = 8;
  const ifd0Len = 2 + ifd0Tags.length * 12 + 4;
  const exifIfdLen = exifSubTags.length > 0 ? 2 + exifSubTags.length * 12 + 4 : 0;
  const gpsIfdLen = gpsSubTags.length > 0 ? 2 + gpsSubTags.length * 12 + 4 : 0;

  const ifd0Off = headerSize;
  const exifIfdOff = ifd0Off + ifd0Len;
  const gpsIfdOff = exifIfdOff + exifIfdLen;
  const dataAreaOff = gpsIfdOff + gpsIfdLen;

  if (exifSubTags.length > 0) {
    ifd0Tags.find((t) => t.tag === 34665)!.inlineValue = exifIfdOff;
  }
  if (gpsSubTags.length > 0) {
    ifd0Tags.find((t) => t.tag === 34853)!.inlineValue = gpsIfdOff;
  }

  const tmp0 = serializeIfdBlock(ifd0Tags, ifd0Off, dataAreaOff);
  const tmpExif =
    exifSubTags.length > 0
      ? serializeIfdBlock(exifSubTags, exifIfdOff, tmp0.nextOffset)
      : { ifdBytes: new Uint8Array(0), extraBytes: new Uint8Array(0), nextOffset: tmp0.nextOffset };
  const tmpGps =
    gpsSubTags.length > 0
      ? serializeIfdBlock(gpsSubTags, gpsIfdOff, tmpExif.nextOffset)
      : { ifdBytes: new Uint8Array(0), extraBytes: new Uint8Array(0), nextOffset: tmpExif.nextOffset };

  const pixelOffset = (tmpGps.nextOffset + 1) & ~1;
  if (stripOffsetsData) {
    const offDv = new DataView(stripOffsetsData.buffer);
    let curOff = pixelOffset;
    for (let s = 0; s < stripCount; s++) {
      offDv.setUint32(s * 4, curOff, true);
      const stripRows = Math.min(rowsPerStrip, height - s * rowsPerStrip);
      curOff += stripRows * rowBytes;
    }
  } else {
    ifd0Tags.find((t) => t.tag === 273)!.inlineValue = pixelOffset;
  }

  const final0 = serializeIfdBlock(ifd0Tags, ifd0Off, dataAreaOff);

  const buf = new ArrayBuffer(pixelOffset + pixelBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint16(0, 0x4949, false); // "II"
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  bytes.set(final0.ifdBytes, ifd0Off);
  bytes.set(tmpExif.ifdBytes, exifIfdOff);
  bytes.set(tmpGps.ifdBytes, gpsIfdOff);

  let extraCursor = dataAreaOff;
  bytes.set(final0.extraBytes, extraCursor);
  extraCursor += final0.extraBytes.length;
  bytes.set(tmpExif.extraBytes, extraCursor);
  extraCursor += tmpExif.extraBytes.length;
  bytes.set(tmpGps.extraBytes, extraCursor);

  return {
    buf,
    view,
    bytes,
    bitDepth,
    samplesPerPixel,
    pixelOffset,
    rowBytes,
    rowsPerStrip,
    stripCount,
  };
}

function writeTiffPixelRows(
  rgba: Uint8ClampedArray,
  bytes: Uint8Array,
  view: DataView,
  width: number,
  startRow: number,
  rowCount: number,
  bitDepth: 8 | 16,
  samplesPerPixel: 3 | 4,
  pixelOffset: number,
  rowBytes: number,
  rgba16?: Uint16Array
): void {
  const startPixel = startRow * width;
  const endPixel = (startRow + rowCount) * width;
  let outPos = pixelOffset + startRow * rowBytes;

  if (bitDepth === 8) {
    if (rgba16 && rgba16.length >= endPixel * 4) {
      if (samplesPerPixel === 4) {
        for (let c = startPixel * 4; c < endPixel * 4; c++) {
          bytes[outPos++] = rgba16[c] >> 8;
        }
      } else {
        for (let p = startPixel; p < endPixel; p++) {
          const s = p * 4;
          bytes[outPos] = rgba16[s] >> 8;
          bytes[outPos + 1] = rgba16[s + 1] >> 8;
          bytes[outPos + 2] = rgba16[s + 2] >> 8;
          outPos += 3;
        }
      }
      return;
    }
    if (samplesPerPixel === 4) {
      const byteStart = startPixel * 4;
      const byteEnd = endPixel * 4;
      bytes.set(rgba.subarray(byteStart, byteEnd), outPos);
    } else {
      for (let p = startPixel; p < endPixel; p++) {
        const s = p * 4;
        bytes[outPos] = rgba[s];
        bytes[outPos + 1] = rgba[s + 1];
        bytes[outPos + 2] = rgba[s + 2];
        outPos += 3;
      }
    }
    return;
  }

  if (rgba16 && rgba16.length >= endPixel * 4) {
    if (samplesPerPixel === 4) {
      const startComp = startPixel * 4;
      const endComp = endPixel * 4;
      for (let c = startComp; c < endComp; c++) {
        view.setUint16(outPos, rgba16[c], true);
        outPos += 2;
      }
    } else {
      for (let p = startPixel; p < endPixel; p++) {
        const s = p * 4;
        view.setUint16(outPos, rgba16[s], true);
        view.setUint16(outPos + 2, rgba16[s + 1], true);
        view.setUint16(outPos + 4, rgba16[s + 2], true);
        outPos += 6;
      }
    }
    return;
  }

  if (samplesPerPixel === 4) {
    const startComp = startPixel * 4;
    const endComp = endPixel * 4;
    for (let c = startComp; c < endComp; c++) {
      view.setUint16(outPos, rgba[c] * 257, true);
      outPos += 2;
    }
  } else {
    for (let p = startPixel; p < endPixel; p++) {
      const s = p * 4;
      view.setUint16(outPos, rgba[s] * 257, true);
      view.setUint16(outPos + 2, rgba[s + 1] * 257, true);
      view.setUint16(outPos + 4, rgba[s + 2] * 257, true);
      outPos += 6;
    }
  }
}

/**
 * Encodes RGBA pixel data into an uncompressed multi-strip baseline TIFF ArrayBuffer
 * supporting 8-bit or 16-bit container output (true 16-bit when `rgba16` is supplied),
 * compact RGB (opaque) or RGBA + ExtraSamples=2, DPI, optional ICC (tag 34675) & EXIF/GPS IFDs.
 */
export function encodeRgbaToTiffBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: TiffEncodeOptions
): ArrayBuffer {
  const layout = buildTiffHeaderAndLayout(rgba, width, height, options);
  writeTiffPixelRows(
    rgba,
    layout.bytes,
    layout.view,
    width,
    0,
    height,
    layout.bitDepth,
    layout.samplesPerPixel,
    layout.pixelOffset,
    layout.rowBytes,
    options.rgba16
  );
  return layout.buf;
}

/**
 * Asynchronous multi-strip TIFF encoder that yields periodically to keep UI responsive
 * and honors AbortSignal cancellation during 45MP–60MP exports (LC-19).
 */
export async function encodeRgbaToTiffBufferAsync(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: TiffEncodeOptions & {
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  }
): Promise<ArrayBuffer> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const layout = buildTiffHeaderAndLayout(rgba, width, height, options);
  const { stripCount, rowsPerStrip } = layout;

  for (let s = 0; s < stripCount; s++) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const startRow = s * rowsPerStrip;
    const rowCount = Math.min(rowsPerStrip, height - startRow);
    writeTiffPixelRows(
      rgba,
      layout.bytes,
      layout.view,
      width,
      startRow,
      rowCount,
      layout.bitDepth,
      layout.samplesPerPixel,
      layout.pixelOffset,
      layout.rowBytes,
      options.rgba16
    );
    options.onProgress?.((s + 1) / stripCount);
    if (stripCount > 1 && (s + 1) % 8 === 0 && s + 1 < stripCount) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return layout.buf;
}

export { u16Le, u32Le };
