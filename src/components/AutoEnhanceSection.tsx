import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Sliders } from 'lucide-react';
import type { Adjustments, AutoEnhanceAction, AutoWbStrategy } from '../types/editor';

interface AutoEnhanceSectionProps {
  adjustments: Adjustments;
  isRaw: boolean;
  wbStrategy: AutoWbStrategy;
  canRestorePreAuto: boolean;
  onChangeWbStrategy: (strategy: AutoWbStrategy) => void;
  onRunAutoAction: (action: AutoEnhanceAction) => void;
  onRestorePreAuto: () => void;
}

const AUTO_ROWS: Array<{
  action: Exclude<AutoEnhanceAction, 'all'>;
  label: string;
  hint: (adj: Adjustments) => string;
}> = [
  {
    action: 'brightness',
    label: '自动亮度',
    hint: (a) => (a.brightness !== 0 ? `${a.brightness > 0 ? '+' : ''}${Math.round(a.brightness)}` : ''),
  },
  {
    action: 'exposure',
    label: '自动曝光',
    hint: (a) => (a.exposure !== 0 ? `${a.exposure > 0 ? '+' : ''}${a.exposure.toFixed(2)} EV` : ''),
  },
  {
    action: 'contrast',
    label: '自动对比度',
    hint: (a) => (a.contrast !== 0 ? `${a.contrast > 0 ? '+' : ''}${Math.round(a.contrast)}` : ''),
  },
  {
    action: 'highlightsShadows',
    label: '自动高光与阴影',
    hint: (a) =>
      a.highlights !== 0 || a.shadows !== 0
        ? `高${Math.round(a.highlights)} / 阴${Math.round(a.shadows)}`
        : '',
  },
  {
    action: 'saturation',
    label: '自动饱和度',
    hint: (a) =>
      a.vibrance !== 0 || a.saturation !== 0
        ? `自然${Math.round(a.vibrance)} / 饱${Math.round(a.saturation)}`
        : '',
  },
  {
    action: 'whiteBalance',
    label: '自动白平衡',
    hint: (a) =>
      a.temperature !== 0 || a.tint !== 0
        ? `温${Math.round(a.temperature)} / 调${Math.round(a.tint)}`
        : '',
  },
  {
    action: 'sharpen',
    label: '自动锐化',
    hint: (a) => (a.sharpen > 0 ? `锐${Math.round(a.sharpen)}` : ''),
  },
];

export const AutoEnhanceSection: React.FC<AutoEnhanceSectionProps> = ({
  adjustments,
  isRaw,
  wbStrategy,
  canRestorePreAuto,
  onChangeWbStrategy,
  onRunAutoAction,
  onRestorePreAuto,
}) => {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="border-b border-white/[0.08] py-2 bg-[#16181E]">
      <div className="px-3.5 py-1 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
          )}
          <span>自动调整</span>
          <span className="text-[10px] font-normal text-[#7D8594]">
            {isRaw ? '· RAW 策略' : '· 传统统计算法'}
          </span>
        </button>

        {canRestorePreAuto && (
          <button
            type="button"
            onClick={onRestorePreAuto}
            title="恢复执行自动调整前的原始参数"
            className="px-1.5 py-0.5 rounded text-[11px] text-amber-300 hover:text-amber-200 hover:bg-amber-500/15 flex items-center gap-1 whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            <span>恢复原参</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-3.5 pt-2 pb-1 space-y-2.5">
          {/* Primary One-Click Auto Enhance + WB Strategy */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRunAutoAction('all')}
              className="flex-1 py-1.5 px-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>一键自动优化</span>
            </button>

            <select
              aria-label="自动白平衡策略"
              value={wbStrategy}
              onChange={(e) => onChangeWbStrategy(e.target.value as AutoWbStrategy)}
              title="选择自动白平衡统计策略"
              className="bg-[#121418] border border-white/[0.1] rounded-md px-1.5 py-1.5 text-[11px] text-[#D0D5DD] focus:outline-none focus:border-blue-500"
            >
              <option value="auto">智能白平衡</option>
              <option value="gray-world">灰度世界</option>
              <option value="white-patch">白点法</option>
            </select>
          </div>

          {/* 7 Individual Auto Actions */}
          <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#13151A] overflow-hidden">
            {AUTO_ROWS.map((row) => {
              const summary = row.hint(adjustments);
              return (
                <div
                  key={row.action}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[11px] text-[#D0D5DD] whitespace-nowrap">
                      {row.label}
                    </span>
                    {summary && (
                      <span className="text-[10px] font-mono-tabular text-blue-300 truncate">
                        {summary}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRunAutoAction(row.action)}
                    aria-label={`独立执行${row.label}`}
                    className="px-2 py-0.5 text-[11px] rounded bg-[#23262F] hover:bg-[#2F3442] text-[#E4E7EC] hover:text-white transition-colors shrink-0 whitespace-nowrap"
                  >
                    独立执行
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
