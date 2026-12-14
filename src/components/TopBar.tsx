import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Columns2,
  Download,
  Eye,
  FolderOpen,
  Redo2,
  Save,
  SplitSquareHorizontal,
  Undo2,
} from 'lucide-react';
import type {
  CompareMode,
  GuideOverlayType,
  RecentFileEntry,
  ShapeKind,
} from '../types/editor';

interface TopBarProps {
  projectName: string;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  compareMode: CompareMode;
  guideType: GuideOverlayType;
  showHighlightWarning: boolean;
  showShadowWarning: boolean;
  showFilmstrip: boolean;
  canSwitchPhotos: boolean;
  hasSelectedLayer: boolean;
  canAdjustImage: boolean;
  hasCopiedParams: boolean;
  recentFiles: RecentFileEntry[];
  onUndo: () => void;
  onRedo: () => void;
  onChangeCompareMode: (mode: CompareMode) => void;
  onNewProject: () => void;
  onOpenModal: () => void;
  onOpenLcpFile: () => void;
  onOpenRecent: (entry: RecentFileEntry) => void;
  onImportImageLayer: () => void;
  onOpenStackStudio: () => void;
  onSaveProject: () => void;
  onSaveWorkspace?: () => void;
  onOpenExport: () => void;
  onQuickReExport?: () => void;
  canQuickReExport?: boolean;
  onOpenBatchExport: () => void;
  onCopyParams: () => void;
  onPasteParams: () => void;
  onResetPhoto: () => void;
  onRotate90: (cw: boolean) => void;
  onFlip: (axis: 'horizontal' | 'vertical') => void;
  onOpenResize: () => void;
  onAddText: () => void;
  onAddShape: (kind: ShapeKind) => void;
  onDuplicateLayer: () => void;
  onDeleteLayer: () => void;
  onMoveLayerOrder: (dir: 'up' | 'down') => void;
  onZoomChange: (action: 'in' | 'out' | 'fit' | '100' | '200' | '400') => void;
  onChangeGuideType: (guide: GuideOverlayType) => void;
  onToggleHighlightWarning: () => void;
  onToggleShadowWarning: () => void;
  onToggleFilmstrip: () => void;
  onPrevPhoto: () => void;
  onNextPhoto: () => void;
  onOpenCompareMode: () => void;
  onOpenContactSheet: () => void;
  onOpenLayoutStudio: () => void;
  onOpenPhotoStats: () => void;
  onOpenHelp: () => void;
}

type MenuId = 'file' | 'edit' | 'image' | 'layer' | 'view' | 'help' | 'compare' | null;

export const TopBar: React.FC<TopBarProps> = ({
  projectName,
  isDirty,
  canUndo,
  canRedo,
  compareMode,
  guideType,
  showHighlightWarning,
  showShadowWarning,
  showFilmstrip,
  canSwitchPhotos,
  hasSelectedLayer,
  canAdjustImage,
  hasCopiedParams,
  recentFiles,
  onUndo,
  onRedo,
  onChangeCompareMode,
  onNewProject,
  onOpenModal,
  onOpenLcpFile,
  onOpenRecent,
  onImportImageLayer,
  onOpenStackStudio,
  onSaveProject,
  onSaveWorkspace,
  onOpenExport,
  onQuickReExport,
  canQuickReExport = true,
  onOpenBatchExport,
  onCopyParams,
  onPasteParams,
  onResetPhoto,
  onRotate90,
  onFlip,
  onOpenResize,
  onAddText,
  onAddShape,
  onDuplicateLayer,
  onDeleteLayer,
  onMoveLayerOrder,
  onZoomChange,
  onChangeGuideType,
  onToggleHighlightWarning,
  onToggleShadowWarning,
  onToggleFilmstrip,
  onPrevPhoto,
  onNextPhoto,
  onOpenCompareMode,
  onOpenContactSheet,
  onOpenLayoutStudio,
  onOpenPhotoStats,
  onOpenHelp,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, []);

  const runItem = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const menuButtonCls = (id: MenuId) =>
    `px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
      openMenu === id
        ? 'bg-[#262932] text-white'
        : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E2128]'
    }`;

  const dropdownItemCls =
    'w-full px-3 py-1.5 text-left text-xs text-[#E4E7EC] hover:bg-blue-600 hover:text-white flex items-center justify-between gap-4 transition-colors disabled:opacity-40 disabled:pointer-events-none';

  const compareActive = compareMode !== 'off';
  const compareLabel =
    compareMode === 'side-by-side'
      ? '左右分屏'
      : compareMode === 'split'
        ? '分割擦除'
        : '对比原图';

  return (
    <header
      ref={containerRef}
      className="h-12 bg-[#17191E] border-b border-white/[0.08] px-3 flex items-center justify-between gap-4 select-none z-30 shrink-0"
    >
      {/* Zone 1: Brand + Desktop Menu */}
      <div className="flex items-center gap-4 min-w-0">
        <div className="flex items-center gap-2 shrink-0 pr-2 border-r border-white/[0.08]">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-blue-500 shrink-0"
          >
            <rect
              x="3"
              y="3"
              width="14"
              height="14"
              rx="2.5"
              stroke="currentColor"
              strokeWidth="2"
            />
            <rect
              x="7"
              y="7"
              width="14"
              height="14"
              rx="2.5"
              fill="#17191E"
              stroke="#93C5FD"
              strokeWidth="2"
            />
          </svg>
          <span className="text-sm font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            LiteCanvas
          </span>
        </div>

        <nav className="flex items-center gap-0.5" aria-label="主菜单">
          {/* 文件 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('file')}
              aria-expanded={openMenu === 'file'}
              onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
            >
              文件
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'file' && (
              <div className="absolute left-0 top-full mt-1 w-60 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onNewProject)}>
                  <span>新建画布...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+N</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenModal)}>
                  <span>打开图片 / 示例库...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+O</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLcpFile)}>
                  <span>打开项目 (.lcp)...</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onImportImageLayer)}>
                  <span>导入图片为图层...</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenStackStudio)}>
                  <span>新建堆栈合成 (Stack Studio)...</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenContactSheet)}>
                  <span>生成联系表与照片索引...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+G</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLayoutStudio)}>
                  <span>摄影拼图与作品排版 (双/三联)...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+L</span>
                </button>

                {recentFiles.length > 0 && (
                  <>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <div className="px-3 py-1 text-[10px] font-medium text-[#7D8594]">
                      最近打开
                    </div>
                    {recentFiles.slice(0, 4).map((rf) => (
                      <button
                        key={rf.id}
                        type="button"
                        className={dropdownItemCls}
                        onClick={() => runItem(() => onOpenRecent(rf))}
                      >
                        <span className="truncate">{rf.name}</span>
                        <span className="text-[10px] text-[#8E96A4] font-mono-tabular shrink-0">
                          {rf.width}×{rf.height}
                        </span>
                      </button>
                    ))}
                  </>
                )}

                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onSaveProject)}>
                  <span>保存项目 (.lcp)</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+S</span>
                </button>
                {onSaveWorkspace && (
                  <button type="button" className={dropdownItemCls} onClick={() => runItem(onSaveWorkspace)}>
                    <span>保存整个工作区 (.lcp)</span>
                  </button>
                )}
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenExport)}>
                  <span>导出当前图片...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+E</span>
                </button>
                {onQuickReExport && (
                  <button
                    type="button"
                    disabled={!canQuickReExport}
                    className={dropdownItemCls}
                    onClick={() => runItem(onQuickReExport)}
                  >
                    <span>快速再次导出 (同参数)</span>
                    <span className="text-[11px] text-[#8E96A4] font-mono-tabular">
                      Ctrl+Shift+E
                    </span>
                  </button>
                )}
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenBatchExport)}>
                  <span>批量导出工作区照片...</span>
                </button>
              </div>
            )}
          </div>

          {/* 编辑 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('edit')}
              aria-expanded={openMenu === 'edit'}
              onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
            >
              编辑
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'edit' && (
              <div className="absolute left-0 top-full mt-1 w-56 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
                <button type="button" disabled={!canUndo} className={dropdownItemCls} onClick={() => runItem(onUndo)}>
                  <span>撤销</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+Z</span>
                </button>
                <button type="button" disabled={!canRedo} className={dropdownItemCls} onClick={() => runItem(onRedo)}>
                  <span>重做</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+Y</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" disabled={!canAdjustImage} className={dropdownItemCls} onClick={() => runItem(onCopyParams)}>
                  <span>复制调色参数</span>
                </button>
                <button type="button" disabled={!canAdjustImage || !hasCopiedParams} className={dropdownItemCls} onClick={() => runItem(onPasteParams)}>
                  <span>粘贴调色参数</span>
                </button>
                <button type="button" disabled={!canAdjustImage} className={dropdownItemCls} onClick={() => runItem(onResetPhoto)}>
                  <span>重置当前照片参数</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(onDuplicateLayer)}>
                  <span>复制当前图层</span>
                </button>
                <button type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(onDeleteLayer)}>
                  <span>删除当前图层</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Del</span>
                </button>
              </div>
            )}
          </div>

          {/* 图像 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('image')}
              aria-expanded={openMenu === 'image'}
              onClick={() => setOpenMenu(openMenu === 'image' ? null : 'image')}
            >
              图像
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'image' && (
              <div className="absolute left-0 top-full mt-1 w-48 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onRotate90(true))}>
                  <span>顺时针旋转 90°</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onRotate90(false))}>
                  <span>逆时针旋转 90°</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onFlip('horizontal'))}>
                  <span>水平翻转画布</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onFlip('vertical'))}>
                  <span>垂直翻转画布</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenResize)}>
                  <span>调整尺寸 / 画布大小...</span>
                </button>
              </div>
            )}
          </div>

          {/* 图层 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('layer')}
              aria-expanded={openMenu === 'layer'}
              onClick={() => setOpenMenu(openMenu === 'layer' ? null : 'layer')}
            >
              图层
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'layer' && (
              <div className="absolute left-0 top-full mt-1 w-48 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onImportImageLayer)}>
                  <span>导入图片图层...</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onAddText)}>
                  <span>添加文字图层</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('rect'))}>
                  <span>添加矩形</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('circle'))}>
                  <span>添加圆形</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('arrow'))}>
                  <span>添加箭头</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(() => onMoveLayerOrder('up'))}>
                  <span>上移一层</span>
                </button>
                <button type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(() => onMoveLayerOrder('down'))}>
                  <span>下移一层</span>
                </button>
              </div>
            )}
          </div>

          {/* 视图 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('view')}
              aria-expanded={openMenu === 'view'}
              onClick={() => setOpenMenu(openMenu === 'view' ? null : 'view')}
            >
              视图
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'view' && (
              <div className="absolute left-0 top-full mt-1 w-56 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('fit'))}>
                  <span>适应窗口</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+0</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('100'))}>
                  <span>100% 原始比例</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Ctrl+1</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('200'))}>
                  <span>200% 局部放大</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('400'))}>
                  <span>400% 局部放大</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" disabled={!canSwitchPhotos} className={dropdownItemCls} onClick={() => runItem(onPrevPhoto)}>
                  <span>上一张照片</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Alt+←</span>
                </button>
                <button type="button" disabled={!canSwitchPhotos} className={dropdownItemCls} onClick={() => runItem(onNextPhoto)}>
                  <span>下一张照片</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Alt+→</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenCompareMode)}>
                  <span>照片比较与选片模式...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+C</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenContactSheet)}>
                  <span>联系表与照片索引...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+G</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLayoutStudio)}>
                  <span>拼图与作品排版工坊...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+L</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onOpenPhotoStats)}>
                  <span>摄影统计与参数分布...</span>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">Shift+I</span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onToggleHighlightWarning)}>
                  <span>{showHighlightWarning ? '✓ 高光溢出警告' : '高光溢出警告'}</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onToggleShadowWarning)}>
                  <span>{showShadowWarning ? '✓ 阴影死黑警告' : '阴影死黑警告'}</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onChangeGuideType(guideType === 'thirds' ? 'off' : 'thirds'))}>
                  <span>{guideType === 'thirds' ? '✓ 三分法网格线' : '三分法网格线'}</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(() => onChangeGuideType(guideType === 'golden' ? 'off' : 'golden'))}>
                  <span>{guideType === 'golden' ? '✓ 黄金分割线' : '黄金分割线'}</span>
                </button>
                <button type="button" className={dropdownItemCls} onClick={() => runItem(onToggleFilmstrip)}>
                  <span>{showFilmstrip ? '✓ 隐藏底部胶片栏' : '显示底部胶片栏'}</span>
                </button>
              </div>
            )}
          </div>

          {/* 帮助 */}
          <div className="relative">
            <button
              type="button"
              className={menuButtonCls('help')}
              onClick={() => runItem(onOpenHelp)}
            >
              帮助
            </button>
          </div>
        </nav>
      </div>

      {/* Zone 2: Current Project Title */}
      <div className="hidden lg:flex items-center justify-center gap-1.5 min-w-0 max-w-xs">
        {isDirty && (
          <span
            aria-label="未保存修改"
            title="当前文档有未保存修改（已实时自动暂存）"
            className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
          />
        )}
        <span className="text-xs font-medium text-[#9BA3B0] truncate">
          {projectName}
        </span>
      </div>

      {/* Zone 3: Quick Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenModal}
          className="px-2.5 py-1.5 text-xs font-medium text-[#C8CDD6] hover:text-white bg-[#20232A] hover:bg-[#2A2E37] rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="打开图片、RAW 或示例图库 (Ctrl+O)"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">打开</span>
        </button>

        <div className="flex items-center border-x border-white/[0.08] px-1.5 gap-0.5">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="撤销"
            title="撤销 (Ctrl+Z)"
            className="p-1.5 rounded-md text-[#C8CDD6] hover:text-white hover:bg-[#23262E] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="重做"
            title="重做 (Ctrl+Y)"
            className="p-1.5 rounded-md text-[#C8CDD6] hover:text-white hover:bg-[#23262E] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Mode Before/After Compare Selector */}
        <div className="relative flex items-center">
          <button
            type="button"
            onClick={() => onChangeCompareMode(compareActive ? 'off' : 'toggle')}
            aria-pressed={compareActive}
            title="前后对比（快捷键 \），右侧箭头可切换分屏与分割线模式"
            className={`pl-2.5 pr-1.5 py-1.5 text-xs font-medium rounded-l-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              compareActive
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-[#C8CDD6] hover:text-white bg-[#20232A] hover:bg-[#2A2E37]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{compareLabel}</span>
          </button>
          <button
            type="button"
            aria-label="选择对比模式"
            aria-expanded={openMenu === 'compare'}
            onClick={() => setOpenMenu(openMenu === 'compare' ? null : 'compare')}
            className={`px-1.5 py-1.5 text-xs rounded-r-md border-l border-black/20 transition-colors ${
              compareActive
                ? 'bg-amber-500/20 text-amber-300 border-y border-r border-amber-500/40'
                : 'text-[#C8CDD6] hover:text-white bg-[#20232A] hover:bg-[#2A2E37]'
            }`}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {openMenu === 'compare' && (
            <div className="absolute right-0 top-full mt-1 w-48 bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50">
              <button
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(() => onChangeCompareMode('off'))}
              >
                <span className="flex items-center gap-2">
                  {compareMode === 'off' ? '✓' : ' '} 关闭对比
                </span>
              </button>
              <button
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(() => onChangeCompareMode('toggle'))}
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-3.5 h-3.5" />
                  原图快速切换 (\)
                </span>
              </button>
              <button
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(() => onChangeCompareMode('side-by-side'))}
              >
                <span className="flex items-center gap-2">
                  <Columns2 className="w-3.5 h-3.5" />
                  左右分屏对比
                </span>
              </button>
              <button
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(() => onChangeCompareMode('split'))}
              >
                <span className="flex items-center gap-2">
                  <SplitSquareHorizontal className="w-3.5 h-3.5" />
                  拖动分割线擦除
                </span>
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(onOpenCompareMode)}
              >
                <span className="flex items-center gap-2">
                  <Columns2 className="w-3.5 h-3.5 text-blue-400" />
                  多图比较与选片...
                </span>
                <span className="text-[10px] text-[#8E96A4] font-mono-tabular">Shift+C</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onSaveProject}
          className="px-2.5 py-1.5 text-xs font-medium text-[#E4E7EC] hover:text-white bg-[#23262F] hover:bg-[#2C303B] border border-white/[0.08] rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="保存 .lcp 项目文件 (Ctrl+S)"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">保存项目</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="导出为 JPEG / PNG / WebP / TIFF"
        >
          <Download className="w-3.5 h-3.5" />
          <span>导出图片</span>
        </button>
      </div>
    </header>
  );
};
