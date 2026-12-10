import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_HSL } from '../engine/adjustments';
import type { HslAdjustments, HslChannelAdjustment, HslColorKey } from '../types/editor';

interface HslPanelProps {
  hsl: HslAdjustments;
  onBeginTransaction?: (description: string) => void;
  onCommitTransaction?: (description: string) => void;
  onChange: (next: HslAdjustments, commitLabel?: string) => void;
}

const HSL_SWATCHES: Array<{ key: HslColorKey; label: string; hex: string }> = [
  { key: 'red', label: '红', hex: '#EF4444' },
  { key: 'orange', label: '橙', hex: '#F97316' },
  { key: 'yellow', label: '黄', hex: '#EAB308' },
  { key: 'green', label: '绿', hex: '#22C55E' },
  { key: 'cyan', label: '青', hex: '#06B6D4' },
  { key: 'blue', label: '蓝', hex: '#3B82F6' },
  { key: 'purple', label: '紫', hex: '#8B5CF6' },
  { key: 'magenta', label: '洋红', hex: '#EC4899' },
];

export const HslPanel: React.FC<HslPanelProps> = ({
  hsl,
  onBeginTransaction,
  onCommitTransaction,
  onChange,
}) => {
  const [activeColor, setActiveColor] = useState<HslColorKey>('red');

  const ch = hsl[activeColor] || { hue: 0, saturation: 0, luminance: 0 };
  const activeSwatch = HSL_SWATCHES.find((s) => s.key === activeColor)!;

  const updateChannel = (
    field: keyof HslChannelAdjustment,
    val: number,
    commitLabel?: string
  ) => {
    onChange(
      {
        ...hsl,
        [activeColor]: {
          ...ch,
          [field]: val,
        },
      },
      commitLabel
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 flex-wrap">
          {HSL_SWATCHES.map((s) => {
            const c = hsl[s.key];
            const modified =
              c && (c.hue !== 0 || c.saturation !== 0 || c.luminance !== 0);
            const selected = activeColor === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveColor(s.key)}
                aria-label={`HSL ${s.label}`}
                title={`${s.label}${modified ? '（已调整）' : ''}`}
                className={`w-6 h-6 rounded-md flex items-center justify-center transition-transform ${
                  selected
                    ? 'ring-2 ring-white scale-110'
                    : 'opacity-80 hover:opacity-100'
                }`}
                style={{ backgroundColor: s.hex }}
              >
                {modified && (
                  <span className="w-1.5 h-1.5 rounded-full bg-white shadow" />
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() =>
            onChange(
              {
                ...hsl,
                [activeColor]: { ...DEFAULT_HSL[activeColor] },
              },
              `重置 ${activeSwatch.label} HSL`
            )
          }
          title={`重置${activeSwatch.label}`}
          className="p-1 rounded bg-[#23262F] hover:bg-[#2C303B] text-[#C8CDD6]"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      <div className="text-[11px] font-medium text-[#E4E7EC]">
        当前色域：<span style={{ color: activeSwatch.hex }}>{activeSwatch.label}色</span>
      </div>

      {(
        [
          { key: 'hue', label: '色相' },
          { key: 'saturation', label: '饱和度' },
          { key: 'luminance', label: '明亮度' },
        ] as const
      ).map((item) => {
        const val = ch[item.key];
        return (
          <div key={item.key} className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label
                htmlFor={`hsl-${activeColor}-${item.key}`}
                onDoubleClick={() =>
                  updateChannel(item.key, 0, `重置${activeSwatch.label}${item.label}`)
                }
                title="双击恢复默认值"
                className="text-[#A0A8B5] cursor-pointer"
              >
                {item.label}
              </label>
              <input
                type="number"
                min={-100}
                max={100}
                value={val}
                aria-label={`${activeSwatch.label}${item.label}数值`}
                onChange={(e) => {
                  const n = Math.max(-100, Math.min(100, Number(e.target.value) || 0));
                  updateChannel(item.key, n, `调整${activeSwatch.label}${item.label}`);
                }}
                className="w-12 bg-[#121418] border border-white/[0.08] rounded px-1 py-0.5 text-right font-mono-tabular text-[11px] text-[#E4E7EC]"
              />
            </div>
            <input
              id={`hsl-${activeColor}-${item.key}`}
              type="range"
              min={-100}
              max={100}
              value={val}
              onPointerDown={() =>
                onBeginTransaction?.(`调整${activeSwatch.label}${item.label}`)
              }
              onChange={(e) => {
                onBeginTransaction?.(`调整${activeSwatch.label}${item.label}`);
                updateChannel(item.key, Number(e.target.value));
              }}
              onPointerUp={() =>
                onCommitTransaction
                  ? onCommitTransaction(`调整${activeSwatch.label}${item.label}`)
                  : updateChannel(
                      item.key,
                      val,
                      `调整${activeSwatch.label}${item.label}`
                    )
              }
              onBlur={() =>
                onCommitTransaction?.(`调整${activeSwatch.label}${item.label}`)
              }
              className="studio-slider w-full"
            />
          </div>
        );
      })}
    </div>
  );
};
