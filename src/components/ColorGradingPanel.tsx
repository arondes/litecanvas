import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  BUILTIN_COLOR_GRADING_PRESETS,
  cloneColorGrading,
  DEFAULT_COLOR_GRADING,
  DEFAULT_COLOR_WHEEL,
  hslToRgb,
  isColorGradingNeutral,
  isWheelNeutral,
} from '../engine/colorScience';
import { clamp } from '../engine/adjustments';
import type { ColorGradingConfig, ColorWheelGrade } from '../types/editor';

type GradingZoneKey = 'shadows' | 'midtones' | 'highlights';

interface ColorGradingPanelProps {
  colorGrading: ColorGradingConfig;
  onBeginTransaction?: (description: string) => void;
  onCommitTransaction?: (description: string) => void;
  onChange: (next: ColorGradingConfig, commitLabel?: string) => void;
}

const ZONES: Array<{ key: GradingZoneKey; label: string; short: string }> = [
  { key: 'shadows', label: '阴影', short: '阴影' },
  { key: 'midtones', label: '中间调', short: '中间调' },
  { key: 'highlights', label: '高光', short: '高光' },
];

interface ColorWheelControlProps {
  zoneLabel: string;
  value: ColorWheelGrade;
  size: number;
  selected: boolean;
  onSelect: () => void;
  onBeginTransaction?: () => void;
  onCommitTransaction?: () => void;
  onChange: (next: ColorWheelGrade, commitLabel?: string) => void;
}

const ColorWheelControl: React.FC<ColorWheelControlProps> = ({
  zoneLabel,
  value,
  size,
  selected,
  onSelect,
  onBeginTransaction,
  onCommitTransaction,
  onChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);

  // Draw crisp HSV color wheel + indicator handle
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 5;

    // Render radial HSV color wheel pixels
    const imgSize = Math.round(size * dpr);
    const off = document.createElement('canvas');
    off.width = imgSize;
    off.height = imgSize;
    const offCtx = off.getContext('2d');
    if (offCtx) {
      const img = offCtx.createImageData(imgSize, imgSize);
      const data = img.data;
      const oc = imgSize / 2;
      const orad = radius * dpr;
      for (let py = 0; py < imgSize; py++) {
        const dy = py - oc;
        for (let px = 0; px < imgSize; px++) {
          const dx = px - oc;
          const dist = Math.hypot(dx, dy);
          const idx = (py * imgSize + px) * 4;
          if (dist > orad) {
            data[idx + 3] = 0;
            continue;
          }
          const satNorm = Math.min(1, dist / orad);
          let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (angleDeg < 0) angleDeg += 360;
          // Desaturated neutral core softly blending to chromatic rim
          const [r, g, b] = hslToRgb(angleDeg, satNorm * 0.92, 0.5);
          const coreMix = Math.pow(satNorm, 0.78);
          const baseGray = 34;
          data[idx] = Math.round(baseGray + (r - baseGray) * coreMix);
          data[idx + 1] = Math.round(baseGray + (g - baseGray) * coreMix);
          data[idx + 2] = Math.round(baseGray + (b - baseGray) * coreMix);
          const edgeAlpha = dist > orad - 1.2 * dpr ? Math.max(0, (orad - dist) / (1.2 * dpr)) : 1;
          data[idx + 3] = Math.round(255 * edgeAlpha);
        }
      }
      offCtx.putImageData(img, 0, 0);
      ctx.drawImage(off, 0, 0, size, size);
    }

    // Subtle concentric ring & crosshairs
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.moveTo(cx - radius * 0.88, cy);
    ctx.lineTo(cx + radius * 0.88, cy);
    ctx.moveTo(cx, cy - radius * 0.88);
    ctx.lineTo(cx, cy + radius * 0.88);
    ctx.stroke();

    // Neutral center anchor dot
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();

    // Active handle dot
    const satFrac = clamp(value.saturation, 0, 100) / 100;
    const rad = (value.hue * Math.PI) / 180;
    const hx = cx + Math.cos(rad) * radius * satFrac;
    const hy = cy + Math.sin(rad) * radius * satFrac;

    if (satFrac > 0.02) {
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(hx, hy);
      ctx.stroke();
    }

    const [hr, hg, hb] =
      value.saturation > 0 ? hslToRgb(value.hue, 0.9, 0.56) : [180, 186, 198];
    ctx.fillStyle = `rgb(${hr},${hg},${hb})`;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(hx, hy, size >= 110 ? 5.5 : 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }, [size, value.hue, value.saturation]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2 - 5;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    const sat = clamp(Math.round((dist / Math.max(8, radius)) * 100), 0, 100);
    onChange({
      ...value,
      hue: sat === 0 ? 0 : Math.round(hue),
      saturation: sat,
    });
  };

  return (
    <div
      className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors ${
        selected
          ? 'bg-[#1D212B] border-blue-500/45'
          : 'bg-[#14171D] border-white/[0.06] hover:border-white/15'
      }`}
      onClick={onSelect}
    >
      <div className="w-full flex items-center justify-between px-0.5 text-[10px]">
        <span className={selected ? 'text-blue-300 font-semibold' : 'text-[#A0A8B5]'}>
          {zoneLabel}
        </span>
        {!isWheelNeutral(value) && (
          <button
            type="button"
            title={`重置${zoneLabel}`}
            aria-label={`重置${zoneLabel}色轮`}
            onClick={(e) => {
              e.stopPropagation();
              onChange({ ...DEFAULT_COLOR_WHEEL }, `重置${zoneLabel}色轮`);
            }}
            className="text-[#8E96A4] hover:text-white"
          >
            <RotateCcw className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
      <canvas
        ref={canvasRef}
        role="slider"
        aria-label={`${zoneLabel}色彩分级色轮`}
        aria-valuetext={`色相 ${Math.round(value.hue)}度 饱和度 ${Math.round(value.saturation)}%`}
        style={{ width: size, height: size }}
        className="cursor-crosshair touch-none rounded-full"
        onPointerDown={(e) => {
          e.stopPropagation();
          onSelect();
          e.currentTarget.setPointerCapture(e.pointerId);
          draggingRef.current = true;
          onBeginTransaction?.();
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          onCommitTransaction?.();
        }}
        onPointerCancel={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          onCommitTransaction?.();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onChange({ ...DEFAULT_COLOR_WHEEL }, `重置${zoneLabel}色轮`);
        }}
      />
      <input
        type="range"
        aria-label={`${zoneLabel}亮度`}
        title={`${zoneLabel}亮度: ${value.luminance > 0 ? '+' : ''}${value.luminance}`}
        min={-100}
        max={100}
        value={value.luminance}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={() => {
          onSelect();
          onBeginTransaction?.();
        }}
        onChange={(e) => {
          onBeginTransaction?.();
          onChange({ ...value, luminance: Number(e.target.value) });
        }}
        onPointerUp={() => onCommitTransaction?.()}
        onBlur={() => onCommitTransaction?.()}
        className="studio-slider w-full"
      />
      <div className="text-[9px] font-mono-tabular text-[#8E96A4]">
        L:{value.luminance > 0 ? '+' : ''}
        {value.luminance}
      </div>
    </div>
  );
};

export const ColorGradingPanel: React.FC<ColorGradingPanelProps> = ({
  colorGrading,
  onBeginTransaction,
  onCommitTransaction,
  onChange,
}) => {
  const [viewMode, setViewMode] = useState<'all' | 'single'>('all');
  const [activeZone, setActiveZone] = useState<GradingZoneKey>('shadows');

  const cg = cloneColorGrading(colorGrading);
  const currentWheel = cg[activeZone];
  const currentZoneMeta = ZONES.find((z) => z.key === activeZone)!;
  const isNeutral = isColorGradingNeutral(cg);

  const updateWheel = (
    zone: GradingZoneKey,
    nextWheel: ColorWheelGrade,
    commitLabel?: string
  ) => {
    onChange(
      {
        ...cg,
        [zone]: nextWheel,
      },
      commitLabel
    );
  };

  return (
    <div className="space-y-2.5">
      {/* View Mode & Reset Row */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="inline-flex rounded-md bg-[#121418] p-0.5 border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setViewMode('all')}
            className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
              viewMode === 'all'
                ? 'bg-[#252934] text-white'
                : 'text-[#8E96A4] hover:text-white'
            }`}
          >
            三轮同览
          </button>
          <button
            type="button"
            onClick={() => setViewMode('single')}
            className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
              viewMode === 'single'
                ? 'bg-[#252934] text-white'
                : 'text-[#8E96A4] hover:text-white'
            }`}
          >
            单轮精调
          </button>
        </div>

        <button
          type="button"
          disabled={isNeutral}
          onClick={() =>
            onChange(cloneColorGrading(DEFAULT_COLOR_GRADING), '重置三向色彩分级')
          }
          title="重置全部三向色彩分级"
          className="px-2 py-0.5 rounded bg-[#23262F] hover:bg-[#2C303B] disabled:opacity-35 disabled:pointer-events-none text-[10px] text-[#C8CDD6] flex items-center gap-1"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>重置</span>
        </button>
      </div>

      {/* Quick Film Tone Presets */}
      <div className="grid grid-cols-4 gap-1">
        {BUILTIN_COLOR_GRADING_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() =>
              onChange(cloneColorGrading(preset.config), `色彩分级: ${preset.name}`)
            }
            className="py-1 px-1 rounded bg-[#1E222B] hover:bg-[#282D39] border border-white/[0.06] text-[10px] text-[#D0D5DD] hover:text-white truncate transition-colors"
            title={`应用${preset.name}色调`}
          >
            {preset.name}
          </button>
        ))}
      </div>

      {/* Wheels Display */}
      {viewMode === 'all' ? (
        <div className="grid grid-cols-3 gap-1.5">
          {ZONES.map((z) => (
            <ColorWheelControl
              key={z.key}
              zoneLabel={z.short}
              value={cg[z.key]}
              size={76}
              selected={activeZone === z.key}
              onSelect={() => setActiveZone(z.key)}
              onBeginTransaction={() =>
                onBeginTransaction?.(`调整${z.label}色彩分级`)
              }
              onCommitTransaction={() =>
                onCommitTransaction?.(`调整${z.label}色彩分级`)
              }
              onChange={(w, lbl) => updateWheel(z.key, w, lbl)}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1">
            {ZONES.map((z) => {
              const active = activeZone === z.key;
              const modified = !isWheelNeutral(cg[z.key]);
              return (
                <button
                  key={z.key}
                  type="button"
                  onClick={() => setActiveZone(z.key)}
                  className={`py-1 rounded text-[11px] font-medium flex items-center justify-center gap-1 border transition-colors ${
                    active
                      ? 'bg-[#252934] border-blue-500/45 text-white'
                      : 'bg-[#14171D] border-white/[0.06] text-[#8E96A4] hover:text-white'
                  }`}
                >
                  <span>{z.label}</span>
                  {modified && <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />}
                </button>
              );
            })}
          </div>
          <div className="flex justify-center">
            <ColorWheelControl
              zoneLabel={`${currentZoneMeta.label}色轮`}
              value={currentWheel}
              size={146}
              selected
              onSelect={() => {}}
              onBeginTransaction={() =>
                onBeginTransaction?.(`调整${currentZoneMeta.label}色彩分级`)
              }
              onCommitTransaction={() =>
                onCommitTransaction?.(`调整${currentZoneMeta.label}色彩分级`)
              }
              onChange={(w, lbl) => updateWheel(activeZone, w, lbl)}
            />
          </div>
        </div>
      )}

      {/* Active Zone Precision Sliders */}
      <div className="p-2 rounded-lg bg-[#13161C] border border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-medium text-[#D0D5DD]">
            精调：{currentZoneMeta.label}
          </span>
          <span className="font-mono-tabular text-[#8E96A4]">
            H:{Math.round(currentWheel.hue)}° · S:{Math.round(currentWheel.saturation)} · L:
            {currentWheel.luminance > 0 ? '+' : ''}
            {currentWheel.luminance}
          </span>
        </div>

        {(
          [
            { key: 'hue', label: '色相 (°)', min: 0, max: 360 },
            { key: 'saturation', label: '饱和度', min: 0, max: 100 },
            { key: 'luminance', label: '亮度', min: -100, max: 100 },
          ] as const
        ).map((item) => {
          const val = currentWheel[item.key];
          return (
            <div key={item.key} className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px]">
                <label
                  htmlFor={`cg-${activeZone}-${item.key}`}
                  onDoubleClick={() =>
                    updateWheel(
                      activeZone,
                      { ...currentWheel, [item.key]: 0 },
                      `重置${currentZoneMeta.label}${item.label}`
                    )
                  }
                  title="双击恢复 0"
                  className="text-[#9BA3B0] cursor-pointer"
                >
                  {item.label}
                </label>
                <input
                  type="number"
                  min={item.min}
                  max={item.max}
                  value={Math.round(val)}
                  aria-label={`${currentZoneMeta.label}${item.label}数值`}
                  onChange={(e) => {
                    const n = clamp(
                      Math.round(Number(e.target.value) || 0),
                      item.min,
                      item.max
                    );
                    updateWheel(
                      activeZone,
                      { ...currentWheel, [item.key]: n },
                      `调整${currentZoneMeta.label}${item.label}`
                    );
                  }}
                  className="w-12 bg-[#101216] border border-white/[0.08] rounded px-1 py-0.5 text-right font-mono-tabular text-[10px] text-[#E4E7EC]"
                />
              </div>
              <input
                id={`cg-${activeZone}-${item.key}`}
                type="range"
                min={item.min}
                max={item.max}
                value={val}
                onPointerDown={() =>
                  onBeginTransaction?.(`调整${currentZoneMeta.label}${item.label}`)
                }
                onChange={(e) => {
                  onBeginTransaction?.(`调整${currentZoneMeta.label}${item.label}`);
                  updateWheel(activeZone, {
                    ...currentWheel,
                    [item.key]: Number(e.target.value),
                  });
                }}
                onPointerUp={() =>
                  onCommitTransaction?.(`调整${currentZoneMeta.label}${item.label}`)
                }
                onBlur={() =>
                  onCommitTransaction?.(`调整${currentZoneMeta.label}${item.label}`)
                }
                className="studio-slider w-full"
              />
            </div>
          );
        })}
      </div>

      {/* Global Blending & Balance */}
      <div className="space-y-2 pt-0.5">
        {(
          [
            { key: 'blending', label: '混合 (Blending)', min: 0, max: 100, def: 50 },
            { key: 'balance', label: '平衡 (Balance)', min: -100, max: 100, def: 0 },
          ] as const
        ).map((item) => {
          const val = cg[item.key];
          return (
            <div key={item.key} className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <label
                  htmlFor={`cg-global-${item.key}`}
                  onDoubleClick={() =>
                    onChange({ ...cg, [item.key]: item.def }, `重置色彩分级${item.label}`)
                  }
                  title="双击恢复默认值"
                  className="text-[#A0A8B5] cursor-pointer"
                >
                  {item.label}
                </label>
                <span className="font-mono-tabular text-[#E4E7EC]">
                  {item.key === 'balance' && val > 0 ? `+${val}` : val}
                </span>
              </div>
              <input
                id={`cg-global-${item.key}`}
                type="range"
                min={item.min}
                max={item.max}
                value={val}
                onPointerDown={() => onBeginTransaction?.(`调整色彩分级${item.label}`)}
                onChange={(e) => {
                  onBeginTransaction?.(`调整色彩分级${item.label}`);
                  onChange({ ...cg, [item.key]: Number(e.target.value) });
                }}
                onPointerUp={() => onCommitTransaction?.(`调整色彩分级${item.label}`)}
                onBlur={() => onCommitTransaction?.(`调整色彩分级${item.label}`)}
                className="studio-slider w-full"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
