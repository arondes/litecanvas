export const RAW_BITMAP_URI_PREFIX = 'litecanvas-bitmap://';

interface RegisteredRawBitmapEntry {
  bitmap: ImageBitmap;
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

export function registerRawImageBitmap(bitmap: ImageBitmap): {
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
    thumbnailDataUrl,
    width: bitmap.width,
    height: bitmap.height,
  });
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

/**
 * Converts raw decoded RGBA pixels directly into a GPU-upload-ready ImageBitmap
 * registered under a `litecanvas-bitmap://` URI, completely bypassing intermediate
 * PNG zlib encoding and PNG decoding. Falls back to PNG blob URL only when
 * `createImageBitmap` is unavailable.
 */
export async function registerRawRgbaAsBitmap(
  rgba: Uint8Array,
  width: number,
  height: number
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
    const reg = registerRawImageBitmap(bitmap);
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
