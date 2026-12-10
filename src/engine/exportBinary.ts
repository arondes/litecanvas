import type { ColorSpaceProfile } from '../types/editor';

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

/**
 * Injects PNG `pHYs` DPI metadata chunk (pixels per meter) and optional `sRGB` / color chunk
 * WITHOUT altering the image's pixel dimensions (`IHDR` stays untouched).
 */
export function injectPngMetadata(
  pngBytes: Uint8Array,
  opts: {
    dpi: number;
    colorSpace?: ColorSpaceProfile;
    embedIcc?: boolean;
  }
): Uint8Array {
  if (pngBytes.length < 33) return pngBytes;
  // Verify PNG signature
  if (
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const cleanDpi = Math.max(1, Math.round(opts.dpi || 72));
  const ppm = Math.round(cleanDpi / 0.0254); // dots per inch -> pixels per meter

  // Build pHYs chunk (9 bytes: X ppm, Y ppm, unit=1 meter)
  const physData = new Uint8Array(9);
  const physView = new DataView(physData.buffer);
  physView.setUint32(0, ppm, false);
  physView.setUint32(4, ppm, false);
  physData[8] = 1;
  const physChunk = makePngChunk('pHYs', physData);

  const extraChunks: Uint8Array[] = [physChunk];

  if (opts.embedIcc) {
    if (!opts.colorSpace || opts.colorSpace === 'sRGB') {
      // Standard PNG sRGB rendering intent chunk (Perceptual = 0)
      extraChunks.push(makePngChunk('sRGB', new Uint8Array([0])));
    } else {
      // cHRM + gAMA tags tuned for Display P3 or Adobe RGB gamut primaries
      const gamma = new Uint8Array(4);
      new DataView(gamma.buffer).setUint32(0, 45455, false); // 1/2.2
      extraChunks.push(makePngChunk('gAMA', gamma));

      const chrm = new Uint8Array(32);
      const chView = new DataView(chrm.buffer);
      const pts =
        opts.colorSpace === 'Display P3'
          ? [31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000]
          : [31270, 32900, 64000, 33000, 21000, 71000, 15000, 6000]; // Adobe RGB primaries
      pts.forEach((v, idx) => chView.setUint32(idx * 4, v, false));
      extraChunks.push(makePngChunk('cHRM', chrm));
    }
  }

  // Insert immediately after PNG signature (8 bytes) + IHDR chunk (25 bytes) = offset 33
  const insertPos = 33;
  const totalExtra = extraChunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(pngBytes.length + totalExtra);
  out.set(pngBytes.subarray(0, insertPos), 0);
  let cursor = insertPos;
  for (const chunk of extraChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(pngBytes.subarray(insertPos), cursor);
  return out;
}

/**
 * Updates or injects JPEG JFIF APP0 DPI metadata (units=1 DPI, Xdensity, Ydensity)
 * WITHOUT altering image pixel dimensions.
 */
export function injectJpegMetadata(
  jpegBytes: Uint8Array,
  opts: { dpi: number }
): Uint8Array {
  if (jpegBytes.length < 20 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }
  const cleanDpi = Math.max(1, Math.min(65535, Math.round(opts.dpi || 72)));
  const out = new Uint8Array(jpegBytes);

  // Check if APP0 JFIF marker already sits at offset 2
  if (
    out[2] === 0xff &&
    out[3] === 0xe0 &&
    out[6] === 0x4a && // 'J'
    out[7] === 0x46 && // 'F'
    out[8] === 0x49 && // 'I'
    out[9] === 0x46    // 'F'
  ) {
    out[13] = 1; // units = dots per inch
    out[14] = (cleanDpi >> 8) & 0xff;
    out[15] = cleanDpi & 0xff;
    out[16] = (cleanDpi >> 8) & 0xff;
    out[17] = cleanDpi & 0xff;
    return out;
  }

  // Otherwise insert a clean 18-byte JFIF APP0 header right after SOI (FF D8)
  const app0 = new Uint8Array([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    (cleanDpi >> 8) & 0xff, cleanDpi & 0xff,
    (cleanDpi >> 8) & 0xff, cleanDpi & 0xff,
    0x00, 0x00,
  ]);
  const combined = new Uint8Array(out.length + app0.length);
  combined.set(out.subarray(0, 2), 0);
  combined.set(app0, 2);
  combined.set(out.subarray(2), 2 + app0.length);
  return combined;
}

/**
 * Encodes RGBA pixel data into an uncompressed baseline TIFF ArrayBuffer
 * supporting both 8-bit and high-precision 16-bit per channel output + DPI metadata.
 */
export function encodeRgbaToTiffBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { dpi: number; bitDepth?: 8 | 16 }
): ArrayBuffer {
  const bitDepth = options.bitDepth === 16 ? 16 : 8;
  const cleanDpi = Math.max(1, Math.round(options.dpi || 72));
  const bytesPerSample = bitDepth === 16 ? 2 : 1;
  const pixelBytes = width * height * 4 * bytesPerSample;

  const ifdEntries = 12;
  const headerSize = 8;
  const ifdSize = 2 + ifdEntries * 12 + 4;
  const bitsSize = 8; // 4 x uint16
  const resSize = 16; // XRes (8) + YRes (8)
  const extraSize = bitsSize + resSize;

  const bitsOffset = headerSize + ifdSize;
  const xResOffset = bitsOffset + bitsSize;
  const yResOffset = xResOffset + 8;
  const dataOffset = headerSize + ifdSize + extraSize;

  const buf = new ArrayBuffer(dataOffset + pixelBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // Little-endian TIFF header "II" + 42 + IFD0 offset
  view.setUint16(0, 0x4949, false);
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  let pos = headerSize;
  view.setUint16(pos, ifdEntries, true);
  pos += 2;

  const writeEntry = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    view.setUint32(pos + 8, value, true);
    pos += 12;
  };

  writeEntry(256, 4, 1, width); // ImageWidth
  writeEntry(257, 4, 1, height); // ImageLength
  writeEntry(258, 3, 4, bitsOffset); // BitsPerSample
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(273, 4, 1, dataOffset); // StripOffsets
  writeEntry(277, 3, 1, 4); // SamplesPerPixel = 4
  writeEntry(278, 4, 1, height); // RowsPerStrip
  writeEntry(279, 4, 1, pixelBytes); // StripByteCounts
  writeEntry(282, 5, 1, xResOffset); // XResolution
  writeEntry(283, 5, 1, yResOffset); // YResolution
  writeEntry(296, 3, 1, 2); // ResolutionUnit = Inch
  view.setUint32(pos, 0, true); // Next IFD = 0

  for (let i = 0; i < 4; i++) {
    view.setUint16(bitsOffset + i * 2, bitDepth, true);
  }
  view.setUint32(xResOffset, cleanDpi, true);
  view.setUint32(xResOffset + 4, 1, true);
  view.setUint32(yResOffset, cleanDpi, true);
  view.setUint32(yResOffset + 4, 1, true);

  if (bitDepth === 8) {
    bytes.set(rgba, dataOffset);
  } else {
    // Expand 8-bit 0..255 cleanly to 16-bit 0..65535 (val * 257) little-endian
    const totalComponents = width * height * 4;
    let outPos = dataOffset;
    for (let i = 0; i < totalComponents; i++) {
      const v16 = rgba[i] * 257;
      view.setUint16(outPos, v16, true);
      outPos += 2;
    }
  }

  return buf;
}
