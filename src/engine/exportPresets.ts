import type {
  ColorSpaceProfile,
  ExifMetadata,
  ImageLayer,
  ProjectState,
} from '../types/editor';

export type ExportFormatOption =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/tiff';

export interface ExportSettingsSnapshot {
  format: ExportFormatOption;
  quality: number;
  scale: number;
  dpi: number;
  bitDepth: 8 | 16;
  colorSpace: ColorSpaceProfile;
  embedIcc: boolean;
  preserveExif: boolean;
  stripGps: boolean;
  resizeMode: 'scale' | 'dimensions';
  sizeMode?: 'original' | '2x' | 'long-edge' | 'custom';
  maxLongEdgePx?: number;
  customWidth?: number;
  customHeight?: number;
  filenameTemplate?: string;
}

export interface ExportPresetItem {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
  settings: ExportSettingsSnapshot;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettingsSnapshot = {
  format: 'image/jpeg',
  quality: 0.92,
  scale: 1,
  dpi: 300,
  bitDepth: 8,
  colorSpace: 'sRGB',
  embedIcc: true,
  preserveExif: true,
  stripGps: true,
  resizeMode: 'scale',
  filenameTemplate: '{name}',
};

export const BUILTIN_EXPORT_PRESETS: ExportPresetItem[] = [
  {
    id: 'preset_social_jpeg',
    name: '社媒发布 JPEG',
    description: '2048px 长边 · 90% · sRGB · 去除 GPS',
    builtin: true,
    settings: {
      format: 'image/jpeg',
      quality: 0.9,
      scale: 1,
      dpi: 72,
      bitDepth: 8,
      colorSpace: 'sRGB',
      embedIcc: true,
      preserveExif: true,
      stripGps: true,
      resizeMode: 'dimensions',
      maxLongEdgePx: 2048,
      filenameTemplate: '{name}_web',
    },
  },
  {
    id: 'preset_archive_jpeg',
    name: '全尺寸存档 JPEG',
    description: '100% 原寸 · 95% · Display P3 · 保留 EXIF',
    builtin: true,
    settings: {
      format: 'image/jpeg',
      quality: 0.95,
      scale: 1,
      dpi: 300,
      bitDepth: 8,
      colorSpace: 'Display P3',
      embedIcc: true,
      preserveExif: true,
      stripGps: false,
      resizeMode: 'scale',
      filenameTemplate: '{name}',
    },
  },
  {
    id: 'preset_print_tiff16',
    name: '16-bit 容器 TIFF（8-bit 扩展）',
    description: '16-bit TIFF 容器 · Adobe RGB · 300 DPI · 内嵌 ICC',
    builtin: true,
    settings: {
      format: 'image/tiff',
      quality: 1,
      scale: 1,
      dpi: 300,
      bitDepth: 16,
      colorSpace: 'Adobe RGB',
      embedIcc: true,
      preserveExif: true,
      stripGps: true,
      resizeMode: 'scale',
      filenameTemplate: '{name}_print',
    },
  },
  {
    id: 'preset_web_webp',
    name: '轻量网页 WebP',
    description: '1600px 长边 · 84% · 最小体积',
    builtin: true,
    settings: {
      format: 'image/webp',
      quality: 0.84,
      scale: 1,
      dpi: 72,
      bitDepth: 8,
      colorSpace: 'sRGB',
      embedIcc: false,
      preserveExif: false,
      stripGps: true,
      resizeMode: 'dimensions',
      maxLongEdgePx: 1600,
      filenameTemplate: '{name}_webp',
    },
  },
];

const CUSTOM_EXPORT_PRESETS_KEY = 'litecanvas_custom_export_presets_v1';
const LAST_EXPORT_SETTINGS_KEY = 'litecanvas_last_export_settings_v1';

export function loadCustomExportPresets(): ExportPresetItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_EXPORT_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomExportPresets(presets: ExportPresetItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CUSTOM_EXPORT_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLastExportSettings(): ExportSettingsSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_EXPORT_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.format) return null;
    return { ...DEFAULT_EXPORT_SETTINGS, ...parsed };
  } catch {
    return null;
  }
}

export function saveLastExportSettings(settings: ExportSettingsSnapshot): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LAST_EXPORT_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export interface ExifSourceCandidate {
  layerId: string;
  layerName: string;
  visible: boolean;
  assetId: string;
  hasExif: boolean;
  hasGps: boolean;
  summary: string;
  exif?: ExifMetadata;
}

export interface ResolvedExifSource {
  selectedLayerId: string | null;
  selectedLayerName: string | null;
  exif?: ExifMetadata;
  candidates: ExifSourceCandidate[];
}

export function resolveExportExifSource(
  state: ProjectState,
  preferredLayerId?: string | null
): ResolvedExifSource {
  const imageLayers = state.layers.filter(
    (layer): layer is ImageLayer => layer.type === 'image'
  );

  const candidates: ExifSourceCandidate[] = imageLayers.map((layer) => {
    const asset = state.assets[layer.assetId];
    const exif = asset?.exif;
    const cameraParts = [exif?.cameraMake, exif?.cameraModel]
      .filter(Boolean)
      .join(' ');
    const specParts = [exif?.lensModel, exif?.aperture, exif?.shutterSpeed]
      .filter(Boolean)
      .join(' · ');
    const summary =
      [cameraParts, specParts].filter(Boolean).join(' · ') ||
      (exif ? '包含基础拍摄信息' : '无 EXIF 数据');

    return {
      layerId: layer.id,
      layerName: layer.name,
      visible: layer.visible,
      assetId: layer.assetId,
      hasExif: Boolean(exif),
      hasGps: Boolean(exif?.gps),
      summary,
      exif,
    };
  });

  if (candidates.length === 0) {
    return {
      selectedLayerId: null,
      selectedLayerName: null,
      exif: undefined,
      candidates: [],
    };
  }

  const preferred = preferredLayerId
    ? candidates.find((c) => c.layerId === preferredLayerId)
    : undefined;
  const visibleWithExif = candidates.find((c) => c.visible && c.hasExif);
  const firstVisible = candidates.find((c) => c.visible);
  const chosen = preferred ?? visibleWithExif ?? firstVisible ?? candidates[0];

  return {
    selectedLayerId: chosen.layerId,
    selectedLayerName: chosen.layerName,
    exif: chosen.exif,
    candidates,
  };
}

export interface ExportMetadataPolicySummary {
  supportsMetadataContainer: boolean;
  exifStatus: string;
  gpsStatus: string;
  iccStatus: string;
  badges: Array<{ label: string; tone: 'neutral' | 'good' | 'warn' }>;
}

export function summarizeExportMetadataPolicy(
  exif: ExifMetadata | undefined,
  options: {
    format: ExportFormatOption;
    preserveExif: boolean;
    stripGps: boolean;
    embedIcc: boolean;
    colorSpace: ColorSpaceProfile;
  }
): ExportMetadataPolicySummary {
  if (options.format === 'image/webp') {
    return {
      supportsMetadataContainer: false,
      exifStatus: 'WebP 浏览器编码器仅导出像素，不保留 EXIF',
      gpsStatus: '已清除（无 GPS 写入）',
      iccStatus: '浏览器标准 sRGB 输出',
      badges: [
        { label: 'WebP 纯像素', tone: 'neutral' },
        { label: '无隐私位置残留', tone: 'good' },
      ],
    };
  }

  const hasExif = Boolean(exif);
  const hasGps = Boolean(exif?.gps);
  const exifStatus = !hasExif
    ? '源图层未检测到 EXIF 参数'
    : options.preserveExif
      ? `写入相机与拍摄 EXIF（${[exif?.cameraMake, exif?.cameraModel].filter(Boolean).join(' ') || '基础字段'}）`
      : '导出时移除全部 EXIF 元数据';

  const gpsStatus = !hasGps
    ? '源图不含 GPS 位置'
    : !options.preserveExif || options.stripGps
      ? `已脱敏移除 GPS (${exif?.gps?.formatted ?? '经纬度'})`
      : `保留 GPS 坐标 (${exif?.gps?.formatted ?? '经纬度'})`;

  const iccStatus = options.embedIcc
    ? `内嵌 ${options.colorSpace} ICC 配置文件`
    : `未内嵌 ICC（按 ${options.colorSpace} 像素导出）`;

  const badges: ExportMetadataPolicySummary['badges'] = [];
  if (hasExif && options.preserveExif) {
    badges.push({ label: '保留 EXIF', tone: 'good' });
  } else {
    badges.push({ label: '无 EXIF', tone: 'neutral' });
  }
  if (hasGps) {
    badges.push(
      !options.preserveExif || options.stripGps
        ? { label: 'GPS 已剥离', tone: 'good' }
        : { label: '含 GPS 坐标', tone: 'warn' }
    );
  }
  badges.push({
    label: options.embedIcc ? `ICC: ${options.colorSpace}` : '无 ICC',
    tone: options.embedIcc ? 'good' : 'neutral',
  });

  return {
    supportsMetadataContainer: true,
    exifStatus,
    gpsStatus,
    iccStatus,
    badges,
  };
}

export function getExtensionForFormat(format: ExportFormatOption): string {
  switch (format) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/tiff':
      return 'tif';
    default:
      return 'jpg';
  }
}

export function sanitizeExportFilenameStem(
  rawName: string,
  fallback = 'LiteCanvas_导出'
): string {
  const cleaned = String(rawName ?? '')
    .trim()
    .replace(/\.(?:jpe?g|png|webp|bmp|tiff?)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  return cleaned || fallback;
}

export function computeScaledDimensionsForLongEdge(
  width: number,
  height: number,
  maxLongEdgePx: number
): { width: number; height: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const longEdge = Math.max(safeW, safeH);
  const limit = Math.max(64, Math.round(maxLongEdgePx));
  if (longEdge <= limit) {
    return { width: safeW, height: safeH };
  }
  const ratio = limit / longEdge;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

export function formatBatchExportFilename(
  template: string | undefined,
  context: {
    baseName: string;
    index: number;
    format: ExportFormatOption;
    date?: Date;
    usedNames?: Set<string>;
  }
): string {
  const cleanBase =
    context.baseName
      .replace(/\.[a-z0-9]{1,8}$/i, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim() || 'image';
  const ext = getExtensionForFormat(context.format);
  const dt = context.date ?? new Date();
  const dateStr = `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}${String(
    dt.getDate()
  ).padStart(2, '0')}`;
  const indexStr = String(context.index + 1).padStart(3, '0');

  const tpl = (template || '{name}').trim() || '{name}';
  let stem = tpl
    .replace(/\{name\}/gi, cleanBase)
    .replace(/\{index\}/gi, indexStr)
    .replace(/\{date\}/gi, dateStr)
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();

  if (!stem) stem = `${cleanBase}_${indexStr}`;
  let candidate = `${stem}.${ext}`;

  if (context.usedNames) {
    let suffix = 2;
    while (context.usedNames.has(candidate.toLowerCase())) {
      candidate = `${stem}_${suffix}.${ext}`;
      suffix += 1;
    }
    context.usedNames.add(candidate.toLowerCase());
  }

  return candidate;
}
