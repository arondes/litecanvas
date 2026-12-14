import { createId } from './projectOps';
import type {
  AssetRecord,
  CullFlag,
  ExifMetadata,
  ImageLayer,
  Layer,
  ProjectState,
  ShapeLayer,
  TextLayer,
} from '../types/editor';
import { DEFAULT_ADJUSTMENTS, DEFAULT_CURVES, DEFAULT_HSL } from './adjustments';
import { cloneGeometry } from './geometryAndRetouch';
import { createDefaultFilmLabConfig } from './filmEngine';

export type PhotoLayoutModeId =
  | 'diptych'
  | 'triptych'
  | 'grid'
  | 'before-after'
  | 'portfolio'
  | 'white-border'
  | 'film-contact'
  | 'exhibition';

export type LayoutSubVariantId =
  | 'diptych-h'
  | 'diptych-v'
  | 'diptych-asymmetric'
  | 'triptych-h'
  | 'triptych-hero-left'
  | 'triptych-hero-top'
  | 'grid-2x2'
  | 'grid-3x2'
  | 'grid-3x3'
  | 'ba-horizontal'
  | 'ba-vertical'
  | 'portfolio-spread'
  | 'portfolio-editorial'
  | 'white-border-classic'
  | 'white-border-square'
  | 'film-35mm'
  | 'film-120'
  | 'exhibition-monograph';

export type LayoutCanvasPresetId = '3:2' | '4:5' | '1:1' | '16:9' | 'a4-p' | 'a4-l';

export interface LayoutCanvasPreset {
  id: LayoutCanvasPresetId;
  label: string;
  width: number;
  height: number;
}

export const LAYOUT_CANVAS_PRESETS: LayoutCanvasPreset[] = [
  { id: '3:2', label: '3:2 横版画幅 (3000×2000)', width: 3000, height: 2000 },
  { id: '4:5', label: '4:5 竖版画册 (2400×3000)', width: 2400, height: 3000 },
  { id: '1:1', label: '1:1 方画幅 (2400×2400)', width: 2400, height: 2400 },
  { id: '16:9', label: '16:9 宽银幕 (3200×1800)', width: 3200, height: 1800 },
  { id: 'a4-p', label: 'A4 竖版展页 (2480×3508)', width: 2480, height: 3508 },
  { id: 'a4-l', label: 'A4 横版展页 (3508×2480)', width: 3508, height: 2480 },
];

export interface LayoutModeDefinition {
  id: PhotoLayoutModeId;
  name: string;
  shortDesc: string;
  defaultCanvas: LayoutCanvasPresetId;
  defaultBg: string;
  variants: Array<{ id: LayoutSubVariantId; label: string; slotCount: number }>;
}

export const PHOTO_LAYOUT_MODES: LayoutModeDefinition[] = [
  {
    id: 'diptych',
    name: '双联画 Diptych',
    shortDesc: '两张照片构成视觉对话、时间跨度或构图呼应',
    defaultCanvas: '3:2',
    defaultBg: '#FFFFFF',
    variants: [
      { id: 'diptych-h', label: '左右双联', slotCount: 2 },
      { id: 'diptych-v', label: '上下双联', slotCount: 2 },
      { id: 'diptych-asymmetric', label: '主次错落 (2:1)', slotCount: 2 },
    ],
  },
  {
    id: 'triptych',
    name: '三联画 Triptych',
    shortDesc: '三幅叙事组合，兼顾主视觉与细节节奏',
    defaultCanvas: '3:2',
    defaultBg: '#FFFFFF',
    variants: [
      { id: 'triptych-h', label: '三联横排', slotCount: 3 },
      { id: 'triptych-hero-left', label: '左主图 + 右二拼', slotCount: 3 },
      { id: 'triptych-hero-top', label: '上主图 + 下二拼', slotCount: 3 },
    ],
  },
  {
    id: 'grid',
    name: '多张照片网格',
    shortDesc: '整齐摄影专题组图与系列展示阵列',
    defaultCanvas: '1:1',
    defaultBg: '#F6F4EF',
    variants: [
      { id: 'grid-2x2', label: '2 × 2 四宫格', slotCount: 4 },
      { id: 'grid-3x2', label: '3 × 2 六图拼', slotCount: 6 },
      { id: 'grid-3x3', label: '3 × 3 九宫格', slotCount: 9 },
    ],
  },
  {
    id: 'before-after',
    name: '前后对比图',
    shortDesc: '直出原图与精修成品对比展示，可附调色参数',
    defaultCanvas: '16:9',
    defaultBg: '#14161B',
    variants: [
      { id: 'ba-horizontal', label: '左右对比', slotCount: 2 },
      { id: 'ba-vertical', label: '上下对比', slotCount: 2 },
    ],
  },
  {
    id: 'portfolio',
    name: '作品集排版',
    shortDesc: '画册跨页与图文并置，适合专题系列交付',
    defaultCanvas: 'a4-l',
    defaultBg: '#F4F1EA',
    variants: [
      { id: 'portfolio-spread', label: '跨页叙事 (1主+2辅)', slotCount: 3 },
      { id: 'portfolio-editorial', label: '画册图文页 (1+1)', slotCount: 2 },
    ],
  },
  {
    id: 'white-border',
    name: '白边照片',
    shortDesc: '美术馆经典下沉配重白边与器材参数铭牌',
    defaultCanvas: '4:5',
    defaultBg: '#FFFFFF',
    variants: [
      { id: 'white-border-classic', label: '画廊加重底边', slotCount: 1 },
      { id: 'white-border-square', label: '等宽拍立得白边', slotCount: 1 },
    ],
  },
  {
    id: 'film-contact',
    name: '胶片接触印样式',
    shortDesc: '还原 35mm / 120 暗房齿孔、片号与红笔选片圈注',
    defaultCanvas: '3:2',
    defaultBg: '#090A0D',
    variants: [
      { id: 'film-35mm', label: '35mm 3×2 接触印', slotCount: 6 },
      { id: 'film-120', label: '120 中画幅 2×2', slotCount: 4 },
    ],
  },
  {
    id: 'exhibition',
    name: '摄影作品展示页',
    shortDesc: '极简展览单页排版，突出作品留白与策展落款',
    defaultCanvas: 'a4-p',
    defaultBg: '#FAFAFA',
    variants: [{ id: 'exhibition-monograph', label: '美术馆单作展示页', slotCount: 1 }],
  },
];

export interface LayoutSourcePhoto {
  id: string;
  title: string;
  src: string;
  width: number;
  height: number;
  exif?: ExifMetadata;
  cullFlag?: CullFlag;
  isEditedVariant?: boolean;
}

export interface LayoutSlotAdjustment {
  photoId: string;
  fitMode: 'cover' | 'contain';
  panX: number; // -1..1
  panY: number; // -1..1
  customCaption?: string;
}

export interface PhotoLayoutConfig {
  mode: PhotoLayoutModeId;
  variant: LayoutSubVariantId;
  canvasPreset: LayoutCanvasPresetId;
  backgroundColor: string;
  paddingPx: number;
  gapPx: number;
  innerBorderPx: number;
  showFrameRule: boolean;
  showCaptions: boolean;
  showExifLine: boolean;
  showFilmPickMarks: boolean;
  titleText: string;
  subtitleText: string;
  filmStockLabel: string;
  beforeLabel: string;
  afterLabel: string;
}

export interface ComputedSlotRect {
  slotIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  frameCode?: string;
  badgeText?: string;
  isFilmPickHighlight?: boolean;
}

export interface ComputedShapeDecoration {
  shapeKind: 'rect' | 'line' | 'circle';
  x: number;
  y: number;
  width: number;
  height: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
}

export interface ComputedTextDecoration {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  color: string;
  fontWeight: 400 | 700;
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  fontFamily: string;
  letterSpacing: number;
}

export interface PhotoLayoutSpec {
  canvasWidth: number;
  canvasHeight: number;
  backgroundColor: string;
  slots: ComputedSlotRect[];
  shapes: ComputedShapeDecoration[];
  texts: ComputedTextDecoration[];
}

export function createDefaultLayoutConfig(
  mode: PhotoLayoutModeId = 'diptych'
): PhotoLayoutConfig {
  const def = PHOTO_LAYOUT_MODES.find((m) => m.id === mode) ?? PHOTO_LAYOUT_MODES[0];
  return {
    mode: def.id,
    variant: def.variants[0].id,
    canvasPreset: def.defaultCanvas,
    backgroundColor: def.defaultBg,
    paddingPx: def.id === 'white-border' || def.id === 'exhibition' ? 180 : 120,
    gapPx: def.id === 'film-contact' ? 46 : 40,
    innerBorderPx: def.id === 'white-border' ? 0 : 0,
    showFrameRule: def.id === 'white-border' || def.id === 'exhibition',
    showCaptions:
      def.id === 'portfolio' ||
      def.id === 'white-border' ||
      def.id === 'exhibition' ||
      def.id === 'before-after',
    showExifLine:
      def.id === 'white-border' || def.id === 'exhibition' || def.id === 'portfolio',
    showFilmPickMarks: def.id === 'film-contact',
    titleText:
      def.id === 'exhibition'
        ? 'SILENT FJORD STUDY'
        : def.id === 'portfolio'
          ? 'SERIES 01 · NORDIC LIGHT'
          : def.id === 'white-border'
            ? 'Nordic Fjord at Dusk'
            : '摄影联画作品',
    subtitleText:
      def.id === 'exhibition'
        ? 'Archival Pigment Print · Limited Edition'
        : def.id === 'portfolio'
          ? 'Curated Field Photographs · 2026'
          : '',
    filmStockLabel: 'KODAK TRI-X 400 · SAFETY FILM',
    beforeLabel: 'BEFORE · ORIGINAL',
    afterLabel: 'AFTER · EDITED',
  };
}

export function formatCompactExifLine(exif?: ExifMetadata): string {
  if (!exif) return '';
  const cam = [exif.cameraMake, exif.cameraModel].filter(Boolean).join(' ');
  const parts = [
    cam,
    exif.lensModel,
    exif.focalLength,
    exif.aperture,
    exif.shutterSpeed,
    exif.iso ? `ISO ${exif.iso}` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function isDarkColor(hex: string): boolean {
  const m = hex.replace('#', '');
  if (m.length !== 6) return false;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

export function computePhotoLayoutSpec(
  config: PhotoLayoutConfig,
  slotPhotos: ReadonlyArray<LayoutSourcePhoto | null>
): PhotoLayoutSpec {
  const preset =
    LAYOUT_CANVAS_PRESETS.find((p) => p.id === config.canvasPreset) ??
    LAYOUT_CANVAS_PRESETS[0];
  const W = preset.width;
  const H = preset.height;
  const pad = Math.max(24, Math.min(Math.floor(Math.min(W, H) * 0.22), config.paddingPx));
  const gap = Math.max(0, Math.min(240, config.gapPx));
  const darkBg = isDarkColor(config.backgroundColor);
  const primaryText = darkBg ? '#F1F3F5' : '#181A1F';
  const mutedText = darkBg ? '#9BA3B0' : '#5E6673';
  const ruleColor = darkBg ? 'rgba(255,255,255,0.22)' : 'rgba(24,26,31,0.18)';

  const slots: ComputedSlotRect[] = [];
  const shapes: ComputedShapeDecoration[] = [];
  const texts: ComputedTextDecoration[] = [];

  const innerW = W - pad * 2;
  const innerH = H - pad * 2;

  const serifFont = '"Playfair Display", "Noto Serif SC", Georgia, serif';
  const sansFont = '"Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  const monoFont = '"JetBrains Mono", "SFMono-Regular", monospace';

  if (config.variant === 'diptych-h') {
    const captionBand = config.showCaptions ? Math.round(H * 0.08) : 0;
    const w2 = (innerW - gap) / 2;
    const h2 = innerH - captionBand;
    slots.push(
      { slotIndex: 0, x: pad, y: pad, width: w2, height: h2 },
      { slotIndex: 1, x: pad + w2 + gap, y: pad, width: w2, height: h2 }
    );
    if (config.showCaptions && config.titleText.trim()) {
      texts.push({
        text: config.titleText.trim(),
        x: W / 2,
        y: H - pad * 0.52,
        width: innerW,
        fontSize: Math.round(H * 0.02),
        color: primaryText,
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: serifFont,
        letterSpacing: 3,
      });
    }
  } else if (config.variant === 'diptych-v') {
    const captionBand = config.showCaptions ? Math.round(H * 0.07) : 0;
    const h2 = (innerH - captionBand - gap) / 2;
    slots.push(
      { slotIndex: 0, x: pad, y: pad, width: innerW, height: h2 },
      { slotIndex: 1, x: pad, y: pad + h2 + gap, width: innerW, height: h2 }
    );
    if (config.showCaptions && config.titleText.trim()) {
      texts.push({
        text: config.titleText.trim(),
        x: W / 2,
        y: H - pad * 0.5,
        width: innerW,
        fontSize: Math.round(H * 0.019),
        color: primaryText,
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: serifFont,
        letterSpacing: 2,
      });
    }
  } else if (config.variant === 'diptych-asymmetric') {
    const wLeft = (innerW - gap) * 0.64;
    const wRight = innerW - gap - wLeft;
    slots.push(
      { slotIndex: 0, x: pad, y: pad, width: wLeft, height: innerH },
      { slotIndex: 1, x: pad + wLeft + gap, y: pad + innerH * 0.14, width: wRight, height: innerH * 0.72 }
    );
  } else if (config.variant === 'triptych-h') {
    const captionBand = config.showCaptions ? Math.round(H * 0.07) : 0;
    const w3 = (innerW - gap * 2) / 3;
    const h3 = innerH - captionBand;
    for (let i = 0; i < 3; i++) {
      slots.push({ slotIndex: i, x: pad + i * (w3 + gap), y: pad, width: w3, height: h3 });
    }
    if (config.showCaptions && config.titleText.trim()) {
      texts.push({
        text: config.titleText.trim(),
        x: W / 2,
        y: H - pad * 0.5,
        width: innerW,
        fontSize: Math.round(H * 0.018),
        color: mutedText,
        fontWeight: 400,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: serifFont,
        letterSpacing: 4,
      });
    }
  } else if (config.variant === 'triptych-hero-left') {
    const wLeft = (innerW - gap) * 0.58;
    const wRight = innerW - gap - wLeft;
    const hHalf = (innerH - gap) / 2;
    slots.push(
      { slotIndex: 0, x: pad, y: pad, width: wLeft, height: innerH },
      { slotIndex: 1, x: pad + wLeft + gap, y: pad, width: wRight, height: hHalf },
      { slotIndex: 2, x: pad + wLeft + gap, y: pad + hHalf + gap, width: wRight, height: hHalf }
    );
  } else if (config.variant === 'triptych-hero-top') {
    const hTop = (innerH - gap) * 0.58;
    const hBot = innerH - gap - hTop;
    const wHalf = (innerW - gap) / 2;
    slots.push(
      { slotIndex: 0, x: pad, y: pad, width: innerW, height: hTop },
      { slotIndex: 1, x: pad, y: pad + hTop + gap, width: wHalf, height: hBot },
      { slotIndex: 2, x: pad + wHalf + gap, y: pad + hTop + gap, width: wHalf, height: hBot }
    );
  } else if (
    config.variant === 'grid-2x2' ||
    config.variant === 'grid-3x2' ||
    config.variant === 'grid-3x3'
  ) {
    const cols = config.variant === 'grid-2x2' ? 2 : 3;
    const rows = config.variant === 'grid-3x3' ? 3 : 2;
    const cw = (innerW - gap * (cols - 1)) / cols;
    const ch = (innerH - gap * (rows - 1)) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        slots.push({
          slotIndex: r * cols + c,
          x: pad + c * (cw + gap),
          y: pad + r * (ch + gap),
          width: cw,
          height: ch,
        });
      }
    }
  } else if (config.variant === 'ba-horizontal' || config.variant === 'ba-vertical') {
    const headerH = config.showCaptions ? Math.round(H * 0.08) : 0;
    const topY = pad + headerH;
    const availH = innerH - headerH;
    if (config.variant === 'ba-horizontal') {
      const w2 = (innerW - gap) / 2;
      slots.push(
        { slotIndex: 0, x: pad, y: topY, width: w2, height: availH, badgeText: config.beforeLabel },
        {
          slotIndex: 1,
          x: pad + w2 + gap,
          y: topY,
          width: w2,
          height: availH,
          badgeText: config.afterLabel,
        }
      );
      if (gap <= 18) {
        shapes.push({
          shapeKind: 'rect',
          x: W / 2,
          y: topY + availH / 2,
          width: 4,
          height: availH,
          fillColor: '#F59E0B',
          strokeColor: 'transparent',
          strokeWidth: 0,
        });
      }
    } else {
      const h2 = (availH - gap) / 2;
      slots.push(
        { slotIndex: 0, x: pad, y: topY, width: innerW, height: h2, badgeText: config.beforeLabel },
        {
          slotIndex: 1,
          x: pad,
          y: topY + h2 + gap,
          width: innerW,
          height: h2,
          badgeText: config.afterLabel,
        }
      );
    }
    if (config.showCaptions) {
      texts.push({
        text: config.titleText.trim() || 'BEFORE / AFTER COMPARISON',
        x: pad,
        y: pad + headerH * 0.36,
        width: innerW,
        fontSize: Math.round(H * 0.022),
        color: primaryText,
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'left',
        fontFamily: sansFont,
        letterSpacing: 2,
      });
      const exifStr = formatCompactExifLine(slotPhotos[1]?.exif ?? slotPhotos[0]?.exif);
      if (config.showExifLine && exifStr) {
        texts.push({
          text: exifStr,
          x: W - pad,
          y: pad + headerH * 0.36,
          width: innerW * 0.55,
          fontSize: Math.round(H * 0.014),
          color: mutedText,
          fontWeight: 400,
          fontStyle: 'normal',
          textAlign: 'right',
          fontFamily: monoFont,
          letterSpacing: 0.5,
        });
      }
    }
  } else if (config.variant === 'portfolio-spread' || config.variant === 'portfolio-editorial') {
    const leftBlockW = innerW * 0.34;
    const rightX = pad + leftBlockW + gap;
    const rightW = innerW - leftBlockW - gap;

    if (config.variant === 'portfolio-spread') {
      const subH = (innerH - gap) * 0.38;
      const mainH = innerH - gap - subH;
      const subW = (rightW - gap) / 2;
      slots.push(
        { slotIndex: 0, x: rightX, y: pad, width: rightW, height: mainH },
        { slotIndex: 1, x: rightX, y: pad + mainH + gap, width: subW, height: subH },
        { slotIndex: 2, x: rightX + subW + gap, y: pad + mainH + gap, width: subW, height: subH }
      );
    } else {
      const topH = (innerH - gap) * 0.62;
      slots.push(
        { slotIndex: 0, x: rightX, y: pad, width: rightW, height: topH },
        { slotIndex: 1, x: pad, y: pad + innerH * 0.52, width: leftBlockW, height: innerH * 0.48 }
      );
    }

    texts.push({
      text: config.titleText.trim() || 'PORTFOLIO MONOGRAPH',
      x: pad,
      y: pad + Math.round(H * 0.08),
      width: leftBlockW - 24,
      fontSize: Math.round(H * 0.032),
      color: primaryText,
      fontWeight: 700,
      fontStyle: 'normal',
      textAlign: 'left',
      fontFamily: serifFont,
      letterSpacing: 1,
    });
    if (config.subtitleText.trim()) {
      texts.push({
        text: config.subtitleText.trim(),
        x: pad,
        y: pad + Math.round(H * 0.145),
        width: leftBlockW - 24,
        fontSize: Math.round(H * 0.015),
        color: mutedText,
        fontWeight: 400,
        fontStyle: 'italic',
        textAlign: 'left',
        fontFamily: serifFont,
        letterSpacing: 0.5,
      });
    }
    const exifLine = formatCompactExifLine(slotPhotos[0]?.exif);
    if (config.showExifLine && exifLine) {
      texts.push({
        text: exifLine,
        x: pad,
        y: pad + Math.round(H * 0.22),
        width: leftBlockW - 24,
        fontSize: Math.round(H * 0.012),
        color: mutedText,
        fontWeight: 400,
        fontStyle: 'normal',
        textAlign: 'left',
        fontFamily: monoFont,
        letterSpacing: 0.5,
      });
    }
    shapes.push({
      shapeKind: 'line',
      x: pad + (leftBlockW - 40) / 2,
      y: pad + Math.round(H * 0.18),
      width: leftBlockW - 40,
      height: 2,
      fillColor: 'transparent',
      strokeColor: ruleColor,
      strokeWidth: 2,
    });
  } else if (config.variant === 'white-border-classic' || config.variant === 'white-border-square') {
    const isClassic = config.variant === 'white-border-classic';
    const bottomExtra = isClassic ? Math.max(pad * 0.75, H * 0.12) : pad * 0.25;
    const frameW = W - pad * 2;
    const frameH = H - pad - (pad + bottomExtra);
    slots.push({ slotIndex: 0, x: pad, y: pad, width: frameW, height: frameH });

    if (config.showFrameRule) {
      shapes.push({
        shapeKind: 'rect',
        x: pad + frameW / 2,
        y: pad + frameH / 2,
        width: frameW + 4,
        height: frameH + 4,
        fillColor: 'transparent',
        strokeColor: ruleColor,
        strokeWidth: 2,
      });
    }

    const p0 = slotPhotos[0];
    if (config.showCaptions && (config.titleText.trim() || p0?.title)) {
      texts.push({
        text: config.titleText.trim() || p0?.title || '',
        x: W / 2,
        y: pad + frameH + bottomExtra * 0.42 + pad * 0.18,
        width: frameW,
        fontSize: Math.round(H * 0.018),
        color: primaryText,
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: serifFont,
        letterSpacing: 2,
      });
    }
    const exifLine = formatCompactExifLine(p0?.exif);
    if (config.showExifLine && exifLine) {
      texts.push({
        text: exifLine,
        x: W / 2,
        y: pad + frameH + bottomExtra * 0.68 + pad * 0.24,
        width: frameW,
        fontSize: Math.round(H * 0.012),
        color: mutedText,
        fontWeight: 400,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: monoFont,
        letterSpacing: 0.8,
      });
    }
  } else if (config.variant === 'film-35mm' || config.variant === 'film-120') {
    const cols = config.variant === 'film-35mm' ? 3 : 2;
    const rows = 2;
    const headerBand = Math.round(H * 0.065);
    const stripGapY = Math.max(gap, Math.round(H * 0.08));
    const stripH = (innerH - headerBand - stripGapY * (rows - 1)) / rows;
    const perfBand = Math.round(stripH * 0.14);
    const frameH = stripH - perfBand * 2;
    const frameW = (innerW - gap * (cols - 1)) / cols;

    texts.push({
      text: config.filmStockLabel || 'KODAK TRI-X 400 · CONTACT SHEET',
      x: pad,
      y: pad + headerBand * 0.35,
      width: innerW,
      fontSize: Math.round(H * 0.018),
      color: '#F59E0B',
      fontWeight: 700,
      fontStyle: 'normal',
      textAlign: 'left',
      fontFamily: monoFont,
      letterSpacing: 2,
    });

    for (let r = 0; r < rows; r++) {
      const stripY = pad + headerBand + r * (stripH + stripGapY);
      // Sprocket holes along top & bottom of each film strip
      const holeCount = cols * 8;
      const holeStep = innerW / holeCount;
      const holeW = Math.max(10, holeStep * 0.48);
      const holeH = Math.max(8, perfBand * 0.48);
      for (let h = 0; h < holeCount; h++) {
        const hx = pad + h * holeStep + holeStep * 0.5;
        shapes.push({
          shapeKind: 'rect',
          x: hx,
          y: stripY + perfBand * 0.45,
          width: holeW,
          height: holeH,
          fillColor: '#1E2128',
          strokeColor: 'rgba(255,255,255,0.08)',
          strokeWidth: 1,
        });
        shapes.push({
          shapeKind: 'rect',
          x: hx,
          y: stripY + stripH - perfBand * 0.45,
          width: holeW,
          height: holeH,
          fillColor: '#1E2128',
          strokeColor: 'rgba(255,255,255,0.08)',
          strokeWidth: 1,
        });
      }

      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const fx = pad + c * (frameW + gap);
        const fy = stripY + perfBand;
        const frameNum = `${String(idx + 1).padStart(2, '0')}A`;
        const isPick =
          config.showFilmPickMarks && slotPhotos[idx]?.cullFlag === 'pick';
        slots.push({
          slotIndex: idx,
          x: fx,
          y: fy,
          width: frameW,
          height: frameH,
          frameCode: frameNum,
          isFilmPickHighlight: isPick,
        });

        texts.push({
          text: `${frameNum}  →`,
          x: fx + 8,
          y: stripY + stripH - perfBand * 0.14,
          width: frameW,
          fontSize: Math.round(H * 0.012),
          color: '#F59E0B',
          fontWeight: 700,
          fontStyle: 'normal',
          textAlign: 'left',
          fontFamily: monoFont,
          letterSpacing: 1,
        });

        if (isPick) {
          // Classic red grease-pencil loop around picked frame
          shapes.push({
            shapeKind: 'rect',
            x: fx + frameW / 2,
            y: fy + frameH / 2,
            width: frameW + 14,
            height: frameH + 14,
            fillColor: 'transparent',
            strokeColor: '#EF4444',
            strokeWidth: 6,
          });
        }
      }
    }
  } else {
    // 'exhibition-monograph'
    const matteTop = pad * 1.15;
    const footerSpace = Math.max(pad * 1.4, H * 0.22);
    const frameW = W - pad * 2;
    const frameH = H - matteTop - footerSpace;
    slots.push({ slotIndex: 0, x: pad, y: matteTop, width: frameW, height: frameH });

    if (config.showFrameRule) {
      shapes.push({
        shapeKind: 'rect',
        x: pad + frameW / 2,
        y: matteTop + frameH / 2,
        width: frameW + 8,
        height: frameH + 8,
        fillColor: 'transparent',
        strokeColor: ruleColor,
        strokeWidth: 2,
      });
    }

    const baseTextY = matteTop + frameH + footerSpace * 0.34;
    if (config.showCaptions) {
      texts.push({
        text: config.titleText.trim() || slotPhotos[0]?.title || 'EXHIBITION PLATE 01',
        x: W / 2,
        y: baseTextY,
        width: frameW,
        fontSize: Math.round(H * 0.023),
        color: primaryText,
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: serifFont,
        letterSpacing: 4,
      });
      if (config.subtitleText.trim()) {
        texts.push({
          text: config.subtitleText.trim(),
          x: W / 2,
          y: baseTextY + Math.round(H * 0.036),
          width: frameW,
          fontSize: Math.round(H * 0.014),
          color: mutedText,
          fontWeight: 400,
          fontStyle: 'italic',
          textAlign: 'center',
          fontFamily: serifFont,
          letterSpacing: 1,
        });
      }
    }
    const exifLine = formatCompactExifLine(slotPhotos[0]?.exif);
    if (config.showExifLine && exifLine) {
      texts.push({
        text: exifLine,
        x: W / 2,
        y: baseTextY + Math.round(H * 0.072),
        width: frameW,
        fontSize: Math.round(H * 0.0115),
        color: mutedText,
        fontWeight: 400,
        fontStyle: 'normal',
        textAlign: 'center',
        fontFamily: monoFont,
        letterSpacing: 1,
      });
    }
  }

  return {
    canvasWidth: W,
    canvasHeight: H,
    backgroundColor: config.backgroundColor,
    slots,
    shapes,
    texts,
  };
}

/**
 * Computes cover/contain fitted layer dimensions for an image placed inside a slot.
 */
export function computeSlotImageTransform(
  slot: ComputedSlotRect,
  imgW: number,
  imgH: number,
  fitMode: 'cover' | 'contain',
  panX = 0,
  panY = 0
): { drawX: number; drawY: number; drawW: number; drawH: number } {
  const sw = Math.max(1, imgW);
  const sh = Math.max(1, imgH);
  const scale =
    fitMode === 'cover'
      ? Math.max(slot.width / sw, slot.height / sh)
      : Math.min(slot.width / sw, slot.height / sh);
  const drawW = sw * scale;
  const drawH = sh * scale;
  const overflowX = Math.max(0, drawW - slot.width);
  const overflowY = Math.max(0, drawH - slot.height);
  const drawX = slot.x + (slot.width - drawW) / 2 + panX * (overflowX * 0.5);
  const drawY = slot.y + (slot.height - drawH) / 2 + panY * (overflowY * 0.5);
  return { drawX, drawY, drawW, drawH };
}

/**
 * Converts a PhotoLayoutSpec directly into a multi-layer LiteCanvas ProjectState
 * (ImageLayers + ShapeLayers + TextLayers) so users can continue moving/scaling
 * individual photos, frames, and typography inside the main editor canvas.
 */
export function buildProjectStateFromLayout(options: {
  projectName: string;
  spec: PhotoLayoutSpec;
  slotAssets: Array<{
    photo: LayoutSourcePhoto;
    renderedSrc: string;
    width: number;
    height: number;
    adjustment: LayoutSlotAdjustment;
  } | null>;
}): { state: ProjectState; primaryLayerId: string | null } {
  const { projectName, spec, slotAssets } = options;
  const assets: Record<string, AssetRecord> = {};
  const layers: Layer[] = [];
  let primaryLayerId: string | null = null;

  // 1. Place photo ImageLayers positioned into each computed slot
  spec.slots.forEach((slot, idx) => {
    const entry = slotAssets[idx];
    if (!entry) return;
    const assetId = createId('asset');
    const layerId = createId('layer');
    assets[assetId] = {
      id: assetId,
      name: entry.photo.title,
      src: entry.renderedSrc,
      naturalWidth: entry.width,
      naturalHeight: entry.height,
      exif: entry.photo.exif,
    };

    // Fit cleanly inside slot (for cover mode, match slot aspect or fit width/height)
    const { drawW, drawH, drawX, drawY } = computeSlotImageTransform(
      slot,
      entry.width,
      entry.height,
      entry.adjustment.fitMode,
      entry.adjustment.panX,
      entry.adjustment.panY
    );

    const imgLayer: ImageLayer = {
      id: layerId,
      type: 'image',
      name: `联画槽位 ${idx + 1} · ${entry.photo.title}`,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      assetId,
      transform: {
        x: Math.round(drawX + drawW / 2),
        y: Math.round(drawY + drawH / 2),
        width: Math.round(drawW),
        height: Math.round(drawH),
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        flipH: false,
        flipV: false,
      },
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
      hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
      masks: [],
      geometry: cloneGeometry(),
      retouchStrokes: [],
      rating: 0,
      filter: { presetId: null, intensity: 100 },
      filmLab: createDefaultFilmLabConfig(),
    };

    if (!primaryLayerId) primaryLayerId = layerId;
    layers.push(imgLayer);

    if (slot.badgeText) {
      const badgeLayer: TextLayer = {
        id: createId('layer'),
        type: 'text',
        name: `标注 · ${slot.badgeText}`,
        visible: true,
        locked: false,
        opacity: 0.92,
        blendMode: 'normal',
        text: slot.badgeText,
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: Math.max(20, Math.round(spec.canvasHeight * 0.015)),
        color: '#FFFFFF',
        fontWeight: 700,
        fontStyle: 'normal',
        textAlign: 'left',
        letterSpacing: 1,
        lineHeight: 1.2,
        transform: {
          x: Math.round(slot.x + 160),
          y: Math.round(slot.y + 36),
          width: 280,
          height: 44,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          flipH: false,
          flipV: false,
        },
      };
      layers.push(badgeLayer);
    }
  });

  // 2. Add ShapeLayers for gallery frames, divider rules, or film perforations
  spec.shapes.forEach((sh, idx) => {
    const shapeLayer: ShapeLayer = {
      id: createId('layer'),
      type: 'shape',
      name: `画框装饰 ${idx + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      shapeKind: sh.shapeKind,
      fillColor: sh.fillColor,
      strokeColor: sh.strokeColor,
      strokeWidth: sh.strokeWidth,
      transform: {
        x: Math.round(sh.x),
        y: Math.round(sh.y),
        width: Math.max(4, Math.round(sh.width)),
        height: Math.max(2, Math.round(sh.height)),
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        flipH: false,
        flipV: false,
      },
    };
    layers.push(shapeLayer);
  });

  // 3. Add TextLayers for titles, subtitles, EXIF plaques, film codes
  spec.texts.forEach((tx, idx) => {
    const centerOffset =
      tx.textAlign === 'left'
        ? tx.width / 2
        : tx.textAlign === 'right'
          ? -tx.width / 2
          : 0;
    const textLayer: TextLayer = {
      id: createId('layer'),
      type: 'text',
      name: `排版文字 ${idx + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      text: tx.text,
      fontFamily: tx.fontFamily,
      fontSize: tx.fontSize,
      color: tx.color,
      fontWeight: tx.fontWeight,
      fontStyle: tx.fontStyle,
      textAlign: tx.textAlign,
      letterSpacing: tx.letterSpacing,
      lineHeight: 1.25,
      transform: {
        x: Math.round(tx.x + centerOffset),
        y: Math.round(tx.y),
        width: Math.max(120, Math.round(tx.width)),
        height: Math.max(36, Math.round(tx.fontSize * 1.4)),
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        flipH: false,
        flipV: false,
      },
    };
    layers.push(textLayer);
  });

  const isPureWhite = spec.backgroundColor.toUpperCase() === '#FFFFFF';
  const isPureBlack = spec.backgroundColor.toUpperCase() === '#000000';
  const bgValue = isPureWhite
    ? 'white'
    : isPureBlack
      ? 'black'
      : (spec.backgroundColor as unknown as ProjectState['project']['background']);

  const state: ProjectState = {
    project: {
      version: '1.1',
      id: createId('proj'),
      name: projectName,
      width: spec.canvasWidth,
      height: spec.canvasHeight,
      dpi: 300,
      background: bgValue,
      updatedAt: Date.now(),
    },
    layers,
    assets,
  };

  return { state, primaryLayerId };
}
