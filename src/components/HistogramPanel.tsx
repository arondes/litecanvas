import React, { useMemo } from 'react';
import type { HistogramData } from '../engine/adjustments';

interface HistogramPanelProps {
  histogram: HistogramData | null;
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

export const HistogramPanel: React.FC<HistogramPanelProps> = ({ histogram }) => {
  const paths = useMemo(() => {
    if (!histogram) return null;
    const w = 280;
    const h = 68;
    return {
      luma: buildChannelPath(histogram.luma, histogram.maxCount, w, h),
      r: buildChannelPath(histogram.r, histogram.maxCount, w, h),
      g: buildChannelPath(histogram.g, histogram.maxCount, w, h),
      b: buildChannelPath(histogram.b, histogram.maxCount, w, h),
      shadowClip: histogram.luma[0] > histogram.maxCount * 0.65,
      highlightClip: histogram.luma[255] > histogram.maxCount * 0.65,
    };
  }, [histogram]);

  return (
    <div className="px-3 py-2 bg-[#14161A] border-b border-white/[0.08] shrink-0">
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-medium text-[#9BA3B0]">
          RGB / 亮度直方图
        </span>
        <div className="flex items-center gap-2 text-[10px] font-mono-tabular">
          <span
            title="暗部溢出指示"
            className={paths?.shadowClip ? 'text-blue-400' : 'text-[#555D6B]'}
          >
            暗部{paths?.shadowClip ? '!' : ''}
          </span>
          <span
            title="高光溢出指示"
            className={paths?.highlightClip ? 'text-red-400' : 'text-[#555D6B]'}
          >
            高光{paths?.highlightClip ? '!' : ''}
          </span>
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
