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
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_HSL,
  HistogramData,
} from '../engine/adjustments';
import {
  cloneGeometry,
  DEFAULT_GEOMETRY,
  isFourPointIdentity,
  isGeometryNeutral,
} from '../engine/geometryAndRetouch';
import { AutoEnhanceSection } from './AutoEnhanceSection';
import { CurveEditor } from './CurveEditor';
import { HslPanel } from './HslPanel';
import type {
  Adjustments,
  AutoEnhanceAction,
  AutoWbStrategy,
  GeometryConfig,
  HistoryActionType,
  HslAdjustments,
  ImageLayer,
  ToneCurves,
} from '../types/editor';

interface AdjustmentsTabProps {
  imageLayer: ImageLayer | null;
  histogram: HistogramData | null;
  hasCopiedParams: boolean;
  isRawSource: boolean;
  wbStrategy: AutoWbStrategy;
  canRestorePreAuto: boolean;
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
  { key: 'clarity', label: '清晰度', min: -100, max: 100, step: 1 },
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
  histogram,
  hasCopiedParams,
  isRawSource,
  wbStrategy,
  canRestorePreAuto,
  onChangeWbStrategy,
  onRunAutoEnhance,
  onRestorePreAuto,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateAdjustments,
  onUpdateCurves,
  onUpdateHsl,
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
}) => {
  const [openGroups, setOpenGroups] = useState({
    exposure: true,
    color: true,
    curves: false,
    hsl: false,
    detail: false,
    geometry: false,
  });
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const numericCommitTimerRef = React.useRef<number | null>(null);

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
        请选择一个照片图层以调整曝光、曲线、HSL 分色与锐化降噪参数。可通过左上角「打开」或直接拖入照片。
      </div>
    );
  }

  const adj: Adjustments = { ...DEFAULT_ADJUSTMENTS, ...imageLayer.adjustments };
  const geo: GeometryConfig = cloneGeometry(imageLayer.geometry);
  const hasModifiedGeometry = !isGeometryNeutral(geo) || geo.autoLensProfile || !isFourPointIdentity(geo.fourPoint);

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
    extraHeader?: React.ReactNode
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
                        if (e.key === 'Enter') flushNumericCommit(cfg, id);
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

        {renderSliderGroup('detail', '细节（锐化与降噪）', DETAIL_SLIDERS)}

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
