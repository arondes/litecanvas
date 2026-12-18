export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay';

export type ToolType =
  | 'move'
  | 'crop'
  | 'geometry'
  | 'wb'
  | 'picker'
  | 'heal'
  | 'clone'
  | 'blur-brush'
  | 'sharpen-brush'
  | 'linear-mask'
  | 'radial-mask'
  | 'brush'
  | 'eraser'
  | 'text'
  | 'shape'
  | 'hand'
  | 'point-color-picker';

export type GuideOverlayType =
  | 'off'
  | 'thirds'
  | 'golden'
  | 'center'
  | 'horizon'
  | 'vertical';

export type PhotoRating = 0 | 1 | 2 | 3 | 4 | 5;

export type CullFlag = 'unflagged' | 'pick' | 'reject';

export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';

export type PhotoCompareViewMode =
  | 'side-by-side'
  | 'split-ab'
  | 'flicker'
  | 'multi-grid';

export interface FourPointQuad {
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
}

export interface GeometryLineSegment {
  x1: number; // normalized 0..1
  y1: number; // normalized 0..1
  x2: number; // normalized 0..1
  y2: number; // normalized 0..1
}

export type GeometryToolMode =
  | 'overview'
  | 'horizon-line'
  | 'vertical-guides'
  | 'four-point';

export type GeometryGridPreset = 'none' | 'architectural' | 'thirds' | 'fine';

export interface HorizonDetectionResult {
  angleDeg: number;
  confidence: number; // 0..1
  edgeCount: number;
  lineNorm: GeometryLineSegment | null;
}

export interface VerticalDetectionResult {
  vertical: number; // -100..+100
  straighten: number; // -45..+45
  confidence: number; // 0..1
  leftGuide: GeometryLineSegment;
  rightGuide: GeometryLineSegment;
}

export interface GeometryConfig {
  straighten: number; // -45 ~ +45 deg
  vertical: number; // -100 ~ +100
  horizontal: number; // -100 ~ +100
  distortion: number; // -100 ~ +100
  vignette: number; // -100 ~ +100
  chromaticAberration: number; // 0 ~ 100
  autoLensProfile: boolean;
  autoCropCompensate?: boolean; // default true: auto zoom-to-fill transformed bounds
  fourPoint?: FourPointQuad; // normalized 0..1 corner quad for 4-point homography rectification
}

export interface RetouchStroke {
  id: string;
  tool: 'heal' | 'clone' | 'blur' | 'sharpen';
  size: number; // diameter relative to 1000px normalized ref
  feather: number; // 0 ~ 100
  opacity: number; // 0 ~ 1
  sourceOffset?: { dx: number; dy: number }; // normalized offset from target to source
  points: Array<{ x: number; y: number }>; // normalized 0..1 coordinates
}

export interface RetouchSettings {
  size: number; // 6 ~ 120
  feather: number; // 0 ~ 100
  opacity: number; // 0.1 ~ 1.0
  cloneSource: { x: number; y: number } | null; // normalized 0..1
  pickingCloneSource: boolean;
}

export interface ColorSamplePoint {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  luma: number;
  hex: string;
}

export type CompareMode = 'off' | 'toggle' | 'side-by-side' | 'split';

export type ShapeKind = 'rect' | 'circle' | 'line' | 'arrow';

export type CanvasBackground = 'white' | 'black' | 'transparent';

export type ColorSpaceProfile = 'sRGB' | 'Adobe RGB' | 'Display P3';

export interface ExifGpsMetadata {
  latitude: number; // decimal degrees (+N, -S)
  longitude: number; // decimal degrees (+E, -W)
  altitudeMeters?: number;
  formatted: string; // e.g. "62.1018° N, 7.1142° E"
}

export type RawDecodeEngine =
  | 'libraw-native'
  | 'dcraw-emu'
  | 'libraw'
  | 'libraw-wasm'
  | 'dcraw'
  | 'embedded-preview'
  | 'web';

export type RawPipelineStage = 'embedded-preview' | 'working-proxy' | 'full';

export type RawWbPreset =
  | 'as-shot'
  | 'auto'
  | 'daylight'
  | 'cloudy'
  | 'tungsten'
  | 'fluorescent';

export type RawDemosaicMethod = 'ahd' | 'dcb' | 'dht' | 'linear';

export interface RawDevelopConfig {
  highlightRecovery: number; // 0 ~ 100 (0 = off, >0 maps to LibRaw highlight rebuild + high-precision recovery)
  blackPoint: number; // -50 ~ +50
  whitePoint: number; // -50 ~ +50
  wbPreset: RawWbPreset;
  demosaic: RawDemosaicMethod;
  neutralBaseline: boolean; // true = noAutoBright linear neutral baseline
}

export interface RawExifParameters {
  rawFormat?: string; // e.g. 'NEF', 'ARW', 'CR2', 'CR3', 'DNG', 'RAF'
  decodeEngine?: RawDecodeEngine;
  rawStage?: RawPipelineStage;
  decodeWarning?: string;
  sensorWidth?: number;
  sensorHeight?: number;
  effectiveWidth?: number;
  effectiveHeight?: number;
  cfaPattern?: string; // e.g. 'RGGB', 'BGGR'
  bitsPerSample?: number;
  compression?: string;
  whiteBalanceMode?: string;
  asShotNeutral?: string;
  cameraMultipliers?: string;
  daylightMultipliers?: string;
  blackLevel?: string;
  whiteLevel?: string;
  dngVersion?: string;
  colorSpace?: string;
  meteringMode?: string;
  exposureProgram?: string;
}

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
  focalLengthIn35mm?: string;
  exposureBias?: string;
  gps?: ExifGpsMetadata;
  rawParams?: RawExifParameters;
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
  texture: number; // -100 ~ +100
  dehaze: number; // -100 ~ +100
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

export interface ColorWheelGrade {
  hue: number; // 0 ~ 360 deg
  saturation: number; // 0 ~ 100
  luminance: number; // -100 ~ +100
}

export interface ColorGradingConfig {
  shadows: ColorWheelGrade;
  midtones: ColorWheelGrade;
  highlights: ColorWheelGrade;
  blending: number; // 0 ~ 100 (default 50)
  balance: number; // -100 ~ +100 (default 0)
}

export interface PointColorSwatch {
  id: string;
  name?: string;
  sampleHex: string;
  sampleRgb: [number, number, number];
  targetHue: number; // 0 ~ 360
  targetSat: number; // 0 ~ 1
  targetLum: number; // 0 ~ 1
  range: number; // 5 ~ 100 (default 45)
  hueShift: number; // -100 ~ +100
  satShift: number; // -100 ~ +100
  lumShift: number; // -100 ~ +100
  enabled: boolean;
}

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
  colorGrading?: ColorGradingConfig;
  pointColors?: PointColorSwatch[];
  masks?: LocalMask[];
  geometry?: GeometryConfig;
  retouchStrokes?: RetouchStroke[];
  rating?: PhotoRating;
  filter: FilterConfig;
  filmLab?: FilmLabConfig;
  rawDevelop?: RawDevelopConfig;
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
  rawStage?: RawPipelineStage;
  sourceFilePath?: string;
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
  cullFlag?: CullFlag;
  colorLabel?: ColorLabel;
}

export interface ProjectState {
  project: ProjectMeta;
  layers: Layer[];
  assets: Record<string, AssetRecord>;
  stackDocument?: StackDocumentMetadata;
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

export type HistoryActionType =
  | 'open_image'
  | 'new_canvas'
  | 'open_project'
  | 'crop_canvas'
  | 'rotate_canvas'
  | 'flip_canvas'
  | 'resize_project'
  | 'auto_enhance'
  | 'auto_brightness'
  | 'auto_exposure'
  | 'auto_contrast'
  | 'auto_highlights_shadows'
  | 'auto_saturation'
  | 'auto_white_balance'
  | 'auto_sharpen'
  | 'restore_pre_auto'
  | 'adjust_exposure'
  | 'adjust_color'
  | 'adjust_detail'
  | 'adjust_raw_develop'
  | 'adjust_curve'
  | 'adjust_hsl'
  | 'adjust_color_grading'
  | 'adjust_point_color'
  | 'point_color_eyedropper'
  | 'adjust_geometry'
  | 'auto_straighten'
  | 'auto_vertical_perspective'
  | 'four_point_perspective'
  | 'retouch_stroke'
  | 'apply_snapshot'
  | 'white_balance_eyedropper'
  | 'reset_adjustments'
  | 'paste_params'
  | 'apply_filter'
  | 'clear_filter'
  | 'mask_create'
  | 'mask_update'
  | 'mask_delete'
  | 'mask_brush'
  | 'layer_add'
  | 'layer_update'
  | 'layer_transform'
  | 'layer_reorder'
  | 'layer_duplicate'
  | 'layer_delete'
  | 'paint_stroke'
  | 'stack_create'
  | 'stack_align'
  | 'stack_fuse'
  | 'stack_update'
  | 'film_preset'
  | 'film_effect'
  | 'film_recipe'
  | 'film_reset'
  | 'rating_change'
  | 'cull_flag_change'
  | 'color_label_change'
  | 'generic';

export interface EditState extends ProjectState {
  selectedLayerId?: string | null;
}

export interface HistoryEntry {
  id: string;
  historyId: number;
  actionType: HistoryActionType;
  label: string;
  timestamp: number;
  beforeState: EditState;
  afterState: EditState;
  snapshot: EditState;
  deltaSummary?: string;
}

export interface SerializedHistoryEntry {
  id: string;
  historyId: number;
  actionType: HistoryActionType;
  label: string;
  timestamp: number;
  beforeProject: ProjectMeta;
  beforeLayers: Layer[];
  beforeSelectedLayerId?: string | null;
  beforeStackDocument?: StackDocumentMetadata;
  afterProject: ProjectMeta;
  afterLayers: Layer[];
  afterSelectedLayerId?: string | null;
  afterStackDocument?: StackDocumentMetadata;
  deltaSummary?: string;
}

export interface SerializedHistoryState {
  entries: SerializedHistoryEntry[];
  currentIndex: number;
  maxHistory: number;
}

export interface EditSnapshot {
  id: string;
  name: string;
  createdAt: number;
  summary: string;
  state: EditState;
}

export interface SerializedEditSnapshot {
  id: string;
  name: string;
  createdAt: number;
  summary: string;
  project: ProjectMeta;
  layers: Layer[];
  selectedLayerId?: string | null;
  stackDocument?: StackDocumentMetadata;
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
  filePath?: string;
  exif?: ExifMetadata;
}

export interface PhotoCatalogEntry {
  id: string;
  title: string;
  sourceType: 'workspace' | 'scanned' | 'recent';
  scannedAt: number;
  exif: ExifMetadata;
  folderPath?: string;
  rating?: PhotoRating;
  cullFlag?: CullFlag;
  colorLabel?: ColorLabel;
  thumbnailSrc?: string;
  dataUrl?: string;
}

export interface CopiedEditParams {
  adjustments: Adjustments;
  curves?: ToneCurves;
  hsl?: HslAdjustments;
  colorGrading?: ColorGradingConfig;
  pointColors?: PointColorSwatch[];
  geometry?: GeometryConfig;
  filter: FilterConfig;
  filmLab?: FilmLabConfig;
  rawDevelop?: RawDevelopConfig;
}

export type AutoWbStrategy = 'auto' | 'gray-world' | 'white-patch';

export type AutoEnhanceAction =
  | 'all'
  | 'brightness'
  | 'exposure'
  | 'contrast'
  | 'highlightsShadows'
  | 'saturation'
  | 'whiteBalance'
  | 'sharpen';

export interface ImageStats {
  pixelCount: number;
  isRaw: boolean;
  lumaHist: Uint32Array;
  meanLuma: number;
  medianLuma: number;
  p01: number;
  p05: number;
  p95: number;
  p99: number;
  highlightClipRatio: number;
  shadowClipRatio: number;
  meanR: number;
  meanG: number;
  meanB: number;
  whitePatchR: number;
  whitePatchG: number;
  whitePatchB: number;
  whitePatchCount: number;
  meanSat: number;
  highSatRatio: number;
  edgeEnergy: number;
  noiseEstimate: number;
}

export interface AutoAdjustResult {
  exposure: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  saturation: number;
  vibrance: number;
  temperature: number;
  tint: number;
  clarity: number;
  sharpen: number;
  sharpenRadius: number;
  sharpenThreshold: number;
}

/* ---------------- Stack Studio Types (Traditional CV, Non-AI) ---------------- */

export type StackMode = 'focus' | 'hdr' | 'denoise' | 'blend';

export type StackTransformModel =
  | 'auto'
  | 'translation'
  | 'similarity'
  | 'affine'
  | 'homography';

export type StackFeatureDetector = 'orb' | 'akaze' | 'sift';

export type StackCropMode = 'auto_common' | 'max_bounds' | 'manual';

export type AlignmentFailureCode =
  | 'too_few_features'
  | 'low_overlap'
  | 'scene_mismatch'
  | 'unstable_transform'
  | 'excessive_motion'
  | 'size_mismatch'
  | 'decode_error';

export interface Matrix3x3Tuple {
  // Row-major 3x3 homography/affine mapping reference (x,y,1) -> source (sx,sy,1)
  // Using inverse warp matrix (ref -> src) makes bilinear sampling exact and lossless
  m: [number, number, number, number, number, number, number, number, number];
}

export interface StackAlignmentReport {
  success: boolean;
  isReference: boolean;
  matchCount: number;
  inlierCount: number;
  inlierRatio: number; // 0..1
  reprojectionError: number; // px
  overlapRatio: number; // 0..1
  confidence: number; // 0..1
  transformType: Exclude<StackTransformModel, 'auto'>;
  estimatedShiftPx: { dx: number; dy: number };
  estimatedRotationDeg: number;
  estimatedScale: number;
  eccRefined: boolean;
  failureCode?: AlignmentFailureCode;
  failureMessage?: string;
}

export interface FocusFusionParams {
  preset: 'simple' | 'standard' | 'detail';
  sharpnessRadius: number; // 1 ~ 5
  blendSmoothness: number; // 0 ~ 100
  detailPriority: number; // 0 ~ 100
  haloSuppression: boolean;
  protectBackground: boolean;
}

export interface HdrFusionParams {
  strength: number; // 0 ~ 100
  highlightProtection: number; // 0 ~ 100
  shadowLift: number; // 0 ~ 100
  ghostRemoval: boolean;
  ghostSensitivity: number; // 10 ~ 90
  toneBalance: number; // -50 ~ +50
}

export interface DenoiseFusionParams {
  method: 'mean' | 'median' | 'sigma_clip';
  sigmaThreshold: number; // 1.2 ~ 3.5
  detailProtection: number; // 0 ~ 100
  ghostProtection: boolean;
}

export interface PixelBlendParams {
  blendMethod: 'max' | 'average' | 'screen';
  opacity: number; // 0 ~ 1
}

export interface StackSourceFrameMeta {
  assetId: string;
  name: string;
  width: number;
  height: number;
  included: boolean;
  sharpnessScore: number;
  featureCount: number;
  exposureMean: number;
  evEstimate: number;
  inverseMatrix: Matrix3x3Tuple['m'];
  alignment: StackAlignmentReport;
}

export interface StackSequenceAnalysis {
  frameCount: number;
  recommendedReferenceIndex: number;
  sizeConsistent: boolean;
  hasExposureSpread: boolean;
  evRange: number;
  hasMotionRisk: boolean;
  recommendedMode: StackMode;
  warnings: string[];
}

export interface StackDocumentMetadata {
  version: '1.0';
  mode: StackMode;
  referenceAssetId: string;
  targetLayerId: string;
  resultAssetId: string;
  autoAlign: boolean;
  detector: StackFeatureDetector;
  transformModel: StackTransformModel;
  eccRefine: boolean;
  cropMode: StackCropMode;
  cropRect: CropRect;
  sourceFrames: StackSourceFrameMeta[];
  focusParams: FocusFusionParams;
  hdrParams: HdrFusionParams;
  denoiseParams: DenoiseFusionParams;
  blendParams: PixelBlendParams;
  sequenceAnalysis: StackSequenceAnalysis;
  createdAt: number;
  updatedAt: number;
}

/* ---------------- Film Lab Types (Non-AI Film Simulation & Effects) ---------------- */

export type FilmEraId =
  | '1930-40'
  | '1950-60'
  | '1960'
  | '1970'
  | '1980'
  | '1990'
  | '2000'
  | 'timeless';

export type FilmPresetCategory = 'color' | 'bw' | 'vintage';

export type FilmCategoryFilter = 'all' | 'color' | 'bw' | 'vintage' | 'recipes';

export type FilmGrainSize = 'fine' | 'medium' | 'coarse';

export type FilmLightLeakColorPreset = 'red' | 'orange' | 'yellow' | 'custom';

export type FilmScratchOrientation = 'vertical' | 'horizontal' | 'diagonal';

export interface FilmColorChannelResponse {
  curves: {
    rgb: CurvePoint[];
    r: CurvePoint[];
    g: CurvePoint[];
    b: CurvePoint[];
  };
  // Row-major 3x3 color transform matrix
  colorMatrix: [number, number, number, number, number, number, number, number, number];
  saturation: number; // -1..1
  warmth: number; // -1..1
  tint: number; // -1..1
  shadowTint: [number, number, number]; // RGB additive bias in shadows
  highlightTint: [number, number, number]; // RGB additive bias in highlights
  contrastBoost: number; // -0.5..0.5
  blackLift: number; // 0..35
  isMonochrome: boolean;
  monoWeights?: [number, number, number];
}

export interface FilmSimulationPreset {
  id: string;
  name: string;
  eraId: FilmEraId;
  eraLabel: string;
  category: FilmPresetCategory;
  badgeLabel: string;
  description: string;
  response: FilmColorChannelResponse;
}

export interface FilmVignetteConfig {
  enabled: boolean;
  intensity: number; // 0..100
  range: number; // 10..100
  feather: number; // 5..100
  roundness: number; // -100..100
  cx: number; // 0..1
  cy: number; // 0..1
}

export interface FilmLightLeakConfig {
  enabled: boolean;
  intensity: number; // 0..100
  colorPreset: FilmLightLeakColorPreset;
  customColor: string;
  x: number; // 0..1
  y: number; // 0..1
  size: number; // 10..100
  angle: number; // -180..180
  feather: number; // 10..100
}

export interface FilmGrainConfig {
  enabled: boolean;
  intensity: number; // 0..100
  size: FilmGrainSize;
  roughness: number; // 0..100
  colorAmount: number; // 0..100
  highlightWeight: number; // 0..100
}

export interface FilmScratchesConfig {
  enabled: boolean;
  density: number; // 0..100
  length: number; // 10..100
  width: number; // 10..100
  opacity: number; // 0..100
  orientation: FilmScratchOrientation;
  agingTraces?: boolean; // 随机做旧磨损与折痕
  agingIntensity?: number; // 0..100 做旧痕迹强度
}

export interface FilmDustConfig {
  enabled: boolean;
  count: number; // 0..100
  size: number; // 10..100
  opacity: number; // 0..100
  clusterDensity: number; // 0..100
}

export interface FilmFadeConfig {
  enabled: boolean;
  blackLift: number; // 0..100
  highlightRollOff: number; // 0..100
  saturationAttenuation: number; // 0..100
  shadowTintColor: string;
  shadowTintStrength: number; // 0..100
  highlightTintColor: string;
  highlightTintStrength: number; // 0..100
}

export interface FilmHalationConfig {
  enabled: boolean;
  intensity: number; // 0..100
  radius: number; // 5..100
  threshold: number; // 40..98
  color: string;
}

export interface FilmBloomConfig {
  enabled: boolean;
  intensity: number; // 0..100
  radius: number; // 5..100
  highlightRatio: number; // 0..100
  detailRetention: number; // 0..100
}

export type FilmFrameStyle =
  | 'none'
  | 'instant_white'
  | 'instant_black'
  | 'film_sprocket_135'
  | 'vintage_worn'
  | 'cinema_wide'
  | 'clean_minimal'
  | 'rounded_warm';

export interface FilmFrameConfig {
  enabled: boolean;
  style: FilmFrameStyle;
  width: number; // 5..100
  opacity: number; // 0..100
  aging: number; // 0..100
  color?: string;
  seed?: number;
}

export interface FilmEffectsConfig {
  vignette: FilmVignetteConfig;
  lightLeak: FilmLightLeakConfig;
  grain: FilmGrainConfig;
  scratches: FilmScratchesConfig;
  dust: FilmDustConfig;
  fade: FilmFadeConfig;
  halation: FilmHalationConfig;
  bloom: FilmBloomConfig;
  frame?: FilmFrameConfig;
}

export interface FilmLabConfig {
  enabled: boolean;
  presetId: string | null;
  presetIntensity: number; // 0..100
  seed: number;
  effects: FilmEffectsConfig;
}

export interface FilmRecipe {
  id: string;
  name: string;
  description?: string;
  createdAt: number;
  isBuiltin?: boolean;
  config: FilmLabConfig;
}



