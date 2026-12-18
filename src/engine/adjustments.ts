import {
  applyGeometryAndLensToPixels,
  applyRetouchStrokesToPixels,
  cloneGeometry,
  computeClippingStats,
  DEFAULT_GEOMETRY,
  isGeometryNeutral,
} from './geometryAndRetouch';
import {
  applyFilmLabToPixels,
  cloneFilmLabConfig,
  DEFAULT_FILM_LAB_CONFIG,
  hashFilmLabConfig,
  isFilmLabNeutral,
} from './filmEngine';
import {
  applyColorGradingToPixel,
  applyDehazeToPixels,
  applyPointColorsToPixel,
  applyTextureToPixels,
  cloneColorGrading,
  clonePointColors,
  hasActivePointColors,
  isColorGradingNeutral,
  prepareColorGrading,
} from './colorScience';
import type {
  Adjustments,
  ColorGradingConfig,
  CropAspectRatio,
  CropRect,
  CurvePoint,
  FilmLabConfig,
  FilterConfig,
  FilterPreset,
  GeometryConfig,
  HslAdjustments,
  HslColorKey,
  Layer,
  LocalMask,
  LocalMaskAdjustments,
  PointColorSwatch,
  ProjectState,
  RawDevelopConfig,
  RawWbPreset,
  RetouchStroke,
  SerializedEditSnapshot,
  SerializedHistoryState,
  ToneCurves,
} from '../types/editor';

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  clarity: 0,
  texture: 0,
  dehaze: 0,
  sharpen: 0,
  sharpenRadius: 1.0,
  sharpenThreshold: 12,
  denoiseLuma: 0,
  denoiseColor: 0,
};

export const DEFAULT_CURVES: ToneCurves = {
  rgb: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
  red: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
  green: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
  blue: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
};

export const DEFAULT_HSL: HslAdjustments = {
  red: { hue: 0, saturation: 0, luminance: 0 },
  orange: { hue: 0, saturation: 0, luminance: 0 },
  yellow: { hue: 0, saturation: 0, luminance: 0 },
  green: { hue: 0, saturation: 0, luminance: 0 },
  cyan: { hue: 0, saturation: 0, luminance: 0 },
  blue: { hue: 0, saturation: 0, luminance: 0 },
  purple: { hue: 0, saturation: 0, luminance: 0 },
  magenta: { hue: 0, saturation: 0, luminance: 0 },
};

export const DEFAULT_MASK_ADJUSTMENTS: LocalMaskAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  clarity: 0,
};

export const DEFAULT_RAW_DEVELOP: RawDevelopConfig = {
  highlightRecovery: 0,
  blackPoint: 0,
  whitePoint: 0,
  wbPreset: 'as-shot',
  demosaic: 'ahd',
  neutralBaseline: false,
};

export function cloneRawDevelopConfig(cfg?: RawDevelopConfig): RawDevelopConfig {
  return cfg ? { ...DEFAULT_RAW_DEVELOP, ...cfg } : { ...DEFAULT_RAW_DEVELOP };
}

export function isRawDevelopNeutral(cfg?: RawDevelopConfig): boolean {
  if (!cfg) return true;
  return (
    cfg.highlightRecovery === 0 &&
    cfg.blackPoint === 0 &&
    cfg.whitePoint === 0 &&
    cfg.wbPreset === 'as-shot' &&
    cfg.neutralBaseline === DEFAULT_RAW_DEVELOP.neutralBaseline
  );
}

export function getRawWbPresetMultipliers(preset: RawWbPreset): [number, number, number] {
  switch (preset) {
    case 'daylight':
      return [1.02, 1.0, 0.96];
    case 'cloudy':
      return [1.09, 1.0, 0.89];
    case 'tungsten':
      return [0.76, 1.0, 1.32];
    case 'fluorescent':
      return [0.94, 0.93, 1.12];
    case 'auto':
      return [1.0, 1.0, 1.0];
    case 'as-shot':
    default:
      return [1.0, 1.0, 1.0];
  }
}

export function mapDemosaicToLibRawQual(demosaic: RawDevelopConfig['demosaic']): number {
  switch (demosaic) {
    case 'linear':
      return 0;
    case 'dcb':
      return 4;
    case 'dht':
      return 11;
    case 'ahd':
    default:
      return 3;
  }
}

export const BUILTIN_FILTER_PRESETS: FilterPreset[] = [
  {
    id: 'fresh',
    name: '清新',
    category: '自然',
    adjustments: {
      exposure: 0.25,
      brightness: 8,
      contrast: 8,
      vibrance: 24,
      highlights: -10,
      shadows: 18,
      temperature: -6,
    },
  },
  {
    id: 'soft',
    name: '柔和',
    category: '自然',
    adjustments: {
      contrast: -18,
      highlights: -15,
      shadows: 20,
      blacks: 14,
      saturation: -10,
    },
    soften: 22,
  },
  {
    id: 'film',
    name: '胶片',
    category: '复古',
    adjustments: {
      contrast: 14,
      highlights: -12,
      shadows: 10,
      blacks: 16,
      saturation: -12,
      temperature: 14,
      tint: 6,
    },
    sepia: 0.16,
    grain: 26,
    vignette: 20,
  },
  {
    id: 'warm',
    name: '暖色',
    category: '复古',
    adjustments: {
      temperature: 34,
      tint: 8,
      exposure: 0.15,
      vibrance: 16,
      shadows: 10,
    },
    sepia: 0.1,
  },
  {
    id: 'bw_classic',
    name: '经典黑白',
    category: '黑白',
    adjustments: {
      contrast: 16,
      highlights: -8,
      shadows: 10,
    },
    grayscale: 1,
  },
  {
    id: 'bw_high',
    name: '高对比黑白',
    category: '黑白',
    adjustments: {
      contrast: 46,
      whites: 18,
      blacks: -22,
      clarity: 28,
    },
    grayscale: 1,
    vignette: 22,
  },
  {
    id: 'portrait_soft',
    name: '柔肤',
    category: '人像',
    adjustments: {
      exposure: 0.2,
      contrast: -8,
      highlights: -14,
      shadows: 18,
      clarity: -22,
      temperature: 8,
      vibrance: 10,
    },
    soften: 38,
  },
  {
    id: 'cool_mood',
    name: '冷调',
    category: '氛围',
    adjustments: {
      temperature: -34,
      tint: -4,
      contrast: 12,
      saturation: -8,
      highlights: -10,
    },
  },
  {
    id: 'dark_mood',
    name: '暗调',
    category: '氛围',
    adjustments: {
      exposure: -0.65,
      contrast: 22,
      highlights: -26,
      shadows: -14,
      blacks: -18,
      saturation: -14,
    },
    vignette: 42,
  },
  {
    id: 'dramatic',
    name: '戏剧化',
    category: '氛围',
    adjustments: {
      contrast: 36,
      clarity: 48,
      highlights: -28,
      shadows: 14,
      whites: 16,
      blacks: -16,
      vibrance: 18,
    },
    vignette: 28,
  },
  {
    id: 'nature_morning',
    name: '晨光微曦',
    category: '自然',
    adjustments: {
      exposure: 0.3,
      brightness: 12,
      contrast: 6,
      highlights: -18,
      shadows: 22,
      vibrance: 28,
      temperature: 8,
      tint: -4,
      clarity: 6,
    },
    soften: 14,
  },
  {
    id: 'nature_forest',
    name: '幽谷苍翠',
    category: '自然',
    adjustments: {
      exposure: -0.1,
      contrast: 18,
      highlights: -24,
      shadows: 14,
      whites: 10,
      blacks: -12,
      saturation: 16,
      vibrance: 32,
      dehaze: 14,
      temperature: -10,
      tint: -8,
      texture: 18,
    },
    vignette: 15,
  },
  {
    id: 'vintage_hongkong',
    name: '港风霓虹',
    category: '复古',
    adjustments: {
      exposure: 0.05,
      contrast: 22,
      highlights: -15,
      shadows: 18,
      blacks: 12,
      temperature: 18,
      tint: 14,
      saturation: 12,
      clarity: 16,
    },
    sepia: 0.22,
    grain: 32,
    vignette: 26,
  },
  {
    id: 'vintage_polaroid',
    name: '拍立得时光',
    category: '复古',
    adjustments: {
      exposure: 0.2,
      contrast: -12,
      highlights: -22,
      shadows: 24,
      whites: -10,
      blacks: 22,
      saturation: -14,
      temperature: 12,
      tint: 4,
    },
    sepia: 0.14,
    grain: 28,
    soften: 18,
    vignette: 18,
  },
  {
    id: 'vintage_film_noir',
    name: '老电影胶片',
    category: '复古',
    adjustments: {
      exposure: -0.2,
      contrast: 26,
      highlights: -30,
      shadows: 8,
      blacks: 15,
      clarity: 22,
      temperature: 24,
      tint: 8,
    },
    sepia: 0.35,
    grain: 38,
    vignette: 36,
  },
  {
    id: 'bw_street',
    name: '街头纪实',
    category: '黑白',
    adjustments: {
      contrast: 34,
      highlights: -14,
      shadows: -8,
      whites: 20,
      blacks: -26,
      clarity: 36,
      texture: 24,
    },
    grayscale: 1,
    grain: 22,
    vignette: 18,
  },
  {
    id: 'bw_silver',
    name: '银盐中灰',
    category: '黑白',
    adjustments: {
      contrast: 8,
      highlights: -6,
      shadows: 14,
      whites: 8,
      blacks: 6,
      clarity: 10,
    },
    grayscale: 1,
    grain: 15,
  },
  {
    id: 'portrait_cream',
    name: '奶油甜茶',
    category: '人像',
    adjustments: {
      exposure: 0.28,
      contrast: -10,
      highlights: -18,
      shadows: 20,
      whites: 12,
      blacks: 8,
      temperature: 14,
      tint: 8,
      saturation: 6,
      vibrance: 16,
      clarity: -18,
      texture: -10,
    },
    soften: 28,
  },
  {
    id: 'portrait_clear',
    name: '通透清冷',
    category: '人像',
    adjustments: {
      exposure: 0.22,
      contrast: 10,
      highlights: -12,
      shadows: 12,
      whites: 16,
      temperature: -14,
      tint: -2,
      vibrance: 14,
      clarity: -8,
    },
    soften: 18,
  },
  {
    id: 'mood_teal_orange',
    name: '好莱坞青橙',
    category: '氛围',
    adjustments: {
      exposure: 0.1,
      contrast: 28,
      highlights: -20,
      shadows: -10,
      whites: 14,
      blacks: -14,
      saturation: 18,
      vibrance: 24,
      clarity: 22,
      temperature: -10,
      tint: 12,
    },
    vignette: 24,
  },
  {
    id: 'mood_cyber',
    name: '赛博夜景',
    category: '氛围',
    adjustments: {
      exposure: -0.15,
      contrast: 32,
      highlights: 18,
      shadows: -16,
      whites: 22,
      blacks: -20,
      clarity: 38,
      saturation: 28,
      vibrance: 36,
      temperature: -24,
      tint: 28,
    },
    vignette: 32,
  },
  {
    id: 'mood_sunset_gold',
    name: '落日金辉',
    category: '氛围',
    adjustments: {
      exposure: 0.15,
      contrast: 16,
      highlights: -22,
      shadows: 16,
      whites: 14,
      blacks: -8,
      temperature: 42,
      tint: 16,
      saturation: 20,
      vibrance: 26,
    },
    vignette: 22,
    soften: 15,
  },
];

export function clampByte(val: number): number {
  if (val <= 0) return 0;
  if (val >= 255) return 255;
  return val | 0;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Builds a 256-entry LUT using monotone cubic Hermite interpolation (Fritsch-Carlson)
 * so curves stay smooth without overshoot or ringing.
 */
export function buildCurveLut(rawPoints: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256);
  const pts = [...rawPoints]
    .map((p) => ({ x: clamp(p.x, 0, 255), y: clamp(p.y, 0, 255) }))
    .sort((a, b) => a.x - b.x);

  // Deduplicate identical x
  const unique: CurvePoint[] = [];
  for (const p of pts) {
    if (unique.length === 0 || Math.abs(p.x - unique[unique.length - 1].x) >= 1) {
      unique.push(p);
    } else {
      unique[unique.length - 1] = p;
    }
  }

  if (unique.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  if (unique.length === 1) {
    for (let i = 0; i < 256; i++) lut[i] = clampByte(unique[0].y);
    return lut;
  }

  const n = unique.length;
  const xs = unique.map((p) => p.x);
  const ys = unique.map((p) => p.y);
  const dys = new Array<number>(n - 1);
  const dxs = new Array<number>(n - 1);
  const ms = new Array<number>(n - 1);

  for (let i = 0; i < n - 1; i++) {
    dxs[i] = xs[i + 1] - xs[i];
    dys[i] = ys[i + 1] - ys[i];
    ms[i] = dys[i] / (dxs[i] || 1);
  }

  const c1s = new Array<number>(n);
  c1s[0] = ms[0];
  for (let i = 1; i < n - 1; i++) {
    const m0 = ms[i - 1];
    const m1 = ms[i];
    if (m0 * m1 <= 0) {
      c1s[i] = 0;
    } else {
      const dx0 = dxs[i - 1];
      const dx1 = dxs[i];
      const common = dx0 + dx1;
      c1s[i] = (3 * common) / ((common + dx1) / m0 + (common + dx0) / m1);
    }
  }
  c1s[n - 1] = ms[n - 2];

  const c2s = new Array<number>(n - 1);
  const c3s = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const invDx = 1 / (dxs[i] || 1);
    const common = c1s[i] + c1s[i + 1] - ms[i] - ms[i];
    c2s[i] = (ms[i] - c1s[i] - common) * invDx;
    c3s[i] = common * invDx * invDx;
  }

  let seg = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= xs[0]) {
      lut[x] = clampByte(ys[0]);
      continue;
    }
    if (x >= xs[n - 1]) {
      lut[x] = clampByte(ys[n - 1]);
      continue;
    }
    while (seg < n - 2 && x > xs[seg + 1]) {
      seg++;
    }
    const diff = x - xs[seg];
    const y =
      ys[seg] +
      c1s[seg] * diff +
      c2s[seg] * diff * diff +
      c3s[seg] * diff * diff * diff;
    lut[x] = clampByte(y);
  }

  return lut;
}

export function isCurveIdentity(points: CurvePoint[]): boolean {
  if (points.length !== 2) return false;
  return (
    points[0].x === 0 &&
    points[0].y === 0 &&
    points[1].x === 255 &&
    points[1].y === 255
  );
}

/**
 * Computes Temperature (-100..100) and Tint (-100..100) correction needed to neutralize
 * a sampled RGB pixel for the White Balance Eyedropper tool.
 */
export function computeWhiteBalanceFromPixel(
  r: number,
  g: number,
  b: number
): { temperature: number; tint: number } {
  const avg = (r + g + b) / 3 || 1;
  // If pixel is bluish (b > r), we need warm temperature (+); if yellowish (r > b), cool (-)
  const rbDiff = (b - r) / Math.max(avg, 32);
  const temperature = clamp(Math.round(rbDiff * 95), -100, 100);
  // If pixel is greenish (g > (r+b)/2), we add magenta tint (+); if magenta, green (-)
  const gDiff = (g - (r + b) * 0.5) / Math.max(avg, 32);
  const tint = clamp(Math.round(gDiff * 95), -100, 100);
  return { temperature, tint };
}

const HSL_CENTERS: Array<{ key: HslColorKey; center: number; width: number }> = [
  { key: 'red', center: 0, width: 32 },
  { key: 'orange', center: 30, width: 30 },
  { key: 'yellow', center: 60, width: 32 },
  { key: 'green', center: 120, width: 52 },
  { key: 'cyan', center: 180, width: 48 },
  { key: 'blue', center: 240, width: 45 },
  { key: 'purple', center: 285, width: 38 },
  { key: 'magenta', center: 330, width: 34 },
];

export function hasActiveHsl(hsl?: HslAdjustments): boolean {
  if (!hsl) return false;
  return HSL_CENTERS.some(({ key }) => {
    const c = hsl[key];
    return c && (c.hue !== 0 || c.saturation !== 0 || c.luminance !== 0);
  });
}

function rgbToHslDeg(r: number, g: number, b: number): [number, number, number] {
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

function hslDegToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s <= 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hueToRgbComp(p, q, h + 1 / 3) * 255),
    clampByte(hueToRgbComp(p, q, h) * 255),
    clampByte(hueToRgbComp(p, q, h - 1 / 3) * 255),
  ];
}

export function applyHslAdjustmentsToPixel(
  r: number,
  g: number,
  b: number,
  hsl: HslAdjustments
): [number, number, number] {
  const [h, s, l] = rgbToHslDeg(r, g, b);
  if (s < 0.02) return [r, g, b];

  let hueDelta = 0;
  let satDelta = 0;
  let lumDelta = 0;

  for (let i = 0; i < HSL_CENTERS.length; i++) {
    const spec = HSL_CENTERS[i];
    const ch = hsl[spec.key];
    if (!ch || (ch.hue === 0 && ch.saturation === 0 && ch.luminance === 0)) {
      continue;
    }
    let dist = Math.abs(h - spec.center);
    if (dist > 180) dist = 360 - dist;
    if (dist < spec.width) {
      const w = 0.5 * (1 + Math.cos((Math.PI * dist) / spec.width));
      hueDelta += ch.hue * w;
      satDelta += ch.saturation * w;
      lumDelta += ch.luminance * w;
    }
  }

  if (hueDelta === 0 && satDelta === 0 && lumDelta === 0) return [r, g, b];

  const nextH = h + (hueDelta / 100) * 35;
  const nextS = clamp(s * (1 + satDelta / 100), 0, 1);
  const nextL = clamp(l + (lumDelta / 100) * 0.35 * (s > 0.15 ? 1 : s / 0.15), 0, 1);
  return hslDegToRgb(nextH, nextS, nextL);
}

/**
 * Evaluates normalized mask alpha (0..1) at normalized coordinates (nx, ny) in 0..1.
 */
export function evaluateMaskAlphaAt(
  mask: LocalMask,
  nx: number,
  ny: number
): number {
  let raw = 0;
  if (mask.type === 'linear' && mask.linear) {
    const { x1, y1, x2, y2 } = mask.linear;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy || 1e-6;
    const proj = ((nx - x1) * dx + (ny - y1) * dy) / lenSq;
    // 1 at start (x1,y1), smoothly tapering to 0 at end (x2,y2)
    raw = 1 - smoothstep(0, 1, proj);
  } else if (mask.type === 'radial' && mask.radial) {
    const { cx, cy, rx, ry } = mask.radial;
    const normDx = (nx - cx) / Math.max(0.01, rx);
    const normDy = (ny - cy) / Math.max(0.01, ry);
    const d = Math.sqrt(normDx * normDx + normDy * normDy);
    const featherNorm = clamp(mask.feather / 100, 0.05, 0.98);
    const inner = Math.max(0, 1 - featherNorm);
    raw = 1 - smoothstep(inner, 1, d);
  } else if (mask.type === 'brush' && mask.strokes) {
    let alpha = 0;
    for (const stroke of mask.strokes) {
      const r = Math.max(0.008, stroke.size / 1000);
      const featherFactor = clamp(stroke.feather / 100, 0.1, 0.95);
      const innerR = r * (1 - featherFactor);
      let minDist = Infinity;
      const pts = stroke.points;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const dx = nx - p.x;
        const dy = ny - p.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < minDist) minDist = dist;
        if (i > 0) {
          const prev = pts[i - 1];
          const sx = p.x - prev.x;
          const sy = p.y - prev.y;
          const sLenSq = sx * sx + sy * sy;
          if (sLenSq > 1e-7) {
            const t = clamp(((nx - prev.x) * sx + (ny - prev.y) * sy) / sLenSq, 0, 1);
            const px = prev.x + sx * t;
            const py = prev.y + sy * t;
            const segDist = Math.hypot(nx - px, ny - py);
            if (segDist < minDist) minDist = segDist;
          }
        }
      }
      if (minDist < r) {
        const strength = 1 - smoothstep(innerR, r, minDist);
        if (stroke.mode === 'add') {
          alpha = Math.max(alpha, strength);
        } else {
          alpha = Math.max(0, alpha * (1 - strength));
        }
      }
    }
    raw = alpha;
  }

  const finalAlpha = mask.inverted ? 1 - raw : raw;
  return clamp(finalAlpha * mask.opacity, 0, 1);
}

export interface EffectiveImageProfile {
  adjustments: Adjustments;
  curves: ToneCurves;
  hsl: HslAdjustments;
  colorGrading: ColorGradingConfig;
  pointColors: PointColorSwatch[];
  masks: LocalMask[];
  geometry: GeometryConfig;
  retouchStrokes: RetouchStroke[];
  grayscale: number;
  sepia: number;
  grain: number;
  soften: number;
  vignette: number;
  filmLab: FilmLabConfig;
  rawDevelop: RawDevelopConfig;
}

export function composeEffectiveProfile(
  base: Adjustments,
  filter: FilterConfig,
  allPresets: FilterPreset[] = BUILTIN_FILTER_PRESETS,
  curves?: ToneCurves,
  hsl?: HslAdjustments,
  masks?: LocalMask[],
  geometry?: GeometryConfig,
  retouchStrokes?: RetouchStroke[],
  filmLab?: FilmLabConfig,
  colorGrading?: ColorGradingConfig,
  pointColors?: PointColorSwatch[],
  rawDevelop?: RawDevelopConfig
): EffectiveImageProfile {
  const result: Adjustments = { ...DEFAULT_ADJUSTMENTS, ...base };
  let grayscale = 0;
  let sepia = 0;
  let grain = 0;
  let soften = 0;
  let vignette = 0;

  if (filter.presetId && filter.intensity > 0) {
    const preset = allPresets.find((p) => p.id === filter.presetId);
    if (preset) {
      const t = clamp(filter.intensity, 0, 100) / 100;
      (Object.keys(preset.adjustments) as Array<keyof Adjustments>).forEach((key) => {
        const delta = preset.adjustments[key] ?? 0;
        if (key === 'exposure') {
          result.exposure = clamp(result.exposure + delta * t, -5, 5);
        } else if (key === 'sharpen' || key === 'sharpenThreshold' || key === 'denoiseLuma' || key === 'denoiseColor') {
          result[key] = clamp(result[key] + delta * t, 0, 100);
        } else if (key === 'sharpenRadius') {
          result.sharpenRadius = clamp(result.sharpenRadius + delta * t, 0.5, 3.0);
        } else {
          result[key] = clamp(result[key] + delta * t, -100, 100);
        }
      });
      grayscale = clamp((preset.grayscale ?? 0) * t, 0, 1);
      sepia = clamp((preset.sepia ?? 0) * t, 0, 1);
      grain = clamp((preset.grain ?? 0) * t, 0, 100);
      soften = clamp((preset.soften ?? 0) * t, 0, 100);
      vignette = clamp((preset.vignette ?? 0) * t, 0, 100);
    }
  }

  return {
    adjustments: result,
    curves: curves ?? DEFAULT_CURVES,
    hsl: hsl ?? DEFAULT_HSL,
    colorGrading: cloneColorGrading(colorGrading),
    pointColors: clonePointColors(pointColors),
    masks: masks ?? [],
    geometry: cloneGeometry(geometry),
    retouchStrokes: retouchStrokes ?? [],
    grayscale,
    sepia,
    grain,
    soften,
    vignette,
    filmLab: filmLab ? cloneFilmLabConfig(filmLab) : cloneFilmLabConfig(DEFAULT_FILM_LAB_CONFIG),
    rawDevelop: cloneRawDevelopConfig(rawDevelop),
  };
}

export function isProfileNeutral(profile: EffectiveImageProfile): boolean {
  const a = profile.adjustments;
  const curvesNeutral =
    isCurveIdentity(profile.curves.rgb) &&
    isCurveIdentity(profile.curves.red) &&
    isCurveIdentity(profile.curves.green) &&
    isCurveIdentity(profile.curves.blue);
  const masksNeutral = !profile.masks.some((m) => m.visible && m.opacity > 0);

  return (
    a.brightness === 0 &&
    a.contrast === 0 &&
    a.exposure === 0 &&
    a.highlights === 0 &&
    a.shadows === 0 &&
    a.whites === 0 &&
    a.blacks === 0 &&
    a.saturation === 0 &&
    a.vibrance === 0 &&
    a.temperature === 0 &&
    a.tint === 0 &&
    a.clarity === 0 &&
    a.texture === 0 &&
    a.dehaze === 0 &&
    a.sharpen === 0 &&
    a.denoiseLuma === 0 &&
    a.denoiseColor === 0 &&
    profile.grayscale === 0 &&
    profile.sepia === 0 &&
    profile.grain === 0 &&
    profile.soften === 0 &&
    profile.vignette === 0 &&
    curvesNeutral &&
    !hasActiveHsl(profile.hsl) &&
    isColorGradingNeutral(profile.colorGrading) &&
    !hasActivePointColors(profile.pointColors) &&
    masksNeutral &&
    isGeometryNeutral(profile.geometry) &&
    profile.retouchStrokes.length === 0 &&
    isFilmLabNeutral(profile.filmLab) &&
    isRawDevelopNeutral(profile.rawDevelop)
  );
}

export function hashEffectiveProfile(profile: EffectiveImageProfile): string {
  const a = profile.adjustments;
  return JSON.stringify([
    a.brightness,
    a.contrast,
    Number(a.exposure.toFixed(2)),
    a.highlights,
    a.shadows,
    a.whites,
    a.blacks,
    a.saturation,
    a.vibrance,
    a.temperature,
    a.tint,
    a.clarity,
    a.texture,
    a.dehaze,
    a.sharpen,
    a.sharpenRadius,
    a.sharpenThreshold,
    a.denoiseLuma,
    a.denoiseColor,
    profile.grayscale,
    profile.sepia,
    profile.grain,
    profile.soften,
    profile.vignette,
    profile.curves,
    profile.hsl,
    profile.colorGrading,
    profile.pointColors,
    profile.masks,
    profile.geometry,
    profile.retouchStrokes,
    hashFilmLabConfig(profile.filmLab),
    profile.rawDevelop,
  ]);
}

function applyBasicToneAndColor(
  r: number,
  g: number,
  b: number,
  exposureMult: number,
  tempShift: number,
  tintShift: number,
  highlightsAmt: number,
  shadowsAmt: number,
  whitesOffset: number,
  blacksOffset: number,
  brightOffset: number,
  contrastFactor: number,
  contrastNonZero: boolean,
  vibAmt: number,
  satFactor: number,
  satNonZero: boolean
): [number, number, number] {
  r *= exposureMult;
  g *= exposureMult;
  b *= exposureMult;

  r += tempShift;
  b -= tempShift;
  g -= tintShift * 0.65;
  r += tintShift * 0.35;
  b += tintShift * 0.35;

  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const lumClamped = lum < 0 ? 0 : lum > 1 ? 1 : lum;

  if (highlightsAmt !== 0) {
    const delta = highlightsAmt * 68 * lumClamped * lumClamped;
    r += delta;
    g += delta;
    b += delta;
  }
  if (shadowsAmt !== 0) {
    const inv = 1 - lumClamped;
    const delta = shadowsAmt * 68 * inv * inv;
    r += delta;
    g += delta;
    b += delta;
  }
  if (whitesOffset !== 0) {
    r += whitesOffset * lumClamped;
    g += whitesOffset * lumClamped;
    b += whitesOffset * lumClamped;
  }
  if (blacksOffset !== 0) {
    const inv = 1 - lumClamped;
    r += blacksOffset * inv;
    g += blacksOffset * inv;
    b += blacksOffset * inv;
  }

  r += brightOffset;
  g += brightOffset;
  b += brightOffset;

  if (contrastNonZero) {
    r = (r - 128) * contrastFactor + 128;
    g = (g - 128) * contrastFactor + 128;
    b = (b - 128) * contrastFactor + 128;
  }

  if (vibAmt !== 0) {
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const curSat = maxC > 0 ? (maxC - minC) / 255 : 0;
    const avg = (r + g + b) / 3;
    const boost = vibAmt * (1 - Math.min(1, curSat * 1.3));
    r = avg + (r - avg) * (1 + boost);
    g = avg + (g - avg) * (1 + boost);
    b = avg + (b - avg) * (1 + boost);
  }

  if (satNonZero) {
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = gray + (r - gray) * satFactor;
    g = gray + (g - gray) * satFactor;
    b = gray + (b - gray) * satFactor;
  }

  return [r, g, b];
}

export function applyProfileToPixels(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  profile: EffectiveImageProfile
): void {
  if (isProfileNeutral(profile)) {
    dst.set(src);
    return;
  }

  const adj = profile.adjustments;
  let workingSrc = src;

  // Stage 0A: Non-destructive Geometry & Lens Correction
  if (!isGeometryNeutral(profile.geometry) && width > 2 && height > 2) {
    const geomBuf = new Uint8ClampedArray(workingSrc.length);
    applyGeometryAndLensToPixels(workingSrc, geomBuf, width, height, profile.geometry);
    workingSrc = geomBuf;
  }

  // Stage 0B: Non-destructive Retouching Strokes (Heal / Clone / Blur / Sharpen)
  if (profile.retouchStrokes.length > 0 && width > 4 && height > 4) {
    const retouched = workingSrc === src ? new Uint8ClampedArray(workingSrc) : workingSrc;
    applyRetouchStrokesToPixels(retouched, width, height, profile.retouchStrokes);
    workingSrc = retouched;
  }

  // Stage 1: Denoise (Color NR + Luma NR) before tone curve & sharpening
  if ((adj.denoiseColor > 0 || adj.denoiseLuma > 0) && width > 2 && height > 2) {
    const denoised = new Uint8ClampedArray(workingSrc);
    const rowStride = width * 4;
    const lumaMix = clamp(adj.denoiseLuma / 100, 0, 0.85);
    const colorMix = clamp(adj.denoiseColor / 100, 0, 0.9);

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * rowStride + x * 4;
        if (workingSrc[idx + 3] === 0) continue;
        const r0 = workingSrc[idx];
        const g0 = workingSrc[idx + 1];
        const b0 = workingSrc[idx + 2];

        const rAvg =
          (workingSrc[idx - 4] + workingSrc[idx + 4] + workingSrc[idx - rowStride] + workingSrc[idx + rowStride]) * 0.25;
        const gAvg =
          (workingSrc[idx - 3] + workingSrc[idx + 5] + workingSrc[idx - rowStride + 1] + workingSrc[idx + rowStride + 1]) * 0.25;
        const bAvg =
          (workingSrc[idx - 2] + workingSrc[idx + 6] + workingSrc[idx - rowStride + 2] + workingSrc[idx + rowStride + 2]) * 0.25;

        const y0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        const yAvg = 0.299 * rAvg + 0.587 * gAvg + 0.114 * bAvg;
        // Edge-preserving luminance blend
        const edgeWeight = Math.abs(y0 - yAvg) > 28 ? 0.25 : 1;
        const yOut = y0 + (yAvg - y0) * lumaMix * edgeWeight;

        const cb0 = b0 - y0;
        const cr0 = r0 - y0;
        const cbAvg = bAvg - yAvg;
        const crAvg = rAvg - yAvg;

        const cbOut = cb0 + (cbAvg - cb0) * colorMix;
        const crOut = cr0 + (crAvg - cr0) * colorMix;

        const rOut = yOut + crOut;
        const bOut = yOut + cbOut;
        const gOut = (yOut - 0.299 * rOut - 0.114 * bOut) / 0.587;

        denoised[idx] = clampByte(rOut);
        denoised[idx + 1] = clampByte(gOut);
        denoised[idx + 2] = clampByte(bOut);
      }
    }
    workingSrc = denoised;
  }

  // Stage 1B: Physical Dehaze (Dark Channel Prior atmospheric veil recovery)
  if (adj.dehaze !== 0 && width > 4 && height > 4) {
    const dehazed = workingSrc === src ? new Uint8ClampedArray(workingSrc) : workingSrc;
    applyDehazeToPixels(dehazed, width, height, adj.dehaze);
    workingSrc = dehazed;
  }

  const exposureMult = Math.pow(2, adj.exposure);
  const brightOffset = (adj.brightness / 100) * 85;
  const contrastFactor =
    adj.contrast >= 0
      ? 1 + (adj.contrast / 100) * 1.4
      : 1 / (1 + (-adj.contrast / 100) * 1.4);

  const highlightsAmt = adj.highlights / 100;
  const shadowsAmt = adj.shadows / 100;
  const whitesOffset = (adj.whites / 100) * 45;
  const blacksOffset = (adj.blacks / 100) * 45;
  const tempShift = (adj.temperature / 100) * 42;
  const tintShift = (adj.tint / 100) * 32;
  const satFactor = 1 + adj.saturation / 100;
  const vibAmt = adj.vibrance / 100;

  const useCurves =
    !isCurveIdentity(profile.curves.rgb) ||
    !isCurveIdentity(profile.curves.red) ||
    !isCurveIdentity(profile.curves.green) ||
    !isCurveIdentity(profile.curves.blue);
  const rgbLut = useCurves ? buildCurveLut(profile.curves.rgb) : null;
  const redLut = useCurves ? buildCurveLut(profile.curves.red) : null;
  const greenLut = useCurves ? buildCurveLut(profile.curves.green) : null;
  const blueLut = useCurves ? buildCurveLut(profile.curves.blue) : null;

  const useHsl = hasActiveHsl(profile.hsl);
  const usePointColor = hasActivePointColors(profile.pointColors);
  const preparedGrading = prepareColorGrading(profile.colorGrading);
  const activeMasks = profile.masks.filter((m) => m.visible && m.opacity > 0);

  const grayAmt = profile.grayscale;
  const sepiaAmt = profile.sepia;
  const grainAmt = profile.grain;
  const vignetteAmt = profile.vignette / 100;
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const maxDistSq = halfW * halfW + halfH * halfH || 1;
  let seed = 1337;

  const rawDev = profile.rawDevelop;
  const rawDevActive = !isRawDevelopNeutral(rawDev);
  const [wbR, wbG, wbB] = getRawWbPresetMultipliers(rawDev.wbPreset);

  const len = width * height;
  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    const alpha = workingSrc[idx + 3];
    if (alpha === 0) {
      dst[idx] = 0;
      dst[idx + 1] = 0;
      dst[idx + 2] = 0;
      dst[idx + 3] = 0;
      continue;
    }

    let inR = workingSrc[idx];
    let inG = workingSrc[idx + 1];
    let inB = workingSrc[idx + 2];
    if (rawDevActive) {
      [inR, inG, inB] = applyRawDevelopToRgb255(inR, inG, inB, rawDev, wbR, wbG, wbB);
    }

    let [r, g, b] = applyBasicToneAndColor(
      inR,
      inG,
      inB,
      exposureMult,
      tempShift,
      tintShift,
      highlightsAmt,
      shadowsAmt,
      whitesOffset,
      blacksOffset,
      brightOffset,
      contrastFactor,
      adj.contrast !== 0,
      vibAmt,
      satFactor,
      adj.saturation !== 0
    );

    // Stage 2: RGB & Channel Tone Curves
    if (useCurves && rgbLut && redLut && greenLut && blueLut) {
      r = rgbLut[redLut[clampByte(r)]];
      g = rgbLut[greenLut[clampByte(g)]];
      b = rgbLut[blueLut[clampByte(b)]];
    }

    // Stage 3A: 8-Channel HSL
    if (useHsl) {
      [r, g, b] = applyHslAdjustmentsToPixel(
        clampByte(r),
        clampByte(g),
        clampByte(b),
        profile.hsl
      );
    }

    // Stage 3B: Point Color (sampled chromatic targets)
    if (usePointColor) {
      [r, g, b] = applyPointColorsToPixel(
        clampByte(r),
        clampByte(g),
        clampByte(b),
        profile.pointColors
      );
    }

    // Stage 3C: 3-Way Color Grading (Shadows / Midtones / Highlights)
    if (preparedGrading.active) {
      [r, g, b] = applyColorGradingToPixel(r, g, b, preparedGrading);
    }

    // Stage 4: Local Mask Adjustments
    if (activeMasks.length > 0) {
      const py = (i / width) | 0;
      const px = i - py * width;
      const nx = px / Math.max(1, width - 1);
      const ny = py / Math.max(1, height - 1);

      for (let m = 0; m < activeMasks.length; m++) {
        const mask = activeMasks[m];
        const mAlpha = evaluateMaskAlphaAt(mask, nx, ny);
        if (mAlpha <= 0.004) continue;
        const ma = mask.adjustments;
        const mContrast =
          ma.contrast >= 0
            ? 1 + (ma.contrast / 100) * 1.4
            : 1 / (1 + (-ma.contrast / 100) * 1.4);
        const [mr, mg, mb] = applyBasicToneAndColor(
          r,
          g,
          b,
          Math.pow(2, ma.exposure),
          (ma.temperature / 100) * 42,
          (ma.tint / 100) * 32,
          ma.highlights / 100,
          ma.shadows / 100,
          0,
          0,
          0,
          mContrast,
          ma.contrast !== 0,
          0,
          1 + ma.saturation / 100,
          ma.saturation !== 0
        );
        r = r + (mr - r) * mAlpha;
        g = g + (mg - g) * mAlpha;
        b = b + (mb - b) * mAlpha;
      }
    }

    // Stage 5: Preset B&W / Sepia / Vignette / Grain
    if (grayAmt > 0) {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = r + (gray - r) * grayAmt;
      g = g + (gray - g) * grayAmt;
      b = b + (gray - b) * grayAmt;
    }

    if (sepiaAmt > 0) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r = r + (sr - r) * sepiaAmt;
      g = g + (sg - g) * sepiaAmt;
      b = b + (sb - b) * sepiaAmt;
    }

    if (vignetteAmt > 0) {
      const py = (i / width) | 0;
      const px = i - py * width;
      const dx = px - halfW;
      const dy = py - halfH;
      const normDist = (dx * dx + dy * dy) / maxDistSq;
      const falloff = Math.max(0, 1 - vignetteAmt * 0.78 * Math.pow(normDist, 1.35));
      r *= falloff;
      g *= falloff;
      b *= falloff;
    }

    if (grainAmt > 0) {
      seed = (seed * 1664525 + 1013904223) | 0;
      const noise = (((seed >>> 16) & 0xff) / 255 - 0.5) * (grainAmt * 0.65);
      r += noise;
      g += noise;
      b += noise;
    }

    dst[idx] = clampByte(r);
    dst[idx + 1] = clampByte(g);
    dst[idx + 2] = clampByte(b);
    dst[idx + 3] = alpha;
  }

  // Stage 6A: Texture (Band-pass micro-detail enhancement / smoothing)
  if (adj.texture !== 0 && width > 4 && height > 4) {
    applyTextureToPixels(dst, width, height, adj.texture);
  }

  // Stage 6B: Clarity + Thresholded Sharpen / Soften
  const sharpenBoost = adj.sharpen * 0.011 * clamp(adj.sharpenRadius, 0.5, 3);
  const clarityBoost = adj.clarity * 0.0055 - profile.soften * 0.0065;
  const thresh = (adj.sharpenThreshold / 100) * 28;
  const totalSpatial = sharpenBoost + clarityBoost;

  if ((Math.abs(totalSpatial) > 0.02 || activeMasks.some((m) => m.adjustments.clarity !== 0)) && width > 2 && height > 2) {
    const copy = new Uint8ClampedArray(dst);
    const rowStride = width * 4;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * rowStride + x * 4;
        if (copy[idx + 3] === 0) continue;

        let localClarity = 0;
        if (activeMasks.length > 0) {
          const nx = x / Math.max(1, width - 1);
          const ny = y / Math.max(1, height - 1);
          for (let m = 0; m < activeMasks.length; m++) {
            const mask = activeMasks[m];
            if (mask.adjustments.clarity !== 0) {
              localClarity +=
                mask.adjustments.clarity * 0.0055 * evaluateMaskAlphaAt(mask, nx, ny);
            }
          }
        }

        const strength = totalSpatial + localClarity;
        if (Math.abs(strength) <= 0.02) continue;

        for (let c = 0; c < 3; c++) {
          const center = copy[idx + c];
          const blur =
            (copy[idx - 4 + c] +
              copy[idx + 4 + c] +
              copy[idx - rowStride + c] +
              copy[idx + rowStride + c]) *
            0.25;
          const diff = center - blur;
          if (strength > 0) {
            if (adj.sharpen > 0 && Math.abs(diff) < thresh && localClarity === 0 && adj.clarity === 0) {
              continue;
            }
            dst[idx + c] = clampByte(center + diff * strength * 1.4);
          } else {
            const mix = clamp(-strength, 0, 0.85);
            dst[idx + c] = clampByte(center + (blur - center) * mix);
          }
        }
      }
    }
  }

  // Stage 7: Non-destructive Film Lab (Simulation Color + Effects + Grain + Scratches & Dust)
  if (!isFilmLabNeutral(profile.filmLab)) {
    applyFilmLabToPixels(dst, width, height, profile.filmLab);
  }
}

export function applyRawDevelopToRgb255(
  r: number,
  g: number,
  b: number,
  rawDev: RawDevelopConfig,
  wbR = 1,
  wbG = 1,
  wbB = 1
): [number, number, number] {
  let nr = (r / 255) * wbR;
  let ng = (g / 255) * wbG;
  let nb = (b / 255) * wbB;

  if (rawDev.highlightRecovery > 0) {
    const strength = clamp(rawDev.highlightRecovery, 0, 100) / 100;
    const maxC = Math.max(nr, ng, nb);
    if (maxC > 0.72) {
      const minC = Math.min(nr, ng, nb);
      const midC = nr + ng + nb - maxC - minC;
      const clipWeight = clamp((maxC - 0.72) / 0.28, 0, 1) * strength;
      // Soft shoulder roll-off + chrominance preservation from unclipped channels
      const targetLum = 0.72 + (maxC - 0.72) * (1 - 0.35 * strength);
      const ratio = targetLum / Math.max(1e-5, maxC);
      const recR = nr * ratio;
      const recG = ng * ratio;
      const recB = nb * ratio;
      const neutralRoll = (midC + minC) * 0.5;
      const desatPull = clipWeight * 0.28;
      nr = recR + (neutralRoll - recR) * desatPull;
      ng = recG + (neutralRoll - recG) * desatPull;
      nb = recB + (neutralRoll - recB) * desatPull;
    }
  }

  // Black point (-50..+50) shifts pedestal, White point (-50..+50) scales ceiling
  const blackShift = (rawDev.blackPoint / 50) * 0.08;
  const whiteScale = 1 / Math.max(0.55, 1 - (rawDev.whitePoint / 50) * 0.25);
  nr = (nr - blackShift) * whiteScale;
  ng = (ng - blackShift) * whiteScale;
  nb = (nb - blackShift) * whiteScale;

  if (rawDev.neutralBaseline) {
    // Gentle linear headroom relaxation when user explicitly enables neutral linear baseline
    const flatten = (v: number) => {
      const c = v < 0 ? 0 : v > 1 ? 1 : v;
      return c * (0.82 + 0.1 * c);
    };
    nr = flatten(nr);
    ng = flatten(ng);
    nb = flatten(nb);
  }

  return [nr * 255, ng * 255, nb * 255];
}

function sampleCurveFloat255(lut: ArrayLike<number>, val255: number): number {
  const clamped = val255 < 0 ? 0 : val255 > 255 ? 255 : val255;
  const idx0 = clamped | 0;
  const idx1 = idx0 < 255 ? idx0 + 1 : 255;
  const frac = clamped - idx0;
  return lut[idx0] + (lut[idx1] - lut[idx0]) * frac;
}

export function clampUint16(v: number): number {
  if (v <= 0) return 0;
  if (v >= 65535) return 65535;
  return (v + 0.5) | 0;
}

export function packRgba16To8(src16: Uint16Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src16.length);
  for (let i = 0; i < src16.length; i++) {
    out[i] = src16[i] >> 8;
  }
  return out;
}

export function expandRgba8To16(src8: Uint8ClampedArray | Uint8Array): Uint16Array {
  const out = new Uint16Array(src8.length);
  for (let i = 0; i < src8.length; i++) {
    out[i] = src8[i] * 257;
  }
  return out;
}

/**
 * True 16-bit / Float32 high-precision image processing pipeline.
 * Processes 0..65535 sensor/raster values in continuous floating-point space
 * without intermediate 8-bit truncation so gradients and RAW highlight/shadow
 * recovery retain smooth 16-bit tonal steps.
 */
export function applyProfileToPixels16(
  src16: Uint16Array,
  dst16: Uint16Array,
  width: number,
  height: number,
  profile: EffectiveImageProfile
): void {
  if (isProfileNeutral(profile)) {
    dst16.set(src16);
    return;
  }

  const adj = profile.adjustments;
  const needsSpatialOrRaster8Only =
    !isGeometryNeutral(profile.geometry) ||
    profile.retouchStrokes.length > 0 ||
    adj.denoiseLuma > 0 ||
    adj.denoiseColor > 0 ||
    adj.dehaze !== 0 ||
    adj.texture !== 0 ||
    !isFilmLabNeutral(profile.filmLab);

  let workingSrc16 = src16;
  if (
    !isGeometryNeutral(profile.geometry) ||
    profile.retouchStrokes.length > 0 ||
    adj.denoiseLuma > 0 ||
    adj.denoiseColor > 0 ||
    adj.dehaze !== 0
  ) {
    // Run geometry/retouch/dehaze on an 8-bit proxy if active, preserving 16-bit when pure tone/color/RAW
    const proxy8 = packRgba16To8(src16);
    let working8 = proxy8;
    if (!isGeometryNeutral(profile.geometry) && width > 2 && height > 2) {
      const geomBuf = new Uint8ClampedArray(working8.length);
      applyGeometryAndLensToPixels(working8, geomBuf, width, height, profile.geometry);
      working8 = geomBuf;
    }
    if (profile.retouchStrokes.length > 0 && width > 4 && height > 4) {
      const retouched = working8 === proxy8 ? new Uint8ClampedArray(working8) : working8;
      applyRetouchStrokesToPixels(retouched, width, height, profile.retouchStrokes);
      working8 = retouched;
    }
    if (adj.dehaze !== 0 && width > 4 && height > 4) {
      const dehazed = working8 === proxy8 ? new Uint8ClampedArray(working8) : working8;
      applyDehazeToPixels(dehazed, width, height, adj.dehaze);
      working8 = dehazed;
    }
    if (working8 !== proxy8) {
      workingSrc16 = expandRgba8To16(working8);
    }
  }

  const exposureMult = Math.pow(2, adj.exposure);
  const brightOffset = (adj.brightness / 100) * 85;
  const contrastFactor =
    adj.contrast >= 0
      ? 1 + (adj.contrast / 100) * 1.4
      : 1 / (1 + (-adj.contrast / 100) * 1.4);

  const highlightsAmt = adj.highlights / 100;
  const shadowsAmt = adj.shadows / 100;
  const whitesOffset = (adj.whites / 100) * 45;
  const blacksOffset = (adj.blacks / 100) * 45;
  const tempShift = (adj.temperature / 100) * 42;
  const tintShift = (adj.tint / 100) * 32;
  const satFactor = 1 + adj.saturation / 100;
  const vibAmt = adj.vibrance / 100;

  const useCurves =
    !isCurveIdentity(profile.curves.rgb) ||
    !isCurveIdentity(profile.curves.red) ||
    !isCurveIdentity(profile.curves.green) ||
    !isCurveIdentity(profile.curves.blue);
  const rgbLut = useCurves ? buildCurveLut(profile.curves.rgb) : null;
  const redLut = useCurves ? buildCurveLut(profile.curves.red) : null;
  const greenLut = useCurves ? buildCurveLut(profile.curves.green) : null;
  const blueLut = useCurves ? buildCurveLut(profile.curves.blue) : null;

  const useHsl = hasActiveHsl(profile.hsl);
  const usePointColor = hasActivePointColors(profile.pointColors);
  const preparedGrading = prepareColorGrading(profile.colorGrading);
  const activeMasks = profile.masks.filter((m) => m.visible && m.opacity > 0);

  const grayAmt = profile.grayscale;
  const sepiaAmt = profile.sepia;
  const grainAmt = profile.grain;
  const vignetteAmt = profile.vignette / 100;
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const maxDistSq = halfW * halfW + halfH * halfH || 1;
  let seed = 1337;

  const rawDev = profile.rawDevelop;
  const rawDevActive = !isRawDevelopNeutral(rawDev);
  const [wbR, wbG, wbB] = getRawWbPresetMultipliers(rawDev.wbPreset);

  // Store continuous 0..255 float RGB values for precision spatial pass
  const floatRgb = new Float32Array(width * height * 3);
  const scale16To255 = 255 / 65535;
  const scale255To16 = 65535 / 255;

  const len = width * height;
  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    const alpha16 = workingSrc16[idx + 3];
    if (alpha16 === 0) {
      dst16[idx] = 0;
      dst16[idx + 1] = 0;
      dst16[idx + 2] = 0;
      dst16[idx + 3] = 0;
      continue;
    }

    let inR = workingSrc16[idx] * scale16To255;
    let inG = workingSrc16[idx + 1] * scale16To255;
    let inB = workingSrc16[idx + 2] * scale16To255;

    if (rawDevActive) {
      [inR, inG, inB] = applyRawDevelopToRgb255(inR, inG, inB, rawDev, wbR, wbG, wbB);
    }

    let [r, g, b] = applyBasicToneAndColor(
      inR,
      inG,
      inB,
      exposureMult,
      tempShift,
      tintShift,
      highlightsAmt,
      shadowsAmt,
      whitesOffset,
      blacksOffset,
      brightOffset,
      contrastFactor,
      adj.contrast !== 0,
      vibAmt,
      satFactor,
      adj.saturation !== 0
    );

    if (useCurves && rgbLut && redLut && greenLut && blueLut) {
      r = sampleCurveFloat255(rgbLut, sampleCurveFloat255(redLut, r));
      g = sampleCurveFloat255(rgbLut, sampleCurveFloat255(greenLut, g));
      b = sampleCurveFloat255(rgbLut, sampleCurveFloat255(blueLut, b));
    }

    if (useHsl) {
      [r, g, b] = applyHslAdjustmentsToPixel(
        clampByte(r),
        clampByte(g),
        clampByte(b),
        profile.hsl
      );
    }

    if (usePointColor) {
      [r, g, b] = applyPointColorsToPixel(
        clampByte(r),
        clampByte(g),
        clampByte(b),
        profile.pointColors
      );
    }

    if (preparedGrading.active) {
      [r, g, b] = applyColorGradingToPixel(r, g, b, preparedGrading);
    }

    if (activeMasks.length > 0) {
      const py = (i / width) | 0;
      const px = i - py * width;
      const nx = px / Math.max(1, width - 1);
      const ny = py / Math.max(1, height - 1);

      for (let m = 0; m < activeMasks.length; m++) {
        const mask = activeMasks[m];
        const mAlpha = evaluateMaskAlphaAt(mask, nx, ny);
        if (mAlpha <= 0.004) continue;
        const ma = mask.adjustments;
        const mContrast =
          ma.contrast >= 0
            ? 1 + (ma.contrast / 100) * 1.4
            : 1 / (1 + (-ma.contrast / 100) * 1.4);
        const [mr, mg, mb] = applyBasicToneAndColor(
          r,
          g,
          b,
          Math.pow(2, ma.exposure),
          (ma.temperature / 100) * 42,
          (ma.tint / 100) * 32,
          ma.highlights / 100,
          ma.shadows / 100,
          0,
          0,
          0,
          mContrast,
          ma.contrast !== 0,
          0,
          1 + ma.saturation / 100,
          ma.saturation !== 0
        );
        r = r + (mr - r) * mAlpha;
        g = g + (mg - g) * mAlpha;
        b = b + (mb - b) * mAlpha;
      }
    }

    if (grayAmt > 0) {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = r + (gray - r) * grayAmt;
      g = g + (gray - g) * grayAmt;
      b = b + (gray - b) * grayAmt;
    }

    if (sepiaAmt > 0) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r = r + (sr - r) * sepiaAmt;
      g = g + (sg - g) * sepiaAmt;
      b = b + (sb - b) * sepiaAmt;
    }

    if (vignetteAmt > 0) {
      const py = (i / width) | 0;
      const px = i - py * width;
      const dx = px - halfW;
      const dy = py - halfH;
      const normDist = (dx * dx + dy * dy) / maxDistSq;
      const falloff = Math.max(0, 1 - vignetteAmt * 0.78 * Math.pow(normDist, 1.35));
      r *= falloff;
      g *= falloff;
      b *= falloff;
    }

    if (grainAmt > 0) {
      seed = (seed * 1664525 + 1013904223) | 0;
      const noise = (((seed >>> 16) & 0xff) / 255 - 0.5) * (grainAmt * 0.65);
      r += noise;
      g += noise;
      b += noise;
    }

    const fIdx = i * 3;
    floatRgb[fIdx] = r;
    floatRgb[fIdx + 1] = g;
    floatRgb[fIdx + 2] = b;

    dst16[idx] = clampUint16(r * scale255To16);
    dst16[idx + 1] = clampUint16(g * scale255To16);
    dst16[idx + 2] = clampUint16(b * scale255To16);
    dst16[idx + 3] = alpha16;
  }

  // Float-precision Clarity / Sharpen / Soften pass on 16-bit output
  const sharpenBoost = adj.sharpen * 0.011 * clamp(adj.sharpenRadius, 0.5, 3);
  const clarityBoost = adj.clarity * 0.0055 - profile.soften * 0.0065;
  const thresh = (adj.sharpenThreshold / 100) * 28;
  const totalSpatial = sharpenBoost + clarityBoost;

  if (
    (Math.abs(totalSpatial) > 0.02 || activeMasks.some((m) => m.adjustments.clarity !== 0)) &&
    width > 2 &&
    height > 2
  ) {
    const row3 = width * 3;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const pIdx = y * width + x;
        const dIdx = pIdx * 4;
        if (dst16[dIdx + 3] === 0) continue;

        let localClarity = 0;
        if (activeMasks.length > 0) {
          const nx = x / Math.max(1, width - 1);
          const ny = y / Math.max(1, height - 1);
          for (let m = 0; m < activeMasks.length; m++) {
            const mask = activeMasks[m];
            if (mask.adjustments.clarity !== 0) {
              localClarity +=
                mask.adjustments.clarity * 0.0055 * evaluateMaskAlphaAt(mask, nx, ny);
            }
          }
        }
        const strength = totalSpatial + localClarity;
        if (Math.abs(strength) <= 0.02) continue;

        const fIdx = pIdx * 3;
        for (let c = 0; c < 3; c++) {
          const center = floatRgb[fIdx + c];
          const blur =
            (floatRgb[fIdx - 3 + c] +
              floatRgb[fIdx + 3 + c] +
              floatRgb[fIdx - row3 + c] +
              floatRgb[fIdx + row3 + c]) *
            0.25;
          const diff = center - blur;
          let out255 = center;
          if (strength > 0) {
            if (
              adj.sharpen > 0 &&
              Math.abs(diff) < thresh &&
              localClarity === 0 &&
              adj.clarity === 0
            ) {
              continue;
            }
            out255 = center + diff * strength * 1.4;
          } else {
            const mix = clamp(-strength, 0, 0.85);
            out255 = center + (blur - center) * mix;
          }
          dst16[dIdx + c] = clampUint16(out255 * scale255To16);
        }
      }
    }
  }

  if (needsSpatialOrRaster8Only && (adj.texture !== 0 || !isFilmLabNeutral(profile.filmLab))) {
    const tmp8 = packRgba16To8(dst16);
    if (adj.texture !== 0 && width > 4 && height > 4) {
      applyTextureToPixels(tmp8, width, height, adj.texture);
    }
    if (!isFilmLabNeutral(profile.filmLab)) {
      applyFilmLabToPixels(tmp8, width, height, profile.filmLab);
    }
    // Re-expand adjusted 8-bit texture/filmLab delta cleanly
    for (let i = 0; i < dst16.length; i += 4) {
      dst16[i] = tmp8[i] * 257;
      dst16[i + 1] = tmp8[i + 1] * 257;
      dst16[i + 2] = tmp8[i + 2] * 257;
    }
  }
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxCount: number;
  highlightRatio: number;
  shadowRatio: number;
}

export function computeHistogram(rgba: Uint8ClampedArray): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);

  // Sample every pixel (or stride 2 on huge buffers)
  const totalPixels = rgba.length / 4;
  const stride = totalPixels > 250_000 ? 2 : 1;

  for (let i = 0; i < totalPixels; i += stride) {
    const idx = i * 4;
    if (rgba[idx + 3] === 0) continue;
    const rv = rgba[idx];
    const gv = rgba[idx + 1];
    const bv = rgba[idx + 2];
    const yv = clampByte(0.2126 * rv + 0.7152 * gv + 0.0722 * bv);
    r[rv]++;
    g[gv]++;
    b[bv]++;
    luma[yv]++;
  }

  let maxCount = 1;
  // Ignore extreme 0 and 255 clipping spikes for scaling if needed, or clamp smoothly
  for (let i = 2; i < 254; i++) {
    if (r[i] > maxCount) maxCount = r[i];
    if (g[i] > maxCount) maxCount = g[i];
    if (b[i] > maxCount) maxCount = b[i];
    if (luma[i] > maxCount) maxCount = luma[i];
  }

  const clip = computeClippingStats(rgba);
  return {
    r,
    g,
    b,
    luma,
    maxCount,
    highlightRatio: clip.highlightRatio,
    shadowRatio: clip.shadowRatio,
  };
}

export function getAspectRatioNumeric(
  aspect: CropAspectRatio,
  customRatio?: { w: number; h: number }
): number | null {
  switch (aspect) {
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '3:2':
      return 3 / 2;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '3:4':
      return 3 / 4;
    case 'custom':
      return customRatio && customRatio.w > 0 && customRatio.h > 0
        ? customRatio.w / customRatio.h
        : null;
    default:
      return null;
  }
}

export function createCenteredCropRect(
  canvasWidth: number,
  canvasHeight: number,
  aspect: CropAspectRatio,
  customRatio?: { w: number; h: number }
): CropRect {
  const ratio = getAspectRatioNumeric(aspect, customRatio);
  if (!ratio) {
    return {
      x: Math.round(canvasWidth * 0.05),
      y: Math.round(canvasHeight * 0.05),
      width: Math.max(10, Math.round(canvasWidth * 0.9)),
      height: Math.max(10, Math.round(canvasHeight * 0.9)),
    };
  }

  let w = canvasWidth * 0.9;
  let h = w / ratio;
  if (h > canvasHeight * 0.9) {
    h = canvasHeight * 0.9;
    w = h * ratio;
  }
  w = Math.max(10, Math.round(w));
  h = Math.max(10, Math.round(h));
  return {
    x: Math.round((canvasWidth - w) / 2),
    y: Math.round((canvasHeight - h) / 2),
    width: w,
    height: h,
  };
}

export function clampCropRect(
  rect: CropRect,
  canvasWidth: number,
  canvasHeight: number,
  minSize = 16
): CropRect {
  const w = clamp(Math.round(rect.width), minSize, canvasWidth);
  const h = clamp(Math.round(rect.height), minSize, canvasHeight);
  const x = clamp(Math.round(rect.x), 0, canvasWidth - w);
  const y = clamp(Math.round(rect.y), 0, canvasHeight - h);
  return { x, y, width: w, height: h };
}

export function computeRotatedCanvasBounds(
  width: number,
  height: number,
  angleDeg: number
): { width: number; height: number } {
  const rad = (Math.abs(angleDeg) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: Math.max(1, Math.round(width * cos + height * sin)),
    height: Math.max(1, Math.round(width * sin + height * cos)),
  };
}

export function calculateFitZoom(
  canvasWidth: number,
  canvasHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 64
): number {
  const availW = Math.max(100, viewportWidth - padding);
  const availH = Math.max(100, viewportHeight - padding);
  const zoom = Math.min(availW / canvasWidth, availH / canvasHeight);
  return clamp(Number(zoom.toFixed(3)), 0.05, 4);
}

export function hitTestLayers(
  layers: Layer[],
  canvasX: number,
  canvasY: number
): Layer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible || layer.locked) continue;
    if (layer.type === 'paint') continue;

    const { x, y, width, height, scaleX, scaleY, rotation } = layer.transform;
    const halfW = Math.abs(width * scaleX) / 2 + 6;
    const halfH = Math.abs(height * scaleY) / 2 + 6;

    const dx = canvasX - x;
    const dy = canvasY - y;
    const rad = (-rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const localX = dx * cos - dy * sin;
    const localY = dx * sin + dy * cos;

    if (Math.abs(localX) <= halfW && Math.abs(localY) <= halfH) {
      return layer;
    }
  }
  return null;
}

export interface WorkspaceLcpDoc {
  state: ProjectState;
  history?: SerializedHistoryState;
  snapshots?: SerializedEditSnapshot[];
  selectedLayerId?: string | null;
  selectedMaskId?: string | null;
}

export interface ParsedLcpBundle {
  kind: 'single' | 'workspace';
  state: ProjectState;
  history?: SerializedHistoryState;
  snapshots?: SerializedEditSnapshot[];
  docs?: WorkspaceLcpDoc[];
  activeDocIndex?: number;
}

export function serializeProjectToLcp(
  state: ProjectState,
  history?: SerializedHistoryState,
  snapshots?: SerializedEditSnapshot[]
): string {
  const payload: ProjectState & {
    history?: SerializedHistoryState;
    snapshots?: SerializedEditSnapshot[];
  } = { ...state };
  if (history) payload.history = history;
  if (snapshots && snapshots.length > 0) payload.snapshots = snapshots;
  return JSON.stringify(payload, null, 2);
}

export function serializeWorkspaceToLcp(
  docs: WorkspaceLcpDoc[],
  activeDocIndex = 0
): string {
  const safeIdx = Math.max(0, Math.min(activeDocIndex, Math.max(0, docs.length - 1)));
  const primary = docs[safeIdx];
  const payload = {
    version: '1.1-workspace' as const,
    kind: 'workspace' as const,
    activeDocIndex: safeIdx,
    docs,
    ...(primary ? primary.state : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectFromLcp(raw: string): ProjectState {
  return parseProjectBundleFromLcp(raw).state;
}

const MAX_LCP_JSON_CHARS = 256 * 1024 * 1024;
const MAX_PROJECT_DIM = 16384;
const MAX_PROJECT_LAYERS = 100;
const MAX_WORKSPACE_DOCS = 50;

const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(png|jpe?g|webp|gif|bmp|tiff?);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/i;
const SAFE_LOCAL_ASSET_PATH_RE =
  /^(\.?\/src\/assets\/|\.?\/assets\/)[a-zA-Z0-9_./-]+$/;

export function isSafeProjectAssetSrc(src: unknown): boolean {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (SAFE_RASTER_DATA_URI_RE.test(trimmed)) return true;
  if (/^blob:(https?:\/\/|file:\/\/|null)/i.test(trimmed)) return true;
  if (/^litecanvas-bitmap:\/\/[a-zA-Z0-9_-]+$/.test(trimmed)) return true;
  if (/^lcp-asset:\/\/assets\/[a-zA-Z0-9_.-]+$/.test(trimmed)) return true;
  if (trimmed.includes('..')) return false;
  return SAFE_LOCAL_ASSET_PATH_RE.test(trimmed);
}

function validateProjectStateSchema(candidate: unknown): asserts candidate is ProjectState {
  const p = candidate as ProjectState | null | undefined;
  if (
    !p ||
    !p.project ||
    typeof p.project.width !== 'number' ||
    typeof p.project.height !== 'number' ||
    !Number.isFinite(p.project.width) ||
    !Number.isFinite(p.project.height) ||
    p.project.width < 1 ||
    p.project.height < 1 ||
    p.project.width > MAX_PROJECT_DIM ||
    p.project.height > MAX_PROJECT_DIM ||
    !Array.isArray(p.layers) ||
    p.layers.length > MAX_PROJECT_LAYERS ||
    !p.assets ||
    typeof p.assets !== 'object'
  ) {
    throw new Error('无效的 LiteCanvas (.lcp) 项目文件格式或尺寸/图层数超出限制');
  }
  for (const asset of Object.values(p.assets)) {
    if (!asset || typeof asset !== 'object' || !isSafeProjectAssetSrc(asset.src)) {
      throw new Error('项目包含不受支持的外部或非安全素材路径，已阻止加载');
    }
  }
}

export function parseProjectBundleFromLcp(raw: string): ParsedLcpBundle {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('项目文件内容为空');
  }
  if (raw.length > MAX_LCP_JSON_CHARS) {
    throw new Error('项目文件体积超出 64 MB 安全限制');
  }
  const parsed = JSON.parse(raw) as ProjectState & {
    kind?: string;
    docs?: WorkspaceLcpDoc[];
    activeDocIndex?: number;
    history?: SerializedHistoryState;
    snapshots?: SerializedEditSnapshot[];
  };

  if (parsed?.kind === 'workspace' && Array.isArray(parsed.docs)) {
    if (parsed.docs.length === 0 || parsed.docs.length > MAX_WORKSPACE_DOCS) {
      throw new Error('工作区项目文件标签页数量无效或超出限制');
    }
    const validatedDocs: WorkspaceLcpDoc[] = parsed.docs.map((entry) => {
      if (!entry || typeof entry !== 'object') {
        throw new Error('工作区文档条目损坏');
      }
      validateProjectStateSchema(entry.state);
      return {
        state: entry.state,
        history:
          entry.history &&
          Array.isArray(entry.history.entries) &&
          typeof entry.history.currentIndex === 'number'
            ? entry.history
            : undefined,
        snapshots: Array.isArray(entry.snapshots) ? entry.snapshots : undefined,
        selectedLayerId: entry.selectedLayerId ?? null,
        selectedMaskId: entry.selectedMaskId ?? null,
      };
    });
    const safeIdx = Math.max(
      0,
      Math.min(
        typeof parsed.activeDocIndex === 'number' ? Math.floor(parsed.activeDocIndex) : 0,
        validatedDocs.length - 1
      )
    );
    const primary = validatedDocs[safeIdx];
    return {
      kind: 'workspace',
      state: primary.state,
      history: primary.history,
      snapshots: primary.snapshots,
      docs: validatedDocs,
      activeDocIndex: safeIdx,
    };
  }

  validateProjectStateSchema(parsed);
  const { history, snapshots, ...stateOnly } = parsed;
  return {
    kind: 'single',
    state: stateOnly as ProjectState,
    history:
      history && Array.isArray(history.entries) && typeof history.currentIndex === 'number'
        ? history
        : undefined,
    snapshots: Array.isArray(snapshots) ? snapshots : undefined,
  };
}
