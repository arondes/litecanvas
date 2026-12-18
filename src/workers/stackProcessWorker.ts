import {
  alignImageSequence,
  type AlignOptions,
  type StackPixelFrame,
  warpFrameRegionToReference,
} from '../engine/stackRegistration';
import {
  fuseAlignedTile,
  type AlignedFrameBuffer,
  type StackTileParams,
} from '../engine/stackFusion';
import type { CropRect, Matrix3x3Tuple } from '../types/editor';

export interface StackWorkerSourceStrip {
  assetId: string;
  name: string;
  evEstimate: number;
  srcRgba: Uint8ClampedArray;
  srcW: number;
  srcStripStartY: number;
  srcStripH: number;
  srcTotalH: number;
  invMatrix: Matrix3x3Tuple['m'];
}

export type StackWorkerRequest =
  | {
      id: number;
      type: 'align';
      frames: StackPixelFrame[];
      referenceIndex: number;
      options: AlignOptions;
    }
  | {
      id: number;
      type: 'fuse_tile';
      frames: AlignedFrameBuffer[];
      width: number;
      height: number;
      referenceIndex: number;
      params: StackTileParams;
    }
  | {
      id: number;
      type: 'warp_and_fuse_tile';
      strips: StackWorkerSourceStrip[];
      roiX: number;
      roiY: number;
      roiW: number;
      roiH: number;
      referenceIndex: number;
      params: StackTileParams;
    };

export type StackWorkerResponse =
  | {
      id: number;
      ok: true;
      type: 'align';
      metas: ReturnType<typeof alignImageSequence>['metas'];
      warpedFrames: ReturnType<typeof alignImageSequence>['warpedFrames'];
      commonCropRect: CropRect;
    }
  | {
      id: number;
      ok: true;
      type: 'fuse_tile' | 'warp_and_fuse_tile';
      output: ReturnType<typeof fuseAlignedTile>;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

self.onmessage = (e: MessageEvent<StackWorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'align') {
      const result = alignImageSequence(req.frames, req.referenceIndex, req.options);
      const transfers: ArrayBuffer[] = [];
      for (const wf of result.warpedFrames) {
        transfers.push(wf.rgba.buffer as ArrayBuffer);
        transfers.push(wf.validMask.buffer as ArrayBuffer);
      }
      const resp: StackWorkerResponse = {
        id: req.id,
        ok: true,
        type: 'align',
        metas: result.metas,
        warpedFrames: result.warpedFrames,
        commonCropRect: result.commonCropRect,
      };
      self.postMessage(resp, { transfer: transfers });
      return;
    }

    if (req.type === 'warp_and_fuse_tile') {
      const alignedFrames: AlignedFrameBuffer[] = req.strips.map((strip) => {
        const warped = warpFrameRegionToReference(
          strip.srcRgba,
          strip.srcW,
          strip.srcStripStartY,
          strip.srcStripH,
          strip.srcTotalH,
          req.roiX,
          req.roiY,
          req.roiW,
          req.roiH,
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
      const output = fuseAlignedTile(
        alignedFrames,
        req.roiW,
        req.roiH,
        req.referenceIndex,
        req.params
      );
      const transfers: ArrayBuffer[] = [output.rgba.buffer as ArrayBuffer];
      if (output.focusSourceMapRgba) transfers.push(output.focusSourceMapRgba.buffer as ArrayBuffer);
      if (output.sharpnessMapRgba) transfers.push(output.sharpnessMapRgba.buffer as ArrayBuffer);
      if (output.ghostMaskRgba) transfers.push(output.ghostMaskRgba.buffer as ArrayBuffer);
      const resp: StackWorkerResponse = {
        id: req.id,
        ok: true,
        type: 'warp_and_fuse_tile',
        output,
      };
      self.postMessage(resp, { transfer: transfers });
      return;
    }

    const output = fuseAlignedTile(
      req.frames,
      req.width,
      req.height,
      req.referenceIndex,
      req.params
    );
    const transfers: ArrayBuffer[] = [output.rgba.buffer as ArrayBuffer];
    if (output.focusSourceMapRgba) transfers.push(output.focusSourceMapRgba.buffer as ArrayBuffer);
    if (output.sharpnessMapRgba) transfers.push(output.sharpnessMapRgba.buffer as ArrayBuffer);
    if (output.ghostMaskRgba) transfers.push(output.ghostMaskRgba.buffer as ArrayBuffer);
    const resp: StackWorkerResponse = {
      id: req.id,
      ok: true,
      type: 'fuse_tile',
      output,
    };
    self.postMessage(resp, { transfer: transfers });
  } catch (err) {
    const resp: StackWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : '堆栈后台处理失败',
    };
    self.postMessage(resp);
  }
};
