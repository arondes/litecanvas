import {
  applyProfileToPixels,
  type EffectiveImageProfile,
} from '../engine/adjustments';

export interface PixelWorkerRequest {
  jobId: number;
  width: number;
  height: number;
  srcBuffer: ArrayBuffer;
  profile: EffectiveImageProfile;
}

export interface PixelWorkerResponse {
  jobId: number;
  width: number;
  height: number;
  dstBuffer?: ArrayBuffer;
  error?: string;
}

self.onmessage = (event: MessageEvent<PixelWorkerRequest>) => {
  const { jobId, width, height, srcBuffer, profile } = event.data;
  try {
    const src = new Uint8ClampedArray(srcBuffer);
    const dst = new Uint8ClampedArray(src.length);
    applyProfileToPixels(src, dst, width, height, profile);
    const response: PixelWorkerResponse = {
      jobId,
      width,
      height,
      dstBuffer: dst.buffer,
    };
    (self as unknown as Worker).postMessage(response, [dst.buffer]);
  } catch (err) {
    const response: PixelWorkerResponse = {
      jobId,
      width,
      height,
      error: err instanceof Error ? err.message : 'Worker pixel processing failed',
    };
    (self as unknown as Worker).postMessage(response);
  }
};
