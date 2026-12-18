import React from 'react';
import { Film, Grid3X3, Maximize2, Minus, Plus } from 'lucide-react';
import type {
  ColorSamplePoint,
  ColorSpaceProfile,
  CompareMode,
  GuideOverlayType,
  ToolType,
} from '../types/editor';
import { formatShortcut, isMacPlatform, SHORTCUT_IDS } from '../utils/shortcuts';

interface StatusBarProps {
  width: number;
  height: number;
  dpi: number;
  colorSpace?: ColorSpaceProfile;
  zoom: number;
  activeTool: ToolType;
  compareMode: CompareMode;
  selectedLayerName: string | null;
  layerCount: number;
  guideType: GuideOverlayType;
  colorSample: ColorSamplePoint | null;
  showFilmstrip: boolean;
  onZoomAction: (action: 'in' | 'out' | 'fit' | '100' | '200' | '400') => void;
  onChangeGuideType: (guide: GuideOverlayType) => void;
  onToggleFilmstrip: () => void;
}

const TOOL_NAMES: Record<ToolType, string> = {
  move: '移动与变换',
  crop: '裁剪与校正',
  geometry: '几何与透视校正',
  wb: '白平衡吸管',
  picker: '取色器',
  'point-color-picker': '点颜色吸管',
  heal: '修复画笔',
  clone: '仿制图章',
  'blur-brush': '模糊画笔',
  'sharpen-brush': '锐化画笔',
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
  colorSpace = 'sRGB',
  zoom,
  activeTool,
  compareMode,
  selectedLayerName,
  layerCount,
  guideType,
  colorSample,
  showFilmstrip,
  onZoomAction,
  onChangeGuideType,
  onToggleFilmstrip,
}) => {
  const isMac = isMacPlatform();
  return (
    <footer className="h-8 bg-[#17191E] border-t border-white/[0.08] px-3 flex items-center justify-between text-[11px] text-[#9BA3B0] select-none shrink-0 z-20 gap-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="font-mono-tabular text-[#D0D5DD] whitespace-nowrap">
          {width} × {height} px · {dpi} DPI · {colorSpace}
        </span>
        <span className="text-white/20" aria-hidden="true">
          |
        </span>
        <span className="whitespace-nowrap">
          工具: <strong className="font-medium text-[#E4E7EC]">{TOOL_NAMES[activeTool]}</strong>
        </span>
        <span className="text-white/20 hidden xl:inline" aria-hidden="true">
          |
        </span>
        <span className="truncate hidden xl:inline">
          图层: {selectedLayerName ? `${selectedLayerName} (共 ${layerCount} 层)` : `共 ${layerCount} 层`}
        </span>

        {colorSample && (
          <>
            <span className="text-white/20 hidden md:inline" aria-hidden="true">
              |
            </span>
            <span
              className="hidden md:inline-flex items-center gap-1.5 font-mono-tabular text-[#D0D5DD] whitespace-nowrap"
              title={`坐标 (${colorSample.x}, ${colorSample.y}) · 亮度 ${colorSample.luma}`}
            >
              <span
                className="w-2.5 h-2.5 rounded-xs border border-white/30 inline-block shrink-0"
                style={{ backgroundColor: colorSample.hex }}
              />
              <span>
                R:{colorSample.r} G:{colorSample.g} B:{colorSample.b}
              </span>
              <span className="text-[#8E96A4]">{colorSample.hex}</span>
            </span>
          </>
        )}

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
          onClick={onToggleFilmstrip}
          aria-pressed={showFilmstrip}
          aria-label="切换底部胶片栏"
          title="显示/隐藏底部缩略图胶片栏"
          className={`px-2 py-0.5 rounded flex items-center gap-1 transition-colors whitespace-nowrap ${
            showFilmstrip
              ? 'bg-blue-600/25 text-blue-300'
              : 'hover:bg-[#23262F] text-[#9BA3B0] hover:text-white'
          }`}
        >
          <Film className="w-3 h-3" />
          <span className="hidden md:inline">胶片栏</span>
        </button>

        <div className="flex items-center gap-1 pl-1.5 border-l border-white/[0.08]">
          <Grid3X3 className="w-3 h-3 text-[#8E96A4] shrink-0" />
          <select
            aria-label="辅助构图参考线"
            value={guideType}
            onChange={(e) => onChangeGuideType(e.target.value as GuideOverlayType)}
            className="bg-[#1B1E25] border border-white/[0.08] rounded px-1.5 py-0.5 text-[10px] text-[#D0D5DD] focus:outline-none"
          >
            <option value="off">无参考线</option>
            <option value="thirds">三分法网格</option>
            <option value="golden">黄金分割线</option>
            <option value="center">中心十字线</option>
            <option value="horizon">水平校准线</option>
            <option value="vertical">垂直校准线</option>
          </select>
        </div>

        <div className="flex items-center gap-0.5 pl-1.5 border-l border-white/[0.08]">
          <button
            type="button"
            onClick={() => onZoomAction('out')}
            aria-label="缩小"
            title={`缩小 (${formatShortcut(SHORTCUT_IDS.zoomOut, isMac)})`}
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
            title={`放大 (${formatShortcut(SHORTCUT_IDS.zoomIn, isMac)})`}
            className="p-1 rounded hover:bg-[#23262F] hover:text-white transition-colors"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('fit')}
            aria-label="适应窗口"
            title={`适应窗口 (${formatShortcut(SHORTCUT_IDS.zoomFit, isMac)})`}
            className="px-1.5 py-0.5 rounded hover:bg-[#23262F] hover:text-white transition-colors flex items-center gap-1 whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3" />
            <span>适应</span>
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('100')}
            aria-label="100% 原始比例"
            title={`100% 局部放大 (${formatShortcut(SHORTCUT_IDS.zoom100, isMac)})`}
            className={`px-1.5 py-0.5 rounded transition-colors font-mono-tabular ${
              Math.abs(zoom - 1) < 0.02
                ? 'bg-blue-600/25 text-blue-300'
                : 'hover:bg-[#23262F] hover:text-white'
            }`}
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('200')}
            aria-label="200% 局部放大"
            title={`200% 细节检查 (${formatShortcut(SHORTCUT_IDS.zoom200, isMac)})`}
            className={`px-1.5 py-0.5 rounded transition-colors font-mono-tabular hidden sm:inline-block ${
              Math.abs(zoom - 2) < 0.02
                ? 'bg-blue-600/25 text-blue-300'
                : 'hover:bg-[#23262F] hover:text-white'
            }`}
          >
            200%
          </button>
          <button
            type="button"
            onClick={() => onZoomAction('400')}
            aria-label="400% 局部放大"
            title={`400% 像素级细节 (${formatShortcut(SHORTCUT_IDS.zoom400, isMac)})`}
            className={`px-1.5 py-0.5 rounded transition-colors font-mono-tabular hidden sm:inline-block ${
              Math.abs(zoom - 4) < 0.02
                ? 'bg-blue-600/25 text-blue-300'
                : 'hover:bg-[#23262F] hover:text-white'
            }`}
          >
            400%
          </button>
        </div>
      </div>
    </footer>
  );
};
