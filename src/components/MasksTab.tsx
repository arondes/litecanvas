import React, { useState } from 'react';
import {
  Brush,
  CircleDot,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  Pencil,
  RotateCcw,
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
  maskBrushMode: 'add' | 'subtract';
  onChangeMaskBrushMode: (mode: 'add' | 'subtract') => void;
  onToggleMaskOverlay: () => void;
  onSelectMask: (id: string | null) => void;
  onCreateMask: (type: LocalMask['type']) => void;
  onDuplicateMask: (maskId: string) => void;
  onResetMaskAdjustments: (maskId: string) => void;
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
  maskBrushMode,
  onChangeMaskBrushMode,
  onToggleMaskOverlay,
  onSelectMask,
  onCreateMask,
  onDuplicateMask,
  onResetMaskAdjustments,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateMask,
  onDeleteMask,
  onActivateTool,
}) => {
  const [editingMaskId, setEditingMaskId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请先打开或选择一张照片图层以使用画笔、线性渐变与径向渐变局部调整蒙版。
      </div>
    );
  }

  const masks = imageLayer.masks ?? [];
  const selectedMask = masks.find((m) => m.id === selectedMaskId) || null;

  const commitRename = (mask: LocalMask) => {
    const trimmed = editingName.trim();
    if (trimmed && trimmed !== mask.name) {
      onUpdateMask(mask.id, { name: trimmed }, '重命名蒙版');
    }
    setEditingMaskId(null);
  };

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
      <div className="px-3 py-2 border-b border-white/[0.08] max-h-40 overflow-y-auto studio-scroll space-y-1 shrink-0">
        {masks.length === 0 ? (
          <div className="text-[11px] text-[#7D8594] py-2 text-center">
            暂无局部蒙版，点击上方按钮新建。
          </div>
        ) : (
          masks.map((m) => {
            const active = m.id === selectedMaskId;
            const isRenaming = editingMaskId === m.id;
            return (
              <div
                key={m.id}
                className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 ${
                  active
                    ? 'bg-blue-600/15 border-blue-500/60'
                    : 'bg-[#1D2027] border-white/[0.06]'
                }`}
              >
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    aria-label="编辑蒙版名称"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onBlur={() => commitRename(m)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(m);
                      if (e.key === 'Escape') setEditingMaskId(null);
                    }}
                    className="flex-1 min-w-0 bg-[#121418] border border-blue-500 rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMask(m.id);
                      if (m.type === 'linear') onActivateTool('linear-mask');
                      else if (m.type === 'radial') onActivateTool('radial-mask');
                      else onActivateTool('brush');
                    }}
                    onDoubleClick={() => {
                      setEditingMaskId(m.id);
                      setEditingName(m.name);
                    }}
                    className="text-xs text-left truncate flex-1 text-[#E4E7EC]"
                    title="单击选中，双击重命名"
                  >
                    {m.name}
                    {m.inverted ? ' (已反转)' : ''}
                  </button>
                )}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMaskId(m.id);
                      setEditingName(m.name);
                    }}
                    title="重命名蒙版"
                    aria-label={`重命名 ${m.name}`}
                    className="p-1 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateMask(m.id)}
                    title="复制蒙版"
                    aria-label={`复制 ${m.name}`}
                    className="p-1 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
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
          {selectedMask.type === 'brush' && (
            <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-white/[0.06]">
              <div className="flex items-center gap-1 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    onChangeMaskBrushMode('add');
                    onActivateTool('brush');
                  }}
                  aria-pressed={maskBrushMode === 'add'}
                  className={`flex-1 py-1 px-2 rounded text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                    maskBrushMode === 'add'
                      ? 'bg-blue-600 text-white'
                      : 'bg-[#23262F] text-[#A0A8B5] hover:text-white'
                  }`}
                >
                  <Brush className="w-3 h-3" />
                  <span>添加涂抹</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMaskBrushMode('subtract');
                    onActivateTool('brush');
                  }}
                  aria-pressed={maskBrushMode === 'subtract'}
                  className={`flex-1 py-1 px-2 rounded text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                    maskBrushMode === 'subtract'
                      ? 'bg-amber-600 text-white'
                      : 'bg-[#23262F] text-[#A0A8B5] hover:text-white'
                  }`}
                >
                  <Eraser className="w-3 h-3" />
                  <span>擦除减选</span>
                </button>
              </div>
              {(selectedMask.strokes?.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateMask(selectedMask.id, { strokes: [] }, '清空蒙版笔触')
                  }
                  title="清空此蒙版所有画笔笔触"
                  className="px-2 py-1 rounded text-[11px] bg-[#23262F] hover:bg-red-500/20 text-[#9BA3B0] hover:text-red-300 transition-colors"
                >
                  清空笔触
                </button>
              )}
            </div>
          )}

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

          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#8E96A4] uppercase tracking-wider">
              局部参数
            </span>
            <button
              type="button"
              onClick={() => onResetMaskAdjustments(selectedMask.id)}
              className="px-2 py-0.5 rounded bg-[#23262F] hover:bg-[#2E323E] text-[11px] text-[#B5BBC6] hover:text-white flex items-center gap-1 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置参数</span>
            </button>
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
