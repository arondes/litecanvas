import type {
  CropRect,
  DenoiseFusionParams,
  FocusFusionParams,
  HdrFusionParams,
  PixelBlendParams,
} from '../types/editor';
import type { StackPixelFrame } from './stackRegistration';

export const DEFAULT_FOCUS_PARAMS: FocusFusionParams = {
  preset: 'standard',
  sharpnessRadius: 2,
  blendSmoothness: 55,
  detailPriority: 70,
  haloSuppression: true,
  protectBackground: false,
};

export const DEFAULT_HDR_PARAMS: HdrFusionParams = {
  strength: 75,
  highlightProtection: 65,
  shadowLift: 55,
  ghostRemoval: true,
  ghostSensitivity: 50,
  toneBalance: 0,
};

export const DEFAULT_DENOISE_PARAMS: DenoiseFusionParams = {
  method: 'sigma_clip',
  sigmaThreshold: 2.0,
  detailProtection: 65,
  ghostProtection: true,
};

export const DEFAULT_BLEND_PARAMS: PixelBlendParams = {
  blendMethod: 'max',
  opacity: 1,
};

export interface AlignedFrameBuffer {
  assetId: string;
  name: string;
  rgba: Uint8ClampedArray;
  validMask: Uint8Array;
  evEstimate: number;
}

export interface StackFusionOutput {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  focusSourceMapRgba?: Uint8ClampedArray;
  sharpnessMapRgba?: Uint8ClampedArray;
  ghostMaskRgba?: Uint8ClampedArray;
  exposureWarning?: string;
}

const SOURCE_PALETTE: Array<[number, number, number]> = [
  [59, 130, 246],  // Blue
  [16, 185, 129],  // Emerald
  [245, 158, 11],  // Amber
  [244, 63, 94],   // Rose
  [139, 92, 246],  // Violet
  [6, 182, 212],   // Cyan
];

function clampU8(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

export const MAX_STACK_MEMORY_BYTES = 512 * 1024 * 1024;

export function estimateStackMemoryBytes(
  width: number,
  height: number,
  frameCount: number,
  mode: 'focus' | 'hdr' | 'denoise' | 'blend'
): number {
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));
  const n = Math.max(1, Math.round(frameCount));
  const total = w * h;
  if (total === 0) return 0;
  if (mode === 'focus' || mode === 'hdr') {
    // Pyramid RGB float buffers + normalized weight pyramids + gradient/scratch maps
    return total * (n * 44 + 32);
  }
  return total * (n * 4 + 20);
}

export function assertStackMemoryBudget(
  width: number,
  height: number,
  frameCount: number,
  mode: 'focus' | 'hdr' | 'denoise' | 'blend'
): void {
  if (frameCount <= 1) return;
  const est = estimateStackMemoryBytes(width, height, frameCount, mode);
  if (est > MAX_STACK_MEMORY_BYTES) {
    const estMb = Math.round(est / (1024 * 1024));
    throw new RangeError(
      `堆栈合成预计内存占用约 ${estMb} MB，超过安全上限 512 MB。请减少合成张数或降低分辨率后重试。`
    );
  }
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function cropRgbaRegion(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  crop: CropRect
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const x = clampVal(Math.round(crop.x), 0, Math.max(0, srcW - 1));
  const y = clampVal(Math.round(crop.y), 0, Math.max(0, srcH - 1));
  const w = clampVal(Math.round(crop.width), 1, srcW - x);
  const h = clampVal(Math.round(crop.height), 1, srcH - y);

  if (x === 0 && y === 0 && w === srcW && h === srcH) {
    return { rgba: new Uint8ClampedArray(rgba), width: srcW, height: srcH };
  }

  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const srcStart = ((y + row) * srcW + x) * 4;
    const dstStart = row * w * 4;
    out.set(rgba.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return { rgba: out, width: w, height: h };
}

/* ---------------- Multi-scale Gaussian / Laplacian Pyramid Helpers ---------------- */

function downsample2x(
  buf: Float32Array,
  w: number,
  h: number,
  channels: number
): { data: Float32Array; width: number; height: number } {
  const nw = Math.max(2, Math.floor((w + 1) / 2));
  const nh = Math.max(2, Math.floor((h + 1) / 2));
  const out = new Float32Array(nw * nh * channels);

  for (let ny = 0; ny < nh; ny++) {
    const sy = Math.min(h - 1, ny * 2);
    const syM = Math.max(0, sy - 1);
    const syP = Math.min(h - 1, sy + 1);
    for (let nx = 0; nx < nw; nx++) {
      const sx = Math.min(w - 1, nx * 2);
      const sxM = Math.max(0, sx - 1);
      const sxP = Math.min(w - 1, sx + 1);

      const dstBase = (ny * nw + nx) * channels;
      for (let c = 0; c < channels; c++) {
        const val =
          (buf[(syM * w + sxM) * channels + c] +
            2 * buf[(syM * w + sx) * channels + c] +
            buf[(syM * w + sxP) * channels + c] +
            2 * buf[(sy * w + sxM) * channels + c] +
            4 * buf[(sy * w + sx) * channels + c] +
            2 * buf[(sy * w + sxP) * channels + c] +
            buf[(syP * w + sxM) * channels + c] +
            2 * buf[(syP * w + sx) * channels + c] +
            buf[(syP * w + sxP) * channels + c]) /
          16;
        out[dstBase + c] = val;
      }
    }
  }
  return { data: out, width: nw, height: nh };
}

function upsample2x(
  buf: Float32Array,
  w: number,
  h: number,
  targetW: number,
  targetH: number,
  channels: number
): Float32Array {
  const out = new Float32Array(targetW * targetH * channels);
  for (let y = 0; y < targetH; y++) {
    const fy = clampVal(y * 0.5, 0, h - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const dy = fy - y0;
    for (let x = 0; x < targetW; x++) {
      const fx = clampVal(x * 0.5, 0, w - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const dx = fx - x0;

      const i00 = (y0 * w + x0) * channels;
      const i10 = (y0 * w + x1) * channels;
      const i01 = (y1 * w + x0) * channels;
      const i11 = (y1 * w + x1) * channels;
      const dst = (y * targetW + x) * channels;
      for (let c = 0; c < channels; c++) {
        const top = buf[i00 + c] * (1 - dx) + buf[i10 + c] * dx;
        const bot = buf[i01 + c] * (1 - dx) + buf[i11 + c] * dx;
        out[dst + c] = top * (1 - dy) + bot * dy;
      }
    }
  }
  return out;
}

function blurGraySeparable(
  buf: Float32Array,
  w: number,
  h: number,
  passes = 1
): Float32Array {
  let cur = new Float32Array(buf);
  const tmp = new Float32Array(w * h);

  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(w - 1, x + 1);
        tmp[row + x] = (cur[row + xm] + 2 * cur[row + x] + cur[row + xp]) * 0.25;
      }
    }
    for (let y = 0; y < h; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(h - 1, y + 1);
      for (let x = 0; x < w; x++) {
        cur[y * w + x] = (tmp[ym * w + x] + 2 * tmp[y * w + x] + tmp[yp * w + x]) * 0.25;
      }
    }
  }

  return cur;
}

function blendFramesLaplacianPyramid(
  frames: AlignedFrameBuffer[],
  normWeights: Float32Array[],
  w: number,
  h: number
): Uint8ClampedArray {
  const nFrames = frames.length;
  const levels = Math.min(w, h) >= 32 ? 3 : 2;

  // Build RGB float buffers for each frame
  const rgbPyramids: Array<Array<{ data: Float32Array; width: number; height: number }>> = [];
  const weightPyramids: Array<Array<{ data: Float32Array; width: number; height: number }>> = [];

  for (let f = 0; f < nFrames; f++) {
    const src = frames[f].rgba;
    const g0 = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      g0[i * 3] = src[i * 4];
      g0[i * 3 + 1] = src[i * 4 + 1];
      g0[i * 3 + 2] = src[i * 4 + 2];
    }

    const gPyr: Array<{ data: Float32Array; width: number; height: number }> = [
      { data: g0, width: w, height: h },
    ];
    const wPyr: Array<{ data: Float32Array; width: number; height: number }> = [
      { data: normWeights[f], width: w, height: h },
    ];

    for (let lv = 1; lv < levels; lv++) {
      gPyr.push(downsample2x(gPyr[lv - 1].data, gPyr[lv - 1].width, gPyr[lv - 1].height, 3));
      wPyr.push(downsample2x(wPyr[lv - 1].data, wPyr[lv - 1].width, wPyr[lv - 1].height, 1));
    }

    // Convert Gaussian pyramid to Laplacian pyramid (except coarsest base)
    const lPyr: Array<{ data: Float32Array; width: number; height: number }> = [];
    for (let lv = 0; lv < levels - 1; lv++) {
      const cur = gPyr[lv];
      const nxt = gPyr[lv + 1];
      const up = upsample2x(nxt.data, nxt.width, nxt.height, cur.width, cur.height, 3);
      const lap = new Float32Array(cur.data.length);
      for (let i = 0; i < lap.length; i++) {
        lap[i] = cur.data[i] - up[i];
      }
      lPyr.push({ data: lap, width: cur.width, height: cur.height });
    }
    lPyr.push(gPyr[levels - 1]);

    rgbPyramids.push(lPyr);
    weightPyramids.push(wPyr);
  }

  // Blend each pyramid level weighted by Gaussian weight pyramid
  const blendedPyr: Array<{ data: Float32Array; width: number; height: number }> = [];
  for (let lv = 0; lv < levels; lv++) {
    const lw = rgbPyramids[0][lv].width;
    const lh = rgbPyramids[0][lv].height;
    const len = lw * lh;
    const acc = new Float32Array(len * 3);

    for (let p = 0; p < len; p++) {
      let wSum = 0;
      for (let f = 0; f < nFrames; f++) {
        wSum += Math.max(0, weightPyramids[f][lv].data[p]);
      }
      const invSum = wSum > 1e-6 ? 1 / wSum : 1 / nFrames;
      for (let f = 0; f < nFrames; f++) {
        const wf =
          wSum > 1e-6
            ? Math.max(0, weightPyramids[f][lv].data[p]) * invSum
            : 1 / nFrames;
        const lData = rgbPyramids[f][lv].data;
        acc[p * 3] += lData[p * 3] * wf;
        acc[p * 3 + 1] += lData[p * 3 + 1] * wf;
        acc[p * 3 + 2] += lData[p * 3 + 2] * wf;
      }
    }
    blendedPyr.push({ data: acc, width: lw, height: lh });
  }

  // Collapse blended Laplacian pyramid from coarsest to finest
  let cur = blendedPyr[levels - 1];
  for (let lv = levels - 2; lv >= 0; lv--) {
    const target = blendedPyr[lv];
    const up = upsample2x(cur.data, cur.width, cur.height, target.width, target.height, 3);
    const nextBuf = new Float32Array(target.data.length);
    for (let i = 0; i < nextBuf.length; i++) {
      nextBuf[i] = up[i] + target.data[i];
    }
    cur = { data: nextBuf, width: target.width, height: target.height };
  }

  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let anyValid = false;
    for (let f = 0; f < nFrames; f++) {
      if (frames[f].validMask[i]) {
        anyValid = true;
        break;
      }
    }
    out[i * 4] = clampU8(cur.data[i * 3]);
    out[i * 4 + 1] = clampU8(cur.data[i * 3 + 1]);
    out[i * 4 + 2] = clampU8(cur.data[i * 3 + 2]);
    out[i * 4 + 3] = anyValid ? 255 : 0;
  }
  return out;
}

/* ---------------- 1. Focus Stacking Engine ---------------- */

export function fuseFocusStack(
  frames: AlignedFrameBuffer[],
  width: number,
  height: number,
  params: FocusFusionParams
): StackFusionOutput {
  if (frames.length === 0) {
    return { rgba: new Uint8ClampedArray(width * height * 4), width, height };
  }
  if (frames.length === 1) {
    const singleMap = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      singleMap[i * 4] = SOURCE_PALETTE[0][0];
      singleMap[i * 4 + 1] = SOURCE_PALETTE[0][1];
      singleMap[i * 4 + 2] = SOURCE_PALETTE[0][2];
      singleMap[i * 4 + 3] = 255;
    }
    return {
      rgba: new Uint8ClampedArray(frames[0].rgba),
      width,
      height,
      focusSourceMapRgba: singleMap,
    };
  }

  const n = frames.length;
  assertStackMemoryBudget(width, height, n, 'focus');
  const total = width * height;
  const rad = clampVal(Math.round(params.sharpnessRadius), 1, 5);
  const smoothPasses = Math.max(1, Math.round((params.blendSmoothness / 100) * 5));
  const detailExp =
    params.preset === 'detail'
      ? 2.1
      : params.preset === 'simple'
        ? 1.25
        : 1.15 + (params.detailPriority / 100) * 1.1;

  // Step 1: Compute per-frame local Laplacian + Tenengrad focus measure
  const focusMaps: Float32Array[] = [];
  for (let f = 0; f < n; f++) {
    const rgba = frames[f].rgba;
    const valid = frames[f].validMask;
    const gray = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      gray[i] = 0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2];
    }

    const rawSharp = new Float32Array(total);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (!valid[i]) continue;
        const lap = Math.abs(
          4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]
        );
        const gx = gray[i + 1] - gray[i - 1];
        const gy = gray[i + width] - gray[i - width];
        const grad = Math.hypot(gx, gy);
        rawSharp[i] = lap * 0.7 + grad * 0.45;
      }
    }

    // Aggregate over local window radius (box-like separable sum via blur passes)
    let smoothed = blurGraySeparable(rawSharp, width, height, rad);
    if (params.haloSuppression) {
      smoothed = blurGraySeparable(smoothed, width, height, 1);
    }
    focusMaps.push(smoothed);
  }

  // Step 2: Normalize weights with background noise suppression & diagnostic maps
  const weights = Array.from({ length: n }, () => new Float32Array(total));
  const focusSourceMapRgba = new Uint8ClampedArray(total * 4);
  const sharpnessMapRgba = new Uint8ClampedArray(total * 4);
  const eps = 1e-4;

  let maxWinSharp = 1;
  for (let i = 0; i < total; i++) {
    let bestF = 0;
    let bestS = -1;
    let sumPow = eps;

    for (let f = 0; f < n; f++) {
      if (!frames[f].validMask[i]) continue;
      let s = focusMaps[f][i];
      if (params.protectBackground && s < 3.5) {
        // Compress weak noise in flat background regions so frames blend evenly
        s = 3.5;
      }
      if (s > bestS) {
        bestS = s;
        bestF = f;
      }
      sumPow += Math.pow(s + eps, detailExp);
    }

    if (bestS > maxWinSharp) maxWinSharp = bestS;

    for (let f = 0; f < n; f++) {
      if (!frames[f].validMask[i]) {
        weights[f][i] = 0;
      } else {
        const s = params.protectBackground && focusMaps[f][i] < 3.5 ? 3.5 : focusMaps[f][i];
        weights[f][i] = Math.pow(s + eps, detailExp) / sumPow;
      }
    }

    const col = SOURCE_PALETTE[bestF % SOURCE_PALETTE.length];
    const confTint = clampVal(0.45 + Math.min(0.55, bestS / 30), 0.45, 1);
    focusSourceMapRgba[i * 4] = clampU8(col[0] * confTint);
    focusSourceMapRgba[i * 4 + 1] = clampU8(col[1] * confTint);
    focusSourceMapRgba[i * 4 + 2] = clampU8(col[2] * confTint);
    focusSourceMapRgba[i * 4 + 3] = 255;
  }

  for (let i = 0; i < total; i++) {
    let bestS = 0;
    for (let f = 0; f < n; f++) {
      if (focusMaps[f][i] > bestS) bestS = focusMaps[f][i];
    }
    const v = clampU8((bestS / Math.max(12, maxWinSharp * 0.7)) * 255);
    sharpnessMapRgba[i * 4] = v;
    sharpnessMapRgba[i * 4 + 1] = v;
    sharpnessMapRgba[i * 4 + 2] = v;
    sharpnessMapRgba[i * 4 + 3] = 255;
  }

  // Step 3: Smooth weight transitions across frames to avoid visible seams/halos
  const smoothedWeights = weights.map((wBuf) =>
    blurGraySeparable(wBuf, width, height, smoothPasses)
  );
  for (let i = 0; i < total; i++) {
    let sum = 0;
    for (let f = 0; f < n; f++) {
      const wf = frames[f].validMask[i] ? Math.max(0, smoothedWeights[f][i]) : 0;
      smoothedWeights[f][i] = wf;
      sum += wf;
    }
    if (sum > 1e-6) {
      const inv = 1 / sum;
      for (let f = 0; f < n; f++) smoothedWeights[f][i] *= inv;
    }
  }

  const rgba = blendFramesLaplacianPyramid(frames, smoothedWeights, width, height);
  return { rgba, width, height, focusSourceMapRgba, sharpnessMapRgba };
}

/* ---------------- 2. HDR Exposure Fusion + Ghost Suppression ---------------- */

export function fuseHdrExposure(
  frames: AlignedFrameBuffer[],
  width: number,
  height: number,
  referenceIndex: number,
  params: HdrFusionParams
): StackFusionOutput {
  if (frames.length === 0) {
    return { rgba: new Uint8ClampedArray(width * height * 4), width, height };
  }
  if (frames.length === 1) {
    return { rgba: new Uint8ClampedArray(frames[0].rgba), width, height };
  }

  const n = frames.length;
  assertStackMemoryBudget(width, height, n, 'hdr');
  const total = width * height;
  const refIdx = clampVal(referenceIndex, 0, n - 1);

  const evVals = frames.map((f) => f.evEstimate);
  const evSpan = Math.max(...evVals) - Math.min(...evVals);
  const exposureWarning =
    evSpan < 0.45
      ? '当前各帧曝光亮度非常接近，已完成均衡融合；如需更大动态范围建议导入包围曝光序列。'
      : undefined;

  const refRgba = frames[refIdx].rgba;
  const refValid = frames[refIdx].validMask;
  const refLuma = new Float32Array(total);
  const refR = new Float32Array(total);
  const refG = new Float32Array(total);
  const refB = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    refR[i] = refRgba[i * 4];
    refG[i] = refRgba[i * 4 + 1];
    refB[i] = refRgba[i * 4 + 2];
    refLuma[i] = 0.2126 * refR[i] + 0.7152 * refG[i] + 0.0722 * refB[i];
  }
  const smoothRefLuma = blurGraySeparable(refLuma, width, height, 1);
  const smoothRefR = blurGraySeparable(refR, width, height, 1);
  const smoothRefG = blurGraySeparable(refG, width, height, 1);
  const smoothRefB = blurGraySeparable(refB, width, height, 1);

  const sigma = 0.21;
  const hiPenalty = 0.5 + (params.highlightProtection / 100) * 1.1;
  const loReward = 0.5 + (params.shadowLift / 100) * 0.9;
  const ghostThresh = 26 + ((100 - params.ghostSensitivity) / 100) * 40;

  const rawWeights = Array.from({ length: n }, () => new Float32Array(total));
  const ghostMaskRgba = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i++) {
    const dim = clampU8(refLuma[i] * 0.55);
    ghostMaskRgba[i * 4] = dim;
    ghostMaskRgba[i * 4 + 1] = dim;
    ghostMaskRgba[i * 4 + 2] = dim;
    ghostMaskRgba[i * 4 + 3] = 255;
  }

  const workFrames = frames.map((fr) => ({ ...fr }));

  for (let f = 0; f < n; f++) {
    const rgba = frames[f].rgba;
    const valid = frames[f].validMask;
    const gray = new Float32Array(total);
    const srcR = new Float32Array(total);
    const srcG = new Float32Array(total);
    const srcB = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      srcR[i] = rgba[i * 4];
      srcG[i] = rgba[i * 4 + 1];
      srcB[i] = rgba[i * 4 + 2];
      gray[i] = 0.2126 * srcR[i] + 0.7152 * srcG[i] + 0.0722 * srcB[i];
    }
    const checkGhost = params.ghostRemoval && f !== refIdx;
    const smoothGray = checkGhost ? blurGraySeparable(gray, width, height, 1) : gray;
    const smoothR = checkGhost ? blurGraySeparable(srcR, width, height, 1) : srcR;
    const smoothG = checkGhost ? blurGraySeparable(srcG, width, height, 1) : srcG;
    const smoothB = checkGhost ? blurGraySeparable(srcB, width, height, 1) : srcB;

    // Estimate robust exposure gain between frame f and reference using co-valid non-clipped midtones
    let clampedGain = 1;
    let sqrtGain = 1;
    if (checkGhost) {
      const ratios: number[] = [];
      const stride = Math.max(1, Math.floor(total / 8000));
      for (let i = 0; i < total; i += stride) {
        if (!valid[i] || !refValid[i]) continue;
        const sg = smoothGray[i];
        const rg = smoothRefLuma[i];
        if (sg >= 10 && sg <= 232 && rg >= 10 && rg <= 232) {
          ratios.push(sg / rg);
        }
      }
      let measuredGain = Math.pow(2, frames[f].evEstimate - frames[refIdx].evEstimate);
      if (ratios.length >= 24) {
        ratios.sort((a, b) => a - b);
        measuredGain = ratios[Math.floor(ratios.length / 2)];
      }
      clampedGain = clampVal(measuredGain, 0.08, 12);
      sqrtGain = Math.sqrt(clampedGain);
    }

    const ghostAlphas = checkGhost ? new Float32Array(total) : null;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!valid[i]) {
          rawWeights[f][i] = 0;
          continue;
        }
        const r = rgba[i * 4] / 255;
        const g = rgba[i * 4 + 1] / 255;
        const b = rgba[i * 4 + 2] / 255;

        // 1) Local contrast
        const xm = Math.max(0, x - 1);
        const xp = Math.min(width - 1, x + 1);
        const ym = Math.max(0, y - 1);
        const yp = Math.min(height - 1, y + 1);
        const lap =
          Math.abs(
            4 * gray[i] -
              gray[y * width + xm] -
              gray[y * width + xp] -
              gray[ym * width + x] -
              gray[yp * width + x]
          ) / 255;
        const wc = lap + 0.05;

        // 2) Saturation
        const mu = (r + g + b) / 3;
        const sat = Math.sqrt(((r - mu) ** 2 + (g - mu) ** 2 + (b - mu) ** 2) / 3);
        const ws = sat + 0.08;

        // 3) Well-exposedness with highlight protection & shadow lift tuning
        const er = Math.exp(-0.5 * ((r - 0.5) / sigma) ** 2);
        const eg = Math.exp(-0.5 * ((g - 0.5) / sigma) ** 2);
        const eb = Math.exp(-0.5 * ((b - 0.5) / sigma) ** 2);
        let we = er * eg * eb + 1e-4;

        if (r > 0.93 || g > 0.93 || b > 0.93) {
          we /= 1 + hiPenalty * 3.2;
        }
        if (mu < 0.25) {
          we *= loReward;
        }

        let w = Math.pow(wc, 0.7) * Math.pow(ws, 0.5) * we;

        // 4) Reference-frame ghost detection: symmetric EV-scaled 3x3 luma range check + chromatic ratio shift
        if (
          checkGhost &&
          ghostAlphas &&
          refValid[i] &&
          smoothGray[i] > 6 &&
          smoothGray[i] < 242 &&
          smoothRefLuma[i] > 6 &&
          smoothRefLuma[i] < 242
        ) {
          let refMin = smoothRefLuma[i];
          let refMax = smoothRefLuma[i];
          let hasClippedNeighbor = false;
          for (let ny = ym; ny <= yp; ny++) {
            for (let nx = xm; nx <= xp; nx++) {
              const ni = ny * width + nx;
              const rv = smoothRefLuma[ni];
              if (rv < refMin) refMin = rv;
              if (rv > refMax) refMax = rv;
              if (gray[ni] >= 248 || refLuma[ni] >= 248) {
                hasClippedNeighbor = true;
              }
            }
          }

          const sScaled = smoothGray[i] / sqrtGain;
          const rMinScaled = refMin * sqrtGain;
          const rMaxScaled = refMax * sqrtGain;
          const rangeDist =
            sScaled < rMinScaled
              ? rMinScaled - sScaled
              : sScaled > rMaxScaled
                ? sScaled - rMaxScaled
                : 0;
          const lumaGhostDiff = rangeDist * 1.55;

          let chromaDiff = 0;
          if (!hasClippedNeighbor) {
            const sSum = Math.max(24, smoothR[i] + smoothG[i] + smoothB[i]);
            const rSum = Math.max(24, smoothRefR[i] + smoothRefG[i] + smoothRefB[i]);
            chromaDiff =
              (Math.abs(smoothR[i] / sSum - smoothRefR[i] / rSum) +
                Math.abs(smoothG[i] / sSum - smoothRefG[i] / rSum) +
                Math.abs(smoothB[i] / sSum - smoothRefB[i] / rSum)) *
              220;
          }

          const diff = Math.max(lumaGhostDiff, chromaDiff);
          if (diff > ghostThresh) {
            const alpha = clampVal(1 - Math.exp(-((diff - ghostThresh) / 4.5)), 0, 1);
            ghostAlphas[i] = alpha;
            if (diff > ghostThresh * 1.05) {
              ghostMaskRgba[i * 4] = 245;
              ghostMaskRgba[i * 4 + 1] = 88;
              ghostMaskRgba[i * 4 + 2] = 66;
            }
          }
        }

        rawWeights[f][i] = w;
      }
    }

    // Seam-free de-ghosting: project static reference scene into frame f's exposure where reference is unclipped,
    // or attenuate weight where reference is clipped/crushed.
    if (checkGhost && ghostAlphas) {
      let hasAnyGhost = false;
      for (let i = 0; i < total; i++) {
        if (ghostAlphas[i] > 0.02) {
          hasAnyGhost = true;
          break;
        }
      }
      if (hasAnyGhost) {
        const softAlpha = blurGraySeparable(ghostAlphas, width, height, 1);
        const deghostedRgba = new Uint8ClampedArray(rgba);
        for (let i = 0; i < total; i++) {
          const a = clampVal(Math.max(ghostAlphas[i], softAlpha[i] * 1.45), 0, 1);
          if (a <= 0.02) continue;
          if (refValid[i] && smoothRefLuma[i] > 6 && smoothRefLuma[i] < 240) {
            const idx = i * 4;
            const pr = clampU8(refRgba[idx] * clampedGain);
            const pg = clampU8(refRgba[idx + 1] * clampedGain);
            const pb = clampU8(refRgba[idx + 2] * clampedGain);
            deghostedRgba[idx] = clampU8(rgba[idx] * (1 - a) + pr * a);
            deghostedRgba[idx + 1] = clampU8(rgba[idx + 1] * (1 - a) + pg * a);
            deghostedRgba[idx + 2] = clampU8(rgba[idx + 2] * (1 - a) + pb * a);
            // Match exposure-fusion weight to projected static brick so brightness remains continuous
            const rn = pr / 255;
            const gn = pg / 255;
            const bn = pb / 255;
            const muP = (rn + gn + bn) / 3;
            const weP =
              Math.exp(-0.5 * ((rn - 0.5) / sigma) ** 2) *
                Math.exp(-0.5 * ((gn - 0.5) / sigma) ** 2) *
                Math.exp(-0.5 * ((bn - 0.5) / sigma) ** 2) +
              1e-4;
            const projW =
              Math.pow(0.08, 0.7) *
              Math.pow(0.1, 0.5) *
              (muP < 0.25 ? weP * loReward : weP);
            rawWeights[f][i] = rawWeights[f][i] * (1 - a) + projW * a;
          } else {
            rawWeights[f][i] *= 1 - a;
          }
        }
        workFrames[f] = { ...frames[f], rgba: deghostedRgba };
      }
    }
  }

  // Smooth & normalize weights
  const smoothed = rawWeights.map((buf) => blurGraySeparable(buf, width, height, 2));
  for (let i = 0; i < total; i++) {
    let sum = 0;
    for (let f = 0; f < n; f++) {
      const wf = workFrames[f].validMask[i] ? Math.max(0, smoothed[f][i]) : 0;
      smoothed[f][i] = wf;
      sum += wf;
    }
    if (sum > 1e-6) {
      const inv = 1 / sum;
      for (let f = 0; f < n; f++) smoothed[f][i] *= inv;
    } else if (refValid[i]) {
      smoothed[refIdx][i] = 1;
    }
  }

  const fused = blendFramesLaplacianPyramid(workFrames, smoothed, width, height);

  // Subtle strength / tone balance blend with reference frame
  const mix = clampVal(params.strength / 100, 0.1, 1);
  const balance = clampVal(params.toneBalance / 100, -0.5, 0.5);
  if (mix < 0.99 || Math.abs(balance) > 0.01) {
    const gamma = Math.pow(2, -balance * 0.55);
    for (let i = 0; i < total; i++) {
      if (fused[i * 4 + 3] === 0) continue;
      for (let c = 0; c < 3; c++) {
        let v = refRgba[i * 4 + c] + (fused[i * 4 + c] - refRgba[i * 4 + c]) * mix;
        if (Math.abs(balance) > 0.01) {
          v = Math.pow(clampVal(v / 255, 0, 1), gamma) * 255;
        }
        fused[i * 4 + c] = clampU8(v);
      }
    }
  }

  return { rgba: fused, width, height, ghostMaskRgba, exposureWarning };
}

/* ---------------- 3. Noise Reduction Stacking ---------------- */

export function fuseDenoiseStack(
  frames: AlignedFrameBuffer[],
  width: number,
  height: number,
  referenceIndex: number,
  params: DenoiseFusionParams
): StackFusionOutput {
  if (frames.length === 0) {
    return { rgba: new Uint8ClampedArray(width * height * 4), width, height };
  }
  if (frames.length === 1) {
    return { rgba: new Uint8ClampedArray(frames[0].rgba), width, height };
  }

  const n = frames.length;
  assertStackMemoryBudget(width, height, n, 'denoise');
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  const refIdx = clampVal(referenceIndex, 0, n - 1);
  const valsR = new Float32Array(n);
  const valsG = new Float32Array(n);
  const valsB = new Float32Array(n);

  for (let i = 0; i < total; i++) {
    let k = 0;
    for (let f = 0; f < n; f++) {
      if (!frames[f].validMask[i]) continue;
      const idx = i * 4;
      const r = frames[f].rgba[idx];
      const g = frames[f].rgba[idx + 1];
      const b = frames[f].rgba[idx + 2];
      valsR[k] = r;
      valsG[k] = g;
      valsB[k] = b;
      k++;
    }

    if (k === 0) continue;
    if (k === 1) {
      out[i * 4] = clampU8(valsR[0]);
      out[i * 4 + 1] = clampU8(valsG[0]);
      out[i * 4 + 2] = clampU8(valsB[0]);
      out[i * 4 + 3] = 255;
      continue;
    }

    if (params.method === 'mean') {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let j = 0; j < k; j++) {
        sr += valsR[j];
        sg += valsG[j];
        sb += valsB[j];
      }
      out[i * 4] = clampU8(sr / k);
      out[i * 4 + 1] = clampU8(sg / k);
      out[i * 4 + 2] = clampU8(sb / k);
      out[i * 4 + 3] = 255;
    } else if (params.method === 'median') {
      const rArr = Array.from(valsR.subarray(0, k)).sort((a, b) => a - b);
      const gArr = Array.from(valsG.subarray(0, k)).sort((a, b) => a - b);
      const bArr = Array.from(valsB.subarray(0, k)).sort((a, b) => a - b);
      const mid = Math.floor(k / 2);
      out[i * 4] = clampU8(
        k % 2 === 1 ? rArr[mid] : (rArr[mid - 1] + rArr[mid]) * 0.5
      );
      out[i * 4 + 1] = clampU8(
        k % 2 === 1 ? gArr[mid] : (gArr[mid - 1] + gArr[mid]) * 0.5
      );
      out[i * 4 + 2] = clampU8(
        k % 2 === 1 ? bArr[mid] : (bArr[mid - 1] + bArr[mid]) * 0.5
      );
      out[i * 4 + 3] = 255;
    } else {
      // Robust MAD (Median Absolute Deviation) RGB sigma clipping:
      // immune to single-outlier variance masking in small stacks (e.g. k = 4, threshold = 2.0)
      const rArr = Array.from(valsR.subarray(0, k)).sort((a, b) => a - b);
      const gArr = Array.from(valsG.subarray(0, k)).sort((a, b) => a - b);
      const bArr = Array.from(valsB.subarray(0, k)).sort((a, b) => a - b);
      const mid = Math.floor(k / 2);
      const medR = k % 2 === 1 ? rArr[mid] : (rArr[mid - 1] + rArr[mid]) * 0.5;
      const medG = k % 2 === 1 ? gArr[mid] : (gArr[mid - 1] + gArr[mid]) * 0.5;
      const medB = k % 2 === 1 ? bArr[mid] : (bArr[mid - 1] + bArr[mid]) * 0.5;

      const dists = new Array<number>(k);
      for (let j = 0; j < k; j++) {
        dists[j] =
          Math.hypot(valsR[j] - medR, valsG[j] - medG, valsB[j] - medB) / 1.7320508;
      }
      const sortedDists = [...dists].sort((a, b) => a - b);
      const mad =
        k % 2 === 1
          ? sortedDists[mid]
          : (sortedDists[mid - 1] + sortedDists[mid]) * 0.5;
      const sigma = Math.max(5, 1.4826 * mad);
      const limit = sigma * params.sigmaThreshold;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let kept = 0;
      for (let j = 0; j < k; j++) {
        if (dists[j] <= limit) {
          sr += valsR[j];
          sg += valsG[j];
          sb += valsB[j];
          kept++;
        }
      }
      if (kept === 0) {
        const refBase = i * 4;
        out[refBase] = frames[refIdx].rgba[refBase];
        out[refBase + 1] = frames[refIdx].rgba[refBase + 1];
        out[refBase + 2] = frames[refIdx].rgba[refBase + 2];
        out[refBase + 3] = 255;
      } else {
        let rOut = sr / kept;
        let gOut = sg / kept;
        let bOut = sb / kept;
        if (params.ghostProtection && frames[refIdx].validMask[i]) {
          const refBase = i * 4;
          const refL =
            0.2126 * frames[refIdx].rgba[refBase] +
            0.7152 * frames[refIdx].rgba[refBase + 1] +
            0.0722 * frames[refIdx].rgba[refBase + 2];
          const avgL = 0.2126 * rOut + 0.7152 * gOut + 0.0722 * bOut;
          if (Math.abs(avgL - refL) > 28) {
            const blendRef = clampVal(params.detailProtection / 100, 0.2, 0.9);
            rOut = rOut + (frames[refIdx].rgba[refBase] - rOut) * blendRef;
            gOut = gOut + (frames[refIdx].rgba[refBase + 1] - gOut) * blendRef;
            bOut = bOut + (frames[refIdx].rgba[refBase + 2] - bOut) * blendRef;
          }
        }
        out[i * 4] = clampU8(rOut);
        out[i * 4 + 1] = clampU8(gOut);
        out[i * 4 + 2] = clampU8(bOut);
        out[i * 4 + 3] = 255;
      }
    }
  }

  return { rgba: out, width, height };
}

/* ---------------- 4. Pixel Blend / Star-Trail Stack ---------------- */

export function fusePixelBlend(
  frames: AlignedFrameBuffer[],
  width: number,
  height: number,
  params: PixelBlendParams
): StackFusionOutput {
  if (frames.length === 0) {
    return { rgba: new Uint8ClampedArray(width * height * 4), width, height };
  }
  const total = width * height;
  const n = frames.length;
  assertStackMemoryBudget(width, height, n, 'blend');
  const out = new Uint8ClampedArray(total * 4);
  const op = clampVal(params.opacity, 0.05, 1);

  for (let i = 0; i < total; i++) {
    let validCount = 0;
    let rAcc = 0;
    let gAcc = 0;
    let bAcc = 0;

    if (params.blendMethod === 'max') {
      let maxR = 0;
      let maxG = 0;
      let maxB = 0;
      for (let f = 0; f < n; f++) {
        if (!frames[f].validMask[i]) continue;
        validCount++;
        const idx = i * 4;
        if (frames[f].rgba[idx] > maxR) maxR = frames[f].rgba[idx];
        if (frames[f].rgba[idx + 1] > maxG) maxG = frames[f].rgba[idx + 1];
        if (frames[f].rgba[idx + 2] > maxB) maxB = frames[f].rgba[idx + 2];
      }
      rAcc = maxR;
      gAcc = maxG;
      bAcc = maxB;
    } else if (params.blendMethod === 'screen') {
      let prodR = 1;
      let prodG = 1;
      let prodB = 1;
      for (let f = 0; f < n; f++) {
        if (!frames[f].validMask[i]) continue;
        validCount++;
        const idx = i * 4;
        prodR *= 1 - frames[f].rgba[idx] / 255;
        prodG *= 1 - frames[f].rgba[idx + 1] / 255;
        prodB *= 1 - frames[f].rgba[idx + 2] / 255;
      }
      rAcc = (1 - prodR) * 255;
      gAcc = (1 - prodG) * 255;
      bAcc = (1 - prodB) * 255;
    } else {
      for (let f = 0; f < n; f++) {
        if (!frames[f].validMask[i]) continue;
        validCount++;
        const idx = i * 4;
        rAcc += frames[f].rgba[idx];
        gAcc += frames[f].rgba[idx + 1];
        bAcc += frames[f].rgba[idx + 2];
      }
      if (validCount > 0) {
        rAcc /= validCount;
        gAcc /= validCount;
        bAcc /= validCount;
      }
    }

    if (validCount === 0) continue;
    const baseIdx = i * 4;
    if (op < 0.99 && frames[0].validMask[i]) {
      rAcc = frames[0].rgba[baseIdx] + (rAcc - frames[0].rgba[baseIdx]) * op;
      gAcc = frames[0].rgba[baseIdx + 1] + (gAcc - frames[0].rgba[baseIdx + 1]) * op;
      bAcc = frames[0].rgba[baseIdx + 2] + (bAcc - frames[0].rgba[baseIdx + 2]) * op;
    }
    out[baseIdx] = clampU8(rAcc);
    out[baseIdx + 1] = clampU8(gAcc);
    out[baseIdx + 2] = clampU8(bAcc);
    out[baseIdx + 3] = 255;
  }

  return { rgba: out, width, height };
}

/* ---------------- Alignment Overlay Diagnostic Renderer ---------------- */

export function renderAlignmentOverlayPreview(
  refRgba: Uint8ClampedArray,
  warpedRgba: Uint8ClampedArray,
  validMask: Uint8Array,
  width: number,
  height: number
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const rL =
      0.299 * refRgba[idx] + 0.587 * refRgba[idx + 1] + 0.114 * refRgba[idx + 2];
    if (!validMask[i]) {
      out[idx] = clampU8(rL * 0.4);
      out[idx + 1] = 24;
      out[idx + 2] = 36;
      out[idx + 3] = 255;
    } else {
      const wL =
        0.299 * warpedRgba[idx] +
        0.587 * warpedRgba[idx + 1] +
        0.114 * warpedRgba[idx + 2];
      // Classic CV Green-Magenta alignment check (identical aligned regions look neutral gray!)
      out[idx] = clampU8(wL);
      out[idx + 1] = clampU8(rL);
      out[idx + 2] = clampU8(wL);
      out[idx + 3] = 255;
    }
  }
  return out;
}

export type StackSampleSequenceInput = StackPixelFrame[];

export interface StackTileParams {
  mode: 'focus' | 'hdr' | 'denoise' | 'blend';
  focusParams: FocusFusionParams;
  hdrParams: HdrFusionParams;
  denoiseParams: DenoiseFusionParams;
  blendParams: PixelBlendParams;
}

export function computeSafeStackTileHeight(
  roiWidth: number,
  roiHeight: number,
  frameCount: number,
  mode: 'focus' | 'hdr' | 'denoise' | 'blend',
  maxWorkingBytes = Math.floor(MAX_STACK_MEMORY_BYTES * 0.48)
): number {
  const safeW = Math.max(1, Math.round(roiWidth));
  const safeH = Math.max(1, Math.round(roiHeight));
  const n = Math.max(1, Math.round(frameCount));
  const perPixel = mode === 'focus' || mode === 'hdr' ? n * 44 + 32 : n * 4 + 20;
  const maxRows = Math.max(32, Math.floor(maxWorkingBytes / Math.max(1, safeW * perPixel)));
  return Math.min(safeH, Math.max(64, maxRows));
}

export function assertStackOutputMemoryBudget(outW: number, outH: number): void {
  const outBytes = Math.max(0, Math.round(outW)) * Math.max(0, Math.round(outH)) * 4;
  if (outBytes > MAX_STACK_MEMORY_BYTES) {
    const outMb = Math.round(outBytes / (1024 * 1024));
    throw new RangeError(
      `输出图像预计缓冲区约 ${outMb} MB，超过单图安全上限 512 MB。请裁剪输出区域或降低输入分辨率。`
    );
  }
}

export function fuseAlignedTile(
  frames: AlignedFrameBuffer[],
  width: number,
  height: number,
  referenceIndex: number,
  params: StackTileParams
): StackFusionOutput {
  if (params.mode === 'focus') {
    return fuseFocusStack(frames, width, height, params.focusParams);
  }
  if (params.mode === 'hdr') {
    return fuseHdrExposure(frames, width, height, referenceIndex, params.hdrParams);
  }
  if (params.mode === 'denoise') {
    return fuseDenoiseStack(frames, width, height, referenceIndex, params.denoiseParams);
  }
  return fusePixelBlend(frames, width, height, params.blendParams);
}

export async function fuseStackTiled(options: {
  fullWidth: number;
  fullHeight: number;
  cropRect: CropRect;
  frameCount: number;
  referenceIndex: number;
  params: StackTileParams;
  fetchTileFrames?: (
    extX: number,
    extY: number,
    extW: number,
    extH: number
  ) => Promise<AlignedFrameBuffer[]>;
  fuseTile?: (
    frames: AlignedFrameBuffer[],
    width: number,
    height: number,
    referenceIndex: number,
    params: StackTileParams
  ) => Promise<StackFusionOutput>;
  processTile?: (
    extX: number,
    extY: number,
    extW: number,
    extH: number
  ) => Promise<StackFusionOutput>;
  onProgress?: (fraction: number) => void;
}): Promise<{ rgba: Uint8ClampedArray; width: number; height: number; exposureWarning?: string }> {
  const cropX = clampVal(Math.round(options.cropRect.x), 0, Math.max(0, options.fullWidth - 1));
  const cropY = clampVal(Math.round(options.cropRect.y), 0, Math.max(0, options.fullHeight - 1));
  const cropW = clampVal(Math.round(options.cropRect.width), 1, options.fullWidth - cropX);
  const cropH = clampVal(Math.round(options.cropRect.height), 1, options.fullHeight - cropY);

  assertStackOutputMemoryBudget(cropW, cropH);

  const runTileFuse =
    options.fuseTile ??
    (async (frames, w, h, refIdx, p) => fuseAlignedTile(frames, w, h, refIdx, p));

  const needsHalo = options.params.mode === 'focus' || options.params.mode === 'hdr';
  const tileBodyH = computeSafeStackTileHeight(
    cropW,
    cropH,
    options.frameCount,
    options.params.mode
  );
  const isSingleTile = tileBodyH >= cropH;
  const halo = isSingleTile || !needsHalo ? 0 : 24;

  const outRgba = new Uint8ClampedArray(cropW * cropH * 4);
  let exposureWarning: string | undefined;

  for (let localY = 0; localY < cropH; localY += tileBodyH) {
    const bandH = Math.min(tileBodyH, cropH - localY);
    const absY = cropY + localY;
    const extX0 = Math.max(0, cropX - halo);
    const extY0 = Math.max(0, absY - halo);
    const extX1 = Math.min(options.fullWidth, cropX + cropW + halo);
    const extY1 = Math.min(options.fullHeight, absY + bandH + halo);
    const extW = extX1 - extX0;
    const extH = extY1 - extY0;

    let fusedTile: StackFusionOutput;
    if (options.processTile) {
      fusedTile = await options.processTile(extX0, extY0, extW, extH);
    } else if (options.fetchTileFrames) {
      const tileFrames = await options.fetchTileFrames(extX0, extY0, extW, extH);
      fusedTile = await runTileFuse(
        tileFrames,
        extW,
        extH,
        options.referenceIndex,
        options.params
      );
    } else {
      throw new Error('fuseStackTiled 缺少 processTile 或 fetchTileFrames 回调');
    }
    if (fusedTile.exposureWarning && !exposureWarning) {
      exposureWarning = fusedTile.exposureWarning;
    }

    const innerX = cropX - extX0;
    const innerY = absY - extY0;
    for (let row = 0; row < bandH; row++) {
      const srcOffset = ((innerY + row) * extW + innerX) * 4;
      const dstOffset = ((localY + row) * cropW) * 4;
      outRgba.set(fusedTile.rgba.subarray(srcOffset, srcOffset + cropW * 4), dstOffset);
    }

    options.onProgress?.(Math.min(1, (localY + bandH) / Math.max(1, cropH)));
  }

  return { rgba: outRgba, width: cropW, height: cropH, exposureWarning };
}

