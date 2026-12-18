import React from 'react';
import {
  Bookmark,
  Brush,
  Copy,
  Crosshair,
  Film,
  History,
  Info,
  Layers,
  PanelRightClose,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { HistogramData } from '../engine/adjustments';
import type { CachedImageSource } from '../engine/canvasRenderer';
import { AdjustmentsTab } from './AdjustmentsTab';
import { FilmCanvasHandleMode, FilmLabTab } from './FilmLabTab';
import { FiltersTab } from './FiltersTab';
import { GeometryToolPanel } from './GeometryToolPanel';
import { HistoryTab } from './HistoryTab';
import { HistogramPanel } from './HistogramPanel';
import { InfoTab } from './InfoTab';
import { LayersTab } from './LayersTab';
import { MasksTab } from './MasksTab';
import { SnapshotsTab } from './SnapshotsTab';
import type {
  Adjustments,
  AssetRecord,
  AutoEnhanceAction,
  AutoWbStrategy,
  BrushSettings,
  ColorGradingConfig,
  ColorSamplePoint,
  CompareMode,
  EditSnapshot,
  FilmLabConfig,
  FilmRecipe,
  FilterConfig,
  FilterPreset,
  GeometryConfig,
  GeometryGridPreset,
  GeometryToolMode,
  HistoryActionType,
  HistoryEntry,
  HslAdjustments,
  ImageLayer,
  Layer,
  LocalMask,
  PointColorSwatch,
  RawDevelopConfig,
  RetouchSettings,
  ShapeKind,
  ShapeSettings,
  StackDocumentMetadata,
  ToneCurves,
  ToolType,
} from '../types/editor';

export type InspectorTabId =
  | 'adjust'
  | 'masks'
  | 'film'
  | 'filters'
  | 'layers'
  | 'history'
  | 'snapshots'
  | 'info';

interface InspectorPanelProps {
  activeTab: InspectorTabId;
  onChangeTab: (tab: InspectorTabId) => void;
  width?: number;
  onResizeWidth?: (nextWidth: number) => void;
  onCollapse?: () => void;
  activeTool: ToolType;
  histogram?: HistogramData | null;
  showHighlightWarning: boolean;
  showShadowWarning: boolean;
  onToggleHighlightWarning: () => void;
  onToggleShadowWarning: () => void;
  colorSample: ColorSamplePoint | null;
  onCopyHexSample: (hex: string) => void;
  onUseSampleAsBrushColor: (hex: string) => void;
  retouchSettings: RetouchSettings;
  onChangeRetouchSettings: (next: RetouchSettings) => void;
  onClearRetouchStrokes: () => void;
  snapshots: EditSnapshot[];
  onCreateSnapshot: (name: string) => void;
  onApplySnapshot: (id: string) => void;
  onRenameSnapshot: (id: string, name: string) => void;
  onDeleteSnapshot: (id: string) => void;
  layers: Layer[];
  selectedLayerId: string | null;
  targetImageLayer: ImageLayer | null;
  targetSourceImage: CachedImageSource | null;
  targetAsset: AssetRecord | null;
  presets: FilterPreset[];
  historyEntries: HistoryEntry[];
  historyIndex: number;
  maxHistory: number;
  canUndo: boolean;
  canRedo: boolean;
  brushSettings: BrushSettings;
  shapeSettings: ShapeSettings;
  selectedMaskId: string | null;
  showMaskOverlay: boolean;
  hasCopiedParams: boolean;
  wbStrategy: AutoWbStrategy;
  canRestorePreAuto: boolean;
  onChangeWbStrategy: (strategy: AutoWbStrategy) => void;
  onRunAutoEnhance: (action: AutoEnhanceAction) => void;
  onRestorePreAuto: () => void;
  onChangeBrushSettings: (next: BrushSettings) => void;
  onChangeShapeSettings: (next: ShapeSettings) => void;
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onUpdateAdjustments: (
    next: Adjustments,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onUpdateCurves: (next: ToneCurves, commitLabel?: string) => void;
  onUpdateHsl: (next: HslAdjustments, commitLabel?: string) => void;
  onUpdateColorGrading: (next: ColorGradingConfig, commitLabel?: string) => void;
  onUpdatePointColors: (next: PointColorSwatch[], commitLabel?: string) => void;
  activePointColorId: string | null;
  previewPointColorId: string | null;
  onSelectPointColor: (id: string | null) => void;
  onTogglePreviewPointColor: (id: string | null) => void;
  onUpdateBloomLinked: (intensity: number, commitLabel?: string) => void;
  onUpdateGeometry: (
    next: GeometryConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onAutoStraighten: () => void;
  onAutoVerticalPerspective: () => void;
  onApplyLensProfile: (enabled: boolean) => void;
  geometryMode: GeometryToolMode;
  geometryGridPreset: GeometryGridPreset;
  horizonDetectionMeta: { angleDeg: number; confidence: number } | null;
  verticalDetectionMeta: { vertical: number; straighten: number; confidence: number } | null;
  previewVerticalFromGuides: { vertical: number; straighten: number };
  onChangeGeometryMode: (mode: GeometryToolMode) => void;
  onChangeGeometryGridPreset: (preset: GeometryGridPreset) => void;
  onApplyVerticalGuides: () => void;
  onResetVerticalGuides: () => void;
  onResetAllAdjustments: () => void;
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
  onUndo: () => void;
  onRedo: () => void;
  onJumpToHistory: (idx: number) => void;
  onChangeMaxHistory: (limit: number) => void;
  onClearHistory: () => void;
  onToggleMaskOverlay: () => void;
  onSelectMask: (id: string | null) => void;
  onCreateMask: (type: LocalMask['type']) => void;
  onDuplicateMask: (maskId: string) => void;
  onResetMaskAdjustments: (maskId: string) => void;
  maskBrushMode: 'add' | 'subtract';
  onChangeMaskBrushMode: (mode: 'add' | 'subtract') => void;
  onUpdateMask: (
    maskId: string,
    patch: Partial<LocalMask>,
    commitLabel?: string
  ) => void;
  onDeleteMask: (maskId: string) => void;
  stackDocument?: StackDocumentMetadata;
  onReopenStackStudio?: () => void;
  filmRecipes: FilmRecipe[];
  compareMode: CompareMode;
  activeFilmHandleMode: FilmCanvasHandleMode;
  onToggleFilmHandleMode: (mode: FilmCanvasHandleMode) => void;
  onToggleCompareOriginal: () => void;
  onUpdateFilmLab: (
    next: FilmLabConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onSaveFilmRecipe: (name: string, description: string, config: FilmLabConfig) => void;
  onDeleteFilmRecipe: (id: string) => void;
  onImportFilmRecipe: (recipe: FilmRecipe) => void;
  canUpgradeRaw?: boolean;
  isUpgradingRaw?: boolean;
  onUpgradeRawFullRes?: () => void;
  onUpdateRawDevelop?: (next: RawDevelopConfig, commitLabel?: string) => void;
  onRedevelopRaw?: () => void;
  onOpenPhotoStats?: () => void;
}

const TABS: Array<{
  id: InspectorTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'adjust', label: '调色', icon: SlidersHorizontal },
  { id: 'masks', label: '局部', icon: Brush },
  { id: 'film', label: '胶片', icon: Film },
  { id: 'filters', label: '滤镜', icon: Sparkles },
  { id: 'layers', label: '图层', icon: Layers },
  { id: 'history', label: '历史', icon: History },
  { id: 'snapshots', label: '快照', icon: Bookmark },
  { id: 'info', label: '信息', icon: Info },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  onChangeTab,
  width = 324,
  onResizeWidth,
  onCollapse,
  activeTool,
  histogram,
  showHighlightWarning,
  showShadowWarning,
  onToggleHighlightWarning,
  onToggleShadowWarning,
  colorSample,
  onCopyHexSample,
  onUseSampleAsBrushColor,
  retouchSettings,
  onChangeRetouchSettings,
  onClearRetouchStrokes,
  snapshots,
  onCreateSnapshot,
  onApplySnapshot,
  onRenameSnapshot,
  onDeleteSnapshot,
  layers,
  selectedLayerId,
  targetImageLayer,
  targetSourceImage,
  targetAsset,
  presets,
  historyEntries,
  historyIndex,
  maxHistory,
  canUndo,
  canRedo,
  brushSettings,
  shapeSettings,
  selectedMaskId,
  showMaskOverlay,
  hasCopiedParams,
  wbStrategy,
  canRestorePreAuto,
  onChangeWbStrategy,
  onRunAutoEnhance,
  onRestorePreAuto,
  onChangeBrushSettings,
  onChangeShapeSettings,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateAdjustments,
  onUpdateCurves,
  onUpdateHsl,
  onUpdateColorGrading,
  onUpdatePointColors,
  activePointColorId,
  previewPointColorId,
  onSelectPointColor,
  onTogglePreviewPointColor,
  onUpdateBloomLinked,
  onUpdateGeometry,
  onAutoStraighten,
  onAutoVerticalPerspective,
  onApplyLensProfile,
  geometryMode,
  geometryGridPreset,
  horizonDetectionMeta,
  verticalDetectionMeta,
  previewVerticalFromGuides,
  onChangeGeometryMode,
  onChangeGeometryGridPreset,
  onApplyVerticalGuides,
  onResetVerticalGuides,
  onResetAllAdjustments,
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
  onUndo,
  onRedo,
  onJumpToHistory,
  onChangeMaxHistory,
  onClearHistory,
  onToggleMaskOverlay,
  onSelectMask,
  onCreateMask,
  onDuplicateMask,
  onResetMaskAdjustments,
  maskBrushMode,
  onChangeMaskBrushMode,
  onUpdateMask,
  onDeleteMask,
  stackDocument,
  onReopenStackStudio,
  filmRecipes,
  compareMode,
  activeFilmHandleMode,
  onToggleFilmHandleMode,
  onToggleCompareOriginal,
  onUpdateFilmLab,
  onSaveFilmRecipe,
  onDeleteFilmRecipe,
  onImportFilmRecipe,
  canUpgradeRaw,
  isUpgradingRaw,
  onUpgradeRawFullRes,
  onUpdateRawDevelop,
  onRedevelopRaw,
  onOpenPhotoStats,
}) => {
  const isPaintingBrushMask =
    activeTab === 'masks' &&
    activeTool === 'brush' &&
    Boolean(targetImageLayer?.masks?.some((m) => m.id === selectedMaskId && m.type === 'brush'));

  const isRetouchTool =
    activeTool === 'heal' ||
    activeTool === 'clone' ||
    activeTool === 'blur-brush' ||
    activeTool === 'sharpen-brush';

  const retouchToolTitle =
    activeTool === 'heal'
      ? '修复画笔（邻域内容填补污点）'
      : activeTool === 'clone'
        ? '仿制图章（复制指定源区域）'
        : activeTool === 'blur-brush'
          ? '局部模糊画笔'
          : '局部锐化画笔';

  const startResizeDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onResizeWidth) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(280, Math.min(440, startWidth - (ev.clientX - startX)));
      onResizeWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <aside
      aria-label="属性检查器"
      style={{ width }}
      className="relative bg-[#17191E] border-l border-white/[0.08] flex flex-col shrink-0 select-none z-20"
    >
      {onResizeWidth && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整右侧面板宽度（双击恢复默认）"
          title="拖动调整右侧面板宽度（双击恢复默认 324px）"
          onPointerDown={startResizeDrag}
          onDoubleClick={() => onResizeWidth(324)}
          className="absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-blue-500/60 active:bg-blue-500 transition-colors z-30"
        />
      )}

      {onCollapse && (
        <div className="px-3 py-1 bg-[#14161B] border-b border-white/[0.06] flex items-center justify-between text-[11px] text-[#8E96A4] shrink-0">
          <span>检查器</span>
          <button
            type="button"
            onClick={onCollapse}
            aria-label="折叠右侧检查器"
            title="折叠右侧检查器面板（可在 视图 菜单中重新打开）"
            className="p-0.5 rounded hover:bg-[#23262F] hover:text-white transition-colors"
          >
            <PanelRightClose className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Live RGB & Luminance Histogram pinned at top */}
      <HistogramPanel
        histogram={histogram}
        showHighlightWarning={showHighlightWarning}
        showShadowWarning={showShadowWarning}
        onToggleHighlightWarning={onToggleHighlightWarning}
        onToggleShadowWarning={onToggleShadowWarning}
      />

      {/* Contextual Tool Options Strip */}
      {activeTool === 'picker' && (
        <div className="px-3.5 py-2.5 bg-[#1D2027] border-b border-white/[0.08] space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs font-semibold text-white">
            <span className="flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-blue-400" />
              <span>取色器数值读取</span>
            </span>
            {colorSample && (
              <span className="font-mono-tabular text-[11px] text-[#9BA3B0]">
                ({colorSample.x}, {colorSample.y})
              </span>
            )}
          </div>
          {colorSample ? (
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className="w-8 h-8 rounded-md border border-white/25 shrink-0"
                  style={{ backgroundColor: colorSample.hex }}
                />
                <div className="text-[11px] font-mono-tabular leading-tight space-y-0.5">
                  <div className="text-white font-medium">
                    RGB({colorSample.r}, {colorSample.g}, {colorSample.b})
                  </div>
                  <div className="text-[#9BA3B0]">
                    {colorSample.hex} · 亮度 {colorSample.luma}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onCopyHexSample(colorSample.hex)}
                  title="复制十六进制色值"
                  className="px-2 py-1 rounded bg-[#252934] hover:bg-[#313644] text-[10px] text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  <span>HEX</span>
                </button>
                <button
                  type="button"
                  onClick={() => onUseSampleAsBrushColor(colorSample.hex)}
                  title="设为画笔前景色"
                  className="px-2 py-1 rounded bg-blue-600/25 hover:bg-blue-600/40 text-[10px] text-blue-200 whitespace-nowrap"
                >
                  设画笔
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-[#9BA3B0]">
              在画布任意位置移动或点击鼠标即可实时查看该像素 RGB、亮度与色值。
            </p>
          )}
        </div>
      )}

      {isRetouchTool && (
        <div className="px-3.5 py-2.5 bg-[#1D2027] border-b border-white/[0.08] space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white">
            <span className="truncate">{retouchToolTitle}</span>
            {(targetImageLayer?.retouchStrokes?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={onClearRetouchStrokes}
                title="清空当前照片的所有修复笔触"
                className="px-1.5 py-0.5 rounded bg-[#252934] hover:bg-red-600/30 text-[10px] text-[#C8CDD6] hover:text-red-200 flex items-center gap-1 shrink-0"
              >
                <Trash2 className="w-3 h-3" />
                <span>清空</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-[#9BA3B0]">
                <span>大小</span>
                <span className="font-mono-tabular">{retouchSettings.size}px</span>
              </div>
              <input
                type="range"
                aria-label="修复画笔大小"
                min={8}
                max={120}
                value={retouchSettings.size}
                onChange={(e) =>
                  onChangeRetouchSettings({
                    ...retouchSettings,
                    size: Number(e.target.value),
                  })
                }
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-[#9BA3B0]">
                <span>羽化</span>
                <span className="font-mono-tabular">{retouchSettings.feather}%</span>
              </div>
              <input
                type="range"
                aria-label="修复画笔羽化"
                min={0}
                max={100}
                value={retouchSettings.feather}
                onChange={(e) =>
                  onChangeRetouchSettings({
                    ...retouchSettings,
                    feather: Number(e.target.value),
                  })
                }
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-[#9BA3B0]">
                <span>强度</span>
                <span className="font-mono-tabular">
                  {Math.round(retouchSettings.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="修复画笔强度"
                min={10}
                max={100}
                value={Math.round(retouchSettings.opacity * 100)}
                onChange={(e) =>
                  onChangeRetouchSettings({
                    ...retouchSettings,
                    opacity: Number(e.target.value) / 100,
                  })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>

          {activeTool === 'clone' && (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                aria-pressed={retouchSettings.pickingCloneSource}
                onClick={() =>
                  onChangeRetouchSettings({
                    ...retouchSettings,
                    pickingCloneSource: !retouchSettings.pickingCloneSource,
                  })
                }
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  retouchSettings.pickingCloneSource
                    ? 'bg-amber-500 text-black'
                    : 'bg-[#252934] hover:bg-[#313644] text-[#E4E7EC]'
                }`}
              >
                {retouchSettings.pickingCloneSource
                  ? '请在画布点击源区域...'
                  : '点击选取克隆源 (Alt+点)'}
              </button>
              <span className="text-[10px] font-mono-tabular text-[#8E96A4] whitespace-nowrap">
                {retouchSettings.cloneSource
                  ? `源: ${Math.round(retouchSettings.cloneSource.x * 100)}%,${Math.round(retouchSettings.cloneSource.y * 100)}%`
                  : '默认左上方采样'}
              </span>
            </div>
          )}
        </div>
      )}

      {(activeTool === 'brush' || activeTool === 'eraser') && (
        <div className="px-3.5 py-2.5 bg-[#1D2027] border-b border-white/[0.08] space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs font-semibold text-white">
            <span>
              {isPaintingBrushMask
                ? '画笔蒙版笔刷设置'
                : activeTool === 'brush'
                  ? '画笔设置'
                  : '橡皮擦设置（擦除绘制/修图笔触）'}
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

      {activeTool === 'point-color-picker' && (
        <div className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/30 text-[11px] text-amber-200 shrink-0 flex items-center justify-between gap-2">
          <span>点颜色吸管已激活：点击画面目标色彩（如服装、花卉、灯光）建立精准色彩选区。</span>
          <button
            type="button"
            onClick={() => onActivateTool('move')}
            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white shrink-0"
          >
            退出
          </button>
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

      {/* Inspector Tabs (8 single-line tabs) */}
      <div
        role="tablist"
        aria-label="属性面板标签页"
        className="grid grid-cols-8 border-b border-white/[0.08] bg-[#14161A] p-1 gap-0.5 shrink-0"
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
              className={`py-1.5 px-0.5 rounded-md text-[10px] font-medium flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap ${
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

      {/* Tab Body (or Standalone Geometry Studio when Geometry Tool is active) */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTool === 'geometry' ? (
          <GeometryToolPanel
            imageLayer={targetImageLayer}
            mode={geometryMode}
            gridPreset={geometryGridPreset}
            horizonDetectionMeta={horizonDetectionMeta}
            verticalDetectionMeta={verticalDetectionMeta}
            previewVerticalFromGuides={previewVerticalFromGuides}
            onChangeMode={onChangeGeometryMode}
            onChangeGridPreset={onChangeGeometryGridPreset}
            onBeginTransaction={onBeginTransaction}
            onCommitTransaction={onCommitTransaction}
            onUpdateGeometry={onUpdateGeometry}
            onAutoStraighten={onAutoStraighten}
            onAutoVerticalPerspective={onAutoVerticalPerspective}
            onApplyVerticalGuides={onApplyVerticalGuides}
            onResetVerticalGuides={onResetVerticalGuides}
            onApplyLensProfile={onApplyLensProfile}
            onDone={() => onActivateTool('move')}
          />
        ) : (
          <>
            {activeTab === 'adjust' && (
              <AdjustmentsTab
                imageLayer={targetImageLayer}
                activeTool={activeTool}
                histogram={histogram}
                hasCopiedParams={hasCopiedParams}
                isRawSource={Boolean(targetAsset?.exif?.fileFormat.startsWith('RAW'))}
                canRedevelopRaw={Boolean(canUpgradeRaw || targetAsset?.rawStage === 'full')}
                isRedevelopingRaw={Boolean(isUpgradingRaw)}
                wbStrategy={wbStrategy}
                canRestorePreAuto={canRestorePreAuto}
                activePointColorId={activePointColorId}
                previewPointColorId={previewPointColorId}
                onChangeWbStrategy={onChangeWbStrategy}
                onRunAutoEnhance={onRunAutoEnhance}
                onRestorePreAuto={onRestorePreAuto}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
                onUpdateAdjustments={onUpdateAdjustments}
                onUpdateCurves={onUpdateCurves}
                onUpdateHsl={onUpdateHsl}
                onUpdateColorGrading={onUpdateColorGrading}
                onUpdatePointColors={onUpdatePointColors}
                onSelectPointColor={onSelectPointColor}
                onTogglePreviewPointColor={onTogglePreviewPointColor}
                onActivatePointColorPicker={() => onActivateTool('point-color-picker')}
                onUpdateBloomLinked={onUpdateBloomLinked}
                onOpenFilmLabTab={() => onChangeTab('film')}
                onUpdateGeometry={onUpdateGeometry}
                onAutoStraighten={onAutoStraighten}
                onAutoVerticalPerspective={onAutoVerticalPerspective}
                onOpenGeometryTool={() => onActivateTool('geometry')}
                onApplyLensProfile={onApplyLensProfile}
                onResetAllAdjustments={onResetAllAdjustments}
                onCopyParams={onCopyParams}
                onPasteParams={onPasteParams}
                onActivateWbTool={() => onActivateTool('wb')}
                onSaveAsPreset={onSaveCustomPreset}
                onUpdateRawDevelop={onUpdateRawDevelop}
                onRedevelopRaw={onRedevelopRaw}
              />
            )}
        {activeTab === 'masks' && (
          <MasksTab
            imageLayer={targetImageLayer}
            selectedMaskId={selectedMaskId}
            showMaskOverlay={showMaskOverlay}
            maskBrushMode={maskBrushMode}
            onChangeMaskBrushMode={onChangeMaskBrushMode}
            onToggleMaskOverlay={onToggleMaskOverlay}
            onSelectMask={onSelectMask}
            onCreateMask={onCreateMask}
            onDuplicateMask={onDuplicateMask}
            onResetMaskAdjustments={onResetMaskAdjustments}
            onBeginTransaction={onBeginTransaction}
            onCommitTransaction={onCommitTransaction}
            onUpdateMask={onUpdateMask}
            onDeleteMask={onDeleteMask}
            onActivateTool={onActivateTool}
          />
        )}
        {activeTab === 'film' && (
          <FilmLabTab
            imageLayer={targetImageLayer}
            sourceImage={targetSourceImage}
            customRecipes={filmRecipes}
            compareMode={compareMode}
            hasCopiedParams={hasCopiedParams}
            activeFilmHandleMode={activeFilmHandleMode}
            onToggleFilmHandleMode={onToggleFilmHandleMode}
            onToggleCompareOriginal={onToggleCompareOriginal}
            onBeginTransaction={onBeginTransaction}
            onCommitTransaction={onCommitTransaction}
            onUpdateFilmLab={onUpdateFilmLab}
            onSaveFilmRecipe={onSaveFilmRecipe}
            onDeleteFilmRecipe={onDeleteFilmRecipe}
            onImportFilmRecipe={onImportFilmRecipe}
            onCopyParams={onCopyParams}
            onPasteParams={onPasteParams}
          />
        )}
        {activeTab === 'filters' && (
          <FiltersTab
            imageLayer={targetImageLayer}
            sourceImage={targetSourceImage}
            presets={presets}
            onBeginTransaction={onBeginTransaction}
            onCommitTransaction={onCommitTransaction}
            onChangeFilter={onChangeFilter}
            onDeleteCustomPreset={onDeleteCustomPreset}
          />
        )}
        {activeTab === 'layers' && (
          <LayersTab
            layers={layers}
            selectedLayerId={selectedLayerId}
            onSelectLayer={onSelectLayer}
            onBeginTransaction={onBeginTransaction}
            onCommitTransaction={onCommitTransaction}
            onUpdateLayer={onUpdateLayer}
            onReorderLayer={onReorderLayer}
            onDuplicateLayer={onDuplicateLayer}
            onDeleteLayer={onDeleteLayer}
            onImportImageLayer={onImportImageLayer}
            onAddTextLayer={onAddTextLayer}
            onAddShapeLayer={onAddShapeLayer}
            stackDocument={stackDocument}
            onReopenStackStudio={onReopenStackStudio}
          />
        )}
        {activeTab === 'history' && (
          <HistoryTab
            entries={historyEntries}
            currentIndex={historyIndex}
            maxHistory={maxHistory}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={onUndo}
            onRedo={onRedo}
            onJumpToIndex={onJumpToHistory}
            onChangeMaxHistory={onChangeMaxHistory}
            onClearHistory={onClearHistory}
          />
        )}
        {activeTab === 'snapshots' && (
          <SnapshotsTab
            snapshots={snapshots}
            onCreateSnapshot={onCreateSnapshot}
            onApplySnapshot={onApplySnapshot}
            onRenameSnapshot={onRenameSnapshot}
            onDeleteSnapshot={onDeleteSnapshot}
          />
        )}
            {activeTab === 'info' && (
              <InfoTab
                asset={targetAsset}
                canUpgradeRaw={canUpgradeRaw}
                isUpgradingRaw={isUpgradingRaw}
                onUpgradeRawFullRes={onUpgradeRawFullRes}
                onOpenPhotoStats={onOpenPhotoStats}
              />
            )}
          </>
        )}
      </div>
    </aside>
  );
};
