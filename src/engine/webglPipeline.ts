import {
  buildCurveLut,
  clamp,
  clampByte,
  evaluateMaskAlphaAt,
  getRawWbPresetMultipliers,
  hasActiveHsl,
  isCurveIdentity,
  isRawDevelopNeutral,
  smoothstep,
  type EffectiveImageProfile,
} from './adjustments';
import {
  estimateDehazeAtmosphere,
  hasActivePointColors,
  prepareColorGrading,
} from './colorScience';
import {
  canRunFilmLabOnGpu,
  isFilmLabNeutral,
  prepareFilmLabGpuUniforms,
} from './filmEngine';
import { ByteBudgetLruCache } from './renderCache';
import type {
  HslAdjustments,
  HslColorKey,
  LocalMask,
  PointColorSwatch,
  ToneCurves,
} from '../types/editor';

export const MAX_GPU_MASKS = 8;
export const MAX_GPU_BRUSH_MASKS = 4;
export const MAX_GPU_POINT_COLORS = 6;

const HSL_KEYS: HslColorKey[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'magenta',
];

export interface ScaledDimensions {
  width: number;
  height: number;
  scale: number;
}

export type CachedImageSource = HTMLImageElement | ImageBitmap;

export interface ViewportRoiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes proportional target canvas dimensions for display previews vs full-resolution exports.
 * Keeps interactive overview buffers bounded to `maxPreviewDim` while preserving exact `1:1` on `fullResolution`.
 */
export function computeScaledPreviewDimensions(
  projectWidth: number,
  projectHeight: number,
  fullResolution: boolean,
  maxPreviewDim: number
): ScaledDimensions {
  const safeW = Math.max(1, Math.round(projectWidth));
  const safeH = Math.max(1, Math.round(projectHeight));
  if (fullResolution) {
    return { width: safeW, height: safeH, scale: 1 };
  }
  const natMax = Math.max(safeW, safeH, 1);
  const clampedLimit = Math.max(16, Math.round(maxPreviewDim));
  if (natMax <= clampedLimit) {
    return { width: safeW, height: safeH, scale: 1 };
  }
  const scale = clampedLimit / natMax;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

/**
 * Computes the visible viewport Region-Of-Interest (ROI) in project pixel coordinates
 * with quantized padding so zoomed-in detail inspection (100%/200%/400%) only processes
 * visible tiles instead of the entire 60MP+ sensor frame. Returns `null` when the visible
 * region covers >= `coverageThreshold` of the canvas.
 */
export function computeViewportRoiRect(params: {
  projectWidth: number;
  projectHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  zoom: number;
  panX: number;
  panY: number;
  marginProjectPx?: number;
  snapPx?: number;
  coverageThreshold?: number;
}): ViewportRoiRect | null {
  const projW = Math.max(1, Math.round(params.projectWidth));
  const projH = Math.max(1, Math.round(params.projectHeight));
  const vpW = params.viewportWidth;
  const vpH = params.viewportHeight;
  const zoom = params.zoom;

  if (vpW <= 0 || vpH <= 0 || zoom <= 0 || !Number.isFinite(zoom)) {
    return null;
  }

  const artW = projW * zoom;
  const artH = projH * zoom;
  const leftPx = vpW * 0.5 - artW * 0.5 + params.panX;
  const topPx = vpH * 0.5 - artH * 0.5 + params.panY;

  const margin =
    params.marginProjectPx ?? Math.max(48, Math.ceil(160 / Math.max(0.05, zoom)));
  const snap = Math.max(1, Math.round(params.snapPx ?? 64));

  const rawX0 = (0 - leftPx) / zoom - margin;
  const rawY0 = (0 - topPx) / zoom - margin;
  const rawX1 = (vpW - leftPx) / zoom + margin;
  const rawY1 = (vpH - topPx) / zoom + margin;

  const snappedX0 = Math.floor(rawX0 / snap) * snap;
  const snappedY0 = Math.floor(rawY0 / snap) * snap;
  const snappedX1 = Math.ceil(rawX1 / snap) * snap;
  const snappedY1 = Math.ceil(rawY1 / snap) * snap;

  const x = clamp(snappedX0, 0, Math.max(0, projW - 1));
  const y = clamp(snappedY0, 0, Math.max(0, projH - 1));
  const xEnd = clamp(Math.max(x + 1, snappedX1), x + 1, projW);
  const yEnd = clamp(Math.max(y + 1, snappedY1), y + 1, projH);
  const width = Math.max(1, xEnd - x);
  const height = Math.max(1, yEnd - y);

  const threshold = params.coverageThreshold ?? 0.65;
  const areaRatio = (width * height) / Math.max(1, projW * projH);
  if (areaRatio >= threshold) {
    return null;
  }

  return { x, y, width, height };
}

export interface ExportTileSpec {
  tileRect: ViewportRoiRect;
  paddedRect: ViewportRoiRect;
  insetX: number;
  insetY: number;
}

/**
 * Splits a full-resolution canvas into bounded tiles with optional overlap halo
 * so 60MP–150MP exports never exceed WebGL maxTextureSize or exhaust RAM/VRAM
 * while keeping blur/sharpen neighborhood filters seamless at boundaries.
 */
export function computeExportTileGrid(
  totalWidth: number,
  totalHeight: number,
  tileSize = 1536,
  haloPx = 32
): ExportTileSpec[] {
  const safeW = Math.max(1, Math.round(totalWidth));
  const safeH = Math.max(1, Math.round(totalHeight));
  const step = Math.max(128, Math.round(tileSize));
  const pad = Math.max(0, Math.round(haloPx));
  const tiles: ExportTileSpec[] = [];

  for (let y = 0; y < safeH; y += step) {
    const h = Math.min(step, safeH - y);
    const py0 = Math.max(0, y - pad);
    const py1 = Math.min(safeH, y + h + pad);
    for (let x = 0; x < safeW; x += step) {
      const w = Math.min(step, safeW - x);
      const px0 = Math.max(0, x - pad);
      const px1 = Math.min(safeW, x + w + pad);
      tiles.push({
        tileRect: { x, y, width: w, height: h },
        paddedRect: { x: px0, y: py0, width: px1 - px0, height: py1 - py0 },
        insetX: x - px0,
        insetY: y - py0,
      });
    }
  }
  return tiles;
}

/**
 * Packs RGB master + R/G/B channel monotone curves into a 256x1 RGBA8 LUT buffer:
 * R = redLut, G = greenLut, B = blueLut, A = master rgbLut.
 */
export function packCurveLutRgba(curves: ToneCurves): {
  active: boolean;
  data: Uint8Array;
} {
  const active =
    !isCurveIdentity(curves.rgb) ||
    !isCurveIdentity(curves.red) ||
    !isCurveIdentity(curves.green) ||
    !isCurveIdentity(curves.blue);
  const data = new Uint8Array(256 * 4);
  if (!active) {
    for (let i = 0; i < 256; i++) {
      const idx = i * 4;
      data[idx] = i;
      data[idx + 1] = i;
      data[idx + 2] = i;
      data[idx + 3] = i;
    }
    return { active: false, data };
  }

  const rgbLut = buildCurveLut(curves.rgb);
  const redLut = buildCurveLut(curves.red);
  const greenLut = buildCurveLut(curves.green);
  const blueLut = buildCurveLut(curves.blue);

  for (let i = 0; i < 256; i++) {
    const idx = i * 4;
    data[idx] = redLut[i];
    data[idx + 1] = greenLut[i];
    data[idx + 2] = blueLut[i];
    data[idx + 3] = rgbLut[i];
  }
  return { active: true, data };
}

export interface EncodedPointColorUniforms {
  count: number;
  targets: Float32Array; // vec4(targetHue, targetSat, targetLum, range) * MAX_GPU_POINT_COLORS
  shifts: Float32Array; // vec3(hueShift, satShift, lumShift) * MAX_GPU_POINT_COLORS
}

export function encodePointColorUniforms(
  swatches: PointColorSwatch[]
): EncodedPointColorUniforms {
  const targets = new Float32Array(MAX_GPU_POINT_COLORS * 4);
  const shifts = new Float32Array(MAX_GPU_POINT_COLORS * 3);
  let count = 0;

  for (let i = 0; i < swatches.length && count < MAX_GPU_POINT_COLORS; i++) {
    const sw = swatches[i];
    if (!sw.enabled || (sw.hueShift === 0 && sw.satShift === 0 && sw.lumShift === 0)) {
      continue;
    }
    const tBase = count * 4;
    targets[tBase] = sw.targetHue;
    targets[tBase + 1] = sw.targetSat;
    targets[tBase + 2] = sw.targetLum;
    targets[tBase + 3] = clamp(sw.range, 5, 100);

    const sBase = count * 3;
    shifts[sBase] = sw.hueShift;
    shifts[sBase + 1] = sw.satShift;
    shifts[sBase + 2] = sw.lumShift;
    count += 1;
  }

  return { count, targets, shifts };
}

export interface EncodedLocalMasksResult {
  supported: boolean;
  count: number;
  activeMasks: LocalMask[];
  brushMasks: LocalMask[];
  meta: Float32Array; // vec4(typeCode, feather, opacity, inverted) * MAX_GPU_MASKS
  geom: Float32Array; // vec4(p1x, p1y, p2x, p2y) * MAX_GPU_MASKS
  adjA: Float32Array; // vec4(exposure, contrast, highlights, shadows) * MAX_GPU_MASKS
  adjB: Float32Array; // vec4(temp, tint, saturation, clarity) * MAX_GPU_MASKS
  brushChannel: Int32Array; // brush texture channel 0..3 or -1 * MAX_GPU_MASKS
  hasLocalClarity: boolean;
}

export function encodeLocalMasks(masks: LocalMask[]): EncodedLocalMasksResult {
  const activeMasks = masks.filter((m) => m.visible && m.opacity > 0);
  const brushMasks: LocalMask[] = [];
  const meta = new Float32Array(MAX_GPU_MASKS * 4);
  const geom = new Float32Array(MAX_GPU_MASKS * 4);
  const adjA = new Float32Array(MAX_GPU_MASKS * 4);
  const adjB = new Float32Array(MAX_GPU_MASKS * 4);
  const brushChannel = new Int32Array(MAX_GPU_MASKS).fill(-1);

  if (activeMasks.length > MAX_GPU_MASKS) {
    return {
      supported: false,
      count: 0,
      activeMasks,
      brushMasks,
      meta,
      geom,
      adjA,
      adjB,
      brushChannel,
      hasLocalClarity: false,
    };
  }

  let hasLocalClarity = false;

  for (let i = 0; i < activeMasks.length; i++) {
    const m = activeMasks[i];
    const base = i * 4;
    let typeCode = 0;
    if (m.type === 'linear' && m.linear) {
      typeCode = 1;
      geom[base] = m.linear.x1;
      geom[base + 1] = m.linear.y1;
      geom[base + 2] = m.linear.x2;
      geom[base + 3] = m.linear.y2;
    } else if (m.type === 'radial' && m.radial) {
      typeCode = 2;
      geom[base] = m.radial.cx;
      geom[base + 1] = m.radial.cy;
      geom[base + 2] = Math.max(0.01, m.radial.rx);
      geom[base + 3] = Math.max(0.01, m.radial.ry);
    } else if (m.type === 'brush') {
      typeCode = 3;
      const ch = brushMasks.length;
      if (ch >= MAX_GPU_BRUSH_MASKS) {
        return {
          supported: false,
          count: 0,
          activeMasks,
          brushMasks,
          meta,
          geom,
          adjA,
          adjB,
          brushChannel,
          hasLocalClarity: false,
        };
      }
      brushMasks.push(m);
      brushChannel[i] = ch;
    }

    meta[base] = typeCode;
    meta[base + 1] = clamp(m.feather / 100, 0.05, 0.98);
    meta[base + 2] = clamp(m.opacity, 0, 1);
    meta[base + 3] = m.inverted ? 1 : 0;

    adjA[base] = m.adjustments.exposure;
    adjA[base + 1] = m.adjustments.contrast;
    adjA[base + 2] = m.adjustments.highlights;
    adjA[base + 3] = m.adjustments.shadows;

    adjB[base] = m.adjustments.temperature;
    adjB[base + 1] = m.adjustments.tint;
    adjB[base + 2] = m.adjustments.saturation;
    adjB[base + 3] = m.adjustments.clarity;

    if (m.adjustments.clarity !== 0) {
      hasLocalClarity = true;
    }
  }

  return {
    supported: true,
    count: activeMasks.length,
    activeMasks,
    brushMasks,
    meta,
    geom,
    adjA,
    adjB,
    brushChannel,
    hasLocalClarity,
  };
}

export function isWebGL2ProfileSupported(profile: EffectiveImageProfile): boolean {
  const encodedMasks = encodeLocalMasks(profile.masks);
  if (!encodedMasks.supported) return false;
  const activePc = profile.pointColors.filter(
    (sw) => sw.enabled && (sw.hueShift !== 0 || sw.satShift !== 0 || sw.lumShift !== 0)
  );
  if (activePc.length > MAX_GPU_POINT_COLORS) return false;
  return true;
}

/**
 * Rasterizes up to 4 brush masks (before inversion/opacity, matching `evaluateMaskAlphaAt` raw strokes)
 * into a single RGBA8 buffer (channels 0..3) at bounded preview dimensions for fast GPU lookup.
 */
export function buildBrushMaskTextureBytes(
  brushMasks: LocalMask[],
  width: number,
  height: number
): Uint8Array {
  const safeW = Math.max(4, Math.round(width));
  const safeH = Math.max(4, Math.round(height));
  const out = new Uint8Array(safeW * safeH * 4);
  if (brushMasks.length === 0) return out;

  const evalMasks = brushMasks.slice(0, MAX_GPU_BRUSH_MASKS).map((m) => ({
    ...m,
    inverted: false,
    opacity: 1,
  }));

  for (let y = 0; y < safeH; y++) {
    const ny = y / Math.max(1, safeH - 1);
    for (let x = 0; x < safeW; x++) {
      const nx = x / Math.max(1, safeW - 1);
      const base = (y * safeW + x) * 4;
      for (let c = 0; c < evalMasks.length; c++) {
        const a = evaluateMaskAlphaAt(evalMasks[c], nx, ny);
        out[base + c] = clampByte(a * 255);
      }
    }
  }
  return out;
}

function encodeHslUniforms(hsl: HslAdjustments): {
  active: boolean;
  deltas: Float32Array;
} {
  const deltas = new Float32Array(8 * 3);
  const active = hasActiveHsl(hsl);
  if (!active) return { active: false, deltas };
  for (let i = 0; i < 8; i++) {
    const ch = hsl[HSL_KEYS[i]];
    const base = i * 3;
    deltas[base] = ch?.hue ?? 0;
    deltas[base + 1] = ch?.saturation ?? 0;
    deltas[base + 2] = ch?.luminance ?? 0;
  }
  return { active: true, deltas };
}

/* ---------------- GLSL ES 3.00 Shader Sources ---------------- */

export const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
uniform float u_flipY;
uniform vec4 u_uvRegion; // (offsetX, offsetY, scaleX, scaleY) in full-image [0,1]^2
out vec2 v_uv;
out vec2 v_fullUv;
void main() {
  float uvY = u_flipY > 0.5 ? (0.5 - a_pos.y * 0.5) : (a_pos.y * 0.5 + 0.5);
  vec2 localUv = vec2(a_pos.x * 0.5 + 0.5, uvY);
  v_uv = localUv;
  v_fullUv = u_uvRegion.xy + localUv * u_uvRegion.zw;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const SHARED_MASK_AND_COLOR_GLSL = `
float smoothstep01(float e0, float e1, float x) {
  float denom = e1 - e0;
  float t = clamp((x - e0) / (abs(denom) < 1e-5 ? 1e-5 : denom), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec3 rgbToHslDeg(vec3 rgb255) {
  vec3 n = clamp(rgb255 / 255.0, 0.0, 1.0);
  float maxC = max(n.r, max(n.g, n.b));
  float minC = min(n.r, min(n.g, n.b));
  float l = (maxC + minC) * 0.5;
  float d = maxC - minC;
  if (d <= 1e-6) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / max(1e-6, 2.0 - maxC - minC) : d / max(1e-6, maxC + minC);
  float h = 0.0;
  if (maxC == n.r) {
    h = (n.g - n.b) / d + (n.g < n.b ? 6.0 : 0.0);
  } else if (maxC == n.g) {
    h = (n.b - n.r) / d + 2.0;
  } else {
    h = (n.r - n.g) / d + 4.0;
  }
  return vec3(h * 60.0, s, l);
}

float hueToRgbComp(float p, float q, float t) {
  float tt = t;
  if (tt < 0.0) tt += 1.0;
  if (tt > 1.0) tt -= 1.0;
  if (tt < 1.0 / 6.0) return p + (q - p) * 6.0 * tt;
  if (tt < 0.5) return q;
  if (tt < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - tt) * 6.0;
  return p;
}

vec3 hslDegToRgb(float hDeg, float s, float l) {
  float h = mod(mod(hDeg, 360.0) + 360.0, 360.0) / 360.0;
  if (s <= 0.0) {
    float v = clamp(l * 255.0, 0.0, 255.0);
    return vec3(v);
  }
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return clamp(vec3(
    hueToRgbComp(p, q, h + 1.0 / 3.0),
    hueToRgbComp(p, q, h),
    hueToRgbComp(p, q, h - 1.0 / 3.0)
  ) * 255.0, 0.0, 255.0);
}

float evalPointColorWeight(float hDeg, float s, float l, vec4 target) {
  float rangeNorm = clamp(target.w, 5.0, 100.0) / 100.0;
  float hueSigma = 8.0 + rangeNorm * 58.0;
  float satSigma = 0.14 + rangeNorm * 0.85;
  float lumSigma = 0.22 + rangeNorm * 0.95;

  float dh = abs(hDeg - target.x);
  if (dh > 180.0) dh = 360.0 - dh;

  float hueTerm = target.y < 0.06 ? 0.0 : dh / hueSigma;
  float satTerm = ((s - target.y) / satSigma) * 0.78;
  float lumTerm = ((l - target.z) / lumSigma) * 0.48;

  float dist = sqrt(hueTerm * hueTerm + satTerm * satTerm + lumTerm * lumTerm);
  float w = 1.0 - smoothstep01(0.22, 1.35, dist);
  if (target.y >= 0.1 && s < 0.04) {
    return w * (s / 0.04);
  }
  return w;
}

float evalMaskAlpha(
  vec4 meta,
  vec4 geom,
  int brushCh,
  vec2 uv,
  sampler2D brushTex
) {
  float raw = 0.0;
  if (meta.x > 0.5 && meta.x < 1.5) {
    vec2 d = geom.zw - geom.xy;
    float lenSq = dot(d, d);
    if (lenSq < 1e-6) lenSq = 1e-6;
    float proj = dot(uv - geom.xy, d) / lenSq;
    raw = 1.0 - smoothstep01(0.0, 1.0, proj);
  } else if (meta.x >= 1.5 && meta.x < 2.5) {
    vec2 normD = (uv - geom.xy) / max(vec2(0.01), geom.zw);
    float d = length(normD);
    float inner = max(0.0, 1.0 - meta.y);
    raw = 1.0 - smoothstep01(inner, 1.0, d);
  } else if (meta.x >= 2.5 && brushCh >= 0) {
    vec4 bSample = texture(brushTex, uv);
    if (brushCh == 0) raw = bSample.r;
    else if (brushCh == 1) raw = bSample.g;
    else if (brushCh == 2) raw = bSample.b;
    else raw = bSample.a;
  }
  float finalAlpha = meta.w > 0.5 ? (1.0 - raw) : raw;
  return clamp(finalAlpha * meta.z, 0.0, 1.0);
}
`;

export const GRADE_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
in vec2 v_fullUv;
out vec4 fragColor;

uniform sampler2D u_srcTex;
uniform sampler2D u_curveLut;
uniform sampler2D u_dehazeMap;
uniform sampler2D u_brushMaskTex;
uniform ivec2 u_texSize;
uniform ivec2 u_fullSize;

// Stage 1: Denoise
uniform float u_denoiseActive;
uniform float u_lumaMix;
uniform float u_colorMix;

// Stage 1B: Dehaze
uniform float u_dehazeStrength; // -1..1 (0 = off)
uniform vec3 u_dehazeAir;

// Stage 1C: RAW Development
uniform float u_rawActive;
uniform vec3 u_rawWbMult;
uniform vec4 u_rawParams; // x=highlightRecovery(0..1), y=blackPoint, z=whitePoint, w=neutralBaseline

// Basic Tone & Color
uniform float u_exposureMult;
uniform float u_tempShift;
uniform float u_tintShift;
uniform float u_highlightsAmt;
uniform float u_shadowsAmt;
uniform float u_whitesOffset;
uniform float u_blacksOffset;
uniform float u_brightOffset;
uniform float u_contrastFactor;
uniform float u_contrastNonZero;
uniform float u_vibAmt;
uniform float u_satFactor;
uniform float u_satNonZero;

// Stage 2: Curves
uniform float u_curvesActive;

// Stage 3A: 8-channel HSL
uniform float u_hslActive;
uniform vec3 u_hslDelta[8];

// Stage 3B: Point Color
uniform int u_pcCount;
uniform vec4 u_pcTargets[6];
uniform vec3 u_pcShifts[6];

// Stage 3C: 3-way Color Grading
uniform float u_cgActive;
uniform vec3 u_cgSTint;
uniform vec3 u_cgMTint;
uniform vec3 u_cgHTint;
uniform vec3 u_cgLum; // x=sLum, y=mLum, z=hLum
uniform vec2 u_cgBlendBalance; // x=blending, y=balance

// Stage 4: Local Masks (up to 8)
uniform int u_maskCount;
uniform vec4 u_maskMeta[8];
uniform vec4 u_maskGeom[8];
uniform vec4 u_maskAdjA[8];
uniform vec4 u_maskAdjB[8];
uniform int u_maskBrushCh[8];

// Stage 5: Preset B&W, Sepia, Vignette, Grain
uniform float u_grayAmt;
uniform float u_sepiaAmt;
uniform float u_vignetteAmt;
uniform float u_grainAmt;

// Optional non-destructive overlays (when single-pass final output)
uniform float u_applyOverlays;
uniform float u_overlayMaskActive;
uniform vec4 u_overlayMaskMeta;
uniform vec4 u_overlayMaskGeom;
uniform int u_overlayMaskBrushCh;
uniform float u_previewPcActive;
uniform vec4 u_previewPcTarget;

${SHARED_MASK_AND_COLOR_GLSL}

vec3 applyBasicToneAndColor(
  vec3 c,
  float exposureMult,
  float tempShift,
  float tintShift,
  float highlightsAmt,
  float shadowsAmt,
  float whitesOffset,
  float blacksOffset,
  float brightOffset,
  float contrastFactor,
  float contrastNonZero,
  float vibAmt,
  float satFactor,
  float satNonZero
) {
  c *= exposureMult;
  c.r += tempShift;
  c.b -= tempShift;
  c.g -= tintShift * 0.65;
  c.r += tintShift * 0.35;
  c.b += tintShift * 0.35;

  float lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0;
  float lumClamped = clamp(lum, 0.0, 1.0);

  if (highlightsAmt != 0.0) {
    c += highlightsAmt * 68.0 * lumClamped * lumClamped;
  }
  if (shadowsAmt != 0.0) {
    float inv = 1.0 - lumClamped;
    c += shadowsAmt * 68.0 * inv * inv;
  }
  if (whitesOffset != 0.0) {
    c += whitesOffset * lumClamped;
  }
  if (blacksOffset != 0.0) {
    c += blacksOffset * (1.0 - lumClamped);
  }

  c += brightOffset;

  if (contrastNonZero > 0.5) {
    c = (c - 128.0) * contrastFactor + 128.0;
  }

  if (vibAmt != 0.0) {
    float maxC = max(c.r, max(c.g, c.b));
    float minC = min(c.r, min(c.g, c.b));
    float curSat = maxC > 0.0 ? (maxC - minC) / 255.0 : 0.0;
    float avg = (c.r + c.g + c.b) / 3.0;
    float boost = vibAmt * (1.0 - min(1.0, curSat * 1.3));
    c = avg + (c - avg) * (1.0 + boost);
  }

  if (satNonZero > 0.5) {
    float gray = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    c = gray + (c - gray) * satFactor;
  }

  return c;
}

void main() {
  ivec2 maxCoord = max(ivec2(0), u_texSize - ivec2(1));
  ivec2 pCoord = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);
  vec4 srcPx = texelFetch(u_srcTex, pCoord, 0);
  if (srcPx.a <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 c = srcPx.rgb * 255.0;

  // Stage 1: Denoise
  if (u_denoiseActive > 0.5) {
    vec3 lPx = texelFetch(u_srcTex, clamp(pCoord + ivec2(-1, 0), ivec2(0), maxCoord), 0).rgb * 255.0;
    vec3 rPx = texelFetch(u_srcTex, clamp(pCoord + ivec2(1, 0), ivec2(0), maxCoord), 0).rgb * 255.0;
    vec3 uPx = texelFetch(u_srcTex, clamp(pCoord + ivec2(0, -1), ivec2(0), maxCoord), 0).rgb * 255.0;
    vec3 dPx = texelFetch(u_srcTex, clamp(pCoord + ivec2(0, 1), ivec2(0), maxCoord), 0).rgb * 255.0;
    vec3 avg = (lPx + rPx + uPx + dPx) * 0.25;

    float y0 = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    float yAvg = 0.299 * avg.r + 0.587 * avg.g + 0.114 * avg.b;
    float edgeWeight = abs(y0 - yAvg) > 28.0 ? 0.25 : 1.0;
    float yOut = y0 + (yAvg - y0) * u_lumaMix * edgeWeight;

    float cb0 = c.b - y0;
    float cr0 = c.r - y0;
    float cbAvg = avg.b - yAvg;
    float crAvg = avg.r - yAvg;
    float cbOut = cb0 + (cbAvg - cb0) * u_colorMix;
    float crOut = cr0 + (crAvg - cr0) * u_colorMix;

    float rOut = yOut + crOut;
    float bOut = yOut + cbOut;
    float gOut = (yOut - 0.299 * rOut - 0.114 * bOut) / 0.587;
    c = clamp(vec3(rOut, gOut, bOut), 0.0, 255.0);
  }

  // Stage 1B: Dehaze
  if (abs(u_dehazeStrength) > 0.001) {
    float dVal = texture(u_dehazeMap, v_fullUv).r;
    if (u_dehazeStrength > 0.0) {
      float omega = 0.88 * u_dehazeStrength;
      float t = max(0.24, 1.0 - omega * dVal);
      vec3 normC = c / 255.0;
      vec3 rec = (normC - u_dehazeAir) / t + u_dehazeAir;
      float luma = 0.2126 * rec.r + 0.7152 * rec.g + 0.0722 * rec.b;
      float satBoost = 1.0 + u_dehazeStrength * 0.14;
      rec = luma + (rec - luma) * satBoost;
      c = clamp(rec * 255.0, 0.0, 255.0);
    } else {
      float hazeAmt = -u_dehazeStrength * 0.68;
      float mixAmt = clamp(hazeAmt * (0.45 + 0.55 * dVal), 0.0, 0.82);
      c = clamp(mix(c, vec3(238.0, 242.0, 247.0), mixAmt), 0.0, 255.0);
    }
  }

  // Stage 1C: RAW Develop
  if (u_rawActive > 0.5) {
    vec3 n = (c / 255.0) * u_rawWbMult;
    if (u_rawParams.x > 0.0) {
      float strength = clamp(u_rawParams.x, 0.0, 1.0);
      float maxC = max(n.r, max(n.g, n.b));
      if (maxC > 0.72) {
        float minC = min(n.r, min(n.g, n.b));
        float midC = n.r + n.g + n.b - maxC - minC;
        float clipWeight = clamp((maxC - 0.72) / 0.28, 0.0, 1.0) * strength;
        float targetLum = 0.72 + (maxC - 0.72) * (1.0 - 0.35 * strength);
        float ratio = targetLum / max(1e-5, maxC);
        vec3 rec = n * ratio;
        float neutralRoll = (midC + minC) * 0.5;
        float desatPull = clipWeight * 0.28;
        n = rec + (vec3(neutralRoll) - rec) * desatPull;
      }
    }
    float blackShift = (u_rawParams.y / 50.0) * 0.08;
    float whiteScale = 1.0 / max(0.55, 1.0 - (u_rawParams.z / 50.0) * 0.25);
    n = (n - blackShift) * whiteScale;
    if (u_rawParams.w > 0.5) {
      vec3 c01 = clamp(n, 0.0, 1.0);
      n = c01 * (0.82 + 0.10 * c01);
    }
    c = n * 255.0;
  }

  // Stage 1.5: Basic Tone & Color
  c = applyBasicToneAndColor(
    c,
    u_exposureMult,
    u_tempShift,
    u_tintShift,
    u_highlightsAmt,
    u_shadowsAmt,
    u_whitesOffset,
    u_blacksOffset,
    u_brightOffset,
    u_contrastFactor,
    u_contrastNonZero,
    u_vibAmt,
    u_satFactor,
    u_satNonZero
  );

  // Stage 2: Tone Curves
  if (u_curvesActive > 0.5) {
    vec3 clamped01 = clamp(c / 255.0, 0.0, 1.0);
    float r1 = texture(u_curveLut, vec2((floor(clamped01.r * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).r;
    float g1 = texture(u_curveLut, vec2((floor(clamped01.g * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).g;
    float b1 = texture(u_curveLut, vec2((floor(clamped01.b * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).b;
    float r2 = texture(u_curveLut, vec2((floor(r1 * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).a;
    float g2 = texture(u_curveLut, vec2((floor(g1 * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).a;
    float b2 = texture(u_curveLut, vec2((floor(b1 * 255.0 + 0.5) + 0.5) / 256.0, 0.5)).a;
    c = vec3(r2, g2, b2) * 255.0;
  }

  // Stage 3A: 8-channel HSL
  if (u_hslActive > 0.5) {
    vec3 hsl = rgbToHslDeg(c);
    if (hsl.y >= 0.02) {
      float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 285.0, 330.0);
      float widths[8] = float[8](32.0, 30.0, 32.0, 52.0, 48.0, 45.0, 38.0, 34.0);
      vec3 delta = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        vec3 ch = u_hslDelta[i];
        if (ch.x != 0.0 || ch.y != 0.0 || ch.z != 0.0) {
          float dist = abs(hsl.x - centers[i]);
          if (dist > 180.0) dist = 360.0 - dist;
          if (dist < widths[i]) {
            float w = 0.5 * (1.0 + cos(3.14159265 * dist / widths[i]));
            delta += ch * w;
          }
        }
      }
      if (delta.x != 0.0 || delta.y != 0.0 || delta.z != 0.0) {
        float nextH = hsl.x + (delta.x / 100.0) * 35.0;
        float nextS = clamp(hsl.y * (1.0 + delta.y / 100.0), 0.0, 1.0);
        float sAtt = hsl.y > 0.15 ? 1.0 : hsl.y / 0.15;
        float nextL = clamp(hsl.z + (delta.z / 100.0) * 0.35 * sAtt, 0.0, 1.0);
        c = hslDegToRgb(nextH, nextS, nextL);
      }
    }
  }

  // Stage 3B: Point Color
  if (u_pcCount > 0) {
    vec3 hsl = rgbToHslDeg(c);
    float totalW = 0.0;
    vec3 sumD = vec3(0.0);
    for (int i = 0; i < 6; i++) {
      if (i >= u_pcCount) break;
      float w = evalPointColorWeight(hsl.x, hsl.y, hsl.z, u_pcTargets[i]);
      if (w > 0.004) {
        sumD += u_pcShifts[i] * w;
        totalW += w;
      }
    }
    if (totalW > 0.004) {
      float sc = totalW > 1.0 ? 1.0 / totalW : 1.0;
      float nextH = hsl.x + (sumD.x * sc / 100.0) * 65.0;
      float nextS = clamp(hsl.y * (1.0 + (sumD.y * sc) / 100.0), 0.0, 1.0);
      float nextL = clamp(hsl.z + ((sumD.z * sc) / 100.0) * 0.42, 0.0, 1.0);
      c = hslDegToRgb(nextH, nextS, nextL);
    }
  }

  // Stage 3C: 3-Way Color Grading
  if (u_cgActive > 0.5) {
    float luma = clamp((0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0, 0.0, 1.0);
    float midCenter = clamp(0.5 - (clamp(u_cgBlendBalance.y, -100.0, 100.0) / 100.0) * 0.24, 0.22, 0.78);
    float blendNorm = clamp(u_cgBlendBalance.x, 0.0, 100.0) / 100.0;
    float feather = 0.08 + blendNorm * 0.38;

    float sStart = clamp(midCenter - 0.16 - feather * 0.65, 0.02, 0.85);
    float sEnd = clamp(midCenter + feather * 0.55, sStart + 0.04, 0.98);
    float wS = 1.0 - smoothstep01(sStart, sEnd, luma);

    float hEnd = clamp(midCenter + 0.16 + feather * 0.65, 0.15, 0.98);
    float hStart = clamp(midCenter - feather * 0.55, 0.02, hEnd - 0.04);
    float wH = smoothstep01(hStart, hEnd, luma);

    float halfSpan = 0.24 + blendNorm * 0.34;
    float distMid = abs(luma - midCenter) / halfSpan;
    float wM = max(0.0, 1.0 - smoothstep01(0.1, 1.15, distMid));

    float wSum = max(1e-5, wS + wM + wH);
    wS /= wSum;
    wM /= wSum;
    wH /= wSum;

    float envArg = abs(luma * 2.0 - 1.0);
    float tintEnv = 0.25 + 0.75 * (1.0 - envArg * envArg * envArg);
    vec3 tint = (u_cgSTint * wS + u_cgMTint * wM + u_cgHTint * wH) * tintEnv;
    float dl = u_cgLum.x * wS + u_cgLum.y * wM + u_cgLum.z * wH;
    c += tint + dl;
  }

  // Stage 4: Local Mask Adjustments
  if (u_maskCount > 0) {
    for (int m = 0; m < 8; m++) {
      if (m >= u_maskCount) break;
      float mAlpha = evalMaskAlpha(u_maskMeta[m], u_maskGeom[m], u_maskBrushCh[m], v_fullUv, u_brushMaskTex);
      if (mAlpha <= 0.004) continue;
      vec4 ma = u_maskAdjA[m];
      vec4 mb = u_maskAdjB[m];
      float mContrast = ma.y >= 0.0 ? 1.0 + (ma.y / 100.0) * 1.4 : 1.0 / (1.0 + (-ma.y / 100.0) * 1.4);
      vec3 mc = applyBasicToneAndColor(
        c,
        pow(2.0, ma.x),
        (mb.x / 100.0) * 42.0,
        (mb.y / 100.0) * 32.0,
        ma.z / 100.0,
        ma.w / 100.0,
        0.0,
        0.0,
        0.0,
        mContrast,
        abs(ma.y) > 0.0 ? 1.0 : 0.0,
        0.0,
        1.0 + mb.z / 100.0,
        abs(mb.z) > 0.0 ? 1.0 : 0.0
      );
      c = mix(c, mc, mAlpha);
    }
  }

  // Stage 5: Preset B&W, Sepia, Vignette, Grain
  if (u_grayAmt > 0.0) {
    float gray = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    c = mix(c, vec3(gray), u_grayAmt);
  }
  if (u_sepiaAmt > 0.0) {
    vec3 sep = vec3(
      0.393 * c.r + 0.769 * c.g + 0.189 * c.b,
      0.349 * c.r + 0.686 * c.g + 0.168 * c.b,
      0.272 * c.r + 0.534 * c.g + 0.131 * c.b
    );
    c = mix(c, sep, u_sepiaAmt);
  }
  if (u_vignetteAmt > 0.0) {
    vec2 center = vec2(u_fullSize) * 0.5;
    float maxDistSq = max(1.0, dot(center, center));
    vec2 d = v_fullUv * vec2(u_fullSize) - center;
    float normDist = dot(d, d) / maxDistSq;
    float falloff = max(0.0, 1.0 - u_vignetteAmt * 0.78 * pow(max(0.0, normDist), 1.35));
    c *= falloff;
  }
  if (u_grainAmt > 0.0) {
    vec2 seedPt = floor(v_fullUv * vec2(u_fullSize));
    float rnd = fract(sin(dot(seedPt, vec2(12.9898, 78.233))) * 43758.5453);
    c += (rnd - 0.5) * (u_grainAmt * 0.65);
  }

  c = clamp(c, 0.0, 255.0);

  if (u_applyOverlays > 0.5) {
    if (u_overlayMaskActive > 0.5) {
      float mAlpha = evalMaskAlpha(u_overlayMaskMeta, u_overlayMaskGeom, u_overlayMaskBrushCh, v_fullUv, u_brushMaskTex);
      if (mAlpha > 0.01) {
        c = mix(c, vec3(239.0, 45.0, 68.0), mAlpha * 0.45);
      }
    }
    if (u_previewPcActive > 0.5) {
      vec3 hsl = rgbToHslDeg(c);
      float w = evalPointColorWeight(hsl.x, hsl.y, hsl.z, u_previewPcTarget);
      if (w < 0.99) {
        float gray = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        float dimmed = gray * 0.35;
        c = mix(vec3(dimmed), c, w);
      }
    }
  }

  fragColor = vec4(clamp(c / 255.0, 0.0, 1.0), srcPx.a);
}`;

export const TEX_BLUR_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
in vec2 v_fullUv;
out vec4 fragColor;

uniform sampler2D u_srcTex;
uniform ivec2 u_texSize;
uniform int u_axis; // 0 = horizontal from RGBA, 1 = vertical from RG
uniform int u_rad1;
uniform int u_rad2;

void main() {
  ivec2 maxCoord = max(ivec2(0), u_texSize - ivec2(1));
  ivec2 pCoord = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);

  float sum1 = 0.0;
  float sum2 = 0.0;
  float cnt1 = 0.0;
  float cnt2 = 0.0;

  for (int k = -36; k <= 36; k++) {
    if (abs(k) > u_rad2) continue;
    ivec2 sampleCoord = u_axis == 0
      ? clamp(pCoord + ivec2(k, 0), ivec2(0), maxCoord)
      : clamp(pCoord + ivec2(0, k), ivec2(0), maxCoord);
    vec4 px = texelFetch(u_srcTex, sampleCoord, 0);
    if (u_axis == 0) {
      float lum = 0.2126 * px.r + 0.7152 * px.g + 0.0722 * px.b;
      sum2 += lum;
      cnt2 += 1.0;
      if (abs(k) <= u_rad1) {
        sum1 += lum;
        cnt1 += 1.0;
      }
    } else {
      sum2 += px.g;
      cnt2 += 1.0;
      if (abs(k) <= u_rad1) {
        sum1 += px.r;
        cnt1 += 1.0;
      }
    }
  }

  fragColor = vec4(sum1 / max(1.0, cnt1), sum2 / max(1.0, cnt2), 0.0, 1.0);
}`;

export const DETAIL_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
in vec2 v_fullUv;
out vec4 fragColor;

uniform sampler2D u_baseTex;
uniform sampler2D u_blurTex;
uniform sampler2D u_brushMaskTex;
uniform ivec2 u_texSize;

uniform float u_textureNorm; // -1..1
uniform float u_totalSpatial;
uniform float u_thresh; // 0..28
uniform float u_sharpenAmt;
uniform float u_clarityAmt;
uniform float u_hasLocalClarity;

uniform int u_maskCount;
uniform vec4 u_maskMeta[8];
uniform vec4 u_maskGeom[8];
uniform float u_maskClarity[8];
uniform int u_maskBrushCh[8];

uniform float u_overlayMaskActive;
uniform vec4 u_overlayMaskMeta;
uniform vec4 u_overlayMaskGeom;
uniform int u_overlayMaskBrushCh;
uniform float u_previewPcActive;
uniform vec4 u_previewPcTarget;

${SHARED_MASK_AND_COLOR_GLSL}

float textureDeltaAt(ivec2 coord) {
  if (abs(u_textureNorm) <= 0.001) return 0.0;
  vec3 c = texelFetch(u_baseTex, coord, 0).rgb * 255.0;
  vec2 blurs = texelFetch(u_blurTex, coord, 0).rg * 255.0;
  float y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  float fineBand = y - blurs.r;
  float medBand = blurs.r - blurs.g;
  float macroEdge = abs(y - blurs.g);
  float edgeProtect = 1.0 / (1.0 + (macroEdge / 38.0) * (macroEdge / 38.0));
  float microSignal = fineBand * 0.62 + medBand * 0.58;
  if (u_textureNorm > 0.0) {
    return microSignal * u_textureNorm * 1.65 * (0.3 + 0.7 * edgeProtect);
  }
  return microSignal * u_textureNorm * 1.15 * (0.25 + 0.75 * edgeProtect);
}

vec3 sampleTexturedRgb(ivec2 coord) {
  vec3 c = texelFetch(u_baseTex, coord, 0).rgb * 255.0;
  float d = textureDeltaAt(coord);
  return clamp(c + d, 0.0, 255.0);
}

void main() {
  ivec2 maxCoord = max(ivec2(0), u_texSize - ivec2(1));
  ivec2 pCoord = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);
  vec4 basePx = texelFetch(u_baseTex, pCoord, 0);
  if (basePx.a <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 center = sampleTexturedRgb(pCoord);
  vec3 outC = center;

  float localClarity = 0.0;
  if (u_hasLocalClarity > 0.5 && u_maskCount > 0) {
    for (int m = 0; m < 8; m++) {
      if (m >= u_maskCount) break;
      if (u_maskClarity[m] != 0.0) {
        float mAlpha = evalMaskAlpha(u_maskMeta[m], u_maskGeom[m], u_maskBrushCh[m], v_fullUv, u_brushMaskTex);
        localClarity += u_maskClarity[m] * 0.0055 * mAlpha;
      }
    }
  }

  float strength = u_totalSpatial + localClarity;
  bool insideBorder =
    pCoord.x > 0 && pCoord.x < maxCoord.x && pCoord.y > 0 && pCoord.y < maxCoord.y;

  if (insideBorder && abs(strength) > 0.02) {
    vec3 blur = (
      sampleTexturedRgb(pCoord + ivec2(-1, 0)) +
      sampleTexturedRgb(pCoord + ivec2(1, 0)) +
      sampleTexturedRgb(pCoord + ivec2(0, -1)) +
      sampleTexturedRgb(pCoord + ivec2(0, 1))
    ) * 0.25;
    vec3 diff = center - blur;
    if (strength > 0.0) {
      bool allowAll = !(u_sharpenAmt > 0.0 && localClarity == 0.0 && u_clarityAmt == 0.0);
      vec3 sharpened = clamp(center + diff * strength * 1.4, 0.0, 255.0);
      outC.r = (allowAll || abs(diff.r) >= u_thresh) ? sharpened.r : center.r;
      outC.g = (allowAll || abs(diff.g) >= u_thresh) ? sharpened.g : center.g;
      outC.b = (allowAll || abs(diff.b) >= u_thresh) ? sharpened.b : center.b;
    } else {
      float mixAmt = clamp(-strength, 0.0, 0.85);
      outC = clamp(mix(center, blur, mixAmt), 0.0, 255.0);
    }
  }

  if (u_overlayMaskActive > 0.5) {
    float mAlpha = evalMaskAlpha(u_overlayMaskMeta, u_overlayMaskGeom, u_overlayMaskBrushCh, v_fullUv, u_brushMaskTex);
    if (mAlpha > 0.01) {
      outC = mix(outC, vec3(239.0, 45.0, 68.0), mAlpha * 0.45);
    }
  }
  if (u_previewPcActive > 0.5) {
    vec3 hsl = rgbToHslDeg(outC);
    float w = evalPointColorWeight(hsl.x, hsl.y, hsl.z, u_previewPcTarget);
    if (w < 0.99) {
      float gray = 0.2126 * outC.r + 0.7152 * outC.g + 0.0722 * outC.b;
      float dimmed = gray * 0.35;
      outC = mix(vec3(dimmed), outC, w);
    }
  }

  fragColor = vec4(clamp(outC / 255.0, 0.0, 1.0), basePx.a);
}`;

export const GLOW_EXTRACT_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_srcTex;
uniform int u_mode; // 0 = Halation extract, 1 = Bloom extract
uniform float u_halThresh;
uniform vec3 u_halColor;
uniform float u_bloomHiBias;

float smoothstep01g(float e0, float e1, float x) {
  float denom = e1 - e0;
  float t = clamp((x - e0) / (abs(denom) < 1e-5 ? 1e-5 : denom), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

void main() {
  vec4 px = texture(u_srcTex, v_uv);
  if (px.a <= 0.001) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 lin = pow(clamp(px.rgb, 0.0, 1.0), vec3(2.2));
  float luma = 0.2126 * lin.r + 0.7152 * lin.g + 0.0722 * lin.b;
  if (u_mode == 0) {
    if (luma <= u_halThresh) {
      fragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    float excess = (luma - u_halThresh) / max(0.05, 1.0 - u_halThresh);
    fragColor = vec4(u_halColor * excess, 1.0);
  } else {
    float weight = (1.0 - u_bloomHiBias) + u_bloomHiBias * smoothstep01g(0.18, 0.85, luma);
    fragColor = vec4(lin * weight, 1.0);
  }
}`;

export const GLOW_BLUR_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_srcTex;
uniform ivec2 u_texSize;
uniform int u_axis; // 0 = horizontal, 1 = vertical
uniform int u_radius;

void main() {
  ivec2 maxCoord = max(ivec2(0), u_texSize - ivec2(1));
  ivec2 pCoord = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);
  int rad = clamp(u_radius, 1, 24);
  vec3 sum = vec3(0.0);
  float count = 0.0;
  for (int k = -24; k <= 24; k++) {
    if (abs(k) > rad) continue;
    ivec2 sc = u_axis == 0
      ? clamp(pCoord + ivec2(k, 0), ivec2(0), maxCoord)
      : clamp(pCoord + ivec2(0, k), ivec2(0), maxCoord);
    sum += texelFetch(u_srcTex, sc, 0).rgb;
    count += 1.0;
  }
  fragColor = vec4(sum / max(1.0, count), 1.0);
}`;

export const FILM_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
in vec2 v_fullUv;
out vec4 fragColor;

uniform sampler2D u_srcTex;
uniform sampler2D u_filmCurveLut;
uniform sampler2D u_halTex;
uniform sampler2D u_bloomTex;
uniform sampler2D u_brushMaskTex;
uniform ivec2 u_texSize;
uniform ivec2 u_fullSize;
uniform int u_filmPassMode; // 0 = full single-pass, 1 = stage1+2 (pre-glow), 2 = stage3+4+5 (post-glow)

// Stage 1: Film Sim
uniform float u_simActive;
uniform mat3 u_filmMatrix;
uniform float u_filmWarmth;
uniform float u_filmTint;
uniform float u_filmContrast;
uniform float u_filmSat;
uniform float u_filmMonoMix;
uniform vec3 u_filmMonoWeights;
uniform vec3 u_filmShadowTint;
uniform vec3 u_filmHighlightTint;
uniform float u_filmBlackLift;

// Stage 2: Vignette & Light Leak
uniform float u_vigActive;
uniform vec4 u_vigParams; // intensity, range, feather, roundness
uniform vec2 u_vigCenter;

uniform float u_leakActive;
uniform vec4 u_leakParams; // x, y, sizeNorm, feather
uniform vec3 u_leakAngInt; // cos(-ang), sin(-ang), intensity
uniform vec3 u_leakColor; // 0..255

// Stage 3: Halation & Bloom
uniform float u_halActive;
uniform float u_halInt;
uniform float u_bloomActive;
uniform vec2 u_bloomIntDetail; // x=bloomInt, y=detailRetain

// Stage 4: Fade
uniform float u_fadeActive;
uniform vec3 u_fadeParams; // blackLiftPx, spanScale, satMult
uniform vec4 u_fadeShTint; // rgb, str
uniform vec4 u_fadeHiTint; // rgb, str

// Stage 5: Grain
uniform float u_grainActive;
uniform vec4 u_grainParams; // amp, baseCell, roughAmt, chromaRatio
uniform vec2 u_grainHiSeed; // hiBias, seedNorm

// Overlays
uniform float u_applyOverlays;
uniform float u_overlayMaskActive;
uniform vec4 u_overlayMaskMeta;
uniform vec4 u_overlayMaskGeom;
uniform int u_overlayMaskBrushCh;
uniform float u_previewPcActive;
uniform vec4 u_previewPcTarget;

${SHARED_MASK_AND_COLOR_GLSL}

float hash21(vec2 p, float seedOffset) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + seedOffset);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float smoothValueNoise(vec2 coord, float seedOffset) {
  vec2 i = floor(coord);
  vec2 f = fract(coord);
  float n00 = (hash21(i, seedOffset) + hash21(i + vec2(17.0, 31.0), seedOffset)) - 1.0;
  float n10 = (hash21(i + vec2(1.0, 0.0), seedOffset) + hash21(i + vec2(18.0, 31.0), seedOffset)) - 1.0;
  float n01 = (hash21(i + vec2(0.0, 1.0), seedOffset) + hash21(i + vec2(17.0, 32.0), seedOffset)) - 1.0;
  float n11 = (hash21(i + vec2(1.0, 1.0), seedOffset) + hash21(i + vec2(18.0, 32.0), seedOffset)) - 1.0;
  return mix(mix(n00, n10, f.x), mix(n01, n11, f.x), f.y);
}

vec3 lookupFilmCurve(vec3 rgb255) {
  vec3 u = (clamp(rgb255, 0.0, 255.0) + 0.5) / 256.0;
  float r1 = texture(u_filmCurveLut, vec2(u.r, 0.5)).r * 255.0;
  float g1 = texture(u_filmCurveLut, vec2(u.g, 0.5)).g * 255.0;
  float b1 = texture(u_filmCurveLut, vec2(u.b, 0.5)).b * 255.0;
  float rm = texture(u_filmCurveLut, vec2((clamp(r1, 0.0, 255.0) + 0.5) / 256.0, 0.5)).a * 255.0;
  float gm = texture(u_filmCurveLut, vec2((clamp(g1, 0.0, 255.0) + 0.5) / 256.0, 0.5)).a * 255.0;
  float bm = texture(u_filmCurveLut, vec2((clamp(b1, 0.0, 255.0) + 0.5) / 256.0, 0.5)).a * 255.0;
  return vec3(rm, gm, bm);
}

void main() {
  ivec2 maxCoord = max(ivec2(0), u_texSize - ivec2(1));
  ivec2 pCoord = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);
  vec4 srcPx = texelFetch(u_srcTex, pCoord, 0);
  if (srcPx.a <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 c = srcPx.rgb * 255.0;
  vec2 fullSizeF = vec2(max(ivec2(1), u_fullSize));
  vec2 fullCoord = clamp(v_fullUv, 0.0, 1.0) * fullSizeF;

  if (u_filmPassMode != 2) {
    if (u_simActive > 0.5) {
      c = u_filmMatrix * c;
      c.r += u_filmWarmth + u_filmTint * 0.3;
      c.g -= u_filmTint * 0.55;
      c.b += -u_filmWarmth + u_filmTint * 0.3;

      if (u_filmMonoMix > 0.0) {
        float gray = dot(u_filmMonoWeights, c);
        c = mix(c, vec3(gray), u_filmMonoMix);
      } else if (abs(u_filmSat - 1.0) > 0.002) {
        float luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        c = luma + (c - luma) * u_filmSat;
      }

      c = lookupFilmCurve(c);

      float lumNorm = clamp((0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0, 0.0, 1.0);
      float shW = (1.0 - lumNorm) * (1.0 - lumNorm);
      float hiW = lumNorm * lumNorm;
      c = (c - 128.0) * u_filmContrast + 128.0 + u_filmShadowTint * shW + u_filmHighlightTint * hiW;

      if (u_filmBlackLift > 0.0) {
        float lf = u_filmBlackLift / 255.0;
        c = u_filmBlackLift + c * (1.0 - lf);
      }
      c = clamp(c, 0.0, 255.0);
    }

    if (u_vigActive > 0.5) {
      vec2 halfWH = max(vec2(1.0), fullSizeF * 0.5);
      float halfMax = max(1.0, max(fullSizeF.x, fullSizeF.y) * 0.5);
      vec2 vigCenterPx = u_vigCenter * fullSizeF;
      vec2 dNorm = (fullCoord - vigCenterPx) / halfWH;
      float ellipDist = length(dNorm);
      float circDist = length((fullCoord - vigCenterPx) / halfMax) * 1.1;
      float rParam = u_vigParams.w;
      float roundW = (rParam + 1.0) * 0.5;
      float boxDist = max(abs(dNorm.x), abs(dNorm.y));
      float dist = rParam >= 0.0
        ? mix(ellipDist, circDist, rParam)
        : mix(boxDist, ellipDist, roundW * 2.0);
      float startR = 0.25 + (1.0 - u_vigParams.y) * 0.85;
      float endR = startR + 0.18 + u_vigParams.z * 0.85;
      float fall = smoothstep01(startR, endR, dist);
      c *= (1.0 - fall * u_vigParams.x * 0.88);
    }

    if (u_leakActive > 0.5) {
      vec2 leakCenter = u_leakParams.xy * fullSizeF;
      float leakRad = max(16.0, max(fullSizeF.x, fullSizeF.y) * u_leakParams.z);
      vec2 dl = fullCoord - leakCenter;
      float lx = dl.x * u_leakAngInt.x - dl.y * u_leakAngInt.y;
      float ly = dl.x * u_leakAngInt.y + dl.y * u_leakAngInt.x;
      float anisoDist = length(vec2(lx / (leakRad * 1.45), ly / (leakRad * 0.72)));
      float inner = max(0.0, 0.35 - u_leakParams.w * 0.3);
      float falloff = 1.0 - smoothstep01(inner, 1.05 + u_leakParams.w * 0.45, anisoDist);
      if (falloff > 0.002) {
        vec3 lc = u_leakColor * (falloff * u_leakAngInt.z);
        c = 255.0 - ((255.0 - c) * (255.0 - lc)) / 255.0;
      }
    }
    c = clamp(c, 0.0, 255.0);
  }

  if (u_filmPassMode == 2) {
    vec3 lin = pow(clamp(c / 255.0, 0.0, 1.0), vec3(2.2));
    if (u_bloomActive > 0.5) {
      vec3 bRgb = texture(u_bloomTex, v_uv).rgb;
      float bInt = u_bloomIntDetail.x;
      float det = u_bloomIntDetail.y;
      vec3 soft = 1.0 - (1.0 - lin) * (1.0 - clamp(bRgb * bInt, 0.0, 1.0));
      float hazeMix = bInt * (0.45 - det * 0.35);
      lin = mix(soft, bRgb, hazeMix);
    }
    if (u_halActive > 0.5) {
      vec3 hRgb = clamp(texture(u_halTex, v_uv).rgb * u_halInt, 0.0, 1.0);
      lin = 1.0 - (1.0 - lin) * (1.0 - hRgb);
    }
    c = pow(clamp(lin, 0.0, 1.0), vec3(1.0 / 2.2)) * 255.0;
  }

  if (u_filmPassMode != 1) {
    if (u_fadeActive > 0.5) {
      if (u_fadeParams.z < 0.999) {
        float gray = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        c = gray + (c - gray) * u_fadeParams.z;
      }
      c = u_fadeParams.x + c * u_fadeParams.y;
      float lumN = clamp((0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0, 0.0, 1.0);
      float shW = (1.0 - lumN) * (1.0 - lumN) * u_fadeShTint.w;
      float hiW = lumN * lumN * u_fadeHiTint.w;
      if (shW > 0.001) c = mix(c, u_fadeShTint.rgb, shW);
      if (hiW > 0.001) c = mix(c, u_fadeHiTint.rgb, hiW);
      c = clamp(c, 0.0, 255.0);
    }

    if (u_grainActive > 0.5) {
      float resScale = max(0.65, max(fullSizeF.x, fullSizeF.y) / 1000.0);
      float stepSz = max(1.0, u_grainParams.y * resScale);
      float microW = 0.16 + u_grainParams.z * 0.44;
      float coarseW = 1.0 - microW * 0.5;
      float coarse = smoothValueNoise(fullCoord / stepSz, u_grainHiSeed.y);
      float micro = hash21(floor(fullCoord), u_grainHiSeed.y + 0.37) - 0.5;
      float lumaN = coarse * coarseW + micro * microW;

      float lumN = clamp((0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0, 0.0, 1.0);
      float midEnv = 0.45 + 0.55 * sin(lumN * 3.14159265);
      float hiB = u_grainHiSeed.x;
      float biasEnv = mix(1.15 - lumN * 0.65, 0.45 + lumN * 0.75, hiB);
      float weight = midEnv * biasEnv * u_grainParams.x;
      float lShift = lumaN * weight;
      float chromaRatio = u_grainParams.w;
      float cR = 0.0;
      float cB = 0.0;
      if (chromaRatio > 0.001) {
        float cgStep = max(2.0, stepSz * 1.45);
        cR = (smoothValueNoise(fullCoord / cgStep, u_grainHiSeed.y + 0.61) * 0.5) * weight * chromaRatio;
        cB = (smoothValueNoise(fullCoord / cgStep, u_grainHiSeed.y + 0.89) * 0.5) * weight * chromaRatio;
      }
      c.r = clamp(c.r + lShift + cR, 0.0, 255.0);
      c.g = clamp(c.g + lShift - (cR + cB) * 0.35, 0.0, 255.0);
      c.b = clamp(c.b + lShift + cB, 0.0, 255.0);
    }

    if (u_applyOverlays > 0.5) {
      if (u_overlayMaskActive > 0.5) {
        float mAlpha = evalMaskAlpha(u_overlayMaskMeta, u_overlayMaskGeom, u_overlayMaskBrushCh, v_fullUv, u_brushMaskTex);
        if (mAlpha > 0.01) {
          c = mix(c, vec3(239.0, 45.0, 68.0), mAlpha * 0.45);
        }
      }
      if (u_previewPcActive > 0.5) {
        vec3 hsl = rgbToHslDeg(c);
        float w = evalPointColorWeight(hsl.x, hsl.y, hsl.z, u_previewPcTarget);
        if (w < 0.99) {
          float gray = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
          c = mix(vec3(gray * 0.35), c, w);
        }
      }
    }
  }

  fragColor = vec4(clamp(c / 255.0, 0.0, 1.0), srcPx.a);
}`;

/* ---------------- WebGL2 Engine Singleton ---------------- */

export interface WebGL2RenderResult {
  ok: boolean;
  canvas?: HTMLCanvasElement;
  reason?: string;
}

export interface GpuDiagnosticsSnapshot {
  available: boolean;
  renderer: string;
  vendor: string;
  isSoftwareRenderer: boolean;
  maxTexSize: number;
  sourceTextureCount: number;
  sourceTextureBytes: number;
  fboBytes: number;
  totalGpuBytes: number;
  gpuRenderCount: number;
  lastRenderMs: number;
  lastUploadMs: number;
  lastPassMs: number;
}

interface GpuSourceTextureEntry {
  key: string;
  assetId: string;
  width: number;
  height: number;
  texture: WebGLTexture;
}

interface DehazeCacheEntry {
  dw: number;
  dh: number;
  airR: number;
  airG: number;
  airB: number;
  dBytes: Uint8Array;
}

interface CachedProgram<K extends string> {
  program: WebGLProgram;
  uniforms: Record<K, WebGLUniformLocation | null>;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create shader');
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'Unknown shader compile error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function createProgramWithUniforms<K extends string>(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
  uniformNames: readonly K[]
): CachedProgram<K> {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('Failed to create program');
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Program link failed';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  const uniforms = {} as Record<K, WebGLUniformLocation | null>;
  for (const name of uniformNames) {
    uniforms[name] = gl.getUniformLocation(prog, name);
  }
  return { program: prog, uniforms };
}

function createRgbaTexture(
  gl: WebGL2RenderingContext,
  filter: number
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create WebGLTexture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  return tex;
}

function hashMaskBrushStrokes(masks: LocalMask[]): string {
  if (masks.length === 0) return 'none';
  return masks
    .map((m) => {
      const strokes = m.strokes ?? [];
      return `${m.id}:${strokes
        .map(
          (s) =>
            `${s.id}:${s.mode}:${s.size}:${s.feather}:${s.points.length}:${
              s.points.length > 0
                ? `${s.points[0].x.toFixed(3)},${s.points[0].y.toFixed(3)},${s.points[s.points.length - 1].x.toFixed(3)},${s.points[s.points.length - 1].y.toFixed(3)}`
                : ''
            }`
        )
        .join(';')}`;
    })
    .join('|');
}

const GRADE_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_texSize',
  'u_fullSize',
  'u_srcTex',
  'u_curveLut',
  'u_dehazeMap',
  'u_brushMaskTex',
  'u_denoiseActive',
  'u_lumaMix',
  'u_colorMix',
  'u_dehazeStrength',
  'u_dehazeAir',
  'u_rawActive',
  'u_rawWbMult',
  'u_rawParams',
  'u_exposureMult',
  'u_tempShift',
  'u_tintShift',
  'u_highlightsAmt',
  'u_shadowsAmt',
  'u_whitesOffset',
  'u_blacksOffset',
  'u_brightOffset',
  'u_contrastFactor',
  'u_contrastNonZero',
  'u_vibAmt',
  'u_satFactor',
  'u_satNonZero',
  'u_curvesActive',
  'u_hslActive',
  'u_hslDelta',
  'u_pcCount',
  'u_pcTargets',
  'u_pcShifts',
  'u_cgActive',
  'u_cgSTint',
  'u_cgMTint',
  'u_cgHTint',
  'u_cgLum',
  'u_cgBlendBalance',
  'u_maskCount',
  'u_maskMeta',
  'u_maskGeom',
  'u_maskAdjA',
  'u_maskAdjB',
  'u_maskBrushCh',
  'u_grayAmt',
  'u_sepiaAmt',
  'u_vignetteAmt',
  'u_grainAmt',
  'u_applyOverlays',
  'u_overlayMaskActive',
  'u_overlayMaskMeta',
  'u_overlayMaskGeom',
  'u_overlayMaskBrushCh',
  'u_previewPcActive',
  'u_previewPcTarget',
] as const;

const BLUR_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_srcTex',
  'u_texSize',
  'u_axis',
  'u_rad1',
  'u_rad2',
] as const;

const DETAIL_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_texSize',
  'u_baseTex',
  'u_blurTex',
  'u_brushMaskTex',
  'u_textureNorm',
  'u_totalSpatial',
  'u_thresh',
  'u_sharpenAmt',
  'u_clarityAmt',
  'u_hasLocalClarity',
  'u_maskCount',
  'u_maskMeta',
  'u_maskGeom',
  'u_maskClarity',
  'u_maskBrushCh',
  'u_overlayMaskActive',
  'u_overlayMaskMeta',
  'u_overlayMaskGeom',
  'u_overlayMaskBrushCh',
  'u_previewPcActive',
  'u_previewPcTarget',
] as const;

const GLOW_EXTRACT_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_srcTex',
  'u_mode',
  'u_halThresh',
  'u_halColor',
  'u_bloomHiBias',
] as const;

const GLOW_BLUR_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_srcTex',
  'u_texSize',
  'u_axis',
  'u_radius',
] as const;

const FILM_UNIFORM_NAMES = [
  'u_flipY',
  'u_uvRegion',
  'u_srcTex',
  'u_filmCurveLut',
  'u_halTex',
  'u_bloomTex',
  'u_brushMaskTex',
  'u_texSize',
  'u_fullSize',
  'u_filmPassMode',
  'u_simActive',
  'u_filmMatrix',
  'u_filmWarmth',
  'u_filmTint',
  'u_filmContrast',
  'u_filmSat',
  'u_filmMonoMix',
  'u_filmMonoWeights',
  'u_filmShadowTint',
  'u_filmHighlightTint',
  'u_filmBlackLift',
  'u_vigActive',
  'u_vigParams',
  'u_vigCenter',
  'u_leakActive',
  'u_leakParams',
  'u_leakAngInt',
  'u_leakColor',
  'u_halActive',
  'u_halInt',
  'u_bloomActive',
  'u_bloomIntDetail',
  'u_fadeActive',
  'u_fadeParams',
  'u_fadeShTint',
  'u_fadeHiTint',
  'u_grainActive',
  'u_grainParams',
  'u_grainHiSeed',
  'u_applyOverlays',
  'u_overlayMaskActive',
  'u_overlayMaskMeta',
  'u_overlayMaskGeom',
  'u_overlayMaskBrushCh',
  'u_previewPcActive',
  'u_previewPcTarget',
] as const;

class WebGL2ColorEngine {
  private gl: WebGL2RenderingContext | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private disabled = false;
  private maxTexSize = 4096;
  private rendererName = 'Unknown';
  private vendorName = 'Unknown';
  private isSoftwareRenderer = false;

  private gradeProg: CachedProgram<(typeof GRADE_UNIFORM_NAMES)[number]> | null = null;
  private blurProg: CachedProgram<(typeof BLUR_UNIFORM_NAMES)[number]> | null = null;
  private detailProg: CachedProgram<(typeof DETAIL_UNIFORM_NAMES)[number]> | null = null;
  private glowExtractProg: CachedProgram<(typeof GLOW_EXTRACT_UNIFORM_NAMES)[number]> | null = null;
  private glowBlurProg: CachedProgram<(typeof GLOW_BLUR_UNIFORM_NAMES)[number]> | null = null;
  private filmProg: CachedProgram<(typeof FILM_UNIFORM_NAMES)[number]> | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  private curveTex: WebGLTexture | null = null;
  private filmCurveTex: WebGLTexture | null = null;
  private dehazeTex: WebGLTexture | null = null;
  private brushMaskTex: WebGLTexture | null = null;
  private lastBrushHash = '';
  private lastDehazeKey = '';

  private fboBase: WebGLFramebuffer | null = null;
  private texBase: WebGLTexture | null = null;
  private fboBlurA: WebGLFramebuffer | null = null;
  private texBlurA: WebGLTexture | null = null;
  private fboBlurB: WebGLFramebuffer | null = null;
  private texBlurB: WebGLTexture | null = null;
  private fboFilm: WebGLFramebuffer | null = null;
  private texFilm: WebGLTexture | null = null;
  private fboW = 0;
  private fboH = 0;

  private fboGlowA: WebGLFramebuffer | null = null;
  private texGlowA: WebGLTexture | null = null;
  private fboGlowB: WebGLFramebuffer | null = null;
  private texGlowB: WebGLTexture | null = null;
  private fboGlowHal: WebGLFramebuffer | null = null;
  private texGlowHal: WebGLTexture | null = null;
  private glowW = 0;
  private glowH = 0;

  private uploadCanvas: HTMLCanvasElement | null = null;
  private dehazeProbeCanvas: HTMLCanvasElement | null = null;
  private dehazeEstCache = new Map<string, DehazeCacheEntry>();

  private gpuRenderCount = 0;
  private lastRenderMs = 0;
  private lastUploadMs = 0;
  private lastPassMs = 0;

  private sourceTextures = new ByteBudgetLruCache<GpuSourceTextureEntry>({
    maxEntries: 16,
    maxBytes: 256 * 1024 * 1024,
    onEvict: (entry) => {
      if (this.gl && !this.gl.isContextLost()) {
        this.gl.deleteTexture(entry.texture);
      }
    },
  });

  private ensureContext(): WebGL2RenderingContext | null {
    if (this.disabled || typeof document === 'undefined') return null;
    if (this.gl && !this.gl.isContextLost()) return this.gl;

    try {
      const canvas = document.createElement('canvas');
      canvas.addEventListener(
        'webglcontextlost',
        (e) => {
          e.preventDefault();
          this.resetResources();
        },
        false
      );
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      if (!gl) {
        this.disabled = true;
        return null;
      }

      this.canvas = canvas;
      this.gl = gl;
      this.maxTexSize = Math.min(
        16384,
        Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096
      );

      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      const rawRenderer = debugExt
        ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      const rawVendor = debugExt
        ? String(gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL) || '')
        : String(gl.getParameter(gl.VENDOR) || '');
      this.rendererName = rawRenderer || 'WebGL2 Renderer';
      this.vendorName = rawVendor || 'Unknown';
      this.isSoftwareRenderer = /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(
        this.rendererName
      );
      console.info('[WebGL Renderer]', this.rendererName, `(${this.vendorName})`);

      this.gradeProg = createProgramWithUniforms(gl, VERTEX_SHADER_SRC, GRADE_FRAG_SRC, GRADE_UNIFORM_NAMES);
      this.blurProg = createProgramWithUniforms(gl, VERTEX_SHADER_SRC, TEX_BLUR_FRAG_SRC, BLUR_UNIFORM_NAMES);
      this.detailProg = createProgramWithUniforms(gl, VERTEX_SHADER_SRC, DETAIL_FRAG_SRC, DETAIL_UNIFORM_NAMES);
      this.glowExtractProg = createProgramWithUniforms(
        gl,
        VERTEX_SHADER_SRC,
        GLOW_EXTRACT_FRAG_SRC,
        GLOW_EXTRACT_UNIFORM_NAMES
      );
      this.glowBlurProg = createProgramWithUniforms(
        gl,
        VERTEX_SHADER_SRC,
        GLOW_BLUR_FRAG_SRC,
        GLOW_BLUR_UNIFORM_NAMES
      );
      this.filmProg = createProgramWithUniforms(gl, VERTEX_SHADER_SRC, FILM_FRAG_SRC, FILM_UNIFORM_NAMES);

      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      if (!vao || !vbo) throw new Error('Failed to create quad VAO');
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.vao = vao;

      this.curveTex = createRgbaTexture(gl, gl.NEAREST);
      this.filmCurveTex = createRgbaTexture(gl, gl.NEAREST);
      this.dehazeTex = createRgbaTexture(gl, gl.LINEAR);
      this.brushMaskTex = createRgbaTexture(gl, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, this.brushMaskTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        2,
        2,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(16)
      );

      return gl;
    } catch {
      this.disabled = true;
      this.resetResources();
      return null;
    }
  }

  private resetResources(): void {
    this.sourceTextures.clear();
    this.dehazeEstCache.clear();
    this.gradeProg = null;
    this.blurProg = null;
    this.detailProg = null;
    this.glowExtractProg = null;
    this.glowBlurProg = null;
    this.filmProg = null;
    this.vao = null;
    this.curveTex = null;
    this.filmCurveTex = null;
    this.dehazeTex = null;
    this.brushMaskTex = null;
    this.lastBrushHash = '';
    this.lastDehazeKey = '';
    this.fboBase = null;
    this.texBase = null;
    this.fboBlurA = null;
    this.texBlurA = null;
    this.fboBlurB = null;
    this.texBlurB = null;
    this.fboFilm = null;
    this.texFilm = null;
    this.fboGlowA = null;
    this.texGlowA = null;
    this.fboGlowB = null;
    this.texGlowB = null;
    this.fboGlowHal = null;
    this.texGlowHal = null;
    this.fboW = 0;
    this.fboH = 0;
    this.glowW = 0;
    this.glowH = 0;
    this.gl = null;
  }

  public clearAsset(assetIds?: string[]): void {
    if (!assetIds || assetIds.length === 0) {
      this.sourceTextures.clear();
      this.dehazeEstCache.clear();
      this.releaseAllIntermediateFbos();
      return;
    }
    const set = new Set(assetIds);
    this.sourceTextures.deleteMatching((_, entry) => set.has(entry.assetId));
    for (const key of Array.from(this.dehazeEstCache.keys())) {
      for (const id of set) {
        if (key.startsWith(`${id}::`)) {
          this.dehazeEstCache.delete(key);
        }
      }
    }
  }

  public isAvailable(): boolean {
    return this.ensureContext() !== null;
  }

  public getMaxTextureSize(): number {
    this.ensureContext();
    return this.maxTexSize;
  }

  private computeFboBytes(): number {
    let total = 0;
    const baseBytes = this.fboW * this.fboH * 4;
    if (this.texBase) total += baseBytes;
    if (this.texBlurA) total += baseBytes;
    if (this.texBlurB) total += baseBytes;
    if (this.texFilm) total += baseBytes;
    const gBytes = this.glowW * this.glowH * 4;
    if (this.texGlowA) total += gBytes;
    if (this.texGlowB) total += gBytes;
    if (this.texGlowHal) total += gBytes;
    return total;
  }

  public getDiagnostics(): GpuDiagnosticsSnapshot {
    const available = this.gl !== null && !this.gl.isContextLost() ? true : this.ensureContext() !== null;
    const srcStats = this.sourceTextures.getStats();
    const fboBytes = this.computeFboBytes();
    return {
      available,
      renderer: this.rendererName,
      vendor: this.vendorName,
      isSoftwareRenderer: this.isSoftwareRenderer,
      maxTexSize: this.maxTexSize,
      sourceTextureCount: srcStats.entries,
      sourceTextureBytes: srcStats.totalBytes,
      fboBytes,
      totalGpuBytes: srcStats.totalBytes + fboBytes,
      gpuRenderCount: this.gpuRenderCount,
      lastRenderMs: this.lastRenderMs,
      lastUploadMs: this.lastUploadMs,
      lastPassMs: this.lastPassMs,
    };
  }

  private releaseAllIntermediateFbos(): void {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    if (this.fboBase) gl.deleteFramebuffer(this.fboBase);
    if (this.texBase) gl.deleteTexture(this.texBase);
    this.fboBase = null;
    this.texBase = null;
    this.releaseBlurFbos(gl);
    this.releaseFilmIntermediateFbo(gl);
    this.releaseGlowFbos(gl);
    this.fboW = 0;
    this.fboH = 0;
  }

  private releaseBlurFbos(gl: WebGL2RenderingContext): void {
    if (this.fboBlurA) gl.deleteFramebuffer(this.fboBlurA);
    if (this.texBlurA) gl.deleteTexture(this.texBlurA);
    if (this.fboBlurB) gl.deleteFramebuffer(this.fboBlurB);
    if (this.texBlurB) gl.deleteTexture(this.texBlurB);
    this.fboBlurA = null;
    this.texBlurA = null;
    this.fboBlurB = null;
    this.texBlurB = null;
  }

  private releaseFilmIntermediateFbo(gl: WebGL2RenderingContext): void {
    if (this.fboFilm) gl.deleteFramebuffer(this.fboFilm);
    if (this.texFilm) gl.deleteTexture(this.texFilm);
    this.fboFilm = null;
    this.texFilm = null;
  }

  private releaseGlowFbos(gl: WebGL2RenderingContext): void {
    if (this.fboGlowA) gl.deleteFramebuffer(this.fboGlowA);
    if (this.texGlowA) gl.deleteTexture(this.texGlowA);
    if (this.fboGlowB) gl.deleteFramebuffer(this.fboGlowB);
    if (this.texGlowB) gl.deleteTexture(this.texGlowB);
    if (this.fboGlowHal) gl.deleteFramebuffer(this.fboGlowHal);
    if (this.texGlowHal) gl.deleteTexture(this.texGlowHal);
    this.fboGlowA = null;
    this.texGlowA = null;
    this.fboGlowB = null;
    this.texGlowB = null;
    this.fboGlowHal = null;
    this.texGlowHal = null;
    this.glowW = 0;
    this.glowH = 0;
  }

  private ensureFbos(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    needBase: boolean,
    needBlur: boolean,
    needFilmIntermediate: boolean
  ): void {
    if (!needBase && !needBlur && !needFilmIntermediate) {
      if (this.fboBase || this.fboBlurA || this.fboFilm) {
        if (this.fboBase) gl.deleteFramebuffer(this.fboBase);
        if (this.texBase) gl.deleteTexture(this.texBase);
        this.fboBase = null;
        this.texBase = null;
        this.releaseBlurFbos(gl);
        this.releaseFilmIntermediateFbo(gl);
        this.fboW = 0;
        this.fboH = 0;
      }
      return;
    }

    const sizeChanged = this.fboW !== w || this.fboH !== h;
    if (sizeChanged) {
      if (this.fboBase) gl.deleteFramebuffer(this.fboBase);
      if (this.texBase) gl.deleteTexture(this.texBase);
      this.fboBase = null;
      this.texBase = null;
      this.releaseBlurFbos(gl);
      this.releaseFilmIntermediateFbo(gl);
      this.fboW = w;
      this.fboH = h;
    }

    if (needBase && (!this.fboBase || !this.texBase)) {
      this.texBase = createRgbaTexture(gl, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboBase = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBase);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texBase, 0);
    }

    if (!needBlur) {
      if (this.fboBlurA || this.fboBlurB) {
        this.releaseBlurFbos(gl);
      }
    } else if (!this.fboBlurA || !this.texBlurA || !this.fboBlurB || !this.texBlurB) {
      this.texBlurA = createRgbaTexture(gl, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboBlurA = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurA);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texBlurA, 0);

      this.texBlurB = createRgbaTexture(gl, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboBlurB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texBlurB, 0);
    }

    if (!needFilmIntermediate) {
      if (this.fboFilm) {
        this.releaseFilmIntermediateFbo(gl);
      }
    } else if (!this.fboFilm || !this.texFilm) {
      this.texFilm = createRgbaTexture(gl, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboFilm = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboFilm);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texFilm, 0);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private ensureGlowFbos(
    gl: WebGL2RenderingContext,
    dw: number,
    dh: number,
    needHal: boolean
  ): void {
    const changed = this.glowW !== dw || this.glowH !== dh;
    if (changed) {
      this.releaseGlowFbos(gl);
      this.glowW = dw;
      this.glowH = dh;
    }
    if (!this.fboGlowA || !this.texGlowA || !this.fboGlowB || !this.texGlowB) {
      this.texGlowA = createRgbaTexture(gl, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboGlowA = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowA);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texGlowA, 0);

      this.texGlowB = createRgbaTexture(gl, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboGlowB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texGlowB, 0);
    }
    if (needHal && (!this.fboGlowHal || !this.texGlowHal)) {
      this.texGlowHal = createRgbaTexture(gl, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.fboGlowHal = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowHal);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.texGlowHal,
        0
      );
    } else if (!needHal && this.fboGlowHal) {
      gl.deleteFramebuffer(this.fboGlowHal);
      if (this.texGlowHal) gl.deleteTexture(this.texGlowHal);
      this.fboGlowHal = null;
      this.texGlowHal = null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private getOrUploadSourceTexture(
    gl: WebGL2RenderingContext,
    sourceKey: string,
    assetId: string,
    source: CachedImageSource | HTMLCanvasElement,
    targetW: number,
    targetH: number,
    roi?: ViewportRoiRect | null,
    fullW?: number,
    fullH?: number
  ): WebGLTexture {
    const roiTag = roi ? `roi:${roi.x},${roi.y},${roi.width}x${roi.height}` : 'full';
    const cacheKey = `${sourceKey}::${roiTag}::${targetW}x${targetH}`;
    const cached = this.sourceTextures.get(cacheKey);
    if (cached) return cached.texture;

    const srcW =
      typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement
        ? source.naturalWidth || source.width
        : source.width;
    const srcH =
      typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement
        ? source.naturalHeight || source.height
        : source.height;

    let uploadSource: TexImageSource = source;
    if (roi && fullW && fullH) {
      const sx = (roi.x / fullW) * srcW;
      const sy = (roi.y / fullH) * srcH;
      const sw = Math.max(1, (roi.width / fullW) * srcW);
      const sh = Math.max(1, (roi.height / fullH) * srcH);
      if (!this.uploadCanvas) {
        this.uploadCanvas = document.createElement('canvas');
      }
      if (this.uploadCanvas.width !== targetW) this.uploadCanvas.width = targetW;
      if (this.uploadCanvas.height !== targetH) this.uploadCanvas.height = targetH;
      const uctx = this.uploadCanvas.getContext('2d');
      if (uctx) {
        uctx.clearRect(0, 0, targetW, targetH);
        uctx.imageSmoothingEnabled = true;
        uctx.imageSmoothingQuality = 'high';
        uctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
        uploadSource = this.uploadCanvas;
      }
    } else if (srcW !== targetW || srcH !== targetH) {
      if (!this.uploadCanvas) {
        this.uploadCanvas = document.createElement('canvas');
      }
      if (this.uploadCanvas.width !== targetW) this.uploadCanvas.width = targetW;
      if (this.uploadCanvas.height !== targetH) this.uploadCanvas.height = targetH;
      const uctx = this.uploadCanvas.getContext('2d');
      if (uctx) {
        uctx.clearRect(0, 0, targetW, targetH);
        uctx.imageSmoothingEnabled = true;
        uctx.imageSmoothingQuality = 'high';
        uctx.drawImage(source, 0, 0, targetW, targetH);
        uploadSource = this.uploadCanvas;
      }
    }

    const tex = createRgbaTexture(gl, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);

    this.sourceTextures.set(
      cacheKey,
      { key: cacheKey, assetId, width: targetW, height: targetH, texture: tex },
      targetW * targetH * 4
    );
    return tex;
  }

  public render(
    source: CachedImageSource | HTMLCanvasElement,
    sourceKey: string,
    assetId: string,
    targetW: number,
    targetH: number,
    profile: EffectiveImageProfile,
    options: {
      overlayMask?: LocalMask | null;
      previewPointColor?: PointColorSwatch | null;
      roi?: ViewportRoiRect | null;
      fullWidth?: number;
      fullHeight?: number;
    } = {}
  ): WebGL2RenderResult {
    const tStart = typeof performance !== 'undefined' ? performance.now() : 0;
    const gl = this.ensureContext();
    if (
      !gl ||
      !this.canvas ||
      !this.gradeProg ||
      !this.blurProg ||
      !this.detailProg ||
      !this.glowExtractProg ||
      !this.glowBlurProg ||
      !this.filmProg ||
      !this.vao
    ) {
      return { ok: false, reason: 'webgl2-unavailable' };
    }
    if (targetW > this.maxTexSize || targetH > this.maxTexSize) {
      return { ok: false, reason: 'exceeds-max-texture-size' };
    }
    if (!isWebGL2ProfileSupported(profile)) {
      return { ok: false, reason: 'profile-limit' };
    }

    const roi = options.roi ?? null;
    const fullW = Math.max(1, Math.round(options.fullWidth ?? targetW));
    const fullH = Math.max(1, Math.round(options.fullHeight ?? targetH));
    const uvRegion: [number, number, number, number] = roi
      ? [roi.x / fullW, roi.y / fullH, roi.width / fullW, roi.height / fullH]
      : [0, 0, 1, 1];

    const encodedMasks = encodeLocalMasks(profile.masks);
    const adj = profile.adjustments;

    const resRad = Math.min(17, Math.max(1, Math.round(Math.max(fullW, fullH) / 700)));
    const sharpenBoost = adj.sharpen * 0.011 * clamp(adj.sharpenRadius, 0.5, 3);
    const clarityBoost = adj.clarity * 0.0055 - profile.soften * 0.0065;
    const totalSpatial = sharpenBoost + clarityBoost;
    const needsDetailPass =
      (adj.texture !== 0 && targetW > 4 && targetH > 4) ||
      ((Math.abs(totalSpatial) > 0.02 || encodedMasks.hasLocalClarity) &&
        targetW > 2 &&
        targetH > 2);

    const filmGpuSupported = canRunFilmLabOnGpu(profile.filmLab);
    const runFilmGpuPass = filmGpuSupported && !isFilmLabNeutral(profile.filmLab);
    const filmUni = runFilmGpuPass ? prepareFilmLabGpuUniforms(profile.filmLab) : null;
    const needGlow = Boolean(
      filmUni &&
        (filmUni.halEnabled || filmUni.bloomEnabled) &&
        targetW > 4 &&
        targetH > 4
    );

    const needBaseFbo = needsDetailPass || runFilmGpuPass;
    const needTexBlurFbo = needsDetailPass && adj.texture !== 0;
    const needFilmIntermediateFbo =
      runFilmGpuPass && (needsDetailPass || needGlow);

    try {
      if (this.canvas.width !== targetW) this.canvas.width = targetW;
      if (this.canvas.height !== targetH) this.canvas.height = targetH;

      const tUpload0 = typeof performance !== 'undefined' ? performance.now() : 0;
      const srcTex = this.getOrUploadSourceTexture(
        gl,
        sourceKey,
        assetId,
        source,
        targetW,
        targetH,
        roi,
        fullW,
        fullH
      );
      const tUpload1 = typeof performance !== 'undefined' ? performance.now() : 0;

      // Prepare brush masks texture (only rebuilt when brush geometry hash changes)
      const brushList = [...encodedMasks.brushMasks];
      let overlayBrushCh = -1;
      const overlayMask = options.overlayMask ?? null;
      if (overlayMask && overlayMask.type === 'brush') {
        const existingIdx = brushList.findIndex((b) => b.id === overlayMask.id);
        if (existingIdx >= 0) {
          overlayBrushCh = existingIdx;
        } else if (brushList.length < MAX_GPU_BRUSH_MASKS) {
          overlayBrushCh = brushList.length;
          brushList.push(overlayMask);
        } else {
          return { ok: false, reason: 'brush-overlay-limit' };
        }
      }

      if (brushList.length > 0 && this.brushMaskTex) {
        const bDims = computeScaledPreviewDimensions(fullW, fullH, false, 640);
        const bHash = `${hashMaskBrushStrokes(brushList)}@${bDims.width}x${bDims.height}`;
        if (bHash !== this.lastBrushHash) {
          const bytes = buildBrushMaskTextureBytes(brushList, bDims.width, bDims.height);
          gl.bindTexture(gl.TEXTURE_2D, this.brushMaskTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            bDims.width,
            bDims.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            bytes
          );
          this.lastBrushHash = bHash;
        }
      }

      // Prepare Curve LUT texture
      const packedCurves = packCurveLutRgba(profile.curves);
      if (packedCurves.active && this.curveTex) {
        gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          256,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          packedCurves.data
        );
      }

      // Cached Dehaze 220px atmosphere estimate
      let dehazeAir: [number, number, number] = [0.85, 0.85, 0.85];
      let dehazeStrength = 0;
      if (adj.dehaze !== 0 && targetW > 4 && targetH > 4 && this.dehazeTex) {
        const dKey = `${assetId}::${sourceKey}`;
        let est = this.dehazeEstCache.get(dKey);
        if (!est) {
          const probeDims = computeScaledPreviewDimensions(fullW, fullH, false, 220);
          if (!this.dehazeProbeCanvas) {
            this.dehazeProbeCanvas = document.createElement('canvas');
          }
          this.dehazeProbeCanvas.width = probeDims.width;
          this.dehazeProbeCanvas.height = probeDims.height;
          const pctx = this.dehazeProbeCanvas.getContext('2d', { willReadFrequently: true });
          if (pctx) {
            pctx.clearRect(0, 0, probeDims.width, probeDims.height);
            pctx.drawImage(source, 0, 0, probeDims.width, probeDims.height);
            const probeData = pctx.getImageData(0, 0, probeDims.width, probeDims.height).data;
            const computed = estimateDehazeAtmosphere(probeData, probeDims.width, probeDims.height);
            if (computed) {
              const dBytes = new Uint8Array(computed.dw * computed.dh * 4);
              for (let i = 0; i < computed.smoothDark.length; i++) {
                const v = clampByte(computed.smoothDark[i] * 255);
                const idx = i * 4;
                dBytes[idx] = v;
                dBytes[idx + 1] = v;
                dBytes[idx + 2] = v;
                dBytes[idx + 3] = 255;
              }
              est = {
                dw: computed.dw,
                dh: computed.dh,
                airR: computed.airR,
                airG: computed.airG,
                airB: computed.airB,
                dBytes,
              };
              if (this.dehazeEstCache.size >= 8) {
                const oldest = this.dehazeEstCache.keys().next().value;
                if (oldest) this.dehazeEstCache.delete(oldest);
              }
              this.dehazeEstCache.set(dKey, est);
            }
          }
        }
        if (est) {
          dehazeAir = [est.airR, est.airG, est.airB];
          dehazeStrength = clamp(adj.dehaze, -100, 100) / 100;
          if (this.lastDehazeKey !== dKey) {
            gl.bindTexture(gl.TEXTURE_2D, this.dehazeTex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.RGBA,
              est.dw,
              est.dh,
              0,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              est.dBytes
            );
            this.lastDehazeKey = dKey;
          }
        }
      }

      // Allocate strictly required FBOs and immediately release unused Blur/Film/Glow FBOs
      this.ensureFbos(gl, targetW, targetH, needBaseFbo, needTexBlurFbo, needFilmIntermediateFbo);
      if (!needGlow) {
        this.releaseGlowFbos(gl);
      }

      gl.bindVertexArray(this.vao);
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, targetW, targetH);

      const overlayMeta = [0, 0.5, 1, 0];
      const overlayGeom = [0, 0, 1, 1];
      if (overlayMask) {
        overlayMeta[1] = clamp(overlayMask.feather / 100, 0.05, 0.98);
        overlayMeta[2] = clamp(overlayMask.opacity, 0, 1);
        overlayMeta[3] = overlayMask.inverted ? 1 : 0;
        if (overlayMask.type === 'linear' && overlayMask.linear) {
          overlayMeta[0] = 1;
          overlayGeom[0] = overlayMask.linear.x1;
          overlayGeom[1] = overlayMask.linear.y1;
          overlayGeom[2] = overlayMask.linear.x2;
          overlayGeom[3] = overlayMask.linear.y2;
        } else if (overlayMask.type === 'radial' && overlayMask.radial) {
          overlayMeta[0] = 2;
          overlayGeom[0] = overlayMask.radial.cx;
          overlayGeom[1] = overlayMask.radial.cy;
          overlayGeom[2] = Math.max(0.01, overlayMask.radial.rx);
          overlayGeom[3] = Math.max(0.01, overlayMask.radial.ry);
        } else if (overlayMask.type === 'brush') {
          overlayMeta[0] = 3;
        }
      }
      const previewPc = options.previewPointColor ?? null;

      // ---- Pass 1: Grade Shader ----
      const gp = this.gradeProg.program;
      const gu = this.gradeProg.uniforms;
      const gradeIsFinal = !needsDetailPass && !runFilmGpuPass;
      gl.useProgram(gp);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gradeIsFinal ? null : this.fboBase);
      gl.uniform1f(gu.u_flipY, gradeIsFinal ? 1 : 0);
      gl.uniform4f(gu.u_uvRegion, uvRegion[0], uvRegion[1], uvRegion[2], uvRegion[3]);
      gl.uniform2i(gu.u_texSize, targetW, targetH);
      gl.uniform2i(gu.u_fullSize, fullW, fullH);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform1i(gu.u_srcTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.uniform1i(gu.u_curveLut, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.dehazeTex);
      gl.uniform1i(gu.u_dehazeMap, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.brushMaskTex);
      gl.uniform1i(gu.u_brushMaskTex, 3);

      const denoiseActive = (adj.denoiseColor > 0 || adj.denoiseLuma > 0) && targetW > 2 && targetH > 2;
      gl.uniform1f(gu.u_denoiseActive, denoiseActive ? 1 : 0);
      gl.uniform1f(gu.u_lumaMix, clamp(adj.denoiseLuma / 100, 0, 0.85));
      gl.uniform1f(gu.u_colorMix, clamp(adj.denoiseColor / 100, 0, 0.9));

      gl.uniform1f(gu.u_dehazeStrength, dehazeStrength);
      gl.uniform3f(gu.u_dehazeAir, dehazeAir[0], dehazeAir[1], dehazeAir[2]);

      const rawDev = profile.rawDevelop;
      const rawActive = !isRawDevelopNeutral(rawDev);
      const [rWbR, rWbG, rWbB] = getRawWbPresetMultipliers(rawDev.wbPreset);
      gl.uniform1f(gu.u_rawActive, rawActive ? 1 : 0);
      gl.uniform3f(gu.u_rawWbMult, rWbR, rWbG, rWbB);
      gl.uniform4f(
        gu.u_rawParams,
        rawDev.highlightRecovery / 100,
        rawDev.blackPoint,
        rawDev.whitePoint,
        rawDev.neutralBaseline ? 1 : 0
      );

      const contrastFactor =
        adj.contrast >= 0
          ? 1 + (adj.contrast / 100) * 1.4
          : 1 / (1 + (-adj.contrast / 100) * 1.4);
      gl.uniform1f(gu.u_exposureMult, Math.pow(2, adj.exposure));
      gl.uniform1f(gu.u_tempShift, (adj.temperature / 100) * 42);
      gl.uniform1f(gu.u_tintShift, (adj.tint / 100) * 32);
      gl.uniform1f(gu.u_highlightsAmt, adj.highlights / 100);
      gl.uniform1f(gu.u_shadowsAmt, adj.shadows / 100);
      gl.uniform1f(gu.u_whitesOffset, (adj.whites / 100) * 45);
      gl.uniform1f(gu.u_blacksOffset, (adj.blacks / 100) * 45);
      gl.uniform1f(gu.u_brightOffset, (adj.brightness / 100) * 85);
      gl.uniform1f(gu.u_contrastFactor, contrastFactor);
      gl.uniform1f(gu.u_contrastNonZero, adj.contrast !== 0 ? 1 : 0);
      gl.uniform1f(gu.u_vibAmt, adj.vibrance / 100);
      gl.uniform1f(gu.u_satFactor, 1 + adj.saturation / 100);
      gl.uniform1f(gu.u_satNonZero, adj.saturation !== 0 ? 1 : 0);

      gl.uniform1f(gu.u_curvesActive, packedCurves.active ? 1 : 0);

      const hslEnc = encodeHslUniforms(profile.hsl);
      gl.uniform1f(gu.u_hslActive, hslEnc.active ? 1 : 0);
      gl.uniform3fv(gu.u_hslDelta, hslEnc.deltas);

      const pcEnc = encodePointColorUniforms(profile.pointColors);
      gl.uniform1i(gu.u_pcCount, pcEnc.count);
      gl.uniform4fv(gu.u_pcTargets, pcEnc.targets);
      gl.uniform3fv(gu.u_pcShifts, pcEnc.shifts);

      const cg = prepareColorGrading(profile.colorGrading);
      gl.uniform1f(gu.u_cgActive, cg.active ? 1 : 0);
      gl.uniform3fv(gu.u_cgSTint, cg.sTint);
      gl.uniform3fv(gu.u_cgMTint, cg.mTint);
      gl.uniform3fv(gu.u_cgHTint, cg.hTint);
      gl.uniform3f(gu.u_cgLum, cg.sLum, cg.mLum, cg.hLum);
      gl.uniform2f(gu.u_cgBlendBalance, cg.blending, cg.balance);

      gl.uniform1i(gu.u_maskCount, encodedMasks.count);
      gl.uniform4fv(gu.u_maskMeta, encodedMasks.meta);
      gl.uniform4fv(gu.u_maskGeom, encodedMasks.geom);
      gl.uniform4fv(gu.u_maskAdjA, encodedMasks.adjA);
      gl.uniform4fv(gu.u_maskAdjB, encodedMasks.adjB);
      gl.uniform1iv(gu.u_maskBrushCh, encodedMasks.brushChannel);

      gl.uniform1f(gu.u_grayAmt, profile.grayscale);
      gl.uniform1f(gu.u_sepiaAmt, profile.sepia);
      gl.uniform1f(gu.u_vignetteAmt, profile.vignette / 100);
      gl.uniform1f(gu.u_grainAmt, profile.grain);

      gl.uniform1f(gu.u_applyOverlays, gradeIsFinal ? 1 : 0);
      gl.uniform1f(gu.u_overlayMaskActive, overlayMask ? 1 : 0);
      gl.uniform4fv(gu.u_overlayMaskMeta, overlayMeta);
      gl.uniform4fv(gu.u_overlayMaskGeom, overlayGeom);
      gl.uniform1i(gu.u_overlayMaskBrushCh, overlayBrushCh);
      gl.uniform1f(gu.u_previewPcActive, previewPc ? 1 : 0);
      gl.uniform4f(
        gu.u_previewPcTarget,
        previewPc?.targetHue ?? 0,
        previewPc?.targetSat ?? 0,
        previewPc?.targetLum ?? 0,
        previewPc ? clamp(previewPc.range, 5, 100) : 45
      );

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      let filmInputTex: WebGLTexture | null = this.texBase;

      if (needsDetailPass) {
        // ---- Pass 2 (Optional): Separable Texture Blur ----
        if (adj.texture !== 0 && targetW > 4 && targetH > 4) {
          const bp = this.blurProg.program;
          const bu = this.blurProg.uniforms;
          const rad1 = resRad;
          const rad2 = resRad * 2 + 1;
          gl.useProgram(bp);
          gl.uniform1f(bu.u_flipY, 0);
          gl.uniform4f(bu.u_uvRegion, 0, 0, 1, 1);
          gl.uniform2i(bu.u_texSize, targetW, targetH);
          gl.uniform1i(bu.u_rad1, rad1);
          gl.uniform1i(bu.u_rad2, rad2);

          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurA);
          gl.uniform1i(bu.u_axis, 0);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.texBase);
          gl.uniform1i(bu.u_srcTex, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurB);
          gl.uniform1i(bu.u_axis, 1);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.texBlurA);
          gl.uniform1i(bu.u_srcTex, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // ---- Pass 3: Texture + Clarity + Sharpen (+ Overlays if final) ----
        const detailIsFinal = !runFilmGpuPass;
        const dp = this.detailProg.program;
        const du = this.detailProg.uniforms;
        gl.useProgram(dp);
        gl.bindFramebuffer(gl.FRAMEBUFFER, detailIsFinal ? null : this.fboFilm);
        gl.uniform1f(du.u_flipY, detailIsFinal ? 1 : 0);
        gl.uniform4f(du.u_uvRegion, uvRegion[0], uvRegion[1], uvRegion[2], uvRegion[3]);
        gl.uniform2i(du.u_texSize, targetW, targetH);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texBase);
        gl.uniform1i(du.u_baseTex, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texBlurB || this.texBase);
        gl.uniform1i(du.u_blurTex, 1);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.brushMaskTex);
        gl.uniform1i(du.u_brushMaskTex, 2);

        gl.uniform1f(du.u_textureNorm, clamp(adj.texture, -100, 100) / 100);
        gl.uniform1f(du.u_totalSpatial, totalSpatial);
        gl.uniform1f(du.u_thresh, (adj.sharpenThreshold / 100) * 28);
        gl.uniform1f(du.u_sharpenAmt, adj.sharpen);
        gl.uniform1f(du.u_clarityAmt, adj.clarity);
        gl.uniform1f(du.u_hasLocalClarity, encodedMasks.hasLocalClarity ? 1 : 0);

        const clarityArr = new Float32Array(MAX_GPU_MASKS);
        for (let i = 0; i < encodedMasks.count; i++) {
          clarityArr[i] = encodedMasks.adjB[i * 4 + 3];
        }
        gl.uniform1i(du.u_maskCount, encodedMasks.count);
        gl.uniform4fv(du.u_maskMeta, encodedMasks.meta);
        gl.uniform4fv(du.u_maskGeom, encodedMasks.geom);
        gl.uniform1fv(du.u_maskClarity, clarityArr);
        gl.uniform1iv(du.u_maskBrushCh, encodedMasks.brushChannel);

        gl.uniform1f(du.u_overlayMaskActive, detailIsFinal && overlayMask ? 1 : 0);
        gl.uniform4fv(du.u_overlayMaskMeta, overlayMeta);
        gl.uniform4fv(du.u_overlayMaskGeom, overlayGeom);
        gl.uniform1i(du.u_overlayMaskBrushCh, overlayBrushCh);
        gl.uniform1f(du.u_previewPcActive, detailIsFinal && previewPc ? 1 : 0);
        gl.uniform4f(
          du.u_previewPcTarget,
          previewPc?.targetHue ?? 0,
          previewPc?.targetSat ?? 0,
          previewPc?.targetLum ?? 0,
          previewPc ? clamp(previewPc.range, 5, 100) : 45
        );

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        filmInputTex = this.texFilm;
      }

      // ---- Pass 4: GPU Film Lab Pipeline (zero CPU getImageData readback!) ----
      if (runFilmGpuPass && filmUni && filmInputTex) {
        if (filmUni.simActive && this.filmCurveTex) {
          gl.bindTexture(gl.TEXTURE_2D, this.filmCurveTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            256,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            filmUni.curveLutRgba
          );
        }

        const bindFilmCommonUniforms = (
          passMode: 0 | 1 | 2,
          srcTexture: WebGLTexture | null,
          isFinalOut: boolean
        ) => {
          const fp = this.filmProg!.program;
          const fu = this.filmProg!.uniforms;
          gl.useProgram(fp);
          gl.uniform1f(fu.u_flipY, isFinalOut ? 1 : 0);
          gl.uniform4f(fu.u_uvRegion, uvRegion[0], uvRegion[1], uvRegion[2], uvRegion[3]);
          gl.uniform2i(fu.u_texSize, targetW, targetH);
          gl.uniform2i(fu.u_fullSize, fullW, fullH);
          gl.uniform1i(fu.u_filmPassMode, passMode);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, srcTexture);
          gl.uniform1i(fu.u_srcTex, 0);

          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.filmCurveTex);
          gl.uniform1i(fu.u_filmCurveLut, 1);

          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, this.texGlowHal || this.texBase);
          gl.uniform1i(fu.u_halTex, 2);

          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, this.texGlowA || this.texBase);
          gl.uniform1i(fu.u_bloomTex, 3);

          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D, this.brushMaskTex);
          gl.uniform1i(fu.u_brushMaskTex, 4);

          gl.uniform1f(fu.u_simActive, filmUni.simActive ? 1 : 0);
          gl.uniformMatrix3fv(fu.u_filmMatrix, true, filmUni.matrix);
          gl.uniform1f(fu.u_filmWarmth, filmUni.warmthShift);
          gl.uniform1f(fu.u_filmTint, filmUni.tintShift);
          gl.uniform1f(fu.u_filmContrast, filmUni.contrastFactor);
          gl.uniform1f(fu.u_filmSat, filmUni.satFactor);
          gl.uniform1f(fu.u_filmMonoMix, filmUni.monoMix);
          gl.uniform3fv(fu.u_filmMonoWeights, filmUni.monoWeights);
          gl.uniform3fv(fu.u_filmShadowTint, filmUni.shadowTint);
          gl.uniform3fv(fu.u_filmHighlightTint, filmUni.highlightTint);
          gl.uniform1f(fu.u_filmBlackLift, filmUni.blackLift);

          gl.uniform1f(fu.u_vigActive, filmUni.vigEnabled ? 1 : 0);
          gl.uniform4fv(fu.u_vigParams, filmUni.vigParams);
          gl.uniform2fv(fu.u_vigCenter, filmUni.vigCenter);

          gl.uniform1f(fu.u_leakActive, filmUni.leakEnabled ? 1 : 0);
          gl.uniform4fv(fu.u_leakParams, filmUni.leakParams);
          gl.uniform3fv(fu.u_leakAngInt, filmUni.leakAngleAndInt);
          gl.uniform3fv(fu.u_leakColor, filmUni.leakColor);

          gl.uniform1f(fu.u_halActive, filmUni.halEnabled ? 1 : 0);
          gl.uniform1f(fu.u_halInt, filmUni.halParams[0]);
          gl.uniform1f(fu.u_bloomActive, filmUni.bloomEnabled ? 1 : 0);
          gl.uniform2f(fu.u_bloomIntDetail, filmUni.bloomParams[0], filmUni.bloomParams[3]);

          gl.uniform1f(fu.u_fadeActive, filmUni.fadeEnabled ? 1 : 0);
          gl.uniform3fv(fu.u_fadeParams, filmUni.fadeParams);
          gl.uniform4fv(fu.u_fadeShTint, filmUni.fadeShadowTint);
          gl.uniform4fv(fu.u_fadeHiTint, filmUni.fadeHighlightTint);

          gl.uniform1f(fu.u_grainActive, filmUni.grainEnabled ? 1 : 0);
          gl.uniform4fv(fu.u_grainParams, filmUni.grainParams);
          gl.uniform2fv(fu.u_grainHiSeed, filmUni.grainHiBiasAndSeed);

          gl.uniform1f(fu.u_applyOverlays, isFinalOut ? 1 : 0);
          gl.uniform1f(fu.u_overlayMaskActive, isFinalOut && overlayMask ? 1 : 0);
          gl.uniform4fv(fu.u_overlayMaskMeta, overlayMeta);
          gl.uniform4fv(fu.u_overlayMaskGeom, overlayGeom);
          gl.uniform1i(fu.u_overlayMaskBrushCh, overlayBrushCh);
          gl.uniform1f(fu.u_previewPcActive, isFinalOut && previewPc ? 1 : 0);
          gl.uniform4f(
            fu.u_previewPcTarget,
            previewPc?.targetHue ?? 0,
            previewPc?.targetSat ?? 0,
            previewPc?.targetLum ?? 0,
            previewPc ? clamp(previewPc.range, 5, 100) : 45
          );
        };

        if (!needGlow) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          bindFilmCommonUniforms(0, filmInputTex, true);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } else {
          // Stage 1: Film Sim + Vignette + Leak -> intermediate texture
          const stage1DestFbo = filmInputTex === this.texBase ? this.fboFilm : this.fboBase;
          const stage1OutTex = filmInputTex === this.texBase ? this.texFilm : this.texBase;
          gl.bindFramebuffer(gl.FRAMEBUFFER, stage1DestFbo);
          bindFilmCommonUniforms(1, filmInputTex, false);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          // Tiny <=360px linear-space Glow FBOs (< 0.5 MB total VRAM)
          const maxD = Math.max(targetW, targetH);
          const dsScale = Math.min(1, 360 / Math.max(1, maxD));
          const dw = Math.max(8, Math.round(targetW * dsScale));
          const dh = Math.max(8, Math.round(targetH * dsScale));
          this.ensureGlowFbos(gl, dw, dh, filmUni.halEnabled);
          gl.viewport(0, 0, dw, dh);

          const gep = this.glowExtractProg.program;
          const geu = this.glowExtractProg.uniforms;
          const gbp = this.glowBlurProg.program;
          const gbu = this.glowBlurProg.uniforms;

          const blurGlowBuffer = (rad: number, targetFinalFbo: WebGLFramebuffer | null) => {
            gl.useProgram(gbp);
            gl.uniform1f(gbu.u_flipY, 0);
            gl.uniform4f(gbu.u_uvRegion, 0, 0, 1, 1);
            gl.uniform2i(gbu.u_texSize, dw, dh);
            gl.uniform1i(gbu.u_radius, rad);
            for (let pass = 0; pass < 2; pass++) {
              gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowB);
              gl.uniform1i(gbu.u_axis, 0);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, this.texGlowA);
              gl.uniform1i(gbu.u_srcTex, 0);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

              gl.bindFramebuffer(gl.FRAMEBUFFER, pass === 1 && targetFinalFbo ? targetFinalFbo : this.fboGlowA);
              gl.uniform1i(gbu.u_axis, 1);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, this.texGlowB);
              gl.uniform1i(gbu.u_srcTex, 0);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
          };

          if (filmUni.halEnabled && this.fboGlowHal) {
            gl.useProgram(gep);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowA);
            gl.uniform1f(geu.u_flipY, 0);
            gl.uniform4f(geu.u_uvRegion, 0, 0, 1, 1);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, stage1OutTex);
            gl.uniform1i(geu.u_srcTex, 0);
            gl.uniform1i(geu.u_mode, 0);
            gl.uniform1f(geu.u_halThresh, filmUni.halParams[2]);
            gl.uniform3fv(geu.u_halColor, filmUni.halColor);
            gl.uniform1f(geu.u_bloomHiBias, 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            const halRad = Math.max(2, Math.round((filmUni.halParams[1] * 18 + 2) * (dw / 360)));
            blurGlowBuffer(halRad, this.fboGlowHal);
          }

          if (filmUni.bloomEnabled) {
            gl.useProgram(gep);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGlowA);
            gl.uniform1f(geu.u_flipY, 0);
            gl.uniform4f(geu.u_uvRegion, 0, 0, 1, 1);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, stage1OutTex);
            gl.uniform1i(geu.u_srcTex, 0);
            gl.uniform1i(geu.u_mode, 1);
            gl.uniform1f(geu.u_halThresh, 0);
            gl.uniform3f(geu.u_halColor, 0, 0, 0);
            gl.uniform1f(geu.u_bloomHiBias, filmUni.bloomParams[2]);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            const bloomRad = Math.max(2, Math.round((filmUni.bloomParams[1] * 20 + 2) * (dw / 360)));
            blurGlowBuffer(bloomRad, null);
          }

          // Stage 2: Composite Halation/Bloom + Fade + Grain -> default framebuffer
          gl.viewport(0, 0, targetW, targetH);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          bindFilmCommonUniforms(2, stage1OutTex, true);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }

      gl.bindVertexArray(null);
      gl.flush();
      const tEnd = typeof performance !== 'undefined' ? performance.now() : 0;
      this.gpuRenderCount += 1;
      this.lastUploadMs = Math.max(0, tUpload1 - tUpload0);
      this.lastPassMs = Math.max(0, tEnd - tUpload1);
      this.lastRenderMs = Math.max(0, tEnd - tStart);
      return { ok: true, canvas: this.canvas };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : 'webgl2-render-error',
      };
    }
  }
}

export const webgl2Engine = new WebGL2ColorEngine();
