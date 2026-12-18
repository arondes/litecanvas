import {
  alignImageSequence,
  type AlignOptions,
  type StackPixelFrame,
  warpFrameRegionToReference,
} from '../engine/stackRegistration';
import {
  fuseAlignedTile,
  type AlignedFrameBuffer,
  type StackFusionOutput,
  type StackTileParams,
} from '../engine/stackFusion';
import type { CropRect } from '../types/editor';
import type {
  StackWorkerRequest,
  StackWorkerResponse,
  StackWorkerSourceStrip,
} from '../workers/stackProcessWorker';

class StackWorkerClient {
  private worker: Worker | null = null;
  private reqId = 1;
  private pending = new Map<
    number,
    {
      resolve: (val: StackWorkerResponse) => void;
      reject: (err: Error) => void;
    }
  >();

  private getWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(
        new URL('../workers/stackProcessWorker.ts', import.meta.url),
        { type: 'module' }
      );
      w.onmessage = (e: MessageEvent<StackWorkerResponse>) => {
        const msg = e.data;
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve(msg);
        } else {
          entry.reject(new Error(msg.error || '堆栈计算失败'));
        }
      };
      w.onerror = (ev) => {
        const err = new Error(ev.message || '堆栈后台线程异常');
        for (const [, entry] of this.pending) {
          entry.reject(err);
        }
        this.pending.clear();
        this.resetWorker();
      };
      this.worker = w;
      return w;
    } catch {
      return null;
    }
  }

  public resetWorker(reason = '已取消当前堆栈计算'): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    const err = new Error(reason);
    for (const [, entry] of this.pending) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  private dispatch(
    req: StackWorkerRequest,
    transfers: ArrayBuffer[],
    signal?: AbortSignal
  ): Promise<StackWorkerResponse> {
    const worker = this.getWorker();
    if (!worker) {
      return Promise.reject(new Error('WORKER_UNAVAILABLE'));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error('操作已取消'));
    }

    return new Promise((resolve, reject) => {
      const id = req.id;
      const onAbort = () => {
        if (this.pending.delete(id)) {
          this.resetWorker('已取消当前堆栈计算');
          reject(new Error('操作已取消'));
        }
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.pending.set(id, {
        resolve: (val) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(val);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
      try {
        worker.postMessage(req, transfers);
      } catch (postErr) {
        signal?.removeEventListener('abort', onAbort);
        this.pending.delete(id);
        reject(postErr instanceof Error ? postErr : new Error('Worker 数据传递失败'));
      }
    });
  }

  public async alignSequence(
    frames: StackPixelFrame[],
    referenceIndex: number,
    options: AlignOptions,
    signal?: AbortSignal
  ): Promise<{
    metas: ReturnType<typeof alignImageSequence>['metas'];
    warpedFrames: ReturnType<typeof alignImageSequence>['warpedFrames'];
    commonCropRect: CropRect;
  }> {
    const copiedFrames: StackPixelFrame[] = frames.map((f) => ({
      ...f,
      rgba: new Uint8ClampedArray(f.rgba),
    }));
    const transfers = copiedFrames.map((f) => f.rgba.buffer as ArrayBuffer);
    try {
      const resp = await this.dispatch(
        {
          id: this.reqId++,
          type: 'align',
          frames: copiedFrames,
          referenceIndex,
          options,
        },
        transfers,
        signal
      );
      if (resp.ok && resp.type === 'align') {
        return {
          metas: resp.metas,
          warpedFrames: resp.warpedFrames,
          commonCropRect: resp.commonCropRect,
        };
      }
      throw new Error('对齐返回类型不匹配');
    } catch (err) {
      if (err instanceof Error && err.message === 'WORKER_UNAVAILABLE') {
        return alignImageSequence(frames, referenceIndex, options);
      }
      throw err;
    }
  }

  public async fuseTile(
    frames: AlignedFrameBuffer[],
    width: number,
    height: number,
    referenceIndex: number,
    params: StackTileParams,
    signal?: AbortSignal
  ): Promise<StackFusionOutput> {
    const copied: AlignedFrameBuffer[] = frames.map((f) => ({
      ...f,
      rgba: new Uint8ClampedArray(f.rgba),
      validMask: new Uint8Array(f.validMask),
    }));
    const transfers: ArrayBuffer[] = [];
    for (const f of copied) {
      transfers.push(f.rgba.buffer as ArrayBuffer);
      transfers.push(f.validMask.buffer as ArrayBuffer);
    }
    try {
      const resp = await this.dispatch(
        {
          id: this.reqId++,
          type: 'fuse_tile',
          frames: copied,
          width,
          height,
          referenceIndex,
          params,
        },
        transfers,
        signal
      );
      if (resp.ok && (resp.type === 'fuse_tile' || resp.type === 'warp_and_fuse_tile')) {
        return resp.output;
      }
      throw new Error('融合返回类型不匹配');
    } catch (err) {
      if (err instanceof Error && err.message === 'WORKER_UNAVAILABLE') {
        return fuseAlignedTile(frames, width, height, referenceIndex, params);
      }
      throw err;
    }
  }

  public async warpAndFuseTile(
    strips: StackWorkerSourceStrip[],
    roiX: number,
    roiY: number,
    roiW: number,
    roiH: number,
    referenceIndex: number,
    params: StackTileParams,
    signal?: AbortSignal
  ): Promise<StackFusionOutput> {
    const transfers: ArrayBuffer[] = [];
    const copiedStrips: StackWorkerSourceStrip[] = strips.map((s) => {
      const copy = new Uint8ClampedArray(s.srcRgba);
      transfers.push(copy.buffer as ArrayBuffer);
      return {
        ...s,
        srcRgba: copy,
      };
    });
    try {
      const resp = await this.dispatch(
        {
          id: this.reqId++,
          type: 'warp_and_fuse_tile',
          strips: copiedStrips,
          roiX,
          roiY,
          roiW,
          roiH,
          referenceIndex,
          params,
        },
        transfers,
        signal
      );
      if (resp.ok && (resp.type === 'warp_and_fuse_tile' || resp.type === 'fuse_tile')) {
        return resp.output;
      }
      throw new Error('分块融合返回类型不匹配');
    } catch (err) {
      if (err instanceof Error && err.message === 'WORKER_UNAVAILABLE') {
        const aligned: AlignedFrameBuffer[] = strips.map((strip) => {
          const warped = warpFrameRegionToReference(
            strip.srcRgba,
            strip.srcW,
            strip.srcStripStartY,
            strip.srcStripH,
            strip.srcTotalH,
            roiX,
            roiY,
            roiW,
            roiH,
            strip.invMatrix
          );
          return {
            assetId: strip.assetId,
            name: strip.name,
            rgba: warped.rgba,
            validMask: warped.validMask,
            evEstimate: strip.evEstimate,
          };
        });
        return fuseAlignedTile(aligned, roiW, roiH, referenceIndex, params);
      }
      throw err;
    }
  }
}

export const stackWorkerClient = new StackWorkerClient();
