import {
  applyProfileToPixels,
  type EffectiveImageProfile,
} from '../engine/adjustments';
import { applyFilmLabToPixels } from '../engine/filmEngine';

export interface PixelWorkerRequest {
  jobId: number;
  width: number;
  height: number;
  srcBuffer: ArrayBuffer;
  profile: EffectiveImageProfile;
  mode?: 'profile' | 'film_lab';
}

export interface PixelWorkerResponse {
  jobId: number;
  width: number;
  height: number;
  dstBuffer?: ArrayBuffer;
  error?: string;
}

self.onmessage = (event: MessageEvent<PixelWorkerRequest>) => {
  const { jobId, width, height, srcBuffer, profile, mode = 'profile' } = event.data;
  try {
    const src = new Uint8ClampedArray(srcBuffer);
    if (mode === 'film_lab') {
      applyFilmLabToPixels(src, width, height, profile.filmLab);
      const response: PixelWorkerResponse = {
        jobId,
        width,
        height,
        dstBuffer: src.buffer,
      };
      (self as unknown as Worker).postMessage(response, [src.buffer]);
      return;
    }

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
