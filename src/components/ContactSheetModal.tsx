import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Grid3x3,
  ImagePlus,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  COLOR_LABEL_META,
  computeContactSheetPages,
  CONTACT_PAPER_PRESETS,
  ContactPaperPresetId,
  ContactPaperTheme,
  ContactSheetConfig,
  ContactSheetFilter,
  ContactSheetItem,
  ContactSheetPagePlan,
  createDefaultContactSheetConfig,
  resolveContactSheetDimensions,
} from '../engine/contactSheet';
import { LoadedImageCache } from '../engine/canvasRenderer';
import { encodeJpegPagesToPdfBytes, PdfJpegPageInput } from '../engine/pdfWriter';
import { loadLocalImageFile, scanImageFileExifOnly } from '../utils/exif';
import { bitmapToSmallDataUrl, getRegisteredRawBitmap, isRawBitmapUri } from '../utils/rawBitmapCache';
import { triggerFileDownload } from '../utils/storage';
import type { ColorLabel, CullFlag, ExifMetadata, PhotoRating, ProjectState } from '../types/editor';

export interface ContactSheetWorkspaceDoc {
  id: string;
  title: string;
  fileName: string;
  thumbnailSrc: string;
  width: number;
  height: number;
  rating: PhotoRating;
  colorLabel: ColorLabel;
  cullFlag: CullFlag;
  dateTimeOriginal?: string;
  exif?: ExifMetadata;
  state: ProjectState;
}

interface ContactSheetModalProps {
  workspaceDocs: ContactSheetWorkspaceDoc[];
  imageCache: LoadedImageCache;
  onClose: () => void;
  onSetRating: (docId: string, rating: PhotoRating) => void;
  onSetCullFlag: (docId: string, flag: CullFlag) => void;
  onSetColorLabel: (docId: string, label: ColorLabel) => void;
  onOpenDocInEditor: (docId: string) => void;
  onToast: (text: string, tone?: 'info' | 'error') => void;
}

const PAPER_THEME_STYLES: Record<
  ContactPaperTheme,
  {
    label: string;
    bg: string;
    cellBg: string;
    cellBorder: string;
    title: string;
    muted: string;
  }
> = {
  white: {
    label: '纯白相纸',
    bg: '#FFFFFF',
    cellBg: '#F4F5F7',
    cellBorder: 'rgba(15, 23, 42, 0.12)',
    title: '#111827',
    muted: '#6B7280',
  },
  'warm-paper': {
    label: '暖宣纸',
    bg: '#F4F1EA',
    cellBg: '#EBE6DC',
    cellBorder: 'rgba(60, 48, 32, 0.14)',
    title: '#1F1B16',
    muted: '#6B6257',
  },
  'dark-charcoal': {
    label: '深灰底版',
    bg: '#181A20',
    cellBg: '#222630',
    cellBorder: 'rgba(255, 255, 255, 0.12)',
    title: '#F3F4F6',
    muted: '#9CA3AF',
  },
  'darkroom-black': {
    label: '暗房黑底',
    bg: '#090A0D',
    cellBg: '#14161D',
    cellBorder: 'rgba(255, 255, 255, 0.1)',
    title: '#F9FAFB',
    muted: '#9CA3AF',
  },
};

const QUICK_GRIDS: Array<{ label: string; cols: number; rows: number }> = [
  { label: '2×2', cols: 2, rows: 2 },
  { label: '3×3', cols: 3, rows: 3 },
  { label: '4×4', cols: 4, rows: 4 },
  { label: '5×5', cols: 5, rows: 5 },
  { label: '6×6', cols: 6, rows: 6 },
];

const COLOR_ORDER: ColorLabel[] = ['red', 'yellow', 'green', 'blue', 'purple', 'none'];

async function createFastLocalThumbnail(file: File): Promise<{
  src: string;
  width: number;
  height: number;
  exif: ExifMetadata;
}> {
  const lower = file.name.toLowerCase();
  const isRawOrTiff = ['.nef', '.arw', '.cr2', '.cr3', '.raf', '.dng', '.tif', '.tiff'].some(
    (ext) => lower.endsWith(ext)
  );
  if (isRawOrTiff) {
    const loaded = await loadLocalImageFile(file);
    let previewSrc = loaded.dataUrl;
    if (isRawBitmapUri(loaded.dataUrl)) {
      const bm = loaded.imageBitmap ?? getRegisteredRawBitmap(loaded.dataUrl);
      previewSrc = bm ? bitmapToSmallDataUrl(bm, 720, 0.86) : '';
    }
    return {
      src: previewSrc,
      width: loaded.width,
      height: loaded.height,
      exif: loaded.exif,
    };
  }

  const exif = await scanImageFileExifOnly(file);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`无法解码 ${file.name}`));
      el.src = url;
    });
    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 600;
    const scale = Math.min(1, 720 / Math.max(natW, natH));
    const tw = Math.max(32, Math.round(natW * scale));
    const th = Math.max(32, Math.round(natH * scale));
    const c = document.createElement('canvas');
    c.width = tw;
    c.height = th;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, tw, th);
    }
    return {
      src: c.toDataURL('image/jpeg', 0.86),
      width: natW,
      height: natH,
      exif: { ...exif, width: natW, height: natH },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function buildDemoRollItems(): ContactSheetItem[] {
  const demos: Array<{
    title: string;
    date: string;
    rating: PhotoRating;
    color: ColorLabel;
    cull: CullFlag;
    focal: string;
    ap: string;
    shutter: string;
    iso: number;
    palette: [string, string, string];
  }> = [
    {
      title: 'DSC_0401_峡湾晨雾.NEF',
      date: '2026:08:14 06:18:10',
      rating: 5,
      color: 'green',
      cull: 'pick',
      focal: '24 mm',
      ap: 'f/8.0',
      shutter: '1/160s',
      iso: 100,
      palette: ['#1E3A5F', '#4A6FA5', '#E8B87D'],
    },
    {
      title: 'DSC_0402_岸边木屋.NEF',
      date: '2026:08:14 06:42:03',
      rating: 4,
      color: 'blue',
      cull: 'pick',
      focal: '35 mm',
      ap: 'f/5.6',
      shutter: '1/250s',
      iso: 160,
      palette: ['#253237', '#5C6B73', '#D97B59'],
    },
    {
      title: 'DSC_0403_试拍测光.NEF',
      date: '2026:08:14 06:45:19',
      rating: 1,
      color: 'red',
      cull: 'reject',
      focal: '35 mm',
      ap: 'f/2.8',
      shutter: '1/1250s',
      iso: 400,
      palette: ['#1B1B1E', '#373F51', '#8D99AE'],
    },
    {
      title: 'DSC_0404_冰川倒影.NEF',
      date: '2026:08:14 07:12:44',
      rating: 5,
      color: 'green',
      cull: 'pick',
      focal: '50 mm',
      ap: 'f/11',
      shutter: '1/60s',
      iso: 64,
      palette: ['#0F2027', '#203A43', '#A8DADC'],
    },
    {
      title: 'DSC_0405_山脊剪影.NEF',
      date: '2026:08:14 18:22:01',
      rating: 4,
      color: 'yellow',
      cull: 'unflagged',
      focal: '85 mm',
      ap: 'f/4.0',
      shutter: '1/500s',
      iso: 200,
      palette: ['#2B1B2E', '#7A3E48', '#F2A65A'],
    },
    {
      title: 'DSC_0406_暮色码头.NEF',
      date: '2026:08:14 19:05:38',
      rating: 3,
      color: 'none',
      cull: 'unflagged',
      focal: '28 mm',
      ap: 'f/5.6',
      shutter: '1/80s',
      iso: 320,
      palette: ['#1D2D44', '#3E5C76', '#F0EBD8'],
    },
    {
      title: 'DSC_0411_咖啡馆窗光.ARW',
      date: '2026:08:15 09:30:12',
      rating: 5,
      color: 'purple',
      cull: 'pick',
      focal: '50 mm',
      ap: 'f/1.8',
      shutter: '1/320s',
      iso: 200,
      palette: ['#2E1F14', '#7F5539', '#E6CCB2'],
    },
    {
      title: 'DSC_0412_石阶光影.ARW',
      date: '2026:08:15 10:15:55',
      rating: 4,
      color: 'blue',
      cull: 'unflagged',
      focal: '35 mm',
      ap: 'f/4.0',
      shutter: '1/640s',
      iso: 100,
      palette: ['#2B2D42', '#8D99AE', '#EDF2F4'],
    },
    {
      title: 'DSC_0413_旧城电车.ARW',
      date: '2026:08:15 11:48:20',
      rating: 4,
      color: 'yellow',
      cull: 'pick',
      focal: '70 mm',
      ap: 'f/2.8',
      shutter: '1/1000s',
      iso: 400,
      palette: ['#264653', '#E9C46A', '#E76F51'],
    },
    {
      title: 'DSC_0414_海港帆影.ARW',
      date: '2026:08:15 16:04:08',
      rating: 3,
      color: 'none',
      cull: 'unflagged',
      focal: '135 mm',
      ap: 'f/5.6',
      shutter: '1/800s',
      iso: 100,
      palette: ['#003049', '#669BBC', '#FDF0D5'],
    },
    {
      title: 'DSC_0415_失焦虚片.ARW',
      date: '2026:08:15 16:12:41',
      rating: 2,
      color: 'red',
      cull: 'reject',
      focal: '135 mm',
      ap: 'f/2.8',
      shutter: '1/125s',
      iso: 800,
      palette: ['#1D1E22', '#494D5F', '#A0A8B5'],
    },
    {
      title: 'DSC_0416_夜间星轨.ARW',
      date: '2026:08:15 22:40:00',
      rating: 5,
      color: 'green',
      cull: 'pick',
      focal: '20 mm',
      ap: 'f/2.0',
      shutter: '15s',
      iso: 1600,
      palette: ['#090D16', '#1B2A4A', '#90E0EF'],
    },
  ];

  return demos.map((d, idx) => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 320;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 480, 320);
      grad.addColorStop(0, d.palette[0]);
      grad.addColorStop(0.55, d.palette[1]);
      grad.addColorStop(1, d.palette[2]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 480, 320);

      // Clean mountain / horizon silhouette so thumbnails read unmistakably as photographs
      ctx.fillStyle = 'rgba(10, 14, 22, 0.42)';
      ctx.beginPath();
      ctx.moveTo(0, 235);
      ctx.lineTo(110, 165 + (idx % 3) * 18);
      ctx.lineTo(240, 210);
      ctx.lineTo(355, 140 + (idx % 4) * 14);
      ctx.lineTo(480, 220);
      ctx.lineTo(480, 320);
      ctx.lineTo(0, 320);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.arc(360 - (idx % 5) * 35, 78 + (idx % 3) * 12, 22, 0, Math.PI * 2);
      ctx.fill();
    }

    return {
      id: `demo-roll-${idx + 1}`,
      fileName: d.title,
      title: d.title,
      thumbnailSrc: c.toDataURL('image/jpeg', 0.85),
      width: 480,
      height: 320,
      rating: d.rating,
      colorLabel: d.color,
      cullFlag: d.cull,
      dateTimeOriginal: d.date,
      sourceType: 'folder',
      exif: {
        fileName: d.title,
        fileFormat: d.title.endsWith('.NEF') ? 'RAW (NEF)' : 'RAW (ARW)',
        width: 6000,
        height: 4000,
        bitDepth: 14,
        cameraMake: d.title.endsWith('.NEF') ? 'Nikon' : 'Sony',
        cameraModel: d.title.endsWith('.NEF') ? 'Z7 II' : 'A7R V',
        lensModel: `${d.focal} Prime`,
        focalLength: d.focal,
        aperture: d.ap,
        shutterSpeed: d.shutter,
        iso: d.iso,
        dateTimeOriginal: d.date,
      },
    };
  });
}

function drawContactPageToCanvas(
  canvas: HTMLCanvasElement,
  page: ContactSheetPagePlan | null,
  dims: { pixelWidth: number; pixelHeight: number },
  config: ContactSheetConfig,
  loadedImgs: Record<string, HTMLImageElement>
): void {
  canvas.width = dims.pixelWidth;
  canvas.height = dims.pixelHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const theme = PAPER_THEME_STYLES[config.paperTheme];
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, dims.pixelWidth, dims.pixelHeight);

  const margin = Math.max(
    12,
    Math.min(Math.floor(Math.min(dims.pixelWidth, dims.pixelHeight) * 0.25), config.marginPx)
  );

  // Header
  if (config.showHeader) {
    const titleSize = Math.round(Math.max(18, dims.pixelHeight * 0.02));
    ctx.fillStyle = theme.title;
    ctx.font = `700 ${titleSize}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(config.title.trim() || 'LiteCanvas 摄影联系表', margin, margin * 0.72);

    const rightSub =
      config.subtitle.trim() ||
      `${config.cols}×${config.rows} 索引 · ${dims.pixelWidth}×${dims.pixelHeight} px`;
    ctx.fillStyle = theme.muted;
    ctx.font = `400 ${Math.max(11, Math.round(titleSize * 0.56))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillText(rightSub, dims.pixelWidth - margin, margin * 0.8);

    ctx.strokeStyle = theme.cellBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const ruleY = margin + Math.round(Math.max(42, dims.pixelHeight * 0.048));
    ctx.moveTo(margin, ruleY);
    ctx.lineTo(dims.pixelWidth - margin, ruleY);
    ctx.stroke();
  }

  if (!page || page.cells.length === 0) {
    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${Math.round(dims.pixelHeight * 0.018)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('暂无符合当前筛选条件的照片', dims.pixelWidth / 2, dims.pixelHeight / 2);
    return;
  }

  // Optional capture date group banner
  if (page.groupTitle) {
    const headerOffset = config.showHeader ? Math.round(Math.max(54, dims.pixelHeight * 0.065)) : 0;
    const gy = margin + headerOffset * 0.92;
    ctx.fillStyle = theme.title;
    ctx.font = `600 ${Math.max(12, Math.round(dims.pixelHeight * 0.013))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`拍摄日期分组：${page.groupTitle}`, margin, gy);
  }

  // Draw Grid Cells
  for (const { item, rect } of page.cells) {
    const { imageRect, metaRect } = rect;
    ctx.fillStyle = theme.cellBg;
    ctx.fillRect(imageRect.x, imageRect.y, imageRect.width, imageRect.height);

    const img = loadedImgs[item.id];
    if (img && img.complete && (img.naturalWidth || img.width) > 0) {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const scale =
        config.fitMode === 'cover'
          ? Math.max(imageRect.width / iw, imageRect.height / ih)
          : Math.min(imageRect.width / iw, imageRect.height / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = imageRect.x + (imageRect.width - dw) / 2;
      const dy = imageRect.y + (imageRect.height - dh) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.rect(imageRect.x, imageRect.y, imageRect.width, imageRect.height);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (item.cullFlag === 'reject') ctx.globalAlpha = 0.48;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
    }

    ctx.strokeStyle = theme.cellBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(imageRect.x, imageRect.y, imageRect.width, imageRect.height);

    // Color label dot (top-left of image box)
    if (config.showColorLabel && item.colorLabel !== 'none') {
      const r = Math.max(4, Math.min(8, imageRect.width * 0.025));
      ctx.fillStyle = COLOR_LABEL_META[item.colorLabel].hex;
      ctx.beginPath();
      ctx.arc(imageRect.x + r + 7, imageRect.y + r + 7, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Cull flag badge (top-right of image box)
    if (config.showCullBadge && item.cullFlag !== 'unflagged') {
      const isPick = item.cullFlag === 'pick';
      const badgeLabel = isPick ? '精选' : '淘汰';
      const badgeW = Math.max(28, Math.round(imageRect.width * 0.14));
      const badgeH = 16;
      const bx = imageRect.x + imageRect.width - badgeW - 6;
      const by = imageRect.y + 6;
      ctx.fillStyle = isPick ? '#059669' : '#DC2626';
      ctx.fillRect(bx, by, badgeW, badgeH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeLabel, bx + badgeW / 2, by + badgeH / 2 + 0.5);
    }

    // Metadata caption lines below image
    if (metaRect.height > 8) {
      let lineY = metaRect.y + 2;
      const baseFontSize = Math.max(9, Math.min(13, Math.round(rect.width * 0.046)));
      ctx.textBaseline = 'top';

      if (config.showFilename) {
        ctx.fillStyle = theme.title;
        ctx.font = `600 ${baseFontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'left';
        let name = item.fileName || item.title;
        const maxChars = Math.max(10, Math.floor(metaRect.width / (baseFontSize * 0.62)));
        if (name.length > maxChars) name = `${name.slice(0, maxChars - 1)}…`;
        ctx.fillText(name, metaRect.x, lineY);
        lineY += baseFontSize + 4;
      }

      if (config.showCaptureTime || config.showRating) {
        const subFontSize = Math.max(8, baseFontSize - 1.5);
        ctx.font = `400 ${subFontSize}px "JetBrains Mono", monospace`;
        if (config.showCaptureTime) {
          ctx.fillStyle = theme.muted;
          ctx.textAlign = 'left';
          const ts = item.dateTimeOriginal ? item.dateTimeOriginal.slice(0, 16) : '无拍摄时间';
          ctx.fillText(ts, metaRect.x, lineY);
        }
        if (config.showRating && item.rating > 0) {
          ctx.fillStyle = '#F59E0B';
          ctx.textAlign = 'right';
          ctx.fillText(
            '★'.repeat(item.rating) + '☆'.repeat(5 - item.rating),
            metaRect.x + metaRect.width,
            lineY
          );
        }
        lineY += subFontSize + 4;
      }

      if (config.showExifLine && item.exif && lineY + 10 <= metaRect.y + metaRect.height) {
        const exifParts = [
          item.exif.focalLength,
          item.exif.aperture,
          item.exif.shutterSpeed,
          item.exif.iso ? `ISO${item.exif.iso}` : '',
        ].filter(Boolean);
        if (exifParts.length > 0) {
          ctx.fillStyle = theme.muted;
          ctx.font = `400 ${Math.max(8, baseFontSize - 2)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'left';
          ctx.fillText(exifParts.join(' · '), metaRect.x, lineY);
        }
      }
    }
  }

  // Footer Page Numbers
  if (config.showPageNumbers) {
    const footerY = dims.pixelHeight - margin * 0.55;
    const footerSize = Math.max(10, Math.round(dims.pixelHeight * 0.011));
    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${footerSize}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(`LiteCanvas Contact Sheet · ${config.dpi} DPI`, margin, footerY);
    ctx.textAlign = 'right';
    ctx.fillText(
      `第 ${page.pageNumber} 页 / 共 ${page.totalPages} 页`,
      dims.pixelWidth - margin,
      footerY
    );
  }
}

export const ContactSheetModal: React.FC<ContactSheetModalProps> = ({
  workspaceDocs,
  imageCache,
  onClose,
  onSetRating,
  onSetCullFlag,
  onSetColorLabel,
  onOpenDocInEditor,
  onToast,
}) => {
  const [config, setConfig] = useState<ContactSheetConfig>(() =>
    createDefaultContactSheetConfig()
  );
  const [filter, setFilter] = useState<ContactSheetFilter>({
    minRating: 0,
    colorLabel: 'all',
    cullFilter: 'all',
  });
  const [sourceMode, setSourceMode] = useState<'workspace' | 'folder' | 'combined'>('workspace');
  const [folderItems, setFolderItems] = useState<ContactSheetItem[]>([]);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [isScanningFolder, setIsScanningFolder] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [lastExportLabel, setLastExportLabel] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const localImgCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const [imgCacheVer, setImgCacheVer] = useState(0);

  // Convert workspace docs to ContactSheetItems
  const workspaceItems: ContactSheetItem[] = useMemo(
    () =>
      workspaceDocs.map((d) => ({
        id: d.id,
        fileName: d.fileName || d.title,
        title: d.title,
        thumbnailSrc: d.thumbnailSrc,
        width: d.width,
        height: d.height,
        rating: d.rating,
        colorLabel: d.colorLabel,
        cullFlag: d.cullFlag,
        dateTimeOriginal: d.dateTimeOriginal || d.exif?.dateTimeOriginal,
        exif: d.exif,
        sourceType: 'workspace',
      })),
    [workspaceDocs]
  );

  const activeItems = useMemo(() => {
    if (sourceMode === 'workspace') return workspaceItems;
    if (sourceMode === 'folder') return folderItems;
    return [...workspaceItems, ...folderItems];
  }, [sourceMode, workspaceItems, folderItems]);

  const dims = useMemo(() => resolveContactSheetDimensions(config), [config]);

  const pages = useMemo(
    () => computeContactSheetPages(activeItems, filter, config),
    [activeItems, filter, config]
  );

  const safePageIdx = Math.min(currentPageIdx, Math.max(0, pages.length - 1));
  const currentPage = pages[safePageIdx] ?? null;

  // Keep local HTMLImageElement cache populated for every active item
  useEffect(() => {
    let cancelled = false;
    for (const item of activeItems) {
      if (!item.thumbnailSrc) continue;
      if (localImgCacheRef.current[item.id]?.src === item.thumbnailSrc) continue;
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        localImgCacheRef.current[item.id] = img;
        setImgCacheVer((v) => v + 1);
      };
      img.src = item.thumbnailSrc;
    }
    return () => {
      cancelled = true;
    };
  }, [activeItems, imageCache]);

  // Draw live preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawContactPageToCanvas(
      canvas,
      currentPage,
      dims,
      config,
      localImgCacheRef.current
    );
  }, [currentPage, dims, config, imgCacheVer]);

  // Esc closes modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handleFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;
    const valid = fileList.filter((f) =>
      /\.(jpe?g|png|webp|bmp|tiff?|nef|arw|cr2|cr3|raf|dng)$/i.test(f.name)
    );
    if (valid.length === 0) {
      onToast('所选文件夹内未检测到支持的摄影图像或 RAW 文件', 'error');
      return;
    }

    setIsScanningFolder(true);
    try {
      const next: ContactSheetItem[] = [];
      for (const file of valid.slice(0, 120)) {
        try {
          const decoded = await createFastLocalThumbnail(file);
          next.push({
            id: `folder-${file.name}-${file.size}-${file.lastModified}`,
            fileName: file.name,
            title: file.name.replace(/\.[^/.]+$/, ''),
            thumbnailSrc: decoded.src,
            width: decoded.width,
            height: decoded.height,
            rating: 0,
            colorLabel: 'none',
            cullFlag: 'unflagged',
            dateTimeOriginal: decoded.exif.dateTimeOriginal,
            exif: decoded.exif,
            sourceType: 'folder',
          });
        } catch {
          // Skip unreadable individual file
        }
      }
      if (next.length === 0) {
        onToast('无法解码所选照片', 'error');
        return;
      }
      setFolderItems((prev) => [...prev, ...next]);
      setSourceMode('folder');
      setCurrentPageIdx(0);
      onToast(`已从文件夹载入 ${next.length} 张照片生成联系表`);
    } finally {
      setIsScanningFolder(false);
    }
  };

  const handleLoadDemoRoll = () => {
    const demos = buildDemoRollItems();
    setFolderItems(demos);
    setSourceMode('folder');
    setCurrentPageIdx(0);
    onToast(`已载入 ${demos.length} 张测试样片集，可直接验证多页索引与时间分组`);
  };

  const handleItemRating = (item: ContactSheetItem, rating: PhotoRating) => {
    if (item.sourceType === 'workspace') {
      onSetRating(item.id, rating);
    } else {
      setFolderItems((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, rating } : p))
      );
    }
  };

  const handleItemCull = (item: ContactSheetItem, cullFlag: CullFlag) => {
    if (item.sourceType === 'workspace') {
      onSetCullFlag(item.id, cullFlag);
    } else {
      setFolderItems((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, cullFlag } : p))
      );
    }
  };

  const handleItemColor = (item: ContactSheetItem, colorLabel: ColorLabel) => {
    if (item.sourceType === 'workspace') {
      onSetColorLabel(item.id, colorLabel);
    } else {
      setFolderItems((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, colorLabel } : p))
      );
    }
  };

  const ensureAllThumbnailsLoaded = useCallback(async () => {
    await Promise.all(
      activeItems.map(async (item) => {
        if (!item.thumbnailSrc) return;
        if (localImgCacheRef.current[item.id]?.complete) return;
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            localImgCacheRef.current[item.id] = img;
            resolve();
          };
          img.onerror = () => resolve();
          img.src = item.thumbnailSrc;
        });
      })
    );
  }, [activeItems]);

  const handleExport = async (format: 'jpeg' | 'png' | 'pdf') => {
    if (pages.length === 0) {
      onToast('当前筛选下没有可导出的页面', 'error');
      return;
    }
    setIsExporting(true);
    try {
      await ensureAllThumbnailsLoaded();
      const baseName = (config.title.trim() || 'LiteCanvas_联系表').replace(/[\\/:*?"<>|]/g, '_');

      if (format === 'pdf') {
        const pdfPages: PdfJpegPageInput[] = [];
        const off = document.createElement('canvas');
        for (const pg of pages) {
          drawContactPageToCanvas(off, pg, dims, config, localImgCacheRef.current);
          const blob = await new Promise<Blob>((resolve, reject) => {
            off.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('PDF 页面图像编码失败'))),
              'image/jpeg',
              0.92
            );
          });
          pdfPages.push({
            jpegBytes: new Uint8Array(await blob.arrayBuffer()),
            pixelWidth: dims.pixelWidth,
            pixelHeight: dims.pixelHeight,
            pageWidthPt: dims.pageWidthPt,
            pageHeightPt: dims.pageHeightPt,
          });
        }
        const pdfBytes = encodeJpegPagesToPdfBytes(pdfPages);
        const pdfBlob = new Blob([pdfBytes.buffer as ArrayBuffer], {
          type: 'application/pdf',
        });
        triggerFileDownload(pdfBlob, `${baseName}.pdf`);
        setLastExportLabel(`pdf:${pages.length}`);
        onToast(`已生成并导出 ${pages.length} 页 PDF 联系表 (${baseName}.pdf)`);
      } else {
        const mime = format === 'png' ? 'image/png' : 'image/jpeg';
        const ext = format === 'png' ? 'png' : 'jpg';
        const off = document.createElement('canvas');
        for (const pg of pages) {
          drawContactPageToCanvas(off, pg, dims, config, localImgCacheRef.current);
          const blob = await new Promise<Blob>((resolve, reject) => {
            off.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('联系表导出失败'))),
              mime,
              format === 'jpeg' ? 0.94 : undefined
            );
          });
          const suffix = pages.length > 1 ? `_P${pg.pageNumber}` : '';
          triggerFileDownload(blob, `${baseName}${suffix}.${ext}`);
        }
        setLastExportLabel(`${format}:${pages.length}`);
        onToast(`已导出 ${pages.length} 页 ${ext.toUpperCase()} 联系表`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '联系表导出失败', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="摄影联系表与照片索引"
      data-testid="contact-sheet-modal"
      data-last-export={lastExportLabel}
      className="fixed inset-0 z-[105] bg-[#0F1115] text-[#F1F3F5] flex flex-col overflow-hidden select-none"
    >
      {/* Hidden Folder & Multi-File Pickers */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // eslint-disable-next-line react/no-unknown-property
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        accept=".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,image/*"
        className="hidden"
        onChange={handleFilesPicked}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,image/*"
        className="hidden"
        onChange={handleFilesPicked}
      />

      {/* Top Header */}
      <header className="h-12 bg-[#16181E] border-b border-white/[0.08] px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Grid3x3 className="w-4 h-4 text-blue-400 shrink-0" />
          <h2 className="text-sm font-semibold text-white whitespace-nowrap">
            联系表（Contact Sheet）与选片索引
          </h2>
          <span className="hidden md:inline text-xs font-mono-tabular text-[#8E96A4]">
            {activeItems.length} 张素材 · {dims.pixelWidth}×{dims.pixelHeight} px ·{' '}
            {pages.length > 0 ? `共 ${pages.length} 页` : '0 页'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isExporting || pages.length === 0}
            onClick={() => void handleExport('jpeg')}
            className="px-2.5 py-1.5 rounded bg-[#222631] hover:bg-[#2C3140] border border-white/[0.1] disabled:opacity-40 text-xs text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>导出 JPEG</span>
          </button>
          <button
            type="button"
            disabled={isExporting || pages.length === 0}
            onClick={() => void handleExport('png')}
            className="px-2.5 py-1.5 rounded bg-[#222631] hover:bg-[#2C3140] border border-white/[0.1] disabled:opacity-40 text-xs text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>导出 PNG</span>
          </button>
          <button
            type="button"
            disabled={isExporting || pages.length === 0}
            onClick={() => void handleExport('pdf')}
            className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{isExporting ? '正在生成...' : '导出多页 PDF'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded bg-[#242833] hover:bg-[#303544] border border-white/[0.1] text-xs text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>关闭</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Settings Sidebar */}
        <aside className="w-80 bg-[#14161B] border-r border-white/[0.08] p-3.5 overflow-y-auto studio-scroll space-y-4 shrink-0">
          {/* 1. Photo Source */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">照片来源</span>
              {folderItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFolderItems([]);
                    setSourceMode('workspace');
                  }}
                  className="text-[11px] text-[#8E96A4] hover:text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>清空导入</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#101216] border border-white/[0.06] text-[11px]">
              {(
                [
                  { id: 'workspace', label: `工作区 (${workspaceItems.length})` },
                  { id: 'folder', label: `文件夹 (${folderItems.length})` },
                  { id: 'combined', label: '合并全部' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSourceMode(tab.id);
                    setCurrentPageIdx(0);
                  }}
                  className={`py-1 px-1.5 rounded text-center truncate transition-colors ${
                    sourceMode === tab.id
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-[#9BA3B0] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={isScanningFolder}
                onClick={() => folderInputRef.current?.click()}
                className="px-2 py-1.5 rounded bg-[#1E222B] hover:bg-[#282D39] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                <span>{isScanningFolder ? '扫描中...' : '导入文件夹'}</span>
              </button>
              <button
                type="button"
                disabled={isScanningFolder}
                onClick={() => filesInputRef.current?.click()}
                className="px-2 py-1.5 rounded bg-[#1E222B] hover:bg-[#282D39] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1"
              >
                <ImagePlus className="w-3.5 h-3.5 text-blue-400" />
                <span>多选照片</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleLoadDemoRoll}
              className="w-full px-2.5 py-1.5 rounded bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-[11px] text-blue-200 flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>载入 12 张示例拍摄集（测试多页与日期分组）</span>
            </button>
          </section>

          {/* 2. Grid & Paper */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-semibold text-white block">网格行列布局</span>
            <div className="grid grid-cols-5 gap-1">
              {QUICK_GRIDS.map((g) => {
                const active = config.cols === g.cols && config.rows === g.rows;
                return (
                  <button
                    key={g.label}
                    type="button"
                    onClick={() => {
                      setConfig((c) => ({ ...c, cols: g.cols, rows: g.rows }));
                      setCurrentPageIdx(0);
                    }}
                    className={`py-1.5 rounded text-[11px] font-mono-tabular border transition-colors ${
                      active
                        ? 'bg-blue-600 border-blue-500 text-white font-semibold'
                        : 'bg-[#1B1E26] border-white/[0.08] text-[#C8CDD6] hover:border-white/25'
                    }`}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[#8E96A4]">列数 (Cols)</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={config.cols}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      cols: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                    }))
                  }
                  className="w-full bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8E96A4]">行数 (Rows)</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={config.rows}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      rows: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                    }))
                  }
                  className="w-full bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                />
              </label>
            </div>

            <div className="space-y-1">
              <label htmlFor="contact-paper-select" className="text-[11px] text-[#8E96A4]">
                纸张尺寸与 DPI
              </label>
              <div className="flex gap-1.5">
                <select
                  id="contact-paper-select"
                  value={config.paperId}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      paperId: e.target.value as ContactPaperPresetId,
                    }))
                  }
                  className="flex-1 bg-[#101216] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-white"
                >
                  {CONTACT_PAPER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="联系表输出 DPI"
                  value={config.dpi}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, dpi: Number(e.target.value) }))
                  }
                  className="w-20 bg-[#101216] border border-white/[0.1] rounded px-1.5 py-1.5 text-xs font-mono-tabular text-white"
                >
                  <option value={96}>96 DPI</option>
                  <option value={150}>150 DPI</option>
                  <option value={300}>300 DPI</option>
                </select>
              </div>
            </div>

            {config.paperId === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8E96A4]">宽 (mm)</span>
                  <input
                    type="number"
                    min={60}
                    max={1200}
                    value={config.customWidthMm}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        customWidthMm: Number(e.target.value) || 210,
                      }))
                    }
                    className="w-full bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8E96A4]">高 (mm)</span>
                  <input
                    type="number"
                    min={60}
                    max={1200}
                    value={config.customHeightMm}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        customHeightMm: Number(e.target.value) || 297,
                      }))
                    }
                    className="w-full bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E96A4]">页边距</span>
                  <span className="font-mono-tabular text-white">{config.marginPx}px</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={180}
                  value={config.marginPx}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, marginPx: Number(e.target.value) }))
                  }
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E96A4]">网格间距</span>
                  <span className="font-mono-tabular text-white">{config.gapX}px</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={80}
                  value={config.gapX}
                  onChange={(e) => {
                    const g = Number(e.target.value);
                    setConfig((c) => ({ ...c, gapX: g, gapY: g + 6 }));
                  }}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] text-[#8E96A4] block">纸张底色</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(PAPER_THEME_STYLES) as ContactPaperTheme[]).map((themeKey) => (
                  <button
                    key={themeKey}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, paperTheme: themeKey }))}
                    className={`px-2 py-1.5 rounded text-[11px] border flex items-center gap-1.5 ${
                      config.paperTheme === themeKey
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#1B1E26] border-white/[0.08] text-[#B5BBC6]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-sm border border-white/25 shrink-0"
                      style={{ backgroundColor: PAPER_THEME_STYLES[themeKey].bg }}
                    />
                    <span>{PAPER_THEME_STYLES[themeKey].label}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 3. Title, Metadata & Date Grouping */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-semibold text-white block">页眉、注记与分组</span>
            <input
              type="text"
              aria-label="联系表标题"
              placeholder="联系表主标题"
              value={config.title}
              onChange={(e) => setConfig((c) => ({ ...c, title: e.target.value }))}
              className="w-full bg-[#101216] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="text"
              aria-label="联系表副标题"
              placeholder="副标题 / 摄影师或场次备注（选填）"
              value={config.subtitle}
              onChange={(e) => setConfig((c) => ({ ...c, subtitle: e.target.value }))}
              className="w-full bg-[#101216] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-white"
            />

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {(
                [
                  { key: 'showHeader', label: '显示标题栏' },
                  { key: 'showPageNumbers', label: '显示页码' },
                  { key: 'showFilename', label: '显示文件名' },
                  { key: 'showCaptureTime', label: '显示拍摄时间' },
                  { key: 'showRating', label: '显示星级' },
                  { key: 'showColorLabel', label: '显示色标圆点' },
                  { key: 'showCullBadge', label: '显示精选/淘汰' },
                  { key: 'showExifLine', label: '显示 EXIF 摘要' },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#191C24] border border-white/[0.06] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={config[opt.key]}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, [opt.key]: e.target.checked }))
                    }
                    className="accent-blue-500"
                  />
                  <span className="text-[#D0D5DD] truncate">{opt.label}</span>
                </label>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setConfig((c) => ({ ...c, groupByDate: !c.groupByDate }));
                  setCurrentPageIdx(0);
                }}
                aria-pressed={config.groupByDate}
                className={`flex-1 py-1.5 px-2 rounded border text-[11px] flex items-center justify-center gap-1.5 ${
                  config.groupByDate
                    ? 'bg-blue-600/25 border-blue-500 text-blue-200 font-medium'
                    : 'bg-[#1B1E26] border-white/[0.08] text-[#C8CDD6]'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>按拍摄时间分组</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfig((c) => ({
                    ...c,
                    fitMode: c.fitMode === 'contain' ? 'cover' : 'contain',
                  }))
                }
                className="py-1.5 px-2.5 rounded border border-white/[0.08] bg-[#1B1E26] text-[11px] text-[#D0D5DD]"
              >
                {config.fitMode === 'contain' ? '完整不裁切' : '网格填满'}
              </button>
            </div>
          </section>

          {/* 4. Culling Filters */}
          <section className="space-y-2 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-semibold text-white block">选片筛选</span>
            <div className="grid grid-cols-3 gap-1.5">
              <select
                aria-label="联系表星级筛选"
                value={filter.minRating}
                onChange={(e) => {
                  setFilter((f) => ({
                    ...f,
                    minRating: Number(e.target.value) as PhotoRating,
                  }));
                  setCurrentPageIdx(0);
                }}
                className="bg-[#101216] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
              >
                <option value={0}>全部星级</option>
                <option value={3}>3★+</option>
                <option value={4}>4★+</option>
                <option value={5}>仅 5★</option>
              </select>

              <select
                aria-label="联系表色标筛选"
                value={filter.colorLabel}
                onChange={(e) => {
                  setFilter((f) => ({
                    ...f,
                    colorLabel: e.target.value as ColorLabel | 'all',
                  }));
                  setCurrentPageIdx(0);
                }}
                className="bg-[#101216] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
              >
                <option value="all">全部色标</option>
                <option value="red">红标</option>
                <option value="yellow">黄标</option>
                <option value="green">绿标</option>
                <option value="blue">蓝标</option>
                <option value="purple">紫标</option>
              </select>

              <select
                aria-label="联系表标记筛选"
                value={filter.cullFilter}
                onChange={(e) => {
                  setFilter((f) => ({
                    ...f,
                    cullFilter: e.target.value as ContactSheetFilter['cullFilter'],
                  }));
                  setCurrentPageIdx(0);
                }}
                className="bg-[#101216] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
              >
                <option value="all">全部标记</option>
                <option value="active">隐藏拒绝</option>
                <option value="pick">仅精选</option>
                <option value="reject">已拒绝</option>
              </select>
            </div>
          </section>
        </aside>

        {/* Center Preview + Bottom Interactive Culling Strip */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0B0C0F]">
          {/* Preview Canvas Area */}
          <div className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-auto">
            <div className="relative flex items-center justify-center max-h-full max-w-full">
              <canvas
                ref={canvasRef}
                data-testid="contact-sheet-canvas"
                data-page-count={pages.length}
                data-current-page={currentPage ? currentPage.pageNumber : 0}
                style={{
                  maxHeight: 'calc(100vh - 285px)',
                  maxWidth: '100%',
                  width: 'auto',
                  height: 'auto',
                }}
                className="shadow-[0_20px_60px_rgba(0,0,0,0.75)] ring-1 ring-white/15 rounded-xs"
              />
            </div>
          </div>

          {/* Pagination Bar */}
          <div className="h-9 bg-[#15171D] border-t border-white/[0.08] px-4 flex items-center justify-between text-xs shrink-0">
            <div className="flex items-center gap-2 text-[#9BA3B0]">
              <span>
                当前页显示 {currentPage?.cells.length ?? 0} 张
                {currentPage?.groupTitle ? ` · 分组: ${currentPage.groupTitle}` : ''}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePageIdx <= 0}
                onClick={() => setCurrentPageIdx((p) => Math.max(0, p - 1))}
                aria-label="联系表上一页"
                className="px-2 py-1 rounded bg-[#20242D] hover:bg-[#2B303C] disabled:opacity-35 text-[#E4E7EC] flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>上一页</span>
              </button>
              <span
                data-testid="contact-sheet-page-indicator"
                className="font-mono-tabular text-white px-2"
              >
                {pages.length > 0 ? `${safePageIdx + 1} / ${pages.length}` : '0 / 0'}
              </span>
              <button
                type="button"
                disabled={safePageIdx >= pages.length - 1}
                onClick={() =>
                  setCurrentPageIdx((p) => Math.min(Math.max(0, pages.length - 1), p + 1))
                }
                aria-label="联系表下一页"
                className="px-2 py-1 rounded bg-[#20242D] hover:bg-[#2B303C] disabled:opacity-35 text-[#E4E7EC] flex items-center gap-1"
              >
                <span>下一页</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Interactive Culling Strip for Quick Rating / Color / Reject */}
          <div className="h-[116px] bg-[#14161B] border-t border-white/[0.08] px-3 py-2 flex items-center gap-2 overflow-x-auto studio-scroll shrink-0">
            {activeItems.map((item) => (
              <div
                key={item.id}
                className={`h-full w-[176px] rounded-lg border p-1.5 flex flex-col justify-between shrink-0 ${
                  item.cullFlag === 'reject'
                    ? 'bg-[#17191E] border-rose-500/30 opacity-65'
                    : item.cullFlag === 'pick'
                      ? 'bg-emerald-950/20 border-emerald-500/45'
                      : 'bg-[#191C23] border-white/[0.08]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={item.thumbnailSrc}
                    alt={item.title}
                    className="w-11 h-9 rounded object-cover bg-black/40 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-medium text-white truncate" title={item.fileName}>
                      {item.fileName}
                    </div>
                    <div className="flex items-center gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleItemCull(
                            item,
                            item.cullFlag === 'pick' ? 'unflagged' : 'pick'
                          )
                        }
                        aria-label={`${item.title} 精选`}
                        className={`p-0.5 rounded ${
                          item.cullFlag === 'pick'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#242833] text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        <Check className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleItemCull(
                            item,
                            item.cullFlag === 'reject' ? 'unflagged' : 'reject'
                          )
                        }
                        aria-label={`${item.title} 拒绝`}
                        className={`p-0.5 rounded ${
                          item.cullFlag === 'reject'
                            ? 'bg-rose-600 text-white'
                            : 'bg-[#242833] text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                      {item.sourceType === 'workspace' && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenDocInEditor(item.id);
                            onClose();
                          }}
                          className="ml-auto text-[10px] text-blue-400 hover:text-blue-300"
                        >
                          编辑
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/[0.06]">
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() =>
                          handleItemRating(
                            item,
                            (item.rating === s ? 0 : s) as PhotoRating
                          )
                        }
                        aria-label={`${item.title} 评 ${s} 星`}
                      >
                        <Star
                          className={`w-2.5 h-2.5 ${
                            s <= item.rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-[#687082]'
                          }`}
                        />
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    {COLOR_ORDER.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => handleItemColor(item, col)}
                        aria-label={`${item.title} ${COLOR_LABEL_META[col].label}`}
                        title={COLOR_LABEL_META[col].label}
                        className={`w-2.5 h-2.5 rounded-full border ${
                          item.colorLabel === col
                            ? 'ring-1 ring-white scale-110'
                            : 'border-white/25 opacity-60 hover:opacity-100'
                        }`}
                        style={
                          col !== 'none'
                            ? { backgroundColor: COLOR_LABEL_META[col].hex }
                            : undefined
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </main>
      </div>
    </div>
  );
};
