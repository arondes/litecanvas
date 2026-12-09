export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay';

export type ToolType =
  | 'move'
  | 'crop'
  | 'wb'
  | 'brush'
  | 'eraser'
  | 'linear-mask'
  | 'radial-mask'
  | 'text'
  | 'shape'
  | 'hand';

export type CompareMode = 'off' | 'toggle' | 'side-by-side' | 'split';

export type ShapeKind = 'rect' | 'circle' | 'line' | 'arrow';

export type CanvasBackground = 'white' | 'black' | 'transparent';

export type ColorSpaceProfile = 'sRGB' | 'Adobe RGB' | 'Display P3';

export interface ExifMetadata {
  fileName: string;
  fileFormat: string;
  fileSizeBytes?: number;
  width: number;
  height: number;
  bitDepth: number;
  colorProfile?: string;
  cameraMake?: string;
  cameraModel?: string;
  lensModel?: string;
  dateTimeOriginal?: string;
  iso?: number;
  aperture?: string;
  shutterSpeed?: string;
  focalLength?: string;
  exposureBias?: string;
}

export interface Adjustments {
  brightness: number; // -100 ~ +100
  contrast: number; // -100 ~ +100
  exposure: number; // -5 ~ +5 EV
  highlights: number; // -100 ~ +100
  shadows: number; // -100 ~ +100
  whites: number; // -100 ~ +100
  blacks: number; // -100 ~ +100
  saturation: number; // -100 ~ +100
  vibrance: number; // -100 ~ +100
  temperature: number; // -100 ~ +100
  tint: number; // -100 ~ +100
  clarity: number; // -100 ~ +100
  sharpen: number; // 0 ~ 100
  sharpenRadius: number; // 0.5 ~ 3.0
  sharpenThreshold: number; // 0 ~ 100
  denoiseLuma: number; // 0 ~ 100
  denoiseColor: number; // 0 ~ 100
}

export interface CurvePoint {
  x: number; // 0 ~ 255
  y: number; // 0 ~ 255
}

export interface ToneCurves {
  rgb: CurvePoint[];
  red: CurvePoint[];
  green: CurvePoint[];
  blue: CurvePoint[];
}

export type HslColorKey =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'
  | 'magenta';

export interface HslChannelAdjustment {
  hue: number; // -100 ~ +100
  saturation: number; // -100 ~ +100
  luminance: number; // -100 ~ +100
}

export type HslAdjustments = Record<HslColorKey, HslChannelAdjustment>;

export interface LocalMaskAdjustments {
  exposure: number; // -5 ~ +5
  contrast: number; // -100 ~ +100
  highlights: number; // -100 ~ +100
  shadows: number; // -100 ~ +100
  temperature: number; // -100 ~ +100
  tint: number; // -100 ~ +100
  saturation: number; // -100 ~ +100
  clarity: number; // -100 ~ +100
}

export interface MaskBrushStroke {
  id: string;
  mode: 'add' | 'subtract';
  size: number; // canvas px
  feather: number; // 0 ~ 100
  points: Array<{ x: number; y: number }>; // normalized 0..1 relative to image layer
}

export interface LocalMask {
  id: string;
  name: string;
  type: 'brush' | 'linear' | 'radial';
  visible: boolean;
  inverted: boolean;
  opacity: number; // 0 ~ 1
  feather: number; // 0 ~ 100
  // Normalized (0..1) coordinates for linear gradient
  linear?: { x1: number; y1: number; x2: number; y2: number };
  // Normalized (0..1) coordinates for radial gradient
  radial?: { cx: number; cy: number; rx: number; ry: number };
  // Brush strokes in normalized (0..1) coordinates
  strokes?: MaskBrushStroke[];
  adjustments: LocalMaskAdjustments;
}

export interface FilterConfig {
  presetId: string | null;
  intensity: number; // 0 ~ 100
}

export interface FilterPreset {
  id: string;
  name: string;
  category: '自然' | '复古' | '黑白' | '人像' | '氛围' | '自定义';
  adjustments: Partial<Adjustments>;
  grayscale?: number; // 0..1
  sepia?: number; // 0..1
  grain?: number; // 0..100
  soften?: number; // 0..100
  vignette?: number; // 0..100
  isCustom?: boolean;
}

export interface LayerTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

export interface BaseLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0 ~ 1
  blendMode: BlendMode;
  transform: LayerTransform;
}

export interface ImageLayer extends BaseLayer {
  type: 'image';
  assetId: string;
  adjustments: Adjustments;
  curves?: ToneCurves;
  hsl?: HslAdjustments;
  masks?: LocalMask[];
  filter: FilterConfig;
}

export interface TextLayer extends BaseLayer {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  fontWeight: 400 | 700;
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  letterSpacing: number;
  lineHeight: number;
}

export interface ShapeLayer extends BaseLayer {
  type: 'shape';
  shapeKind: ShapeKind;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
}

export interface PaintStroke {
  id: string;
  mode: 'brush' | 'eraser';
  color: string;
  size: number;
  opacity: number;
  points: Array<{ x: number; y: number }>;
}

export interface PaintLayer extends BaseLayer {
  type: 'paint';
  strokes: PaintStroke[];
}

export type Layer = ImageLayer | TextLayer | ShapeLayer | PaintLayer;

export interface AssetRecord {
  id: string;
  name: string;
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  exif?: ExifMetadata;
}

export interface ProjectMeta {
  version: '1.1' | '1.0';
  id: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  background: CanvasBackground;
  updatedAt: number;
}

export interface ProjectState {
  project: ProjectMeta;
  layers: Layer[];
  assets: Record<string, AssetRecord>;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropAspectRatio =
  | 'free'
  | '1:1'
  | '4:3'
  | '3:2'
  | '16:9'
  | '9:16'
  | '3:4'
  | 'custom';

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  snapshot: ProjectState;
}

export interface BrushSettings {
  color: string;
  size: number;
  opacity: number;
}

export interface ShapeSettings {
  shapeKind: ShapeKind;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
}

export interface SamplePhoto {
  id: string;
  title: string;
  subtitle: string;
  src: string;
  width: number;
  height: number;
  exif: ExifMetadata;
}

export interface RecentFileEntry {
  id: string;
  name: string;
  width: number;
  height: number;
  format: string;
  openedAt: number;
  thumbnailSrc: string;
  isSample?: boolean;
  sampleId?: string;
}

export interface CopiedEditParams {
  adjustments: Adjustments;
  curves?: ToneCurves;
  hsl?: HslAdjustments;
  filter: FilterConfig;
}
