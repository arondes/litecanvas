const { parentPort } = require('worker_threads');
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MAX_RAW_FILE_BYTES = 512 * 1024 * 1024;
const MAX_RAW_PIXELS = 100_000_000;

function resolveWorkerEnvThreads() {
  const cpus = Array.isArray(os.cpus()) ? os.cpus().length : 4;
  return Math.max(1, Math.min(16, cpus));
}

/**
 * Parses a binary PPM (P6) stream directly into packed 8-bit RGBA pixels
 * without any intermediate PNG zlib compression.
 */
function parsePpmToRgba(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 10 || buf[0] !== 0x50 || buf[1] !== 0x36) {
    throw new Error('未识别到有效的 PPM P6 图像流');
  }
  let offset = 2;

  function nextToken() {
    while (offset < buf.length) {
      const b = buf[offset];
      if (b === 0x23) {
        while (offset < buf.length && buf[offset] !== 0x0a) offset++;
      } else if (b <= 32) {
        offset++;
      } else {
        break;
      }
    }
    const start = offset;
    while (offset < buf.length && buf[offset] > 32 && buf[offset] !== 0x23) {
      offset++;
    }
    return buf.toString('ascii', start, offset);
  }

  const width = parseInt(nextToken(), 10);
  const height = parseInt(nextToken(), 10);
  const maxval = parseInt(nextToken(), 10);

  if (buf[offset] === 0x0d && buf[offset + 1] === 0x0a) offset += 2;
  else if (buf[offset] <= 32) offset += 1;

  if (!width || !height || width <= 0 || height <= 0 || width * height > MAX_RAW_PIXELS) {
    throw new Error(`PPM 图像尺寸超出范围 (${width}x${height})`);
  }
  if (!Number.isFinite(maxval) || maxval <= 0 || maxval > 65535) {
    throw new Error(`PPM 位深参数无效 (${maxval})`);
  }

  const pixelCount = width * height;
  const is16Bit = maxval > 255;
  const requiredBytes = pixelCount * (is16Bit ? 6 : 3);
  if (offset + requiredBytes > buf.length) {
    throw new Error('PPM P6 像素流不完整');
  }

  const rgba = new Uint8Array(pixelCount * 4);
  if (is16Bit) {
    let s = offset;
    let d = 0;
    for (let i = 0; i < pixelCount; i++) {
      rgba[d] = buf[s];
      rgba[d + 1] = buf[s + 2];
      rgba[d + 2] = buf[s + 4];
      rgba[d + 3] = 255;
      s += 6;
      d += 4;
    }
  } else {
    let s = offset;
    let d = 0;
    for (let i = 0; i < pixelCount; i++) {
      rgba[d] = buf[s];
      rgba[d + 1] = buf[s + 1];
      rgba[d + 2] = buf[s + 2];
      rgba[d + 3] = 255;
      s += 3;
      d += 4;
    }
  }

  return { width, height, rgba };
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
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0xd8
    ) {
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
    bytes: new Uint8Array(bytes.subarray(best.start, best.end)),
  };
}

let cachedNativeAddon = undefined;

function loadNativeLibRawAddon() {
  if (cachedNativeAddon !== undefined) return cachedNativeAddon;
  const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
  const fileNames = [
    `litecanvas_libraw.${process.platform}-${process.arch}.node`,
    'litecanvas_libraw.node',
  ];
  const resourcesPath = /** @type {{ resourcesPath?: string }} */ (process).resourcesPath || '';
  const baseDirs = [
    path.join(unpackedDir, 'native'),
    path.join(__dirname, 'native'),
    path.join(unpackedDir, 'native', 'build', 'Release'),
    path.join(__dirname, 'native', 'build', 'Release'),
    path.join(resourcesPath, 'app.asar.unpacked', 'electron', 'native'),
    path.join(resourcesPath, 'native'),
    path.join(process.cwd(), 'electron', 'native'),
    path.join(process.cwd(), 'electron', 'native', 'build', 'Release'),
  ];

  for (const dir of baseDirs) {
    if (!dir) continue;
    for (const name of fileNames) {
      const candidate = path.join(dir, name);
      if (fsSync.existsSync(candidate)) {
        try {
          const mod = require(candidate);
          if (mod && typeof mod.decodeRawFileSync === 'function') {
            cachedNativeAddon = mod;
            return mod;
          }
        } catch {
          // Incompatible ABI or missing shared libraw runtime: fall through to dcraw_emu / dcraw
        }
      }
    }
  }
  cachedNativeAddon = null;
  return null;
}

function findExecutableOnDisk(baseName) {
  const isWin = process.platform === 'win32';
  const binName = isWin ? `${baseName}.exe` : baseName;
  const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
  const resourcesPath = /** @type {{ resourcesPath?: string }} */ (process).resourcesPath || '';
  const candidates = [
    path.join(unpackedDir, 'bin', binName),
    path.join(__dirname, 'bin', binName),
    path.join(resourcesPath, 'app.asar.unpacked', 'electron', 'bin', binName),
    path.join(resourcesPath, 'bin', binName),
    path.join(resourcesPath, 'electron', 'bin', binName),
    path.join(__dirname, binName),
    path.join(process.cwd(), 'electron', 'bin', binName),
  ];
  for (const p of candidates) {
    if (p && fsSync.existsSync(p)) {
      return p;
    }
  }

  // Also check system PATH entries (allows user-installed LibRaw dcraw_emu with OpenMP)
  const pathEnv = process.env.PATH || '';
  for (const seg of pathEnv.split(path.delimiter)) {
    if (!seg) continue;
    const candidate = path.join(seg, binName);
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getRawMetadataViaCli(binPath, filePath, timeoutMs = 15_000) {
  if (!binPath) return Promise.resolve({});
  return new Promise((resolve) => {
    const proc = spawn(binPath, ['-i', '-v', filePath], { windowsHide: true });
    let out = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      finish({});
    }, timeoutMs);
    const appendChunk = (d) => {
      if (out.length < 262_144) {
        out += d.toString().slice(0, 262_144 - out.length);
      }
    };
    proc.stdout.on('data', appendChunk);
    proc.stderr.on('data', appendChunk);
    proc.on('close', () => {
      const exif = {};
      const rawParams = {};
      const lines = out.split(/\r?\n/);
      for (const line of lines) {
        const parts = line.split(':');
        if (parts.length >= 2) {
          const key = parts[0].trim().toLowerCase();
          const val = parts.slice(1).join(':').trim();
          if (key === 'camera') exif.cameraModel = val;
          if (key === 'iso speed') exif.iso = parseInt(val, 10) || undefined;
          if (key === 'shutter') exif.shutterSpeed = val;
          if (key === 'aperture') exif.aperture = val;
          if (key === 'focal length') exif.focalLength = val;
          if (key === 'timestamp') exif.dateTimeOriginal = val;
          if (key === 'dng version') rawParams.dngVersion = val;
          if (key === 'embedded icc profile' && val.toLowerCase() === 'yes') {
            exif.colorProfile = 'Embedded ICC Profile';
          }
          if (key === 'filter pattern') {
            rawParams.cfaPattern = val.replace(/[^a-zA-Z]/g, '').toUpperCase() || val;
          }
          if (key === 'full size') {
            const m = val.match(/(\d+)\s*x\s*(\d+)/i);
            if (m) {
              rawParams.sensorWidth = parseInt(m[1], 10);
              rawParams.sensorHeight = parseInt(m[2], 10);
            }
          }
          if (key === 'image size' || key === 'output size') {
            const m = val.match(/(\d+)\s*x\s*(\d+)/i);
            if (m) {
              rawParams.effectiveWidth = parseInt(m[1], 10);
              rawParams.effectiveHeight = parseInt(m[2], 10);
            }
          }
          if (key === 'daylight multipliers') rawParams.daylightMultipliers = val;
          if (key === 'camera multipliers') rawParams.cameraMultipliers = val;
        }
      }
      if (Object.keys(rawParams).length > 0) {
        exif.rawParams = rawParams;
      }
      finish(exif);
    });
    proc.on('error', () => finish({}));
  });
}

const MAX_SUBPROCESS_STDOUT_BYTES = 480 * 1024 * 1024;
const MAX_SUBPROCESS_STDERR_CHARS = 16_384;
const SUBPROCESS_DECODE_TIMEOUT_MS = 90_000;

function runSubprocessPpmDecode(
  binPath,
  args,
  envExtra = {},
  timeoutMs = SUBPROCESS_DECODE_TIMEOUT_MS
) {
  return new Promise((resolve, reject) => {
    const proc = spawn(binPath, args, {
      windowsHide: true,
      env: { ...process.env, ...envExtra },
    });
    const chunks = [];
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      fail(new Error(`原生 RAW 解码子进程超时 (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      if (settled) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_SUBPROCESS_STDOUT_BYTES) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore kill error
        }
        chunks.length = 0;
        fail(
          new Error(
            `原生 RAW 解码输出流超出安全上限 (${Math.round(MAX_SUBPROCESS_STDOUT_BYTES / 1024 / 1024)} MB)`
          )
        );
        return;
      }
      chunks.push(chunk);
    });

    proc.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_SUBPROCESS_STDERR_CHARS) {
        stderr += chunk.toString().slice(0, MAX_SUBPROCESS_STDERR_CHARS - stderr.length);
      }
    });

    proc.on('close', (code) => {
      if (settled) return;
      clearTimeout(timer);
      if (code !== 0 || chunks.length === 0) {
        fail(new Error(stderr.trim() || `原生 RAW 子进程退出码 ${code}`));
        return;
      }
      try {
        const ppmBuf = Buffer.concat(chunks, stdoutBytes);
        chunks.length = 0;
        const parsed = parsePpmToRgba(ppmBuf);
        settled = true;
        resolve(parsed);
      } catch (err) {
        fail(err);
      }
    });

    proc.on('error', (err) => fail(err));
  });
}

function normalizeNativeExif(exif) {
  if (!exif || typeof exif !== 'object') return {};
  const next = { ...exif };
  if (typeof next.timestamp === 'number' && next.timestamp > 0 && !next.dateTimeOriginal) {
    const d = new Date(next.timestamp * 1000);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1980) {
      const p = (n) => String(n).padStart(2, '0');
      next.dateTimeOriginal = `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    delete next.timestamp;
  }
  return next;
}

async function decodeRawMultiEngine(filePath, options = {}) {
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`RAW 文件超过 512 MB 安全限制 (${Math.round(stat.size / 1024 / 1024)} MB)`);
  }

  const wantHalfSize = Boolean(options && options.halfSize);
  const wantAutoBright =
    options && options.autoBright !== undefined ? Boolean(options.autoBright) : true;
  const threads = resolveWorkerEnvThreads();
  if (!process.env.OMP_NUM_THREADS) {
    process.env.OMP_NUM_THREADS = String(threads);
  }

  // Tier 1: Native C++ Node-API (.node) backed by multi-threaded LibRaw + OpenMP
  let nativeErr = '';
  const nativeAddon = loadNativeLibRawAddon();
  if (nativeAddon) {
    try {
      const decoded = nativeAddon.decodeRawFileSync(filePath, {
        halfSize: wantHalfSize,
        autoBright: wantAutoBright,
      });
      if (decoded && decoded.rgba && decoded.width > 0 && decoded.height > 0) {
        const transferableRgba = new Uint8Array(decoded.rgba.length);
        transferableRgba.set(decoded.rgba);
        return {
          ok: true,
          kind: 'rgba',
          rgba: transferableRgba,
          width: decoded.width,
          height: decoded.height,
          decodeEngine: 'libraw-native',
          rawStage: decoded.rawStage || (wantHalfSize ? 'working-proxy' : 'full'),
          warning: decoded.warning,
          exif: normalizeNativeExif(decoded.exif),
          fileSizeBytes: stat.size,
        };
      }
    } catch (err) {
      nativeErr = err instanceof Error ? err.message : String(err);
    }
  }

  // Tier 2: Multi-threaded OpenMP + SIMD native dcraw_emu CLI writing raw P6 PPM to stdout
  let emuErr = '';
  const dcrawEmuBin = findExecutableOnDisk('dcraw_emu');
  if (dcrawEmuBin) {
    try {
      const emuArgs = [
        ...(wantHalfSize ? ['-h'] : []),
        '-w',
        ...(wantAutoBright ? [] : ['-W']),
        '-q',
        '3',
        '-o',
        '1',
        '-Z',
        '-',
        filePath,
      ];
      const [exif, decoded] = await Promise.all([
        getRawMetadataViaCli(dcrawEmuBin, filePath),
        runSubprocessPpmDecode(
          dcrawEmuBin,
          emuArgs,
          { OMP_NUM_THREADS: String(threads) }
        ),
      ]);
      return {
        ok: true,
        kind: 'rgba',
        rgba: decoded.rgba,
        width: decoded.width,
        height: decoded.height,
        decodeEngine: 'dcraw-emu',
        rawStage: wantHalfSize ? 'working-proxy' : 'full',
        exif,
        fileSizeBytes: stat.size,
      };
    } catch (err) {
      emuErr = err instanceof Error ? err.message : String(err);
    }
  }

  // Tier 3: Bundled native dcraw executable writing raw P6 PPM directly to RGBA
  let dcrawErr = '';
  const dcrawBin = findExecutableOnDisk('dcraw');
  if (dcrawBin) {
    try {
      const dcrawArgs = [
        '-c',
        ...(wantHalfSize ? ['-h'] : []),
        '-w',
        ...(wantAutoBright ? [] : ['-W']),
        '-q',
        '3',
        filePath,
      ];
      const [exif, decoded] = await Promise.all([
        getRawMetadataViaCli(dcrawBin, filePath),
        runSubprocessPpmDecode(dcrawBin, dcrawArgs),
      ]);
      return {
        ok: true,
        kind: 'rgba',
        rgba: decoded.rgba,
        width: decoded.width,
        height: decoded.height,
        decodeEngine: 'dcraw',
        rawStage: wantHalfSize ? 'working-proxy' : 'full',
        ...(nativeErr || emuErr
          ? {
              warning: `原生多核插件未激活 (${nativeErr || emuErr})，已通过内置 dcraw 原生加速完成显影`,
            }
          : {}),
        exif,
        fileSizeBytes: stat.size,
      };
    } catch (err) {
      dcrawErr = err instanceof Error ? err.message : String(err);
    }
  }

  // Tier 4: Full-resolution embedded JPEG preview fallback
  const fileBuf = await fs.readFile(filePath);
  const largest = findLargestEmbeddedJpegBytes(new Uint8Array(fileBuf));
  if (!largest) {
    throw new Error(
      `原生 RAW 显影均未成功 (${nativeErr || emuErr || dcrawErr || '无可用原生解码器'})，且文件不包含全分辨率内嵌 JPEG 预览`
    );
  }
  const metaBin = dcrawEmuBin || dcrawBin;
  const meta = await getRawMetadataViaCli(metaBin, filePath);
  return {
    ok: true,
    kind: 'jpeg',
    jpegBytes: largest.bytes,
    mime: 'image/jpeg',
    width: largest.width,
    height: largest.height,
    decodeEngine: 'embedded-preview',
    rawStage: 'embedded-preview',
    warning: `RAW 传感器原片显影受限 (${nativeErr || emuErr || dcrawErr || 'unavailable'})，已回退至内嵌 JPEG 预览`,
    exif: meta,
    fileSizeBytes: stat.size,
  };
}

if (parentPort) {
  parentPort.on('message', async (msg) => {
    const { id, task } = msg;
    try {
      if (task === 'decode-raw' || task === 'decode-libraw') {
        const result = await decodeRawMultiEngine(msg.filePath, {
          halfSize: Boolean(msg.halfSize),
          autoBright: Boolean(msg.autoBright),
        });
        const transfer =
          result.kind === 'rgba' && result.rgba
            ? [result.rgba.buffer]
            : result.jpegBytes
              ? [result.jpegBytes.buffer]
              : [];
        parentPort.postMessage({ id, ...result }, transfer);
        return;
      }

      if (task === 'scan-embedded-jpeg') {
        const stat = await fs.stat(msg.filePath);
        if (stat.size > MAX_RAW_FILE_BYTES) {
          parentPort.postMessage({
            id,
            ok: false,
            error: `RAW 文件超过 512 MB 安全限制 (${Math.round(stat.size / 1024 / 1024)} MB)`,
          });
          return;
        }
        const fileBuf = await fs.readFile(msg.filePath);
        const largest = findLargestEmbeddedJpegBytes(new Uint8Array(fileBuf));
        if (!largest) {
          parentPort.postMessage({ id, ok: false, error: '未包含内嵌全分辨率 JPEG 预览' });
          return;
        }
        parentPort.postMessage(
          {
            id,
            ok: true,
            kind: 'jpeg',
            jpegBytes: largest.bytes,
            mime: 'image/jpeg',
            width: largest.width,
            height: largest.height,
            rawStage: 'embedded-preview',
          },
          [largest.bytes.buffer]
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
}

module.exports = {
  parsePpmToRgba,
  findLargestEmbeddedJpegBytes,
  resolveWorkerEnvThreads,
};
