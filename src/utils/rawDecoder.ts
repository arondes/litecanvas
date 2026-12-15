import type { ExifMetadata, RawPipelineStage } from '../types/editor';
import { mapLibRawMetadataToExif, type LibRawLikeMetadata } from './rawMetadataMapper';
import { registerRawRgbaAsBitmap } from './rawBitmapCache';

export interface BrowserRawDecodeResult {
  blobUrl: string;
  imageBitmap?: ImageBitmap;
  thumbnailDataUrl?: string;
  width: number;
  height: number;
  decodeEngine: 'libraw-wasm' | 'embedded-preview';
  rawStage: RawPipelineStage;
  warning?: string;
  exif: Partial<ExifMetadata>;
}

interface PendingJob {
  resolve: (res: BrowserRawDecodeResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface RawWorkerReply {
  id: number;
  ok: boolean;
  kind?: 'rgba' | 'jpeg';
  rgba?: Uint8Array;
  jpegBytes?: Uint8Array;
  width?: number;
  height?: number;
  decodeEngine?: 'libraw-wasm' | 'embedded-preview';
  rawStage?: RawPipelineStage;
  warning?: string;
  rawMeta?: LibRawLikeMetadata;
  error?: string;
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pendingJobs = new Map<number, PendingJob>();

function getOrCreateWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/rawDecodeWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = async (event: MessageEvent<RawWorkerReply>) => {
      const msg = event.data;
      const pending = pendingJobs.get(msg.id);
      if (!pending) return;
      pendingJobs.delete(msg.id);
      clearTimeout(pending.timer);

      if (!msg.ok) {
        pending.reject(new Error(msg.error || 'LibRaw WASM 显影失败'));
        return;
      }

      try {
        const mappedExif = mapLibRawMetadataToExif(msg.rawMeta);
        if (msg.kind === 'jpeg' && msg.jpegBytes) {
          const view = new Uint8Array(
            msg.jpegBytes.buffer as ArrayBuffer,
            msg.jpegBytes.byteOffset,
            msg.jpegBytes.byteLength
          );
          const blob = new Blob([view], { type: 'image/jpeg' });
          const blobUrl = URL.createObjectURL(blob);
          pending.resolve({
            blobUrl,
            width: msg.width || mappedExif.rawParams?.effectiveWidth || 0,
            height: msg.height || mappedExif.rawParams?.effectiveHeight || 0,
            decodeEngine: 'embedded-preview',
            rawStage: msg.rawStage ?? 'embedded-preview',
            warning: msg.warning,
            exif: mappedExif,
          });
          return;
        }

        if (msg.kind === 'rgba' && msg.rgba && msg.width && msg.height) {
          const registered = await registerRawRgbaAsBitmap(msg.rgba, msg.width, msg.height);
          pending.resolve({
            blobUrl: registered.uri,
            ...(registered.imageBitmap ? { imageBitmap: registered.imageBitmap } : {}),
            ...(registered.thumbnailDataUrl
              ? { thumbnailDataUrl: registered.thumbnailDataUrl }
              : {}),
            width: msg.width,
            height: msg.height,
            decodeEngine: 'libraw-wasm',
            rawStage: msg.rawStage ?? 'full',
            warning: msg.warning,
            exif: mappedExif,
          });
          return;
        }

        pending.reject(new Error('LibRaw Worker 返回的数据格式无效'));
      } catch (err) {
        pending.reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    workerInstance.onerror = (event) => {
      const error = new Error(event.message || 'RAW 解码工作线程异常');
      for (const [id, job] of pendingJobs.entries()) {
        clearTimeout(job.timer);
        job.reject(error);
        pendingJobs.delete(id);
      }
      workerInstance?.terminate();
      workerInstance = null;
    };
  }
  return workerInstance;
}

export async function decodeRawInBrowserWorker(
  file: File,
  options?: { halfSize?: boolean | 'auto'; maxPixels?: number; timeoutMs?: number }
): Promise<BrowserRawDecodeResult> {
  if (typeof Worker === 'undefined') {
    throw new Error('当前环境不支持 Web Worker');
  }
  const buffer = await file.arrayBuffer();
  const worker = getOrCreateWorker();
  const id = nextRequestId++;
  const timeoutMs = options?.timeoutMs ?? 60_000;

  return new Promise<BrowserRawDecodeResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pendingJobs.has(id)) {
        pendingJobs.delete(id);
        reject(new Error('RAW 显影超时，请尝试在桌面端打开或检查文件是否损坏'));
      }
    }, timeoutMs);

    pendingJobs.set(id, { resolve, reject, timer });
    worker.postMessage(
      {
        id,
        buffer,
        fileName: file.name,
        halfSize: options?.halfSize ?? 'auto',
        ...(options?.maxPixels ? { maxPixels: options.maxPixels } : {}),
      },
      [buffer]
    );
  });
}
