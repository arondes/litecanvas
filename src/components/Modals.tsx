import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  Link2,
  Link2Off,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  hasTrue16BitSourceForProject,
  type LoadedImageCache,
  renderProjectToCanvas,
} from '../engine/canvasRenderer';
import {
  BUILTIN_EXPORT_PRESETS,
  computeScaledDimensionsForLongEdge,
  DEFAULT_EXPORT_SETTINGS,
  type ExportFormatOption,
  type ExportPresetItem,
  type ExportSettingsSnapshot,
  formatBatchExportFilename,
  getExtensionForFormat,
  loadCustomExportPresets,
  loadLastExportSettings,
  resolveExportExifSource,
  sanitizeExportFilenameStem,
  saveCustomExportPresets,
  saveLastExportSettings,
  summarizeExportMetadataPolicy,
} from '../engine/exportPresets';
import {
  formatShortcut,
  isMacPlatform,
  MAX_CANVAS_EDGE,
  SHORTCUT_GROUPS,
  validateCanvasDimensions,
} from '../utils/shortcuts';
import { SAMPLE_PHOTOS } from '../utils/storage';
import type {
  CanvasBackground,
  ColorSpaceProfile,
  FilterPreset,
  ProjectState,
  RecentFileEntry,
  SamplePhoto,
} from '../types/editor';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
  closeOnBackdrop?: boolean;
  showCloseButton?: boolean;
  disableClose?: boolean;
}

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-md',
  closeOnBackdrop = true,
  showCloseButton = true,
  disableClose = false,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prevActive = document.activeElement as HTMLElement | null;
    const rafId = requestAnimationFrame(() => {
      const root = dialogRef.current;
      if (!root) return;
      if (!root.contains(document.activeElement)) {
        root.focus();
      }
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (prevActive && typeof prevActive.focus === 'function' && prevActive.isConnected) {
        prevActive.focus();
      }
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (closeOnBackdrop && !disableClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`w-full ${maxWidthClass} bg-[#1A1D24] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden text-[#F1F3F5] focus:outline-none`}
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="text-sm font-semibold">{title}</h2>
          {showCloseButton && (
            <button
              type="button"
              disabled={disableClose}
              onClick={onClose}
              aria-label="关闭窗口"
              className="p-1 rounded-md text-[#9BA3B0] hover:text-white hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
};

/* ---------------- 1. New Canvas Modal ---------------- */
const CANVAS_PRESETS = [
  { label: '横版照片 (1920 × 1080)', w: 1920, h: 1080 },
  { label: '正方形 (1080 × 1080)', w: 1080, h: 1080 },
  { label: '竖版照片 (1080 × 1920)', w: 1080, h: 1920 },
  { label: '高清画布 (3840 × 2160)', w: 3840, h: 2160 },
];

export const NewCanvasModal: React.FC<{
  onClose: () => void;
  onCreate: (opts: {
    name: string;
    width: number;
    height: number;
    dpi: number;
    background: CanvasBackground;
  }) => void;
}> = ({ onClose, onCreate }) => {
  const [name, setName] = useState('未命名画布');
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [dpi, setDpi] = useState(72);
  const [background, setBackground] = useState<CanvasBackground>('white');
  const validation = validateCanvasDimensions(width, height, dpi);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    onCreate({
      name: name.trim() || '未命名画布',
      width: validation.cleanWidth,
      height: validation.cleanHeight,
      dpi: validation.cleanDpi,
      background,
    });
  };

  return (
    <ModalShell
      title="新建画布"
      onClose={onClose}
      maxWidthClass="max-w-lg"
      closeOnBackdrop={false}
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="new-name" className="text-xs text-[#A0A8B5]">
            项目名称
          </label>
          <input
            id="new-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-[#A0A8B5] block">常用画布预设</span>
          <div className="grid grid-cols-2 gap-2">
            {CANVAS_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setWidth(p.w);
                  setHeight(p.h);
                }}
                className={`px-3 py-2 text-left text-xs rounded-lg border transition-colors ${
                  width === p.w && height === p.h
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#14161B] border-white/[0.08] text-[#C8CDD6] hover:border-white/25'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1">
            <label htmlFor="new-w" className="text-xs text-[#A0A8B5]">
              宽度 (px)
            </label>
            <input
              id="new-w"
              type="number"
              min={16}
              max={MAX_CANVAS_EDGE}
              value={width}
              onChange={(e) => setWidth(Number(e.target.value) || 16)}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-h" className="text-xs text-[#A0A8B5]">
              高度 (px)
            </label>
            <input
              id="new-h"
              type="number"
              min={16}
              max={MAX_CANVAS_EDGE}
              value={height}
              onChange={(e) => setHeight(Number(e.target.value) || 16)}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-dpi" className="text-xs text-[#A0A8B5]">
              分辨率 (DPI)
            </label>
            <input
              id="new-dpi"
              type="number"
              min={72}
              max={600}
              value={dpi}
              onChange={(e) => setDpi(Number(e.target.value) || 72)}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-[#A0A8B5] block">画布背景</span>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'white', label: '纯白' },
                { id: 'black', label: '纯黑' },
                { id: 'transparent', label: '透明' },
              ] as const
            ).map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => setBackground(bg.id)}
                className={`py-2 text-xs font-medium rounded-lg border transition-colors ${
                  background === bg.id
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#14161B] border-white/[0.08] text-[#C8CDD6]'
                }`}
              >
                {bg.label}
              </button>
            ))}
          </div>
        </div>

        {!validation.valid && validation.message && (
          <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200">
            {validation.message}
          </div>
        )}

        <div className="pt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={!validation.valid}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white"
          >
            创建画布
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- 2. Open / Sample Library Modal ---------------- */
export const OpenAssetModal: React.FC<{
  mode: 'open' | 'import-layer';
  recentFiles: RecentFileEntry[];
  onClose: () => void;
  onPickLocalImage: () => void;
  onPickLocalLcp: () => void;
  onSelectRecent: (entry: RecentFileEntry) => void;
  onClearRecent?: () => void;
  onSelectSample: (sample: SamplePhoto, asLayer: boolean) => void;
}> = ({
  mode,
  recentFiles,
  onClose,
  onPickLocalImage,
  onPickLocalLcp,
  onSelectRecent,
  onClearRecent,
  onSelectSample,
}) => {
  return (
    <ModalShell
      title={mode === 'open' ? '打开照片、RAW 或示例素材' : '导入图片作为新图层'}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      <div className="p-5 space-y-5 max-h-[82vh] overflow-y-auto studio-scroll">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onPickLocalImage();
            }}
            className="p-4 rounded-xl border border-dashed border-white/20 hover:border-blue-500 bg-[#14161B] hover:bg-blue-600/10 transition-colors flex items-center gap-3 text-left"
          >
            <div className="p-2.5 rounded-lg bg-blue-600/20 text-blue-400 shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">
                {mode === 'open' ? '选择本地照片（支持多选）或 RAW 文件' : '从本地导入图层图片'}
              </div>
              <div className="text-[11px] text-[#8E96A4] mt-0.5 leading-snug">
                支持 JPEG / PNG / WebP / BMP / TIFF 与相机 RAW (NEF / ARW / CR2 / CR3 / RAF / DNG)
              </div>
            </div>
          </button>

          {mode === 'open' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onPickLocalLcp();
              }}
              className="p-4 rounded-xl border border-dashed border-white/20 hover:border-blue-500 bg-[#14161B] hover:bg-blue-600/10 transition-colors flex items-center gap-3 text-left"
            >
              <div className="p-2.5 rounded-lg bg-emerald-600/20 text-emerald-400 shrink-0">
                <FileCode2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">
                  打开 LiteCanvas 项目 (.lcp)
                </div>
                <div className="text-[11px] text-[#8E96A4] mt-0.5 leading-snug">
                  恢复非破坏性调色参数、曲线、HSL、局部蒙版与图层结构
                </div>
              </div>
            </button>
          )}
        </div>

        {mode === 'open' && recentFiles.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-[#D0D5DD]">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#8E96A4]" />
                <span>最近打开的文件</span>
              </div>
              {onClearRecent && (
                <button
                  type="button"
                  onClick={onClearRecent}
                  className="text-[11px] text-[#8E96A4] hover:text-rose-300 transition-colors"
                >
                  清空记录
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {recentFiles.slice(0, 3).map((rf) => (
                <button
                  key={rf.id}
                  type="button"
                  onClick={() => onSelectRecent(rf)}
                  className="p-2 rounded-lg border border-white/[0.08] bg-[#14161B] hover:border-blue-500/60 flex items-center gap-2 text-left transition-colors"
                >
                  {rf.thumbnailSrc ? (
                    <img
                      src={rf.thumbnailSrc}
                      alt={rf.name}
                      className="w-10 h-10 rounded object-cover bg-black/40 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded bg-black/40 border border-white/[0.06] flex items-center justify-center shrink-0 text-[#7D8594]">
                      <FolderOpen className="w-4 h-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-white truncate">
                      {rf.name}
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#8E96A4] truncate">
                      {rf.width}×{rf.height} · {rf.format}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#D0D5DD]">
              内置示例摄影原片（含完整 EXIF 信息，亦可直接拖入文件到画布）
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {SAMPLE_PHOTOS.map((sample) => (
              <div
                key={sample.id}
                className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#14161B] flex flex-col"
              >
                <div className="aspect-[4/3] bg-black/40 overflow-hidden">
                  <img
                    src={sample.src}
                    alt={sample.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      {sample.title}
                    </div>
                    <div className="text-[11px] text-[#8E96A4] mt-0.5">
                      {sample.subtitle}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {mode === 'open' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectSample(sample, false)}
                          className="flex-1 py-1.5 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-500 text-white"
                        >
                          打开编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSample(sample, true)}
                          className="px-2 py-1.5 text-[11px] rounded bg-[#252934] hover:bg-[#313644] text-[#D0D5DD]"
                          title="添加到当前画布作为新图层"
                        >
                          +图层
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectSample(sample, true)}
                        className="w-full py-1.5 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-500 text-white"
                      >
                        添加为图层
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

/* ---------------- 3. Resize Image / Canvas Modal ---------------- */
export const ResizeModal: React.FC<{
  currentWidth: number;
  currentHeight: number;
  currentDpi: number;
  onClose: () => void;
  onApply: (opts: {
    mode: 'image' | 'canvas';
    width: number;
    height: number;
    dpi: number;
  }) => void;
}> = ({ currentWidth, currentHeight, currentDpi, onClose, onApply }) => {
  const [mode, setMode] = useState<'image' | 'canvas'>('image');
  const [width, setWidth] = useState(currentWidth);
  const [height, setHeight] = useState(currentHeight);
  const [dpi, setDpi] = useState(currentDpi);
  const [keepRatio, setKeepRatio] = useState(true);
  const aspect = currentWidth / Math.max(1, currentHeight);
  const validation = validateCanvasDimensions(width, height, dpi);

  const handleWidthChange = (nextW: number) => {
    const clean = Math.max(1, nextW || 1);
    setWidth(clean);
    if (keepRatio) {
      setHeight(Math.max(1, Math.round(clean / aspect)));
    }
  };

  const handleHeightChange = (nextH: number) => {
    const clean = Math.max(1, nextH || 1);
    setHeight(clean);
    if (keepRatio) {
      setWidth(Math.max(1, Math.round(clean * aspect)));
    }
  };

  return (
    <ModalShell
      title="调整图像 / 画布尺寸"
      onClose={onClose}
      closeOnBackdrop={false}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!validation.valid) return;
          onApply({
            mode,
            width: validation.cleanWidth,
            height: validation.cleanHeight,
            dpi: validation.cleanDpi,
          });
        }}
        className="p-5 space-y-4"
      >
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#121418] rounded-lg">
          <button
            type="button"
            onClick={() => setMode('image')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'image'
                ? 'bg-[#252934] text-white'
                : 'text-[#8E96A4] hover:text-white'
            }`}
          >
            图像大小（等比缩放内容）
          </button>
          <button
            type="button"
            onClick={() => setMode('canvas')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'canvas'
                ? 'bg-[#252934] text-white'
                : 'text-[#8E96A4] hover:text-white'
            }`}
          >
            画布大小（仅改画布区域）
          </button>
        </div>

        <div className="flex items-end gap-2">
          <div className="flex-1 space-y-1">
            <label htmlFor="resize-w" className="text-xs text-[#A0A8B5]">
              宽度 (px)
            </label>
            <input
              id="resize-w"
              type="number"
              min={16}
              max={MAX_CANVAS_EDGE}
              value={width}
              onChange={(e) => handleWidthChange(Number(e.target.value))}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
            />
          </div>

          <button
            type="button"
            onClick={() => setKeepRatio((v) => !v)}
            aria-label={keepRatio ? '取消锁定宽高比' : '锁定宽高比'}
            title={keepRatio ? '已锁定宽高比' : '自由宽高比'}
            className={`p-2 rounded-lg border mb-0.5 ${
              keepRatio
                ? 'border-blue-500/60 bg-blue-600/20 text-blue-300'
                : 'border-white/[0.1] bg-[#14161B] text-[#8E96A4]'
            }`}
          >
            {keepRatio ? (
              <Link2 className="w-4 h-4" />
            ) : (
              <Link2Off className="w-4 h-4" />
            )}
          </button>

          <div className="flex-1 space-y-1">
            <label htmlFor="resize-h" className="text-xs text-[#A0A8B5]">
              高度 (px)
            </label>
            <input
              id="resize-h"
              type="number"
              min={16}
              max={MAX_CANVAS_EDGE}
              value={height}
              onChange={(e) => handleHeightChange(Number(e.target.value))}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="resize-dpi" className="text-xs text-[#A0A8B5]">
            输出分辨率 (DPI)
          </label>
          <input
            id="resize-dpi"
            type="number"
            min={72}
            max={600}
            value={dpi}
            onChange={(e) => setDpi(Number(e.target.value) || 72)}
            className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
          />
        </div>

        <div className="text-[11px] text-[#8E96A4]">
          调整后尺寸：<span className="font-mono-tabular text-[#D0D5DD]">{width} × {height} px</span>
        </div>

        {!validation.valid && validation.message && (
          <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200">
            {validation.message}
          </div>
        )}

        <div className="pt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={!validation.valid}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white"
          >
            应用尺寸
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- 4. Export Image & Batch Export Modal ---------------- */
export interface ExportModalOptions {
  mode: 'single' | 'batch';
  batchIds: string[];
  filename: string;
  filenameTemplate?: string;
  format: ExportFormatOption;
  quality: number;
  scale: number;
  targetWidth?: number;
  targetHeight?: number;
  maxLongEdgePx?: number;
  dpi: number;
  bitDepth: 8 | 16;
  colorSpace: ColorSpaceProfile;
  embedIcc: boolean;
  preserveExif: boolean;
  stripGps?: boolean;
  exifSourceLayerId?: string | null;
  directoryHandle?: unknown;
}

export interface BatchExportProgressState {
  total: number;
  completed: number;
  currentName: string;
  cancelled: boolean;
  failedItems: Array<{ id: string; title: string; error: string }>;
}

function estimateFileSize(
  w: number,
  h: number,
  format: string,
  quality: number,
  bitDepth: number
): string {
  const pixels = Math.max(1, w * h);
  let bytes = pixels * 3;
  if (format === 'image/jpeg') {
    const q = Math.max(0.01, quality / 100);
    bytes = pixels * 3 * (0.02 + 0.3 * Math.pow(q, 1.4));
  } else if (format === 'image/webp') {
    const q = Math.max(0.01, quality / 100);
    bytes = pixels * 3 * (0.015 + 0.22 * Math.pow(q, 1.4));
  } else if (format === 'image/png') {
    bytes = pixels * 2.2 * 0.45;
  } else if (format === 'image/tiff') {
    bytes = bitDepth === 16 ? pixels * 6 * 0.75 : pixels * 3 * 0.8;
  }

  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportModal: React.FC<{
  projectName: string;
  width: number;
  height: number;
  dpi: number;
  isExporting: boolean;
  initialBatchMode?: boolean;
  initialBatchSelectedIds?: string[];
  batchItems?: Array<{ id: string; title: string; width: number; height: number }>;
  projectState?: ProjectState;
  imageCache?: LoadedImageCache;
  presets?: FilterPreset[];
  batchProgress?: BatchExportProgressState | null;
  onCancelBatchExport?: () => void;
  onCancelExport?: () => void;
  onRetryFailedBatch?: (failedIds: string[], opts: ExportModalOptions) => void;
  onClose: () => void;
  onExport: (opts: ExportModalOptions) => void;
}> = ({
  projectName,
  width,
  height,
  dpi: initialDpi,
  isExporting,
  initialBatchMode = false,
  initialBatchSelectedIds,
  batchItems = [],
  projectState,
  imageCache,
  presets = [],
  batchProgress = null,
  onCancelBatchExport,
  onCancelExport,
  onRetryFailedBatch,
  onClose,
  onExport,
}) => {
  const remembered = useMemo(
    () => loadLastExportSettings() ?? DEFAULT_EXPORT_SETTINGS,
    []
  );

  const [mode, setMode] = useState<'single' | 'batch'>(
    initialBatchMode && batchItems.length > 1 ? 'batch' : 'single'
  );
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(() =>
    initialBatchSelectedIds && initialBatchSelectedIds.length > 0
      ? initialBatchSelectedIds
      : batchItems.map((b) => b.id)
  );
  const [filename, setFilename] = useState(() =>
    sanitizeExportFilenameStem(projectName || 'LiteCanvas_导出')
  );
  const [filenameTemplate, setFilenameTemplate] = useState(
    remembered.filenameTemplate || '{name}'
  );
  const [format, setFormat] = useState<ExportFormatOption>(remembered.format);
  const [quality, setQuality] = useState(Math.round(remembered.quality * 100));
  const [sizeMode, setSizeMode] = useState<
    'original' | '2x' | 'long-edge' | 'custom'
  >(
    remembered.sizeMode
      ? remembered.sizeMode
      : remembered.resizeMode === 'dimensions' && remembered.maxLongEdgePx
        ? 'long-edge'
        : remembered.scale === 2
          ? '2x'
          : 'original'
  );
  const [maxLongEdgePx, setMaxLongEdgePx] = useState(
    remembered.maxLongEdgePx ?? 2048
  );
  const [targetWidth, setTargetWidth] = useState(remembered.customWidth ?? width);
  const [targetHeight, setTargetHeight] = useState(remembered.customHeight ?? height);
  const [keepRatio, setKeepRatio] = useState(true);
  const [dpi, setDpi] = useState(remembered.dpi || initialDpi || 72);
  const [bitDepth, setBitDepth] = useState<8 | 16>(remembered.bitDepth || 16);
  const [colorSpace, setColorSpace] = useState<ColorSpaceProfile>(
    remembered.colorSpace || 'sRGB'
  );
  const [embedIcc, setEmbedIcc] = useState(remembered.embedIcc ?? true);
  const [preserveExif, setPreserveExif] = useState(remembered.preserveExif ?? true);
  const [stripGps, setStripGps] = useState(remembered.stripGps ?? true);
  const [directoryHandle, setDirectoryHandle] = useState<unknown>(null);
  const [dirName, setDirName] = useState<string>('');

  const [customPresets, setCustomPresets] = useState<ExportPresetItem[]>(() =>
    loadCustomExportPresets()
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const [previewOriginal, setPreviewOriginal] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  const exifResolved = useMemo(
    () => (projectState ? resolveExportExifSource(projectState, null) : null),
    [projectState]
  );
  const [selectedExifLayerId, setSelectedExifLayerId] = useState<string | null>(
    () => exifResolved?.selectedLayerId ?? null
  );

  const activeExifResolution = useMemo(
    () =>
      projectState
        ? resolveExportExifSource(projectState, selectedExifLayerId)
        : null,
    [projectState, selectedExifLayerId]
  );

  const metadataPolicy = useMemo(
    () =>
      summarizeExportMetadataPolicy(activeExifResolution?.exif, {
        format,
        preserveExif,
        stripGps,
        embedIcc,
        colorSpace,
      }),
    [activeExifResolution, format, preserveExif, stripGps, embedIcc, colorSpace]
  );

  useEffect(() => {
    if (!projectState || !imageCache || !previewCanvasRef.current) return;
    renderProjectToCanvas(previewCanvasRef.current, projectState, imageCache, {
      fullResolution: false,
      maxPreviewDim: 420,
      showOriginal: previewOriginal,
      presets,
      skipBackgroundFill:
        format !== 'image/jpeg' && projectState.project.background === 'transparent',
    });
  }, [projectState, imageCache, presets, previewOriginal, format]);

  const aspect = width / Math.max(1, height);
  const isElectron =
    typeof window !== 'undefined' && Boolean(window.litecanvasDesktop?.isElectron);
  const supportsDirectoryPicker =
    isElectron || (typeof window !== 'undefined' && 'showDirectoryPicker' in window);

  const longEdgeDims = computeScaledDimensionsForLongEdge(
    width,
    height,
    maxLongEdgePx
  );

  const finalOutW =
    sizeMode === '2x'
      ? width * 2
      : sizeMode === 'long-edge'
        ? longEdgeDims.width
        : sizeMode === 'custom'
          ? Math.max(16, targetWidth)
          : width;
  const finalOutH =
    sizeMode === '2x'
      ? height * 2
      : sizeMode === 'long-edge'
        ? longEdgeDims.height
        : sizeMode === 'custom'
          ? Math.max(16, targetHeight)
          : height;

  const allExportPresets = useMemo(
    () => [...BUILTIN_EXPORT_PRESETS, ...customPresets],
    [customPresets]
  );

  const applyExportPreset = (preset: ExportPresetItem) => {
    const s = preset.settings;
    setActivePresetId(preset.id);
    setFormat(s.format);
    setQuality(Math.round(s.quality * 100));
    setDpi(s.dpi);
    setBitDepth(s.bitDepth);
    setColorSpace(s.colorSpace);
    setEmbedIcc(s.embedIcc);
    setPreserveExif(s.preserveExif);
    setStripGps(s.stripGps);
    if (s.filenameTemplate) {
      setFilenameTemplate(s.filenameTemplate);
    }
    if (s.resizeMode === 'dimensions' && s.maxLongEdgePx) {
      setSizeMode('long-edge');
      setMaxLongEdgePx(s.maxLongEdgePx);
    } else if (s.scale === 2) {
      setSizeMode('2x');
    } else {
      setSizeMode('original');
    }
  };

  const buildCurrentSettingsSnapshot = (): ExportSettingsSnapshot => ({
    format,
    quality: quality / 100,
    scale: sizeMode === '2x' ? 2 : 1,
    dpi: Math.max(1, dpi || 72),
    bitDepth,
    colorSpace,
    embedIcc,
    preserveExif,
    stripGps,
    resizeMode: sizeMode === 'long-edge' || sizeMode === 'custom' ? 'dimensions' : 'scale',
    sizeMode,
    maxLongEdgePx: sizeMode === 'long-edge' ? maxLongEdgePx : undefined,
    customWidth: sizeMode === 'custom' ? targetWidth : undefined,
    customHeight: sizeMode === 'custom' ? targetHeight : undefined,
    filenameTemplate,
  });

  const handleSaveCustomExportPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const item: ExportPresetItem = {
      id: `custom_exp_${Date.now()}`,
      name: trimmed,
      description: `${format.split('/')[1]?.toUpperCase()} · ${dpi} DPI · ${colorSpace}`,
      settings: buildCurrentSettingsSnapshot(),
    };
    const next = [item, ...customPresets];
    setCustomPresets(next);
    saveCustomExportPresets(next);
    setActivePresetId(item.id);
    setNewPresetName('');
    setSavingPreset(false);
  };

  const handleDeleteCustomExportPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomExportPresets(next);
    if (activePresetId === id) setActivePresetId(null);
  };

  const buildCurrentExportOptions = (): ExportModalOptions => ({
    mode,
    batchIds: selectedBatchIds,
    filename: sanitizeExportFilenameStem(filename, 'LiteCanvas_导出'),
    filenameTemplate: filenameTemplate.trim() || '{name}',
    format,
    quality: quality / 100,
    scale: sizeMode === '2x' ? 2 : 1,
    targetWidth:
      sizeMode === 'custom' || sizeMode === 'long-edge' ? finalOutW : undefined,
    targetHeight:
      sizeMode === 'custom' || sizeMode === 'long-edge' ? finalOutH : undefined,
    maxLongEdgePx: sizeMode === 'long-edge' ? maxLongEdgePx : undefined,
    dpi: Math.max(1, dpi || 72),
    bitDepth,
    colorSpace,
    embedIcc,
    preserveExif,
    stripGps: preserveExif ? stripGps : false,
    exifSourceLayerId: activeExifResolution?.selectedLayerId ?? null,
    directoryHandle,
  });

  const handlePickDirectory = async () => {
    try {
      if (isElectron && window.litecanvasDesktop?.pickDirectory) {
        const dirPath = await window.litecanvasDesktop.pickDirectory();
        if (!dirPath) return;
        const folderName = dirPath.split(/[\\/]/).filter(Boolean).pop() || dirPath;
        setDirectoryHandle({ kind: 'electron-dir', path: dirPath, name: folderName });
        setDirName(folderName);
        return;
      }
      const picker = (
        window as unknown as {
          showDirectoryPicker?: () => Promise<{ name: string }>;
        }
      ).showDirectoryPicker;
      if (!picker) return;
      const handle = await picker();
      setDirectoryHandle(handle);
      setDirName(handle.name || '已选目录');
    } catch {
      // User cancelled picker
    }
  };

  const sampleBatchPreviewName = formatBatchExportFilename(filenameTemplate, {
    baseName: batchItems[0]?.title || projectName || 'photo',
    index: 0,
    format,
  });

  return (
    <ModalShell
      title={mode === 'batch' ? '批量导出照片' : '导出图片'}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      closeOnBackdrop={false}
      disableClose={isExporting}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveLastExportSettings(buildCurrentSettingsSnapshot());
          onExport(buildCurrentExportOptions());
        }}
        className="flex flex-col max-h-[calc(100vh-5.5rem)]"
      >
        <div className="p-4 space-y-3 flex-1 overflow-y-auto studio-scroll">
        {batchItems.length > 1 && (
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#121418] rounded-lg">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'single'
                  ? 'bg-[#252934] text-white'
                  : 'text-[#8E96A4] hover:text-white'
              }`}
            >
              导出当前照片
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'batch'
                  ? 'bg-[#252934] text-white'
                  : 'text-[#8E96A4] hover:text-white'
              }`}
            >
              批量导出多张 ({selectedBatchIds.length}/{batchItems.length})
            </button>
          </div>
        )}

        {/* Export Presets Row */}
        <div className="space-y-1.5 p-2.5 rounded-lg bg-[#14161B] border border-white/[0.08]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#9BA3B0]">
              导出预设方案
            </span>
            {!savingPreset ? (
              <button
                type="button"
                onClick={() => setSavingPreset(true)}
                className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>存为导出预设</span>
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  autoFocus
                  placeholder="预设名称..."
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCustomExportPreset();
                    }
                    if (e.key === 'Escape') setSavingPreset(false);
                  }}
                  className="bg-[#121418] border border-blue-500/60 rounded px-2 py-0.5 text-[11px] text-white w-28 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveCustomExportPreset}
                  className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-medium"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setSavingPreset(false)}
                  className="px-1.5 py-0.5 rounded bg-[#252934] text-[#9BA3B0] text-[10px]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {allExportPresets.map((preset) => (
              <div
                key={preset.id}
                className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-md border text-[11px] transition-colors ${
                  activePresetId === preset.id
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#1B1E25] border-white/[0.08] text-[#C8CDD6] hover:border-white/25'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applyExportPreset(preset)}
                  title={preset.description}
                  className="text-left min-w-0 flex-1"
                >
                  <div className="font-medium leading-tight truncate">{preset.name}</div>
                  <div className="text-[9px] text-[#8E96A4] leading-tight truncate">
                    {preset.description}
                  </div>
                </button>
                {!preset.builtin && (
                  <button
                    type="button"
                    aria-label={`删除导出预设 ${preset.name}`}
                    onClick={() => handleDeleteCustomExportPreset(preset.id)}
                    className="p-0.5 rounded text-[#7D8594] hover:text-red-400 shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Preview + Naming / Batch Checklist */}
        <div className="grid grid-cols-1 md:grid-cols-[172px_1fr] gap-3 items-start">
          {projectState && imageCache && (
            <div className="p-2 rounded-lg bg-[#121418] border border-white/[0.08] space-y-1.5">
              <div className="aspect-[4/3] w-full rounded bg-black/60 overflow-hidden flex items-center justify-center relative">
                <canvas
                  ref={previewCanvasRef}
                  data-testid="export-preview-canvas"
                  className="max-w-full max-h-full object-contain"
                />
                <span
                  className={`absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                    previewOriginal
                      ? 'bg-amber-500 text-black'
                      : 'bg-blue-600/85 text-white'
                  }`}
                >
                  {previewOriginal ? '原图' : '调整后'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOriginal((v) => !v)}
                className="w-full py-1 rounded bg-[#1E222B] hover:bg-[#272C37] text-[10px] text-[#D0D5DD] flex items-center justify-center gap-1"
              >
                <Eye className="w-3 h-3 text-blue-400" />
                <span>{previewOriginal ? '查看调整后效果' : '对比原图效果'}</span>
              </button>
            </div>
          )}

          <div className={projectState && imageCache ? '' : 'md:col-span-2'}>
            {mode === 'single' ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="export-name" className="text-xs text-[#A0A8B5]">
                    文件名
                  </label>
                  <span className="text-[10px] font-mono-tabular text-[#8E96A4] truncate max-w-[200px]">
                    输出: {sanitizeExportFilenameStem(filename)}.{getExtensionForFormat(format)}
                  </span>
                </div>
                <input
                  id="export-name"
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A0A8B5]">选择要批量导出的照片</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedBatchIds(
                        selectedBatchIds.length === batchItems.length
                          ? []
                          : batchItems.map((b) => b.id)
                      )
                    }
                    className="text-[11px] text-blue-400 hover:text-blue-300"
                  >
                    {selectedBatchIds.length === batchItems.length ? '取消全选' : '全选'}
                  </button>
                </div>
                <div className="max-h-24 overflow-y-auto studio-scroll bg-[#121418] border border-white/[0.08] rounded-lg p-2 space-y-1">
                  {batchItems.map((item) => {
                    const checked = selectedBatchIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-white/[0.04] text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedBatchIds((prev) =>
                                e.target.checked
                                  ? [...prev, item.id]
                                  : prev.filter((id) => id !== item.id)
                              )
                            }
                            className="accent-blue-500"
                          />
                          <span className="truncate text-white">{item.title}</span>
                        </span>
                        <span className="text-[10px] font-mono-tabular text-[#8E96A4] shrink-0">
                          {item.width}×{item.height}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor="batch-name-tpl" className="text-[#A0A8B5]">
                      批量命名模板（支持 {'{name}'} {'{index}'} {'{date}'}）
                    </label>
                    <span className="font-mono-tabular text-[#8E96A4] truncate max-w-[180px]">
                      示例: {sampleBatchPreviewName}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="batch-name-tpl"
                      type="text"
                      value={filenameTemplate}
                      onChange={(e) => setFilenameTemplate(e.target.value)}
                      className="flex-1 bg-[#121418] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs font-mono-tabular text-white focus:outline-none focus:border-blue-500"
                    />
                    {(['{name}_{index}', '{date}_{name}_{index}'] as const).map((tpl) => (
                      <button
                        key={tpl}
                        type="button"
                        onClick={() => setFilenameTemplate(tpl)}
                        className="px-2 py-1 rounded bg-[#23262F] hover:bg-[#2E323E] text-[10px] font-mono-tabular text-[#C8CDD6]"
                      >
                        {tpl === '{name}_{index}' ? '序号' : '日期+序号'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-[#A0A8B5] block">导出格式</span>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                { id: 'image/jpeg', label: 'JPEG', desc: '小体积·照片' },
                { id: 'image/png', label: 'PNG', desc: '无损·透明' },
                { id: 'image/webp', label: 'WebP', desc: '现代压缩' },
                { id: 'image/tiff', label: 'TIFF', desc: '无损·后期' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormat(f.id)}
                className={`p-2 rounded-lg border text-left transition-colors ${
                  format === f.id
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#14161B] border-white/[0.08] text-[#C8CDD6]'
                }`}
              >
                <div className="text-xs font-semibold">{f.label}</div>
                <div className="text-[10px] text-[#8E96A4]">{f.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {(format === 'image/jpeg' || format === 'image/webp') && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="export-quality" className="text-[#A0A8B5]">
                画质压缩质量 (0–100)
              </label>
              <span className="font-mono-tabular text-white">{quality}%</span>
            </div>
            <input
              id="export-quality"
              type="range"
              min={0}
              max={100}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        )}

        {format === 'image/tiff' && (
          <div className="space-y-1.5">
            <span className="text-xs text-[#A0A8B5] block">TIFF 位深度</span>
            <div className="grid grid-cols-2 gap-2">
              {([16, 8] as const).map((bd) => {
                const true16 = projectState ? hasTrue16BitSourceForProject(projectState) : false;
                return (
                  <button
                    key={bd}
                    type="button"
                    onClick={() => setBitDepth(bd)}
                    className={`py-1.5 px-2 text-xs font-medium rounded-lg border ${
                      bitDepth === bd
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#14161B] border-white/[0.08] text-[#A0A8B5]'
                    }`}
                  >
                    {bd === 16
                      ? true16
                        ? '16-bit 真原生管线（RAW 16-bit）'
                        : '16-bit 容器（8-bit 管线扩展）'
                      : '8-bit RGB（通用）'}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Output Pixel Size */}
        <div className="space-y-2 p-3 rounded-lg bg-[#14161B] border border-white/[0.08]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs text-[#A0A8B5]">输出尺寸</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'original', label: '原始尺寸' },
                  { id: 'long-edge', label: '限制长边' },
                  { id: '2x', label: '2× 放大' },
                  { id: 'custom', label: '自定义像素' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSizeMode(opt.id)}
                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                    sizeMode === opt.id
                      ? 'bg-blue-600/25 border-blue-500 text-white'
                      : 'bg-[#1B1E25] border-white/[0.08] text-[#A0A8B5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {sizeMode === 'long-edge' && (
            <div className="flex items-center gap-2 pt-1">
              <label htmlFor="export-long-edge" className="text-[11px] text-[#8E96A4]">
                长边上限 (px)
              </label>
              <input
                id="export-long-edge"
                type="number"
                min={256}
                max={12000}
                value={maxLongEdgePx}
                onChange={(e) =>
                  setMaxLongEdgePx(
                    Math.max(256, Math.min(12000, Number(e.target.value) || 2048))
                  )
                }
                className="w-24 bg-[#121418] border border-white/[0.12] rounded px-2 py-1 text-xs font-mono-tabular text-white"
              />
              {[1200, 2048, 4096].map((px) => (
                <button
                  key={px}
                  type="button"
                  onClick={() => setMaxLongEdgePx(px)}
                  className={`px-2 py-1 rounded text-[10px] font-mono-tabular ${
                    maxLongEdgePx === px
                      ? 'bg-blue-600 text-white'
                      : 'bg-[#23262F] text-[#9BA3B0]'
                  }`}
                >
                  {px}px
                </button>
              ))}
            </div>
          )}

          {sizeMode === 'custom' && mode === 'single' && (
            <div className="flex items-center gap-2 pt-1">
              <div className="flex-1 flex items-center gap-1.5">
                <label htmlFor="export-w" className="text-[11px] text-[#8E96A4]">
                  宽
                </label>
                <input
                  id="export-w"
                  type="number"
                  min={16}
                  max={12000}
                  value={targetWidth}
                  onChange={(e) => {
                    const nw = Math.max(16, Math.min(12000, Number(e.target.value) || 16));
                    setTargetWidth(nw);
                    if (keepRatio) {
                      setTargetHeight(Math.max(16, Math.round(nw / aspect)));
                    }
                  }}
                  className="w-full bg-[#121418] border border-white/[0.12] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => setKeepRatio((v) => !v)}
                aria-label={keepRatio ? '解锁比例' : '锁定比例'}
                className={`p-1.5 rounded border ${
                  keepRatio
                    ? 'border-blue-500/60 bg-blue-600/20 text-blue-300'
                    : 'border-white/[0.1] text-[#8E96A4]'
                }`}
              >
                {keepRatio ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
              </button>
              <div className="flex-1 flex items-center gap-1.5">
                <label htmlFor="export-h" className="text-[11px] text-[#8E96A4]">
                  高
                </label>
                <input
                  id="export-h"
                  type="number"
                  min={16}
                  max={12000}
                  value={targetHeight}
                  onChange={(e) => {
                    const nh = Math.max(16, Math.min(12000, Number(e.target.value) || 16));
                    setTargetHeight(nh);
                    if (keepRatio) {
                      setTargetWidth(Math.max(16, Math.round(nh * aspect)));
                    }
                  }}
                  className="w-full bg-[#121418] border border-white/[0.12] rounded px-2 py-1 text-xs font-mono-tabular text-white"
                />
              </div>
            </div>
          )}
        </div>

        {/* Independent DPI + Color Space */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="export-dpi" className="text-xs text-[#A0A8B5]">
                输出 DPI
              </label>
              <div className="flex gap-1">
                {[72, 150, 300].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDpi(preset)}
                    className={`px-1.5 py-0.5 text-[10px] font-mono-tabular rounded ${
                      dpi === preset
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#252934] text-[#9BA3B0] hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <input
              id="export-dpi"
              type="number"
              min={1}
              max={2400}
              value={dpi}
              onChange={(e) => setDpi(Math.max(1, Number(e.target.value) || 72))}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs font-mono-tabular text-white"
            />
            <div className="text-[10px] text-[#7D8594]">
              仅修改物理打印密度元数据，不改变像素宽高
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="export-colorspace" className="text-xs text-[#A0A8B5]">
              色彩空间
            </label>
            <select
              id="export-colorspace"
              value={colorSpace}
              onChange={(e) => setColorSpace(e.target.value as ColorSpaceProfile)}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="sRGB">sRGB (网页与通用推荐)</option>
              <option value="Display P3">Display P3 (广色域显示)</option>
              <option value="Adobe RGB">Adobe RGB (印刷后期)</option>
            </select>
            <div className="text-[10px] text-[#7D8594]">
              导出目录：
              {dirName
                ? dirName
                : isElectron
                  ? '导出时弹出保存路径'
                  : '浏览器默认下载位置'}
            </div>
          </div>
        </div>

        {/* Metadata Controls & Live Policy Visualization */}
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              className={`flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs ${
                format === 'image/webp' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <span className="text-[#C8CDD6]">嵌入 ICC 色彩配置文件</span>
              <input
                type="checkbox"
                disabled={format === 'image/webp'}
                checked={format === 'image/webp' ? false : embedIcc}
                onChange={(e) => setEmbedIcc(e.target.checked)}
                className="accent-blue-500"
              />
            </label>
            <label
              className={`flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs ${
                format === 'image/webp' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <span className="text-[#C8CDD6]">保留相机 EXIF 信息</span>
              <input
                type="checkbox"
                disabled={format === 'image/webp'}
                checked={format === 'image/webp' ? false : preserveExif}
                onChange={(e) => setPreserveExif(e.target.checked)}
                className="accent-blue-500"
              />
            </label>
          </div>
          {format !== 'image/webp' && preserveExif && (
            <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs cursor-pointer">
              <span className="text-[#C8CDD6]">
                移除 GPS 地理坐标隐私（保留相机/镜头 EXIF，不写入经纬度）
              </span>
              <input
                type="checkbox"
                checked={stripGps}
                onChange={(e) => setStripGps(e.target.checked)}
                className="accent-blue-500"
              />
            </label>
          )}

          {/* Metadata Policy Summary + Multi-layer EXIF Source Picker */}
          <div
            data-testid="export-metadata-policy"
            className="p-2.5 rounded-lg bg-[#121418] border border-white/[0.08] space-y-1.5 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-[#C8CDD6] font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>元数据与隐私策略预览</span>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {metadataPolicy.badges.map((b) => (
                  <span
                    key={b.label}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      b.tone === 'good'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : b.tone === 'warn'
                          ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          : 'bg-white/10 text-[#A0A8B5]'
                    }`}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
            </div>
            <div className="text-[10px] text-[#8E96A4] space-y-0.5">
              <div>EXIF：{metadataPolicy.exifStatus}</div>
              <div>位置隐私：{metadataPolicy.gpsStatus}</div>
              <div>色彩描述：{metadataPolicy.iccStatus}</div>
            </div>
            {mode === 'single' &&
              activeExifResolution &&
              activeExifResolution.candidates.length > 1 && (
                <div className="pt-1 flex items-center justify-between gap-2 border-t border-white/[0.06]">
                  <label
                    htmlFor="export-exif-source"
                    className="text-[10px] text-[#9BA3B0] shrink-0"
                  >
                    多图层 EXIF 来源：
                  </label>
                  <select
                    id="export-exif-source"
                    value={activeExifResolution.selectedLayerId || ''}
                    onChange={(e) => setSelectedExifLayerId(e.target.value)}
                    className="flex-1 min-w-0 bg-[#1B1E25] border border-white/[0.12] rounded px-2 py-0.5 text-[10px] text-white"
                  >
                    {activeExifResolution.candidates.map((cand) => (
                      <option key={cand.layerId} value={cand.layerId}>
                        {cand.layerName} ({cand.summary})
                      </option>
                    ))}
                  </select>
                </div>
              )}
          </div>
        </div>

        {/* Batch Progress / Failed Item Retry Bar */}
        {batchProgress && (
          <div
            data-testid="batch-export-progress"
            className="p-3 rounded-lg bg-[#121418] border border-blue-500/30 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="text-white font-medium">
                {batchProgress.cancelled
                  ? '批量导出已取消'
                  : isExporting
                    ? `正在导出：${batchProgress.currentName}`
                    : `批量导出完成：${batchProgress.completed}/${batchProgress.total}`}
              </span>
              <span className="font-mono-tabular text-[#9BA3B0]">
                {batchProgress.completed}/{batchProgress.total}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all"
                style={{
                  width: `${
                    batchProgress.total > 0
                      ? Math.round(
                          (batchProgress.completed / batchProgress.total) * 100
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            {isExporting && onCancelBatchExport && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onCancelBatchExport}
                  className="px-2.5 py-1 rounded bg-rose-600/20 border border-rose-500/40 text-[11px] text-rose-200 hover:bg-rose-600/35"
                >
                  取消剩余导出
                </button>
              </div>
            )}
            {!isExporting && batchProgress.failedItems.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-white/[0.08]">
                <div className="flex items-center justify-between text-[11px] text-amber-300">
                  <span>以下 {batchProgress.failedItems.length} 张导出失败：</span>
                  {onRetryFailedBatch && (
                    <button
                      type="button"
                      onClick={() =>
                        onRetryFailedBatch(
                          batchProgress.failedItems.map((f) => f.id),
                          buildCurrentExportOptions()
                        )
                      }
                      className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 hover:bg-amber-500/35"
                    >
                      重试失败项
                    </button>
                  )}
                </div>
                {batchProgress.failedItems.map((f) => (
                  <div
                    key={f.id}
                    className="text-[10px] text-[#C8CDD6] truncate"
                  >
                    • {f.title}：{f.error}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        </div>

        {/* Sticky Export Action Footer */}
        <div className="px-4 py-3 border-t border-white/[0.08] bg-[#14171D] space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5 min-w-0">
              <span className="text-[#8E96A4] block text-[11px]">
                输出规格预览 · 估计文件大小：
                <strong className="text-white font-mono-tabular">
                  {estimateFileSize(
                    finalOutW,
                    finalOutH,
                    format,
                    quality,
                    bitDepth
                  )}
                </strong>
              </span>
              <span className="font-mono-tabular text-white font-medium block truncate">
                {mode === 'batch'
                  ? `${selectedBatchIds.length} 张照片 · ${dpi} DPI · ${colorSpace}`
                  : `${finalOutW} × ${finalOutH} px · ${dpi} DPI · ${colorSpace}`}
                {format === 'image/tiff' ? ` · ${bitDepth}-bit` : ''}
              </span>
            </div>
            {supportsDirectoryPicker && (
              <button
                type="button"
                onClick={handlePickDirectory}
                className="px-2.5 py-1.5 rounded bg-[#23262F] hover:bg-[#2F3340] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{dirName ? `目录: ${dirName}` : '选择输出目录...'}</span>
              </button>
            )}
          </div>

          <div className="flex justify-end gap-2">
            {isExporting && mode === 'single' && onCancelExport ? (
              <button
                type="button"
                onClick={onCancelExport}
                className="px-4 py-1.5 text-xs rounded-lg bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600/35 text-rose-200"
              >
                停止导出
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
              >
                取消
              </button>
            )}
            <button
              type="submit"
              disabled={isExporting || (mode === 'batch' && selectedBatchIds.length === 0)}
              className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {isExporting
                  ? '正在导出...'
                  : mode === 'batch'
                    ? `批量导出 (${selectedBatchIds.length})`
                    : '导出并保存'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- 5. Keyboard Shortcuts / Help Modal ---------------- */
export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const isMac = isMacPlatform();
  return (
    <ModalShell
      title="LiteCanvas v1.1.4 · 快捷键与操作指南"
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="p-5 space-y-3">
        <div className="space-y-4 max-h-[65vh] overflow-y-auto studio-scroll pr-1">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.id} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#8E96A4]">
                {group.title}
              </h3>
              <div className="divide-y divide-white/[0.06] rounded-lg bg-[#14161B] border border-white/[0.06] px-3">
                {group.items.map((item) => (
                  <div
                    key={item.id}
                    className="py-2 flex items-center justify-between gap-4 text-xs"
                  >
                    <span className="text-[#C8CDD6]">{item.desc}</span>
                    <kbd className="px-2 py-0.5 rounded bg-[#121418] border border-white/10 font-mono-tabular text-[11px] text-blue-300 shrink-0">
                      {formatShortcut(item.pattern, isMac)}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className="pt-2 flex items-center justify-between gap-3">
          <span className="text-[11px] text-[#8E96A4]">
            当前版本 v1.1.4 · 纯本地非破坏性工作台
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
          >
            知道了
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

/* ---------------- 6. Crash Recovery Prompt Modal ---------------- */
export const CrashRecoveryModal: React.FC<{
  projectName: string;
  savedAt?: number;
  onRecover: () => void;
  onDiscard: () => void;
}> = ({ projectName, savedAt, onRecover, onDiscard }) => {
  const timeStr = savedAt
    ? new Date(savedAt).toLocaleString('zh-CN', { hour12: false })
    : '最近一次编辑';

  return (
    <ModalShell
      title="检测到未正常保存的编辑会话"
      onClose={onDiscard}
      closeOnBackdrop={false}
      showCloseButton={false}
    >
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-amber-100">
              是否恢复上次未完成的自动暂存内容？
            </div>
            <div className="text-[#C8CDD6] leading-relaxed">
              项目：<strong className="text-white">{projectName}</strong>
              <br />
              自动保存时间：<span className="font-mono-tabular">{timeStr}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onDiscard}
            className="px-4 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            忽略并开启新工作区
          </button>
          <button
            type="button"
            onClick={onRecover}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复上次编辑状态</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

/* ---------------- 7. Dirty Tab / App Exit Confirmation Modal ---------------- */
export const DirtyCloseConfirmModal: React.FC<{
  dirtyDocNames: string[];
  mode: 'single' | 'batch-reject' | 'app-quit';
  onSaveAndClose: () => void;
  onDiscardAndClose: () => void;
  onCancel: () => void;
}> = ({ dirtyDocNames, mode, onSaveAndClose, onDiscardAndClose, onCancel }) => {
  const title =
    mode === 'batch-reject'
      ? '确认移除未保存的淘汰照片？'
      : mode === 'app-quit'
        ? '退出前是否保存工作区更改？'
        : '关闭前是否保存项目更改？';
  const summaryNames =
    dirtyDocNames.length <= 3
      ? dirtyDocNames.join('、')
      : `${dirtyDocNames.slice(0, 3).join('、')} 等 ${dirtyDocNames.length} 个标签页`;

  return (
    <ModalShell title={title} onClose={onCancel} closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs leading-relaxed">
            <div className="font-semibold text-amber-100">
              {mode === 'batch-reject'
                ? '以下淘汰照片包含尚未保存为 .lcp 项目的编辑更改：'
                : mode === 'app-quit'
                  ? '以下打开的文档包含尚未保存为 .lcp 项目的编辑更改：'
                  : '当前文档包含尚未保存为 .lcp 项目的编辑更改：'}
            </div>
            <div className="text-[#D0D5DD] break-all">{summaryNames}</div>
            <div className="text-[#9BA3B0]">
              仅导出成品图片不会保存图层与调色参数，直接{mode === 'app-quit' ? '退出' : '关闭'}将丢失本次未归档编辑。
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onDiscardAndClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-red-200 flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{mode === 'app-quit' ? '放弃更改并退出' : '不保存直接关闭'}</span>
          </button>
          <button
            type="button"
            onClick={onSaveAndClose}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{mode === 'app-quit' ? '保存工作区 .lcp 并退出' : '保存 .lcp 并关闭'}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

/* ---------------- 8. Non-Portable Asset .lcp Save Confirmation Modal ---------------- */
export const NonPortableLcpConfirmModal: React.FC<{
  assetNames: string[];
  onConfirmSaveAnyway: () => void;
  onCancel: () => void;
}> = ({ assetNames, onConfirmSaveAnyway, onCancel }) => {
  const preview =
    assetNames.length <= 4
      ? assetNames.join('、')
      : `${assetNames.slice(0, 4).join('、')} 等 ${assetNames.length} 个素材`;

  return (
    <ModalShell
      title="检测到无法自包含打包的临时素材"
      onClose={onCancel}
      closeOnBackdrop={false}
    >
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1.5 text-xs leading-relaxed">
            <div className="font-semibold text-amber-100">
              以下图片缓存无法写入自包含 `.lcp` 工程包：
            </div>
            <div className="text-[#D0D5DD] break-all">{preview}</div>
            <div className="text-[#9BA3B0]">
              这些素材来自已失效的临时缓存或未能完成二进制转换。若继续保存，重新打开 `.lcp` 时将无法恢复其像素（仅保留调色参数与图层结构）。
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            取消保存
          </button>
          <button
            type="button"
            onClick={onConfirmSaveAnyway}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white"
          >
            已知晓，仍然保存 .lcp
          </button>
        </div>
      </div>
    </ModalShell>
  );
};


