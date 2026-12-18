import React, { useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Compass,
  Pipette,
  RotateCcw,
  Scan,
} from 'lucide-react';
import {
  clamp,
  cloneRawDevelopConfig,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_HSL,
  DEFAULT_RAW_DEVELOP,
  HistogramData,
  isRawDevelopNeutral,
} from '../engine/adjustments';
import {
  cloneGeometry,
  DEFAULT_GEOMETRY,
  isFourPointIdentity,
  isGeometryNeutral,
} from '../engine/geometryAndRetouch';
import { AutoEnhanceSection } from './AutoEnhanceSection';
import { ColorGradingPanel } from './ColorGradingPanel';
import { CurveEditor } from './CurveEditor';
import { HslPanel } from './HslPanel';
import { PointColorPanel } from './PointColorPanel';
import { cloneColorGrading, isColorGradingNeutral } from '../engine/colorScience';
import type {
  Adjustments,
  AutoEnhanceAction,
  AutoWbStrategy,
  ColorGradingConfig,
  GeometryConfig,
  HistoryActionType,
  HslAdjustments,
  ImageLayer,
  PointColorSwatch,
  RawDemosaicMethod,
  RawDevelopConfig,
  RawWbPreset,
  ToneCurves,
  ToolType,
} from '../types/editor';

interface AdjustmentsTabProps {
  imageLayer: ImageLayer | null;
  activeTool: ToolType;
  histogram?: HistogramData | null;
  hasCopiedParams: boolean;
  isRawSource: boolean;
  canRedevelopRaw?: boolean;
  isRedevelopingRaw?: boolean;
  wbStrategy: AutoWbStrategy;
  canRestorePreAuto: boolean;
  activePointColorId: string | null;
  previewPointColorId: string | null;
  onChangeWbStrategy: (strategy: AutoWbStrategy) => void;
  onRunAutoEnhance: (action: AutoEnhanceAction) => void;
  onRestorePreAuto: () => void;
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
  onSelectPointColor: (id: string | null) => void;
  onTogglePreviewPointColor: (id: string | null) => void;
  onActivatePointColorPicker: () => void;
  onUpdateBloomLinked: (intensity: number, commitLabel?: string) => void;
  onOpenFilmLabTab: () => void;
  onUpdateGeometry: (
    next: GeometryConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onAutoStraighten: () => void;
  onAutoVerticalPerspective: () => void;
  onOpenGeometryTool: () => void;
  onApplyLensProfile: (enabled: boolean) => void;
  onResetAllAdjustments: () => void;
  onCopyParams: () => void;
  onPasteParams: () => void;
  onActivateWbTool: () => void;
  onSaveAsPreset: (name: string, adjustments: Adjustments) => void;
  onUpdateRawDevelop?: (next: RawDevelopConfig, commitLabel?: string) => void;
  onRedevelopRaw?: () => void;
}

interface SliderConfig {
  key: keyof Adjustments;
  label: string;
  min: number;
  max: number;
  step: number;
}

const EXPOSURE_SLIDERS: SliderConfig[] = [
  { key: 'exposure', label: '曝光 (EV)', min: -5, max: 5, step: 0.05 },
  { key: 'contrast', label: '对比度', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: '高光', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: '阴影', min: -100, max: 100, step: 1 },
  { key: 'whites', label: '白色色阶', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: '黑色色阶', min: -100, max: 100, step: 1 },
  { key: 'brightness', label: '亮度', min: -100, max: 100, step: 1 },
];

const COLOR_SLIDERS: SliderConfig[] = [
  { key: 'temperature', label: '色温', min: -100, max: 100, step: 1 },
  { key: 'tint', label: '色调', min: -100, max: 100, step: 1 },
  { key: 'vibrance', label: '自然饱和度', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: '饱和度', min: -100, max: 100, step: 1 },
];

const DETAIL_SLIDERS: SliderConfig[] = [
  { key: 'texture', label: '纹理 (Texture)', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: '清晰度 (Clarity)', min: -100, max: 100, step: 1 },
  { key: 'dehaze', label: '去雾 (Dehaze)', min: -100, max: 100, step: 1 },
  { key: 'sharpen', label: '锐化数量', min: 0, max: 100, step: 1 },
  { key: 'sharpenRadius', label: '锐化半径', min: 0.5, max: 3.0, step: 0.1 },
  { key: 'sharpenThreshold', label: '锐化阈值', min: 0, max: 100, step: 1 },
  { key: 'denoiseLuma', label: '亮度降噪', min: 0, max: 100, step: 1 },
  { key: 'denoiseColor', label: '色彩降噪', min: 0, max: 100, step: 1 },
];

type GeometrySliderKey =
  | 'straighten'
  | 'vertical'
  | 'horizontal'
  | 'distortion'
  | 'vignette'
  | 'chromaticAberration';
const GEOMETRY_SLIDERS: Array<{
  key: GeometrySliderKey;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'straighten', label: '水平校正 (°)', min: -45, max: 45, step: 0.5 },
  { key: 'vertical', label: '垂直透视', min: -100, max: 100, step: 1 },
  { key: 'horizontal', label: '水平透视', min: -100, max: 100, step: 1 },
  { key: 'distortion', label: '镜头畸变（桶形/枕形）', min: -100, max: 100, step: 1 },
  { key: 'vignette', label: '暗角修正', min: -100, max: 100, step: 1 },
  { key: 'chromaticAberration', label: '色差修正（紫边/绿边）', min: 0, max: 100, step: 1 },
];

export const AdjustmentsTab: React.FC<AdjustmentsTabProps> = ({
  imageLayer,
  activeTool,
  histogram,
  hasCopiedParams,
  isRawSource,
  canRedevelopRaw,
  isRedevelopingRaw,
  wbStrategy,
  canRestorePreAuto,
  activePointColorId,
  previewPointColorId,
  onChangeWbStrategy,
  onRunAutoEnhance,
  onRestorePreAuto,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateAdjustments,
  onUpdateCurves,
  onUpdateHsl,
  onUpdateColorGrading,
  onUpdatePointColors,
  onSelectPointColor,
  onTogglePreviewPointColor,
  onActivatePointColorPicker,
  onUpdateBloomLinked,
  onOpenFilmLabTab,
  onUpdateGeometry,
  onAutoStraighten,
  onAutoVerticalPerspective,
  onOpenGeometryTool,
  onApplyLensProfile,
  onResetAllAdjustments,
  onCopyParams,
  onPasteParams,
  onActivateWbTool,
  onSaveAsPreset,
  onUpdateRawDevelop,
  onRedevelopRaw,
}) => {
  const [openGroups, setOpenGroups] = useState({
    rawDevelop: true,
    exposure: true,
    color: true,
    curves: false,
    hsl: false,
    pointColor: false,
    colorGrading: false,
    detail: false,
    geometry: false,
  });
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const numericCommitTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (activePointColorId) {
      setOpenGroups((g) => (g.pointColor ? g : { ...g, pointColor: true }));
    }
  }, [activePointColorId]);

  React.useEffect(() => {
    return () => {
      if (numericCommitTimerRef.current !== null) {
        window.clearTimeout(numericCommitTimerRef.current);
      }
    };
  }, []);

  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请选择一个照片图层以调整曝光、曲线、HSL 分色、三向色彩分级与质感参数。可通过左上角「打开」或直接拖入照片。
      </div>
    );
  }

  const adj: Adjustments = { ...DEFAULT_ADJUSTMENTS, ...imageLayer.adjustments };
  const rawDev: RawDevelopConfig = cloneRawDevelopConfig(imageLayer.rawDevelop);
  const rawDevModified = !isRawDevelopNeutral(rawDev) || rawDev.demosaic !== DEFAULT_RAW_DEVELOP.demosaic;
  const geo: GeometryConfig = cloneGeometry(imageLayer.geometry);
  const hasModifiedGeometry = !isGeometryNeutral(geo) || geo.autoLensProfile || !isFourPointIdentity(geo.fourPoint);
  const colorGrading = cloneColorGrading(imageLayer.colorGrading);
  const pointColors = imageLayer.pointColors ?? [];
  const linkedBloomVal =
    imageLayer.filmLab?.enabled && imageLayer.filmLab.effects?.bloom?.enabled
      ? Math.round(imageLayer.filmLab.effects.bloom.intensity)
      : 0;

  const getGroupActionType = (groupId: 'exposure' | 'color' | 'detail'): HistoryActionType => {
    if (groupId === 'exposure') return 'adjust_exposure';
    if (groupId === 'color') return 'adjust_color';
    return 'adjust_detail';
  };

  const handleSliderInput = (cfg: SliderConfig, raw: string) => {
    const num = clamp(Number(raw), cfg.min, cfg.max);
    onUpdateAdjustments({ ...adj, [cfg.key]: Number.isFinite(num) ? num : 0 });
  };

  const handleNumericChange = (
    cfg: SliderConfig,
    raw: string,
    groupId: 'exposure' | 'color' | 'detail'
  ) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    const actionType = getGroupActionType(groupId);
    onBeginTransaction(actionType, `调整${cfg.label}`);
    const clamped = clamp(parsed, cfg.min, cfg.max);
    onUpdateAdjustments({ ...adj, [cfg.key]: clamped });
    if (numericCommitTimerRef.current !== null) {
      window.clearTimeout(numericCommitTimerRef.current);
    }
    numericCommitTimerRef.current = window.setTimeout(() => {
      numericCommitTimerRef.current = null;
      onCommitTransaction(`调整${cfg.label}`, actionType);
    }, 320);
  };

  const flushNumericCommit = (
    cfg: SliderConfig,
    groupId: 'exposure' | 'color' | 'detail'
  ) => {
    if (numericCommitTimerRef.current !== null) {
      window.clearTimeout(numericCommitTimerRef.current);
      numericCommitTimerRef.current = null;
    }
    onCommitTransaction(`调整${cfg.label}`, getGroupActionType(groupId));
  };

  const handleSliderCommit = (
    cfg: SliderConfig,
    groupId: 'exposure' | 'color' | 'detail'
  ) => {
    onCommitTransaction(`调整${cfg.label}`, getGroupActionType(groupId));
  };

  const handleResetSingle = (
    cfg: SliderConfig,
    groupId: 'exposure' | 'color' | 'detail'
  ) => {
    const defVal = DEFAULT_ADJUSTMENTS[cfg.key];
    if (adj[cfg.key] === defVal) return;
    onUpdateAdjustments(
      { ...adj, [cfg.key]: defVal },
      `重置${cfg.label}`,
      getGroupActionType(groupId)
    );
  };

  const handleResetSection = (
    id: 'exposure' | 'color' | 'detail',
    title: string,
    sliders: SliderConfig[]
  ) => {
    const next = { ...adj };
    let changed = false;
    for (const s of sliders) {
      if (next[s.key] !== DEFAULT_ADJUSTMENTS[s.key]) {
        next[s.key] = DEFAULT_ADJUSTMENTS[s.key];
        changed = true;
      }
    }
    if (changed) {
      onUpdateAdjustments(next, `重置${title}`, getGroupActionType(id));
    }
  };

  const handleResetAll = () => {
    onResetAllAdjustments();
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSaveAsPreset(trimmed, adj);
    setPresetName('');
    setSavingPreset(false);
  };

  const renderSliderGroup = (
    id: 'exposure' | 'color' | 'detail',
    title: string,
    sliders: SliderConfig[],
    extraHeader?: React.ReactNode,
    extraFooter?: React.ReactNode
  ) => {
    const expanded = openGroups[id];
    const hasModified = sliders.some((s) => adj[s.key] !== DEFAULT_ADJUSTMENTS[s.key]);

    return (
      <div className="border-b border-white/[0.06] py-2">
        <div className="px-3.5 py-1 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setOpenGroups((g) => ({ ...g, [id]: !g[id] }))}
            aria-expanded={expanded}
            className="flex-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            )}
            <span>{title}</span>
          </button>

          {hasModified && (
            <button
              type="button"
              onClick={() => handleResetSection(id, title, sliders)}
              title={`重置${title}`}
              aria-label={`重置${title}`}
              className="p-1 rounded text-[#8E96A4] hover:text-white hover:bg-white/10"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>

        {expanded && (
          <div className="px-3.5 pt-2 pb-1 space-y-2.5">
            {extraHeader}
            {sliders.map((cfg) => {
              const val = adj[cfg.key];
              const isModified = val !== DEFAULT_ADJUSTMENTS[cfg.key];
              const displayNum =
                cfg.step < 1 ? Number(val.toFixed(2)) : Math.round(val);
              const actionType = getGroupActionType(id);
              return (
                <div key={cfg.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label
                      htmlFor={`adj-${cfg.key}`}
                      onDoubleClick={() => handleResetSingle(cfg, id)}
                      title="双击恢复默认值"
                      className={`cursor-pointer select-none truncate ${
                        isModified ? 'text-blue-300 font-medium' : 'text-[#A0A8B5]'
                      }`}
                    >
                      {cfg.label}
                    </label>
                    <input
                      type="number"
                      aria-label={`${cfg.label}数值`}
                      min={cfg.min}
                      max={cfg.max}
                      step={cfg.step}
                      value={displayNum}
                      onFocus={() => onBeginTransaction(actionType, `调整${cfg.label}`)}
                      onChange={(e) => handleNumericChange(cfg, e.target.value, id)}
                      onBlur={() => flushNumericCommit(cfg, id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          flushNumericCommit(cfg, id);
                        } else if (
                          (e.ctrlKey || e.metaKey) &&
                          (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')
                        ) {
                          flushNumericCommit(cfg, id);
                        }
                      }}
                      className="w-14 bg-[#121418] border border-white/[0.08] focus:border-blue-500 rounded px-1.5 py-0.5 text-right font-mono-tabular text-[11px] text-[#E4E7EC] focus:outline-none"
                    />
                  </div>
                  <input
                    id={`adj-${cfg.key}`}
                    type="range"
                    min={cfg.min}
                    max={cfg.max}
                    step={cfg.step}
                    value={val}
                    onPointerDown={() => onBeginTransaction(actionType, `调整${cfg.label}`)}
                    onChange={(e) => {
                      onBeginTransaction(actionType, `调整${cfg.label}`);
                      handleSliderInput(cfg, e.target.value);
                    }}
                    onPointerUp={() => handleSliderCommit(cfg, id)}
                    onBlur={() => handleSliderCommit(cfg, id)}
                    onKeyUp={() => handleSliderCommit(cfg, id)}
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
            {extraFooter}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full">
      {/* Top Action Bar */}
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCopyParams}
            title="复制当前照片调色参数"
            className="px-2 py-1 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <ClipboardCopy className="w-3 h-3" />
            <span>复制参数</span>
          </button>
          <button
            type="button"
            disabled={!hasCopiedParams}
            onClick={onPasteParams}
            title="粘贴已复制的调色参数"
            className="px-2 py-1 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] disabled:opacity-35 disabled:pointer-events-none text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>粘贴</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSavingPreset((v) => !v)}
            title="将当前参数存为自定义预设"
            className="px-2 py-1 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <BookmarkPlus className="w-3 h-3" />
            <span>存预设</span>
          </button>
          <button
            type="button"
            onClick={handleResetAll}
            title="一键重置全部调色参数"
            className="px-2 py-1 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            <span>重置</span>
          </button>
        </div>
      </div>

      {savingPreset && (
        <form
          onSubmit={handleSaveSubmit}
          className="px-3.5 py-2.5 bg-[#1E2128] border-b border-white/[0.08] flex items-center gap-1.5 shrink-0"
        >
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="输入预设名称..."
            aria-label="预设名称"
            className="flex-1 min-w-0 bg-[#121418] border border-white/[0.12] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500"
            autoFocus
          />
          <button
            type="submit"
            className="px-2.5 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded whitespace-nowrap"
          >
            保存
          </button>
        </form>
      )}

      <div className="flex-1 overflow-y-auto studio-scroll">
        <AutoEnhanceSection
          adjustments={adj}
          isRaw={isRawSource}
          wbStrategy={wbStrategy}
          canRestorePreAuto={canRestorePreAuto}
          onChangeWbStrategy={onChangeWbStrategy}
          onRunAutoAction={onRunAutoEnhance}
          onRestorePreAuto={onRestorePreAuto}
        />

        {isRawSource && onUpdateRawDevelop && (
          <div className="border-b border-white/[0.06] py-2" data-testid="raw-develop-section">
            <div className="px-3.5 py-1 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setOpenGroups((g) => ({ ...g, rawDevelop: !g.rawDevelop }))}
                aria-expanded={openGroups.rawDevelop}
                className="flex-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
              >
                {openGroups.rawDevelop ? (
                  <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                )}
                <span>RAW 显影参数</span>
                <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-600/20 text-[9px] font-medium text-emerald-300">
                  16-bit 线性
                </span>
              </button>
              {rawDevModified && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateRawDevelop({ ...DEFAULT_RAW_DEVELOP }, '重置 RAW 显影参数')
                  }
                  title="重置 RAW 显影参数"
                  aria-label="重置 RAW 显影参数"
                  className="p-1 rounded text-[#8E96A4] hover:text-white hover:bg-white/10"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>

            {openGroups.rawDevelop && (
              <div className="px-3.5 pt-2 pb-1 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="raw-wb-preset"
                      className="text-[10px] text-[#A0A8B5] block"
                    >
                      白平衡预设
                    </label>
                    <select
                      id="raw-wb-preset"
                      value={rawDev.wbPreset}
                      onChange={(e) =>
                        onUpdateRawDevelop(
                          { ...rawDev, wbPreset: e.target.value as RawWbPreset },
                          `切换 RAW 白平衡 (${e.target.value})`
                        )
                      }
                      className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC] focus:outline-none focus:border-blue-500"
                    >
                      <option value="as-shot">原片拍摄 (As Shot)</option>
                      <option value="auto">自动白平衡 (Auto)</option>
                      <option value="daylight">日光 (Daylight)</option>
                      <option value="cloudy">阴天 / 阴影</option>
                      <option value="tungsten">白炽灯 (Tungsten)</option>
                      <option value="fluorescent">荧光灯</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="raw-demosaic-method"
                      className="text-[10px] text-[#A0A8B5] block"
                    >
                      去马赛克算法
                    </label>
                    <select
                      id="raw-demosaic-method"
                      value={rawDev.demosaic}
                      onChange={(e) =>
                        onUpdateRawDevelop(
                          { ...rawDev, demosaic: e.target.value as RawDemosaicMethod },
                          `切换去马赛克 (${e.target.value.toUpperCase()})`
                        )
                      }
                      className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC] focus:outline-none focus:border-blue-500"
                    >
                      <option value="ahd">AHD（标准高画质）</option>
                      <option value="dcb">DCB（高细节低伪彩）</option>
                      <option value="dht">DHT（平滑精细纹理）</option>
                      <option value="linear">Linear（极速线性）</option>
                    </select>
                  </div>
                </div>

                {/* Highlight Recovery */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label
                      htmlFor="raw-highlight-recovery"
                      onDoubleClick={() =>
                        onUpdateRawDevelop(
                          { ...rawDev, highlightRecovery: 0 },
                          '重置 RAW 高光恢复'
                        )
                      }
                      title="双击恢复默认值"
                      className={`cursor-pointer select-none ${
                        rawDev.highlightRecovery > 0
                          ? 'text-blue-300 font-medium'
                          : 'text-[#A0A8B5]'
                      }`}
                    >
                      高光恢复 (Highlight Recovery)
                    </label>
                    <span className="font-mono-tabular text-[#E4E7EC]">
                      {Math.round(rawDev.highlightRecovery)}%
                    </span>
                  </div>
                  <input
                    id="raw-highlight-recovery"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={rawDev.highlightRecovery}
                    onPointerDown={() =>
                      onBeginTransaction('adjust_raw_develop', '调整 RAW 高光恢复')
                    }
                    onChange={(e) => {
                      onBeginTransaction('adjust_raw_develop', '调整 RAW 高光恢复');
                      onUpdateRawDevelop({
                        ...rawDev,
                        highlightRecovery: clamp(Number(e.target.value), 0, 100),
                      });
                    }}
                    onPointerUp={() =>
                      onCommitTransaction('调整 RAW 高光恢复', 'adjust_raw_develop')
                    }
                    onBlur={() =>
                      onCommitTransaction('调整 RAW 高光恢复', 'adjust_raw_develop')
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Black Point & White Point */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label
                        htmlFor="raw-black-point"
                        onDoubleClick={() =>
                          onUpdateRawDevelop({ ...rawDev, blackPoint: 0 }, '重置 RAW 黑点')
                        }
                        className={`cursor-pointer select-none ${
                          rawDev.blackPoint !== 0
                            ? 'text-blue-300 font-medium'
                            : 'text-[#A0A8B5]'
                        }`}
                      >
                        黑点 (Black)
                      </label>
                      <span className="font-mono-tabular text-[#E4E7EC]">
                        {rawDev.blackPoint}
                      </span>
                    </div>
                    <input
                      id="raw-black-point"
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={rawDev.blackPoint}
                      onPointerDown={() =>
                        onBeginTransaction('adjust_raw_develop', '调整 RAW 黑点')
                      }
                      onChange={(e) => {
                        onBeginTransaction('adjust_raw_develop', '调整 RAW 黑点');
                        onUpdateRawDevelop({
                          ...rawDev,
                          blackPoint: clamp(Number(e.target.value), -50, 50),
                        });
                      }}
                      onPointerUp={() =>
                        onCommitTransaction('调整 RAW 黑点', 'adjust_raw_develop')
                      }
                      onBlur={() =>
                        onCommitTransaction('调整 RAW 黑点', 'adjust_raw_develop')
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label
                        htmlFor="raw-white-point"
                        onDoubleClick={() =>
                          onUpdateRawDevelop({ ...rawDev, whitePoint: 0 }, '重置 RAW 白点')
                        }
                        className={`cursor-pointer select-none ${
                          rawDev.whitePoint !== 0
                            ? 'text-blue-300 font-medium'
                            : 'text-[#A0A8B5]'
                        }`}
                      >
                        白点 (White)
                      </label>
                      <span className="font-mono-tabular text-[#E4E7EC]">
                        {rawDev.whitePoint}
                      </span>
                    </div>
                    <input
                      id="raw-white-point"
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={rawDev.whitePoint}
                      onPointerDown={() =>
                        onBeginTransaction('adjust_raw_develop', '调整 RAW 白点')
                      }
                      onChange={(e) => {
                        onBeginTransaction('adjust_raw_develop', '调整 RAW 白点');
                        onUpdateRawDevelop({
                          ...rawDev,
                          whitePoint: clamp(Number(e.target.value), -50, 50),
                        });
                      }}
                      onPointerUp={() =>
                        onCommitTransaction('调整 RAW 白点', 'adjust_raw_develop')
                      }
                      onBlur={() =>
                        onCommitTransaction('调整 RAW 白点', 'adjust_raw_develop')
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                {/* Neutral baseline & re-develop */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <label
                    className="flex items-center gap-1.5 text-[11px] text-[#D0D5DD] cursor-pointer"
                    title="默认关闭，按标准自适应亮度显影 RAW；勾选后切换为保留更多线性暗部/高光余量的中性基线"
                  >
                    <input
                      type="checkbox"
                      aria-label="中性线性基线"
                      checked={rawDev.neutralBaseline}
                      onChange={(e) =>
                        onUpdateRawDevelop(
                          { ...rawDev, neutralBaseline: e.target.checked },
                          e.target.checked ? '开启中性线性基线' : '关闭中性线性基线'
                        )
                      }
                      className="accent-blue-500"
                    />
                    <span>中性线性基线</span>
                  </label>
                  {onRedevelopRaw && (
                    <button
                      type="button"
                      disabled={!canRedevelopRaw || isRedevelopingRaw}
                      onClick={onRedevelopRaw}
                      title={
                        canRedevelopRaw
                          ? '使用当前去马赛克与显影设置重新解码 RAW 传感器'
                          : '示例图 / 缺少原始 RAW 文件句柄，实时显影参数已生效'
                      }
                      className="px-2 py-1 rounded bg-blue-600/25 hover:bg-blue-600/40 disabled:opacity-40 disabled:pointer-events-none text-[10px] font-medium text-blue-200 whitespace-nowrap"
                    >
                      {isRedevelopingRaw ? '显影中...' : '重解码传感器'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {renderSliderGroup('exposure', '基础光影', EXPOSURE_SLIDERS)}

        {renderSliderGroup(
          'color',
          '白平衡与色彩',
          COLOR_SLIDERS,
          <button
            type="button"
            onClick={onActivateWbTool}
            className="w-full py-1.5 px-2.5 rounded bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1.5 transition-colors"
          >
            <Pipette className="w-3.5 h-3.5 text-amber-400" />
            <span>白平衡吸管取样 (W)</span>
          </button>
        )}

        {/* Tone Curves Section */}
        <div className="border-b border-white/[0.06] py-2">
          <button
            type="button"
            onClick={() => setOpenGroups((g) => ({ ...g, curves: !g.curves }))}
            aria-expanded={openGroups.curves}
            className="w-full px-3.5 py-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
          >
            {openGroups.curves ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            )}
            <span>色调曲线 (RGB / 红绿蓝)</span>
          </button>
          {openGroups.curves && (
            <div className="px-3.5 pt-2 pb-1">
              <CurveEditor
                curves={imageLayer.curves ?? DEFAULT_CURVES}
                histogram={histogram}
                onBeginTransaction={() =>
                  onBeginTransaction('adjust_curve', '调整色调曲线')
                }
                onCommitTransaction={() =>
                  onCommitTransaction('调整色调曲线', 'adjust_curve')
                }
                onChange={onUpdateCurves}
              />
            </div>
          )}
        </div>

        {/* 8-Channel HSL Section */}
        <div className="border-b border-white/[0.06] py-2">
          <button
            type="button"
            onClick={() => setOpenGroups((g) => ({ ...g, hsl: !g.hsl }))}
            aria-expanded={openGroups.hsl}
            className="w-full px-3.5 py-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
          >
            {openGroups.hsl ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            )}
            <span>HSL 分色调整</span>
          </button>
          {openGroups.hsl && (
            <div className="px-3.5 pt-2 pb-1">
              <HslPanel
                hsl={imageLayer.hsl ?? DEFAULT_HSL}
                onBeginTransaction={(desc) =>
                  onBeginTransaction('adjust_hsl', desc)
                }
                onCommitTransaction={(desc) =>
                  onCommitTransaction(desc, 'adjust_hsl')
                }
                onChange={onUpdateHsl}
              />
            </div>
          )}
        </div>

        {/* Point Color Section */}
        <div className="border-b border-white/[0.06] py-2">
          <button
            type="button"
            onClick={() => setOpenGroups((g) => ({ ...g, pointColor: !g.pointColor }))}
            aria-expanded={openGroups.pointColor}
            className="w-full px-3.5 py-1 flex items-center justify-between text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              {openGroups.pointColor ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              )}
              <span>点颜色调整 (Point Color)</span>
            </span>
            {pointColors.length > 0 && (
              <span className="text-[10px] font-mono-tabular text-blue-300">
                {pointColors.length} 组
              </span>
            )}
          </button>
          {openGroups.pointColor && (
            <div className="px-3.5 pt-2 pb-1">
              <PointColorPanel
                pointColors={pointColors}
                activePointColorId={activePointColorId}
                previewPointColorId={previewPointColorId}
                isPickerActive={activeTool === 'point-color-picker'}
                onSelectSwatch={onSelectPointColor}
                onActivatePicker={onActivatePointColorPicker}
                onTogglePreview={onTogglePreviewPointColor}
                onBeginTransaction={(desc) =>
                  onBeginTransaction('adjust_point_color', desc)
                }
                onCommitTransaction={(desc) =>
                  onCommitTransaction(desc, 'adjust_point_color')
                }
                onChange={onUpdatePointColors}
              />
            </div>
          )}
        </div>

        {/* 3-Way Color Grading Section */}
        <div className="border-b border-white/[0.06] py-2">
          <button
            type="button"
            onClick={() =>
              setOpenGroups((g) => ({ ...g, colorGrading: !g.colorGrading }))
            }
            aria-expanded={openGroups.colorGrading}
            className="w-full px-3.5 py-1 flex items-center justify-between text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              {openGroups.colorGrading ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              )}
              <span>三向色彩分级 (Color Grading)</span>
            </span>
            {!isColorGradingNeutral(colorGrading) && (
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
            )}
          </button>
          {openGroups.colorGrading && (
            <div className="px-3.5 pt-2 pb-1">
              <ColorGradingPanel
                colorGrading={colorGrading}
                onBeginTransaction={(desc) =>
                  onBeginTransaction('adjust_color_grading', desc)
                }
                onCommitTransaction={(desc) =>
                  onCommitTransaction(desc, 'adjust_color_grading')
                }
                onChange={onUpdateColorGrading}
              />
            </div>
          )}
        </div>

        {renderSliderGroup(
          'detail',
          '细节、质感与空气透视',
          DETAIL_SLIDERS,
          undefined,
          <div className="pt-1.5 mt-1 border-t border-white/[0.06] space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label
                htmlFor="adj-linked-bloom"
                onDoubleClick={() => onUpdateBloomLinked(0, '重置高光弥散 (Bloom)')}
                title="联动胶片实验室高光弥散 (双击归零)"
                className={`cursor-pointer select-none truncate ${
                  linkedBloomVal > 0 ? 'text-blue-300 font-medium' : 'text-[#A0A8B5]'
                }`}
              >
                高光弥散 (Bloom · 联动胶片室)
              </label>
              <input
                type="number"
                aria-label="高光弥散数值"
                min={0}
                max={100}
                step={1}
                value={linkedBloomVal}
                onChange={(e) => {
                  const n = clamp(Math.round(Number(e.target.value) || 0), 0, 100);
                  onUpdateBloomLinked(n, `高光弥散 ${n}%`);
                }}
                className="w-14 bg-[#121418] border border-white/[0.08] focus:border-blue-500 rounded px-1.5 py-0.5 text-right font-mono-tabular text-[11px] text-[#E4E7EC] focus:outline-none"
              />
            </div>
            <input
              id="adj-linked-bloom"
              type="range"
              min={0}
              max={100}
              step={1}
              value={linkedBloomVal}
              onPointerDown={() => onBeginTransaction('film_effect', '调整高光弥散 (Bloom)')}
              onChange={(e) => {
                onBeginTransaction('film_effect', '调整高光弥散 (Bloom)');
                onUpdateBloomLinked(Number(e.target.value));
              }}
              onPointerUp={() => onCommitTransaction('调整高光弥散 (Bloom)', 'film_effect')}
              onBlur={() => onCommitTransaction('调整高光弥散 (Bloom)', 'film_effect')}
              className="studio-slider w-full"
            />
            <div className="flex items-center justify-between text-[10px] text-[#7E8796]">
              <span>直接复用胶片实验室 Bloom 管线</span>
              <button
                type="button"
                onClick={onOpenFilmLabTab}
                className="text-blue-400 hover:text-blue-300 underline-offset-2 hover:underline"
              >
                前往胶片室调阈值 →
              </button>
            </div>
          </div>
        )}

        {/* Geometry & Lens Corrections */}
        <div className="border-b border-white/[0.06] py-2">
          <div className="px-3.5 py-1 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setOpenGroups((g) => ({ ...g, geometry: !g.geometry }))}
              aria-expanded={openGroups.geometry}
              className="flex-1 flex items-center gap-1.5 text-left text-xs font-semibold text-[#E4E7EC] hover:text-white"
            >
              {openGroups.geometry ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
              )}
              <span>几何与镜头校正</span>
            </button>
            {hasModifiedGeometry && (
              <button
                type="button"
                onClick={() =>
                  onUpdateGeometry(
                    { ...DEFAULT_GEOMETRY },
                    '重置几何与镜头校正',
                    'adjust_geometry'
                  )
                }
                title="重置几何与镜头校正"
                aria-label="重置几何与镜头校正"
                className="p-1 rounded text-[#8E96A4] hover:text-white hover:bg-white/10"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          {openGroups.geometry && (
            <div className="px-3.5 pt-2 pb-1 space-y-2.5">
              <button
                type="button"
                onClick={onOpenGeometryTool}
                className="w-full py-1.5 px-2.5 rounded-md bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/35 text-[11px] font-medium text-blue-200 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Scan className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                <span>打开画布交互透视工具 (R)</span>
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onAutoStraighten}
                  className="py-1.5 px-2 rounded bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap transition-colors"
                >
                  <Compass className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>自动水平校正</span>
                </button>
                <button
                  type="button"
                  onClick={onAutoVerticalPerspective}
                  className="py-1.5 px-2 rounded bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1 whitespace-nowrap transition-colors"
                >
                  <Scan className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>自动垂直透视</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <label className="flex-1 px-2 py-1 rounded bg-[#1A1D24] border border-white/[0.08] text-[#D0D5DD] flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={geo.autoCropCompensate !== false}
                    onChange={(e) =>
                      onUpdateGeometry(
                        { ...geo, autoCropCompensate: e.target.checked },
                        e.target.checked ? '开启自动裁切补偿' : '关闭自动裁切补偿',
                        'adjust_geometry'
                      )
                    }
                    className="accent-blue-500"
                  />
                  <span>自动裁切补偿</span>
                </label>
                <label className="px-2 py-1 rounded bg-[#1A1D24] border border-white/[0.08] text-[#D0D5DD] flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={geo.autoLensProfile}
                    onChange={(e) => onApplyLensProfile(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>镜头配置</span>
                </label>
              </div>

              {GEOMETRY_SLIDERS.map((cfg) => {
                const val = geo[cfg.key];
                const isModified = val !== DEFAULT_GEOMETRY[cfg.key];
                const displayNum =
                  cfg.step < 1 ? Number(val.toFixed(1)) : Math.round(val);
                return (
                  <div key={cfg.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <label
                        htmlFor={`geo-${cfg.key}`}
                        onDoubleClick={() => {
                          if (val !== DEFAULT_GEOMETRY[cfg.key]) {
                            onUpdateGeometry(
                              { ...geo, [cfg.key]: DEFAULT_GEOMETRY[cfg.key] },
                              `重置${cfg.label}`,
                              'adjust_geometry'
                            );
                          }
                        }}
                        title="双击恢复默认值"
                        className={`cursor-pointer select-none truncate ${
                          isModified ? 'text-blue-300 font-medium' : 'text-[#A0A8B5]'
                        }`}
                      >
                        {cfg.label}
                      </label>
                      <input
                        type="number"
                        aria-label={`${cfg.label}数值`}
                        min={cfg.min}
                        max={cfg.max}
                        step={cfg.step}
                        value={displayNum}
                        onFocus={() =>
                          onBeginTransaction('adjust_geometry', `调整${cfg.label}`)
                        }
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          if (!Number.isFinite(parsed)) return;
                          onBeginTransaction('adjust_geometry', `调整${cfg.label}`);
                          onUpdateGeometry({
                            ...geo,
                            [cfg.key]: clamp(parsed, cfg.min, cfg.max),
                          });
                        }}
                        onBlur={() =>
                          onCommitTransaction(`调整${cfg.label}`, 'adjust_geometry')
                        }
                        className="w-14 bg-[#121418] border border-white/[0.08] focus:border-blue-500 rounded px-1.5 py-0.5 text-right font-mono-tabular text-[11px] text-[#E4E7EC] focus:outline-none"
                      />
                    </div>
                    <input
                      id={`geo-${cfg.key}`}
                      type="range"
                      min={cfg.min}
                      max={cfg.max}
                      step={cfg.step}
                      value={val}
                      onPointerDown={() =>
                        onBeginTransaction('adjust_geometry', `调整${cfg.label}`)
                      }
                      onChange={(e) => {
                        onBeginTransaction('adjust_geometry', `调整${cfg.label}`);
                        const nextVal = clamp(Number(e.target.value), cfg.min, cfg.max);
                        onUpdateGeometry({ ...geo, [cfg.key]: nextVal });
                      }}
                      onPointerUp={() =>
                        onCommitTransaction(`调整${cfg.label}`, 'adjust_geometry')
                      }
                      onBlur={() =>
                        onCommitTransaction(`调整${cfg.label}`, 'adjust_geometry')
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <p className="px-3.5 py-3 text-[11px] text-[#6E7684]">
          提示：双击参数名称可快速复位；支持直接输入精确数值。
        </p>
      </div>
    </div>
  );
};
