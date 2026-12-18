import { memoryBudgetCoordinator } from '../engine/memoryBudget';

export const RAW_BITMAP_URI_PREFIX = 'litecanvas-bitmap://';

interface RegisteredRawBitmapEntry {
  bitmap: ImageBitmap;
  rgba16?: Uint16Array;
  thumbnailDataUrl: string;
  width: number;
  height: number;
}

const rawBitmapRegistry = new Map<string, RegisteredRawBitmapEntry>();
let nextRawBitmapSeq = 1;

export function isRawBitmapUri(src: unknown): boolean {
  return typeof src === 'string' && src.startsWith(RAW_BITMAP_URI_PREFIX);
}

/**
 * Generates a compact JPEG thumbnail data URL from an already-decoded ImageBitmap
 * or Canvas, avoiding full-resolution PNG encoding on 60MP+ RAW frames.
 */
export function bitmapToSmallDataUrl(
  source: ImageBitmap | HTMLCanvasElement,
  maxDim = 160,
  quality = 0.78
): string {
  if (typeof document === 'undefined' || !source.width || !source.height) {
    return '';
  }
  const scale = Math.min(1, maxDim / Math.max(source.width, source.height, 1));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export function registerRawImageBitmap(
  bitmap: ImageBitmap,
  rgba16?: Uint16Array
): {
  uri: string;
  thumbnailDataUrl: string;
  width: number;
  height: number;
} {
  const uid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${nextRawBitmapSeq++}`;
  const uri = `${RAW_BITMAP_URI_PREFIX}${uid}`;
  const thumbnailDataUrl = bitmapToSmallDataUrl(bitmap, 160, 0.78);
  rawBitmapRegistry.set(uri, {
    bitmap,
    ...(rgba16 ? { rgba16 } : {}),
    thumbnailDataUrl,
    width: bitmap.width,
    height: bitmap.height,
  });
  memoryBudgetCoordinator.enforce();
  return {
    uri,
    thumbnailDataUrl,
    width: bitmap.width,
    height: bitmap.height,
  };
}

export function getRegisteredRawBitmap(uri: string | null | undefined): ImageBitmap | null {
  if (!uri || !isRawBitmapUri(uri)) return null;
  return rawBitmapRegistry.get(uri)?.bitmap ?? null;
}

export function getRegisteredRaw16Buffer(
  uri: string | null | undefined
): { rgba16: Uint16Array; width: number; height: number } | null {
  if (!uri || !isRawBitmapUri(uri)) return null;
  const entry = rawBitmapRegistry.get(uri);
  if (!entry?.rgba16) return null;
  return { rgba16: entry.rgba16, width: entry.width, height: entry.height };
}

export function hasRegisteredRaw16Buffer(uri: string | null | undefined): boolean {
  if (!uri || !isRawBitmapUri(uri)) return false;
  return Boolean(rawBitmapRegistry.get(uri)?.rgba16);
}

export function getRegisteredRawThumbnail(uri: string | null | undefined): string {
  if (!uri || !isRawBitmapUri(uri)) return '';
  return rawBitmapRegistry.get(uri)?.thumbnailDataUrl ?? '';
}

export function releaseRawBitmapUri(uri: string | null | undefined): boolean {
  if (!uri || !isRawBitmapUri(uri)) return false;
  const entry = rawBitmapRegistry.get(uri);
  if (!entry) return false;
  rawBitmapRegistry.delete(uri);
  try {
    entry.bitmap.close?.();
  } catch {
    // ignore already-closed bitmap
  }
  return true;
}

export function releaseOrphanRawBitmaps(liveUris: Iterable<string>): number {
  const keep = new Set<string>();
  for (const u of liveUris) {
    if (isRawBitmapUri(u)) keep.add(u);
  }
  let released = 0;
  for (const [uri, entry] of rawBitmapRegistry.entries()) {
    if (!keep.has(uri)) {
      rawBitmapRegistry.delete(uri);
      try {
        entry.bitmap.close?.();
      } catch {
        // ignore
      }
      released += 1;
    }
  }
  return released;
}

async function fallbackRgbaToPngBlobUrl(
  rgba: Uint8Array,
  width: number,
  height: number
): Promise<string> {
  const clamped = new Uint8ClampedArray(
    rgba.buffer as ArrayBuffer,
    rgba.byteOffset,
    rgba.byteLength
  );
  const imgData = new ImageData(clamped, width, height);
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(imgData, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return URL.createObjectURL(blob);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化 RAW 显影输出画布');
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((out) => {
      if (out) resolve(out);
      else reject(new Error('无法生成 RAW PNG 图像'));
    }, 'image/png');
  });
  return URL.createObjectURL(blob);
}

export function estimateRawBitmapRegistryBytes(): number {
  let total = 0;
  for (const entry of rawBitmapRegistry.values()) {
    total += entry.width * entry.height * 4;
    if (entry.rgba16) {
      total += entry.rgba16.byteLength;
    }
  }
  return total;
}

memoryBudgetCoordinator.register({
  id: 'raw-bitmaps',
  priority: 100, // Keep live asset bitmaps until explicit close/orphan GC
  getBytes: estimateRawBitmapRegistryBytes,
  reclaimToBytes: (targetBytes) => {
    let cur = estimateRawBitmapRegistryBytes();
    if (cur <= targetBytes) return cur;
    for (const entry of rawBitmapRegistry.values()) {
      if (cur <= targetBytes) break;
      if (entry.rgba16) {
        cur -= entry.rgba16.byteLength;
        entry.rgba16 = undefined;
      }
    }
    return cur;
  },
});

export async function bitmapToLosslessPngBytes(
  source: ImageBitmap
): Promise<Uint8Array | null> {
  if (!source || !source.width || !source.height) return null;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(source.width, source.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(source, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return new Uint8Array(await blob.arrayBuffer());
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((out) => resolve(out), 'image/png')
    );
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  }
  return null;
}

/**
 * Converts raw decoded RGBA pixels directly into a GPU-upload-ready ImageBitmap
 * registered under a `litecanvas-bitmap://` URI, completely bypassing intermediate
 * PNG zlib encoding and PNG decoding. Falls back to PNG blob URL only when
 * `createImageBitmap` is unavailable.
 */
export async function registerRawRgbaAsBitmap(
  rgba: Uint8Array,
  width: number,
  height: number,
  rgba16?: Uint16Array
): Promise<{
  uri: string;
  imageBitmap?: ImageBitmap;
  thumbnailDataUrl: string;
}> {
  const clamped = new Uint8ClampedArray(
    rgba.buffer as ArrayBuffer,
    rgba.byteOffset,
    rgba.byteLength
  );
  if (typeof createImageBitmap === 'function' && typeof ImageData === 'function') {
    const imgData = new ImageData(clamped, width, height);
    const bitmap = await createImageBitmap(imgData);
    const reg = registerRawImageBitmap(bitmap, rgba16);
    return {
      uri: reg.uri,
      imageBitmap: bitmap,
      thumbnailDataUrl: reg.thumbnailDataUrl,
    };
  }

  const blobUrl = await fallbackRgbaToPngBlobUrl(rgba, width, height);
  return {
    uri: blobUrl,
    thumbnailDataUrl: '',
  };
}
