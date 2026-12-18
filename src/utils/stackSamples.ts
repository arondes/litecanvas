import type { ExifMetadata, StackMode } from '../types/editor';
import type { StackPixelFrame } from '../engine/stackRegistration';
import {
  getRegisteredRawBitmap,
  registerRawRgbaAsBitmap,
} from './rawBitmapCache';

export interface BuiltinStackPresetSet {
  id: string;
  title: string;
  subtitle: string;
  recommendedMode: StackMode;
  buildFrames: () => StackPixelFrame[];
}

function mulberry(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createCanvasFrame(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void
): Uint8ClampedArray {
  if (typeof document === 'undefined') {
    return new Uint8ClampedArray(w * h * 4);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  draw(ctx);
  return ctx.getImageData(0, 0, w, h).data;
}

export function rgbaToDataUrl(rgba: Uint8ClampedArray, w: number, h: number): string {
  if (typeof document === 'undefined' || w <= 0 || h <= 0) return '';
  if (rgba.length !== w * h * 4) return '';
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const copy = new Uint8ClampedArray(rgba);
  ctx.putImageData(new ImageData(copy, w, h), 0, 0);
  return canvas.toDataURL('image/png');
}

export async function rgbaToStackResultSrc(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): Promise<{ src: string; thumbnailSrc?: string }> {
  if (w * h <= 1_800_000) {
    const url = rgbaToDataUrl(rgba, w, h);
    return { src: url, thumbnailSrc: url };
  }
  const reg = await registerRawRgbaAsBitmap(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h);
  return { src: reg.uri, thumbnailSrc: reg.thumbnailDataUrl || undefined };
}

export interface StackImageSourceHandle {
  width: number;
  height: number;
  readStripRgba: (startY: number, stripH: number) => Uint8ClampedArray;
}

export async function openStackImageSourceHandle(
  name: string,
  src: string,
  fallbackFrame?: StackPixelFrame
): Promise<StackImageSourceHandle> {
  const registeredBitmap = getRegisteredRawBitmap(src);
  if (registeredBitmap) {
    const width = registeredBitmap.width || fallbackFrame?.width || 640;
    const height = registeredBitmap.height || fallbackFrame?.height || 480;
    return {
      width,
      height,
      readStripRgba: (startY: number, stripH: number) => {
        const safeY = Math.max(0, Math.min(height - 1, Math.floor(startY)));
        const safeH = Math.max(1, Math.min(height - safeY, Math.ceil(stripH)));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = safeH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('无法创建像素条带画布');
        ctx.drawImage(registeredBitmap, 0, safeY, width, safeH, 0, 0, width, safeH);
        return ctx.getImageData(0, 0, width, safeH).data;
      },
    };
  }

  if (fallbackFrame && fallbackFrame.rgba.length === fallbackFrame.width * fallbackFrame.height * 4 && !src) {
    return {
      width: fallbackFrame.width,
      height: fallbackFrame.height,
      readStripRgba: (startY: number, stripH: number) => {
        const w = fallbackFrame.width;
        const h = fallbackFrame.height;
        const safeY = Math.max(0, Math.min(h - 1, Math.floor(startY)));
        const safeH = Math.max(1, Math.min(h - safeY, Math.ceil(stripH)));
        return new Uint8ClampedArray(
          fallbackFrame.rgba.subarray(safeY * w * 4, (safeY + safeH) * w * 4)
        );
      },
    };
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const width = img.naturalWidth || fallbackFrame?.width || 640;
      const height = img.naturalHeight || fallbackFrame?.height || 480;
      resolve({
        width,
        height,
        readStripRgba: (startY: number, stripH: number) => {
          const safeY = Math.max(0, Math.min(height - 1, Math.floor(startY)));
          const safeH = Math.max(1, Math.min(height - safeY, Math.ceil(stripH)));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = safeH;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('无法创建像素条带画布');
          ctx.drawImage(img, 0, safeY, width, safeH, 0, 0, width, safeH);
          return ctx.getImageData(0, 0, width, safeH).data;
        },
      });
    };
    img.onerror = () => reject(new Error(`图片「${name}」解码失败`));
    img.src = src;
  });
}

export async function decodeAssetWithFullDims(
  assetId: string,
  name: string,
  src: string,
  exif?: ExifMetadata,
  maxWorkingDim = 760
): Promise<{ frame: StackPixelFrame; fullWidth: number; fullHeight: number }> {
  const unlimited = !maxWorkingDim || !Number.isFinite(maxWorkingDim) || maxWorkingDim <= 0;
  const registeredBitmap = getRegisteredRawBitmap(src);
  if (registeredBitmap) {
    const natW = registeredBitmap.width || 640;
    const natH = registeredBitmap.height || 480;
    const scale = unlimited ? 1 : Math.min(1, maxWorkingDim / Math.max(1, natW, natH));
    const w = unlimited ? natW : Math.max(32, Math.round(natW * scale));
    const h = unlimited ? natH : Math.max(32, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('无法创建像素解码画布');
    }
    ctx.drawImage(registeredBitmap, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    return {
      frame: {
        assetId,
        name,
        width: w,
        height: h,
        rgba: data,
        exif,
      },
      fullWidth: natW,
      fullHeight: natH,
    };
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const natW = img.naturalWidth || 640;
      const natH = img.naturalHeight || 480;
      const scale = unlimited ? 1 : Math.min(1, maxWorkingDim / Math.max(1, natW, natH));
      const w = unlimited ? natW : Math.max(32, Math.round(natW * scale));
      const h = unlimited ? natH : Math.max(32, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('无法创建像素解码画布'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      resolve({
        frame: {
          assetId,
          name,
          width: w,
          height: h,
          rgba: data,
          exif,
        },
        fullWidth: natW,
        fullHeight: natH,
      });
    };
    img.onerror = () => reject(new Error(`图片「${name}」解码失败`));
    img.src = src;
  });
}

export async function decodeAssetToPixelFrame(
  assetId: string,
  name: string,
  src: string,
  exif?: ExifMetadata,
  maxWorkingDim = 760
): Promise<StackPixelFrame> {
  const { frame } = await decodeAssetWithFullDims(assetId, name, src, exif, maxWorkingDim);
  return frame;
}

function drawMacroBotanicalScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sharpZone: 'left' | 'center' | 'right',
  shiftX: number,
  shiftY: number,
  rotDeg: number,
  scaleFactor: number
) {
  ctx.fillStyle = '#18221c';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2 + shiftX, h / 2 + shiftY);
  ctx.rotate((rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);
  ctx.translate(-w / 2, -h / 2);

  // Soft studio backdrop gradient + bokeh grid for alignment anchors
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#1e2c24');
  bg.addColorStop(0.5, '#2b3d33');
  bg.addColorStop(1, '#141e18');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural / bench grid textures across frame
  ctx.strokeStyle = 'rgba(210, 230, 215, 0.14)';
  ctx.lineWidth = 1;
  for (let x = 24; x < w; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 24; y < h; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const drawPlane = (
    zone: 'left' | 'center' | 'right',
    isSharp: boolean,
    renderFn: () => void
  ) => {
    ctx.save();
    if (!isSharp) {
      ctx.filter = 'blur(4.5px)';
      ctx.globalAlpha = 0.88;
    }
    renderFn();
    ctx.restore();
    void zone;
  };

  // Left foreground succulent + dew
  drawPlane('left', sharpZone === 'left', () => {
    ctx.fillStyle = '#3f6e4e';
    ctx.beginPath();
    ctx.ellipse(w * 0.22, h * 0.56, 78, 42, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9be0ad';
    ctx.lineWidth = 2;
    for (let k = -40; k <= 40; k += 12) {
      ctx.beginPath();
      ctx.moveTo(w * 0.15, h * 0.58 + k * 0.35);
      ctx.lineTo(w * 0.31, h * 0.52 + k * 0.45);
      ctx.stroke();
    }
    // Crisp dew droplets
    for (let d = 0; d < 8; d++) {
      ctx.fillStyle = '#d9f99d';
      ctx.beginPath();
      ctx.arc(w * (0.14 + d * 0.022), h * (0.48 + (d % 3) * 0.06), 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Center focal flower head & stamens
  drawPlane('center', sharpZone === 'center', () => {
    for (let p = 0; p < 10; p++) {
      const ang = (p / 10) * Math.PI * 2;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(ang);
      ctx.fillStyle = p % 2 === 0 ? '#f59e0b' : '#fbbf24';
      ctx.beginPath();
      ctx.ellipse(38, 0, 26, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(58, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#78350f';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef3c7';
    for (let s = 0; s < 18; s++) {
      const a = (s / 18) * Math.PI * 2;
      const r = 8 + (s % 3) * 5;
      ctx.fillRect(w * 0.5 + Math.cos(a) * r, h * 0.5 + Math.sin(a) * r, 2.5, 2.5);
    }
  });

  // Right background fern & stone crystal
  drawPlane('right', sharpZone === 'right', () => {
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(w * 0.72, h * 0.78);
    ctx.lineTo(w * 0.82, h * 0.3);
    ctx.lineTo(w * 0.91, h * 0.78);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.8;
    for (let y = h * 0.36; y < h * 0.74; y += 10) {
      ctx.beginPath();
      ctx.moveTo(w * 0.75, y);
      ctx.lineTo(w * 0.88, y + 4);
      ctx.stroke();
    }
  });

  ctx.restore();
}

function drawHdrSunsetArchitecture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  evOffset: number,
  shiftX: number,
  shiftY: number,
  hasWalker: boolean
) {
  const gain = Math.pow(2, evOffset);
  const scaleC = (r: number, g: number, b: number) => {
    const cr = Math.min(255, Math.max(0, Math.round(r * gain)));
    const cg = Math.min(255, Math.max(0, Math.round(g * gain)));
    const cb = Math.min(255, Math.max(0, Math.round(b * gain)));
    return `rgb(${cr},${cg},${cb})`;
  };

  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(shiftX, shiftY);

  // High-dynamic-range sky gradient (naturally super bright!)
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, scaleC(95, 135, 210));
  sky.addColorStop(0.55, scaleC(245, 165, 92));
  sky.addColorStop(1, scaleC(255, 235, 175));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.65);

  // Sun disc + crisp cloud textures visible in -EV frames
  ctx.fillStyle = scaleC(255, 245, 210);
  ctx.beginPath();
  ctx.arc(w * 0.54, h * 0.33, 34, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = scaleC(210, 120, 70);
  ctx.lineWidth = 3;
  for (let c = 0; c < 6; c++) {
    ctx.beginPath();
    ctx.moveTo(w * 0.14 + c * 52, h * (0.18 + (c % 2) * 0.08));
    ctx.lineTo(w * 0.34 + c * 52, h * (0.16 + (c % 2) * 0.08));
    ctx.stroke();
  }

  // Deep shadow archway + stone masonry (needs +EV to reveal brick details!)
  ctx.fillStyle = scaleC(28, 32, 42);
  ctx.fillRect(0, h * 0.56, w, h * 0.44);

  // Architectural columns & window frames
  ctx.fillStyle = scaleC(42, 46, 56);
  ctx.fillRect(w * 0.08, h * 0.25, w * 0.14, h * 0.65);
  ctx.fillRect(w * 0.78, h * 0.25, w * 0.14, h * 0.65);
  ctx.fillRect(w * 0.08, h * 0.25, w * 0.84, h * 0.09);

  // Brick grid inside dark shadow walls
  ctx.strokeStyle = scaleC(68, 76, 90);
  ctx.lineWidth = 1.5;
  for (let y = h * 0.6; y < h * 0.94; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    for (let x = ((y / 16) % 2) * 18; x < w; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 16);
      ctx.stroke();
    }
  }

  // Moving pedestrian silhouette ONLY in one frame to test ghost removal!
  if (hasWalker) {
    ctx.fillStyle = scaleC(220, 60, 48);
    ctx.beginPath();
    ctx.arc(w * 0.44, h * 0.66, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(w * 0.425, h * 0.69, 20, 46);
  }

  ctx.restore();
}

function drawNightDenoiseScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  shiftX: number,
  shiftY: number,
  hasMeteorOutlier: boolean
) {
  ctx.fillStyle = '#0c1220';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(shiftX, shiftY);

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0f172a');
  sky.addColorStop(0.65, '#1e293b');
  sky.addColorStop(1, '#111827');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Stars & crisp mountain ridge silhouette
  const starRand = mulberry(999);
  for (let s = 0; s < 55; s++) {
    ctx.fillStyle = s % 4 === 0 ? '#fde68a' : '#e2e8f0';
    ctx.fillRect(starRand() * w, starRand() * h * 0.55, 2, 2);
  }

  ctx.fillStyle = '#1f2937';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h * 0.68);
  ctx.lineTo(w * 0.28, h * 0.46);
  ctx.lineTo(w * 0.52, h * 0.62);
  ctx.lineTo(w * 0.76, h * 0.42);
  ctx.lineTo(w, h * 0.65);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();

  // Architectural cabin windows (fine detail)
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(w * 0.47, h * 0.72, 16, 18);
  ctx.fillRect(w * 0.52, h * 0.72, 16, 18);

  if (hasMeteorOutlier) {
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w * 0.2, h * 0.16);
    ctx.lineTo(w * 0.45, h * 0.3);
    ctx.stroke();
  }

  ctx.restore();

  // Inject realistic independent ISO sensor noise
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const rGen = mulberry(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n1 = (rGen() - 0.5) * 44;
    const n2 = (rGen() - 0.5) * 44;
    const n3 = (rGen() - 0.5) * 44;
    d[i] = Math.min(255, Math.max(0, d[i] + n1));
    d[i + 1] = Math.min(255, Math.max(0, d[i + 1] + n2));
    d[i + 2] = Math.min(255, Math.max(0, d[i + 2] + n3));
  }
  ctx.putImageData(img, 0, 0);
}

export const BUILTIN_STACK_SETS: BuiltinStackPresetSet[] = [
  {
    id: 'stack-sample-focus',
    title: '微距植物景深序列 (3 张)',
    subtitle: '前 / 中 / 后三段不同对焦平面，含轻微手抖位移与焦点呼吸',
    recommendedMode: 'focus',
    buildFrames: () => {
      const w = 480;
      const h = 320;
      return [
        {
          assetId: 'sample_focus_1',
          name: 'Macro_Focus_Near.jpg',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawMacroBotanicalScene(ctx, w, h, 'left', -5, 3, -0.8, 1.0)
          ),
          exif: {
            fileName: 'Macro_Focus_Near.jpg',
            fileFormat: 'JPEG',
            width: w,
            height: h,
            bitDepth: 8,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7RM5',
            lensModel: 'FE 90mm F2.8 Macro G OSS',
            dateTimeOriginal: '2026:11:08 14:12:04',
            focalLength: '90 mm',
            aperture: 'f/2.8',
            shutterSpeed: '1/250s',
            iso: 200,
            exposureBias: '0.0 EV',
          },
        },
        {
          assetId: 'sample_focus_2',
          name: 'Macro_Focus_Mid.jpg',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawMacroBotanicalScene(ctx, w, h, 'center', 0, 0, 0, 1.0)
          ),
          exif: {
            fileName: 'Macro_Focus_Mid.jpg',
            fileFormat: 'JPEG',
            width: w,
            height: h,
            bitDepth: 8,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7RM5',
            lensModel: 'FE 90mm F2.8 Macro G OSS',
            dateTimeOriginal: '2026:11:08 14:12:09',
            focalLength: '90 mm',
            aperture: 'f/2.8',
            shutterSpeed: '1/250s',
            iso: 200,
            exposureBias: '0.0 EV',
          },
        },
        {
          assetId: 'sample_focus_3',
          name: 'Macro_Focus_Far.jpg',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawMacroBotanicalScene(ctx, w, h, 'right', 6, -4, 1.4, 1.03)
          ),
          exif: {
            fileName: 'Macro_Focus_Far.jpg',
            fileFormat: 'JPEG',
            width: w,
            height: h,
            bitDepth: 8,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7RM5',
            lensModel: 'FE 90mm F2.8 Macro G OSS',
            dateTimeOriginal: '2026:11:08 14:12:15',
            focalLength: '90 mm',
            aperture: 'f/2.8',
            shutterSpeed: '1/250s',
            iso: 200,
            exposureBias: '0.0 EV',
          },
        },
      ];
    },
  },
  {
    id: 'stack-sample-hdr',
    title: '夕阳建筑 HDR 包围曝光 (3 张)',
    subtitle: '-1.8 / 0 / +1.8 EV 高反差序列，含手持偏移与局部移动目标',
    recommendedMode: 'hdr',
    buildFrames: () => {
      const w = 480;
      const h = 320;
      const hdrRawParams = {
        rawFormat: 'ARW',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Sony ARW 压缩',
        exposureProgram: '手动曝光 (M)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '日光白平衡',
        colorSpace: '未校准 (RAW 原生色域)',
      };
      const hdrGps = {
        latitude: 31.2304,
        longitude: 121.4737,
        altitudeMeters: 16,
        formatted: '31.2304° N, 121.4737° E',
      };
      return [
        {
          assetId: 'sample_hdr_1',
          name: 'Arch_Bracket_-1.8EV.arw',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawHdrSunsetArchitecture(ctx, w, h, -1.8, -4, 2, false)
          ),
          exif: {
            fileName: 'Arch_Bracket_-1.8EV.arw',
            fileFormat: 'RAW (ARW)',
            width: w,
            height: h,
            bitDepth: 14,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7M4',
            lensModel: 'FE 24-70mm F2.8 GM II',
            dateTimeOriginal: '2026:11:15 17:28:11',
            exposureBias: '-1.8 EV',
            focalLength: '24 mm',
            aperture: 'f/8.0',
            shutterSpeed: '1/1000s',
            iso: 100,
            gps: hdrGps,
            rawParams: hdrRawParams,
          },
        },
        {
          assetId: 'sample_hdr_2',
          name: 'Arch_Bracket_0EV.arw',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawHdrSunsetArchitecture(ctx, w, h, 0, 0, 0, false)
          ),
          exif: {
            fileName: 'Arch_Bracket_0EV.arw',
            fileFormat: 'RAW (ARW)',
            width: w,
            height: h,
            bitDepth: 14,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7M4',
            lensModel: 'FE 24-70mm F2.8 GM II',
            dateTimeOriginal: '2026:11:15 17:28:13',
            exposureBias: '0.0 EV',
            focalLength: '24 mm',
            aperture: 'f/8.0',
            shutterSpeed: '1/250s',
            iso: 100,
            gps: hdrGps,
            rawParams: hdrRawParams,
          },
        },
        {
          assetId: 'sample_hdr_3',
          name: 'Arch_Bracket_+1.8EV.arw',
          width: w,
          height: h,
          rgba: createCanvasFrame(w, h, (ctx) =>
            drawHdrSunsetArchitecture(ctx, w, h, 1.8, 5, -3, true)
          ),
          exif: {
            fileName: 'Arch_Bracket_+1.8EV.arw',
            fileFormat: 'RAW (ARW)',
            width: w,
            height: h,
            bitDepth: 14,
            cameraMake: 'Sony',
            cameraModel: 'ILCE-7M4',
            lensModel: 'FE 24-70mm F2.8 GM II',
            dateTimeOriginal: '2026:11:15 17:28:15',
            exposureBias: '+1.8 EV',
            focalLength: '24 mm',
            aperture: 'f/8.0',
            shutterSpeed: '1/60s',
            iso: 100,
            gps: hdrGps,
            rawParams: hdrRawParams,
          },
        },
      ];
    },
  },
  {
    id: 'stack-sample-denoise',
    title: '夜景高感降噪序列 (4 张)',
    subtitle: 'ISO 6400 连续连拍序列，含随机噪点、手持微抖与异常拖影帧',
    recommendedMode: 'denoise',
    buildFrames: () => {
      const w = 480;
      const h = 320;
      const shifts: Array<[number, number, boolean]> = [
        [-4, 2, false],
        [0, 0, false],
        [3, -3, true],
        [-2, -2, false],
      ];
      return shifts.map(([sx, sy, outlier], idx) => ({
        assetId: `sample_denoise_${idx + 1}`,
        name: `Night_ISO6400_0${idx + 1}.jpg`,
        width: w,
        height: h,
        rgba: createCanvasFrame(w, h, (ctx) =>
          drawNightDenoiseScene(ctx, w, h, 1000 + idx * 777, sx, sy, outlier)
        ),
        exif: {
          fileName: `Night_ISO6400_0${idx + 1}.jpg`,
          fileFormat: 'JPEG',
          width: w,
          height: h,
          bitDepth: 8,
          cameraMake: 'Nikon',
          cameraModel: 'Z7 II',
          lensModel: 'NIKKOR Z 35mm f/1.8 S',
          dateTimeOriginal: `2026:11:22 21:08:1${idx * 2}`,
          focalLength: '35 mm',
          aperture: 'f/1.8',
          shutterSpeed: '1/15s',
          iso: 6400,
          exposureBias: '-0.7 EV',
        },
      }));
    },
  },
];
