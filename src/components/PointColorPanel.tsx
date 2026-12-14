import React from 'react';
import { Eye, EyeOff, Pipette, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { createPointColorFromRgb } from '../engine/colorScience';
import { clamp } from '../engine/adjustments';
import type { PointColorSwatch } from '../types/editor';

interface PointColorPanelProps {
  pointColors: PointColorSwatch[];
  activePointColorId: string | null;
  previewPointColorId: string | null;
  isPickerActive: boolean;
  onSelectSwatch: (id: string | null) => void;
  onActivatePicker: () => void;
  onTogglePreview: (id: string | null) => void;
  onBeginTransaction?: (description: string) => void;
  onCommitTransaction?: (description: string) => void;
  onChange: (next: PointColorSwatch[], commitLabel?: string) => void;
}

export const PointColorPanel: React.FC<PointColorPanelProps> = ({
  pointColors,
  activePointColorId,
  previewPointColorId,
  isPickerActive,
  onSelectSwatch,
  onActivatePicker,
  onTogglePreview,
  onBeginTransaction,
  onCommitTransaction,
  onChange,
}) => {
  const activeSwatch =
    pointColors.find((s) => s.id === activePointColorId) ?? pointColors[0] ?? null;

  const updateSwatch = (
    swatchId: string,
    patch: Partial<PointColorSwatch>,
    commitLabel?: string
  ) => {
    const next = pointColors.map((s) => (s.id === swatchId ? { ...s, ...patch } : s));
    onChange(next, commitLabel);
  };

  const handleManualHexPick = (hex: string) => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if ([r, g, b].some((n) => Number.isNaN(n))) return;
    const id = `pc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const swatch = createPointColorFromRgb(r, g, b, id);
    const next = [...pointColors.slice(-5), swatch];
    onChange(next, `添加点颜色取样 ${swatch.sampleHex}`);
    onSelectSwatch(swatch.id);
  };

  const handleDeleteSwatch = (swatchId: string) => {
    const next = pointColors.filter((s) => s.id !== swatchId);
    if (previewPointColorId === swatchId) {
      onTogglePreview(null);
    }
    if (activeSwatch?.id === swatchId) {
      onSelectSwatch(next[0]?.id ?? null);
    }
    onChange(next, '删除点颜色色样');
  };

  const isPreviewingActive =
    Boolean(activeSwatch) && previewPointColorId === activeSwatch?.id;

  return (
    <div className="space-y-2.5">
      {/* Top Eyedropper + Manual Add Bar */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onActivatePicker}
          aria-pressed={isPickerActive}
          className={`flex-1 py-1.5 px-2.5 rounded border text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
            isPickerActive
              ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
              : 'bg-[#20242D] hover:bg-[#2A2F3A] border-white/[0.08] text-[#E4E7EC]'
          }`}
        >
          <Pipette className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{isPickerActive ? '请在画面点击目标色...' : '画布取色吸管'}</span>
        </button>

        <label
          title="手动选择目标色样"
          className="px-2 py-1.5 rounded bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.08] text-[11px] text-[#D0D5DD] flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" />
          <span>选色</span>
          <input
            type="color"
            aria-label="手动添加点颜色"
            defaultValue="#E66432"
            onChange={(e) => handleManualHexPick(e.target.value)}
            className="sr-only"
          />
        </label>
      </div>

      {/* Swatch Selector List */}
      {pointColors.length === 0 ? (
        <p className="text-[11px] text-[#8E96A4] leading-relaxed bg-[#13161C] border border-white/[0.06] rounded-md px-2.5 py-2">
          点击「画布取色吸管」并在照片中点选服装、花卉、灯光或天空颜色，即可建立以该颜色为中心的精准色彩范围进行局部调色。
        </p>
      ) : (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            {pointColors.map((sw) => {
              const selected = activeSwatch?.id === sw.id;
              const modified =
                sw.hueShift !== 0 || sw.satShift !== 0 || sw.lumShift !== 0;
              return (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => onSelectSwatch(sw.id)}
                  title={`${sw.name} (${sw.sampleHex})`}
                  aria-label={`选择点颜色 ${sw.sampleHex}`}
                  className={`h-7 px-2 rounded-md border flex items-center gap-1.5 text-[10px] font-mono-tabular transition-colors ${
                    selected
                      ? 'bg-[#252934] border-blue-500/60 text-white'
                      : 'bg-[#14171D] border-white/[0.08] text-[#A0A8B5] hover:text-white'
                  } ${!sw.enabled ? 'opacity-45' : ''}`}
                >
                  <span
                    className="w-3 h-3 rounded-sm border border-white/25 shrink-0"
                    style={{ backgroundColor: sw.sampleHex }}
                  />
                  <span>{Math.round(sw.targetHue)}°</span>
                  {modified && <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />}
                </button>
              );
            })}
          </div>

          {activeSwatch && (
            <div className="p-2.5 rounded-lg bg-[#13161C] border border-white/[0.06] space-y-2.5">
              {/* Active Swatch Header */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-4 h-4 rounded border border-white/25 shrink-0"
                    style={{ backgroundColor: activeSwatch.sampleHex }}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#E4E7EC] truncate">
                      {activeSwatch.name}
                    </div>
                    <div className="text-[9px] font-mono-tabular text-[#8E96A4]">
                      {activeSwatch.sampleHex} · S:{Math.round(activeSwatch.targetSat * 100)}%
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-pressed={isPreviewingActive}
                    onClick={() =>
                      onTogglePreview(isPreviewingActive ? null : activeSwatch.id)
                    }
                    title="在画布高亮显示该点颜色的选取范围"
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                      isPreviewingActive
                        ? 'bg-blue-600/30 border-blue-400/60 text-blue-200'
                        : 'bg-[#1E222B] border-white/[0.08] text-[#A0A8B5] hover:text-white'
                    }`}
                  >
                    预览选区
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateSwatch(
                        activeSwatch.id,
                        { enabled: !activeSwatch.enabled },
                        activeSwatch.enabled ? '停用点颜色色样' : '启用点颜色色样'
                      )
                    }
                    title={activeSwatch.enabled ? '停用此色样' : '启用此色样'}
                    aria-label={activeSwatch.enabled ? '停用此色样' : '启用此色样'}
                    className="p-1 rounded hover:bg-white/10 text-[#9BA3B0] hover:text-white"
                  >
                    {activeSwatch.enabled ? (
                      <Eye className="w-3 h-3" />
                    ) : (
                      <EyeOff className="w-3 h-3" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateSwatch(
                        activeSwatch.id,
                        { range: 45, hueShift: 0, satShift: 0, lumShift: 0 },
                        '重置点颜色偏移'
                      )
                    }
                    title="重置当前色样调整"
                    aria-label="重置当前色样调整"
                    className="p-1 rounded hover:bg-white/10 text-[#9BA3B0] hover:text-white"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteSwatch(activeSwatch.id)}
                    title="删除此色样"
                    aria-label="删除此色样"
                    className="p-1 rounded hover:bg-red-500/20 text-[#9BA3B0] hover:text-red-300"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Active Swatch Controls */}
              {(
                [
                  { key: 'range', label: '范围 (Range)', min: 5, max: 100, def: 45 },
                  { key: 'hueShift', label: '色相偏移', min: -100, max: 100, def: 0 },
                  { key: 'satShift', label: '饱和度', min: -100, max: 100, def: 0 },
                  { key: 'lumShift', label: '明度', min: -100, max: 100, def: 0 },
                ] as const
              ).map((item) => {
                const val = activeSwatch[item.key];
                return (
                  <div key={item.key} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <label
                        htmlFor={`pc-${activeSwatch.id}-${item.key}`}
                        onDoubleClick={() =>
                          updateSwatch(
                            activeSwatch.id,
                            { [item.key]: item.def },
                            `重置点颜色${item.label}`
                          )
                        }
                        title="双击恢复默认值"
                        className="text-[#A0A8B5] cursor-pointer"
                      >
                        {item.label}
                      </label>
                      <input
                        type="number"
                        min={item.min}
                        max={item.max}
                        value={Math.round(val)}
                        aria-label={`点颜色${item.label}数值`}
                        onChange={(e) => {
                          const n = clamp(
                            Math.round(Number(e.target.value) || 0),
                            item.min,
                            item.max
                          );
                          updateSwatch(
                            activeSwatch.id,
                            { [item.key]: n },
                            `调整点颜色${item.label}`
                          );
                        }}
                        className="w-12 bg-[#101216] border border-white/[0.08] rounded px-1 py-0.5 text-right font-mono-tabular text-[11px] text-[#E4E7EC]"
                      />
                    </div>
                    <input
                      id={`pc-${activeSwatch.id}-${item.key}`}
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={val}
                      onPointerDown={() => onBeginTransaction?.(`调整点颜色${item.label}`)}
                      onChange={(e) => {
                        onBeginTransaction?.(`调整点颜色${item.label}`);
                        updateSwatch(activeSwatch.id, {
                          [item.key]: Number(e.target.value),
                        });
                      }}
                      onPointerUp={() => onCommitTransaction?.(`调整点颜色${item.label}`)}
                      onBlur={() => onCommitTransaction?.(`调整点颜色${item.label}`)}
                      className="studio-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
