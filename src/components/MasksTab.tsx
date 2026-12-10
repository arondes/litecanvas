import React from 'react';
import {
  Brush,
  CircleDot,
  Eye,
  EyeOff,
  FlipHorizontal,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  HistoryActionType,
  ImageLayer,
  LocalMask,
  LocalMaskAdjustments,
  ToolType,
} from '../types/editor';

interface MasksTabProps {
  imageLayer: ImageLayer | null;
  selectedMaskId: string | null;
  showMaskOverlay: boolean;
  onToggleMaskOverlay: () => void;
  onSelectMask: (id: string | null) => void;
  onCreateMask: (type: LocalMask['type']) => void;
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onUpdateMask: (
    maskId: string,
    patch: Partial<LocalMask>,
    commitLabel?: string
  ) => void;
  onDeleteMask: (maskId: string) => void;
  onActivateTool: (tool: ToolType) => void;
}

const LOCAL_SLIDERS: Array<{
  key: keyof LocalMaskAdjustments;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'exposure', label: '局部曝光', min: -5, max: 5, step: 0.05 },
  { key: 'contrast', label: '局部对比度', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: '局部高光', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: '局部阴影', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: '局部色温', min: -100, max: 100, step: 1 },
  { key: 'tint', label: '局部色调', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: '局部饱和度', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: '局部清晰度', min: -100, max: 100, step: 1 },
];

export const MasksTab: React.FC<MasksTabProps> = ({
  imageLayer,
  selectedMaskId,
  showMaskOverlay,
  onToggleMaskOverlay,
  onSelectMask,
  onCreateMask,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateMask,
  onDeleteMask,
  onActivateTool,
}) => {
  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请先打开或选择一张照片图层以使用画笔、线性渐变与径向渐变局部调整蒙版。
      </div>
    );
  }

  const masks = imageLayer.masks ?? [];
  const selectedMask = masks.find((m) => m.id === selectedMaskId) || null;

  return (
    <div className="flex flex-col h-full">
      {/* Create Mask Bar */}
      <div className="px-3 py-2 border-b border-white/[0.08] space-y-2 shrink-0">
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => {
              onCreateMask('brush');
              onActivateTool('brush');
            }}
            className="px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Brush className="w-3 h-3 text-blue-400" />
            <span>画笔蒙版</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCreateMask('linear');
              onActivateTool('linear-mask');
            }}
            className="px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Sliders className="w-3 h-3 text-emerald-400" />
            <span>线性渐变</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCreateMask('radial');
              onActivateTool('radial-mask');
            }}
            className="px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <CircleDot className="w-3 h-3 text-amber-400" />
            <span>径向渐变</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleMaskOverlay}
          aria-pressed={showMaskOverlay}
          className={`w-full py-1.5 text-[11px] font-medium rounded border transition-colors ${
            showMaskOverlay
              ? 'bg-red-500/20 border-red-500/50 text-red-200'
              : 'bg-[#1B1E25] border-white/[0.08] text-[#A0A8B5] hover:text-white'
          }`}
        >
          {showMaskOverlay ? '✓ 正在显示蒙版红色叠加层' : '显示蒙版覆盖层 (预览范围)'}
        </button>
      </div>

      {/* Mask List */}
      <div className="px-3 py-2 border-b border-white/[0.08] max-h-36 overflow-y-auto studio-scroll space-y-1 shrink-0">
        {masks.length === 0 ? (
          <div className="text-[11px] text-[#7D8594] py-2 text-center">
            暂无局部蒙版，点击上方按钮新建。
          </div>
        ) : (
          masks.map((m) => {
            const active = m.id === selectedMaskId;
            return (
              <div
                key={m.id}
                className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-blue-600/15 border-blue-500/60'
                    : 'bg-[#1D2027] border-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectMask(m.id);
                    if (m.type === 'linear') onActivateTool('linear-mask');
                    else if (m.type === 'radial') onActivateTool('radial-mask');
                    else onActivateTool('brush');
                  }}
                  className="text-xs text-left truncate flex-1 text-[#E4E7EC]"
                >
                  {m.name}
                  {m.inverted ? ' (已反转)' : ''}
                </button>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMask(
                        m.id,
                        { inverted: !m.inverted },
                        m.inverted ? '取消反转蒙版' : '反转蒙版'
                      )
                    }
                    title="反转蒙版"
                    aria-label={`反转 ${m.name}`}
                    className={`p-1 rounded hover:bg-white/10 ${
                      m.inverted ? 'text-blue-400' : 'text-[#9BA3B0]'
                    }`}
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMask(
                        m.id,
                        { visible: !m.visible },
                        m.visible ? '隐藏蒙版' : '显示蒙版'
                      )
                    }
                    title={m.visible ? '隐藏蒙版' : '显示蒙版'}
                    aria-label={`${m.visible ? '隐藏' : '显示'} ${m.name}`}
                    className="p-1 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
                  >
                    {m.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-[#6E7684]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteMask(m.id)}
                    title="删除蒙版"
                    aria-label={`删除 ${m.name}`}
                    className="p-1 rounded text-[#9BA3B0] hover:text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Mask Properties & Local Sliders */}
      {selectedMask && (
        <div className="flex-1 overflow-y-auto studio-scroll px-3.5 py-3 space-y-3">
          <div className="grid grid-cols-2 gap-2.5 pb-2 border-b border-white/[0.06]">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#9BA3B0]">
                <span>羽化</span>
                <span className="font-mono-tabular">{selectedMask.feather}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={100}
                value={selectedMask.feather}
                onPointerDown={() => onBeginTransaction('mask_update', '调整蒙版羽化')}
                onChange={(e) => {
                  onBeginTransaction('mask_update', '调整蒙版羽化');
                  onUpdateMask(selectedMask.id, {
                    feather: Number(e.target.value),
                  });
                }}
                onPointerUp={() =>
                  onCommitTransaction('调整蒙版羽化', 'mask_update')
                }
                onBlur={() => onCommitTransaction('调整蒙版羽化', 'mask_update')}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#9BA3B0]">
                <span>蒙版强度</span>
                <span className="font-mono-tabular">
                  {Math.round(selectedMask.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(selectedMask.opacity * 100)}
                onPointerDown={() => onBeginTransaction('mask_update', '调整蒙版强度')}
                onChange={(e) => {
                  onBeginTransaction('mask_update', '调整蒙版强度');
                  onUpdateMask(selectedMask.id, {
                    opacity: Number(e.target.value) / 100,
                  });
                }}
                onPointerUp={() =>
                  onCommitTransaction('调整蒙版强度', 'mask_update')
                }
                onBlur={() => onCommitTransaction('调整蒙版强度', 'mask_update')}
                className="studio-slider w-full"
              />
            </div>
          </div>

          {LOCAL_SLIDERS.map((s) => {
            const val = selectedMask.adjustments[s.key];
            return (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <label
                    htmlFor={`mask-${s.key}`}
                    onDoubleClick={() =>
                      onUpdateMask(
                        selectedMask.id,
                        {
                          adjustments: {
                            ...selectedMask.adjustments,
                            [s.key]: 0,
                          },
                        },
                        `重置${s.label}`
                      )
                    }
                    className="text-[#A0A8B5] cursor-pointer"
                  >
                    {s.label}
                  </label>
                  <span className="font-mono-tabular text-[#D0D5DD]">
                    {s.step < 1 ? val.toFixed(2) : Math.round(val)}
                  </span>
                </div>
                <input
                  id={`mask-${s.key}`}
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={val}
                  onPointerDown={() => onBeginTransaction('mask_update', `调整${s.label}`)}
                  onChange={(e) => {
                    onBeginTransaction('mask_update', `调整${s.label}`);
                    onUpdateMask(selectedMask.id, {
                      adjustments: {
                        ...selectedMask.adjustments,
                        [s.key]: Number(e.target.value),
                      },
                    });
                  }}
                  onPointerUp={() =>
                    onCommitTransaction(`调整${s.label}`, 'mask_update')
                  }
                  onBlur={() => onCommitTransaction(`调整${s.label}`, 'mask_update')}
                  className="studio-slider w-full"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
