import React, { useEffect, useState } from 'react';
import { BarChart3, Camera, Check, Copy, MapPin, Sparkles } from 'lucide-react';
import { webgl2Engine } from '../engine/webglPipeline';
import type { DesktopGpuInfoSnapshot } from '../types/desktop';
import type { AssetRecord, RawPipelineStage } from '../types/editor';

interface InfoTabProps {
  asset: AssetRecord | null;
  canUpgradeRaw?: boolean;
  isUpgradingRaw?: boolean;
  onUpgradeRawFullRes?: () => void;
  onOpenPhotoStats?: () => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDecodeEngine(engine?: string): string {
  if (engine === 'libraw-native') return 'LibRaw 原生多线程 C++ Node-API 引擎 (OpenMP)';
  if (engine === 'dcraw-emu') return 'LibRaw dcraw_emu 多线程引擎 (OpenMP + SIMD)';
  if (engine === 'libraw') return 'LibRaw 0.22.1 原生传感器显影 (桌面端 Worker)';
  if (engine === 'libraw-wasm') return 'LibRaw 0.22.1 WASM 原生显影 (Web Worker)';
  if (engine === 'dcraw') return 'dcraw 原生加速传感器显影';
  if (engine === 'embedded-preview') return 'RAW 内嵌全分辨率预览';
  if (engine === 'web') return '浏览器标准解码';
  return '—';
}

function formatRawStage(stage?: RawPipelineStage): string {
  if (stage === 'embedded-preview') return '极速预览 (Stage A · 内嵌 JPEG)';
  if (stage === 'working-proxy') return '工作分辨率代理 (Stage B · 流畅编辑)';
  if (stage === 'full') return '全分辨率传感器原片 (Stage C)';
  return '—';
}

function summarizeGpuRenderer(rawRenderer: string): string {
  if (!rawRenderer) return 'GPU 硬件加速';
  if (/swiftshader/i.test(rawRenderer)) return 'SwiftShader';
  if (/llvmpipe/i.test(rawRenderer)) return 'llvmpipe';
  const angleMatch = rawRenderer.match(/ANGLE\s*\([^,]+,\s*([^,()]+)/i);
  if (angleMatch?.[1]) {
    return angleMatch[1].trim();
  }
  return rawRenderer.length > 36 ? `${rawRenderer.slice(0, 33)}...` : rawRenderer;
}

export const InfoTab: React.FC<InfoTabProps> = ({
  asset,
  canUpgradeRaw,
  isUpgradingRaw,
  onUpgradeRawFullRes,
  onOpenPhotoStats,
}) => {
  const [copiedGps, setCopiedGps] = useState(false);
  const [desktopGpu, setDesktopGpu] = useState<DesktopGpuInfoSnapshot | null>(null);

  useEffect(() => {
    const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (!desktop?.isElectron || !desktop.getGpuInfo) return;
    let active = true;
    desktop
      .getGpuInfo()
      .then((info) => {
        if (active && info) setDesktopGpu(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!asset) {
    return (
      <div className="p-4 space-y-3 text-xs text-[#8E96A4] leading-relaxed">
        <p>当前画布为空白项目，导入或打开照片后可查看完整的 EXIF、GPS 与 RAW 原始参数。</p>
        {onOpenPhotoStats && (
          <button
            type="button"
            onClick={onOpenPhotoStats}
            className="w-full py-2 px-3 rounded-lg bg-[#1F232C] hover:bg-[#282D38] border border-white/[0.1] text-[#E4E7EC] font-medium flex items-center justify-center gap-1.5 transition-colors"
          >
            <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
            <span>打开摄影统计分析</span>
          </button>
        )}
      </div>
    );
  }

  const exif = asset.exif;
  const isRaw = Boolean(exif?.fileFormat?.startsWith('RAW'));
  const rawParams = exif?.rawParams;
  const gps = exif?.gps;

  const cameraDisplay =
    [exif?.cameraMake, exif?.cameraModel].filter(Boolean).join(' ') || '未记录';
  const focalDisplay = exif?.focalLength
    ? exif.focalLengthIn35mm && exif.focalLengthIn35mm !== exif.focalLength
      ? `${exif.focalLength} (等效 ${exif.focalLengthIn35mm})`
      : exif.focalLength
    : '—';

  const coreExifRows: Array<{ label: string; value: string }> = [
    { label: '相机型号', value: cameraDisplay },
    { label: '镜头型号', value: exif?.lensModel || '未记录' },
    { label: '焦距', value: focalDisplay },
    { label: '光圈', value: exif?.aperture || '—' },
    { label: '快门速度', value: exif?.shutterSpeed || '—' },
    { label: 'ISO', value: exif?.iso ? `ISO ${exif.iso}` : '—' },
    { label: '曝光补偿', value: exif?.exposureBias || '—' },
    { label: '拍摄时间', value: exif?.dateTimeOriginal || '未记录' },
  ];

  const rawStage = asset.rawStage ?? rawParams?.rawStage;
  const rawRows: Array<{ label: string; value: string }> = [];
  if (isRaw || rawParams?.cfaPattern || rawParams?.sensorWidth) {
    if (rawParams?.rawFormat) rawRows.push({ label: 'RAW 格式', value: rawParams.rawFormat });
    if (rawParams?.decodeEngine) {
      rawRows.push({ label: '显影引擎', value: formatDecodeEngine(rawParams.decodeEngine) });
    }
    if (rawStage) {
      rawRows.push({ label: '显影阶段', value: formatRawStage(rawStage) });
    }
    if (rawParams?.sensorWidth && rawParams?.sensorHeight) {
      rawRows.push({
        label: '传感器原始尺寸',
        value: `${rawParams.sensorWidth} × ${rawParams.sensorHeight} px`,
      });
    }
    if (rawParams?.cfaPattern) {
      rawRows.push({ label: 'Bayer 阵列', value: rawParams.cfaPattern });
    }
    const rawBps = rawParams?.bitsPerSample ?? (exif?.bitDepth && exif.bitDepth >= 10 ? exif.bitDepth : undefined);
    rawRows.push({
      label: '传感器位深',
      value: rawBps ? `${rawBps}-bit` : '未记录',
    });
    if (rawParams?.compression) {
      rawRows.push({ label: '压缩方式', value: rawParams.compression });
    }
    if (rawParams?.dngVersion) {
      rawRows.push({ label: 'DNG 版本', value: rawParams.dngVersion });
    }
    if (rawParams?.whiteBalanceMode) {
      rawRows.push({ label: '机内白平衡', value: rawParams.whiteBalanceMode });
    }
    if (rawParams?.cameraMultipliers) {
      rawRows.push({ label: '机内 RGB 乘数', value: rawParams.cameraMultipliers });
    }
    if (rawParams?.asShotNeutral) {
      rawRows.push({ label: 'As-Shot 中性值', value: rawParams.asShotNeutral });
    }
    if (rawParams?.daylightMultipliers) {
      rawRows.push({ label: '日光参考乘数', value: rawParams.daylightMultipliers });
    }
    if (rawParams?.blackLevel || rawParams?.whiteLevel) {
      rawRows.push({
        label: '黑 / 白电平',
        value: `${rawParams?.blackLevel || '—'} / ${rawParams?.whiteLevel || '—'}`,
      });
    }
    if (rawParams?.exposureProgram) {
      rawRows.push({ label: '曝光程序', value: rawParams.exposureProgram });
    }
    if (rawParams?.meteringMode) {
      rawRows.push({ label: '测光模式', value: rawParams.meteringMode });
    }
    if (rawParams?.colorSpace) {
      rawRows.push({ label: 'RAW 色彩空间', value: rawParams.colorSpace });
    }
  }

  const shootingControlRows: Array<{ label: string; value: string }> =
    !isRaw && !(rawParams?.cfaPattern || rawParams?.sensorWidth)
      ? [
          ...(rawParams?.exposureProgram
            ? [{ label: '曝光程序', value: rawParams.exposureProgram }]
            : []),
          ...(rawParams?.meteringMode
            ? [{ label: '测光模式', value: rawParams.meteringMode }]
            : []),
          ...(rawParams?.whiteBalanceMode
            ? [{ label: '白平衡模式', value: rawParams.whiteBalanceMode }]
            : []),
        ]
      : [];

  const gpuDiag = webgl2Engine.getDiagnostics();
  const gpuShort = summarizeGpuRenderer(gpuDiag.renderer);
  const vramMb = Math.round(gpuDiag.totalGpuBytes / (1024 * 1024));
  const hwAccelTag =
    desktopGpu && !desktopGpu.hardwareAcceleration ? ' · 软件回退' : '';
  const engineSummary = gpuDiag.available
    ? `WebGL2 · ${gpuShort}${gpuDiag.isSoftwareRenderer ? ' (软件渲染)' : ''}${hwAccelTag}${vramMb > 0 ? ` · ${vramMb} MB` : ''}`
    : 'Canvas 2D (CPU)';

  const fileSpecRows: Array<{ label: string; value: string }> = [
    { label: '文件名称', value: exif?.fileName || asset.name },
    { label: '文件格式', value: exif?.fileFormat || 'JPEG / 位图' },
    {
      label: '像素分辨率',
      value: `${exif?.width ?? asset.naturalWidth} × ${exif?.height ?? asset.naturalHeight} px`,
    },
    { label: '文件大小', value: formatFileSize(exif?.fileSizeBytes) },
    {
      label: isRaw ? '传感器位深' : '位深',
      value:
        isRaw && rawParams?.bitsPerSample
          ? `${rawParams.bitsPerSample}-bit`
          : `${exif?.bitDepth ?? 8}-bit`,
    },
    { label: '色彩配置', value: exif?.colorProfile || exif?.rawParams?.colorSpace || 'sRGB IEC61966-2.1' },
    { label: '渲染引擎', value: engineSummary },
  ];

  const handleCopyGps = () => {
    if (!gps) return;
    const text = `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedGps(true);
    setTimeout(() => setCopiedGps(false), 1600);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-[#E4E7EC] truncate">
            EXIF 与拍摄参数
          </span>
        </div>
        {onOpenPhotoStats && (
          <button
            type="button"
            onClick={onOpenPhotoStats}
            aria-label="打开摄影统计"
            className="px-2 py-1 rounded bg-[#1F232C] hover:bg-[#292F3B] border border-white/[0.1] text-[11px] font-medium text-blue-300 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
          >
            <BarChart3 className="w-3 h-3" />
            <span>摄影统计</span>
          </button>
        )}
      </div>

      {/* Quick Exposure Strip */}
      <div className="grid grid-cols-4 divide-x divide-white/[0.06] border-b border-white/[0.08] bg-[#14161B] shrink-0">
        <div className="py-2 px-1.5 text-center">
          <div className="text-[10px] text-[#7D8594]">焦距</div>
          <div className="text-[11px] font-mono-tabular font-semibold text-[#E4E7EC] truncate">
            {exif?.focalLength || '—'}
          </div>
        </div>
        <div className="py-2 px-1.5 text-center">
          <div className="text-[10px] text-[#7D8594]">光圈</div>
          <div className="text-[11px] font-mono-tabular font-semibold text-[#E4E7EC] truncate">
            {exif?.aperture || '—'}
          </div>
        </div>
        <div className="py-2 px-1.5 text-center">
          <div className="text-[10px] text-[#7D8594]">快门</div>
          <div className="text-[11px] font-mono-tabular font-semibold text-[#E4E7EC] truncate">
            {exif?.shutterSpeed || '—'}
          </div>
        </div>
        <div className="py-2 px-1.5 text-center">
          <div className="text-[10px] text-[#7D8594]">ISO</div>
          <div className="text-[11px] font-mono-tabular font-semibold text-[#E4E7EC] truncate">
            {exif?.iso ? `${exif.iso}` : '—'}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll px-3.5 py-2 space-y-4">
        {/* Core Shooting Params */}
        <section aria-label="核心拍摄参数">
          <h3 className="text-[11px] font-semibold text-[#9BA3B0] pb-1.5 border-b border-white/[0.08]">
            拍摄参数
          </h3>
          <div className="divide-y divide-white/[0.05]">
            {coreExifRows.map((row) => (
              <div
                key={row.label}
                className="py-1.5 flex items-center justify-between gap-3 text-xs"
              >
                <span className="text-[#8E96A4] shrink-0">{row.label}</span>
                <span
                  className="text-[#E4E7EC] font-mono-tabular text-right truncate"
                  title={row.value}
                >
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Conditional GPS Section (shown only when GPS exists) */}
        {gps && (
          <section aria-label="GPS 位置信息" data-testid="info-gps-section">
            <div className="pb-1.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                <MapPin className="w-3 h-3" />
                <span>GPS 地理信息</span>
              </span>
              <button
                type="button"
                onClick={handleCopyGps}
                className="text-[10px] text-[#9BA3B0] hover:text-white flex items-center gap-1 whitespace-nowrap"
              >
                {copiedGps ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span className="text-emerald-300">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>复制坐标</span>
                  </>
                )}
              </button>
            </div>
            <div className="divide-y divide-white/[0.05]">
              <div className="py-1.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-[#8E96A4] shrink-0">经纬度</span>
                <span className="text-[#E4E7EC] font-mono-tabular text-right truncate">
                  {gps.formatted}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-[#8E96A4] shrink-0">十进制度数</span>
                <span className="text-[#C8CDD6] font-mono-tabular text-right truncate">
                  {gps.latitude.toFixed(5)}, {gps.longitude.toFixed(5)}
                </span>
              </div>
              {gps.altitudeMeters !== undefined && (
                <div className="py-1.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#8E96A4] shrink-0">海拔高度</span>
                  <span className="text-[#E4E7EC] font-mono-tabular text-right">
                    {gps.altitudeMeters} m
                  </span>
                </div>
              )}
            </div>
          </section>
        )}

        {/* RAW Original Parameters Section */}
        {rawRows.length > 0 && (
          <section aria-label="RAW 原始参数" data-testid="info-raw-section">
            <div className="pb-1.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold text-amber-300">
                RAW 原始参数
              </h3>
              {rawStage && rawStage !== 'full' && canUpgradeRaw && onUpgradeRawFullRes && (
                <button
                  type="button"
                  disabled={isUpgradingRaw}
                  onClick={onUpgradeRawFullRes}
                  className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 border border-amber-400/30 text-[10px] text-amber-200 flex items-center gap-1 whitespace-nowrap transition-colors"
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  <span>{isUpgradingRaw ? '升级中…' : '加载全分辨率原片'}</span>
                </button>
              )}
            </div>
            {rawParams?.decodeWarning && (
              <div className="mt-2 mb-1 px-2.5 py-1.5 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                {rawParams.decodeWarning}
              </div>
            )}
            <div className="divide-y divide-white/[0.05]">
              {rawRows.map((row) => (
                <div
                  key={row.label}
                  className="py-1.5 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-[#8E96A4] shrink-0">{row.label}</span>
                  <span
                    className="text-[#E4E7EC] font-mono-tabular text-right truncate"
                    title={row.value}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Camera Shooting Controls for Non-RAW Files */}
        {shootingControlRows.length > 0 && (
          <section aria-label="相机测光与白平衡">
            <h3 className="text-[11px] font-semibold text-[#9BA3B0] pb-1.5 border-b border-white/[0.08]">
              测光与白平衡设置
            </h3>
            <div className="divide-y divide-white/[0.05]">
              {shootingControlRows.map((row) => (
                <div
                  key={row.label}
                  className="py-1.5 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-[#8E96A4] shrink-0">{row.label}</span>
                  <span className="text-[#E4E7EC] font-mono-tabular text-right truncate">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* File & Color Specs */}
        <section aria-label="文件与色彩规格">
          <h3 className="text-[11px] font-semibold text-[#9BA3B0] pb-1.5 border-b border-white/[0.08]">
            文件规格
          </h3>
          <div className="divide-y divide-white/[0.05]">
            {fileSpecRows.map((row) => (
              <div
                key={row.label}
                className="py-1.5 flex items-start justify-between gap-3 text-xs"
              >
                <span className="text-[#8E96A4] shrink-0">{row.label}</span>
                <span
                  className={
                    row.label === '渲染引擎'
                      ? 'text-[#E4E7EC] font-mono-tabular text-right break-words leading-snug'
                      : 'text-[#E4E7EC] font-mono-tabular text-right truncate'
                  }
                  title={row.value}
                >
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
