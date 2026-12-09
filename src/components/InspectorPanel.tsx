import React from 'react';
import {
  Brush,
  History,
  Info,
  Layers,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { HistogramData } from '../engine/adjustments';
import { AdjustmentsTab } from './AdjustmentsTab';
import { FiltersTab } from './FiltersTab';
import { HistoryTab } from './HistoryTab';
import { HistogramPanel } from './HistogramPanel';
import { InfoTab } from './InfoTab';
import { LayersTab } from './LayersTab';
import { MasksTab } from './MasksTab';
import type {
  Adjustments,
  AssetRecord,
  BrushSettings,
  FilterConfig,
  FilterPreset,
  HistoryEntry,
  HslAdjustments,
  ImageLayer,
  Layer,
  LocalMask,
  ShapeKind,
  ShapeSettings,
  ToneCurves,
  ToolType,
} from '../types/editor';

export type InspectorTabId =
  | 'adjust'
  | 'masks'
  | 'filters'
  | 'layers'
  | 'info'
  | 'history';

interface InspectorPanelProps {
  activeTab: InspectorTabId;
  onChangeTab: (tab: InspectorTabId) => void;
  activeTool: ToolType;
  histogram: HistogramData | null;
  layers: Layer[];
  selectedLayerId: string | null;
  targetImageLayer: ImageLayer | null;
  targetSourceImage: HTMLImageElement | null;
  targetAsset: AssetRecord | null;
  presets: FilterPreset[];
  historyEntries: HistoryEntry[];
  historyIndex: number;
  brushSettings: BrushSettings;
  shapeSettings: ShapeSettings;
  selectedMaskId: string | null;
  showMaskOverlay: boolean;
  hasCopiedParams: boolean;
  onChangeBrushSettings: (next: BrushSettings) => void;
  onChangeShapeSettings: (next: ShapeSettings) => void;
  onUpdateAdjustments: (next: Adjustments, commitLabel?: string) => void;
  onUpdateCurves: (next: ToneCurves, commitLabel?: string) => void;
  onUpdateHsl: (next: HslAdjustments, commitLabel?: string) => void;
  onCopyParams: () => void;
  onPasteParams: () => void;
  onActivateTool: (tool: ToolType) => void;
  onSaveCustomPreset: (name: string, adjustments: Adjustments) => void;
  onDeleteCustomPreset: (id: string) => void;
  onChangeFilter: (next: FilterConfig, commitLabel?: string) => void;
  onSelectLayer: (id: string) => void;
  onUpdateLayer: (id: string, patch: Partial<Layer>, commitLabel?: string) => void;
  onReorderLayer: (id: string, dir: 'up' | 'down') => void;
  onDuplicateLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onImportImageLayer: () => void;
  onAddTextLayer: () => void;
  onAddShapeLayer: (kind: ShapeKind) => void;
  onJumpToHistory: (idx: number) => void;
  onToggleMaskOverlay: () => void;
  onSelectMask: (id: string | null) => void;
  onCreateMask: (type: LocalMask['type']) => void;
  onUpdateMask: (
    maskId: string,
    patch: Partial<LocalMask>,
    commitLabel?: string
  ) => void;
  onDeleteMask: (maskId: string) => void;
}

const TABS: Array<{
  id: InspectorTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'adjust', label: '调色', icon: SlidersHorizontal },
  { id: 'masks', label: '局部', icon: Brush },
  { id: 'filters', label: '滤镜', icon: Sparkles },
  { id: 'layers', label: '图层', icon: Layers },
  { id: 'info', label: '信息', icon: Info },
  { id: 'history', label: '历史', icon: History },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  onChangeTab,
  activeTool,
  histogram,
  layers,
  selectedLayerId,
  targetImageLayer,
  targetSourceImage,
  targetAsset,
  presets,
  historyEntries,
  historyIndex,
  brushSettings,
  shapeSettings,
  selectedMaskId,
  showMaskOverlay,
  hasCopiedParams,
  onChangeBrushSettings,
  onChangeShapeSettings,
  onUpdateAdjustments,
  onUpdateCurves,
  onUpdateHsl,
  onCopyParams,
  onPasteParams,
  onActivateTool,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onChangeFilter,
  onSelectLayer,
  onUpdateLayer,
  onReorderLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onImportImageLayer,
  onAddTextLayer,
  onAddShapeLayer,
  onJumpToHistory,
  onToggleMaskOverlay,
  onSelectMask,
  onCreateMask,
  onUpdateMask,
  onDeleteMask,
}) => {
  const isPaintingBrushMask =
    activeTab === 'masks' &&
    activeTool === 'brush' &&
    Boolean(targetImageLayer?.masks?.some((m) => m.id === selectedMaskId && m.type === 'brush'));

  return (
    <aside
      aria-label="属性检查器"
      className="w-[324px] bg-[#17191E] border-l border-white/[0.08] flex flex-col shrink-0 select-none z-20"
    >
      {/* Live RGB & Luminance Histogram pinned at top */}
      <HistogramPanel histogram={histogram} />

      {/* Contextual Tool Options Strip */}
      {(activeTool === 'brush' || activeTool === 'eraser') && (
        <div className="px-3.5 py-2.5 bg-[#1D2027] border-b border-white/[0.08] space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs font-semibold text-white">
            <span>
              {isPaintingBrushMask
                ? '画笔蒙版笔刷设置'
                : activeTool === 'brush'
                  ? '画笔设置'
                  : '橡皮擦设置'}
            </span>
            {activeTool === 'brush' && !isPaintingBrushMask && (
              <input
                type="color"
                aria-label="画笔颜色"
                value={brushSettings.color}
                onChange={(e) =>
                  onChangeBrushSettings({ ...brushSettings, color: e.target.value })
                }
                className="w-6 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#9BA3B0]">
                <span>笔刷大小</span>
                <span className="font-mono-tabular">{brushSettings.size}px</span>
              </div>
              <input
                type="range"
                min={2}
                max={120}
                value={brushSettings.size}
                onChange={(e) =>
                  onChangeBrushSettings({
                    ...brushSettings,
                    size: Number(e.target.value),
                  })
                }
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#9BA3B0]">
                <span>不透明度</span>
                <span className="font-mono-tabular">
                  {Math.round(brushSettings.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                value={Math.round(brushSettings.opacity * 100)}
                onChange={(e) =>
                  onChangeBrushSettings({
                    ...brushSettings,
                    opacity: Number(e.target.value) / 100,
                  })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>
        </div>
      )}

      {activeTool === 'wb' && (
        <div className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/30 text-[11px] text-amber-200 shrink-0">
          白平衡吸管已激活：请在画布上点击画面中的中性灰或白色区域以自动校正色温与色调。
        </div>
      )}

      {(activeTool === 'linear-mask' || activeTool === 'radial-mask') && (
        <div className="px-3.5 py-2 bg-blue-500/10 border-b border-blue-500/30 text-[11px] text-blue-200 shrink-0">
          {activeTool === 'linear-mask'
            ? '线性渐变蒙版：在画布上拖动起点与终点控制点，调整渐变方向与过渡区间。'
            : '径向渐变蒙版：在画布上拖动中心圆点或边缘控制点，调整选区大小与位置。'}
        </div>
      )}

      {activeTool === 'shape' && (
        <div className="px-3.5 py-2.5 bg-[#1D2027] border-b border-white/[0.08] space-y-2 shrink-0">
          <div className="text-xs font-semibold text-white">绘制形状预设（点击画布放置）</div>
          <div className="grid grid-cols-4 gap-1">
            {(['rect', 'circle', 'line', 'arrow'] as ShapeKind[]).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() =>
                  onChangeShapeSettings({ ...shapeSettings, shapeKind: kind })
                }
                className={`py-1 text-[11px] rounded ${
                  shapeSettings.shapeKind === kind
                    ? 'bg-blue-600 text-white'
                    : 'bg-[#252934] text-[#A0A8B5] hover:text-white'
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
        </div>
      )}

      {/* Inspector Tabs (6 tabs cleanly laid out) */}
      <div
        role="tablist"
        aria-label="属性面板标签页"
        className="grid grid-cols-6 border-b border-white/[0.08] bg-[#14161A] p-1 gap-0.5 shrink-0"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(tab.id)}
              className={`py-1.5 px-0.5 rounded-md text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#252934] text-white shadow-sm'
                  : 'text-[#8E96A4] hover:text-[#E4E7EC]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'adjust' && (
          <AdjustmentsTab
            imageLayer={targetImageLayer}
            histogram={histogram}
            hasCopiedParams={hasCopiedParams}
            onUpdateAdjustments={onUpdateAdjustments}
            onUpdateCurves={onUpdateCurves}
            onUpdateHsl={onUpdateHsl}
            onCopyParams={onCopyParams}
            onPasteParams={onPasteParams}
            onActivateWbTool={() => onActivateTool('wb')}
            onSaveAsPreset={onSaveCustomPreset}
          />
        )}
        {activeTab === 'masks' && (
          <MasksTab
            imageLayer={targetImageLayer}
            selectedMaskId={selectedMaskId}
            showMaskOverlay={showMaskOverlay}
            onToggleMaskOverlay={onToggleMaskOverlay}
            onSelectMask={onSelectMask}
            onCreateMask={onCreateMask}
            onUpdateMask={onUpdateMask}
            onDeleteMask={onDeleteMask}
            onActivateTool={onActivateTool}
          />
        )}
        {activeTab === 'filters' && (
          <FiltersTab
            imageLayer={targetImageLayer}
            sourceImage={targetSourceImage}
            presets={presets}
            onChangeFilter={onChangeFilter}
            onDeleteCustomPreset={onDeleteCustomPreset}
          />
        )}
        {activeTab === 'layers' && (
          <LayersTab
            layers={layers}
            selectedLayerId={selectedLayerId}
            onSelectLayer={onSelectLayer}
            onUpdateLayer={onUpdateLayer}
            onReorderLayer={onReorderLayer}
            onDuplicateLayer={onDuplicateLayer}
            onDeleteLayer={onDeleteLayer}
            onImportImageLayer={onImportImageLayer}
            onAddTextLayer={onAddTextLayer}
            onAddShapeLayer={onAddShapeLayer}
          />
        )}
        {activeTab === 'info' && <InfoTab asset={targetAsset} />}
        {activeTab === 'history' && (
          <HistoryTab
            entries={historyEntries}
            currentIndex={historyIndex}
            onJumpToIndex={onJumpToHistory}
          />
        )}
      </div>
    </aside>
  );
};
