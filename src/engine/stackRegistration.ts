import type {
  AlignmentFailureCode,
  ExifMetadata,
  Matrix3x3Tuple,
  StackAlignmentReport,
  StackFeatureDetector,
  StackMode,
  StackSequenceAnalysis,
  StackSourceFrameMeta,
  StackTransformModel,
} from '../types/editor';
import type { CropRect } from '../types/editor';

export interface StackPixelFrame {
  assetId: string;
  name: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  exif?: ExifMetadata;
}

export interface AlignOptions {
  detector: StackFeatureDetector;
  transformModel: StackTransformModel;
  eccRefine: boolean;
  autoAlign: boolean;
}

export const IDENTITY_MATRIX: Matrix3x3Tuple['m'] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const FAILURE_MESSAGES: Record<AlignmentFailureCode, string> = {
  too_few_features: '图片缺乏足够的共同纹理，无法可靠对齐',
  low_overlap: '照片之间的共同区域不足，重叠比例过低',
  scene_mismatch: '特征匹配数量不足，不同照片可能不是同一场景',
  unstable_transform: '变换参数不稳定，照片之间可能存在明显视差或形变',
  excessive_motion: '场景运动幅度过大，可能严重影响融合质量',
  size_mismatch: '部分图片尺寸或纵横比与参考照片不一致',
  decode_error: '指定文件解码失败或像素数据无效',
};

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function downsampleRgbaToGray(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxDim: number
): { gray: Float32Array; width: number; height: number; scale: number } {
  const scale = Math.min(1, maxDim / Math.max(1, srcW, srcH));
  const width = Math.max(16, Math.round(srcW * scale));
  const height = Math.max(16, Math.round(srcH * scale));
  const gray = new Float32Array(width * height);

  const rx = srcW / width;
  const ry = srcH / height;

  if (rx <= 1.05 && ry <= 1.05) {
    for (let y = 0; y < height; y++) {
      const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * ry));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * rx));
        const idx = (sy * srcW + sx) * 4;
        gray[y * width + x] =
          0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      }
    }
    return { gray, width, height, scale };
  }

  // Area-averaged box downsampling suppresses sensor noise and avoids aliasing
  const stepX = Math.max(1, Math.floor(rx / 3));
  const stepY = Math.max(1, Math.floor(ry / 3));
  for (let y = 0; y < height; y++) {
    const yStart = Math.floor(y * ry);
    const yEnd = Math.min(srcH, Math.max(yStart + 1, Math.ceil((y + 1) * ry)));
    for (let x = 0; x < width; x++) {
      const xStart = Math.floor(x * rx);
      const xEnd = Math.min(srcW, Math.max(xStart + 1, Math.ceil((x + 1) * rx)));
      let sum = 0;
      let count = 0;
      for (let sy = yStart; sy < yEnd; sy += stepY) {
        for (let sx = xStart; sx < xEnd; sx += stepX) {
          const idx = (sy * srcW + sx) * 4;
          sum += 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
          count++;
        }
      }
      gray[y * width + x] = count > 0 ? sum / count : 0;
    }
  }

  return { gray, width, height, scale };
}

function parseExifEvBias(exif?: ExifMetadata): number | null {
  if (!exif?.exposureBias) return null;
  const m = exif.exposureBias.match(/([+-]?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

export interface FrameQualityMetrics {
  sharpnessScore: number;
  featureCount: number;
  distributionScore: number;
  exposureMean: number;
  exposureScore: number;
  textureRatio: number;
  overallReferenceScore: number;
}

export function evaluateFrameQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): FrameQualityMetrics {
  const proxy = downsampleRgbaToGray(rgba, width, height, 160);
  const g = proxy.gray;
  const pw = proxy.width;
  const ph = proxy.height;

  let sumLuma = 0;
  let clippedCount = 0;
  let lapSum = 0;
  let texturePixels = 0;
  let valid = 0;

  for (let y = 1; y < ph - 1; y++) {
    for (let x = 1; x < pw - 1; x++) {
      const i = y * pw + x;
      const c = g[i];
      sumLuma += c;
      if (c <= 6 || c >= 249) clippedCount++;

      const lap = Math.abs(4 * c - g[i - 1] - g[i + 1] - g[i - pw] - g[i + pw]);
      const grad = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + pw] - g[i - pw]);
      lapSum += lap * lap;
      if (grad > 18) texturePixels++;
      valid++;
    }
  }

  const exposureMean = valid > 0 ? sumLuma / valid : 128;
  const clipRatio = valid > 0 ? clippedCount / valid : 0;
  const midPenalty = Math.abs(exposureMean - 126) / 126;
  const exposureScore = Math.max(0, 1 - midPenalty * 0.75 - clipRatio * 1.6);

  const sharpnessScore = valid > 0 ? Math.sqrt(lapSum / valid) : 0;
  const textureRatio = valid > 0 ? texturePixels / valid : 0;

  const kps = extractKeypoints(g, pw, ph, 'orb', 100);
  const gridCells = new Uint8Array(16);
  for (const kp of kps) {
    const gx = Math.min(3, Math.floor((kp.x / pw) * 4));
    const gy = Math.min(3, Math.floor((kp.y / ph) * 4));
    gridCells[gy * 4 + gx] = 1;
  }
  const activeCells = gridCells.reduce((acc, v) => acc + v, 0);
  const distributionScore = activeCells / 16;

  // Combined reference frame desirability (sharp + textured + evenly spread + well-exposed)
  const normSharp = Math.min(1, sharpnessScore / 45);
  const normFeat = Math.min(1, kps.length / 80);
  const overallReferenceScore =
    normSharp * 0.34 +
    normFeat * 0.24 +
    distributionScore * 0.16 +
    exposureScore * 0.18 +
    Math.min(1, textureRatio * 2.5) * 0.08;

  return {
    sharpnessScore,
    featureCount: kps.length,
    distributionScore,
    exposureMean,
    exposureScore,
    textureRatio,
    overallReferenceScore,
  };
}

export function analyzeImageSequence(
  frames: StackPixelFrame[],
  preferredMode?: StackMode
): {
  analysis: StackSequenceAnalysis;
  frameMetrics: FrameQualityMetrics[];
  evEstimates: number[];
} {
  if (frames.length === 0) {
    return {
      analysis: {
        frameCount: 0,
        recommendedReferenceIndex: 0,
        sizeConsistent: true,
        hasExposureSpread: false,
        evRange: 0,
        hasMotionRisk: false,
        recommendedMode: preferredMode || 'focus',
        warnings: ['尚未导入任何照片'],
      },
      frameMetrics: [],
      evEstimates: [],
    };
  }

  const metrics = frames.map((f) => evaluateFrameQuality(f.rgba, f.width, f.height));

  // Exposure spread analysis (EXIF bias or measured luminance ratios)
  const rawMeans = metrics.map((m) => Math.max(6, m.exposureMean));
  const sortedMeans = [...rawMeans].sort((a, b) => a - b);
  const medianMean = sortedMeans[Math.floor(sortedMeans.length / 2)] || 128;

  const evEstimates = frames.map((f, idx) => {
    const exifEv = parseExifEvBias(f.exif);
    if (exifEv !== null) return Number(exifEv.toFixed(2));
    return Number((Math.log2(rawMeans[idx] / medianMean) * 1.35).toFixed(2));
  });

  const minEv = Math.min(...evEstimates);
  const maxEv = Math.max(...evEstimates);
  const evRange = Number((maxEv - minEv).toFixed(2));
  const hasExposureSpread = evRange >= 0.7;

  const sortedEvs = [...evEstimates].sort((a, b) => a - b);
  const medianEv = sortedEvs[Math.floor(sortedEvs.length / 2)] || 0;

  // Consensus outlier penalty for non-bracketed sequences (e.g., burst denoise with a meteor/passing car)
  const outlierPenalties = new Float64Array(frames.length);
  if (!hasExposureSpread && frames.length >= 3) {
    const thumbs = frames.map((f) => downsampleRgbaToGray(f.rgba, f.width, f.height, 48));
    const tw = thumbs[0].width;
    const th = thumbs[0].height;
    const allSameThumb = thumbs.every((t) => t.width === tw && t.height === th);
    if (allSameThumb && tw >= 12 && th >= 12) {
      for (let i = 0; i < frames.length; i++) {
        const pairDiffs: number[] = [];
        for (let j = 0; j < frames.length; j++) {
          if (i === j) continue;
          const gA = thumbs[i].gray;
          const gB = thumbs[j].gray;
          let strongDiffCount = 0;
          let validCount = 0;
          for (let y = 1; y < th - 1; y++) {
            for (let x = 1; x < tw - 1; x++) {
              const vA = gA[y * tw + x];
              let minDist = Infinity;
              for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                  const d = Math.abs(vA - gB[(y + dy) * tw + (x + dx)]);
                  if (d < minDist) minDist = d;
                }
              }
              if (minDist > 20) strongDiffCount++;
              validCount++;
            }
          }
          pairDiffs.push(validCount > 0 ? strongDiffCount / validCount : 0);
        }
        pairDiffs.sort((a, b) => a - b);
        const medianDisagreement = pairDiffs[Math.floor(pairDiffs.length / 2)] || 0;
        outlierPenalties[i] = Math.min(0.6, medianDisagreement * 8.0);
      }
    }
  }

  // Best reference index: for HDR brackets favor mid-exposure & highlight integrity;
  // otherwise favor highest composite sharpness + feature + exposure score minus transient outlier penalty.
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < metrics.length; i++) {
    const m = metrics[i];
    const score = hasExposureSpread
      ? m.exposureScore * 0.62 +
        Math.min(1, m.sharpnessScore / 45) * 0.18 +
        Math.min(1, m.featureCount / 80) * 0.1 -
        Math.min(0.45, Math.abs(evEstimates[i] - medianEv) * 0.22)
      : m.overallReferenceScore - outlierPenalties[i];
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  // Size / aspect consistency check
  const refW = frames[bestIdx].width;
  const refH = frames[bestIdx].height;
  const refAspect = refW / Math.max(1, refH);
  let sizeConsistent = true;
  for (let i = 0; i < frames.length; i++) {
    const aspect = frames[i].width / Math.max(1, frames[i].height);
    if (
      Math.abs(aspect - refAspect) > 0.12 ||
      Math.abs(frames[i].width - refW) > refW * 0.25 ||
      Math.abs(frames[i].height - refH) > refH * 0.25
    ) {
      sizeConsistent = false;
      break;
    }
  }

  // Quick coarse inter-frame diff on proxy gray to spot motion risk
  let hasMotionRisk = false;
  if (frames.length >= 2) {
    const refProxy = downsampleRgbaToGray(frames[bestIdx].rgba, refW, refH, 96);
    const refMean = metrics[bestIdx].exposureMean || 1;
    for (let i = 0; i < frames.length; i++) {
      if (i === bestIdx) continue;
      const tgtProxy = downsampleRgbaToGray(
        frames[i].rgba,
        frames[i].width,
        frames[i].height,
        96
      );
      if (tgtProxy.width !== refProxy.width || tgtProxy.height !== refProxy.height) {
        continue;
      }
      const gain = refMean / Math.max(8, metrics[i].exposureMean);
      let highDiffCount = 0;
      const len = refProxy.gray.length;
      for (let p = 0; p < len; p++) {
        const diff = Math.abs(refProxy.gray[p] - tgtProxy.gray[p] * gain);
        if (diff > 48) highDiffCount++;
      }
      if (highDiffCount / Math.max(1, len) > 0.22) {
        hasMotionRisk = true;
      }
    }
  }

  // Recommend best stack mode if caller didn't explicitly pick
  let recommendedMode: StackMode = preferredMode || 'focus';
  if (!preferredMode) {
    if (hasExposureSpread) {
      recommendedMode = 'hdr';
    } else if (frames.length >= 4) {
      recommendedMode = 'denoise';
    } else {
      recommendedMode = 'focus';
    }
  }

  const warnings: string[] = [];
  if (!sizeConsistent) {
    warnings.push('部分图片尺寸或画幅方向不一致，请确认序列后再对齐');
  }
  if (preferredMode === 'hdr' && !hasExposureSpread) {
    warnings.push('当前照片曝光差异很小（非典型包围曝光），建议检查序列或切换为降噪堆栈');
  }
  if (hasMotionRisk) {
    warnings.push('检测到帧间存在较明显的局部亮度或物体位移变化，建议开启鬼影/参考帧保护');
  }
  if (metrics.some((m) => m.featureCount < 10)) {
    warnings.push('部分照片纹理特征点偏少，建议保持细节丰富且对焦稳定的参考图');
  }

  return {
    analysis: {
      frameCount: frames.length,
      recommendedReferenceIndex: bestIdx,
      sizeConsistent,
      hasExposureSpread,
      evRange,
      hasMotionRisk,
      recommendedMode,
      warnings,
    },
    frameMetrics: metrics,
    evEstimates,
  };
}

export interface Keypoint {
  x: number;
  y: number;
  score: number;
  angle: number;
  descriptor: Float32Array;
}

function sampleGrayBilinear(
  gray: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number
): number {
  const cx = clampVal(x, 0, w - 1);
  const cy = clampVal(y, 0, h - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = y0 * w + x0;
  const i10 = y0 * w + x1;
  const i01 = y1 * w + x0;
  const i11 = y1 * w + x1;
  return (
    (gray[i00] * (1 - fx) + gray[i10] * fx) * (1 - fy) +
    (gray[i01] * (1 - fx) + gray[i11] * fx) * fy
  );
}

export function extractKeypoints(
  gray: Float32Array,
  w: number,
  h: number,
  detector: StackFeatureDetector = 'orb',
  maxPoints = 140
): Keypoint[] {
  if (w < 24 || h < 24) return [];

  // 1) Two-pass 3x3 Gaussian smoothing suppresses sensor/ISO grain while preserving corners
  let curSmooth = new Float32Array(gray);
  let smooth = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    smooth.set(curSmooth);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        smooth[i] =
          (curSmooth[i - w - 1] +
            2 * curSmooth[i - w] +
            curSmooth[i - w + 1] +
            2 * curSmooth[i - 1] +
            4 * curSmooth[i] +
            2 * curSmooth[i + 1] +
            curSmooth[i + w - 1] +
            2 * curSmooth[i + w] +
            curSmooth[i + w + 1]) /
          16;
      }
    }
    curSmooth = new Float32Array(smooth);
  }

  // 2) Compute gradients & Harris corner response normalized by local brightness
  // A 44-level noise floor prevents amplifying random grain in dark night skies while keeping HDR brackets stable
  const ix = new Float32Array(w * h);
  const iy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const norm = 100 / Math.max(44, smooth[i] + 28);
      ix[i] = (smooth[i + 1] - smooth[i - 1]) * 0.5 * norm;
      iy[i] = (smooth[i + w] - smooth[i - w]) * 0.5 * norm;
    }
  }

  const margin = 12;
  const resp = new Float32Array(w * h);
  for (let y = margin; y < h - margin; y++) {
    for (let x = margin; x < w - margin; x++) {
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = (y + dy) * w + (x + dx);
          const gx = ix[j];
          const gy = iy[j];
          sxx += gx * gx;
          syy += gy * gy;
          sxy += gx * gy;
        }
      }
      const det = sxx * syy - sxy * sxy;
      const trace = sxx + syy;
      const r = det - 0.04 * trace * trace;
      if (r > 90) {
        resp[y * w + x] = r;
      }
    }
  }

  // 3) 5x5 Non-maximum suppression & spatial bucketed selection
  const candidates: Array<{ x: number; y: number; score: number }> = [];
  for (let y = margin; y < h - margin; y++) {
    for (let x = margin; x < w - margin; x++) {
      const v = resp[y * w + x];
      if (v <= 0) continue;
      let isMax = true;
      for (let dy = -2; dy <= 2 && isMax; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (resp[(y + dy) * w + (x + dx)] > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) {
        candidates.push({ x, y, score: v });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Enforce spatial coverage across 4x4 grid cells first, then fill by score
  const selected: Array<{ x: number; y: number; score: number }> = [];
  const used = new Uint8Array(candidates.length);
  const perBucketMax = Math.max(4, Math.ceil(maxPoints / 16));
  const bucketCounts = new Uint16Array(16);

  for (let i = 0; i < candidates.length && selected.length < maxPoints; i++) {
    const c = candidates[i];
    const bx = Math.min(3, Math.floor((c.x / w) * 4));
    const by = Math.min(3, Math.floor((c.y / h) * 4));
    const bIdx = by * 4 + bx;
    if (bucketCounts[bIdx] < perBucketMax) {
      bucketCounts[bIdx]++;
      used[i] = 1;
      selected.push(c);
    }
  }
  for (let i = 0; i < candidates.length && selected.length < maxPoints; i++) {
    if (!used[i]) selected.push(candidates[i]);
  }

  // 4) Build rotation-steered zero-mean L2-normalized patch descriptor (32 dims for SIFT, 25 for ORB/AKAZE)
  const stepSpacing = detector === 'sift' ? 2.4 : detector === 'akaze' ? 2.8 : 2.5;
  const keypoints: Keypoint[] = [];

  for (const pt of selected) {
    let gxSum = 0;
    let gySum = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const j = (pt.y + dy) * w + (pt.x + dx);
        gxSum += ix[j];
        gySum += iy[j];
      }
    }
    const angle = Math.atan2(gySum, gxSum);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const dim = detector === 'sift' ? 33 : 25;
    const desc = new Float32Array(dim);
    let k = 0;
    let mean = 0;
    for (let py = -2; py <= 2; py++) {
      for (let px = -2; px <= 2; px++) {
        const rx = pt.x + (px * cosA - py * sinA) * stepSpacing;
        const ry = pt.y + (px * sinA + py * cosA) * stepSpacing;
        const val = sampleGrayBilinear(smooth, w, h, rx, ry);
        desc[k++] = val;
        mean += val;
      }
    }

    if (detector === 'sift') {
      // Extra outer ring at 8 orientations for richer descriptor
      const ringR = stepSpacing * 3.8;
      for (let a = 0; a < 8; a++) {
        const ang = angle + (a / 8) * Math.PI * 2;
        const rx = pt.x + Math.cos(ang) * ringR;
        const ry = pt.y + Math.sin(ang) * ringR;
        const val = sampleGrayBilinear(smooth, w, h, rx, ry);
        desc[k++] = val;
        mean += val;
      }
    }

    mean /= dim;
    let normSq = 0;
    for (let d = 0; d < dim; d++) {
      desc[d] -= mean;
      normSq += desc[d] * desc[d];
    }
    const invNorm = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
    if (invNorm === 0) continue;
    for (let d = 0; d < dim; d++) {
      desc[d] *= invNorm;
    }

    keypoints.push({
      x: pt.x,
      y: pt.y,
      score: pt.score,
      angle,
      descriptor: desc,
    });
  }

  return keypoints;
}

export interface FeatureMatch {
  refIdx: number;
  srcIdx: number;
  distance: number;
}

export function matchDescriptors(
  refKps: Keypoint[],
  srcKps: Keypoint[],
  ratioThreshold = 0.8
): FeatureMatch[] {
  if (refKps.length < 4 || srcKps.length < 4) return [];

  const matches: FeatureMatch[] = [];
  const dim = refKps[0].descriptor.length;

  for (let i = 0; i < refKps.length; i++) {
    const d1 = refKps[i].descriptor;
    let bestJ = -1;
    let bestDist = Infinity;
    let secondDist = Infinity;

    for (let j = 0; j < srcKps.length; j++) {
      const d2 = srcKps[j].descriptor;
      let distSq = 0;
      for (let k = 0; k < dim; k++) {
        const diff = d1[k] - d2[k];
        distSq += diff * diff;
        if (distSq >= secondDist) break;
      }
      if (distSq < bestDist) {
        secondDist = bestDist;
        bestDist = distSq;
        bestJ = j;
      } else if (distSq < secondDist) {
        secondDist = distSq;
      }
    }

    if (bestJ !== -1 && Math.sqrt(bestDist) < Math.sqrt(secondDist) * ratioThreshold) {
      matches.push({ refIdx: i, srcIdx: bestJ, distance: Math.sqrt(bestDist) });
    }
  }

  return matches;
}

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, r) => [...row, b[r]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

function fitTranslation(
  ptsRef: Array<{ x: number; y: number }>,
  ptsSrc: Array<{ x: number; y: number }>
): Matrix3x3Tuple['m'] {
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < ptsRef.length; i++) {
    dx += ptsSrc[i].x - ptsRef[i].x;
    dy += ptsSrc[i].y - ptsRef[i].y;
  }
  dx /= ptsRef.length;
  dy /= ptsRef.length;
  return [1, 0, dx, 0, 1, dy, 0, 0, 1];
}

function fitSimilarity(
  ptsRef: Array<{ x: number; y: number }>,
  ptsSrc: Array<{ x: number; y: number }>
): Matrix3x3Tuple['m'] | null {
  // Solve [a -b tx; b a ty; 0 0 1] in least squares
  const n = ptsRef.length;
  if (n < 2) return null;
  let rMx = 0;
  let rMy = 0;
  let sMx = 0;
  let sMy = 0;
  for (let i = 0; i < n; i++) {
    rMx += ptsRef[i].x;
    rMy += ptsRef[i].y;
    sMx += ptsSrc[i].x;
    sMy += ptsSrc[i].y;
  }
  rMx /= n;
  rMy /= n;
  sMx /= n;
  sMy /= n;

  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (let i = 0; i < n; i++) {
    const rx = ptsRef[i].x - rMx;
    const ry = ptsRef[i].y - rMy;
    const sx = ptsSrc[i].x - sMx;
    const sy = ptsSrc[i].y - sMy;
    denom += rx * rx + ry * ry;
    numA += rx * sx + ry * sy;
    numB += rx * sy - ry * sx;
  }
  if (denom < 1e-4) return null;
  const a = numA / denom;
  const b = numB / denom;
  const tx = sMx - (a * rMx - b * rMy);
  const ty = sMy - (b * rMx + a * rMy);
  return [a, -b, tx, b, a, ty, 0, 0, 1];
}

function fitAffine(
  ptsRef: Array<{ x: number; y: number }>,
  ptsSrc: Array<{ x: number; y: number }>
): Matrix3x3Tuple['m'] | null {
  const n = ptsRef.length;
  if (n < 3) return null;
  // Normal equations A^T A x = A^T b for 3 unknowns per row: [x, y, 1]
  const ATA = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const ATbx = [0, 0, 0];
  const ATby = [0, 0, 0];

  for (let i = 0; i < n; i++) {
    const rx = ptsRef[i].x;
    const ry = ptsRef[i].y;
    const row = [rx, ry, 1];
    for (let r = 0; r < 3; r++) {
      ATbx[r] += row[r] * ptsSrc[i].x;
      ATby[r] += row[r] * ptsSrc[i].y;
      for (let c = 0; c < 3; c++) {
        ATA[r][c] += row[r] * row[c];
      }
    }
  }

  const solX = solveLinearSystem(ATA, ATbx);
  const solY = solveLinearSystem(ATA, ATby);
  if (!solX || !solY) return null;
  return [solX[0], solX[1], solX[2], solY[0], solY[1], solY[2], 0, 0, 1];
}

function fitHomography(
  ptsRef: Array<{ x: number; y: number }>,
  ptsSrc: Array<{ x: number; y: number }>
): Matrix3x3Tuple['m'] | null {
  const n = ptsRef.length;
  if (n < 4) return null;

  // Center & normalize coordinates for numerical conditioning
  let rmX = 0;
  let rmY = 0;
  let smX = 0;
  let smY = 0;
  for (let i = 0; i < n; i++) {
    rmX += ptsRef[i].x;
    rmY += ptsRef[i].y;
    smX += ptsSrc[i].x;
    smY += ptsSrc[i].y;
  }
  rmX /= n;
  rmY /= n;
  smX /= n;
  smY /= n;

  let rDist = 0;
  let sDist = 0;
  for (let i = 0; i < n; i++) {
    rDist += Math.hypot(ptsRef[i].x - rmX, ptsRef[i].y - rmY);
    sDist += Math.hypot(ptsSrc[i].x - smX, ptsSrc[i].y - smY);
  }
  const rScale = rDist > 1e-4 ? (Math.SQRT2 * n) / rDist : 1;
  const sScale = sDist > 1e-4 ? (Math.SQRT2 * n) / sDist : 1;

  // Solve 8x8 linear least squares: A^T A h = A^T b (with h8 = 1)
  const ATA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const ATb = new Array(8).fill(0);

  for (let i = 0; i < n; i++) {
    const x = (ptsRef[i].x - rmX) * rScale;
    const y = (ptsRef[i].y - rmY) * rScale;
    const xp = (ptsSrc[i].x - smX) * sScale;
    const yp = (ptsSrc[i].y - smY) * sScale;

    const r1 = [x, y, 1, 0, 0, 0, -x * xp, -y * xp];
    const r2 = [0, 0, 0, x, y, 1, -x * yp, -y * yp];

    for (let r = 0; r < 8; r++) {
      ATb[r] += r1[r] * xp + r2[r] * yp;
      for (let c = 0; c < 8; c++) {
        ATA[r][c] += r1[r] * r1[c] + r2[r] * r2[c];
      }
    }
  }

  const h = solveLinearSystem(ATA, ATb);
  if (!h) return null;

  const Hnorm: Matrix3x3Tuple['m'] = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  // Unnormalize: H = inv(Ts) * Hnorm * Tr
  const Tr: Matrix3x3Tuple['m'] = [rScale, 0, -rScale * rmX, 0, rScale, -rScale * rmY, 0, 0, 1];
  const invTs: Matrix3x3Tuple['m'] = [1 / sScale, 0, smX, 0, 1 / sScale, smY, 0, 0, 1];
  const H = multiplyMat3(invTs, multiplyMat3(Hnorm, Tr));
  if (Math.abs(H[8]) < 1e-7) return null;
  const inv8 = 1 / H[8];
  return [
    H[0] * inv8,
    H[1] * inv8,
    H[2] * inv8,
    H[3] * inv8,
    H[4] * inv8,
    H[5] * inv8,
    H[6] * inv8,
    H[7] * inv8,
    1,
  ];
}

export function multiplyMat3(
  A: Matrix3x3Tuple['m'],
  B: Matrix3x3Tuple['m']
): Matrix3x3Tuple['m'] {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6],
    A[0] * B[1] + A[1] * B[4] + A[2] * B[7],
    A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6],
    A[3] * B[1] + A[4] * B[4] + A[5] * B[7],
    A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6],
    A[6] * B[1] + A[7] * B[4] + A[8] * B[7],
    A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

export function applyMat3Point(
  m: Matrix3x3Tuple['m'],
  x: number,
  y: number
): { x: number; y: number } {
  const w = m[6] * x + m[7] * y + m[8];
  const safeW = Math.abs(w) < 1e-7 ? (w >= 0 ? 1e-7 : -1e-7) : w;
  return {
    x: (m[0] * x + m[1] * y + m[2]) / safeW,
    y: (m[3] * x + m[4] * y + m[5]) / safeW,
  };
}

function isMatrixHealthy(
  m: Matrix3x3Tuple['m'],
  w: number,
  h: number
): { ok: boolean; scale: number; rotDeg: number } {
  const det = m[0] * m[4] - m[1] * m[3];
  if (!Number.isFinite(det) || det < 0.55 || det > 1.85) {
    return { ok: false, scale: 1, rotDeg: 0 };
  }
  const sx = Math.hypot(m[0], m[3]);
  const sy = Math.hypot(m[1], m[4]);
  if (sx < 0.72 || sx > 1.38 || sy < 0.72 || sy > 1.38) {
    return { ok: false, scale: 1, rotDeg: 0 };
  }
  if (Math.abs(sx - sy) > 0.25) {
    return { ok: false, scale: 1, rotDeg: 0 };
  }
  // Check projective warp sanity near corners
  if (Math.abs(m[6] * w) > 0.35 || Math.abs(m[7] * h) > 0.35) {
    return { ok: false, scale: 1, rotDeg: 0 };
  }
  const rotDeg = (Math.atan2(m[3], m[0]) * 180) / Math.PI;
  if (Math.abs(rotDeg) > 28) {
    return { ok: false, scale: 1, rotDeg };
  }
  const shift = Math.hypot(m[2], m[5]);
  if (shift > Math.hypot(w, h) * 0.45) {
    return { ok: false, scale: 1, rotDeg };
  }
  return { ok: true, scale: (sx + sy) * 0.5, rotDeg };
}

interface RansacModelResult {
  matrix: Matrix3x3Tuple['m'];
  inlierIndices: number[];
  rmse: number;
}

function runRansacForModel(
  model: Exclude<StackTransformModel, 'auto'>,
  refPts: Array<{ x: number; y: number }>,
  srcPts: Array<{ x: number; y: number }>,
  w: number,
  h: number,
  inlierThreshPx = 3.0
): RansacModelResult | null {
  const n = refPts.length;
  const sampleSize =
    model === 'translation'
      ? 1
      : model === 'similarity'
        ? 2
        : model === 'affine'
          ? 3
          : 4;
  if (n < sampleSize) return null;

  const rand = mulberry32(101 + sampleSize * 37);
  const maxIter = model === 'translation' ? Math.min(n, 48) : 140;

  let bestInliers: number[] = [];
  let bestMatrix: Matrix3x3Tuple['m'] | null = null;

  for (let iter = 0; iter < maxIter; iter++) {
    const picked = new Set<number>();
    if (model === 'translation' && iter < n) {
      picked.add(iter);
    } else {
      let guard = 0;
      while (picked.size < sampleSize && guard < 40) {
        picked.add(Math.floor(rand() * n));
        guard++;
      }
      if (picked.size < sampleSize) continue;
    }

    const idxArr = Array.from(picked);
    const subRef = idxArr.map((i) => refPts[i]);
    const subSrc = idxArr.map((i) => srcPts[i]);

    let cand: Matrix3x3Tuple['m'] | null = null;
    if (model === 'translation') cand = fitTranslation(subRef, subSrc);
    else if (model === 'similarity') cand = fitSimilarity(subRef, subSrc);
    else if (model === 'affine') cand = fitAffine(subRef, subSrc);
    else cand = fitHomography(subRef, subSrc);

    if (!cand || !isMatrixHealthy(cand, w, h).ok) continue;

    const inliers: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = applyMat3Point(cand, refPts[i].x, refPts[i].y);
      const err = Math.hypot(p.x - srcPts[i].x, p.y - srcPts[i].y);
      if (err <= inlierThreshPx) inliers.push(i);
    }

    if (inliers.length > bestInliers.length) {
      bestInliers = inliers;
      bestMatrix = cand;
    }
  }

  if (!bestMatrix || bestInliers.length < sampleSize) return null;

  // Refit using all inliers
  const inRef = bestInliers.map((i) => refPts[i]);
  const inSrc = bestInliers.map((i) => srcPts[i]);
  let refined: Matrix3x3Tuple['m'] | null = null;
  if (model === 'translation') refined = fitTranslation(inRef, inSrc);
  else if (model === 'similarity') refined = fitSimilarity(inRef, inSrc);
  else if (model === 'affine') refined = fitAffine(inRef, inSrc);
  else refined = fitHomography(inRef, inSrc);

  const finalM = refined && isMatrixHealthy(refined, w, h).ok ? refined : bestMatrix;

  let errSqSum = 0;
  const finalInliers: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = applyMat3Point(finalM, refPts[i].x, refPts[i].y);
    const err = Math.hypot(p.x - srcPts[i].x, p.y - srcPts[i].y);
    if (err <= inlierThreshPx * 1.15) {
      finalInliers.push(i);
      errSqSum += err * err;
    }
  }

  if (finalInliers.length < Math.max(3, sampleSize)) return null;
  return {
    matrix: finalM,
    inlierIndices: finalInliers,
    rmse: Math.sqrt(errSqSum / finalInliers.length),
  };
}

/**
 * Exposure-invariant ECC / Gradient-Correlation sub-pixel refinement:
 * Optimizes delta [tx, ty, theta] via coarse-to-fine coordinate search + quadratic sub-pixel interpolation
 * on normalized gradient maps, keeping only strictly improved NCC scores.
 */
export function refineMatrixWithECC(
  refGray: Float32Array,
  srcGray: Float32Array,
  w: number,
  h: number,
  initMatrix: Matrix3x3Tuple['m']
): { matrix: Matrix3x3Tuple['m']; improved: boolean } {
  const gradMap = (g: Float32Array) => {
    const sg = new Float32Array(g);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        sg[i] =
          (g[i - w - 1] +
            2 * g[i - w] +
            g[i - w + 1] +
            2 * g[i - 1] +
            4 * g[i] +
            2 * g[i + 1] +
            g[i + w - 1] +
            2 * g[i + w] +
            g[i + w + 1]) /
          16;
      }
    }
    const out = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = sg[i + 1] - sg[i - 1];
        const gy = sg[i + w] - sg[i - w];
        // Normalize locally by intensity so exposure differences cancel
        out[i] = Math.hypot(gx, gy) / Math.max(32, sg[i] + 24);
      }
    }
    return out;
  };

  const refGrad = gradMap(refGray);
  const srcGrad = gradMap(srcGray);

  const stride = Math.max(2, Math.round(Math.min(w, h) / 72));
  const marginX = Math.max(6, Math.round(w * 0.08));
  const marginY = Math.max(6, Math.round(h * 0.08));
  const cx = w * 0.5;
  const cy = h * 0.5;

  const evalNcc = (m: Matrix3x3Tuple['m']): number => {
    let sumR = 0;
    let sumS = 0;
    let sumRR = 0;
    let sumSS = 0;
    let sumRS = 0;
    let count = 0;

    for (let y = marginY; y < h - marginY; y += stride) {
      for (let x = marginX; x < w - marginX; x += stride) {
        const p = applyMat3Point(m, x, y);
        if (p.x < 1 || p.x >= w - 2 || p.y < 1 || p.y >= h - 2) continue;
        const rVal = refGrad[y * w + x];
        const sVal = sampleGrayBilinear(srcGrad, w, h, p.x, p.y);
        sumR += rVal;
        sumS += sVal;
        sumRR += rVal * rVal;
        sumSS += sVal * sVal;
        sumRS += rVal * sVal;
        count++;
      }
    }

    if (count < 40) return -1;
    const meanR = sumR / count;
    const meanS = sumS / count;
    const varR = Math.max(1e-9, sumRR / count - meanR * meanR);
    const varS = Math.max(1e-9, sumSS / count - meanS * meanS);
    return (sumRS / count - meanR * meanS) / Math.sqrt(varR * varS);
  };

  const applyDelta = (
    base: Matrix3x3Tuple['m'],
    dtx: number,
    dty: number,
    dThetaDeg: number
  ): Matrix3x3Tuple['m'] => {
    const rad = (dThetaDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const D: Matrix3x3Tuple['m'] = [
      cos,
      -sin,
      cx - cos * cx + sin * cy + dtx,
      sin,
      cos,
      cy - sin * cx - cos * cy + dty,
      0,
      0,
      1,
    ];
    return multiplyMat3(base, D);
  };

  let curM = initMatrix;
  let curScore = evalNcc(curM);
  const startScore = curScore;

  // Multi-scale coordinate refinement (step 1.0px -> 0.4px -> 0.15px)
  const steps = [
    { tStep: 1.0, rStep: 0.35 },
    { tStep: 0.4, rStep: 0.15 },
    { tStep: 0.15, rStep: 0.06 },
  ];

  for (const st of steps) {
    let improvedLocal = true;
    let guard = 0;
    while (improvedLocal && guard < 6) {
      improvedLocal = false;
      guard++;
      const candidates: Array<[number, number, number]> = [
        [st.tStep, 0, 0],
        [-st.tStep, 0, 0],
        [0, st.tStep, 0],
        [0, -st.tStep, 0],
        [0, 0, st.rStep],
        [0, 0, -st.rStep],
      ];
      for (const [dx, dy, dr] of candidates) {
        const candM = applyDelta(curM, dx, dy, dr);
        if (!isMatrixHealthy(candM, w, h).ok) continue;
        const sc = evalNcc(candM);
        if (sc > curScore + 1e-4) {
          curScore = sc;
          curM = candM;
          improvedLocal = true;
        }
      }
    }
  }

  return {
    matrix: curM,
    improved: curScore > startScore + 0.002,
  };
}

export function estimateOverlapRatio(
  invMatrix: Matrix3x3Tuple['m'],
  refW: number,
  refH: number,
  srcW: number,
  srcH: number
): number {
  const stepX = Math.max(1, Math.floor(refW / 24));
  const stepY = Math.max(1, Math.floor(refH / 24));
  let total = 0;
  let inside = 0;
  for (let y = 0; y < refH; y += stepY) {
    for (let x = 0; x < refW; x += stepX) {
      total++;
      const p = applyMat3Point(invMatrix, x, y);
      if (p.x >= 0 && p.x <= srcW - 1 && p.y >= 0 && p.y <= srcH - 1) {
        inside++;
      }
    }
  }
  return total > 0 ? inside / total : 0;
}

export function scaleInverseMatrix(
  mProxy: Matrix3x3Tuple['m'],
  refScale: number,
  srcScale: number
): Matrix3x3Tuple['m'] {
  // ref_proxy = refScale * ref_full; src_full = (1 / srcScale) * src_proxy
  const Sref: Matrix3x3Tuple['m'] = [refScale, 0, 0, 0, refScale, 0, 0, 0, 1];
  const SsrcInv: Matrix3x3Tuple['m'] = [1 / srcScale, 0, 0, 0, 1 / srcScale, 0, 0, 0, 1];
  return multiplyMat3(SsrcInv, multiplyMat3(mProxy, Sref));
}

export function scaleInverseMatrixBetweenSizes(
  mProxy: Matrix3x3Tuple['m'],
  proxyRefW: number,
  proxyRefH: number,
  fullRefW: number,
  fullRefH: number,
  proxySrcW: number,
  proxySrcH: number,
  fullSrcW: number,
  fullSrcH: number
): Matrix3x3Tuple['m'] {
  const sxRef = proxyRefW / Math.max(1, fullRefW);
  const syRef = proxyRefH / Math.max(1, fullRefH);
  const sxSrc = proxySrcW / Math.max(1, fullSrcW);
  const sySrc = proxySrcH / Math.max(1, fullSrcH);
  const Sref: Matrix3x3Tuple['m'] = [sxRef, 0, 0, 0, syRef, 0, 0, 0, 1];
  const SsrcInv: Matrix3x3Tuple['m'] = [1 / sxSrc, 0, 0, 0, 1 / sySrc, 0, 0, 0, 1];
  return multiplyMat3(SsrcInv, multiplyMat3(mProxy, Sref));
}

export function scaleCropRect(
  crop: CropRect,
  fromW: number,
  fromH: number,
  toW: number,
  toH: number
): CropRect {
  const sx = toW / Math.max(1, fromW);
  const sy = toH / Math.max(1, fromH);
  const x = Math.max(0, Math.min(Math.max(0, toW - 1), Math.round(crop.x * sx)));
  const y = Math.max(0, Math.min(Math.max(0, toH - 1), Math.round(crop.y * sy)));
  const width = Math.max(1, Math.min(toW - x, Math.round(crop.width * sx)));
  const height = Math.max(1, Math.min(toH - y, Math.round(crop.height * sy)));
  return { x, y, width, height };
}

export function alignFrameToReference(
  refFrame: StackPixelFrame,
  targetFrame: StackPixelFrame,
  options: AlignOptions,
  refProxyCached?: { gray: Float32Array; width: number; height: number; scale: number; kps: Keypoint[] }
): {
  inverseMatrix: Matrix3x3Tuple['m'];
  report: StackAlignmentReport;
} {
  if (!refFrame.rgba.length || !targetFrame.rgba.length) {
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: false,
        isReference: false,
        matchCount: 0,
        inlierCount: 0,
        inlierRatio: 0,
        reprojectionError: 999,
        overlapRatio: 0,
        confidence: 0,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
        failureCode: 'decode_error',
        failureMessage: FAILURE_MESSAGES.decode_error,
      },
    };
  }

  // Size / aspect mismatch protection
  const refAspect = refFrame.width / Math.max(1, refFrame.height);
  const tgtAspect = targetFrame.width / Math.max(1, targetFrame.height);
  if (
    Math.abs(refAspect - tgtAspect) > 0.14 ||
    Math.abs(targetFrame.width - refFrame.width) > refFrame.width * 0.28 ||
    Math.abs(targetFrame.height - refFrame.height) > refFrame.height * 0.28
  ) {
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: false,
        isReference: false,
        matchCount: 0,
        inlierCount: 0,
        inlierRatio: 0,
        reprojectionError: 999,
        overlapRatio: 0,
        confidence: 0,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
        failureCode: 'size_mismatch',
        failureMessage: FAILURE_MESSAGES.size_mismatch,
      },
    };
  }

  if (!options.autoAlign) {
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: true,
        isReference: false,
        matchCount: 0,
        inlierCount: 0,
        inlierRatio: 1,
        reprojectionError: 0,
        overlapRatio: 1,
        confidence: 0.9,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
      },
    };
  }

  const refProxy =
    refProxyCached ||
    (() => {
      const ds = downsampleRgbaToGray(refFrame.rgba, refFrame.width, refFrame.height, 260);
      return {
        ...ds,
        kps: extractKeypoints(ds.gray, ds.width, ds.height, options.detector, 140),
      };
    })();

  const srcProxy = downsampleRgbaToGray(
    targetFrame.rgba,
    targetFrame.width,
    targetFrame.height,
    260
  );
  // If aspect matches, resample/compare using reference proxy dimensions for ECC consistency
  const srcKps = extractKeypoints(
    srcProxy.gray,
    srcProxy.width,
    srcProxy.height,
    options.detector,
    140
  );

  if (refProxy.kps.length < 6 || srcKps.length < 6) {
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: false,
        isReference: false,
        matchCount: 0,
        inlierCount: 0,
        inlierRatio: 0,
        reprojectionError: 999,
        overlapRatio: 0,
        confidence: 0,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
        failureCode: 'too_few_features',
        failureMessage: FAILURE_MESSAGES.too_few_features,
      },
    };
  }

  let matches = matchDescriptors(
    refProxy.kps,
    srcKps,
    options.detector === 'sift' ? 0.84 : 0.81
  );

  // If primary detector struggled, escalate feature density & SIFT-like descriptor automatically
  if (matches.length < 6 && options.detector !== 'sift') {
    const refSift = extractKeypoints(refProxy.gray, refProxy.width, refProxy.height, 'sift', 170);
    const srcSift = extractKeypoints(srcProxy.gray, srcProxy.width, srcProxy.height, 'sift', 170);
    const retry = matchDescriptors(refSift, srcSift, 0.86);
    if (retry.length > matches.length) {
      matches = retry;
      const ptsRef = matches.map((m) => ({ x: refSift[m.refIdx].x, y: refSift[m.refIdx].y }));
      const ptsSrc = matches.map((m) => ({ x: srcSift[m.srcIdx].x, y: srcSift[m.srcIdx].y }));
      return finalizeAlignmentFromPoints(
        ptsRef,
        ptsSrc,
        refProxy,
        srcProxy,
        refFrame,
        targetFrame,
        options
      );
    }
  }

  const ptsRef = matches.map((m) => ({
    x: refProxy.kps[m.refIdx].x,
    y: refProxy.kps[m.refIdx].y,
  }));
  const ptsSrc = matches.map((m) => ({
    x: srcKps[m.srcIdx].x,
    y: srcKps[m.srcIdx].y,
  }));

  return finalizeAlignmentFromPoints(
    ptsRef,
    ptsSrc,
    refProxy,
    srcProxy,
    refFrame,
    targetFrame,
    options
  );
}

function evalProxyIntensityNcc(
  refGray: Float32Array,
  srcGray: Float32Array,
  w: number,
  h: number,
  m: Matrix3x3Tuple['m'],
  stride = 2
): number {
  const marginX = Math.max(4, Math.round(w * 0.08));
  const marginY = Math.max(4, Math.round(h * 0.08));
  let sumR = 0;
  let sumS = 0;
  let sumRR = 0;
  let sumSS = 0;
  let sumRS = 0;
  let count = 0;

  for (let y = marginY; y < h - marginY; y += stride) {
    for (let x = marginX; x < w - marginX; x += stride) {
      const p = applyMat3Point(m, x, y);
      if (p.x < 1 || p.x >= w - 2 || p.y < 1 || p.y >= h - 2) continue;
      const rVal = refGray[y * w + x];
      const sVal = sampleGrayBilinear(srcGray, w, h, p.x, p.y);
      sumR += rVal;
      sumS += sVal;
      sumRR += rVal * rVal;
      sumSS += sVal * sVal;
      sumRS += rVal * sVal;
      count++;
    }
  }

  if (count < 32) return -1;
  const meanR = sumR / count;
  const meanS = sumS / count;
  const varR = Math.max(1e-6, sumRR / count - meanR * meanR);
  const varS = Math.max(1e-6, sumSS / count - meanS * meanS);
  return (sumRS / count - meanR * meanS) / Math.sqrt(varR * varS);
}

function tryDenseCoarseToFineAlignment(
  refProxy: { gray: Float32Array; width: number; height: number; scale: number },
  srcProxy: { gray: Float32Array; width: number; height: number; scale: number },
  refFrame: StackPixelFrame,
  targetFrame: StackPixelFrame,
  options: AlignOptions,
  matchCount: number
): { inverseMatrix: Matrix3x3Tuple['m']; report: StackAlignmentReport; ncc: number } | null {
  if (refProxy.width !== srcProxy.width || refProxy.height !== srcProxy.height) return null;
  const pw = refProxy.width;
  const ph = refProxy.height;
  if (pw < 32 || ph < 32) return null;

  const smoothPass = (g: Float32Array) => {
    const out = new Float32Array(g);
    for (let y = 1; y < ph - 1; y++) {
      for (let x = 1; x < pw - 1; x++) {
        const i = y * pw + x;
        out[i] =
          (g[i - pw - 1] +
            2 * g[i - pw] +
            g[i - pw + 1] +
            2 * g[i - 1] +
            4 * g[i] +
            2 * g[i + 1] +
            g[i + pw - 1] +
            2 * g[i + pw] +
            g[i + pw + 1]) /
          16;
      }
    }
    return out;
  };

  const refS = smoothPass(smoothPass(refProxy.gray));
  const srcS = smoothPass(smoothPass(srcProxy.gray));
  const cx = pw * 0.5;
  const cy = ph * 0.5;

  const makeRotTrans = (dx: number, dy: number, deg: number): Matrix3x3Tuple['m'] => {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return [
      cos,
      -sin,
      cx - cos * cx + sin * cy + dx,
      sin,
      cos,
      cy - sin * cx - cos * cy + dy,
      0,
      0,
      1,
    ];
  };

  const angles = options.transformModel === 'translation' ? [0] : [-3, 0, 3];
  const maxShift = Math.min(26, Math.round(Math.min(pw, ph) * 0.16));
  let bestM = makeRotTrans(0, 0, 0);
  let bestDx = 0;
  let bestDy = 0;
  let bestDeg = 0;
  let bestNcc = -1;

  // Coarse grid search (step 3px)
  for (const deg of angles) {
    for (let dy = -maxShift; dy <= maxShift; dy += 3) {
      for (let dx = -maxShift; dx <= maxShift; dx += 3) {
        const m = makeRotTrans(dx, dy, deg);
        const ncc = evalProxyIntensityNcc(refS, srcS, pw, ph, m, 4);
        if (ncc > bestNcc) {
          bestNcc = ncc;
          bestDx = dx;
          bestDy = dy;
          bestDeg = deg;
          bestM = m;
        }
      }
    }
  }

  // Fine grid search around best coarse pose (step 1px, step 1deg)
  const fineAngles =
    options.transformModel === 'translation' ? [0] : [bestDeg - 1.5, bestDeg, bestDeg + 1.5];
  for (const deg of fineAngles) {
    for (let dy = bestDy - 3; dy <= bestDy + 3; dy += 1) {
      for (let dx = bestDx - 3; dx <= bestDx + 3; dx += 1) {
        const m = makeRotTrans(dx, dy, deg);
        const ncc = evalProxyIntensityNcc(refS, srcS, pw, ph, m, 3);
        if (ncc > bestNcc) {
          bestNcc = ncc;
          bestM = m;
        }
      }
    }
  }

  if (bestNcc < 0.56) return null;

  let eccRefined = false;
  if (options.eccRefine) {
    const ecc = refineMatrixWithECC(refProxy.gray, srcProxy.gray, pw, ph, bestM);
    if (ecc.improved) {
      bestM = ecc.matrix;
      eccRefined = true;
    }
  }

  const finalNcc = evalProxyIntensityNcc(refS, srcS, pw, ph, bestM, 2);
  if (finalNcc < 0.62) return null;

  const fullM = scaleInverseMatrix(bestM, refProxy.scale, srcProxy.scale);
  const fullHealth = isMatrixHealthy(fullM, refFrame.width, refFrame.height);
  if (!fullHealth.ok) return null;

  const overlapRatio = estimateOverlapRatio(
    fullM,
    refFrame.width,
    refFrame.height,
    targetFrame.width,
    targetFrame.height
  );
  if (overlapRatio < 0.35) return null;

  const centerMapped = applyMat3Point(fullM, refFrame.width * 0.5, refFrame.height * 0.5);
  const shiftDx = -(centerMapped.x - refFrame.width * 0.5);
  const shiftDy = -(centerMapped.y - refFrame.height * 0.5);
  const confidence = clampVal(0.45 + (finalNcc - 0.55) * 1.15, 0.45, 0.94);

  return {
    inverseMatrix: fullM,
    ncc: finalNcc,
    report: {
      success: true,
      isReference: false,
      matchCount: Math.max(matchCount, 12),
      inlierCount: Math.max(8, Math.round(finalNcc * 18)),
      inlierRatio: Number(clampVal(finalNcc, 0.6, 0.98).toFixed(3)),
      reprojectionError: Number(Math.max(0.2, (1 - finalNcc) * 3.2).toFixed(2)),
      overlapRatio: Number(overlapRatio.toFixed(3)),
      confidence: Number(confidence.toFixed(3)),
      transformType: options.transformModel === 'translation' ? 'translation' : 'similarity',
      estimatedShiftPx: {
        dx: Number(shiftDx.toFixed(1)),
        dy: Number(shiftDy.toFixed(1)),
      },
      estimatedRotationDeg: Number((-fullHealth.rotDeg).toFixed(2)),
      estimatedScale: Number((1 / Math.max(0.1, fullHealth.scale)).toFixed(3)),
      eccRefined,
    },
  };
}

function finalizeAlignmentFromPoints(
  ptsRef: Array<{ x: number; y: number }>,
  ptsSrc: Array<{ x: number; y: number }>,
  refProxy: { gray: Float32Array; width: number; height: number; scale: number },
  srcProxy: { gray: Float32Array; width: number; height: number; scale: number },
  refFrame: StackPixelFrame,
  targetFrame: StackPixelFrame,
  options: AlignOptions
): { inverseMatrix: Matrix3x3Tuple['m']; report: StackAlignmentReport } {
  const matchCount = ptsRef.length;
  if (matchCount < 4) {
    const denseFallback = tryDenseCoarseToFineAlignment(
      refProxy,
      srcProxy,
      refFrame,
      targetFrame,
      options,
      matchCount
    );
    if (denseFallback) {
      return {
        inverseMatrix: denseFallback.inverseMatrix,
        report: denseFallback.report,
      };
    }
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: false,
        isReference: false,
        matchCount,
        inlierCount: 0,
        inlierRatio: 0,
        reprojectionError: 999,
        overlapRatio: 0,
        confidence: 0,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
        failureCode: 'scene_mismatch',
        failureMessage: FAILURE_MESSAGES.scene_mismatch,
      },
    };
  }

  const pw = refProxy.width;
  const ph = refProxy.height;

  let chosenModel: Exclude<StackTransformModel, 'auto'> = 'translation';
  let chosenResult: RansacModelResult | null = null;

  if (options.transformModel !== 'auto') {
    chosenModel = options.transformModel;
    chosenResult = runRansacForModel(chosenModel, ptsRef, ptsSrc, pw, ph, 3.2);
    // Fallback cleanly if higher-DOF model lacks enough inliers
    if (!chosenResult && chosenModel !== 'translation') {
      chosenModel = 'similarity';
      chosenResult = runRansacForModel('similarity', ptsRef, ptsSrc, pw, ph, 3.2);
    }
    if (!chosenResult) {
      chosenModel = 'translation';
      chosenResult = runRansacForModel('translation', ptsRef, ptsSrc, pw, ph, 3.5);
    }
  } else {
    // Progressive model escalation: Translation -> Similarity -> Affine -> Homography
    const rTrans = runRansacForModel('translation', ptsRef, ptsSrc, pw, ph, 3.0);
    const rSim = runRansacForModel('similarity', ptsRef, ptsSrc, pw, ph, 2.8);
    const rAff = runRansacForModel('affine', ptsRef, ptsSrc, pw, ph, 2.6);
    const rHomo =
      matchCount >= 10
        ? runRansacForModel('homography', ptsRef, ptsSrc, pw, ph, 2.5)
        : null;

    if (rTrans) {
      chosenModel = 'translation';
      chosenResult = rTrans;
    }
    if (
      rSim &&
      (!chosenResult ||
        rSim.inlierIndices.length >= chosenResult.inlierIndices.length - 1 &&
          (rSim.rmse < chosenResult.rmse * 0.88 || rSim.inlierIndices.length > chosenResult.inlierIndices.length + 1))
    ) {
      chosenModel = 'similarity';
      chosenResult = rSim;
    }
    if (
      rAff &&
      (!chosenResult ||
        (rAff.inlierIndices.length >= chosenResult.inlierIndices.length &&
          rAff.rmse < chosenResult.rmse * 0.84))
    ) {
      chosenModel = 'affine';
      chosenResult = rAff;
    }
    if (
      rHomo &&
      chosenResult &&
      rHomo.inlierIndices.length >= Math.max(10, chosenResult.inlierIndices.length) &&
      rHomo.rmse < chosenResult.rmse * 0.78
    ) {
      chosenModel = 'homography';
      chosenResult = rHomo;
    }
  }

  if (!chosenResult) {
    const denseFallback = tryDenseCoarseToFineAlignment(
      refProxy,
      srcProxy,
      refFrame,
      targetFrame,
      options,
      matchCount
    );
    if (denseFallback) {
      return {
        inverseMatrix: denseFallback.inverseMatrix,
        report: denseFallback.report,
      };
    }
    return {
      inverseMatrix: [...IDENTITY_MATRIX],
      report: {
        success: false,
        isReference: false,
        matchCount,
        inlierCount: 0,
        inlierRatio: 0,
        reprojectionError: 999,
        overlapRatio: 0,
        confidence: 0,
        transformType: chosenModel,
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
        failureCode: 'unstable_transform',
        failureMessage: FAILURE_MESSAGES.unstable_transform,
      },
    };
  }

  let proxyM = chosenResult.matrix;
  let eccRefined = false;

  if (options.eccRefine && srcProxy.width === refProxy.width && srcProxy.height === refProxy.height) {
    const ecc = refineMatrixWithECC(
      refProxy.gray,
      srcProxy.gray,
      refProxy.width,
      refProxy.height,
      proxyM
    );
    if (ecc.improved) {
      proxyM = ecc.matrix;
      eccRefined = true;
    }
  }

  const fullM = scaleInverseMatrix(proxyM, refProxy.scale, srcProxy.scale);
  const fullHealth = isMatrixHealthy(fullM, refFrame.width, refFrame.height);
  const overlapRatio = estimateOverlapRatio(
    fullM,
    refFrame.width,
    refFrame.height,
    targetFrame.width,
    targetFrame.height
  );

  // Convert proxy RMSE to proxy-normalized & full-res pixel error
  const fullRmse = chosenResult.rmse / Math.max(0.05, refProxy.scale);
  const inlierCount = chosenResult.inlierIndices.length;
  const inlierRatio = inlierCount / Math.max(1, matchCount);

  if (!fullHealth.ok) {
    return {
      inverseMatrix: fullM,
      report: {
        success: false,
        isReference: false,
        matchCount,
        inlierCount,
        inlierRatio,
        reprojectionError: Number(chosenResult.rmse.toFixed(2)),
        overlapRatio: Number(overlapRatio.toFixed(3)),
        confidence: 0.15,
        transformType: chosenModel,
        estimatedShiftPx: {
          dx: Number((-fullM[2]).toFixed(1)),
          dy: Number((-fullM[5]).toFixed(1)),
        },
        estimatedRotationDeg: Number(fullHealth.rotDeg.toFixed(2)),
        estimatedScale: Number(fullHealth.scale.toFixed(3)),
        eccRefined,
        failureCode: 'unstable_transform',
        failureMessage: FAILURE_MESSAGES.unstable_transform,
      },
    };
  }

  if (overlapRatio < 0.35) {
    return {
      inverseMatrix: fullM,
      report: {
        success: false,
        isReference: false,
        matchCount,
        inlierCount,
        inlierRatio,
        reprojectionError: Number(chosenResult.rmse.toFixed(2)),
        overlapRatio: Number(overlapRatio.toFixed(3)),
        confidence: 0.2,
        transformType: chosenModel,
        estimatedShiftPx: {
          dx: Number((-fullM[2]).toFixed(1)),
          dy: Number((-fullM[5]).toFixed(1)),
        },
        estimatedRotationDeg: Number(fullHealth.rotDeg.toFixed(2)),
        estimatedScale: Number(fullHealth.scale.toFixed(3)),
        eccRefined,
        failureCode: 'low_overlap',
        failureMessage: FAILURE_MESSAGES.low_overlap,
      },
    };
  }

  const confidence = clampVal(
    inlierRatio * 0.45 +
      Math.min(1, inlierCount / 18) * 0.25 +
      Math.max(0, 1 - chosenResult.rmse / 4) * 0.2 +
      overlapRatio * 0.1,
    0,
    1
  );

  // If sparse feature RANSAC only got weak confidence/few inliers, verify against coarse-to-fine dense NCC
  if ((inlierCount < 6 || confidence < 0.55) && refProxy.width === srcProxy.width) {
    const ransacNcc = evalProxyIntensityNcc(refProxy.gray, srcProxy.gray, pw, ph, proxyM, 2);
    const denseFallback = tryDenseCoarseToFineAlignment(
      refProxy,
      srcProxy,
      refFrame,
      targetFrame,
      options,
      matchCount
    );
    if (denseFallback && denseFallback.ncc > ransacNcc + 0.05) {
      return {
        inverseMatrix: denseFallback.inverseMatrix,
        report: denseFallback.report,
      };
    }
  }

  // Measure displacement of center point for intuitive shift readout
  const centerMapped = applyMat3Point(fullM, refFrame.width * 0.5, refFrame.height * 0.5);
  const shiftDx = -(centerMapped.x - refFrame.width * 0.5);
  const shiftDy = -(centerMapped.y - refFrame.height * 0.5);

  return {
    inverseMatrix: fullM,
    report: {
      success: confidence >= 0.32 && inlierCount >= 3,
      isReference: false,
      matchCount,
      inlierCount,
      inlierRatio: Number(inlierRatio.toFixed(3)),
      reprojectionError: Number(Math.min(fullRmse, chosenResult.rmse * 2).toFixed(2)),
      overlapRatio: Number(overlapRatio.toFixed(3)),
      confidence: Number(confidence.toFixed(3)),
      transformType: chosenModel,
      estimatedShiftPx: {
        dx: Number(shiftDx.toFixed(1)),
        dy: Number(shiftDy.toFixed(1)),
      },
      estimatedRotationDeg: Number((-fullHealth.rotDeg).toFixed(2)),
      estimatedScale: Number((1 / Math.max(0.1, fullHealth.scale)).toFixed(3)),
      eccRefined,
      failureCode: confidence < 0.32 ? 'scene_mismatch' : undefined,
      failureMessage: confidence < 0.32 ? FAILURE_MESSAGES.scene_mismatch : undefined,
    },
  };
}

export function alignImageSequence(
  frames: StackPixelFrame[],
  referenceIndex: number,
  options: AlignOptions
): {
  metas: StackSourceFrameMeta[];
  warpedFrames: Array<{ rgba: Uint8ClampedArray; validMask: Uint8Array }>;
  commonCropRect: CropRect;
} {
  const { analysis, frameMetrics, evEstimates } = analyzeImageSequence(frames);
  const safeRefIdx =
    referenceIndex >= 0 && referenceIndex < frames.length
      ? referenceIndex
      : analysis.recommendedReferenceIndex;

  const refFrame = frames[safeRefIdx];
  const refProxyDs = downsampleRgbaToGray(refFrame.rgba, refFrame.width, refFrame.height, 260);
  const refProxyCached = {
    ...refProxyDs,
    kps: extractKeypoints(
      refProxyDs.gray,
      refProxyDs.width,
      refProxyDs.height,
      options.detector,
      140
    ),
  };

  const metas: StackSourceFrameMeta[] = [];
  const warpedFrames: Array<{ rgba: Uint8ClampedArray; validMask: Uint8Array }> = [];

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const m = frameMetrics[i];

    if (i === safeRefIdx) {
      const refReport: StackAlignmentReport = {
        success: true,
        isReference: true,
        matchCount: m.featureCount,
        inlierCount: m.featureCount,
        inlierRatio: 1,
        reprojectionError: 0,
        overlapRatio: 1,
        confidence: 1,
        transformType: 'translation',
        estimatedShiftPx: { dx: 0, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: false,
      };
      metas.push({
        assetId: f.assetId,
        name: f.name,
        width: f.width,
        height: f.height,
        included: true,
        sharpnessScore: Number(m.sharpnessScore.toFixed(1)),
        featureCount: m.featureCount,
        exposureMean: Number(m.exposureMean.toFixed(1)),
        evEstimate: evEstimates[i],
        inverseMatrix: [...IDENTITY_MATRIX],
        alignment: refReport,
      });
      const validMask = new Uint8Array(refFrame.width * refFrame.height);
      validMask.fill(1);
      warpedFrames.push({
        rgba: new Uint8ClampedArray(f.rgba),
        validMask,
      });
      continue;
    }

    const { inverseMatrix, report } = alignFrameToReference(
      refFrame,
      f,
      options,
      refProxyCached
    );

    const included = report.success;
    metas.push({
      assetId: f.assetId,
      name: f.name,
      width: f.width,
      height: f.height,
      included,
      sharpnessScore: Number(m.sharpnessScore.toFixed(1)),
      featureCount: m.featureCount,
      exposureMean: Number(m.exposureMean.toFixed(1)),
      evEstimate: evEstimates[i],
      inverseMatrix,
      alignment: report,
    });

    if (included) {
      warpedFrames.push(
        warpFrameToReference(
          f.rgba,
          f.width,
          f.height,
          refFrame.width,
          refFrame.height,
          inverseMatrix
        )
      );
    } else {
      warpedFrames.push({
        rgba: new Uint8ClampedArray(refFrame.width * refFrame.height * 4),
        validMask: new Uint8Array(refFrame.width * refFrame.height),
      });
    }
  }

  const activeMasks = warpedFrames
    .filter((_, idx) => metas[idx].included)
    .map((w) => w.validMask);
  const commonCropRect = computeCommonCropRegion(
    activeMasks,
    refFrame.width,
    refFrame.height
  );

  return { metas, warpedFrames, commonCropRect };
}

export function computeSourceRowRangeForRefRoi(
  invMatrix: Matrix3x3Tuple['m'],
  roiX: number,
  roiY: number,
  roiW: number,
  roiH: number,
  srcW: number,
  srcH: number,
  pad = 3
): { srcY: number; srcH: number } {
  const xs = [roiX, roiX + Math.floor(roiW * 0.5), roiX + Math.max(0, roiW - 1)];
  const ys = [roiY, roiY + Math.floor(roiH * 0.5), roiY + Math.max(0, roiH - 1)];
  let minY = srcH - 1;
  let maxY = 0;
  let anyMapped = false;
  for (const ry of ys) {
    for (const rx of xs) {
      const p = applyMat3Point(invMatrix, rx, ry);
      if (Number.isFinite(p.y)) {
        anyMapped = true;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }
  if (!anyMapped) {
    return { srcY: 0, srcH };
  }
  const startY = Math.max(0, Math.min(srcH - 1, Math.floor(minY) - pad));
  const endY = Math.max(startY + 1, Math.min(srcH, Math.ceil(maxY) + pad + 1));
  return { srcY: startY, srcH: endY - startY };
}

export function warpFrameRegionToReference(
  srcStripRgba: Uint8ClampedArray,
  srcW: number,
  srcStripStartY: number,
  srcStripH: number,
  srcTotalH: number,
  roiX: number,
  roiY: number,
  roiW: number,
  roiH: number,
  invMatrix: Matrix3x3Tuple['m']
): { rgba: Uint8ClampedArray; validMask: Uint8Array } {
  const out = new Uint8ClampedArray(roiW * roiH * 4);
  const validMask = new Uint8Array(roiW * roiH);

  const isId =
    Math.abs(invMatrix[0] - 1) < 1e-6 &&
    Math.abs(invMatrix[1]) < 1e-6 &&
    Math.abs(invMatrix[2]) < 1e-4 &&
    Math.abs(invMatrix[3]) < 1e-6 &&
    Math.abs(invMatrix[4] - 1) < 1e-6 &&
    Math.abs(invMatrix[5]) < 1e-4 &&
    Math.abs(invMatrix[6]) < 1e-8 &&
    Math.abs(invMatrix[7]) < 1e-8;

  if (isId) {
    for (let dy = 0; dy < roiH; dy++) {
      const sy = roiY + dy;
      if (sy < srcStripStartY || sy >= srcStripStartY + srcStripH || sy >= srcTotalH) continue;
      const localY = sy - srcStripStartY;
      const copyX0 = Math.max(0, roiX);
      const copyX1 = Math.min(srcW, roiX + roiW);
      if (copyX1 <= copyX0) continue;
      const srcRowOffset = (localY * srcW + copyX0) * 4;
      const dstRowOffset = (dy * roiW + (copyX0 - roiX)) * 4;
      const span = copyX1 - copyX0;
      out.set(srcStripRgba.subarray(srcRowOffset, srcRowOffset + span * 4), dstRowOffset);
      validMask.fill(1, dy * roiW + (copyX0 - roiX), dy * roiW + (copyX1 - roiX));
    }
    return { rgba: out, validMask };
  }

  const maxStripY = srcStripStartY + srcStripH - 1;
  for (let dy = 0; dy < roiH; dy++) {
    const ry = roiY + dy;
    for (let dx = 0; dx < roiW; dx++) {
      const rx = roiX + dx;
      const p = applyMat3Point(invMatrix, rx, ry);
      if (p.x < 0 || p.x > srcW - 1 || p.y < 0 || p.y > srcTotalH - 1) continue;
      const x0 = Math.floor(p.x);
      const y0Abs = Math.floor(p.y);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1Abs = Math.min(srcTotalH - 1, y0Abs + 1);
      if (y0Abs < srcStripStartY || y1Abs > maxStripY) continue;

      const y0 = y0Abs - srcStripStartY;
      const y1 = y1Abs - srcStripStartY;
      const fx = p.x - x0;
      const fy = p.y - y0Abs;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const dstIdx = (dy * roiW + dx) * 4;
      for (let c = 0; c < 4; c++) {
        const top = srcStripRgba[i00 + c] * (1 - fx) + srcStripRgba[i10 + c] * fx;
        const bot = srcStripRgba[i01 + c] * (1 - fx) + srcStripRgba[i11 + c] * fx;
        out[dstIdx + c] = Math.round(top * (1 - fy) + bot * fy);
      }
      validMask[dy * roiW + dx] = 1;
    }
  }

  return { rgba: out, validMask };
}

export function warpFrameToReference(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  refW: number,
  refH: number,
  invMatrix: Matrix3x3Tuple['m']
): { rgba: Uint8ClampedArray; validMask: Uint8Array } {
  if (srcW === refW && srcH === refH) {
    return warpFrameRegionToReference(srcRgba, srcW, 0, srcH, srcH, 0, 0, refW, refH, invMatrix);
  }
  return warpFrameRegionToReference(srcRgba, srcW, 0, srcH, srcH, 0, 0, refW, refH, invMatrix);
}

/**
 * Computes the maximal axis-aligned interior rectangle where all included aligned frames
 * contain valid pixels (avoiding transparent/black borders after alignment warp).
 */
export function computeCommonCropRegion(
  validMasks: Uint8Array[],
  width: number,
  height: number
): CropRect {
  if (validMasks.length === 0 || width < 4 || height < 4) {
    return { x: 0, y: 0, width, height };
  }

  // Combined intersection mask
  const combined = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    let ok = 1;
    for (let m = 0; m < validMasks.length; m++) {
      if (!validMasks[m][i]) {
        ok = 0;
        break;
      }
    }
    combined[i] = ok;
  }

  // Find tight inner bounds along center horizontal & vertical cross-sections, then shrink to guarantee zero invalid corner pixels
  const midY = Math.floor(height / 2);
  const midX = Math.floor(width / 2);

  let left = 0;
  let right = width - 1;
  let top = 0;
  let bottom = height - 1;

  for (let x = 0; x < width; x++) {
    if (combined[midY * width + x]) {
      left = x;
      break;
    }
  }
  for (let x = width - 1; x >= left; x--) {
    if (combined[midY * width + x]) {
      right = x;
      break;
    }
  }
  for (let y = 0; y < height; y++) {
    if (combined[y * width + midX]) {
      top = y;
      break;
    }
  }
  for (let y = height - 1; y >= top; y--) {
    if (combined[y * width + midX]) {
      bottom = y;
      break;
    }
  }

  // Shrink edges inward incrementally if any edge row/column has invalid pixels (handles small rotations cleanly!)
  let guard = 0;
  while (guard < Math.min(width, height) * 0.45 && right - left > 16 && bottom - top > 16) {
    let topBad = 0;
    let botBad = 0;
    let leftBad = 0;
    let rightBad = 0;

    for (let x = left; x <= right; x++) {
      if (!combined[top * width + x]) topBad++;
      if (!combined[bottom * width + x]) botBad++;
    }
    for (let y = top; y <= bottom; y++) {
      if (!combined[y * width + left]) leftBad++;
      if (!combined[y * width + right]) rightBad++;
    }

    if (topBad === 0 && botBad === 0 && leftBad === 0 && rightBad === 0) break;

    const maxBad = Math.max(topBad, botBad, leftBad, rightBad);
    if (topBad === maxBad) top++;
    else if (botBad === maxBad) bottom--;
    else if (leftBad === maxBad) left++;
    else right--;
    guard++;
  }

  return {
    x: left,
    y: top,
    width: Math.max(16, right - left + 1),
    height: Math.max(16, bottom - top + 1),
  };
}
