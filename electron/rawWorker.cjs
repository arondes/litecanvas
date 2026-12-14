const { parentPort } = require('worker_threads');
const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');

const MAX_RAW_FILE_BYTES = 512 * 1024 * 1024;
const MAX_RAW_PIXELS = 100_000_000;

const PNG_CRC_TABLE = (() => {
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

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = data.length;
  const chunk = Buffer.allocUnsafe(12 + len);
  chunk.writeUInt32BE(len, 0);
  chunk.write(type, 4, 4, 'ascii');
  if (len > 0) data.copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + len));
  chunk.writeUInt32BE(crc, 8 + len);
  return chunk;
}

function deflateAsync(buffer) {
  return new Promise((resolve, reject) => {
    zlib.deflate(buffer, { level: 1 }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });
}

async function encodeRgbScanlinesToPng(rawScanlines, width, height) {
  const compressed = await deflateAsync(rawScanlines);
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    pngSig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function encodeLibRawPixelsToPng(srcData, width, height, colors, bits) {
  const rowBytes = width * 3;
  const rowStride = 1 + rowBytes;
  const rawScanlines = Buffer.allocUnsafe(rowStride * height);
  const shift = bits > 8 ? Math.max(0, bits - 8) : 0;

  if (colors === 4) {
    for (let y = 0; y < height; y++) {
      let dst = y * rowStride;
      rawScanlines[dst++] = 0;
      let s = y * width * 4;
      for (let x = 0; x < width; x++) {
        rawScanlines[dst++] = shift ? srcData[s] >> shift : srcData[s];
        rawScanlines[dst++] = shift ? srcData[s + 1] >> shift : srcData[s + 1];
        rawScanlines[dst++] = shift ? srcData[s + 2] >> shift : srcData[s + 2];
        s += 4;
      }
    }
  } else if (colors === 1) {
    for (let y = 0; y < height; y++) {
      let dst = y * rowStride;
      rawScanlines[dst++] = 0;
      let s = y * width;
      for (let x = 0; x < width; x++) {
        const v = shift ? srcData[s++] >> shift : srcData[s++];
        rawScanlines[dst++] = v;
        rawScanlines[dst++] = v;
        rawScanlines[dst++] = v;
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      let dst = y * rowStride;
      rawScanlines[dst++] = 0;
      if (shift === 0 && srcData instanceof Uint8Array) {
        const srcStart = y * rowBytes;
        Buffer.from(srcData.buffer, srcData.byteOffset + srcStart, rowBytes).copy(rawScanlines, dst);
      } else {
        let s = y * width * 3;
        for (let x = 0; x < width; x++) {
          rawScanlines[dst++] = shift ? srcData[s] >> shift : srcData[s];
          rawScanlines[dst++] = shift ? srcData[s + 1] >> shift : srcData[s + 1];
          rawScanlines[dst++] = shift ? srcData[s + 2] >> shift : srcData[s + 2];
          s += 3;
        }
      }
    }
  }

  return encodeRgbScanlinesToPng(rawScanlines, width, height);
}

async function parsePpmAndEncodeToPng(buffer) {
  let offset = 0;
  if (buffer[0] !== 0x50 || buffer[1] !== 0x36) {
    throw new Error('未识别到有效的 PPM P6 图像流');
  }
  offset = 2;

  function nextToken() {
    while (offset < buffer.length) {
      const b = buffer[offset];
      if (b === 0x23) {
        while (offset < buffer.length && buffer[offset] !== 0x0a) offset++;
      } else if (b <= 32) {
        offset++;
      } else {
        break;
      }
    }
    const start = offset;
    while (offset < buffer.length && buffer[offset] > 32 && buffer[offset] !== 0x23) {
      offset++;
    }
    return buffer.toString('ascii', start, offset);
  }

  const width = parseInt(nextToken(), 10);
  const height = parseInt(nextToken(), 10);
  const maxval = parseInt(nextToken(), 10);

  if (buffer[offset] === 0x0d && buffer[offset + 1] === 0x0a) offset += 2;
  else if (buffer[offset] <= 32) offset += 1;

  if (!width || !height || width <= 0 || height <= 0 || width * height > MAX_RAW_PIXELS) {
    throw new Error(`PPM 图像尺寸超出范围 (${width}x${height})`);
  }

  const is16Bit = maxval > 255;
  const rowBytes = width * 3;
  const rowStride = 1 + rowBytes;
  const rawScanlines = Buffer.allocUnsafe(rowStride * height);

  if (is16Bit) {
    let srcPos = offset;
    for (let y = 0; y < height; y++) {
      let dstPos = y * rowStride;
      rawScanlines[dstPos++] = 0;
      for (let x = 0; x < width; x++) {
        rawScanlines[dstPos++] = buffer[srcPos];
        rawScanlines[dstPos++] = buffer[srcPos + 2];
        rawScanlines[dstPos++] = buffer[srcPos + 4];
        srcPos += 6;
      }
    }
  } else {
    let srcPos = offset;
    for (let y = 0; y < height; y++) {
      const dstPos = y * rowStride;
      rawScanlines[dstPos] = 0;
      buffer.copy(rawScanlines, dstPos + 1, srcPos, srcPos + rowBytes);
      srcPos += rowBytes;
    }
  }

  const png = await encodeRgbScanlinesToPng(rawScanlines, width, height);
  return { width, height, png };
}

function inspectJpegStreamAt(bytes, start) {
  let pos = start + 2;
  let width = 0;
  let height = 0;
  let end = -1;

  while (pos < bytes.length - 1) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos++];

    if (marker === 0xd9) {
      end = pos;
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd8) {
      continue;
    }
    if (pos + 2 > bytes.length) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > bytes.length) break;

    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (pos + 7 <= bytes.length) {
        height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      }
    }

    pos += segLen;

    if (marker === 0xda) {
      while (pos < bytes.length - 1) {
        if (bytes[pos] === 0xff) {
          const next = bytes[pos + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            pos += 2;
          } else if (next === 0xff) {
            pos++;
          } else {
            break;
          }
        } else {
          pos++;
        }
      }
    }
  }

  if (end > start && width > 0 && height > 0) {
    return { start, end, width, height };
  }
  return null;
}

function findLargestEmbeddedJpegBytes(bytes) {
  let best = null;
  for (let i = 0; i < bytes.length - 4; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const parsed = inspectJpegStreamAt(bytes, i);
      if (parsed) {
        if (!best || parsed.width * parsed.height > best.width * best.height) {
          best = parsed;
        }
        i = parsed.end - 1;
      }
    }
  }
  if (!best) return null;
  return {
    width: best.width,
    height: best.height,
    bytes: Buffer.from(bytes.subarray(best.start, best.end)),
  };
}

let librawPromise = null;

function resolveLibRawDistDir() {
  const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
  const candidates = [
    path.join(unpackedDir, '..', 'node_modules', 'libraw-wasm-nothread', 'dist'),
    path.join(__dirname, '..', 'node_modules', 'libraw-wasm-nothread', 'dist'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'libraw-wasm-nothread', 'dist'),
    path.join(process.cwd(), 'node_modules', 'libraw-wasm-nothread', 'dist'),
  ];
  for (const dir of candidates) {
    if (dir && fsSync.existsSync(path.join(dir, 'libraw.js')) && fsSync.existsSync(path.join(dir, 'libraw.wasm'))) {
      return dir;
    }
  }
  throw new Error('未找到 libraw-wasm-nothread 运行时资源');
}

async function getLibRawModule() {
  if (!librawPromise) {
    librawPromise = (async () => {
      const distDir = resolveLibRawDistDir();
      const wasmBytes = await fs.readFile(path.join(distDir, 'libraw.wasm'));
      const mod = await import(pathToFileURL(path.join(distDir, 'libraw.js')).href);
      const initLibRaw = mod.default || mod;
      return initLibRaw({
        instantiateWasm(imports, receiveInstance) {
          WebAssembly.instantiate(wasmBytes, imports).then((res) => receiveInstance(res.instance));
          return {};
        },
      });
    })().catch((err) => {
      librawPromise = null;
      throw err;
    });
  }
  return librawPromise;
}

function mapLibRawMetaToExif(meta) {
  if (!meta) return {};
  let shutterSpeed;
  if (typeof meta.shutter === 'number' && meta.shutter > 0 && Number.isFinite(meta.shutter)) {
    shutterSpeed =
      meta.shutter >= 1
        ? `${Number.isInteger(meta.shutter) ? meta.shutter.toFixed(0) : meta.shutter.toFixed(1)}s`
        : `1/${Math.max(1, Math.round(1 / meta.shutter))}s`;
  }
  const aperture =
    typeof meta.aperture === 'number' && meta.aperture > 0 && Number.isFinite(meta.aperture)
      ? `f/${meta.aperture.toFixed(1)}`
      : undefined;
  const focalLength =
    typeof meta.focal_len === 'number' && meta.focal_len > 0 && Number.isFinite(meta.focal_len)
      ? `${Number.isInteger(meta.focal_len) ? meta.focal_len : meta.focal_len.toFixed(1)} mm`
      : undefined;
  const focal35 = meta.lens?.FocalLengthIn35mmFormat || meta.lens?.makernotes?.FocalLengthIn35mmFormat;
  const focalLengthIn35mm =
    typeof focal35 === 'number' && focal35 > 0 && Number.isFinite(focal35)
      ? `${Math.round(focal35)} mm`
      : undefined;
  const rawLens = (meta.lens?.Lens || meta.lens?.makernotes?.Lens || '').trim();
  const lensMake = (meta.lens?.LensMake || '').trim();
  const lensModel =
    rawLens && lensMake && !rawLens.toLowerCase().includes(lensMake.toLowerCase())
      ? `${lensMake} ${rawLens}`
      : rawLens || undefined;

  let gps;
  const g = meta.gps_data;
  if (g?.gpsparsed && Array.isArray(g.latitude) && g.latitude.length >= 3 && Array.isArray(g.longitude) && g.longitude.length >= 3) {
    const latSign = g.latref === 'S' ? -1 : 1;
    const lngSign = g.longref === 'W' ? -1 : 1;
    const latitude = latSign * (g.latitude[0] + g.latitude[1] / 60 + g.latitude[2] / 3600);
    const longitude = lngSign * (g.longitude[0] + g.longitude[1] / 60 + g.longitude[2] / 3600);
    if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      const latDir = latitude >= 0 ? 'N' : 'S';
      const lngDir = longitude >= 0 ? 'E' : 'W';
      gps = {
        latitude: Number(latitude.toFixed(6)),
        longitude: Number(longitude.toFixed(6)),
        ...(typeof g.altitude === 'number' && g.altitude !== 0
          ? { altitudeMeters: Number((g.altitude * (g.altref === 1 ? -1 : 1)).toFixed(1)) }
          : {}),
        formatted: `${Math.abs(latitude).toFixed(4)}° ${latDir}, ${Math.abs(longitude).toFixed(4)}° ${lngDir}`,
      };
    }
  }

  let dateTimeOriginal;
  if (typeof meta.timestamp === 'number' && meta.timestamp > 0) {
    const d = new Date(meta.timestamp * 1000);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1980) {
      const p = (n) => String(n).padStart(2, '0');
      dateTimeOriginal = `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
  }

  const rawParams = {};
  if (meta.raw_width && meta.raw_height) {
    rawParams.sensorWidth = meta.raw_width;
    rawParams.sensorHeight = meta.raw_height;
  }
  if (meta.width && meta.height) {
    rawParams.effectiveWidth = meta.width;
    rawParams.effectiveHeight = meta.height;
  }
  if (meta.cdesc && meta.cdesc.trim()) rawParams.cfaPattern = meta.cdesc.trim().slice(0, 4);
  const bps = meta.color_data?.raw_bps;
  if (typeof bps === 'number' && bps >= 8 && bps <= 32) rawParams.bitsPerSample = bps;
  if (meta.dng_version > 0) {
    const v = meta.dng_version >>> 0;
    rawParams.dngVersion = `${(v >>> 24) & 0xff}.${(v >>> 16) & 0xff}.${(v >>> 8) & 0xff}.${v & 0xff}`;
  }
  if (Array.isArray(meta.color_data?.cam_mul) && meta.color_data.cam_mul.some((n) => n > 0)) {
    rawParams.cameraMultipliers = meta.color_data.cam_mul.slice(0, 4).map((v) => Number(v || 0).toFixed(3)).join(' ');
  }
  if (Array.isArray(meta.color_data?.pre_mul) && meta.color_data.pre_mul.some((n) => n > 0)) {
    rawParams.daylightMultipliers = meta.color_data.pre_mul.slice(0, 4).map((v) => Number(v || 0).toFixed(3)).join(' ');
  }
  if (meta.color_data?.black > 0) rawParams.blackLevel = String(Math.round(meta.color_data.black));
  if (meta.color_data?.maximum > 0) rawParams.whiteLevel = String(Math.round(meta.color_data.maximum));

  return {
    ...(meta.camera_make?.trim() ? { cameraMake: meta.camera_make.trim() } : {}),
    ...(meta.camera_model?.trim() ? { cameraModel: meta.camera_model.trim() } : {}),
    ...(lensModel ? { lensModel } : {}),
    ...(dateTimeOriginal ? { dateTimeOriginal } : {}),
    ...(meta.iso_speed > 0 ? { iso: Math.round(meta.iso_speed) } : {}),
    ...(aperture ? { aperture } : {}),
    ...(shutterSpeed ? { shutterSpeed } : {}),
    ...(focalLength ? { focalLength } : {}),
    ...(focalLengthIn35mm ? { focalLengthIn35mm } : {}),
    ...(gps ? { gps } : {}),
    ...(Object.keys(rawParams).length > 0 ? { rawParams } : {}),
  };
}

async function decodeWithLibRaw(filePath) {
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`RAW 文件超过 512 MB 安全限制 (${Math.round(stat.size / 1024 / 1024)} MB)`);
  }
  const fileBuffer = await fs.readFile(filePath);
  const inputBytes = new Uint8Array(fileBuffer);
  const mod = await getLibRawModule();
  let inst = new mod.LibRaw();
  let warning;

  try {
    const baseSettings = {
      useCameraWb: true,
      useAutoWb: false,
      outputColor: 1,
      outputBps: 8,
      userQual: 3,
      halfSize: false,
      noAutoBright: false,
    };

    inst.open(inputBytes, baseSettings);
    let meta = inst.metadata(true);
    if (meta?.width && meta?.height && meta.width * meta.height > MAX_RAW_PIXELS) {
      const origW = meta.width;
      const origH = meta.height;
      inst.delete();
      inst = new mod.LibRaw();
      inst.open(inputBytes, { ...baseSettings, halfSize: true });
      meta = inst.metadata(true);
      warning = `像素规模 (${origW}×${origH}) 超过 100MP 安全限制，已自动切换至 1/2 分辨率显影`;
    }

    const exif = mapLibRawMetaToExif(meta);
    const processed = inst.imageData();
    if (!processed || !processed.data || !processed.width || !processed.height) {
      throw new Error('LibRaw 返回了空像素缓冲区');
    }
    if (processed.width * processed.height > MAX_RAW_PIXELS) {
      throw new Error(`显影尺寸超出限制 (${processed.width}×${processed.height})`);
    }

    const pngBuf = await encodeLibRawPixelsToPng(
      processed.data,
      processed.width,
      processed.height,
      processed.colors || 3,
      processed.bits || 8
    );

    return {
      ok: true,
      bytes: new Uint8Array(pngBuf),
      mime: 'image/png',
      width: processed.width,
      height: processed.height,
      decodeEngine: 'libraw',
      warning,
      exif,
      fileSizeBytes: stat.size,
    };
  } finally {
    try {
      inst.delete();
    } catch {
      // ignore
    }
  }
}

parentPort.on('message', async (msg) => {
  const { id, task } = msg;
  try {
    if (task === 'decode-libraw') {
      const result = await decodeWithLibRaw(msg.filePath);
      parentPort.postMessage(
        { id, ...result },
        [result.bytes.buffer]
      );
      return;
    }

    if (task === 'encode-ppm') {
      const parsed = await parsePpmAndEncodeToPng(Buffer.from(msg.ppmBuffer));
      const out = new Uint8Array(parsed.png);
      parentPort.postMessage(
        { id, ok: true, bytes: out, width: parsed.width, height: parsed.height },
        [out.buffer]
      );
      return;
    }

    if (task === 'scan-embedded-jpeg') {
      const fileBuf = await fs.readFile(msg.filePath);
      const largest = findLargestEmbeddedJpegBytes(new Uint8Array(fileBuf));
      if (!largest) {
        parentPort.postMessage({ id, ok: false, error: '未包含内嵌全分辨率 JPEG 预览' });
        return;
      }
      const out = new Uint8Array(largest.bytes);
      parentPort.postMessage(
        { id, ok: true, bytes: out, mime: 'image/jpeg', width: largest.width, height: largest.height },
        [out.buffer]
      );
      return;
    }

    parentPort.postMessage({ id, ok: false, error: `未知 Worker 任务: ${task}` });
  } catch (err) {
    parentPort.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
