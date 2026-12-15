import initLibRaw, { type LibRawWasmModule } from 'libraw-wasm-nothread/dist/libraw.js';
import wasmUrl from 'libraw-wasm-nothread/dist/libraw.wasm?url';

const MAX_RAW_FILE_BYTES = 512 * 1024 * 1024;
const MAX_WORKING_RAW_PIXELS = 24_000_000;
const MAX_FULL_RAW_PIXELS = 100_000_000;

let librawModulePromise: Promise<LibRawWasmModule> | null = null;

async function getLibRawModule(): Promise<LibRawWasmModule> {
  if (!librawModulePromise) {
    librawModulePromise = initLibRaw({
      locateFile: (fileName: string) => {
        if (fileName.endsWith('.wasm')) return wasmUrl;
        return fileName;
      },
    }).catch((err) => {
      librawModulePromise = null;
      throw err;
    });
  }
  return librawModulePromise;
}

function toSafeCloneableMeta(raw: Record<string, unknown> | undefined) {
  if (!raw) return undefined;
  return {
    width: typeof raw.width === 'number' ? raw.width : undefined,
    height: typeof raw.height === 'number' ? raw.height : undefined,
    raw_width: typeof raw.raw_width === 'number' ? raw.raw_width : undefined,
    raw_height: typeof raw.raw_height === 'number' ? raw.raw_height : undefined,
    camera_make: typeof raw.camera_make === 'string' ? raw.camera_make : undefined,
    camera_model: typeof raw.camera_model === 'string' ? raw.camera_model : undefined,
    iso_speed: typeof raw.iso_speed === 'number' ? raw.iso_speed : undefined,
    shutter: typeof raw.shutter === 'number' ? raw.shutter : undefined,
    aperture: typeof raw.aperture === 'number' ? raw.aperture : undefined,
    focal_len: typeof raw.focal_len === 'number' ? raw.focal_len : undefined,
    timestamp:
      raw.timestamp instanceof Date
        ? Math.floor(raw.timestamp.getTime() / 1000)
        : typeof raw.timestamp === 'number'
          ? raw.timestamp
          : undefined,
    dng_version: typeof raw.dng_version === 'number' ? raw.dng_version : undefined,
    cdesc: typeof raw.cdesc === 'string' ? raw.cdesc : undefined,
    filters: typeof raw.filters === 'number' ? raw.filters : undefined,
    gps_data: raw.gps_data ?? undefined,
    color_data: raw.color_data
      ? {
          black: (raw.color_data as Record<string, unknown>).black,
          maximum: (raw.color_data as Record<string, unknown>).maximum,
          raw_bps: (raw.color_data as Record<string, unknown>).raw_bps,
          cam_mul: (raw.color_data as Record<string, unknown>).cam_mul,
          pre_mul: (raw.color_data as Record<string, unknown>).pre_mul,
          ExifColorSpace: (raw.color_data as Record<string, unknown>).ExifColorSpace,
          profile_length: (raw.color_data as Record<string, unknown>).profile_length,
          dng_levels: (raw.color_data as Record<string, unknown>).dng_levels,
        }
      : undefined,
    lens: raw.lens ?? undefined,
    shootinginfo: raw.shootinginfo ?? undefined,
  };
}

function packToRgba(
  src: Uint8Array | Uint16Array,
  width: number,
  height: number,
  colors: number,
  bits: number
): Uint8Array {
  const pixelCount = width * height;
  const rgba = new Uint8Array(pixelCount * 4);
  const shift = bits > 8 ? Math.max(0, bits - 8) : 0;

  if (colors === 4) {
    for (let i = 0; i < pixelCount; i++) {
      const s = i * 4;
      const d = i * 4;
      rgba[d] = shift ? src[s] >> shift : src[s];
      rgba[d + 1] = shift ? src[s + 1] >> shift : src[s + 1];
      rgba[d + 2] = shift ? src[s + 2] >> shift : src[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (colors === 1) {
    for (let i = 0; i < pixelCount; i++) {
      const v = shift ? src[i] >> shift : src[i];
      const d = i * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      const s = i * 3;
      const d = i * 4;
      rgba[d] = shift ? src[s] >> shift : src[s];
      rgba[d + 1] = shift ? src[s + 1] >> shift : src[s + 1];
      rgba[d + 2] = shift ? src[s + 2] >> shift : src[s + 2];
      rgba[d + 3] = 255;
    }
  }

  return rgba;
}

export interface RawWorkerRequest {
  id: number;
  buffer: ArrayBuffer;
  fileName: string;
  halfSize?: boolean | 'auto';
  maxPixels?: number;
}

self.onmessage = async (event: MessageEvent<RawWorkerRequest>) => {
  const { id, buffer, halfSize = 'auto' } = event.data;
  const ctx = self as unknown as {
    postMessage: (msg: unknown, transfer?: Transferable[]) => void;
  };

  if (!buffer || buffer.byteLength === 0) {
    ctx.postMessage({ id, ok: false, error: 'RAW 文件内容为空' });
    return;
  }
  if (buffer.byteLength > MAX_RAW_FILE_BYTES) {
    ctx.postMessage({
      id,
      ok: false,
      error: `RAW 文件超过安全限制 (${Math.round(buffer.byteLength / 1024 / 1024)} MB > 512 MB)`,
    });
    return;
  }

  let mod: LibRawWasmModule;
  try {
    mod = await getLibRawModule();
  } catch (err) {
    ctx.postMessage({
      id,
      ok: false,
      error: `LibRaw WASM 模块初始化失败: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  const inputBytes = new Uint8Array(buffer);
  let inst = new mod.LibRaw();
  let warning: string | undefined;
  const requestedExplicitHalf = halfSize === true;
  const autoProxyMode = halfSize === 'auto';
  const pixelThreshold =
    event.data.maxPixels ??
    (autoProxyMode ? MAX_WORKING_RAW_PIXELS : MAX_FULL_RAW_PIXELS);
  let usedHalfSize = requestedExplicitHalf;

  try {
    const baseSettings = {
      useCameraWb: true,
      useAutoWb: false,
      outputColor: 1,
      outputBps: 8,
      userQual: 3,
      halfSize: requestedExplicitHalf,
      noAutoBright: false,
    };

    inst.open(inputBytes, baseSettings);
    let rawMeta = inst.metadata(true) as unknown as Record<string, unknown>;
    const estWidth = Number(rawMeta?.width || 0);
    const estHeight = Number(rawMeta?.height || 0);

    if (
      !requestedExplicitHalf &&
      estWidth > 0 &&
      estHeight > 0 &&
      estWidth * estHeight > pixelThreshold
    ) {
      inst.delete();
      inst = new mod.LibRaw();
      inst.open(inputBytes, { ...baseSettings, halfSize: true });
      rawMeta = inst.metadata(true) as unknown as Record<string, unknown>;
      usedHalfSize = true;
      warning = autoProxyMode
        ? `超高像素 RAW (${estWidth}×${estHeight}) 已采用 1/2 工作分辨率极速编辑，导出时将按需升级至全分辨率`
        : `传感器像素 (${estWidth}×${estHeight}) 超过浏览器安全上限，已自动使用 1/2 分辨率显影`;
    }

    const safeMeta = toSafeCloneableMeta(rawMeta);

    try {
      const processed = inst.imageData();
      if (!processed || !processed.data || !processed.width || !processed.height) {
        throw new Error('LibRaw 返回了空像素缓冲区');
      }
      if (processed.width * processed.height > MAX_FULL_RAW_PIXELS) {
        throw new Error(`输出分辨率过大 (${processed.width}×${processed.height})`);
      }

      const rgba = packToRgba(
        processed.data,
        processed.width,
        processed.height,
        processed.colors || 3,
        processed.bits || 8
      );
      ctx.postMessage(
        {
          id,
          ok: true,
          kind: 'rgba',
          rgba,
          width: processed.width,
          height: processed.height,
          decodeEngine: 'libraw-wasm',
          rawStage: usedHalfSize ? 'working-proxy' : 'full',
          warning,
          rawMeta: safeMeta,
        },
        [rgba.buffer]
      );
    } catch (sensorErr) {
      const sensorMsg = sensorErr instanceof Error ? sensorErr.message : String(sensorErr);
      try {
        const thumb = inst.thumbnailData();
        if (thumb && thumb.data && thumb.data.byteLength > 1024 && thumb.format === 'jpeg') {
          const jpegCopy = new Uint8Array(thumb.data);
          ctx.postMessage(
            {
              id,
              ok: true,
              kind: 'jpeg',
              jpegBytes: jpegCopy,
              width: thumb.width || 0,
              height: thumb.height || 0,
              decodeEngine: 'embedded-preview',
              rawStage: 'embedded-preview',
              warning: `LibRaw 传感器解拜耳受限 (${sensorMsg})，已自动提取全分辨率内嵌预览`,
              rawMeta: safeMeta,
            },
            [jpegCopy.buffer]
          );
          return;
        }
      } catch {
        // Fallback handled in main thread JPEG scanner
      }

      ctx.postMessage({
        id,
        ok: false,
        error: sensorMsg,
        rawMeta: safeMeta,
      });
    }
  } catch (err) {
    ctx.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    try {
      inst.delete();
    } catch {
      // ignore double delete
    }
  }
};
