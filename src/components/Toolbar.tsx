import React from 'react';
import {
  Bandage,
  Brush,
  CircleDot,
  Crop,
  Crosshair,
  Droplets,
  Eraser,
  FlipHorizontal2,
  Hand,
  ImagePlus,
  MousePointer2,
  Pipette,
  RotateCw,
  Scan,
  Shapes,
  Sliders,
  Stamp,
  Triangle,
  Type,
} from 'lucide-react';
import type { ToolType } from '../types/editor';
import { formatShortcut, isMacPlatform } from '../utils/shortcuts';

interface ToolbarProps {
  activeTool: ToolType;
  onSelectTool: (tool: ToolType) => void;
  onImportLayer: () => void;
  onRotate90CW: () => void;
  onFlipH: () => void;
}

const TOOL_ITEMS: Array<{
  id: ToolType;
  label: string;
  shortLabel: string;
  shortcut: string;
  groupStart?: boolean;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'move', label: '移动与变换', shortLabel: '移动', shortcut: 'V', icon: MousePointer2 },
  { id: 'crop', label: '裁剪与校正', shortLabel: '裁剪', shortcut: 'C', icon: Crop },
  { id: 'geometry', label: '几何与透视校正', shortLabel: '透视', shortcut: 'R', icon: Scan },
  { id: 'wb', label: '白平衡吸管', shortLabel: '白平', shortcut: 'W', groupStart: true, icon: Pipette },
  { id: 'picker', label: '颜色取色器', shortLabel: '取色', shortcut: 'I', icon: Crosshair },
  { id: 'heal', label: '修复画笔', shortLabel: '修复', shortcut: 'K', icon: Bandage },
  { id: 'clone', label: '仿制图章', shortLabel: '图章', shortcut: 'S', icon: Stamp },
  { id: 'blur-brush', label: '局部模糊画笔', shortLabel: '模糊', shortcut: 'Shift+B', icon: Droplets },
  { id: 'sharpen-brush', label: '局部锐化画笔', shortLabel: '锐化', shortcut: 'Shift+R', icon: Triangle },
  { id: 'linear-mask', label: '线性渐变蒙版', shortLabel: '线性', shortcut: 'G', groupStart: true, icon: Sliders },
  { id: 'radial-mask', label: '径向渐变蒙版', shortLabel: '径向', shortcut: 'J', icon: CircleDot },
  { id: 'brush', label: '画笔 / 蒙版笔刷', shortLabel: '画笔', shortcut: 'B', icon: Brush },
  { id: 'eraser', label: '橡皮擦', shortLabel: '橡皮', shortcut: 'E', icon: Eraser },
  { id: 'text', label: '文字工具', shortLabel: '文字', shortcut: 'T', groupStart: true, icon: Type },
  { id: 'shape', label: '形状工具', shortLabel: '形状', shortcut: 'U', icon: Shapes },
  { id: 'hand', label: '抓手平移', shortLabel: '抓手', shortcut: 'H', icon: Hand },
];

export const Toolbar: React.FC<ToolbarProps> = ({
  activeTool,
  onSelectTool,
  onImportLayer,
  onRotate90CW,
  onFlipH,
}) => {
  const isMac = isMacPlatform();
  return (
    <aside
      aria-label="编辑工具栏"
      className="w-14 bg-[#17191E] border-r border-white/[0.08] py-1.5 flex flex-col items-center justify-between select-none shrink-0 z-20"
    >
      <div className="flex flex-col items-center gap-[2px] w-full px-1.5 overflow-y-auto studio-scroll">
        {TOOL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTool === item.id;
          const keyLabel = formatShortcut(item.shortcut, isMac);
          return (
            <React.Fragment key={item.id}>
              {item.groupStart && (
                <div className="w-7 h-px bg-white/[0.08] my-1 shrink-0" role="separator" />
              )}
              <button
                type="button"
                onClick={() => onSelectTool(item.id)}
                aria-label={`${item.label} (${keyLabel})`}
                aria-pressed={active}
                title={`${item.label} (${keyLabel})`}
                className={`w-10 h-[31px] rounded-md flex flex-col items-center justify-center gap-[2px] transition-colors shrink-0 ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-[#A0A8B5] hover:text-white hover:bg-[#23262F]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="text-[9.5px] leading-none font-medium">
                  {item.shortLabel}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-1 w-full px-1.5 pt-1.5 border-t border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={onImportLayer}
          aria-label="导入图片作为图层"
          title="导入图片作为图层"
          className="w-10 h-7 rounded-md flex items-center justify-center text-[#A0A8B5] hover:text-white hover:bg-[#23262F] transition-colors"
        >
          <ImagePlus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onRotate90CW}
          aria-label="顺时针旋转 90°"
          title="顺时针旋转 90°"
          className="w-10 h-7 rounded-md flex items-center justify-center text-[#A0A8B5] hover:text-white hover:bg-[#23262F] transition-colors"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onFlipH}
          aria-label="水平翻转"
          title="水平翻转"
          className="w-10 h-7 rounded-md flex items-center justify-center text-[#A0A8B5] hover:text-white hover:bg-[#23262F] transition-colors"
        >
          <FlipHorizontal2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
};
