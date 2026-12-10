import React, { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  FileCode2,
  FolderOpen,
  Link2,
  Link2Off,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { SAMPLE_PHOTOS } from '../utils/storage';
import type {
  CanvasBackground,
  ColorSpaceProfile,
  RecentFileEntry,
  SamplePhoto,
} from '../types/editor';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-md',
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} bg-[#1A1D24] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden text-[#F1F3F5]`}
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="p-1 rounded-md text-[#9BA3B0] hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate({
      name: name.trim() || '未命名画布',
      width: Math.max(16, width),
      height: Math.max(16, height),
      dpi: Math.max(72, dpi),
      background,
    });
  };

  return (
    <ModalShell title="新建画布" onClose={onClose} maxWidthClass="max-w-lg">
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
              max={8192}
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
              max={8192}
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
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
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
  onSelectSample: (sample: SamplePhoto, asLayer: boolean) => void;
}> = ({
  mode,
  recentFiles,
  onClose,
  onPickLocalImage,
  onPickLocalLcp,
  onSelectRecent,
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
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#D0D5DD]">
              <Clock className="w-3.5 h-3.5 text-[#8E96A4]" />
              <span>最近打开的文件</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {recentFiles.slice(0, 3).map((rf) => (
                <button
                  key={rf.id}
                  type="button"
                  onClick={() => onSelectRecent(rf)}
                  className="p-2 rounded-lg border border-white/[0.08] bg-[#14161B] hover:border-blue-500/60 flex items-center gap-2 text-left transition-colors"
                >
                  <img
                    src={rf.thumbnailSrc}
                    alt={rf.name}
                    className="w-10 h-10 rounded object-cover bg-black/40 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-white truncate">
                      {rf.name}
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#8E96A4]">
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
    <ModalShell title="调整图像 / 画布尺寸" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onApply({ mode, width, height, dpi });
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
              min={1}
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
              min={1}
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
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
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
  format: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
  quality: number;
  scale: number;
  targetWidth?: number;
  targetHeight?: number;
  dpi: number;
  bitDepth: 8 | 16;
  colorSpace: ColorSpaceProfile;
  embedIcc: boolean;
  preserveExif: boolean;
  directoryHandle?: unknown;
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
  batchItems?: Array<{ id: string; title: string; width: number; height: number }>;
  onClose: () => void;
  onExport: (opts: ExportModalOptions) => void;
}> = ({
  projectName,
  width,
  height,
  dpi: initialDpi,
  isExporting,
  initialBatchMode = false,
  batchItems = [],
  onClose,
  onExport,
}) => {
  const [mode, setMode] = useState<'single' | 'batch'>(
    initialBatchMode && batchItems.length > 1 ? 'batch' : 'single'
  );
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(() =>
    batchItems.map((b) => b.id)
  );
  const [filename, setFilename] = useState(projectName || 'LiteCanvas_导出');
  const [format, setFormat] = useState<
    'image/jpeg' | 'image/png' | 'image/webp' | 'image/tiff'
  >('image/jpeg');
  const [quality, setQuality] = useState(92);
  const [sizeMode, setSizeMode] = useState<'original' | '2x' | 'custom'>('original');
  const [targetWidth, setTargetWidth] = useState(width);
  const [targetHeight, setTargetHeight] = useState(height);
  const [keepRatio, setKeepRatio] = useState(true);
  const [dpi, setDpi] = useState(initialDpi || 72);
  const [bitDepth, setBitDepth] = useState<8 | 16>(16);
  const [colorSpace, setColorSpace] = useState<ColorSpaceProfile>('sRGB');
  const [embedIcc, setEmbedIcc] = useState(true);
  const [preserveExif, setPreserveExif] = useState(true);
  const [directoryHandle, setDirectoryHandle] = useState<unknown>(null);
  const [dirName, setDirName] = useState<string>('');

  const aspect = width / Math.max(1, height);
  const isElectron =
    typeof window !== 'undefined' && Boolean(window.litecanvasDesktop?.isElectron);
  const supportsDirectoryPicker =
    isElectron || (typeof window !== 'undefined' && 'showDirectoryPicker' in window);

  const finalOutW =
    sizeMode === '2x'
      ? width * 2
      : sizeMode === 'custom'
        ? Math.max(16, targetWidth)
        : width;
  const finalOutH =
    sizeMode === '2x'
      ? height * 2
      : sizeMode === 'custom'
        ? Math.max(16, targetHeight)
        : height;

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

  return (
    <ModalShell
      title={mode === 'batch' ? '批量导出照片' : '导出图片'}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onExport({
            mode,
            batchIds: selectedBatchIds,
            filename: filename.trim() || 'LiteCanvas_导出',
            format,
            quality: quality / 100,
            scale: sizeMode === '2x' ? 2 : 1,
            targetWidth: sizeMode === 'custom' ? finalOutW : undefined,
            targetHeight: sizeMode === 'custom' ? finalOutH : undefined,
            dpi: Math.max(1, dpi || 72),
            bitDepth,
            colorSpace,
            embedIcc,
            preserveExif,
            directoryHandle,
          });
        }}
        className="p-5 space-y-3.5 max-h-[84vh] overflow-y-auto studio-scroll"
      >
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

        {mode === 'single' ? (
          <div className="space-y-1">
            <label htmlFor="export-name" className="text-xs text-[#A0A8B5]">
              文件名
            </label>
            <input
              id="export-name"
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              className="w-full bg-[#121418] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
        ) : (
          <div className="space-y-1.5">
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
            <div className="max-h-28 overflow-y-auto studio-scroll bg-[#121418] border border-white/[0.08] rounded-lg p-2 space-y-1">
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
          </div>
        )}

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
              {([16, 8] as const).map((bd) => (
                <button
                  key={bd}
                  type="button"
                  onClick={() => setBitDepth(bd)}
                  className={`py-1.5 text-xs font-medium rounded-lg border ${
                    bitDepth === bd
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-[#14161B] border-white/[0.08] text-[#A0A8B5]'
                  }`}
                >
                  {bd}-bit RGB{bd === 16 ? '（推荐后期）' : '（通用）'}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Output Pixel Size */}
        <div className="space-y-2 p-3 rounded-lg bg-[#14161B] border border-white/[0.08]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#A0A8B5]">输出尺寸</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'original', label: '原始尺寸' },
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

        {/* Metadata & Directory Picker */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs cursor-pointer">
            <span className="text-[#C8CDD6]">嵌入 ICC 色彩配置文件</span>
            <input
              type="checkbox"
              checked={embedIcc}
              onChange={(e) => setEmbedIcc(e.target.checked)}
              className="accent-blue-500"
            />
          </label>
          <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs cursor-pointer">
            <span className="text-[#C8CDD6]">保留相机 EXIF 信息</span>
            <input
              type="checkbox"
              checked={preserveExif}
              onChange={(e) => setPreserveExif(e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>

        <div className="p-3 rounded-lg bg-[#14161B] border border-white/[0.06] flex items-center justify-between gap-2 text-xs">
          <div className="space-y-0.5">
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
            <span className="font-mono-tabular text-white font-medium">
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

        <div className="pt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg bg-[#252934] hover:bg-[#2F3442] text-[#D0D5DD]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={isExporting || (mode === 'batch' && selectedBatchIds.length === 0)}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isExporting
                ? '正在生成...'
                : mode === 'batch'
                  ? `批量导出 (${selectedBatchIds.length})`
                  : '导出并保存'}
            </span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- 5. Keyboard Shortcuts / Help Modal ---------------- */
const SHORTCUT_LIST = [
  { keys: 'Ctrl + O', desc: '打开图片 / RAW 或示例图库' },
  { keys: 'Ctrl + S', desc: '保存项目文件 (.lcp)' },
  { keys: 'Ctrl + E', desc: '导出当前照片 / 批量导出' },
  { keys: 'Ctrl + Z / Ctrl + Y', desc: '撤销 / 重做操作' },
  { keys: 'Ctrl + + / Ctrl + -', desc: '放大 / 缩小画布' },
  { keys: 'Ctrl + 0 / Ctrl + 1', desc: '适应窗口 / 100% 原始比例' },
  { keys: 'Alt + ← / Alt + →', desc: '切换到上一张 / 下一张照片' },
  { keys: 'Space + 拖动', desc: '平移查看画布不同区域' },
  { keys: '反斜杠键 \\', desc: '快速切换原图对比模式' },
  { keys: 'W / I / K / S', desc: '白平衡吸管 / 取色器 / 修复画笔 / 仿制图章' },
  { keys: 'G / J / B / E', desc: '线性渐变 / 径向渐变 / 画笔 / 橡皮擦' },
  { keys: 'V / C / T / U / H', desc: '移动 / 裁剪 / 文字 / 形状 / 抓手' },
  { keys: 'Delete', desc: '删除当前选中图层' },
];

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  return (
    <ModalShell title="LiteCanvas 快捷键与操作指南" onClose={onClose}>
      <div className="p-5 space-y-3">
        <div className="divide-y divide-white/[0.06] max-h-[65vh] overflow-y-auto studio-scroll">
          {SHORTCUT_LIST.map((item) => (
            <div
              key={item.keys}
              className="py-2 flex items-center justify-between gap-4 text-xs"
            >
              <span className="text-[#C8CDD6]">{item.desc}</span>
              <kbd className="px-2 py-0.5 rounded bg-[#121418] border border-white/10 font-mono-tabular text-[11px] text-blue-300 shrink-0">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
        <div className="pt-2 flex justify-end">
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
    <ModalShell title="检测到未正常保存的编辑会话" onClose={onDiscard}>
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
