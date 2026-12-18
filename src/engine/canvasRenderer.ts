import {
  applyProfileToPixels,
  applyProfileToPixels16,
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  type EffectiveImageProfile,
  evaluateMaskAlphaAt,
  hashEffectiveProfile,
  isProfileNeutral,
} from './adjustments';
import type {
  PixelWorkerRequest,
  PixelWorkerResponse,
} from '../workers/pixelProcessWorker';
import { applyPointColorMaskOverlay } from './colorScience';
import {
  convertSrgbRgba16ColorSpace,
  convertSrgbRgbaColorSpace,
  encodeRgbaToTiffBufferAsync,
  injectJpegMetadata,
  injectPngMetadata,
} from './exportBinary';
import { resolveExportExifSource } from './exportPresets';
import {
  getRegisteredRaw16Buffer,
  hasRegisteredRaw16Buffer,
} from '../utils/rawBitmapCache';
import {
  applyFilmLabToPixels,
  canRunFilmLabOnGpu,
  isFilmLabNeutral,
} from './filmEngine';
import {
  applyGeometryAndLensToPixels,
  applyRetouchStrokesToPixels,
  isGeometryNeutral,
} from './geometryAndRetouch';
import { memoryBudgetCoordinator } from './memoryBudget';
import {
  type ByteBudgetCacheStats,
  ByteBudgetLruCache,
} from './renderCache';
import {
  type CachedImageSource,
  computeExportTileGrid,
  computeScaledPreviewDimensions,
  isWebGL2ProfileSupported,
  type ViewportRoiRect,
  webgl2Engine,
} from './webglPipeline';
import type {
  BlendMode,
  ColorSpaceProfile,
  FilterPreset,
  ImageLayer,
  Layer,
  LocalMask,
  PaintLayer,
  PointColorSwatch,
  ProjectState,
  ShapeLayer,
  TextLayer,
} from '../types/editor';

export type { CachedImageSource, ViewportRoiRect };

export interface LoadedImageCache {
  [assetId: string]: CachedImageSource;
}

export function getImageSourceDimensions(
  src: CachedImageSource | HTMLCanvasElement
): { width: number; height: number } {
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return {
      width: src.naturalWidth || src.width,
      height: src.naturalHeight || src.height,
    };
  }
  return {
    width: src.width,
    height: src.height,
  };
}

export function isImageSourceReady(
  src: CachedImageSource | null | undefined
): src is CachedImageSource {
  if (!src) return false;
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return src.complete && (src.naturalWidth || src.width) > 0;
  }
  return src.width > 0 && src.height > 0;
}

interface ProcessedLayerCacheEntry {
  key: string;
  layerId: string;
  assetId: string;
  canvas: HTMLCanvasElement;
}

interface PreviewSourceCacheEntry {
  assetId: string;
  width: number;
  height: number;
  imageData: ImageData;
}

interface PreStageCacheEntry {
  assetId: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

// 128 MB processed + 64 MB original comparison + 96 MB source pyramid + 96 MB pre-stage
const onCacheWrite = () => {
  memoryBudgetCoordinator.enforce();
};

const processedCache = new ByteBudgetLruCache<ProcessedLayerCacheEntry>({
  maxEntries: 24,
  maxBytes: 128 * 1024 * 1024,
  onBudgetChange: onCacheWrite,
});
const originalPreviewCache = new ByteBudgetLruCache<ProcessedLayerCacheEntry>({
  maxEntries: 12,
  maxBytes: 64 * 1024 * 1024,
  onBudgetChange: onCacheWrite,
});
const previewSourceCache = new ByteBudgetLruCache<PreviewSourceCacheEntry>({
  maxEntries: 10,
  maxBytes: 96 * 1024 * 1024,
  onBudgetChange: onCacheWrite,
});
const preStageCache = new ByteBudgetLruCache<PreStageCacheEntry>({
  maxEntries: 10,
  maxBytes: 96 * 1024 * 1024,
  onBudgetChange: onCacheWrite,
});

memoryBudgetCoordinator.register({
  id: 'processed-layers',
  priority: 1,
  getBytes: () => processedCache.getStats().totalBytes,
  reclaimToBytes: (target) => processedCache.shrinkToBytes(target),
});
memoryBudgetCoordinator.register({
  id: 'original-previews',
  priority: 2,
  getBytes: () => originalPreviewCache.getStats().totalBytes,
  reclaimToBytes: (target) => originalPreviewCache.shrinkToBytes(target),
});
memoryBudgetCoordinator.register({
  id: 'pre-stage-sources',
  priority: 3,
  getBytes: () => preStageCache.getStats().totalBytes,
  reclaimToBytes: (target) => preStageCache.shrinkToBytes(target),
});
memoryBudgetCoordinator.register({
  id: 'preview-sources',
  priority: 4,
  getBytes: () => previewSourceCache.getStats().totalBytes,
  reclaimToBytes: (target) => previewSourceCache.shrinkToBytes(target),
});

function toCompositeOp(mode: BlendMode): GlobalCompositeOperation {
  switch (mode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    default:
      return 'source-over';
  }
}

export function clearLayerRenderCache(layerId?: string): void {
  if (!layerId) {
    processedCache.clear();
    return;
  }
  processedCache.deleteMatching((key, value) => value.layerId === layerId || key.startsWith(`${layerId}::`));
}

export function clearAssetRenderCache(assetIds?: string[]): void {
  webgl2Engine.clearAsset(assetIds);
  if (!assetIds || assetIds.length === 0) {
    processedCache.clear();
    originalPreviewCache.clear();
    previewSourceCache.clear();
    preStageCache.clear();
    return;
  }
  const set = new Set(assetIds);
  processedCache.deleteMatching((_, value) => set.has(value.assetId));
  originalPreviewCache.deleteMatching((_, value) => set.has(value.assetId));
  previewSourceCache.deleteMatching((_, value) => set.has(value.assetId));
  preStageCache.deleteMatching((_, value) => set.has(value.assetId));
}

export function getRenderCacheStats(): {
  processed: ByteBudgetCacheStats;
  previewSources: ByteBudgetCacheStats;
} {
  return {
    processed: processedCache.getStats(),
    previewSources: previewSourceCache.getStats(),
  };
}

function getPreviewSource(
  assetId: string,
  img: CachedImageSource,
  maxPreviewDim: number
): PreviewSourceCacheEntry {
  const cacheKey = `${assetId}::${maxPreviewDim}`;
  const existing = previewSourceCache.get(cacheKey);
  if (existing) return existing;

  const { width: natW, height: natH } = getImageSourceDimensions(img);
  const scale = Math.min(1, maxPreviewDim / Math.max(natW, natH, 1));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('无法初始化 2D 离屏画布');
  }
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const entry: PreviewSourceCacheEntry = { assetId, width: w, height: h, imageData };
  previewSourceCache.set(cacheKey, entry, w * h * 4);
  return entry;
}

function applyNonDestructiveOverlays(
  baseCanvas: HTMLCanvasElement,
  fullResolution: boolean,
  showOriginal: boolean,
  overlayMask?: LocalMask | null,
  previewPointColor?: PointColorSwatch | null
): void {
  if (overlayMask && !fullResolution) {
    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const w = baseCanvas.width;
      const h = baseCanvas.height;
      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;
      for (let y = 0; y < h; y++) {
        const ny = y / Math.max(1, h - 1);
        for (let x = 0; x < w; x++) {
          const nx = x / Math.max(1, w - 1);
          const mAlpha = evaluateMaskAlphaAt(overlayMask, nx, ny);
          if (mAlpha > 0.01) {
            const idx = (y * w + x) * 4;
            const tint = mAlpha * 0.45;
            data[idx] = Math.round(data[idx] * (1 - tint) + 239 * tint);
            data[idx + 1] = Math.round(data[idx + 1] * (1 - tint) + 45 * tint);
            data[idx + 2] = Math.round(data[idx + 2] * (1 - tint) + 68 * tint);
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }
  }

  if (previewPointColor && !fullResolution && !showOriginal) {
    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const imgData = ctx.getImageData(0, 0, baseCanvas.width, baseCanvas.height);
      applyPointColorMaskOverlay(imgData.data, previewPointColor);
      ctx.putImageData(imgData, 0, 0);
    }
  }
}

function buildLayerCacheKey(
  layer: ImageLayer,
  img: CachedImageSource,
  allPresets: FilterPreset[],
  fullResolution: boolean,
  showOriginal: boolean,
  overlayMask?: LocalMask | null,
  maxPreviewDim = 1600,
  previewPointColor?: PointColorSwatch | null,
  roiRect?: ViewportRoiRect | null
) {
  const { width: natW, height: natH } = getImageSourceDimensions(img);
  const natMax = roiRect
    ? Math.max(roiRect.width, roiRect.height, 1)
    : Math.max(natW, natH, 1);
  const maxDim = fullResolution ? natMax : Math.min(natMax, Math.max(400, maxPreviewDim));
  const profile = showOriginal
    ? composeEffectiveProfile(DEFAULT_ADJUSTMENTS, { presetId: null, intensity: 100 }, allPresets)
    : composeEffectiveProfile(
        layer.adjustments,
        layer.filter,
        allPresets,
        layer.curves,
        layer.hsl,
        layer.masks,
        layer.geometry,
        layer.retouchStrokes,
        layer.filmLab,
        layer.colorGrading,
        layer.pointColors,
        layer.rawDevelop
      );

  const profileHash = hashEffectiveProfile(profile);
  const maskHash = overlayMask ? JSON.stringify(overlayMask) : 'no-mask-overlay';
  const pointMaskHash =
    previewPointColor && !fullResolution && !showOriginal
      ? `pc:${previewPointColor.id}:${previewPointColor.range}:${previewPointColor.targetHue}`
      : 'no-pc';
  const roiHash = roiRect
    ? `roi:${roiRect.x},${roiRect.y},${roiRect.width}x${roiRect.height}`
    : 'full';
  const cacheKey = `${layer.id}::${layer.assetId}::${roiHash}::${maxDim}::${profileHash}::${maskHash}::${pointMaskHash}`;
  return { cacheKey, maxDim, profile };
}

function getPreStageSourceCanvas(
  assetId: string,
  img: CachedImageSource,
  maxPreviewDim: number,
  profile: EffectiveImageProfile
): { canvas: HTMLCanvasElement; sourceKey: string; width: number; height: number } {
  const preHash = JSON.stringify([profile.geometry, profile.retouchStrokes]);
  const cacheKey = `${assetId}::${maxPreviewDim}::${preHash}`;
  const existing = preStageCache.get(cacheKey);
  if (existing) {
    return {
      canvas: existing.canvas,
      sourceKey: `${assetId}::${preHash}`,
      width: existing.width,
      height: existing.height,
    };
  }

  const srcBundle = getPreviewSource(assetId, img, maxPreviewDim);
  const working = new Uint8ClampedArray(srcBundle.imageData.data.length);
  if (!isGeometryNeutral(profile.geometry)) {
    applyGeometryAndLensToPixels(
      srcBundle.imageData.data,
      working,
      srcBundle.width,
      srcBundle.height,
      profile.geometry
    );
  } else {
    working.set(srcBundle.imageData.data);
  }

  if (profile.retouchStrokes.length > 0) {
    applyRetouchStrokesToPixels(
      working,
      srcBundle.width,
      srcBundle.height,
      profile.retouchStrokes
    );
  }

  const off = document.createElement('canvas');
  off.width = srcBundle.width;
  off.height = srcBundle.height;
  const octx = off.getContext('2d');
  if (octx) {
    const outImgData = octx.createImageData(srcBundle.width, srcBundle.height);
    outImgData.data.set(working);
    octx.putImageData(outImgData, 0, 0);
  }
  preStageCache.set(
    cacheKey,
    { assetId, width: srcBundle.width, height: srcBundle.height, canvas: off },
    srcBundle.width * srcBundle.height * 4
  );

  return {
    canvas: off,
    sourceKey: `${assetId}::${preHash}`,
    width: srcBundle.width,
    height: srcBundle.height,
  };
}

function computeLayerSourceRoi(
  layer: ImageLayer,
  projectRoi: ViewportRoiRect,
  natW: number,
  natH: number
): {
  visible: boolean;
  sourceRoi: ViewportRoiRect | null;
  destX: number;
  destY: number;
  destW: number;
  destH: number;
} {
  const { transform } = layer;
  if (
    transform.rotation !== 0 ||
    transform.flipH ||
    transform.flipV ||
    transform.scaleX <= 0 ||
    transform.scaleY <= 0
  ) {
    return {
      visible: true,
      sourceRoi: null,
      destX: -transform.width / 2,
      destY: -transform.height / 2,
      destW: transform.width,
      destH: transform.height,
    };
  }

  const layerW = Math.max(1, transform.width * transform.scaleX);
  const layerH = Math.max(1, transform.height * transform.scaleY);
  const layerLeft = transform.x - layerW * 0.5;
  const layerTop = transform.y - layerH * 0.5;

  const ix0 = Math.max(layerLeft, projectRoi.x);
  const iy0 = Math.max(layerTop, projectRoi.y);
  const ix1 = Math.min(layerLeft + layerW, projectRoi.x + projectRoi.width);
  const iy1 = Math.min(layerTop + layerH, projectRoi.y + projectRoi.height);

  if (ix1 <= ix0 || iy1 <= iy0) {
    return {
      visible: false,
      sourceRoi: null,
      destX: 0,
      destY: 0,
      destW: 0,
      destH: 0,
    };
  }

  const sx = Math.max(0, Math.floor(((ix0 - layerLeft) / layerW) * natW));
  const sy = Math.max(0, Math.floor(((iy0 - layerTop) / layerH) * natH));
  const sxEnd = Math.min(natW, Math.ceil(((ix1 - layerLeft) / layerW) * natW));
  const syEnd = Math.min(natH, Math.ceil(((iy1 - layerTop) / layerH) * natH));
  const sw = Math.max(1, sxEnd - sx);
  const sh = Math.max(1, syEnd - sy);

  return {
    visible: true,
    sourceRoi: { x: sx, y: sy, width: sw, height: sh },
    destX: -transform.width / 2 + (sx / natW) * transform.width,
    destY: -transform.height / 2 + (sy / natH) * transform.height,
    destW: (sw / natW) * transform.width,
    destH: (sh / natH) * transform.height,
  };
}

function getProcessedImageCanvas(
  layer: ImageLayer,
  img: CachedImageSource,
  allPresets: FilterPreset[],
  fullResolution: boolean,
  showOriginal: boolean,
  overlayMask?: LocalMask | null,
  maxPreviewDim = 1600,
  previewPointColor?: PointColorSwatch | null,
  roiRect?: ViewportRoiRect | null
): HTMLCanvasElement {
  const preCheckProfile = showOriginal
    ? composeEffectiveProfile(DEFAULT_ADJUSTMENTS, { presetId: null, intensity: 100 }, allPresets)
    : composeEffectiveProfile(
        layer.adjustments,
        layer.filter,
        allPresets,
        layer.curves,
        layer.hsl,
        layer.masks,
        layer.geometry,
        layer.retouchStrokes,
        layer.filmLab,
        layer.colorGrading,
        layer.pointColors,
        layer.rawDevelop
      );
  const hasPreStage =
    !isGeometryNeutral(preCheckProfile.geometry) || preCheckProfile.retouchStrokes.length > 0;
  const effectiveRoi =
    roiRect && !hasPreStage && canRunFilmLabOnGpu(preCheckProfile.filmLab)
      ? roiRect
      : null;

  const { cacheKey, maxDim, profile } = buildLayerCacheKey(
    layer,
    img,
    allPresets,
    fullResolution,
    showOriginal,
    overlayMask,
    maxPreviewDim,
    previewPointColor,
    effectiveRoi
  );

  const targetCache = showOriginal ? originalPreviewCache : processedCache;
  const cached = targetCache.get(cacheKey);
  if (cached) return cached.canvas;

  const { width: natW, height: natH } = getImageSourceDimensions(img);
  const srcSpanW = effectiveRoi ? effectiveRoi.width : natW;
  const srcSpanH = effectiveRoi ? effectiveRoi.height : natH;
  const scaledDims = computeScaledPreviewDimensions(
    srcSpanW,
    srcSpanH,
    fullResolution,
    maxDim
  );
  const targetW = scaledDims.width;
  const targetH = scaledDims.height;

  let baseCanvas: HTMLCanvasElement | null = null;
  let overlaysAlreadyApplied = false;

  if (isProfileNeutral(profile)) {
    const off = document.createElement('canvas');
    off.width = targetW;
    off.height = targetH;
    const ctx = off.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (effectiveRoi) {
        ctx.drawImage(
          img,
          effectiveRoi.x,
          effectiveRoi.y,
          effectiveRoi.width,
          effectiveRoi.height,
          0,
          0,
          targetW,
          targetH
        );
      } else {
        ctx.drawImage(img, 0, 0, targetW, targetH);
      }
    }
    baseCanvas = off;
  } else if (
    webgl2Engine.isAvailable() &&
    isWebGL2ProfileSupported(profile) &&
    targetW <= webgl2Engine.getMaxTextureSize() &&
    targetH <= webgl2Engine.getMaxTextureSize()
  ) {
    let sourceEl: CachedImageSource | HTMLCanvasElement = img;
    let sourceKey = layer.assetId;
    if (hasPreStage) {
      const pre = getPreStageSourceCanvas(layer.assetId, img, maxDim, profile);
      sourceEl = pre.canvas;
      sourceKey = pre.sourceKey;
    }

    const filmGpu = canRunFilmLabOnGpu(profile.filmLab);
    const gpuRes = webgl2Engine.render(
      sourceEl,
      sourceKey,
      layer.assetId,
      targetW,
      targetH,
      profile,
      {
        ...(filmGpu
          ? {
              overlayMask: !fullResolution ? overlayMask : null,
              previewPointColor:
                !fullResolution && !showOriginal ? previewPointColor : null,
            }
          : {}),
        roi: effectiveRoi,
        fullWidth: natW,
        fullHeight: natH,
      }
    );

    if (gpuRes.ok && gpuRes.canvas) {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetW;
      outCanvas.height = targetH;
      const outCtx = outCanvas.getContext(
        '2d',
        filmGpu ? undefined : { willReadFrequently: true }
      );
      if (outCtx) {
        outCtx.drawImage(gpuRes.canvas, 0, 0);
        if (!filmGpu && !isFilmLabNeutral(profile.filmLab)) {
          const imgData = outCtx.getImageData(0, 0, targetW, targetH);
          applyFilmLabToPixels(imgData.data, targetW, targetH, profile.filmLab);
          outCtx.putImageData(imgData, 0, 0);
        } else {
          overlaysAlreadyApplied = true;
        }
        baseCanvas = outCanvas;
      }
    }
  }

  if (!baseCanvas) {
    if (effectiveRoi) {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetW;
      outCanvas.height = targetH;
      const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
      if (outCtx) {
        outCtx.drawImage(
          img,
          effectiveRoi.x,
          effectiveRoi.y,
          effectiveRoi.width,
          effectiveRoi.height,
          0,
          0,
          targetW,
          targetH
        );
        const srcImgData = outCtx.getImageData(0, 0, targetW, targetH);
        const outImgData = outCtx.createImageData(targetW, targetH);
        // applyProfileToPixels already applies non-neutral filmLab in Stage 7
        applyProfileToPixels(srcImgData.data, outImgData.data, targetW, targetH, profile);
        outCtx.putImageData(outImgData, 0, 0);
      }
      baseCanvas = outCanvas;
    } else {
      const srcBundle = getPreviewSource(layer.assetId, img, maxDim);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = srcBundle.width;
      outCanvas.height = srcBundle.height;
      const outCtx = outCanvas.getContext('2d');
      if (outCtx) {
        const outImgData = outCtx.createImageData(srcBundle.width, srcBundle.height);
        // applyProfileToPixels already applies non-neutral filmLab in Stage 7
        applyProfileToPixels(
          srcBundle.imageData.data,
          outImgData.data,
          srcBundle.width,
          srcBundle.height,
          profile
        );
        outCtx.putImageData(outImgData, 0, 0);
      }
      baseCanvas = outCanvas;
    }
  }

  if (!overlaysAlreadyApplied) {
    applyNonDestructiveOverlays(
      baseCanvas,
      fullResolution,
      showOriginal,
      overlayMask,
      previewPointColor
    );
  }

  if (showOriginal) {
    originalPreviewCache.set(
      cacheKey,
      { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: baseCanvas },
      baseCanvas.width * baseCanvas.height * 4
    );
  } else {
    clearLayerRenderCache(layer.id);
    processedCache.set(
      cacheKey,
      { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: baseCanvas },
      baseCanvas.width * baseCanvas.height * 4
    );
  }
  return baseCanvas;
}

function drawTextLayer(ctx: CanvasRenderingContext2D, layer: TextLayer): void {
  const {
    text,
    fontFamily,
    fontSize,
    color,
    fontWeight,
    fontStyle,
    textAlign,
    letterSpacing,
    lineHeight,
    transform,
  } = layer;

  ctx.save();
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = textAlign;

  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
      `${letterSpacing}px`;
  }

  const lines = (text || '双击编辑文字').split('\n');
  const linePx = fontSize * lineHeight;
  const totalH = lines.length * linePx;
  const startY = -totalH / 2 + linePx / 2;

  let anchorX = 0;
  if (textAlign === 'left') anchorX = -transform.width / 2;
  if (textAlign === 'right') anchorX = transform.width / 2;

  lines.forEach((line, idx) => {
    ctx.fillText(line, anchorX, startY + idx * linePx);
  });

  ctx.restore();
}

function drawShapeLayer(ctx: CanvasRenderingContext2D, layer: ShapeLayer): void {
  const { shapeKind, fillColor, strokeColor, strokeWidth, transform } = layer;
  const w = transform.width;
  const h = transform.height;
  const hw = w / 2;
  const hh = h / 2;

  ctx.save();
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = fillColor;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shapeKind === 'rect') {
    if (fillColor !== 'transparent') {
      ctx.fillRect(-hw, -hh, w, h);
    }
    if (strokeWidth > 0 && strokeColor !== 'transparent') {
      ctx.strokeRect(-hw, -hh, w, h);
    }
  } else if (shapeKind === 'circle') {
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(1, hw), Math.max(1, hh), 0, 0, Math.PI * 2);
    if (fillColor !== 'transparent') ctx.fill();
    if (strokeWidth > 0 && strokeColor !== 'transparent') ctx.stroke();
  } else if (shapeKind === 'line') {
    ctx.beginPath();
    ctx.moveTo(-hw, 0);
    ctx.lineTo(hw, 0);
    ctx.stroke();
  } else if (shapeKind === 'arrow') {
    const headLen = Math.min(28, Math.max(12, strokeWidth * 4));
    ctx.beginPath();
    ctx.moveTo(-hw, 0);
    ctx.lineTo(hw, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(hw, 0);
    ctx.lineTo(hw - headLen, -headLen * 0.55);
    ctx.lineTo(hw - headLen, headLen * 0.55);
    ctx.closePath();
    ctx.fillStyle = strokeColor;
    ctx.fill();
  }

  ctx.restore();
}

function drawPaintLayer(
  ctx: CanvasRenderingContext2D,
  layer: PaintLayer,
  canvasWidth: number,
  canvasHeight: number
): void {
  if (layer.strokes.length === 0) return;

  const off = document.createElement('canvas');
  off.width = canvasWidth;
  off.height = canvasHeight;
  const octx = off.getContext('2d');
  if (!octx) return;

  for (const stroke of layer.strokes) {
    if (stroke.points.length === 0) continue;
    octx.save();
    octx.lineCap = 'round';
    octx.lineJoin = 'round';
    octx.lineWidth = stroke.size;
    octx.globalAlpha = stroke.opacity;

    if (stroke.mode === 'eraser') {
      octx.globalCompositeOperation = 'destination-out';
      octx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      octx.globalCompositeOperation = 'source-over';
      octx.strokeStyle = stroke.color;
    }

    octx.beginPath();
    const first = stroke.points[0];
    octx.moveTo(first.x, first.y);
    if (stroke.points.length === 1) {
      octx.lineTo(first.x + 0.01, first.y + 0.01);
    } else {
      for (let i = 1; i < stroke.points.length; i++) {
        octx.lineTo(stroke.points[i].x, stroke.points[i].y);
      }
    }
    octx.stroke();
    octx.restore();
  }

  ctx.drawImage(off, -canvasWidth / 2, -canvasHeight / 2);
}

export interface RenderOptions {
  fullResolution?: boolean;
  maxPreviewDim?: number;
  showOriginal?: boolean;
  presets?: FilterPreset[];
  skipBackgroundFill?: boolean;
  overlayMaskLayerId?: string | null;
  overlayMask?: LocalMask | null;
  previewPointColorLayerId?: string | null;
  previewPointColor?: PointColorSwatch | null;
  roiRect?: ViewportRoiRect | null;
}

export function renderProjectToCanvas(
  targetCanvas: HTMLCanvasElement,
  state: ProjectState,
  imageCache: LoadedImageCache,
  options: RenderOptions = {}
): void {
  const {
    fullResolution = false,
    maxPreviewDim = 1600,
    showOriginal = false,
    presets = BUILTIN_FILTER_PRESETS,
    skipBackgroundFill = false,
    overlayMaskLayerId = null,
    overlayMask = null,
    previewPointColorLayerId = null,
    previewPointColor = null,
    roiRect = null,
  } = options;

  const { width, height, background } = state.project;
  const activeRoi = roiRect ?? null;
  const scaled = activeRoi
    ? computeScaledPreviewDimensions(
        activeRoi.width,
        activeRoi.height,
        fullResolution,
        maxPreviewDim
      )
    : computeScaledPreviewDimensions(width, height, fullResolution, maxPreviewDim);
  if (targetCanvas.width !== scaled.width) targetCanvas.width = scaled.width;
  if (targetCanvas.height !== scaled.height) targetCanvas.height = scaled.height;

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.clearRect(0, 0, scaled.width, scaled.height);
  if (scaled.scale !== 1) {
    ctx.scale(scaled.scale, scaled.scale);
  }
  if (activeRoi) {
    ctx.translate(-activeRoi.x, -activeRoi.y);
  }

  if (!skipBackgroundFill && background !== 'transparent') {
    ctx.fillStyle =
      background === 'white'
        ? '#FFFFFF'
        : background === 'black'
          ? '#000000'
          : background;
    if (activeRoi) {
      ctx.fillRect(activeRoi.x, activeRoi.y, activeRoi.width, activeRoi.height);
    } else {
      ctx.fillRect(0, 0, width, height);
    }
  }

  for (const layer of state.layers) {
    if (!layer.visible) continue;
    drawSingleLayer(ctx, layer, state, imageCache, {
      fullResolution,
      maxPreviewDim,
      showOriginal,
      presets,
      overlayMask:
        overlayMaskLayerId === layer.id ? overlayMask : null,
      previewPointColor:
        previewPointColorLayerId === layer.id ? previewPointColor : null,
      roiRect: activeRoi,
    });
  }
  ctx.restore();
}

let sharedPixelWorker: Worker | null = null;
let pixelWorkerDisabled = false;
let nextPixelJobId = 1;
const PIXEL_WORKER_TIMEOUT_MS = 30_000;
const pendingWorkerJobs = new Map<
  number,
  {
    resolve: (res: PixelWorkerResponse) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function resetPixelWorker(reason = 'Aborted'): void {
  if (sharedPixelWorker) {
    try {
      sharedPixelWorker.terminate();
    } catch {
      // ignore
    }
    sharedPixelWorker = null;
  }
  for (const [jobId, pending] of pendingWorkerJobs.entries()) {
    clearTimeout(pending.timer);
    pending.reject(new DOMException(reason, 'AbortError'));
    pendingWorkerJobs.delete(jobId);
  }
}

function getPixelWorker(): Worker | null {
  if (pixelWorkerDisabled || typeof Worker === 'undefined') return null;
  if (sharedPixelWorker) return sharedPixelWorker;
  try {
    const worker = new Worker(
      new URL('../workers/pixelProcessWorker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = (ev: MessageEvent<PixelWorkerResponse>) => {
      const pending = pendingWorkerJobs.get(ev.data.jobId);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingWorkerJobs.delete(ev.data.jobId);
      pending.resolve(ev.data);
    };
    worker.onerror = () => {
      pixelWorkerDisabled = true;
      resetPixelWorker('Worker failed');
    };
    sharedPixelWorker = worker;
    return worker;
  } catch {
    pixelWorkerDisabled = true;
    return null;
  }
}

function runWorkerPixelJob(
  width: number,
  height: number,
  srcData: Uint8ClampedArray,
  profile: EffectiveImageProfile,
  signal?: AbortSignal,
  mode: 'profile' | 'film_lab' = 'profile'
): Promise<Uint8ClampedArray> {
  // Latest-only preemption: terminate any superseded worker backlog immediately (LC-02)
  if (pendingWorkerJobs.size > 0) {
    resetPixelWorker('Superseded');
  }
  const worker = getPixelWorker();
  if (!worker) {
    return Promise.reject(new Error('Worker unavailable'));
  }
  const jobId = nextPixelJobId++;
  const copy = new Uint8ClampedArray(srcData);
  const req: PixelWorkerRequest = {
    jobId,
    width,
    height,
    srcBuffer: copy.buffer,
    profile,
    mode,
  };

  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      if (pendingWorkerJobs.delete(jobId)) {
        clearTimeout(timer);
        resetPixelWorker('Aborted');
        reject(new DOMException('Aborted', 'AbortError'));
      }
    };
    const timer = setTimeout(() => {
      if (pendingWorkerJobs.delete(jobId)) {
        signal?.removeEventListener('abort', onAbort);
        resetPixelWorker('Worker timeout');
        reject(new Error('Pixel worker timed out'));
      }
    }, PIXEL_WORKER_TIMEOUT_MS);

    signal?.addEventListener('abort', onAbort, { once: true });
    pendingWorkerJobs.set(jobId, {
      timer,
      resolve: (res) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (res.error || !res.dstBuffer) {
          reject(new Error(res.error || 'Empty worker buffer'));
        } else {
          resolve(new Uint8ClampedArray(res.dstBuffer));
        }
      },
      reject: (err) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });
    worker.postMessage(req, [copy.buffer]);
  });
}

/**
 * Offloads heavy pixel pipeline passes to a Web Worker when available,
 * warming the processed layer cache before compositing onto `targetCanvas`.
 * Supports AbortSignal cancellation for stale slider frames and falls back cleanly
 * to synchronous rendering in non-worker environments.
 */
export async function renderProjectToCanvasAsync(
  targetCanvas: HTMLCanvasElement,
  state: ProjectState,
  imageCache: LoadedImageCache,
  options: RenderOptions & { signal?: AbortSignal } = {}
): Promise<boolean> {
  const {
    fullResolution = false,
    maxPreviewDim = 1600,
    showOriginal = false,
    presets = BUILTIN_FILTER_PRESETS,
    overlayMaskLayerId = null,
    overlayMask = null,
    previewPointColorLayerId = null,
    previewPointColor = null,
    roiRect = null,
    signal,
  } = options;

  if (signal?.aborted) return false;

  const worker = getPixelWorker();
  if (worker) {
    for (const layer of state.layers) {
      if (signal?.aborted) return false;
      if (!layer.visible || layer.type !== 'image') continue;
      const img = imageCache[layer.assetId];
      if (!isImageSourceReady(img)) continue;

      const layerOverlayMask = overlayMaskLayerId === layer.id ? overlayMask : null;
      const layerPointColor =
        previewPointColorLayerId === layer.id ? previewPointColor : null;
      const { width: natW, height: natH } = getImageSourceDimensions(img);

      const preProfile = showOriginal
        ? composeEffectiveProfile(DEFAULT_ADJUSTMENTS, { presetId: null, intensity: 100 }, presets)
        : composeEffectiveProfile(
            layer.adjustments,
            layer.filter,
            presets,
            layer.curves,
            layer.hsl,
            layer.masks,
            layer.geometry,
            layer.retouchStrokes,
            layer.filmLab,
            layer.colorGrading,
            layer.pointColors,
            layer.rawDevelop
          );
      if (isProfileNeutral(preProfile)) continue;

      const hasPreStage =
        !isGeometryNeutral(preProfile.geometry) || preProfile.retouchStrokes.length > 0;
      const roiPlacement = roiRect
        ? computeLayerSourceRoi(layer, roiRect, natW, natH)
        : null;
      if (roiPlacement && !roiPlacement.visible) continue;
      const effectiveRoi =
        roiPlacement?.sourceRoi && !hasPreStage && canRunFilmLabOnGpu(preProfile.filmLab)
          ? roiPlacement.sourceRoi
          : null;

      const { cacheKey, maxDim, profile } = buildLayerCacheKey(
        layer,
        img,
        presets,
        fullResolution,
        showOriginal,
        layerOverlayMask,
        maxPreviewDim,
        layerPointColor,
        effectiveRoi
      );
      const targetCache = showOriginal ? originalPreviewCache : processedCache;
      if (targetCache.get(cacheKey)) continue;

      const spanW = effectiveRoi ? effectiveRoi.width : natW;
      const spanH = effectiveRoi ? effectiveRoi.height : natH;
      const scaled = computeScaledPreviewDimensions(spanW, spanH, fullResolution, maxDim);
      const targetW = scaled.width;
      const targetH = scaled.height;
      if (
        webgl2Engine.isAvailable() &&
        isWebGL2ProfileSupported(profile) &&
        targetW <= webgl2Engine.getMaxTextureSize() &&
        targetH <= webgl2Engine.getMaxTextureSize()
      ) {
        const needsCpuFilmLab =
          !canRunFilmLabOnGpu(profile.filmLab) && !isFilmLabNeutral(profile.filmLab);
        if (!needsCpuFilmLab) {
          // Pure WebGL2 GPU path renders directly inside renderProjectToCanvas without Worker buffer copies
          continue;
        }
        try {
          let sourceEl: CachedImageSource | HTMLCanvasElement = img;
          let sourceKey = layer.assetId;
          if (hasPreStage) {
            const pre = getPreStageSourceCanvas(layer.assetId, img, maxDim, profile);
            sourceEl = pre.canvas;
            sourceKey = pre.sourceKey;
          }
          const gpuRes = webgl2Engine.render(
            sourceEl,
            sourceKey,
            layer.assetId,
            targetW,
            targetH,
            profile,
            {
              roi: effectiveRoi,
              fullWidth: natW,
              fullHeight: natH,
            }
          );
          if (gpuRes.ok && gpuRes.canvas) {
            const outCanvas = document.createElement('canvas');
            outCanvas.width = targetW;
            outCanvas.height = targetH;
            const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
            if (outCtx) {
              outCtx.drawImage(gpuRes.canvas, 0, 0);
              const imgData = outCtx.getImageData(0, 0, targetW, targetH);
              const filmOut = await runWorkerPixelJob(
                targetW,
                targetH,
                imgData.data,
                profile,
                signal,
                'film_lab'
              );
              if (signal?.aborted) return false;
              const finalImgData = outCtx.createImageData(targetW, targetH);
              finalImgData.data.set(filmOut);
              outCtx.putImageData(finalImgData, 0, 0);
              applyNonDestructiveOverlays(
                outCanvas,
                fullResolution,
                showOriginal,
                layerOverlayMask,
                layerPointColor
              );
              if (showOriginal) {
                originalPreviewCache.set(
                  cacheKey,
                  { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: outCanvas },
                  outCanvas.width * outCanvas.height * 4
                );
              } else {
                clearLayerRenderCache(layer.id);
                processedCache.set(
                  cacheKey,
                  { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: outCanvas },
                  outCanvas.width * outCanvas.height * 4
                );
              }
              continue;
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
            return false;
          }
          // Fall through to synchronous render on single-layer fallback
        }
        continue;
      }

      try {
        let jobWidth: number;
        let jobHeight: number;
        let jobData: Uint8ClampedArray;
        if (effectiveRoi) {
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = targetW;
          cropCanvas.height = targetH;
          const cctx = cropCanvas.getContext('2d', { willReadFrequently: true });
          if (!cctx) continue;
          cctx.drawImage(
            img,
            effectiveRoi.x,
            effectiveRoi.y,
            effectiveRoi.width,
            effectiveRoi.height,
            0,
            0,
            targetW,
            targetH
          );
          jobWidth = targetW;
          jobHeight = targetH;
          jobData = cctx.getImageData(0, 0, targetW, targetH).data;
        } else {
          const srcBundle = getPreviewSource(layer.assetId, img, maxDim);
          jobWidth = srcBundle.width;
          jobHeight = srcBundle.height;
          jobData = srcBundle.imageData.data;
        }

        const dstData = await runWorkerPixelJob(
          jobWidth,
          jobHeight,
          jobData,
          profile,
          signal
        );
        if (signal?.aborted) return false;

        const outCanvas = document.createElement('canvas');
        outCanvas.width = jobWidth;
        outCanvas.height = jobHeight;
        const outCtx = outCanvas.getContext('2d');
        if (outCtx) {
          const outImgData = outCtx.createImageData(jobWidth, jobHeight);
          outImgData.data.set(dstData);
          outCtx.putImageData(outImgData, 0, 0);
        }
        applyNonDestructiveOverlays(
          outCanvas,
          fullResolution,
          showOriginal,
          layerOverlayMask,
          layerPointColor
        );
        if (showOriginal) {
          originalPreviewCache.set(
            cacheKey,
            { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: outCanvas },
            outCanvas.width * outCanvas.height * 4
          );
        } else {
          clearLayerRenderCache(layer.id);
          processedCache.set(
            cacheKey,
            { key: cacheKey, layerId: layer.id, assetId: layer.assetId, canvas: outCanvas },
            outCanvas.width * outCanvas.height * 4
          );
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
          return false;
        }
        // Fall through to synchronous render on single-layer worker fallback
      }
    }
  }

  if (signal?.aborted) return false;
  renderProjectToCanvas(targetCanvas, state, imageCache, options);
  return true;
}

function drawSingleLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  state: ProjectState,
  imageCache: LoadedImageCache,
  opts: {
    fullResolution: boolean;
    maxPreviewDim: number;
    showOriginal: boolean;
    presets: FilterPreset[];
    overlayMask: LocalMask | null;
    previewPointColor: PointColorSwatch | null;
    roiRect: ViewportRoiRect | null;
  }
): void {
  const { transform } = layer;

  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.globalCompositeOperation = toCompositeOp(layer.blendMode);

  ctx.translate(transform.x, transform.y);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(
    transform.scaleX * (transform.flipH ? -1 : 1),
    transform.scaleY * (transform.flipV ? -1 : 1)
  );

  if (layer.type === 'image') {
    const img = imageCache[layer.assetId];
    if (isImageSourceReady(img)) {
      const { width: natW, height: natH } = getImageSourceDimensions(img);
      const profile = opts.showOriginal
        ? composeEffectiveProfile(DEFAULT_ADJUSTMENTS, { presetId: null, intensity: 100 }, opts.presets)
        : composeEffectiveProfile(
            layer.adjustments,
            layer.filter,
            opts.presets,
            layer.curves,
            layer.hsl,
            layer.masks,
            layer.geometry,
            layer.retouchStrokes,
            layer.filmLab,
            layer.colorGrading,
            layer.pointColors,
            layer.rawDevelop
          );

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const hasPreStage =
        !isGeometryNeutral(profile.geometry) || profile.retouchStrokes.length > 0;
      const roiPlacement = opts.roiRect
        ? computeLayerSourceRoi(layer, opts.roiRect, natW, natH)
        : null;
      if (roiPlacement && !roiPlacement.visible) {
        ctx.restore();
        return;
      }

      const layerRoi =
        roiPlacement?.sourceRoi && !hasPreStage && canRunFilmLabOnGpu(profile.filmLab)
          ? roiPlacement.sourceRoi
          : null;

      if (
        isProfileNeutral(profile) &&
        !opts.overlayMask &&
        !opts.previewPointColor &&
        (opts.fullResolution || layerRoi)
      ) {
        if (layerRoi && roiPlacement) {
          ctx.drawImage(
            img,
            layerRoi.x,
            layerRoi.y,
            layerRoi.width,
            layerRoi.height,
            roiPlacement.destX,
            roiPlacement.destY,
            roiPlacement.destW,
            roiPlacement.destH
          );
        } else {
          ctx.drawImage(
            img,
            -transform.width / 2,
            -transform.height / 2,
            transform.width,
            transform.height
          );
        }
      } else {
        const processed = getProcessedImageCanvas(
          layer,
          img,
          opts.presets,
          opts.fullResolution,
          opts.showOriginal,
          opts.overlayMask,
          opts.maxPreviewDim,
          opts.previewPointColor,
          layerRoi
        );
        if (layerRoi && roiPlacement) {
          ctx.drawImage(
            processed,
            roiPlacement.destX,
            roiPlacement.destY,
            roiPlacement.destW,
            roiPlacement.destH
          );
        } else {
          ctx.drawImage(
            processed,
            -transform.width / 2,
            -transform.height / 2,
            transform.width,
            transform.height
          );
        }
      }
    }
  } else if (layer.type === 'text') {
    drawTextLayer(ctx, layer);
  } else if (layer.type === 'shape') {
    drawShapeLayer(ctx, layer);
  } else if (layer.type === 'paint') {
    drawPaintLayer(ctx, layer, state.project.width, state.project.height);
  }

  ctx.restore();
}

export function renderFilterThumbnail(
  img: CachedImageSource,
  preset: FilterPreset,
  thumbSize = 96
): string {
  const { width: natW, height: natH } = getImageSourceDimensions(img);
  const scale = Math.min(1, thumbSize / Math.max(natW || 100, natH || 100));
  const w = Math.max(16, Math.round((natW || 100) * scale));
  const h = Math.max(16, Math.round((natH || 100) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  ctx.drawImage(img, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const profile = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: preset.id, intensity: 100 },
    [preset]
  );

  applyProfileToPixels(src.data, dst.data, w, h, profile);
  ctx.putImageData(dst, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.8);
}

/**
 * Renders non-destructive Highlight (red) & Shadow (blue) clipping warning pixels
 * onto a separate overlay canvas without touching cached image buffers or exports.
 */
export function renderClippingOverlay(
  sourceCanvas: HTMLCanvasElement,
  overlayCanvas: HTMLCanvasElement,
  showHighlights: boolean,
  showShadows: boolean
): void {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w === 0 || h === 0) return;

  // Downsample overlay on large canvases for crisp 60fps interaction
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const ow = Math.max(1, Math.round(w * scale));
  const oh = Math.max(1, Math.round(h * scale));

  if (overlayCanvas.width !== ow) overlayCanvas.width = ow;
  if (overlayCanvas.height !== oh) overlayCanvas.height = oh;
  const octx = overlayCanvas.getContext('2d', { willReadFrequently: true });
  if (!octx) return;

  octx.clearRect(0, 0, ow, oh);
  if (!showHighlights && !showShadows) return;

  octx.drawImage(sourceCanvas, 0, 0, ow, oh);
  const imgData = octx.getImageData(0, 0, ow, oh);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 16) {
      data[i + 3] = 0;
      continue;
    }
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (showHighlights && (r >= 252 || g >= 252 || b >= 252)) {
      data[i] = 239;
      data[i + 1] = 45;
      data[i + 2] = 58;
      data[i + 3] = 210;
    } else if (showShadows && r <= 4 && g <= 4 && b <= 4) {
      data[i] = 48;
      data[i + 1] = 128;
      data[i + 2] = 255;
      data[i + 3] = 210;
    } else {
      data[i + 3] = 0;
    }
  }
  octx.putImageData(imgData, 0, 0);
}

export function hasTrue16BitSourceForProject(state: ProjectState): boolean {
  const visibleLayers = state.layers.filter((l) => l.visible);
  if (visibleLayers.length !== 1) return false;
  const layer = visibleLayers[0];
  if (layer.type !== 'image') return false;
  const asset = state.assets[layer.assetId];
  return Boolean(asset && hasRegisteredRaw16Buffer(asset.src));
}

function resampleRgba16ForLayer(
  src16: Uint16Array,
  srcW: number,
  srcH: number,
  layer: ImageLayer,
  projW: number,
  projH: number,
  outW: number,
  outH: number,
  bgRgb: number
): Uint16Array {
  const out = new Uint16Array(outW * outH * 4);
  const { transform } = layer;
  const layerW = Math.max(1, transform.width * transform.scaleX);
  const layerH = Math.max(1, transform.height * transform.scaleY);
  const left = transform.x - layerW * 0.5;
  const top = transform.y - layerH * 0.5;
  const bg16 = bgRgb * 257;

  for (let y = 0; y < outH; y++) {
    const py = ((y + 0.5) / outH) * projH;
    const ny = (py - top) / layerH;
    const syF = ny * srcH - 0.5;
    for (let x = 0; x < outW; x++) {
      const px = ((x + 0.5) / outW) * projW;
      const nx = (px - left) / layerW;
      const sxF = nx * srcW - 0.5;
      const dIdx = (y * outW + x) * 4;

      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) {
        out[dIdx] = bg16;
        out[dIdx + 1] = bg16;
        out[dIdx + 2] = bg16;
        out[dIdx + 3] = bgRgb > 0 ? 65535 : 0;
        continue;
      }

      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sxF)));
      const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(syF)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sxF - x0));
      const fy = Math.max(0, Math.min(1, syF - y0));

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      for (let c = 0; c < 4; c++) {
        out[dIdx + c] = Math.round(
          src16[i00 + c] * w00 +
            src16[i10 + c] * w10 +
            src16[i01 + c] * w01 +
            src16[i11 + c] * w11
        );
      }
    }
  }
  return out;
}

/**
 * Exports full-resolution composite image into Blob (PNG, JPEG, WebP, or 8/16-bit TIFF)
 * with independent DPI metadata, optional custom pixel dimensions, gamut conversion, ICC & EXIF.
 */
export async function exportProjectToBlob(
  state: ProjectState,
  imageCache: LoadedImageCache,
  presets: FilterPreset[],
  options: {
    format: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
    quality: number;
    scale: number;
    targetWidth?: number;
    targetHeight?: number;
    dpi?: number;
    bitDepth?: 8 | 16;
    embedIcc?: boolean;
    preserveExif?: boolean;
    stripGps?: boolean;
    colorSpace?: ColorSpaceProfile;
    exifSourceLayerId?: string | null;
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
  }
): Promise<Blob> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const exportCanvas = document.createElement('canvas');
  const outW = Math.max(
    1,
    Math.round(options.targetWidth ?? state.project.width * options.scale)
  );
  const outH = Math.max(
    1,
    Math.round(options.targetHeight ?? state.project.height * options.scale)
  );
  const exportDpi = Math.max(1, Math.round(options.dpi ?? state.project.dpi ?? 72));
  const colorSpace: ColorSpaceProfile = options.colorSpace ?? 'sRGB';

  const resolvedExif = resolveExportExifSource(state, options.exifSourceLayerId);
  const primaryExif = resolvedExif.exif;

  // Genuine end-to-end 16-bit TIFF pipeline for single 16-bit RAW image layers
  if (options.format === 'image/tiff' && (options.bitDepth ?? 16) === 16) {
    const visibleLayers = state.layers.filter((l) => l.visible);
    const singleLayer = visibleLayers.length === 1 ? visibleLayers[0] : null;
    if (
      singleLayer &&
      singleLayer.type === 'image' &&
      singleLayer.opacity >= 0.999 &&
      singleLayer.blendMode === 'normal' &&
      singleLayer.transform.rotation === 0 &&
      !singleLayer.transform.flipH &&
      !singleLayer.transform.flipV
    ) {
      const asset = state.assets[singleLayer.assetId];
      const raw16 = asset ? getRegisteredRaw16Buffer(asset.src) : null;
      if (raw16) {
        options.onProgress?.(0.12);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (options.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const profile = composeEffectiveProfile(
          singleLayer.adjustments,
          singleLayer.filter,
          presets,
          singleLayer.curves,
          singleLayer.hsl,
          singleLayer.masks,
          singleLayer.geometry,
          singleLayer.retouchStrokes,
          singleLayer.filmLab,
          singleLayer.colorGrading,
          singleLayer.pointColors,
          singleLayer.rawDevelop
        );
        const exactMatch =
          raw16.width === outW &&
          raw16.height === outH &&
          state.project.width === outW &&
          state.project.height === outH &&
          Math.abs(singleLayer.transform.x - outW / 2) < 0.5 &&
          Math.abs(singleLayer.transform.y - outH / 2) < 0.5 &&
          Math.abs(singleLayer.transform.width * singleLayer.transform.scaleX - outW) < 0.5 &&
          Math.abs(singleLayer.transform.height * singleLayer.transform.scaleY - outH) < 0.5;
        const bgRgb =
          state.project.background === 'white'
            ? 255
            : state.project.background === 'black'
              ? 18
              : 0;
        const workingSrc16 = exactMatch
          ? raw16.rgba16
          : resampleRgba16ForLayer(
              raw16.rgba16,
              raw16.width,
              raw16.height,
              singleLayer,
              Math.max(1, state.project.width),
              Math.max(1, state.project.height),
              outW,
              outH,
              bgRgb
            );
        const dst16 = new Uint16Array(outW * outH * 4);
        applyProfileToPixels16(workingSrc16, dst16, outW, outH, profile);
        options.onProgress?.(0.68);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (options.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (colorSpace !== 'sRGB') {
          convertSrgbRgba16ColorSpace(dst16, colorSpace);
        }
        const buf = await encodeRgbaToTiffBufferAsync(new Uint8ClampedArray(0), outW, outH, {
          dpi: exportDpi,
          bitDepth: 16,
          rgba16: dst16,
          colorSpace,
          embedIcc: options.embedIcc,
          preserveExif: options.preserveExif,
          stripGps: options.stripGps,
          exif: primaryExif,
          signal: options.signal,
          onProgress: (tiffFrac) => {
            options.onProgress?.(0.68 + 0.32 * tiffFrac);
          },
        });
        options.onProgress?.(1);
        return new Blob([buf], { type: 'image/tiff' });
      }
    }
  }

  exportCanvas.width = outW;
  exportCanvas.height = outH;
  const ectx = exportCanvas.getContext('2d', {
    colorSpace: colorSpace === 'Display P3' ? 'display-p3' : 'srgb',
    willReadFrequently: options.format === 'image/tiff' || colorSpace === 'Adobe RGB',
  });
  if (!ectx) throw new Error('无法创建导出画布');

  if (options.format === 'image/jpeg' && state.project.background === 'transparent') {
    ectx.fillStyle = '#FFFFFF';
    ectx.fillRect(0, 0, outW, outH);
  }
  ectx.imageSmoothingEnabled = true;
  ectx.imageSmoothingQuality = 'high';

  const skipBg =
    options.format !== 'image/jpeg' && state.project.background === 'transparent';
  const maxTex = webgl2Engine.isAvailable() ? webgl2Engine.getMaxTextureSize() : 4096;
  const projW = Math.max(1, state.project.width);
  const projH = Math.max(1, state.project.height);
  const useTiledExport =
    Math.max(projW, projH, outW, outH) > 2400 ||
    outW * outH > 4_000_000 ||
    Math.max(projW, projH) > maxTex;
  const renderWeight = options.format === 'image/tiff' ? 0.72 : 0.92;

  if (!useTiledExport) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const baseCanvas = document.createElement('canvas');
    await renderProjectToCanvasAsync(baseCanvas, state, imageCache, {
      fullResolution: true,
      showOriginal: false,
      presets,
      skipBackgroundFill: skipBg,
      signal: options.signal,
    });
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    ectx.drawImage(baseCanvas, 0, 0, outW, outH);
    baseCanvas.width = 0;
    baseCanvas.height = 0;
    options.onProgress?.(renderWeight);
  } else {
    const tileMaxSize = Math.min(1536, Math.max(512, maxTex - 128));
    const tiles = computeExportTileGrid(projW, projH, tileMaxSize, 32);
    const tileCanvas = document.createElement('canvas');
    for (let i = 0; i < tiles.length; i++) {
      if (options.signal?.aborted) {
        tileCanvas.width = 0;
        tileCanvas.height = 0;
        throw new DOMException('Aborted', 'AbortError');
      }
      const tile = tiles[i];
      renderProjectToCanvas(tileCanvas, state, imageCache, {
        fullResolution: true,
        showOriginal: false,
        presets,
        skipBackgroundFill: skipBg,
        roiRect: tile.paddedRect,
      });
      const destX0 = Math.round((tile.tileRect.x / projW) * outW);
      const destY0 = Math.round((tile.tileRect.y / projH) * outH);
      const destX1 = Math.round(((tile.tileRect.x + tile.tileRect.width) / projW) * outW);
      const destY1 = Math.round(((tile.tileRect.y + tile.tileRect.height) / projH) * outH);
      const destW = Math.max(1, destX1 - destX0);
      const destH = Math.max(1, destY1 - destY0);
      ectx.drawImage(
        tileCanvas,
        tile.insetX,
        tile.insetY,
        tile.tileRect.width,
        tile.tileRect.height,
        destX0,
        destY0,
        destW,
        destH
      );
      options.onProgress?.(((i + 1) / tiles.length) * renderWeight);
      if (i + 1 < tiles.length) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    tileCanvas.width = 0;
    tileCanvas.height = 0;
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Convert working sRGB pixels when exporting Adobe RGB (or Display P3 fallback)
  const actualCtxSpace =
    typeof ectx.getContextAttributes === 'function'
      ? ectx.getContextAttributes()?.colorSpace
      : 'srgb';
  const needsManualColorTransform =
    colorSpace === 'Adobe RGB' ||
    (colorSpace === 'Display P3' && actualCtxSpace !== 'display-p3');

  if (options.format === 'image/tiff') {
    const imgData = ectx.getImageData(0, 0, outW, outH);
    if (needsManualColorTransform) {
      convertSrgbRgbaColorSpace(imgData.data, colorSpace);
    }
    const buf = await encodeRgbaToTiffBufferAsync(imgData.data, outW, outH, {
      dpi: exportDpi,
      bitDepth: options.bitDepth ?? 16,
      colorSpace,
      embedIcc: options.embedIcc,
      preserveExif: options.preserveExif,
      stripGps: options.stripGps,
      exif: primaryExif,
      signal: options.signal,
      onProgress: (tiffFrac) => {
        options.onProgress?.(renderWeight + (1 - renderWeight) * tiffFrac);
      },
    });
    options.onProgress?.(1);
    return new Blob([buf], { type: 'image/tiff' });
  }

  if (needsManualColorTransform) {
    const imgData = ectx.getImageData(0, 0, outW, outH);
    convertSrgbRgbaColorSpace(imgData.data, colorSpace);
    ectx.putImageData(imgData, 0, 0);
  }

  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    exportCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('导出编码失败'));
      },
      options.format,
      options.format === 'image/png' ? undefined : options.quality
    );
  });

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  if (options.format === 'image/png') {
    const patched = injectPngMetadata(rawBytes, {
      dpi: exportDpi,
      colorSpace,
      embedIcc: options.embedIcc,
      preserveExif: options.preserveExif,
      stripGps: options.stripGps,
      exif: primaryExif,
    });
    return new Blob([patched.buffer as ArrayBuffer], { type: 'image/png' });
  }
  if (options.format === 'image/jpeg') {
    const patched = injectJpegMetadata(rawBytes, {
      dpi: exportDpi,
      colorSpace,
      embedIcc: options.embedIcc,
      preserveExif: options.preserveExif,
      stripGps: options.stripGps,
      exif: primaryExif,
    });
    return new Blob([patched.buffer as ArrayBuffer], { type: 'image/jpeg' });
  }
  return rawBlob;
}
