import type {
  ColorGradingConfig,
  ColorWheelGrade,
  PointColorSwatch,
} from '../types/editor';

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampByteLocal(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

function smoothstepLocal(edge0: number, edge1: number, x: number): number {
  const t = clampVal((x - edge0) / (edge1 - edge0 || 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

export const DEFAULT_COLOR_WHEEL: ColorWheelGrade = {
  hue: 0,
  saturation: 0,
  luminance: 0,
};

export const DEFAULT_COLOR_GRADING: ColorGradingConfig = {
  shadows: { hue: 0, saturation: 0, luminance: 0 },
  midtones: { hue: 0, saturation: 0, luminance: 0 },
  highlights: { hue: 0, saturation: 0, luminance: 0 },
  blending: 50,
  balance: 0,
};

export function cloneColorGrading(cg?: ColorGradingConfig | null): ColorGradingConfig {
  if (!cg) {
    return {
      shadows: { ...DEFAULT_COLOR_WHEEL },
      midtones: { ...DEFAULT_COLOR_WHEEL },
      highlights: { ...DEFAULT_COLOR_WHEEL },
      blending: 50,
      balance: 0,
    };
  }
  return {
    shadows: {
      hue: clampVal(cg.shadows?.hue ?? 0, 0, 360),
      saturation: clampVal(cg.shadows?.saturation ?? 0, 0, 100),
      luminance: clampVal(cg.shadows?.luminance ?? 0, -100, 100),
    },
    midtones: {
      hue: clampVal(cg.midtones?.hue ?? 0, 0, 360),
      saturation: clampVal(cg.midtones?.saturation ?? 0, 0, 100),
      luminance: clampVal(cg.midtones?.luminance ?? 0, -100, 100),
    },
    highlights: {
      hue: clampVal(cg.highlights?.hue ?? 0, 0, 360),
      saturation: clampVal(cg.highlights?.saturation ?? 0, 0, 100),
      luminance: clampVal(cg.highlights?.luminance ?? 0, -100, 100),
    },
    blending: clampVal(cg.blending ?? 50, 0, 100),
    balance: clampVal(cg.balance ?? 0, -100, 100),
  };
}

export function isWheelNeutral(w?: ColorWheelGrade | null): boolean {
  if (!w) return true;
  return w.saturation <= 0 && w.luminance === 0;
}

export function isColorGradingNeutral(cg?: ColorGradingConfig | null): boolean {
  if (!cg) return true;
  return (
    isWheelNeutral(cg.shadows) &&
    isWheelNeutral(cg.midtones) &&
    isWheelNeutral(cg.highlights)
  );
}

export function clonePointColors(list?: PointColorSwatch[] | null): PointColorSwatch[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  return list.map((s) => ({
    ...s,
    sampleRgb: [s.sampleRgb[0], s.sampleRgb[1], s.sampleRgb[2]],
  }));
}

export function hasActivePointColors(list?: PointColorSwatch[] | null): boolean {
  if (!Array.isArray(list) || list.length === 0) return false;
  return list.some(
    (s) =>
      s.enabled &&
      (s.hueShift !== 0 || s.satShift !== 0 || s.lumShift !== 0)
  );
}

/* ---------------- RGB <-> HSL helpers ---------------- */

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hueToRgbComp(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 0.5) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

export function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s <= 0) {
    const v = clampByteLocal(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByteLocal(hueToRgbComp(p, q, h + 1 / 3) * 255),
    clampByteLocal(hueToRgbComp(p, q, h) * 255),
    clampByteLocal(hueToRgbComp(p, q, h - 1 / 3) * 255),
  ];
}

/* ---------------- 4.1 3-Way Color Grading ---------------- */

export function computeGradingZoneWeights(
  lumaNorm: number,
  blending: number,
  balance: number
): { shadows: number; midtones: number; highlights: number } {
  const l = clampVal(lumaNorm, 0, 1);
  // Balance > 0 pushes mid-crossover darker (highlights cover more range); < 0 pushes brighter
  const midCenter = clampVal(0.5 - (clampVal(balance, -100, 100) / 100) * 0.24, 0.22, 0.78);
  const blendNorm = clampVal(blending, 0, 100) / 100;
  const feather = 0.08 + blendNorm * 0.38;

  const sStart = clampVal(midCenter - 0.16 - feather * 0.65, 0.02, 0.85);
  const sEnd = clampVal(midCenter + feather * 0.55, sStart + 0.04, 0.98);
  const wShadowsRaw = 1 - smoothstepLocal(sStart, sEnd, l);

  const hEnd = clampVal(midCenter + 0.16 + feather * 0.65, 0.15, 0.98);
  const hStart = clampVal(midCenter - feather * 0.55, 0.02, hEnd - 0.04);
  const wHighlightsRaw = smoothstepLocal(hStart, hEnd, l);

  // Midtones smoothly bridge shadows & highlights around midCenter
  const halfSpan = 0.24 + blendNorm * 0.34;
  const distMid = Math.abs(l - midCenter) / halfSpan;
  const wMidRaw = Math.max(0, 1 - smoothstepLocal(0.1, 1.15, distMid));

  const sum = wShadowsRaw + wMidRaw + wHighlightsRaw || 1;
  return {
    shadows: wShadowsRaw / sum,
    midtones: wMidRaw / sum,
    highlights: wHighlightsRaw / sum,
  };
}

function wheelHueSatToTintRgb(hueDeg: number, sat: number): [number, number, number] {
  if (sat <= 0) return [0, 0, 0];
  const [tr, tg, tb] = hslToRgb(hueDeg, 1, 0.5);
  // Zero-mean chromatic offset around neutral 127.5 so pure tint shifts hue without darkening/brightening globally
  const mean = (tr + tg + tb) / 3;
  const amp = (clampVal(sat, 0, 100) / 100) * 0.62;
  return [(tr - mean) * amp, (tg - mean) * amp, (tb - mean) * amp];
}

export interface PreparedColorGrading {
  active: boolean;
  sTint: [number, number, number];
  mTint: [number, number, number];
  hTint: [number, number, number];
  sLum: number;
  mLum: number;
  hLum: number;
  blending: number;
  balance: number;
}

export function prepareColorGrading(cg?: ColorGradingConfig | null): PreparedColorGrading {
  if (!cg || isColorGradingNeutral(cg)) {
    return {
      active: false,
      sTint: [0, 0, 0],
      mTint: [0, 0, 0],
      hTint: [0, 0, 0],
      sLum: 0,
      mLum: 0,
      hLum: 0,
      blending: 50,
      balance: 0,
    };
  }
  return {
    active: true,
    sTint: wheelHueSatToTintRgb(cg.shadows.hue, cg.shadows.saturation),
    mTint: wheelHueSatToTintRgb(cg.midtones.hue, cg.midtones.saturation),
    hTint: wheelHueSatToTintRgb(cg.highlights.hue, cg.highlights.saturation),
    sLum: (clampVal(cg.shadows.luminance, -100, 100) / 100) * 48,
    mLum: (clampVal(cg.midtones.luminance, -100, 100) / 100) * 48,
    hLum: (clampVal(cg.highlights.luminance, -100, 100) / 100) * 48,
    blending: cg.blending ?? 50,
    balance: cg.balance ?? 0,
  };
}

export function applyColorGradingToPixel(
  r: number,
  g: number,
  b: number,
  cg: PreparedColorGrading
): [number, number, number] {
  if (!cg.active) return [r, g, b];

  const luma = clampVal((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, 0, 1);
  const w = computeGradingZoneWeights(luma, cg.blending, cg.balance);

  // Protect pure clipped white/pure black extremes gently for chromatic tinting while keeping luminance shifts responsive
  const tintEnv = 0.25 + 0.75 * (1 - Math.pow(Math.abs(luma * 2 - 1), 3));

  const dr = (cg.sTint[0] * w.shadows + cg.mTint[0] * w.midtones + cg.hTint[0] * w.highlights) * tintEnv;
  const dg = (cg.sTint[1] * w.shadows + cg.mTint[1] * w.midtones + cg.hTint[1] * w.highlights) * tintEnv;
  const db = (cg.sTint[2] * w.shadows + cg.mTint[2] * w.midtones + cg.hTint[2] * w.highlights) * tintEnv;

  const dl = cg.sLum * w.shadows + cg.mLum * w.midtones + cg.hLum * w.highlights;

  return [r + dr + dl, g + dg + dl, b + db + dl];
}

export const BUILTIN_COLOR_GRADING_PRESETS: Array<{
  id: string;
  name: string;
  config: ColorGradingConfig;
}> = [
  {
    id: 'teal-orange',
    name: '青橙电影',
    config: {
      shadows: { hue: 196, saturation: 44, luminance: -6 },
      midtones: { hue: 28, saturation: 18, luminance: 4 },
      highlights: { hue: 36, saturation: 38, luminance: 8 },
      blending: 58,
      balance: 8,
    },
  },
  {
    id: 'warm-film',
    name: '暖阳复古',
    config: {
      shadows: { hue: 225, saturation: 20, luminance: 6 },
      midtones: { hue: 40, saturation: 32, luminance: 5 },
      highlights: { hue: 48, saturation: 42, luminance: 10 },
      blending: 62,
      balance: 15,
    },
  },
  {
    id: 'nordic-cool',
    name: '冷峻银灰',
    config: {
      shadows: { hue: 215, saturation: 34, luminance: -8 },
      midtones: { hue: 208, saturation: 14, luminance: -2 },
      highlights: { hue: 198, saturation: 18, luminance: 6 },
      blending: 50,
      balance: -10,
    },
  },
  {
    id: 'neon-night',
    name: '夜景霓虹',
    config: {
      shadows: { hue: 265, saturation: 42, luminance: -4 },
      midtones: { hue: 190, saturation: 28, luminance: 2 },
      highlights: { hue: 325, saturation: 46, luminance: 10 },
      blending: 48,
      balance: 0,
    },
  },
];

/* ---------------- 4.3 Point Color Selection & Adjustment ---------------- */

export function createPointColorFromRgb(
  r: number,
  g: number,
  b: number,
  id: string,
  name?: string
): PointColorSwatch {
  const [h, s, l] = rgbToHsl(r, g, b);
  const toHex = (n: number) => clampByteLocal(n).toString(16).padStart(2, '0').toUpperCase();
  return {
    id,
    name: name || `取样色 ${Math.round(h)}°`,
    sampleHex: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
    sampleRgb: [clampByteLocal(r), clampByteLocal(g), clampByteLocal(b)],
    targetHue: Number(h.toFixed(1)),
    targetSat: Number(s.toFixed(3)),
    targetLum: Number(l.toFixed(3)),
    range: 45,
    hueShift: 0,
    satShift: 0,
    lumShift: 0,
    enabled: true,
  };
}

export function evaluatePointColorWeight(
  hDeg: number,
  s: number,
  l: number,
  swatch: PointColorSwatch
): number {
  const rangeNorm = clampVal(swatch.range, 5, 100) / 100;
  const hueSigma = 8 + rangeNorm * 58;
  const satSigma = 0.14 + rangeNorm * 0.85;
  const lumSigma = 0.22 + rangeNorm * 0.95;

  let dh = Math.abs(hDeg - swatch.targetHue);
  if (dh > 180) dh = 360 - dh;

  // When target color is chromatic, attenuate hue influence gently for near-achromatic grays
  const hueTerm = swatch.targetSat < 0.06 ? 0 : dh / hueSigma;
  const satTerm = ((s - swatch.targetSat) / satSigma) * 0.78;
  const lumTerm = ((l - swatch.targetLum) / lumSigma) * 0.48;

  const dist = Math.sqrt(hueTerm * hueTerm + satTerm * satTerm + lumTerm * lumTerm);
  const w = 1 - smoothstepLocal(0.22, 1.35, dist);

  // If picking chromatic color, protect pure gray pixels (unless swatch itself is neutral)
  if (swatch.targetSat >= 0.1 && s < 0.04) {
    return w * (s / 0.04);
  }
  return w;
}

export function applyPointColorsToPixel(
  r: number,
  g: number,
  b: number,
  swatches: PointColorSwatch[]
): [number, number, number] {
  const active = swatches.filter(
    (sw) => sw.enabled && (sw.hueShift !== 0 || sw.satShift !== 0 || sw.lumShift !== 0)
  );
  if (active.length === 0) return [r, g, b];

  const [h, s, l] = rgbToHsl(r, g, b);
  let totalWeight = 0;
  let hueDelta = 0;
  let satDelta = 0;
  let lumDelta = 0;

  for (let i = 0; i < active.length; i++) {
    const sw = active[i];
    const w = evaluatePointColorWeight(h, s, l, sw);
    if (w > 0.004) {
      hueDelta += sw.hueShift * w;
      satDelta += sw.satShift * w;
      lumDelta += sw.lumShift * w;
      totalWeight += w;
    }
  }

  if (totalWeight <= 0.004) return [r, g, b];
  const scale = totalWeight > 1 ? 1 / totalWeight : 1;

  const nextH = h + (hueDelta * scale / 100) * 65;
  const nextS = clampVal(s * (1 + (satDelta * scale) / 100), 0, 1);
  const nextL = clampVal(l + ((lumDelta * scale) / 100) * 0.42, 0, 1);
  return hslToRgb(nextH, nextS, nextL);
}

/**
 * Renders a non-destructive selection visualization over `rgba` for the given PointColorSwatch:
 * matched colors remain in full chromatic saturation, while out-of-range pixels dim & desaturate.
 */
export function applyPointColorMaskOverlay(
  rgba: Uint8ClampedArray,
  swatch: PointColorSwatch
): void {
  const len = rgba.length / 4;
  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    if (rgba[idx + 3] === 0) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    const w = evaluatePointColorWeight(h, s, l, swatch);
    if (w < 0.99) {
      const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const dimmed = gray * 0.35;
      rgba[idx] = clampByteLocal(dimmed + (r - dimmed) * w);
      rgba[idx + 1] = clampByteLocal(dimmed + (g - dimmed) * w);
      rgba[idx + 2] = clampByteLocal(dimmed + (b - dimmed) * w);
    }
  }
}

/* ---------------- 4.2 Texture (Band-Pass Micro Detail) ---------------- */

function boxBlurSingleChannel(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const inv = 1 / (r * 2 + 1);

  for (let y = 0; y < h; y++) {
    const rowBase = y * w;
    let sum = 0;
    for (let kx = -r; kx <= r; kx++) {
      sum += src[rowBase + clampVal(kx, 0, w - 1)];
    }
    for (let x = 0; x < w; x++) {
      tmp[rowBase + x] = sum * inv;
      const addX = clampVal(x + r + 1, 0, w - 1);
      const subX = clampVal(x - r, 0, w - 1);
      sum += src[rowBase + addX] - src[rowBase + subX];
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let ky = -r; ky <= r; ky++) {
      sum += tmp[clampVal(ky, 0, h - 1) * w + x];
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum * inv;
      const addY = clampVal(y + r + 1, 0, h - 1);
      const subY = clampVal(y - r, 0, h - 1);
      sum += tmp[addY * w + x] - tmp[subY * w + x];
    }
  }

  return out;
}

/**
 * Applies multi-scale band-pass Texture enhancement/smoothing (-100..+100) on luminance
 * so fine skin/fabric/stone texture is boosted or softened without coarse edge halos.
 */
export function applyTextureToPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  texture: number
): void {
  if (texture === 0 || width <= 4 || height <= 4) return;
  const len = width * height;
  const luma = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    luma[i] = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
  }

  const resRad = Math.max(1, Math.round(Math.max(width, height) / 700));
  const fineBlur = boxBlurSingleChannel(luma, width, height, resRad);
  const medBlur = boxBlurSingleChannel(luma, width, height, resRad * 2 + 1);

  const tNorm = clampVal(texture, -100, 100) / 100;

  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    if (rgba[idx + 3] === 0) continue;

    const y = luma[i];
    const fineBand = y - fineBlur[i];
    const medBand = fineBlur[i] - medBlur[i];
    // Edge damping protects sharp boundaries from ringing/haloing while keeping micro-textures vivid
    const macroEdge = Math.abs(y - medBlur[i]);
    const edgeProtect = 1 / (1 + Math.pow(macroEdge / 38, 2));

    const microSignal = fineBand * 0.62 + medBand * 0.58;
    let delta: number;
    if (tNorm > 0) {
      delta = microSignal * tNorm * 1.65 * (0.3 + 0.7 * edgeProtect);
    } else {
      // Negative Texture smooths medium-fine pores/roughness while keeping major contours crisp
      delta = microSignal * tNorm * 1.15 * (0.25 + 0.75 * edgeProtect);
    }

    rgba[idx] = clampByteLocal(rgba[idx] + delta);
    rgba[idx + 1] = clampByteLocal(rgba[idx + 1] + delta);
    rgba[idx + 2] = clampByteLocal(rgba[idx + 2] + delta);
  }
}

/* ---------------- 4.2 Dehaze (Dark Channel Prior Transmission Recovery) ---------------- */

export interface DehazeEstimate {
  airR: number;
  airG: number;
  airB: number;
  dw: number;
  dh: number;
  smoothDark: Float32Array;
}

export function estimateDehazeAtmosphere(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): DehazeEstimate | null {
  if (width <= 4 || height <= 4) return null;

  const maxDim = Math.max(width, height);
  const dsScale = Math.min(1, 220 / maxDim);
  const dw = Math.max(8, Math.round(width * dsScale));
  const dh = Math.max(8, Math.round(height * dsScale));
  const dLen = dw * dh;

  const darkMap = new Float32Array(dLen);
  const brightSamples: Array<{ d: number; r: number; g: number; b: number }> = [];

  for (let y = 0; y < dh; y++) {
    const sy = Math.min(height - 1, Math.round((y / Math.max(1, dh - 1)) * (height - 1)));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(width - 1, Math.round((x / Math.max(1, dw - 1)) * (width - 1)));
      const sIdx = (sy * width + sx) * 4;
      const a = rgba[sIdx + 3];
      if (a === 0) continue;
      const r = rgba[sIdx] / 255;
      const g = rgba[sIdx + 1] / 255;
      const b = rgba[sIdx + 2] / 255;
      const minCh = Math.min(r, g, b);
      darkMap[y * dw + x] = minCh;
      brightSamples.push({ d: minCh, r, g, b });
    }
  }

  if (brightSamples.length === 0) return null;

  // Estimate atmospheric light A from top 0.5% highest dark-channel pixels
  brightSamples.sort((a, b) => b.d - a.d);
  const topCount = Math.max(1, Math.floor(brightSamples.length * 0.005));
  let airR = 0;
  let airG = 0;
  let airB = 0;
  for (let i = 0; i < topCount; i++) {
    airR += brightSamples[i].r;
    airG += brightSamples[i].g;
    airB += brightSamples[i].b;
  }
  airR = clampVal(airR / topCount, 0.72, 0.98);
  airG = clampVal(airG / topCount, 0.72, 0.98);
  airB = clampVal(airB / topCount, 0.72, 0.98);

  // Local patch minimum followed by soft box blur to suppress edge halos
  const patchRad = Math.max(2, Math.round(Math.max(dw, dh) / 48));
  const eroded = new Float32Array(dLen);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.max(0, y - patchRad);
    const y1 = Math.min(dh - 1, y + patchRad);
    for (let x = 0; x < dw; x++) {
      const x0 = Math.max(0, x - patchRad);
      const x1 = Math.min(dw - 1, x + patchRad);
      let m = 1;
      for (let py = y0; py <= y1; py++) {
        const row = py * dw;
        for (let px = x0; px <= x1; px++) {
          if (darkMap[row + px] < m) m = darkMap[row + px];
        }
      }
      eroded[y * dw + x] = m;
    }
  }

  const smoothDark = boxBlurSingleChannel(eroded, dw, dh, Math.max(3, patchRad * 2));
  return { airR, airG, airB, dw, dh, smoothDark };
}

/**
 * Applies physical Dark Channel Prior Dehaze (-100..+100) in-place on `rgba`.
 * Positive values recover distant contrast, color saturation, and atmospheric clarity;
 * Negative values introduce natural atmospheric haze/mist.
 */
export function applyDehazeToPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  dehaze: number
): void {
  if (dehaze === 0 || width <= 4 || height <= 4) return;
  const est = estimateDehazeAtmosphere(rgba, width, height);
  if (!est) return;

  const { airR, airG, airB, dw, dh, smoothDark } = est;
  const strength = clampVal(dehaze, -100, 100) / 100;
  const invW = (dw - 1) / Math.max(1, width - 1);
  const invH = (dh - 1) / Math.max(1, height - 1);

  if (strength > 0) {
    const omega = 0.88 * strength;
    const minT = 0.24;
    const satBoost = 1 + strength * 0.14;

    for (let y = 0; y < height; y++) {
      const fy = y * invH;
      const y0 = Math.min(dh - 2, fy | 0);
      const wy = fy - y0;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] === 0) continue;

        const fx = x * invW;
        const x0 = Math.min(dw - 2, fx | 0);
        const wx = fx - x0;
        const dIdx = y0 * dw + x0;
        const dVal =
          (smoothDark[dIdx] * (1 - wx) + smoothDark[dIdx + 1] * wx) * (1 - wy) +
          (smoothDark[dIdx + dw] * (1 - wx) + smoothDark[dIdx + dw + 1] * wx) * wy;

        const t = Math.max(minT, 1 - omega * dVal);
        let nr = (rgba[idx] / 255 - airR) / t + airR;
        let ng = (rgba[idx + 1] / 255 - airG) / t + airG;
        let nb = (rgba[idx + 2] / 255 - airB) / t + airB;

        // Gentle shadow/saturation balance after atmospheric veil subtraction
        const luma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
        nr = luma + (nr - luma) * satBoost;
        ng = luma + (ng - luma) * satBoost;
        nb = luma + (nb - luma) * satBoost;

        rgba[idx] = clampByteLocal(nr * 255);
        rgba[idx + 1] = clampByteLocal(ng * 255);
        rgba[idx + 2] = clampByteLocal(nb * 255);
      }
    }
  } else {
    // Negative Dehaze: blend pixel cleanly into bright atmospheric haze veil
    const hazeAmt = -strength * 0.68;
    const hazeR = 238;
    const hazeG = 242;
    const hazeB = 247;
    for (let y = 0; y < height; y++) {
      const fy = y * invH;
      const y0 = Math.min(dh - 2, fy | 0);
      const wy = fy - y0;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] === 0) continue;
        const fx = x * invW;
        const x0 = Math.min(dw - 2, fx | 0);
        const wx = fx - x0;
        const dIdx = y0 * dw + x0;
        const dVal =
          (smoothDark[dIdx] * (1 - wx) + smoothDark[dIdx + 1] * wx) * (1 - wy) +
          (smoothDark[dIdx + dw] * (1 - wx) + smoothDark[dIdx + dw + 1] * wx) * wy;

        const mix = clampVal(hazeAmt * (0.45 + 0.55 * dVal), 0, 0.82);
        rgba[idx] = clampByteLocal(rgba[idx] * (1 - mix) + hazeR * mix);
        rgba[idx + 1] = clampByteLocal(rgba[idx + 1] * (1 - mix) + hazeG * mix);
        rgba[idx + 2] = clampByteLocal(rgba[idx + 2] * (1 - mix) + hazeB * mix);
      }
    }
  }
}
