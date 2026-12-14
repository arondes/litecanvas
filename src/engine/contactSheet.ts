import { parseExifTimestampMs } from './photoStats';
import { mmToPdfPoints } from './pdfWriter';
import type { ColorLabel, CullFlag, ExifMetadata, PhotoRating } from '../types/editor';

export type ContactPaperPresetId =
  | 'a4-portrait'
  | 'a4-landscape'
  | 'a3-portrait'
  | 'a3-landscape'
  | 'letter-portrait'
  | 'letter-landscape'
  | 'portfolio-4x5'
  | 'custom';

export interface ContactPaperPreset {
  id: ContactPaperPresetId;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const CONTACT_PAPER_PRESETS: ContactPaperPreset[] = [
  { id: 'a4-portrait', label: 'A4 竖版 (210×297 mm)', widthMm: 210, heightMm: 297 },
  { id: 'a4-landscape', label: 'A4 横版 (297×210 mm)', widthMm: 297, heightMm: 210 },
  { id: 'a3-portrait', label: 'A3 竖版 (297×420 mm)', widthMm: 297, heightMm: 420 },
  { id: 'a3-landscape', label: 'A3 横版 (420×297 mm)', widthMm: 420, heightMm: 297 },
  { id: 'letter-portrait', label: 'Letter 竖版 (216×279 mm)', widthMm: 215.9, heightMm: 279.4 },
  { id: 'letter-landscape', label: 'Letter 横版 (279×216 mm)', widthMm: 279.4, heightMm: 215.9 },
  { id: 'portfolio-4x5', label: '4:5 画册索引 (240×300 mm)', widthMm: 240, heightMm: 300 },
  { id: 'custom', label: '自定义纸张尺寸', widthMm: 240, heightMm: 320 },
];

export type ContactPaperTheme = 'white' | 'warm-paper' | 'dark-charcoal' | 'darkroom-black';

export interface ContactSheetItem {
  id: string;
  fileName: string;
  title: string;
  thumbnailSrc: string;
  width: number;
  height: number;
  rating: PhotoRating;
  colorLabel: ColorLabel;
  cullFlag: CullFlag;
  dateTimeOriginal?: string;
  exif?: ExifMetadata;
  sourceType: 'workspace' | 'folder';
}

export interface ContactSheetConfig {
  paperId: ContactPaperPresetId;
  customWidthMm: number;
  customHeightMm: number;
  dpi: number;
  cols: number;
  rows: number;
  marginPx: number;
  gapX: number;
  gapY: number;
  paperTheme: ContactPaperTheme;
  title: string;
  subtitle: string;
  showHeader: boolean;
  showPageNumbers: boolean;
  showFilename: boolean;
  showCaptureTime: boolean;
  showRating: boolean;
  showColorLabel: boolean;
  showCullBadge: boolean;
  showExifLine: boolean;
  fitMode: 'contain' | 'cover';
  groupByDate: boolean;
}

export interface ContactSheetFilter {
  minRating: PhotoRating;
  colorLabel: ColorLabel | 'all';
  cullFilter: 'all' | 'active' | 'pick' | 'reject';
}

export interface ContactSheetDimensions {
  pixelWidth: number;
  pixelHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

export interface ContactCellRect {
  x: number;
  y: number;
  width: number;
  height: number;
  imageRect: { x: number; y: number; width: number; height: number };
  metaRect: { x: number; y: number; width: number; height: number };
}

export interface ContactSheetPagePlan {
  pageNumber: number;
  totalPages: number;
  groupTitle?: string;
  cells: Array<{
    item: ContactSheetItem;
    rect: ContactCellRect;
  }>;
}

export const COLOR_LABEL_META: Record<
  ColorLabel,
  { label: string; hex: string; ringClass: string }
> = {
  none: { label: '无色标', hex: 'transparent', ringClass: 'border-white/20' },
  red: { label: '红色', hex: '#EF4444', ringClass: 'border-red-400' },
  yellow: { label: '黄色', hex: '#F59E0B', ringClass: 'border-amber-400' },
  green: { label: '绿色', hex: '#10B981', ringClass: 'border-emerald-400' },
  blue: { label: '蓝色', hex: '#3B82F6', ringClass: 'border-blue-400' },
  purple: { label: '紫色', hex: '#A855F7', ringClass: 'border-purple-400' },
};

export function createDefaultContactSheetConfig(): ContactSheetConfig {
  return {
    paperId: 'a4-portrait',
    customWidthMm: 240,
    customHeightMm: 320,
    dpi: 150,
    cols: 3,
    rows: 3,
    marginPx: 72,
    gapX: 28,
    gapY: 34,
    paperTheme: 'white',
    title: 'LiteCanvas 摄影联系表',
    subtitle: '',
    showHeader: true,
    showPageNumbers: true,
    showFilename: true,
    showCaptureTime: true,
    showRating: true,
    showColorLabel: true,
    showCullBadge: true,
    showExifLine: false,
    fitMode: 'contain',
    groupByDate: false,
  };
}

export function resolveContactSheetDimensions(
  config: Pick<ContactSheetConfig, 'paperId' | 'customWidthMm' | 'customHeightMm' | 'dpi'>
): ContactSheetDimensions {
  const preset =
    CONTACT_PAPER_PRESETS.find((p) => p.id === config.paperId) ?? CONTACT_PAPER_PRESETS[0];
  const wMm = Math.max(
    60,
    Math.min(1200, config.paperId === 'custom' ? config.customWidthMm : preset.widthMm)
  );
  const hMm = Math.max(
    60,
    Math.min(1200, config.paperId === 'custom' ? config.customHeightMm : preset.heightMm)
  );
  const safeDpi = Math.max(72, Math.min(300, Math.round(config.dpi || 150)));
  const pixelWidth = Math.max(480, Math.round((wMm / 25.4) * safeDpi));
  const pixelHeight = Math.max(480, Math.round((hMm / 25.4) * safeDpi));
  return {
    pixelWidth,
    pixelHeight,
    pageWidthPt: mmToPdfPoints(wMm),
    pageHeightPt: mmToPdfPoints(hMm),
  };
}

export function extractCaptureDateGroupKey(dateTimeOriginal?: string): string {
  const ts = parseExifTimestampMs(dateTimeOriginal);
  if (ts !== null) {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  const match = dateTimeOriginal?.match(/(\d{4})[:\-/](\d{1,2})[:\-/](\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }
  return '未记录拍摄时间';
}

export function filterAndGroupContactItems<T extends ContactSheetItem>(
  items: ReadonlyArray<T>,
  filter: ContactSheetFilter,
  groupByDate: boolean
): Array<{ groupKey: string; items: T[] }> {
  const filtered = items.filter((item) => {
    if (item.rating < filter.minRating) return false;
    if (filter.colorLabel !== 'all' && item.colorLabel !== filter.colorLabel) {
      return false;
    }
    if (filter.cullFilter === 'pick' && item.cullFlag !== 'pick') return false;
    if (filter.cullFilter === 'reject' && item.cullFlag !== 'reject') return false;
    if (filter.cullFilter === 'active' && item.cullFlag === 'reject') return false;
    return true;
  });

  if (!groupByDate) {
    return filtered.length > 0 ? [{ groupKey: '', items: filtered }] : [];
  }

  const sorted = [...filtered].sort((a, b) => {
    const ta = parseExifTimestampMs(a.dateTimeOriginal) ?? Number.MAX_SAFE_INTEGER;
    const tb = parseExifTimestampMs(b.dateTimeOriginal) ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.fileName.localeCompare(b.fileName, 'zh-CN');
  });

  const groups = new Map<string, T[]>();
  for (const item of sorted) {
    const key = extractCaptureDateGroupKey(item.dateTimeOriginal);
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups.entries()).map(([groupKey, groupItems]) => ({
    groupKey,
    items: groupItems,
  }));
}

export function computeGridCellRects(
  pageW: number,
  pageH: number,
  config: Pick<
    ContactSheetConfig,
    | 'cols'
    | 'rows'
    | 'marginPx'
    | 'gapX'
    | 'gapY'
    | 'showHeader'
    | 'showPageNumbers'
    | 'showFilename'
    | 'showCaptureTime'
    | 'showRating'
    | 'showExifLine'
  >,
  hasGroupHeader: boolean
): ContactCellRect[] {
  const cols = Math.max(1, Math.min(10, Math.round(config.cols)));
  const rows = Math.max(1, Math.min(10, Math.round(config.rows)));
  const margin = Math.max(12, Math.min(Math.floor(Math.min(pageW, pageH) * 0.25), config.marginPx));
  const gapX = Math.max(0, Math.min(120, config.gapX));
  const gapY = Math.max(0, Math.min(120, config.gapY));

  const headerBand = config.showHeader ? Math.round(Math.max(54, pageH * 0.065)) : 0;
  const groupBand = hasGroupHeader ? Math.round(Math.max(26, pageH * 0.028)) : 0;
  const footerBand = config.showPageNumbers ? Math.round(Math.max(36, pageH * 0.036)) : 0;

  const contentX = margin;
  const contentY = margin + headerBand + groupBand;
  const contentW = Math.max(120, pageW - margin * 2);
  const contentH = Math.max(120, pageH - contentY - margin - footerBand);

  const cellW = Math.max(24, (contentW - gapX * (cols - 1)) / cols);
  const cellH = Math.max(24, (contentH - gapY * (rows - 1)) / rows);

  const hasCaptionLines =
    config.showFilename ||
    config.showCaptureTime ||
    config.showRating ||
    config.showExifLine;

  const lineCount =
    (config.showFilename ? 1 : 0) +
    (config.showCaptureTime || config.showRating ? 1 : 0) +
    (config.showExifLine ? 1 : 0);

  const metaH = hasCaptionLines
    ? Math.min(cellH * 0.42, Math.max(28, 16 + lineCount * 16))
    : 0;
  const imgH = Math.max(16, cellH - metaH - (metaH > 0 ? 6 : 0));

  const rects: ContactCellRect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = contentX + c * (cellW + gapX);
      const y = contentY + r * (cellH + gapY);
      rects.push({
        x,
        y,
        width: cellW,
        height: cellH,
        imageRect: {
          x,
          y,
          width: cellW,
          height: imgH,
        },
        metaRect: {
          x,
          y: y + imgH + (metaH > 0 ? 6 : 0),
          width: cellW,
          height: metaH,
        },
      });
    }
  }
  return rects;
}

export function computeContactSheetPages(
  items: ReadonlyArray<ContactSheetItem>,
  filter: ContactSheetFilter,
  config: ContactSheetConfig
): ContactSheetPagePlan[] {
  const dims = resolveContactSheetDimensions(config);
  const groups = filterAndGroupContactItems(items, filter, config.groupByDate);
  if (groups.length === 0) return [];

  const perPage = Math.max(1, Math.round(config.cols) * Math.round(config.rows));
  const rawPages: Array<{ groupTitle?: string; chunk: ContactSheetItem[] }> = [];

  for (const grp of groups) {
    for (let i = 0; i < grp.items.length; i += perPage) {
      rawPages.push({
        groupTitle: grp.groupKey || undefined,
        chunk: grp.items.slice(i, i + perPage),
      });
    }
  }

  const totalPages = rawPages.length;
  return rawPages.map((pg, idx) => {
    const rects = computeGridCellRects(
      dims.pixelWidth,
      dims.pixelHeight,
      config,
      Boolean(pg.groupTitle)
    );
    return {
      pageNumber: idx + 1,
      totalPages,
      groupTitle: pg.groupTitle,
      cells: pg.chunk.map((item, cellIdx) => ({
        item,
        rect: rects[cellIdx],
      })),
    };
  });
}
