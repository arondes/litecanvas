import React from 'react';
import {
  Check,
  Compass,
  Grid3X3,
  MoveDiagonal2,
  RotateCcw,
  Ruler,
  Scan,
  SlidersHorizontal,
} from 'lucide-react';
import { clamp } from '../engine/adjustments';
import {
  cloneGeometry,
  createDefaultFourPointQuad,
  DEFAULT_GEOMETRY,
  isFourPointIdentity,
  isGeometryNeutral,
} from '../engine/geometryAndRetouch';
import type {
  GeometryConfig,
  GeometryGridPreset,
  GeometryToolMode,
  HistoryActionType,
  ImageLayer,
} from '../types/editor';

interface GeometryToolPanelProps {
  imageLayer: ImageLayer | null;
  mode: GeometryToolMode;
  gridPreset: GeometryGridPreset;
  horizonDetectionMeta: { angleDeg: number; confidence: number } | null;
  verticalDetectionMeta: { vertical: number; straighten: number; confidence: number } | null;
  previewVerticalFromGuides: { vertical: number; straighten: number };
  onChangeMode: (mode: GeometryToolMode) => void;
  onChangeGridPreset: (preset: GeometryGridPreset) => void;
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onUpdateGeometry: (
    next: GeometryConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onAutoStraighten: () => void;
  onAutoVerticalPerspective: () => void;
  onApplyVerticalGuides: () => void;
  onResetVerticalGuides: () => void;
  onApplyLensProfile: (enabled: boolean) => void;
  onDone: () => void;
}

type GeometrySliderKey =
  | 'straighten'
  | 'vertical'
  | 'horizontal'
  | 'distortion'
  | 'vignette'
  | 'chromaticAberration';

const SLIDERS: Array<{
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

const MODES: Array<{
  id: GeometryToolMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: '综合控制', icon: SlidersHorizontal },
  { id: 'horizon-line', label: '水平线', icon: Ruler },
  { id: 'vertical-guides', label: '建筑垂直', icon: Scan },
  { id: 'four-point', label: '四点透视', icon: MoveDiagonal2 },
];

export const GeometryToolPanel: React.FC<GeometryToolPanelProps> = ({
  imageLayer,
  mode,
  gridPreset,
  horizonDetectionMeta,
  verticalDetectionMeta,
  previewVerticalFromGuides,
  onChangeMode,
  onChangeGridPreset,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateGeometry,
  onAutoStraighten,
  onAutoVerticalPerspective,
  onApplyVerticalGuides,
  onResetVerticalGuides,
  onApplyLensProfile,
  onDone,
}) => {
  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请先打开或选择一张照片图层，再使用几何与透视校正工具。
      </div>
    );
  }

  const geo = cloneGeometry(imageLayer.geometry);
  const hasModified =
    !isGeometryNeutral(geo) ||
    geo.autoLensProfile ||
    !isFourPointIdentity(geo.fourPoint);

  const nudgeStraighten = (delta: number) => {
    const nextAngle = clamp(Math.round((geo.straighten + delta) * 10) / 10, -45, 45);
    onUpdateGeometry(
      { ...geo, straighten: nextAngle },
      `微调水平角度 (${nextAngle > 0 ? '+' : ''}${nextAngle.toFixed(1)}°)`,
      'adjust_geometry'
    );
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Studio Header */}
      <div className="px-3.5 py-2 border-b border-white/[0.08] bg-[#1A1D24] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
          <Scan className="w-3.5 h-3.5 text-sky-400" />
          <span>独立几何与透视工作室</span>
        </div>
        <div className="flex items-center gap-1.5">
          {hasModified && (
            <button
              type="button"
              onClick={() =>
                onUpdateGeometry(cloneGeometry(), '重置全部几何参数', 'adjust_geometry')
              }
              title="重置全部几何参数"
              className="px-2 py-1 rounded bg-[#252934] hover:bg-[#313644] text-[10px] text-[#D0D5DD] flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDone}
            className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-[11px] font-medium text-white flex items-center gap-1"
          >
            <Check className="w-3 h-3" />
            <span>完成</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-white/[0.06]">
        {/* Interactive Mode Switcher */}
        <div className="p-3.5 space-y-2">
          <div className="text-[11px] font-medium text-[#9BA3B0]">交互校正模式</div>
          <div className="grid grid-cols-2 gap-1.5">
            {MODES.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeMode(m.id)}
                  className={`py-1.5 px-2 rounded-md text-[11px] font-medium border flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-sky-600/25 border-sky-400/60 text-sky-100'
                      : 'bg-[#1D2027] border-white/[0.08] text-[#B5BBC6] hover:text-white hover:bg-[#252934]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Auto Horizon Detection & Manual Override Entry */}
        <div className="p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[#E4E7EC]">地平线检测与拉直</span>
            <span className="font-mono-tabular text-sky-300">
              当前 {geo.straighten > 0 ? '+' : ''}
              {geo.straighten.toFixed(1)}°
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onAutoStraighten}
              className="py-1.5 px-2 rounded bg-[#202530] hover:bg-[#2A303E] border border-sky-500/30 text-[11px] text-sky-100 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Compass className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>自动地平线检测</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('horizon-line')}
              className={`py-1.5 px-2 rounded border text-[11px] flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'horizon-line'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                  : 'bg-[#1D2027] hover:bg-[#262A34] border-white/[0.08] text-[#D0D5DD]'
              }`}
            >
              <Ruler className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>画布画线校正</span>
            </button>
          </div>

          {horizonDetectionMeta && (
            <div
              className={`px-2.5 py-1.5 rounded text-[10.5px] leading-snug border ${
                horizonDetectionMeta.confidence >= 0.45
                  ? 'bg-sky-500/10 border-sky-500/25 text-sky-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              检测结果：{horizonDetectionMeta.angleDeg > 0 ? '+' : ''}
              {horizonDetectionMeta.angleDeg.toFixed(1)}° · 置信度{' '}
              {Math.round(horizonDetectionMeta.confidence * 100)}%
              {horizonDetectionMeta.confidence < 0.45 &&
                '（特征较弱，建议直接用下方微调或画线手工修正）'}
            </div>
          )}

          {/* Always-available manual nudge entry to prevent misdetection */}
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-[#8E96A4] mr-auto">人工微调:</span>
            {[-1, -0.5, 0.5, 1].map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => nudgeStraighten(step)}
                className="px-1.5 py-0.5 rounded bg-[#232732] hover:bg-[#2E3442] text-[10px] font-mono-tabular text-[#E4E7EC]"
              >
                {step > 0 ? `+${step}°` : `${step}°`}
              </button>
            ))}
            {Math.abs(geo.straighten) > 0.01 && (
              <button
                type="button"
                onClick={() =>
                  onUpdateGeometry({ ...geo, straighten: 0 }, '归零水平角', 'adjust_geometry')
                }
                className="px-1.5 py-0.5 rounded bg-[#232732] hover:bg-red-500/25 text-[10px] text-[#C8CDD6]"
              >
                0°
              </button>
            )}
          </div>
        </div>

        {/* Building Verticals Section */}
        <div className="p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[#E4E7EC]">建筑物垂直线与四点透视</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onAutoVerticalPerspective}
              className="py-1.5 px-2 rounded bg-[#202530] hover:bg-[#2A303E] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center justify-center gap-1.5 transition-colors"
            >
              <Scan className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>自动建筑垂直</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('vertical-guides')}
              className={`py-1.5 px-2 rounded border text-[11px] flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'vertical-guides'
                  ? 'bg-sky-600/25 border-sky-400/50 text-sky-100'
                  : 'bg-[#1D2027] hover:bg-[#262A34] border-white/[0.08] text-[#D0D5DD]'
              }`}
            >
              <span>双线垂直引导</span>
            </button>
          </div>

          {verticalDetectionMeta && (
            <div className="px-2.5 py-1.5 rounded bg-[#1C2029] border border-white/[0.08] text-[10.5px] text-[#C8CDD6]">
              识别结果：垂直透视 {verticalDetectionMeta.vertical} · 水平{' '}
              {verticalDetectionMeta.straighten.toFixed(1)}° · 置信度{' '}
              {Math.round(verticalDetectionMeta.confidence * 100)}%
            </div>
          )}

          {mode === 'vertical-guides' && (
            <div className="p-2.5 rounded-md bg-sky-950/35 border border-sky-500/30 space-y-2">
              <p className="text-[10.5px] text-sky-200 leading-relaxed">
                在画布拖动左右两条垂直引导线贴合建筑物左右外墙边缘，然后点击应用。
              </p>
              <div className="flex items-center justify-between text-[10.5px] font-mono-tabular text-[#D0D5DD]">
                <span>
                  预计垂直: {previewVerticalFromGuides.vertical} · 水平:{' '}
                  {previewVerticalFromGuides.straighten.toFixed(1)}°
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onApplyVerticalGuides}
                  className="flex-1 py-1 px-2 rounded bg-sky-600 hover:bg-sky-500 text-[11px] font-medium text-white"
                >
                  应用双线垂直校正
                </button>
                <button
                  type="button"
                  onClick={onResetVerticalGuides}
                  className="py-1 px-2 rounded bg-[#252934] hover:bg-[#313644] text-[11px] text-[#D0D5DD]"
                >
                  重置线
                </button>
              </div>
            </div>
          )}

          {mode === 'four-point' && (
            <div className="p-2.5 rounded-md bg-amber-950/30 border border-amber-500/30 space-y-2">
              <p className="text-[10.5px] text-amber-200 leading-relaxed">
                拖动画面上 4 个角点对准倾斜建筑立面或画框四角，系统实时求解单应矩阵拉直为矩形。
              </p>
              <button
                type="button"
                onClick={() =>
                  onUpdateGeometry(
                    { ...geo, fourPoint: createDefaultFourPointQuad() },
                    '重置四点透视控制点',
                    'four_point_perspective'
                  )
                }
                disabled={isFourPointIdentity(geo.fourPoint)}
                className="w-full py-1 px-2 rounded bg-[#252934] hover:bg-[#313644] disabled:opacity-40 text-[11px] text-[#E4E7EC]"
              >
                重置四角控制点
              </button>
            </div>
          )}
        </div>

        {/* Grid Helper & Auto Crop Compensation */}
        <div className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-[#E4E7EC] font-medium">
              <Grid3X3 className="w-3.5 h-3.5 text-[#9BA3B0]" />
              <span>网格辅助</span>
            </span>
            <select
              aria-label="几何辅助网格"
              value={gridPreset}
              onChange={(e) => onChangeGridPreset(e.target.value as GeometryGridPreset)}
              className="bg-[#121418] border border-white/[0.12] rounded px-2 py-1 text-[11px] text-[#E4E7EC] focus:outline-none"
            >
              <option value="architectural">建筑对齐网格 (8×8)</option>
              <option value="fine">精细校准网格 (12×12)</option>
              <option value="thirds">三分法网格 (3×3)</option>
              <option value="none">关闭辅助网格</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#1A1D24] border border-white/[0.08] cursor-pointer text-[11px] text-[#E4E7EC]">
              <span>自动裁切补偿（去除旋转/透视黑边）</span>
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
            </label>
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#1A1D24] border border-white/[0.08] cursor-pointer text-[11px] text-[#E4E7EC]">
              <span>启用镜头配置文件（自动畸变/暗角/色差）</span>
              <input
                type="checkbox"
                checked={geo.autoLensProfile}
                onChange={(e) => onApplyLensProfile(e.target.checked)}
                className="accent-blue-500"
              />
            </label>
          </div>
        </div>

        {/* Precision Sliders */}
        <div className="p-3.5 space-y-2.5">
          <div className="text-[11px] font-semibold text-[#E4E7EC]">精细数值调整</div>
          {SLIDERS.map((cfg) => {
            const val = geo[cfg.key];
            const isModified = Math.abs(val - DEFAULT_GEOMETRY[cfg.key]) > 0.01;
            const displayVal = cfg.step < 1 ? Number(val.toFixed(1)) : Math.round(val);
            return (
              <div key={cfg.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label
                    htmlFor={`tool-geo-${cfg.key}`}
                    onDoubleClick={() => {
                      if (isModified) {
                        onUpdateGeometry(
                          { ...geo, [cfg.key]: DEFAULT_GEOMETRY[cfg.key] },
                          `重置${cfg.label}`,
                          'adjust_geometry'
                        );
                      }
                    }}
                    title="双击恢复默认值"
                    className={`cursor-pointer select-none truncate ${
                      isModified ? 'text-sky-300 font-medium' : 'text-[#A0A8B5]'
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
                    value={displayVal}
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
                  id={`tool-geo-${cfg.key}`}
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
                    onUpdateGeometry({
                      ...geo,
                      [cfg.key]: clamp(Number(e.target.value), cfg.min, cfg.max),
                    });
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
      </div>
    </div>
  );
};
