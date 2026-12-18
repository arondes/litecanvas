import React, { useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { buildCurveLut, clamp, DEFAULT_CURVES, HistogramData } from '../engine/adjustments';
import { useHistogramData } from '../utils/histogramStore';
import type { CurvePoint, ToneCurves } from '../types/editor';

interface CurveEditorProps {
  curves: ToneCurves;
  histogram?: HistogramData | null;
  onBeginTransaction?: () => void;
  onCommitTransaction?: () => void;
  onChange: (next: ToneCurves, commitLabel?: string) => void;
}

type ChannelId = keyof ToneCurves;

const CHANNELS: Array<{ id: ChannelId; label: string; stroke: string }> = [
  { id: 'rgb', label: 'RGB', stroke: '#F1F3F5' },
  { id: 'red', label: '红', stroke: '#EF4444' },
  { id: 'green', label: '绿', stroke: '#22C55E' },
  { id: 'blue', label: '蓝', stroke: '#3B82F6' },
];

export const CurveEditor: React.FC<CurveEditorProps> = ({
  curves,
  histogram,
  onBeginTransaction,
  onCommitTransaction,
  onChange,
}) => {
  const [channel, setChannel] = useState<ChannelId>('rgb');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const storeHistogram = useHistogramData();
  const activeHistogram = histogram !== undefined ? histogram : storeHistogram;

  const points = curves[channel] || DEFAULT_CURVES[channel];
  const lut = useMemo(() => buildCurveLut(points), [points]);

  const size = 200;

  const curvePath = useMemo(() => {
    let d = '';
    for (let x = 0; x < 256; x += 2) {
      const px = (x / 255) * size;
      const py = size - (lut[x] / 255) * size;
      d += x === 0 ? `M ${px} ${py}` : ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
    }
    const lastY = size - (lut[255] / 255) * size;
    d += ` L ${size} ${lastY.toFixed(1)}`;
    return d;
  }, [lut]);

  const histPath = useMemo(() => {
    if (!activeHistogram) return '';
    const bins =
      channel === 'red'
        ? activeHistogram.r
        : channel === 'green'
          ? activeHistogram.g
          : channel === 'blue'
            ? activeHistogram.b
            : activeHistogram.luma;
    let d = `M 0 ${size}`;
    for (let x = 0; x < 256; x += 4) {
      const px = (x / 255) * size;
      const norm = Math.min(1, bins[x] / Math.max(1, activeHistogram.maxCount));
      const py = size - norm * (size * 0.72);
      d += ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
    }
    d += ` L ${size} ${size} Z`;
    return d;
  }, [activeHistogram, channel]);

  const clientToCurve = (clientX: number, clientY: number): CurvePoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    return {
      x: Math.round(nx * 255),
      y: Math.round(ny * 255),
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = clientToCurve(e.clientX, e.clientY);
    onBeginTransaction?.();

    // Check if near an existing point
    const hitIdx = points.findIndex(
      (p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 16
    );
    e.currentTarget.setPointerCapture(e.pointerId);

    if (hitIdx >= 0) {
      setDragIdx(hitIdx);
    } else {
      const nextPts = [...points, pt].sort((a, b) => a.x - b.x);
      const insertedIdx = nextPts.findIndex((p) => p === pt);
      setDragIdx(insertedIdx);
      onChange({ ...curves, [channel]: nextPts });
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const pt = clientToCurve(e.clientX, e.clientY);
    const nextPts = points.map((p, idx) => {
      if (idx !== dragIdx) return p;
      const minX = idx === 0 ? 0 : points[idx - 1].x + 2;
      const maxX = idx === points.length - 1 ? 255 : points[idx + 1].x - 2;
      return {
        x: idx === 0 ? 0 : idx === points.length - 1 ? 255 : clamp(pt.x, minX, maxX),
        y: pt.y,
      };
    });
    onChange({ ...curves, [channel]: nextPts });
  };

  const handleSvgPointerUp = () => {
    if (dragIdx !== null) {
      setDragIdx(null);
      if (onCommitTransaction) {
        onCommitTransaction();
      } else {
        onChange({ ...curves }, '调整色调曲线');
      }
    }
  };

  const handleRemovePoint = (idx: number) => {
    if (idx === 0 || idx === points.length - 1) return;
    const nextPts = points.filter((_, i) => i !== idx);
    onChange({ ...curves, [channel]: nextPts }, '删除曲线控制点');
  };

  const activeSpec = CHANNELS.find((c) => c.id === channel)!;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setChannel(c.id)}
              className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                channel === c.id
                  ? 'bg-[#2B303C] text-white'
                  : 'text-[#8E96A4] hover:text-white'
              }`}
              style={{
                borderBottom:
                  channel === c.id ? `2px solid ${c.stroke}` : '2px solid transparent',
              }}
            >
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            onChange(
              { ...curves, [channel]: [...DEFAULT_CURVES[channel]] },
              `重置${activeSpec.label}曲线`
            )
          }
          title="重置当前通道曲线"
          className="px-1.5 py-0.5 text-[11px] rounded bg-[#23262F] hover:bg-[#2C303B] text-[#C8CDD6] flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" />
          <span>重置</span>
        </button>
      </div>

      <div className="bg-[#0F1115] border border-white/[0.08] rounded-lg p-1.5">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${size} ${size}`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          aria-label="RGB 色调曲线编辑器"
          className="w-full aspect-square block cursor-crosshair touch-none"
        >
          {/* Grid */}
          {[50, 100, 150].map((pos) => (
            <React.Fragment key={pos}>
              <line x1={pos} y1={0} x2={pos} y2={size} stroke="rgba(255,255,255,0.06)" />
              <line x1={0} y1={pos} x2={size} y2={pos} stroke="rgba(255,255,255,0.06)" />
            </React.Fragment>
          ))}
          {/* Diagonal baseline */}
          <line
            x1={0}
            y1={size}
            x2={size}
            y2={0}
            stroke="rgba(255,255,255,0.16)"
            strokeDasharray="3 3"
          />

          {/* Histogram backdrop */}
          {histPath && <path d={histPath} fill="rgba(255,255,255,0.08)" />}

          {/* Smooth curve */}
          <path
            d={curvePath}
            fill="none"
            stroke={activeSpec.stroke}
            strokeWidth="2"
          />

          {/* Control points */}
          {points.map((pt, idx) => {
            const cx = (pt.x / 255) * size;
            const cy = size - (pt.y / 255) * size;
            return (
              <circle
                key={`${idx}-${pt.x}`}
                cx={cx}
                cy={cy}
                r={5}
                fill="#111215"
                stroke={activeSpec.stroke}
                strokeWidth="2"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  handleRemovePoint(idx);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleRemovePoint(idx);
                }}
                className="cursor-pointer"
              />
            );
          })}
        </svg>
      </div>
      <p className="text-[10px] text-[#7D8594]">
        单击添加控制点，拖动调整明暗反差，双击或右键删除中间控制点。
      </p>
    </div>
  );
};
