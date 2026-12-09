import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Brush,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Shapes,
  Trash2,
  Type,
  Unlock,
} from 'lucide-react';
import type {
  BlendMode,
  Layer,
  ShapeKind,
  ShapeLayer,
  TextLayer,
} from '../types/editor';

interface LayersTabProps {
  layers: Layer[];
  selectedLayerId: string | null;
  onSelectLayer: (id: string) => void;
  onUpdateLayer: (id: string, patch: Partial<Layer>, commitLabel?: string) => void;
  onReorderLayer: (id: string, dir: 'up' | 'down') => void;
  onDuplicateLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onImportImageLayer: () => void;
  onAddTextLayer: () => void;
  onAddShapeLayer: (kind: ShapeKind) => void;
}

const BLEND_MODES: Array<{ value: BlendMode; label: string }> = [
  { value: 'normal', label: '正常 (Normal)' },
  { value: 'multiply', label: '正片叠底 (Multiply)' },
  { value: 'screen', label: '滤色 (Screen)' },
  { value: 'overlay', label: '叠加 (Overlay)' },
];

const FONT_FAMILIES = [
  { value: '"Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif', label: '无衬线现代' },
  { value: 'Georgia, "Songti SC", "SimSun", serif', label: '经典衬线' },
  { value: '"JetBrains Mono", ui-monospace, monospace', label: '等宽代码体' },
];

export const LayersTab: React.FC<LayersTabProps> = ({
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  onReorderLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onImportImageLayer,
  onAddTextLayer,
  onAddShapeLayer,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) || null;
  const displayLayers = [...layers].reverse(); // Topmost layer first

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onUpdateLayer(id, { name: trimmed }, '重命名图层');
    }
    setRenamingId(null);
  };

  const renderLayerIcon = (type: Layer['type']) => {
    switch (type) {
      case 'image':
        return <ImageIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
      case 'text':
        return <Type className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      case 'shape':
        return <Shapes className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case 'paint':
        return <Brush className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Add Layer Bar */}
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onImportImageLayer}
          className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          title="导入图片作为新图层"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          <span>图片</span>
        </button>
        <button
          type="button"
          onClick={onAddTextLayer}
          className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          title="添加文字图层"
        >
          <Type className="w-3.5 h-3.5" />
          <span>文字</span>
        </button>
        <button
          type="button"
          onClick={() => onAddShapeLayer('rect')}
          className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded bg-[#23262F] hover:bg-[#2C303B] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap"
          title="添加图形图层"
        >
          <Shapes className="w-3.5 h-3.5" />
          <span>形状</span>
        </button>
      </div>

      {/* Selected Layer Blend & Opacity & Contextual Properties */}
      {selectedLayer && (
        <div className="px-3.5 py-2.5 border-b border-white/[0.08] space-y-2.5 bg-[#191B21] shrink-0 max-h-[48%] overflow-y-auto studio-scroll">
          <div className="grid grid-cols-2 gap-2.5 items-start">
            <div className="space-y-1.5">
              <label htmlFor="layer-blend" className="text-[11px] text-[#9BA3B0] block leading-none">
                混合模式
              </label>
              <select
                id="layer-blend"
                value={selectedLayer.blendMode}
                onChange={(e) =>
                  onUpdateLayer(
                    selectedLayer.id,
                    { blendMode: e.target.value as BlendMode },
                    '更改混合模式'
                  )
                }
                className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC] focus:outline-none focus:border-blue-500"
              >
                {BLEND_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] leading-none">
                <label htmlFor="layer-opacity" className="text-[#9BA3B0]">
                  不透明度
                </label>
                <span className="font-mono-tabular text-[#D0D5DD]">
                  {Math.round(selectedLayer.opacity * 100)}%
                </span>
              </div>
              <input
                id="layer-opacity"
                type="range"
                min={0}
                max={100}
                value={Math.round(selectedLayer.opacity * 100)}
                onChange={(e) =>
                  onUpdateLayer(selectedLayer.id, {
                    opacity: Number(e.target.value) / 100,
                  })
                }
                onPointerUp={() =>
                  onUpdateLayer(
                    selectedLayer.id,
                    { opacity: selectedLayer.opacity },
                    '调整图层透明度'
                  )
                }
                className="studio-slider w-full mt-2"
              />
            </div>
          </div>

          {/* Transform readout / rotation */}
          {selectedLayer.type !== 'paint' && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <label htmlFor="layer-rotation" className="text-[11px] text-[#9BA3B0] shrink-0">
                旋转角度
              </label>
              <input
                id="layer-rotation"
                type="range"
                min={-180}
                max={180}
                step={1}
                value={Math.round(selectedLayer.transform.rotation)}
                onChange={(e) =>
                  onUpdateLayer(selectedLayer.id, {
                    transform: {
                      ...selectedLayer.transform,
                      rotation: Number(e.target.value),
                    },
                  })
                }
                onPointerUp={() =>
                  onUpdateLayer(
                    selectedLayer.id,
                    { transform: selectedLayer.transform },
                    '旋转图层'
                  )
                }
                className="studio-slider flex-1"
              />
              <span className="font-mono-tabular text-[11px] text-[#D0D5DD] w-10 text-right">
                {Math.round(selectedLayer.transform.rotation)}°
              </span>
            </div>
          )}

          {/* Contextual Text Inspector */}
          {selectedLayer.type === 'text' && (
            <TextPropertiesEditor
              layer={selectedLayer}
              onUpdate={(patch, label) =>
                onUpdateLayer(selectedLayer.id, patch, label)
              }
            />
          )}

          {/* Contextual Shape Inspector */}
          {selectedLayer.type === 'shape' && (
            <ShapePropertiesEditor
              layer={selectedLayer}
              onUpdate={(patch, label) =>
                onUpdateLayer(selectedLayer.id, patch, label)
              }
            />
          )}
        </div>
      )}

      {/* Layer Stack List */}
      <div className="flex-1 overflow-y-auto studio-scroll p-2 space-y-1">
        {displayLayers.length === 0 ? (
          <div className="text-xs text-[#8E96A4] text-center py-8 px-3">
            当前画布没有任何图层，可点击上方按钮导入图片或添加文字与形状。
          </div>
        ) : (
          displayLayers.map((layer) => {
            const isSelected = layer.id === selectedLayerId;
            const idxInStack = layers.findIndex((l) => l.id === layer.id);
            const canMoveUp = idxInStack < layers.length - 1;
            const canMoveDown = idxInStack > 0;

            return (
              <div
                key={layer.id}
                className={`rounded-lg border px-2.5 py-2 transition-colors ${
                  isSelected
                    ? 'bg-blue-600/15 border-blue-500/60'
                    : 'bg-[#1D2027] border-white/[0.06] hover:border-white/[0.15]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectLayer(layer.id)}
                    onDoubleClick={() => {
                      setRenamingId(layer.id);
                      setRenameDraft(layer.name);
                    }}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {renderLayerIcon(layer.type)}
                    {renamingId === layer.id ? (
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRename(layer.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(layer.id);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        className="bg-[#111215] border border-blue-500 rounded px-1.5 py-0.5 text-xs text-white w-full focus:outline-none"
                      />
                    ) : (
                      <span
                        className={`text-xs truncate ${
                          layer.visible ? 'text-[#E4E7EC]' : 'text-[#6E7684] line-through'
                        }`}
                      >
                        {layer.name}
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(
                          layer.id,
                          { visible: !layer.visible },
                          layer.visible ? '隐藏图层' : '显示图层'
                        )
                      }
                      aria-label={`${layer.visible ? '隐藏' : '显示'} ${layer.name}`}
                      title={layer.visible ? '隐藏图层' : '显示图层'}
                      className="p-1 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
                    >
                      {layer.visible ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5 text-[#6E7684]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(
                          layer.id,
                          { locked: !layer.locked },
                          layer.locked ? '解锁图层' : '锁定图层'
                        )
                      }
                      aria-label={`${layer.locked ? '解锁' : '锁定'} ${layer.name}`}
                      title={layer.locked ? '解锁图层' : '锁定图层'}
                      className="p-1 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
                    >
                      {layer.locked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {isSelected && (
                  <div className="mt-2 pt-1.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9BA3B0]">
                    <span className="font-mono-tabular">
                      {Math.round(layer.opacity * 100)}%
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!canMoveUp}
                        onClick={() => onReorderLayer(layer.id, 'up')}
                        aria-label={`上移图层 ${layer.name}`}
                        title="上移一层"
                        className="p-1 rounded hover:bg-white/10 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={!canMoveDown}
                        onClick={() => onReorderLayer(layer.id, 'down')}
                        aria-label={`下移图层 ${layer.name}`}
                        title="下移一层"
                        className="p-1 rounded hover:bg-white/10 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateLayer(layer.id)}
                        aria-label={`复制图层 ${layer.name}`}
                        title="复制图层"
                        className="p-1 rounded hover:bg-white/10 hover:text-white"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteLayer(layer.id)}
                        aria-label={`删除图层 ${layer.name}`}
                        title="删除图层"
                        className="p-1 rounded hover:bg-red-500/20 hover:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

const TextPropertiesEditor: React.FC<{
  layer: TextLayer;
  onUpdate: (patch: Partial<TextLayer>, commitLabel?: string) => void;
}> = ({ layer, onUpdate }) => {
  return (
    <div className="pt-2 border-t border-white/[0.08] space-y-2">
      <div className="space-y-1">
        <label htmlFor="text-content-input" className="text-[11px] text-[#9BA3B0]">
          文字内容
        </label>
        <textarea
          id="text-content-input"
          rows={2}
          value={layer.text}
          onChange={(e) =>
            onUpdate({
              text: e.target.value,
              name: `文字 · ${e.target.value.slice(0, 10) || '空'}`,
            })
          }
          onBlur={() => onUpdate({ text: layer.text }, '编辑文字内容')}
          className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500 resize-none"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label htmlFor="text-font-select" className="text-[11px] text-[#9BA3B0]">
            字体
          </label>
          <select
            id="text-font-select"
            value={layer.fontFamily}
            onChange={(e) =>
              onUpdate({ fontFamily: e.target.value }, '修改文字字体')
            }
            className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC]"
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.label} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="text-size-input" className="text-[11px] text-[#9BA3B0]">
            字号 (px)
          </label>
          <input
            id="text-size-input"
            type="number"
            min={10}
            max={400}
            value={layer.fontSize}
            onChange={(e) =>
              onUpdate(
                { fontSize: Math.max(10, Number(e.target.value) || 12) },
                '修改字号'
              )
            }
            className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-white font-mono-tabular"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <label htmlFor="text-color-input" className="text-[11px] text-[#9BA3B0]">
            颜色
          </label>
          <input
            id="text-color-input"
            type="color"
            value={layer.color}
            onChange={(e) => onUpdate({ color: e.target.value }, '修改文字颜色')}
            className="w-6 h-6 rounded bg-transparent border border-white/20 cursor-pointer"
          />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onUpdate(
                { fontWeight: layer.fontWeight === 700 ? 400 : 700 },
                '切换文字加粗'
              )
            }
            className={`px-2 py-1 text-[11px] font-bold rounded ${
              layer.fontWeight === 700
                ? 'bg-blue-600 text-white'
                : 'bg-[#23262F] text-[#A0A8B5]'
            }`}
          >
            B
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdate(
                { fontStyle: layer.fontStyle === 'italic' ? 'normal' : 'italic' },
                '切换文字斜体'
              )
            }
            className={`px-2 py-1 text-[11px] italic rounded ${
              layer.fontStyle === 'italic'
                ? 'bg-blue-600 text-white'
                : 'bg-[#23262F] text-[#A0A8B5]'
            }`}
          >
            I
          </button>
          {(['left', 'center', 'right'] as const).map((align) => (
            <button
              key={align}
              type="button"
              onClick={() => onUpdate({ textAlign: align }, '修改文字对齐')}
              className={`px-1.5 py-1 text-[11px] rounded ${
                layer.textAlign === align
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#23262F] text-[#A0A8B5]'
              }`}
            >
              {align === 'left' ? '左' : align === 'center' ? '中' : '右'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[#9BA3B0]">
            <span>字间距</span>
            <span className="font-mono-tabular">{layer.letterSpacing}</span>
          </div>
          <input
            type="range"
            min={-4}
            max={32}
            value={layer.letterSpacing}
            onChange={(e) => onUpdate({ letterSpacing: Number(e.target.value) })}
            onPointerUp={() =>
              onUpdate({ letterSpacing: layer.letterSpacing }, '调整字间距')
            }
            className="studio-slider w-full"
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[#9BA3B0]">
            <span>行间距</span>
            <span className="font-mono-tabular">{layer.lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.8}
            max={2.5}
            step={0.05}
            value={layer.lineHeight}
            onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) })}
            onPointerUp={() =>
              onUpdate({ lineHeight: layer.lineHeight }, '调整行间距')
            }
            className="studio-slider w-full"
          />
        </div>
      </div>
    </div>
  );
};

const ShapePropertiesEditor: React.FC<{
  layer: ShapeLayer;
  onUpdate: (patch: Partial<ShapeLayer>, commitLabel?: string) => void;
}> = ({ layer, onUpdate }) => {
  return (
    <div className="pt-2 border-t border-white/[0.08] space-y-2">
      <div className="flex items-center justify-between gap-1">
        {(['rect', 'circle', 'line', 'arrow'] as ShapeKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => onUpdate({ shapeKind: kind }, '更换形状类型')}
            className={`flex-1 py-1 text-[11px] rounded ${
              layer.shapeKind === kind
                ? 'bg-blue-600 text-white'
                : 'bg-[#23262F] text-[#A0A8B5] hover:text-white'
            }`}
          >
            {kind === 'rect'
              ? '矩形'
              : kind === 'circle'
                ? '圆形'
                : kind === 'line'
                  ? '直线'
                  : '箭头'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2 items-center">
        <div className="flex items-center gap-1.5">
          <label htmlFor="shape-fill" className="text-[11px] text-[#9BA3B0]">
            填充
          </label>
          <input
            id="shape-fill"
            type="color"
            value={
              layer.fillColor.startsWith('#') ? layer.fillColor : '#3B82F6'
            }
            onChange={(e) => onUpdate({ fillColor: e.target.value }, '修改填充色')}
            className="w-6 h-6 rounded bg-transparent border border-white/20 cursor-pointer"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="shape-stroke" className="text-[11px] text-[#9BA3B0]">
            描边
          </label>
          <input
            id="shape-stroke"
            type="color"
            value={
              layer.strokeColor.startsWith('#') ? layer.strokeColor : '#3B82F6'
            }
            onChange={(e) => onUpdate({ strokeColor: e.target.value }, '修改描边色')}
            className="w-6 h-6 rounded bg-transparent border border-white/20 cursor-pointer"
          />
        </div>

        <div className="flex items-center gap-1">
          <label htmlFor="shape-width" className="text-[11px] text-[#9BA3B0]">
            线宽
          </label>
          <input
            id="shape-width"
            type="number"
            min={0}
            max={60}
            value={layer.strokeWidth}
            onChange={(e) =>
              onUpdate({ strokeWidth: Math.max(0, Number(e.target.value) || 0) }, '修改描边宽度')
            }
            className="w-12 bg-[#121418] border border-white/[0.1] rounded px-1.5 py-0.5 text-[11px] text-white font-mono-tabular"
          />
        </div>
      </div>
    </div>
  );
};
