import {
  applyProfileToPixels,
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  evaluateMaskAlphaAt,
  hashEffectiveProfile,
  isProfileNeutral,
} from './adjustments';
import type {
  BlendMode,
  ColorSpaceProfile,
  FilterPreset,
  ImageLayer,
  Layer,
  LocalMask,
  PaintLayer,
  ProjectState,
  ShapeLayer,
  TextLayer,
} from '../types/editor';

export interface LoadedImageCache {
  [assetId: string]: HTMLImageElement;
}

interface ProcessedLayerCacheEntry {
  key: string;
  canvas: HTMLCanvasElement;
}

const processedCache = new Map<string, ProcessedLayerCacheEntry>();
const previewSourceCache = new Map<
  string,
  { width: number; height: number; imageData: ImageData }
>();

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
  for (const key of processedCache.keys()) {
    if (key.startsWith(`${layerId}::`)) {
      processedCache.delete(key);
    }
  }
}

function getPreviewSource(
  assetId: string,
  img: HTMLImageElement,
  maxPreviewDim: number
): { width: number; height: number; imageData: ImageData } {
  const cacheKey = `${assetId}::${maxPreviewDim}`;
  const existing = previewSourceCache.get(cacheKey);
  if (existing) return existing;

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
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
  const entry = { width: w, height: h, imageData };
  previewSourceCache.set(cacheKey, entry);
  return entry;
}

function getProcessedImageCanvas(
  layer: ImageLayer,
  img: HTMLImageElement,
  allPresets: FilterPreset[],
  fullResolution: boolean,
  showOriginal: boolean,
  overlayMask?: LocalMask | null
): HTMLCanvasElement {
  const maxDim = fullResolution ? Math.max(img.naturalWidth, img.naturalHeight, 1) : 1200;
  const profile = showOriginal
    ? composeEffectiveProfile(DEFAULT_ADJUSTMENTS, { presetId: null, intensity: 100 }, allPresets)
    : composeEffectiveProfile(
        layer.adjustments,
        layer.filter,
        allPresets,
        layer.curves,
        layer.hsl,
        layer.masks
      );

  const profileHash = hashEffectiveProfile(profile);
  const maskHash = overlayMask ? JSON.stringify(overlayMask) : 'no-mask-overlay';
  const cacheKey = `${layer.id}::${layer.assetId}::${maxDim}::${profileHash}::${maskHash}`;

  if (!fullResolution) {
    const cached = processedCache.get(cacheKey);
    if (cached) return cached.canvas;
  }

  let baseCanvas: HTMLCanvasElement;

  if (isProfileNeutral(profile)) {
    const off = document.createElement('canvas');
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(natW, natH, 1));
    off.width = Math.max(1, Math.round(natW * scale));
    off.height = Math.max(1, Math.round(natH * scale));
    const ctx = off.getContext('2d');
    ctx?.drawImage(img, 0, 0, off.width, off.height);
    baseCanvas = off;
  } else {
    const srcBundle = getPreviewSource(layer.assetId, img, maxDim);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = srcBundle.width;
    outCanvas.height = srcBundle.height;
    const outCtx = outCanvas.getContext('2d');
    if (outCtx) {
      const outImgData = outCtx.createImageData(srcBundle.width, srcBundle.height);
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

  // Render translucent ruby mask visualization overlay if requested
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

  if (!fullResolution) {
    clearLayerRenderCache(layer.id);
    processedCache.set(cacheKey, { key: cacheKey, canvas: baseCanvas });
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
  showOriginal?: boolean;
  presets?: FilterPreset[];
  skipBackgroundFill?: boolean;
  overlayMaskLayerId?: string | null;
  overlayMask?: LocalMask | null;
}

export function renderProjectToCanvas(
  targetCanvas: HTMLCanvasElement,
  state: ProjectState,
  imageCache: LoadedImageCache,
  options: RenderOptions = {}
): void {
  const {
    fullResolution = false,
    showOriginal = false,
    presets = BUILTIN_FILTER_PRESETS,
    skipBackgroundFill = false,
    overlayMaskLayerId = null,
    overlayMask = null,
  } = options;

  const { width, height, background } = state.project;
  if (targetCanvas.width !== width) targetCanvas.width = width;
  if (targetCanvas.height !== height) targetCanvas.height = height;

  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.clearRect(0, 0, width, height);

  if (!skipBackgroundFill && background !== 'transparent') {
    ctx.fillStyle =
      background === 'white'
        ? '#FFFFFF'
        : background === 'black'
          ? '#000000'
          : background;
    ctx.fillRect(0, 0, width, height);
  }

  for (const layer of state.layers) {
    if (!layer.visible) continue;
    drawSingleLayer(ctx, layer, state, imageCache, {
      fullResolution,
      showOriginal,
      presets,
      overlayMask:
        overlayMaskLayerId === layer.id ? overlayMask : null,
    });
  }
}

function drawSingleLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  state: ProjectState,
  imageCache: LoadedImageCache,
  opts: {
    fullResolution: boolean;
    showOriginal: boolean;
    presets: FilterPreset[];
    overlayMask: LocalMask | null;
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
    if (img && img.complete && img.naturalWidth > 0) {
      const processed = getProcessedImageCanvas(
        layer,
        img,
        opts.presets,
        opts.fullResolution,
        opts.showOriginal,
        opts.overlayMask
      );
      ctx.drawImage(
        processed,
        -transform.width / 2,
        -transform.height / 2,
        transform.width,
        transform.height
      );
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
  img: HTMLImageElement,
  preset: FilterPreset,
  thumbSize = 96
): string {
  const natW = img.naturalWidth || img.width || 100;
  const natH = img.naturalHeight || img.height || 100;
  const scale = Math.min(1, thumbSize / Math.max(natW, natH));
  const w = Math.max(16, Math.round(natW * scale));
  const h = Math.max(16, Math.round(natH * scale));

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
 * Encodes an uncompressed baseline 32-bit RGBA TIFF file Blob.
 */
function encodeRgbaToTiffBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  dpi: number
): Blob {
  const pixelBytes = width * height * 4;
  const ifdEntries = 12;
  const headerSize = 8;
  const ifdSize = 2 + ifdEntries * 12 + 4;
  const extraSize = 8 + 16 + 16; // BitsPerSample (4*2=8) + XRes (8) + YRes (8) -> wait 8 + 8 + 8 = 24
  const bitsOffset = headerSize + ifdSize;
  const xResOffset = bitsOffset + 8;
  const yResOffset = xResOffset + 8;
  const dataOffset = headerSize + ifdSize + extraSize;

  const buf = new ArrayBuffer(dataOffset + pixelBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // Little-endian TIFF header "II" + 42 + IFD0 offset
  view.setUint16(0, 0x4949, false);
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  let pos = headerSize;
  view.setUint16(pos, ifdEntries, true);
  pos += 2;

  const writeEntry = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    view.setUint32(pos + 8, value, true);
    pos += 12;
  };

  writeEntry(256, 4, 1, width); // ImageWidth
  writeEntry(257, 4, 1, height); // ImageLength
  writeEntry(258, 3, 4, bitsOffset); // BitsPerSample [8,8,8,8]
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(273, 4, 1, dataOffset); // StripOffsets
  writeEntry(277, 3, 1, 4); // SamplesPerPixel = 4
  writeEntry(278, 4, 1, height); // RowsPerStrip
  writeEntry(279, 4, 1, pixelBytes); // StripByteCounts
  writeEntry(282, 5, 1, xResOffset); // XResolution
  writeEntry(283, 5, 1, yResOffset); // YResolution
  writeEntry(296, 3, 1, 2); // ResolutionUnit = Inch
  view.setUint32(pos, 0, true); // Next IFD = 0

  // BitsPerSample: 8, 8, 8, 8
  for (let i = 0; i < 4; i++) view.setUint16(bitsOffset + i * 2, 8, true);
  // XResolution & YResolution rationals
  view.setUint32(xResOffset, dpi, true);
  view.setUint32(xResOffset + 4, 1, true);
  view.setUint32(yResOffset, dpi, true);
  view.setUint32(yResOffset + 4, 1, true);

  bytes.set(rgba, dataOffset);
  return new Blob([buf], { type: 'image/tiff' });
}

/**
 * Exports full-resolution composite image into Blob (PNG, JPEG, WebP, or TIFF).
 */
export async function exportProjectToBlob(
  state: ProjectState,
  imageCache: LoadedImageCache,
  presets: FilterPreset[],
  options: {
    format: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
    quality: number;
    scale: number;
    colorSpace?: ColorSpaceProfile;
  }
): Promise<Blob> {
  const exportCanvas = document.createElement('canvas');
  const outW = Math.max(1, Math.round(state.project.width * options.scale));
  const outH = Math.max(1, Math.round(state.project.height * options.scale));

  const baseCanvas = document.createElement('canvas');
  renderProjectToCanvas(baseCanvas, state, imageCache, {
    fullResolution: true,
    showOriginal: false,
    presets,
    skipBackgroundFill:
      options.format !== 'image/jpeg' && state.project.background === 'transparent',
  });

  exportCanvas.width = outW;
  exportCanvas.height = outH;
  const ectx = exportCanvas.getContext('2d', {
    colorSpace: options.colorSpace === 'Display P3' ? 'display-p3' : 'srgb',
    willReadFrequently: options.format === 'image/tiff',
  });
  if (!ectx) throw new Error('无法创建导出画布');

  if (options.format === 'image/jpeg' && state.project.background === 'transparent') {
    ectx.fillStyle = '#FFFFFF';
    ectx.fillRect(0, 0, outW, outH);
  }
  ectx.imageSmoothingEnabled = true;
  ectx.imageSmoothingQuality = 'high';
  ectx.drawImage(baseCanvas, 0, 0, outW, outH);

  if (options.format === 'image/tiff') {
    const imgData = ectx.getImageData(0, 0, outW, outH);
    return encodeRgbaToTiffBlob(imgData.data, outW, outH, state.project.dpi);
  }

  return new Promise<Blob>((resolve, reject) => {
    exportCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('导出编码失败'));
      },
      options.format,
      options.format === 'image/png' ? undefined : options.quality
    );
  });
}
