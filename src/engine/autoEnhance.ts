import { clamp, clampByte } from './adjustments';
import type {
  Adjustments,
  AutoAdjustResult,
  AutoEnhanceAction,
  AutoWbStrategy,
  ExifMetadata,
  ImageStats,
} from '../types/editor';

export interface AutoEnhanceOptions {
  isRaw?: boolean;
  wbStrategy?: AutoWbStrategy;
  exif?: ExifMetadata | null;
}

/**
 * Computes comprehensive luminance, color, dynamic-range, saturation,
 * and spatial edge/noise statistics from an RGBA buffer.
 */
export function analyzeImageStatistics(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  isRaw = false
): ImageStats {
  const lumaHist = new Uint32Array(256);
  const totalPixels = Math.max(1, width * height);

  let validCount = 0;
  let sumLuma = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  let highSatCount = 0;
  let highlightClipCount = 0;
  let shadowClipCount = 0;

  // First pass: histogram, RGB averages, saturation
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    if (rgba[idx + 3] < 16) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lumaByte = clampByte(luma);
    lumaHist[lumaByte]++;

    validCount++;
    sumLuma += luma;
    sumR += r;
    sumG += g;
    sumB += b;

    if (lumaByte >= 242) highlightClipCount++;
    if (lumaByte <= 18) shadowClipCount++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    sumSat += sat;
    if (sat > 0.62) highSatCount++;
  }

  const safeCount = Math.max(1, validCount);

  // Quantiles from luminance histogram
  const findQuantile = (q: number): number => {
    const target = safeCount * q;
    let acc = 0;
    for (let bin = 0; bin < 256; bin++) {
      acc += lumaHist[bin];
      if (acc >= target) return bin;
    }
    return 255;
  };

  const p01 = findQuantile(0.01);
  const p05 = findQuantile(0.05);
  const medianLuma = findQuantile(0.5);
  const p95 = findQuantile(0.95);
  const p99 = findQuantile(0.99);

  // White Patch pass: average high-luminance, low-chroma neutral candidates
  const brightFloor = Math.max(170, p95 - 18);
  let wpR = 0;
  let wpG = 0;
  let wpB = 0;
  let wpCount = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    if (rgba[idx + 3] < 16) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Exclude saturated highlights & clipped 255 pixels
    const chromaRatio = maxC > 0 ? (maxC - minC) / maxC : 0;
    if (luma >= brightFloor && maxC < 252 && chromaRatio < 0.28) {
      wpR += r;
      wpG += g;
      wpB += b;
      wpCount++;
    }
  }

  // Edge energy & flat-area noise estimate via 4-neighbor Laplacian
  let edgeSum = 0;
  let edgeSamples = 0;
  let noiseSum = 0;
  let noiseSamples = 0;

  if (width > 2 && height > 2) {
    const rowStride = width * 4;
    for (let y = 1; y < height - 1; y += 2) {
      for (let x = 1; x < width - 1; x += 2) {
        const idx = y * rowStride + x * 4;
        if (rgba[idx + 3] < 16) continue;

        const c = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
        const l = 0.299 * rgba[idx - 4] + 0.587 * rgba[idx - 3] + 0.114 * rgba[idx - 2];
        const r = 0.299 * rgba[idx + 4] + 0.587 * rgba[idx + 5] + 0.114 * rgba[idx + 6];
        const t =
          0.299 * rgba[idx - rowStride] +
          0.587 * rgba[idx - rowStride + 1] +
          0.114 * rgba[idx - rowStride + 2];
        const b =
          0.299 * rgba[idx + rowStride] +
          0.587 * rgba[idx + rowStride + 1] +
          0.114 * rgba[idx + rowStride + 2];

        const grad = Math.abs(r - l) + Math.abs(b - t);
        const lap = Math.abs(4 * c - (l + r + t + b));
        edgeSum += grad;
        edgeSamples++;
        if (grad < 14) {
          noiseSum += lap;
          noiseSamples++;
        }
      }
    }
  }

  return {
    pixelCount: validCount,
    isRaw,
    lumaHist,
    meanLuma: sumLuma / safeCount,
    medianLuma,
    p01,
    p05,
    p95,
    p99,
    highlightClipRatio: highlightClipCount / safeCount,
    shadowClipRatio: shadowClipCount / safeCount,
    meanR: sumR / safeCount,
    meanG: sumG / safeCount,
    meanB: sumB / safeCount,
    whitePatchR: wpCount > 0 ? wpR / wpCount : sumR / safeCount,
    whitePatchG: wpCount > 0 ? wpG / wpCount : sumG / safeCount,
    whitePatchB: wpCount > 0 ? wpB / wpCount : sumB / safeCount,
    whitePatchCount: wpCount,
    meanSat: sumSat / safeCount,
    highSatRatio: highSatCount / safeCount,
    edgeEnergy: edgeSamples > 0 ? edgeSum / edgeSamples : 12,
    noiseEstimate: noiseSamples > 0 ? noiseSum / noiseSamples : 4,
  };
}

/**
 * 1. Auto Brightness: gently aligns perceptual midtone luminance toward balanced level.
 */
export function computeAutoBrightness(stats: ImageStats): Pick<Adjustments, 'brightness'> {
  const target = 124;
  const perceptual = stats.medianLuma * 0.65 + stats.meanLuma * 0.35;
  const diff = target - perceptual;
  // Dampen to avoid harsh clipping when highlights are already bright
  const highlightSafety = stats.p95 > 232 && diff > 0 ? 0.5 : 1;
  const rawShift = (diff / 128) * 52 * highlightSafety;
  const brightness = clamp(Math.round(rawShift), -42, 42);
  return { brightness: Math.abs(brightness) <= 2 ? 0 : brightness };
}

/**
 * 2. Auto Exposure: computes conservative EV offset from midtone median + highlight headroom.
 */
export function computeAutoExposure(stats: ImageStats): Pick<Adjustments, 'exposure'> {
  const targetMid = 122;
  const safeCurrent = Math.max(18, stats.medianLuma * 0.7 + stats.meanLuma * 0.3);
  const rawEv = Math.log2(targetMid / safeCurrent);

  // RAW files have slightly wider recovery headroom than baked JPEGs
  const damping = stats.isRaw ? 0.68 : 0.54;
  let ev = rawEv * damping;

  // Prevent pushing highlights into blown-out clipping
  if (ev > 0 && stats.p95 > 230) {
    const headroom = Math.max(0.15, (248 - stats.p95) / 36);
    ev = Math.min(ev, headroom);
  }
  if (ev < 0 && stats.p05 < 16) {
    ev = Math.max(ev, -0.35);
  }

  const rounded = Number(clamp(ev, -1.8, 1.8).toFixed(2));
  return { exposure: Math.abs(rounded) < 0.05 ? 0 : rounded };
}

/**
 * 3. Auto Contrast: expands compressed effective dynamic range (p01..p99) without clipping.
 */
export function computeAutoContrast(
  stats: ImageStats
): Pick<Adjustments, 'contrast' | 'whites' | 'blacks'> {
  const span = Math.max(1, stats.p99 - stats.p01);
  // Target healthy dynamic span ~ 215
  let contrast = 0;
  if (span < 205) {
    contrast = Math.round(clamp(((205 - span) / 145) * 42, 4, 38));
  } else if (span > 246 && stats.highlightClipRatio > 0.08 && stats.shadowClipRatio > 0.08) {
    contrast = -10;
  }

  // Gentle white/black point stretching away from 1%/99% quantiles
  const whites =
    stats.p99 < 236 ? Math.round(clamp(((242 - stats.p99) / 60) * 28, 0, 26)) : 0;
  const blacks =
    stats.p01 > 16 ? -Math.round(clamp(((stats.p01 - 12) / 55) * 24, 0, 22)) : 0;

  return { contrast, whites, blacks };
}

/**
 * 4. Auto Highlights & Shadows: recovers bright areas and lifts crushed shadows.
 */
export function computeAutoHighlightsShadows(
  stats: ImageStats
): Pick<Adjustments, 'highlights' | 'shadows'> {
  let highlights = 0;
  let shadows = 0;

  if (stats.p95 > 212 || stats.highlightClipRatio > 0.03) {
    const over = Math.max(0, stats.p95 - 205) / 50 + stats.highlightClipRatio * 1.4;
    const strength = stats.isRaw ? 46 : 36;
    highlights = -Math.round(clamp(over * strength, 6, 65));
  }

  if (stats.p05 < 46 || stats.shadowClipRatio > 0.05) {
    const under = Math.max(0, 48 - stats.p05) / 48 + stats.shadowClipRatio * 1.2;
    const strength = stats.isRaw ? 44 : 34;
    shadows = Math.round(clamp(under * strength, 6, 60));
  }

  return { highlights, shadows };
}

/**
 * 5. Auto Saturation: prefers natural Vibrance so muted photos gain life without clipping skin/vivid tones.
 */
export function computeAutoSaturation(
  stats: ImageStats
): Pick<Adjustments, 'vibrance' | 'saturation'> {
  const targetSat = 0.34;
  let vibrance = 0;
  let saturation = 0;

  if (stats.meanSat < targetSat) {
    const deficit = (targetSat - stats.meanSat) / targetSat;
    vibrance = Math.round(clamp(deficit * 44, 6, 38));
    if (stats.meanSat < 0.18) {
      saturation = Math.round(clamp(deficit * 14, 2, 12));
    }
  } else if (stats.meanSat > 0.56 || stats.highSatRatio > 0.35) {
    // Already very vivid -> pull back slightly to avoid oversaturation
    saturation = -Math.round(clamp((stats.meanSat - 0.5) * 32, 4, 16));
  } else {
    vibrance = 6;
  }

  return { vibrance, saturation };
}

/**
 * 6. Auto White Balance: Gray World + White Patch neutral estimation, with RAW-aware damping.
 */
export function computeAutoWhiteBalance(
  stats: ImageStats,
  strategy: AutoWbStrategy = 'auto',
  exif?: ExifMetadata | null
): Pick<Adjustments, 'temperature' | 'tint'> {
  const gwAvg = (stats.meanR + stats.meanG + stats.meanB) / 3 || 1;
  const gwTemp = ((stats.meanB - stats.meanR) / Math.max(gwAvg, 32)) * 88;
  const gwTint = ((stats.meanG - (stats.meanR + stats.meanB) * 0.5) / Math.max(gwAvg, 32)) * 82;

  const hasReliableWp = stats.whitePatchCount >= Math.max(12, stats.pixelCount * 0.005);
  const wpAvg = (stats.whitePatchR + stats.whitePatchG + stats.whitePatchB) / 3 || 1;
  const wpTemp = ((stats.whitePatchB - stats.whitePatchR) / Math.max(wpAvg, 40)) * 95;
  const wpTint =
    ((stats.whitePatchG - (stats.whitePatchR + stats.whitePatchB) * 0.5) / Math.max(wpAvg, 40)) * 88;

  let rawTemp = gwTemp;
  let rawTint = gwTint;

  if (strategy === 'white-patch' && hasReliableWp) {
    rawTemp = wpTemp;
    rawTint = wpTint;
  } else if (strategy === 'auto') {
    const wpWeight = hasReliableWp ? 0.45 : 0.15;
    rawTemp = gwTemp * (1 - wpWeight) + wpTemp * wpWeight;
    rawTint = gwTint * (1 - wpWeight) + wpTint * wpWeight;
  }

  // Prevent erasing intentional warm sunset / cool twilight mood completely:
  // cap and dampen gently (even gentler when RAW camera profile metadata is present)
  const moodDamp = stats.isRaw || exif?.cameraMake ? 0.62 : 0.72;
  const temperature = clamp(Math.round(rawTemp * moodDamp), -55, 55);
  const tint = clamp(Math.round(rawTint * moodDamp), -40, 40);

  return {
    temperature: Math.abs(temperature) <= 2 ? 0 : temperature,
    tint: Math.abs(tint) <= 2 ? 0 : tint,
  };
}

/**
 * 7. Auto Sharpen: analyzes edge gradient energy & flat-area noise to apply clean edge sharpening.
 */
export function computeAutoSharpen(
  stats: ImageStats
): Pick<Adjustments, 'clarity' | 'sharpen' | 'sharpenRadius' | 'sharpenThreshold'> {
  // Typical crisp photo edgeEnergy ~ 18..35; soft photo < 14
  const softness = clamp((24 - stats.edgeEnergy) / 18, 0, 1);
  const noisePenalty = clamp((stats.noiseEstimate - 5) / 14, 0, 0.65);

  const sharpen = Math.round(clamp(14 + softness * 26 - noisePenalty * 14, 8, 42));
  const clarity = Math.round(clamp(6 + softness * 14 - noisePenalty * 8, 0, 20));
  const sharpenRadius = Number((stats.isRaw ? 1.1 : 1.0).toFixed(1));
  const sharpenThreshold = Math.round(clamp(10 + stats.noiseEstimate * 1.4, 10, 34));

  return { clarity, sharpen, sharpenRadius, sharpenThreshold };
}

/**
 * Unified one-click Auto Enhance analyzer combining all statistical modules
 * into balanced, non-destructive Adjustments.
 */
export class AutoAdjustEngine {
  analyze(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    options: AutoEnhanceOptions = {}
  ): AutoAdjustResult {
    const stats = analyzeImageStatistics(rgba, width, height, Boolean(options.isRaw));
    const exp = computeAutoExposure(stats);
    const bright = computeAutoBrightness(stats);
    const contrast = computeAutoContrast(stats);
    const hlSh = computeAutoHighlightsShadows(stats);
    const sat = computeAutoSaturation(stats);
    const wb = computeAutoWhiteBalance(stats, options.wbStrategy ?? 'auto', options.exif);
    const sharp = computeAutoSharpen(stats);

    // Coordinate exposure + brightness so both don't double-brighten the midtones
    const balancedBrightness =
      Math.abs(exp.exposure) > 0.12
        ? Math.round(bright.brightness * 0.35)
        : bright.brightness;

    return {
      exposure: exp.exposure,
      brightness: balancedBrightness,
      contrast: contrast.contrast,
      highlights: hlSh.highlights,
      shadows: hlSh.shadows,
      whites: contrast.whites,
      blacks: contrast.blacks,
      saturation: sat.saturation,
      vibrance: sat.vibrance,
      temperature: wb.temperature,
      tint: wb.tint,
      clarity: sharp.clarity,
      sharpen: sharp.sharpen,
      sharpenRadius: sharp.sharpenRadius,
      sharpenThreshold: sharp.sharpenThreshold,
    };
  }

  applyAction(
    current: Adjustments,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    action: AutoEnhanceAction,
    options: AutoEnhanceOptions = {}
  ): Adjustments {
    if (action === 'all') {
      const res = this.analyze(rgba, width, height, options);
      return { ...current, ...res };
    }

    const stats = analyzeImageStatistics(rgba, width, height, Boolean(options.isRaw));
    switch (action) {
      case 'brightness':
        return { ...current, ...computeAutoBrightness(stats) };
      case 'exposure':
        return { ...current, ...computeAutoExposure(stats) };
      case 'contrast':
        return { ...current, ...computeAutoContrast(stats) };
      case 'highlightsShadows':
        return { ...current, ...computeAutoHighlightsShadows(stats) };
      case 'saturation':
        return { ...current, ...computeAutoSaturation(stats) };
      case 'whiteBalance':
        return {
          ...current,
          ...computeAutoWhiteBalance(stats, options.wbStrategy ?? 'auto', options.exif),
        };
      case 'sharpen':
        return { ...current, ...computeAutoSharpen(stats) };
    }
  }
}

export const autoAdjustEngine = new AutoAdjustEngine();
