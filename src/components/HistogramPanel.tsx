import React, { useMemo } from 'react';
import type { HistogramData } from '../engine/adjustments';
import { useHistogramData } from '../utils/histogramStore';

interface HistogramPanelProps {
  histogram?: HistogramData | null;
  showHighlightWarning: boolean;
  showShadowWarning: boolean;
  onToggleHighlightWarning: () => void;
  onToggleShadowWarning: () => void;
}

function buildChannelPath(
  bins: Uint32Array,
  maxCount: number,
  width: number,
  height: number
): string {
  if (maxCount <= 0) return '';
  const step = 4; // 64 sample points across 0..255 for crisp smooth curve
  let d = `M 0 ${height}`;
  for (let i = 0; i < 256; i += step) {
    let sum = 0;
    for (let j = 0; j < step && i + j < 256; j++) {
      sum += bins[i + j];
    }
    const avg = sum / step;
    const x = (i / 255) * width;
    const norm = Math.min(1, avg / maxCount);
    const y = height - norm * (height - 4);
    d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  d += ` L ${width} ${height} Z`;
  return d;
}

export const HistogramPanel: React.FC<HistogramPanelProps> = ({
  histogram,
  showHighlightWarning,
  showShadowWarning,
  onToggleHighlightWarning,
  onToggleShadowWarning,
}) => {
  const storeHistogram = useHistogramData();
  const activeHistogram = histogram !== undefined ? histogram : storeHistogram;

  const paths = useMemo(() => {
    if (!activeHistogram) return null;
    const w = 280;
    const h = 68;
    const shadowPct = ((activeHistogram.shadowRatio ?? 0) * 100).toFixed(1);
    const highlightPct = ((activeHistogram.highlightRatio ?? 0) * 100).toFixed(1);
    return {
      luma: buildChannelPath(activeHistogram.luma, activeHistogram.maxCount, w, h),
      r: buildChannelPath(activeHistogram.r, activeHistogram.maxCount, w, h),
      g: buildChannelPath(activeHistogram.g, activeHistogram.maxCount, w, h),
      b: buildChannelPath(activeHistogram.b, activeHistogram.maxCount, w, h),
      shadowClip:
        (activeHistogram.shadowRatio ?? 0) > 0.002 ||
        activeHistogram.luma[0] > activeHistogram.maxCount * 0.65,
      highlightClip:
        (activeHistogram.highlightRatio ?? 0) > 0.002 ||
        activeHistogram.luma[255] > activeHistogram.maxCount * 0.65,
      shadowPct,
      highlightPct,
    };
  }, [activeHistogram]);

  return (
    <div className="px-3 py-2 bg-[#14161A] border-b border-white/[0.08] shrink-0">
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <span className="text-[11px] font-medium text-[#9BA3B0] whitespace-nowrap">
          RGB / 亮度直方图
        </span>
        <div className="flex items-center gap-1 text-[10px] font-mono-tabular shrink-0">
          <button
            type="button"
            onClick={onToggleShadowWarning}
            aria-pressed={showShadowWarning}
            aria-label="切换阴影死黑警告"
            title={`点击开启/关闭阴影死黑警告覆盖（当前死黑占比 ${paths?.shadowPct ?? '0.0'}%）`}
            className={`px-1.5 py-0.5 rounded border transition-colors whitespace-nowrap ${
              showShadowWarning
                ? 'bg-blue-600/30 border-blue-400 text-blue-200 font-semibold'
                : paths?.shadowClip
                  ? 'bg-blue-950/40 border-blue-500/40 text-blue-400 hover:bg-blue-900/50'
                  : 'bg-[#191C22] border-white/[0.08] text-[#7D8594] hover:text-white'
            }`}
          >
            暗部{paths?.shadowClip ? '!' : ''}
          </button>
          <button
            type="button"
            onClick={onToggleHighlightWarning}
            aria-pressed={showHighlightWarning}
            aria-label="切换高光溢出警告"
            title={`点击开启/关闭高光溢出警告覆盖（当前高光溢出占比 ${paths?.highlightPct ?? '0.0'}%）`}
            className={`px-1.5 py-0.5 rounded border transition-colors whitespace-nowrap ${
              showHighlightWarning
                ? 'bg-red-600/30 border-red-400 text-red-200 font-semibold'
                : paths?.highlightClip
                  ? 'bg-red-950/40 border-red-500/40 text-red-400 hover:bg-red-900/50'
                  : 'bg-[#191C22] border-white/[0.08] text-[#7D8594] hover:text-white'
            }`}
          >
            高光{paths?.highlightClip ? '!' : ''}
          </button>
        </div>
      </div>

      <div className="h-[68px] w-full bg-[#0F1115] rounded border border-white/[0.06] overflow-hidden relative">
        {paths ? (
          <svg
            viewBox="0 0 280 68"
            preserveAspectRatio="none"
            className="w-full h-full block"
            aria-label="实时 RGB 直方图"
          >
            {/* Subtle vertical quarter guides */}
            <line x1="70" y1="0" x2="70" y2="68" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
            <line x1="140" y1="0" x2="140" y2="68" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
            <line x1="210" y1="0" x2="210" y2="68" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />

            <path d={paths.r} fill="rgba(239,68,68,0.34)" stroke="rgba(239,68,68,0.8)" strokeWidth="0.9" />
            <path d={paths.g} fill="rgba(34,197,94,0.34)" stroke="rgba(34,197,94,0.8)" strokeWidth="0.9" />
            <path d={paths.b} fill="rgba(59,130,246,0.34)" stroke="rgba(59,130,246,0.8)" strokeWidth="0.9" />
            <path d={paths.luma} fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />
          </svg>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[11px] text-[#5F6775]">
            暂无直方图数据
          </div>
        )}
      </div>
    </div>
  );
};
