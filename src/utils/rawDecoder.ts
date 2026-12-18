import type { ExifMetadata, RawPipelineStage } from '../types/editor';
import { mapLibRawMetadataToExif, type LibRawLikeMetadata } from './rawMetadataMapper';
import { registerRawRgbaAsBitmap } from './rawBitmapCache';
import { advanceSmoothRawProgress, clampRawProgressPercent } from './rawOpenProgress';

export interface BrowserRawDecodeProgress {
  percent: number;
  stageLabel: string;
}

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
  onProgress?: (progress: BrowserRawDecodeProgress) => void;
  clearCreep?: () => void;
}

interface RawWorkerReply {
  id: number;
  ok: boolean;
  kind?: 'rgba' | 'jpeg' | 'progress';
  percent?: number;
  stageLabel?: string;
  rgba?: Uint8Array;
  rgba16?: Uint16Array;
  bitDepth?: number;
  jpegBytes?: Uint8Array;
  width?: number;
  height?: number;
  decodeEngine?: 'libraw-wasm' | 'embedded-preview';
  rawStage?: RawPipelineStage;
  warning?: string;
  rawMeta?: LibRawLikeMetadata;
  error?: string;
}

export const MAX_RAW_FILE_BYTES = 512 * 1024 * 1024;

export function validateRawFileSize(file: { name: string; size: number }): void {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new RangeError(`RAW 文件 "${file.name}" 内容为空或大小无效`);
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    const sizeMb = Math.round(file.size / (1024 * 1024));
    throw new RangeError(
      `RAW 文件 "${file.name}" 超过安全大小限制 (${sizeMb} MB > 512 MB)`
    );
  }
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pendingJobs = new Map<number, PendingJob>();

function resetWorker(reason: string): void {
  const err = new Error(reason);
  for (const [id, job] of pendingJobs.entries()) {
    clearTimeout(job.timer);
    job.reject(err);
    pendingJobs.delete(id);
  }
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // ignore terminate error
    }
    workerInstance = null;
  }
}

function getOrCreateWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/rawDecodeWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = async (event: MessageEvent<RawWorkerReply>) => {
      const msg = event.data;
      const pending = pendingJobs.get(msg.id);
      if (!pending) return;

      if (msg.kind === 'progress') {
        if (typeof msg.percent === 'number' && msg.stageLabel) {
          pending.onProgress?.({
            percent: msg.percent,
            stageLabel: msg.stageLabel,
          });
        }
        return;
      }

      pending.clearCreep?.();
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
          pending.onProgress?.({
            percent: 88,
            stageLabel: `正在生成 GPU 高位深图像缓冲 (${msg.width}×${msg.height})`,
          });
          const registered = await registerRawRgbaAsBitmap(
            msg.rgba,
            msg.width,
            msg.height,
            msg.rgba16
          );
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
            exif: {
              ...mappedExif,
              ...(msg.bitDepth ? { bitDepth: msg.bitDepth } : {}),
            },
          });
          return;
        }

        pending.reject(new Error('LibRaw Worker 返回的数据格式无效'));
      } catch (err) {
        pending.reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    workerInstance.onerror = (event) => {
      resetWorker(event.message || 'RAW 解码工作线程异常');
    };
  }
  return workerInstance;
}

export async function decodeRawInBrowserWorker(
  file: File,
  options?: {
    halfSize?: boolean | 'auto';
    maxPixels?: number;
    timeoutMs?: number;
    noAutoBright?: boolean;
    outputBps?: 8 | 16;
    highlightMode?: number;
    userQual?: number;
    useCameraWb?: boolean;
    useAutoWb?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: BrowserRawDecodeProgress) => void;
  }
): Promise<BrowserRawDecodeResult> {
  if (options?.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  validateRawFileSize(file);
  if (typeof Worker === 'undefined') {
    throw new Error('当前环境不支持 Web Worker');
  }
  let trackedPercent = 8;
  let lastStageLabel = '正在读取 RAW 文件字节数据';
  const emitProgress = (percent: number, stageLabel?: string) => {
    trackedPercent = clampRawProgressPercent(percent, trackedPercent);
    if (stageLabel) lastStageLabel = stageLabel;
    options?.onProgress?.({ percent: trackedPercent, stageLabel: lastStageLabel });
  };

  emitProgress(8, `正在读取 RAW 文件 (${file.name})`);
  const buffer = await file.arrayBuffer();
  if (options?.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  emitProgress(18, '正在传送传感器数据至后台显影线程');
  const worker = getOrCreateWorker();
  const id = nextRequestId++;
  const timeoutMs = options?.timeoutMs ?? 60_000;

  return new Promise<BrowserRawDecodeResult>((resolve, reject) => {
    const signal = options?.signal;
    const creepTimer = setInterval(() => {
      if (trackedPercent >= 44 && trackedPercent < 75) {
        const next = advanceSmoothRawProgress(trackedPercent, 75);
        if (next > trackedPercent) {
          emitProgress(next);
        }
      }
    }, 180);
    const clearCreep = () => clearInterval(creepTimer);

    const onAbort = () => {
      clearCreep();
      if (pendingJobs.has(id)) {
        pendingJobs.delete(id);
        clearTimeout(timer);
        resetWorker('RAW 显影已取消');
        reject(new DOMException('Aborted', 'AbortError'));
      }
    };
    const timer = setTimeout(() => {
      clearCreep();
      if (pendingJobs.has(id)) {
        pendingJobs.delete(id);
        signal?.removeEventListener('abort', onAbort);
        // Terminate stuck WASM worker so the thread does not keep burning CPU (LC-02/09)
        resetWorker('RAW 显影超时，请尝试在桌面端打开或检查文件是否损坏');
        reject(new Error('RAW 显影超时，请尝试在桌面端打开或检查文件是否损坏'));
      }
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });
    pendingJobs.set(id, {
      onProgress: (p) => emitProgress(p.percent, p.stageLabel),
      clearCreep,
      resolve: (res) => {
        clearCreep();
        signal?.removeEventListener('abort', onAbort);
        emitProgress(96, '正在完成画布位图装载');
        resolve(res);
      },
      reject: (err) => {
        clearCreep();
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
      timer,
    });
    worker.postMessage(
      {
        id,
        buffer,
        fileName: file.name,
        halfSize: options?.halfSize ?? 'auto',
        noAutoBright: options?.noAutoBright ?? false,
        outputBps: options?.outputBps ?? 16,
        ...(options?.highlightMode !== undefined ? { highlightMode: options.highlightMode } : {}),
        ...(options?.userQual !== undefined ? { userQual: options.userQual } : {}),
        ...(options?.useCameraWb !== undefined ? { useCameraWb: options.useCameraWb } : {}),
        ...(options?.useAutoWb !== undefined ? { useAutoWb: options.useAutoWb } : {}),
        ...(options?.maxPixels ? { maxPixels: options.maxPixels } : {}),
      },
      [buffer]
    );
  });
}
