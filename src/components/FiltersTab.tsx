import React, { useMemo, useState } from 'react';
import { Ban, Dices, Trash2 } from 'lucide-react';
import {
  type CachedImageSource,
  isImageSourceReady,
  renderFilterThumbnail,
} from '../engine/canvasRenderer';
import type {
  FilterConfig,
  FilterPreset,
  HistoryActionType,
  ImageLayer,
} from '../types/editor';

interface FiltersTabProps {
  imageLayer: ImageLayer | null;
  sourceImage: CachedImageSource | null;
  presets: FilterPreset[];
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onChangeFilter: (next: FilterConfig, commitLabel?: string) => void;
  onDeleteCustomPreset: (id: string) => void;
}

const CATEGORIES: Array<'全部' | FilterPreset['category']> = [
  '全部',
  '自然',
  '复古',
  '黑白',
  '人像',
  '氛围',
  '自定义',
];

export const FiltersTab: React.FC<FiltersTabProps> = ({
  imageLayer,
  sourceImage,
  presets,
  onBeginTransaction,
  onCommitTransaction,
  onChangeFilter,
  onDeleteCustomPreset,
}) => {
  const [category, setCategory] = useState<'全部' | FilterPreset['category']>('全部');

  const filteredPresets = useMemo(() => {
    if (category === '全部') return presets;
    return presets.filter((p) => p.category === category);
  }, [presets, category]);

  const thumbnails = useMemo(() => {
    const map: Record<string, string> = {};
    if (!isImageSourceReady(sourceImage)) {
      return map;
    }
    for (const preset of presets) {
      map[preset.id] = renderFilterThumbnail(sourceImage, preset, 96);
    }
    return map;
  }, [sourceImage, presets]);

  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请先选择一个图片图层以预览和应用滤镜预设。
      </div>
    );
  }

  const activePresetId = imageLayer.filter.presetId;
  const intensity = imageLayer.filter.intensity;

  const handleRandomFilter = () => {
    const pool = filteredPresets.length > 1 ? filteredPresets : presets;
    if (pool.length === 0) return;
    const candidates = pool.filter((p) => p.id !== activePresetId);
    const pickPool = candidates.length > 0 ? candidates : pool;
    const chosen = pickPool[Math.floor(Math.random() * pickPool.length)];
    const randomIntensity = Math.floor(75 + Math.random() * 26); // 75..100%
    onChangeFilter(
      {
        presetId: chosen.id,
        intensity: randomIntensity,
      },
      `随机滤镜灵感: ${chosen.name}`
    );
  };

  return (
    <div className="flex flex-col h-full">
      {/* Intensity & Clear Bar */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="filter-intensity" className="text-xs font-medium text-[#E4E7EC]">
            滤镜强度
          </label>
          <div className="flex items-center gap-1.5">
            <span className="font-mono-tabular text-xs text-[#D0D5DD]">
              {activePresetId ? `${intensity}%` : '未应用'}
            </span>
            <button
              type="button"
              onClick={handleRandomFilter}
              title="随机尝试一款滤镜并自动匹配自然强度"
              className="px-1.5 py-0.5 text-[11px] rounded bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 border border-blue-500/30 flex items-center gap-1 whitespace-nowrap"
            >
              <Dices className="w-3 h-3" />
              <span>随机滤镜</span>
            </button>
            {activePresetId && (
              <button
                type="button"
                onClick={() =>
                  onChangeFilter({ presetId: null, intensity: 100 }, '清除滤镜')
                }
                className="px-1.5 py-0.5 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
              >
                <Ban className="w-3 h-3" />
                <span>原图</span>
              </button>
            )}
          </div>
        </div>
        <input
          id="filter-intensity"
          type="range"
          min={0}
          max={100}
          step={1}
          disabled={!activePresetId}
          value={intensity}
          onPointerDown={() =>
            activePresetId && onBeginTransaction('apply_filter', '调整滤镜强度')
          }
          onChange={(e) => {
            if (!activePresetId) return;
            onBeginTransaction('apply_filter', '调整滤镜强度');
            onChangeFilter({
              presetId: activePresetId,
              intensity: Number(e.target.value),
            });
          }}
          onPointerUp={() =>
            activePresetId && onCommitTransaction('调整滤镜强度', 'apply_filter')
          }
          onBlur={() =>
            activePresetId && onCommitTransaction('调整滤镜强度', 'apply_filter')
          }
          className="studio-slider w-full disabled:opacity-40"
        />
      </div>

      {/* Category segmented filter */}
      <div className="px-3 py-2 border-b border-white/[0.06] flex flex-wrap gap-1 shrink-0">
        {CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#20232B] text-[#9BA3B0] hover:text-white'
              }`}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Preset Grid */}
      <div className="flex-1 overflow-y-auto studio-scroll p-3">
        {filteredPresets.length === 0 ? (
          <div className="text-xs text-[#8E96A4] py-8 text-center">
            当前分类暂无预设。可在「调整」面板点击「存预设」保存你的调色风格。
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {filteredPresets.map((preset) => {
              const selected = activePresetId === preset.id;
              const thumb = thumbnails[preset.id];
              return (
                <div
                  key={preset.id}
                  className={`group relative rounded-lg overflow-hidden border transition-colors ${
                    selected
                      ? 'border-blue-500 ring-1 ring-blue-500/40'
                      : 'border-white/[0.08] hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilter(
                        {
                          presetId: preset.id,
                          intensity: activePresetId === preset.id ? intensity : 100,
                        },
                        `应用滤镜: ${preset.name}`
                      )
                    }
                    className="w-full text-left focus:outline-none"
                  >
                    <div className="aspect-[4/3] bg-[#121418] overflow-hidden relative">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={preset.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-[#6E7684]">
                          {preset.name}
                        </div>
                      )}
                    </div>
                    <div className="px-2 py-1.5 bg-[#1D2027] flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium text-[#E4E7EC] truncate">
                        {preset.name}
                      </span>
                      <span className="text-[10px] text-[#7D8594] shrink-0">
                        {preset.category}
                      </span>
                    </div>
                  </button>

                  {preset.isCustom && (
                    <button
                      type="button"
                      onClick={() => onDeleteCustomPreset(preset.id)}
                      aria-label={`删除预设 ${preset.name}`}
                      title="删除自定义预设"
                      className="absolute top-1.5 right-1.5 p-1 rounded bg-black/70 text-white/80 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
