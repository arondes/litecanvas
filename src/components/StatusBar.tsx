import React from 'react';
import { Grid3X3, Maximize2, Minus, Plus } from 'lucide-react';
import type { CompareMode, ToolType } from '../types/editor';

interface StatusBarProps {
  width: number;
  height: number;
  dpi: number;
  zoom: number;
  activeTool: ToolType;
  compareMode: CompareMode;
  selectedLayerName: string | null;
  layerCount: number;
  showGrid: boolean;
  onZoomAction: (action: 'in' | 'out' | 'fit' | '100') => void;
  onToggleGrid: () => void;
}

const TOOL_NAMES: Record<ToolType, string> = {
  move: '移动与变换',
  crop: '裁剪与校正',
  wb: '白平衡吸管',
  'linear-mask': '线性渐变蒙版',
  'radial-mask': '径向渐变蒙版',
  brush: '画笔',
  eraser: '橡皮擦',
  text: '文字',
  shape: '形状',
  hand: '抓手平移',
};

const COMPARE_LABELS: Record<CompareMode, string> = {
  off: '',
  toggle: '对比: 原图切换',
  'side-by-side': '对比: 左右分屏',
  split: '对比: 拖动擦除',
};

export const StatusBar: React.FC<StatusBarProps> = ({
  width,
  height,
  dpi,
  zoom,
  activeTool,
  compareMode,
  selectedLayerName,
  layerCount,
  showGrid,
  onZoomAction,
  onToggleGrid,
}) => {
  return (
    <footer className="h-8 bg-[#17191E] border-t border-white/[0.08] px-3 flex items-center justify-between text-[11px] text-[#9BA3B0] select-none shrink-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <span className="font-mono-tabular text-[#D0D5DD] whitespace-nowrap">
          {width} × {height} px · {dpi} DPI · sRGB
        </span>
        <span className="text-white/20" aria-hidden="true">
          |
        </span>
        <span className="whitespace-nowrap">
          工具: <strong className="font-medium text-[#E4E7EC]">{TOOL_NAMES[activeTool]}</strong>
        </span>
        <span className="text-white/20 hidden sm:inline" aria-hidden="true">
          |
        </span>
        <span className="truncate hidden sm:inline">
          图层: {selectedLayerName ? `${selectedLayerName} (共 ${layerCount} 层)` : `共 ${layerCount} 层`}
        </span>
        {compareMode !== 'off' && (
          <>
            <span className="text-white/20 hidden md:inline" aria-hidden="true">
              |
            </span>
            <span className="text-amber-300 hidden md:inline whitespace-nowrap">
              {COMPARE_LABELS[compareMode]}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleGrid}
          aria-pressed={showGrid}
          aria-label="切换辅助网格"
          title="显示/隐藏辅助网格"
          className={`px-2 py-0.5 rounded flex items-center gap-1 transition-colors ${
            showGrid
              ? 'bg-blue-600/25 text-blue-300'
              : 'hover:bg-[#23262F] text-[#9BA3B0] hover:text-white'
          }`}
        >
          <Grid3X3 className="w-3 h-3" />
          <span className="hidden md:inline">网格</span>
        </button>

        <div className="flex items-center gap-0.5 pl-2 border-l border-white/[0.08]">
          <button
            type="button"
            onClick={() => onZoomAction('out')}
            aria-label="缩小"
            title="缩小 (Ctrl+-)"
            className="p-1 rounded hover:bg-[#23262F] hover:text-white transition-colors"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span className="w-11 text-center font-mono-tabular text-[#E4E7EC]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onZoomAction('in')}
            aria-label="放大"
            title="放大 (Ctrl++)"
            className="p-1 rounded hover:bg-[#23262F] hover:text-white transition-colors"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('fit')}
            aria-label="适应窗口"
            title="适应窗口 (Ctrl+0)"
            className="px-1.5 py-0.5 rounded hover:bg-[#23262F] hover:text-white transition-colors flex items-center gap-1"
          >
            <Maximize2 className="w-3 h-3" />
            <span>适应</span>
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('100')}
            aria-label="100% 原始比例"
            title="100% 原始比例 (Ctrl+1)"
            className="px-1.5 py-0.5 rounded hover:bg-[#23262F] hover:text-white transition-colors font-mono-tabular"
          >
            1:1
          </button>
        </div>
      </div>
    </footer>
  );
};
