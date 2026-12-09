import React, { useState } from 'react';
import {
  Clock,
  Download,
  FileCode2,
  Link2,
  Link2Off,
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
                {mode === 'open' ? '选择本地照片或 RAW 文件' : '从本地导入图层图片'}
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
    const clean = Math.max(16, Math.min(8192, nextW || 16));
    setWidth(clean);
    if (keepRatio) {
      setHeight(Math.max(16, Math.round(clean / aspect)));
    }
  };

  const handleHeightChange = (nextH: number) => {
    const clean = Math.max(16, Math.min(8192, nextH || 16));
    setHeight(clean);
    if (keepRatio) {
      setWidth(Math.max(16, Math.round(clean * aspect)));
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
              min={16}
              max={8192}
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
              max={8192}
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

/* ---------------- 4. Export Image Modal ---------------- */
export const ExportModal: React.FC<{
  projectName: string;
  width: number;
  height: number;
  isExporting: boolean;
  onClose: () => void;
  onExport: (opts: {
    filename: string;
    format: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
    quality: number;
    scale: number;
    colorSpace: ColorSpaceProfile;
    preserveExif: boolean;
  }) => void;
}> = ({ projectName, width, height, isExporting, onClose, onExport }) => {
  const [filename, setFilename] = useState(projectName || 'LiteCanvas_导出');
  const [format, setFormat] = useState<
    'image/jpeg' | 'image/png' | 'image/webp' | 'image/tiff'
  >('image/jpeg');
  const [quality, setQuality] = useState(92);
  const [scale, setScale] = useState(1);
  const [colorSpace, setColorSpace] = useState<ColorSpaceProfile>('sRGB');
  const [preserveExif, setPreserveExif] = useState(true);

  return (
    <ModalShell title="导出图片" onClose={onClose} maxWidthClass="max-w-lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onExport({
            filename: filename.trim() || 'LiteCanvas_导出',
            format,
            quality: quality / 100,
            scale,
            colorSpace,
            preserveExif,
          });
        }}
        className="p-5 space-y-4"
      >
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

        {format !== 'image/png' && format !== 'image/tiff' && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="export-quality" className="text-[#A0A8B5]">
                画质压缩质量
              </label>
              <span className="font-mono-tabular text-white">{quality}%</span>
            </div>
            <input
              id="export-quality"
              type="range"
              min={10}
              max={100}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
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
          </div>

          <div className="space-y-1">
            <span className="text-xs text-[#A0A8B5] block">导出倍率</span>
            <div className="grid grid-cols-2 gap-1.5">
              {[1, 2].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setScale(s)}
                  className={`py-1.5 text-xs font-mono-tabular rounded-lg border ${
                    scale === s
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-[#14161B] border-white/[0.08] text-[#A0A8B5]'
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#14161B] border border-white/[0.06] text-xs cursor-pointer">
          <span className="text-[#C8CDD6]">元数据选项（保留相机 EXIF 信息）</span>
          <input
            type="checkbox"
            checked={preserveExif}
            onChange={(e) => setPreserveExif(e.target.checked)}
            className="accent-blue-500"
          />
        </label>

        <div className="p-3 rounded-lg bg-[#14161B] border border-white/[0.06] flex items-center justify-between text-xs">
          <span className="text-[#8E96A4]">输出像素尺寸</span>
          <span className="font-mono-tabular text-white font-medium">
            {width * scale} × {height * scale} px · {colorSpace}
          </span>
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
            disabled={isExporting}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExporting ? '正在生成...' : '导出并下载'}</span>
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
  { keys: 'Ctrl + Z / Ctrl + Y', desc: '撤销 / 重做操作' },
  { keys: 'Ctrl + + / Ctrl + -', desc: '放大 / 缩小画布' },
  { keys: 'Ctrl + 0 / Ctrl + 1', desc: '适应窗口 / 100% 原始比例' },
  { keys: 'Space + 拖动', desc: '平移查看画布不同区域' },
  { keys: '反斜杠键 \\', desc: '快速切换原图对比模式' },
  { keys: 'W / G / J', desc: '白平衡吸管 / 线性渐变 / 径向渐变蒙版' },
  { keys: 'V / C / B / E / T / U / H', desc: '移动 / 裁剪 / 画笔 / 橡皮擦 / 文字 / 形状 / 抓手' },
  { keys: 'Delete', desc: '删除当前选中图层' },
];

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  return (
    <ModalShell title="LiteCanvas 快捷键与操作指南" onClose={onClose}>
      <div className="p-5 space-y-3">
        <div className="divide-y divide-white/[0.06]">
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
