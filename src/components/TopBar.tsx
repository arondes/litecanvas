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
  ToolType,
} from '../types/editor';
import { formatShortcut, isMacPlatform, SHORTCUT_IDS } from '../utils/shortcuts';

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
  showToolbar?: boolean;
  showInspector?: boolean;
  isZenMode?: boolean;
  canSwitchPhotos: boolean;
  hasMultipleDocs?: boolean;
  rejectedCount?: number;
  hasSelectedLayer: boolean;
  hasAnyLayers?: boolean;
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
  onClearRecent?: () => void;
  onImportImageLayer: () => void;
  onOpenStackStudio: () => void;
  onSaveProject: () => void;
  onSaveWorkspace?: () => void;
  onCloseCurrentTab?: () => void;
  onCloseOtherTabs?: () => void;
  onCloseRejectedTabs?: () => void;
  onOpenExport: () => void;
  onQuickReExport?: () => void;
  canQuickReExport?: boolean;
  onOpenBatchExport: () => void;
  onCopyParams: () => void;
  onPasteParams: () => void;
  onResetPhoto: () => void;
  onSelectTool?: (tool: ToolType) => void;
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
  onToggleToolbar?: () => void;
  onToggleInspector?: () => void;
  onToggleZenMode?: () => void;
  onResetLayout?: () => void;
  onToggleFullscreen?: () => void;
  onPrevPhoto: () => void;
  onNextPhoto: () => void;
  onOpenCompareMode: () => void;
  onOpenContactSheet: () => void;
  onOpenLayoutStudio: () => void;
  onOpenPhotoStats: () => void;
  onOpenLibraryBrowser: () => void;
  onOpenHelp: () => void;
}

type MenuId =
  | 'file'
  | 'edit'
  | 'image'
  | 'layer'
  | 'workspace'
  | 'view'
  | 'help'
  | 'compare'
  | 'save-menu'
  | null;

const TOP_NAV_MENUS: Array<{ id: Exclude<MenuId, null | 'compare' | 'save-menu'>; label: string }> = [
  { id: 'file', label: '文件' },
  { id: 'edit', label: '编辑' },
  { id: 'image', label: '图像' },
  { id: 'layer', label: '图层' },
  { id: 'workspace', label: '工作区' },
  { id: 'view', label: '视图' },
  { id: 'help', label: '帮助' },
];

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
  showToolbar = true,
  showInspector = true,
  isZenMode = false,
  canSwitchPhotos,
  hasMultipleDocs = false,
  rejectedCount = 0,
  hasSelectedLayer,
  hasAnyLayers = true,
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
  onClearRecent,
  onImportImageLayer,
  onOpenStackStudio,
  onSaveProject,
  onSaveWorkspace,
  onCloseCurrentTab,
  onCloseOtherTabs,
  onCloseRejectedTabs,
  onOpenExport,
  onQuickReExport,
  canQuickReExport = true,
  onOpenBatchExport,
  onCopyParams,
  onPasteParams,
  onResetPhoto,
  onSelectTool,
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
  onToggleToolbar,
  onToggleInspector,
  onToggleZenMode,
  onResetLayout,
  onToggleFullscreen,
  onPrevPhoto,
  onNextPhoto,
  onOpenCompareMode,
  onOpenContactSheet,
  onOpenLayoutStudio,
  onOpenPhotoStats,
  onOpenLibraryBrowser,
  onOpenHelp,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const isMac = isMacPlatform();
  const sc = (pattern: string) => formatShortcut(pattern, isMac);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const handleMenuEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openMenu) {
        e.preventDefault();
        e.stopPropagation();
        const prevTrigger = triggerRefs.current[openMenu];
        setOpenMenu(null);
        prevTrigger?.focus();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleMenuEscape, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleMenuEscape, true);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!openMenu) return;
    const raf = requestAnimationFrame(() => {
      const panel = menuPanelRef.current;
      if (!panel) return;
      const firstEnabled = panel.querySelector<HTMLButtonElement>(
        'button[role^="menuitem"]:not([disabled])'
      );
      firstEnabled?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [openMenu]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const panel = menuPanelRef.current;
    if (!panel) return;
    const items = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not([disabled])')
    );
    if (items.length === 0) return;
    const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = items[(curIdx + 1) % items.length];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = items[(curIdx - 1 + items.length) % items.length];
      prev?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpenMenu(null);
    } else if (
      (e.key === 'ArrowRight' || e.key === 'ArrowLeft') &&
      openMenu &&
      openMenu !== 'compare' &&
      openMenu !== 'save-menu'
    ) {
      const navIds = TOP_NAV_MENUS.map((m) => m.id);
      const navIdx = navIds.indexOf(openMenu);
      if (navIdx >= 0) {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextMenu = navIds[(navIdx + delta + navIds.length) % navIds.length];
        setOpenMenu(nextMenu);
      }
    }
  };

  const runItem = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const menuButtonCls = (id: MenuId) =>
    `px-2 xl:px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-0.5 xl:gap-1 ${
      openMenu === id
        ? 'bg-[#262932] text-white'
        : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E2128]'
    }`;

  const dropdownPanelCls =
    'absolute left-0 top-full mt-1 min-w-[14.5rem] max-w-[19rem] w-max bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50';

  const dropdownItemCls =
    'w-full px-3 py-1.5 text-left text-xs text-[#E4E7EC] hover:bg-blue-600 focus:bg-blue-600 focus:outline-none hover:text-white flex items-center justify-between gap-4 transition-colors disabled:opacity-40 disabled:pointer-events-none';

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
      className="h-12 bg-[#17191E] border-b border-white/[0.08] px-3 flex items-center justify-between gap-3 select-none z-30 shrink-0"
    >
      {/* Zone 1: Brand + Desktop Menu */}
      <div className="flex items-center gap-2 xl:gap-3 min-w-0">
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
          {TOP_NAV_MENUS.map(({ id, label }) => {
            const isOpen = openMenu === id;
            return (
              <div key={id} className="relative">
                <button
                  ref={(el) => {
                    triggerRefs.current[id] = el;
                  }}
                  type="button"
                  className={menuButtonCls(id)}
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== 'compare' && openMenu !== 'save-menu' && openMenu !== id) {
                      setOpenMenu(id);
                    }
                  }}
                  onClick={() => setOpenMenu(isOpen ? null : id)}
                >
                  {label}
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>

                {isOpen && id === 'file' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="文件菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onNewProject)}>
                      <span className="truncate">新建画布...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.newCanvas)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenModal)}>
                      <span className="truncate">打开图片 / RAW / 示例库...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.openModal)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLcpFile)}>
                      <span className="truncate">打开项目 (.lcp)...</span>
                    </button>

                    {recentFiles.length > 0 && (
                      <>
                        <div className="my-1 border-t border-white/[0.08]" />
                        <div className="px-3 py-1 flex items-center justify-between text-[10px] font-medium text-[#7D8594]">
                          <span>最近打开</span>
                          {onClearRecent && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onClearRecent();
                              }}
                              className="hover:text-rose-300 transition-colors"
                            >
                              清空
                            </button>
                          )}
                        </div>
                        {recentFiles.slice(0, 4).map((rf) => (
                          <button
                            key={rf.id}
                            role="menuitem"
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
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onSaveProject)}>
                      <span className="truncate">保存当前项目 (.lcp)</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.saveProject)}</span>
                    </button>
                    {onSaveWorkspace && (
                      <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onSaveWorkspace)}>
                        <span className="truncate">保存整个工作区 (.lcp)</span>
                        <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.saveWorkspace)}</span>
                      </button>
                    )}

                    {(onCloseCurrentTab || onCloseOtherTabs || onCloseRejectedTabs) && (
                      <>
                        <div className="my-1 border-t border-white/[0.08]" />
                        {onCloseCurrentTab && (
                          <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onCloseCurrentTab)}>
                            <span className="truncate">关闭当前标签页</span>
                          </button>
                        )}
                        {onCloseOtherTabs && (
                          <button
                            role="menuitem"
                            type="button"
                            disabled={!hasMultipleDocs}
                            className={dropdownItemCls}
                            onClick={() => runItem(onCloseOtherTabs)}
                          >
                            <span className="truncate">关闭其他标签页</span>
                          </button>
                        )}
                        {onCloseRejectedTabs && (
                          <button
                            role="menuitem"
                            type="button"
                            disabled={rejectedCount === 0}
                            className={dropdownItemCls}
                            onClick={() => runItem(onCloseRejectedTabs)}
                          >
                            <span className="truncate">清理已淘汰照片 ({rejectedCount})</span>
                          </button>
                        )}
                      </>
                    )}

                    <div className="my-1 border-t border-white/[0.08]" />
                    <button
                      role="menuitem"
                      type="button"
                      disabled={!hasAnyLayers}
                      className={dropdownItemCls}
                      onClick={() => runItem(onOpenExport)}
                    >
                      <span className="truncate">导出当前图片...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.exportImage)}</span>
                    </button>
                    {onQuickReExport && (
                      <button
                        role="menuitem"
                        type="button"
                        disabled={!canQuickReExport || !hasAnyLayers}
                        className={dropdownItemCls}
                        onClick={() => runItem(onQuickReExport)}
                      >
                        <span className="truncate">快速再次导出 (同参数)</span>
                        <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">
                          {sc(SHORTCUT_IDS.quickReExport)}
                        </span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      disabled={!hasMultipleDocs}
                      className={dropdownItemCls}
                      onClick={() => runItem(onOpenBatchExport)}
                    >
                      <span className="truncate">批量导出工作区照片...</span>
                    </button>
                  </div>
                )}

                {isOpen && id === 'edit' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="编辑菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" disabled={!canUndo} className={dropdownItemCls} onClick={() => runItem(onUndo)}>
                      <span className="truncate">撤销</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.undo)}</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!canRedo} className={dropdownItemCls} onClick={() => runItem(onRedo)}>
                      <span className="truncate">重做</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc('Mod+Y')}</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" disabled={!canAdjustImage} className={dropdownItemCls} onClick={() => runItem(onCopyParams)}>
                      <span className="truncate">复制调色参数</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!canAdjustImage || !hasCopiedParams} className={dropdownItemCls} onClick={() => runItem(onPasteParams)}>
                      <span className="truncate">粘贴调色参数</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!canAdjustImage} className={dropdownItemCls} onClick={() => runItem(onResetPhoto)}>
                      <span className="truncate">重置当前照片参数</span>
                    </button>
                  </div>
                )}

                {isOpen && id === 'image' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="图像菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    {onSelectTool && (
                      <>
                        <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onSelectTool('crop'))}>
                          <span className="truncate">裁剪与构图校正</span>
                          <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">C</span>
                        </button>
                        <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onSelectTool('geometry'))}>
                          <span className="truncate">几何与透视校正</span>
                          <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">R</span>
                        </button>
                        <div className="my-1 border-t border-white/[0.08]" />
                      </>
                    )}
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onRotate90(true))}>
                      <span className="truncate">顺时针旋转 90°</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onRotate90(false))}>
                      <span className="truncate">逆时针旋转 90°</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onFlip('horizontal'))}>
                      <span className="truncate">水平翻转画布</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onFlip('vertical'))}>
                      <span className="truncate">垂直翻转画布</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenResize)}>
                      <span className="truncate">调整尺寸 / 画布大小...</span>
                    </button>
                  </div>
                )}

                {isOpen && id === 'layer' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="图层菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onImportImageLayer)}>
                      <span className="truncate">导入图片图层...</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenStackStudio)}>
                      <span className="truncate">新建堆栈合成 (Stack Studio)...</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onAddText)}>
                      <span className="truncate">添加文字图层</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('rect'))}>
                      <span className="truncate">添加矩形</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('circle'))}>
                      <span className="truncate">添加圆形</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onAddShape('arrow'))}>
                      <span className="truncate">添加箭头</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(onDuplicateLayer)}>
                      <span className="truncate">复制当前图层</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(onDeleteLayer)}>
                      <span className="truncate">删除当前图层</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc('Del')}</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(() => onMoveLayerOrder('up'))}>
                      <span className="truncate">上移一层</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!hasSelectedLayer} className={dropdownItemCls} onClick={() => runItem(() => onMoveLayerOrder('down'))}>
                      <span className="truncate">下移一层</span>
                    </button>
                  </div>
                )}

                {isOpen && id === 'workspace' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="工作区菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLibraryBrowser)}>
                      <span className="truncate">DAM Lite 照片库与智能收藏夹...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.libraryBrowser)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenCompareMode)}>
                      <span className="truncate">多图比较与选片模式...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.compareModal)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenContactSheet)}>
                      <span className="truncate">联系表与照片索引...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.contactSheet)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenLayoutStudio)}>
                      <span className="truncate">摄影拼图与作品排版工坊...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.layoutStudio)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenPhotoStats)}>
                      <span className="truncate">摄影统计与拍摄参数分布...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.photoStats)}</span>
                    </button>
                  </div>
                )}

                {isOpen && id === 'view' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="视图菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('fit'))}>
                      <span className="truncate">适应窗口</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.zoomFit)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('100'))}>
                      <span className="truncate">100% 原始比例</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.zoom100)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('200'))}>
                      <span className="truncate">200% 局部放大</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.zoom200)}</span>
                    </button>
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(() => onZoomChange('400'))}>
                      <span className="truncate">400% 局部放大</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.zoom400)}</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button role="menuitem" type="button" disabled={!canSwitchPhotos} className={dropdownItemCls} onClick={() => runItem(onPrevPhoto)}>
                      <span className="truncate">上一张照片</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.prevPhoto)}</span>
                    </button>
                    <button role="menuitem" type="button" disabled={!canSwitchPhotos} className={dropdownItemCls} onClick={() => runItem(onNextPhoto)}>
                      <span className="truncate">下一张照片</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.nextPhoto)}</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button
                      role="menuitemcheckbox"
                      aria-checked={showHighlightWarning}
                      type="button"
                      className={dropdownItemCls}
                      onClick={() => runItem(onToggleHighlightWarning)}
                    >
                      <span className="truncate">{showHighlightWarning ? '✓ 高光溢出警告' : '高光溢出警告'}</span>
                    </button>
                    <button
                      role="menuitemcheckbox"
                      aria-checked={showShadowWarning}
                      type="button"
                      className={dropdownItemCls}
                      onClick={() => runItem(onToggleShadowWarning)}
                    >
                      <span className="truncate">{showShadowWarning ? '✓ 阴影死黑警告' : '阴影死黑警告'}</span>
                    </button>
                    <button
                      role="menuitemcheckbox"
                      aria-checked={guideType === 'thirds'}
                      type="button"
                      className={dropdownItemCls}
                      onClick={() => runItem(() => onChangeGuideType(guideType === 'thirds' ? 'off' : 'thirds'))}
                    >
                      <span className="truncate">{guideType === 'thirds' ? '✓ 三分法网格线' : '三分法网格线'}</span>
                    </button>
                    <button
                      role="menuitemcheckbox"
                      aria-checked={guideType === 'golden'}
                      type="button"
                      className={dropdownItemCls}
                      onClick={() => runItem(() => onChangeGuideType(guideType === 'golden' ? 'off' : 'golden'))}
                    >
                      <span className="truncate">{guideType === 'golden' ? '✓ 黄金分割线' : '黄金分割线'}</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    {onToggleToolbar && (
                      <button
                        role="menuitemcheckbox"
                        aria-checked={showToolbar}
                        type="button"
                        className={dropdownItemCls}
                        onClick={() => runItem(onToggleToolbar)}
                      >
                        <span className="truncate">{showToolbar ? '✓ 显示左侧工具栏' : '显示左侧工具栏'}</span>
                      </button>
                    )}
                    {onToggleInspector && (
                      <button
                        role="menuitemcheckbox"
                        aria-checked={showInspector}
                        type="button"
                        className={dropdownItemCls}
                        onClick={() => runItem(onToggleInspector)}
                      >
                        <span className="truncate">{showInspector ? '✓ 显示右侧检查器' : '显示右侧检查器'}</span>
                      </button>
                    )}
                    <button
                      role="menuitemcheckbox"
                      aria-checked={showFilmstrip}
                      type="button"
                      className={dropdownItemCls}
                      onClick={() => runItem(onToggleFilmstrip)}
                    >
                      <span className="truncate">{showFilmstrip ? '✓ 显示底部胶片栏' : '显示底部胶片栏'}</span>
                    </button>
                    {onToggleZenMode && (
                      <button
                        role="menuitemcheckbox"
                        aria-checked={isZenMode}
                        type="button"
                        className={dropdownItemCls}
                        onClick={() => runItem(onToggleZenMode)}
                      >
                        <span className="truncate">{isZenMode ? '✓ 退出沉浸视图' : '沉浸视图（隐藏四周面板）'}</span>
                      </button>
                    )}
                    {onToggleFullscreen && (
                      <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onToggleFullscreen)}>
                        <span className="truncate">切换窗口全屏</span>
                        <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">F11</span>
                      </button>
                    )}
                    {onResetLayout && (
                      <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onResetLayout)}>
                        <span className="truncate">重置工作区面板布局</span>
                      </button>
                    )}
                  </div>
                )}

                {isOpen && id === 'help' && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="帮助菜单"
                    onKeyDown={handleMenuKeyDown}
                    className={dropdownPanelCls}
                  >
                    <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onOpenHelp)}>
                      <span className="truncate">快捷键与操作指南...</span>
                      <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">{sc(SHORTCUT_IDS.help)}</span>
                    </button>
                    {onResetLayout && (
                      <button role="menuitem" type="button" className={dropdownItemCls} onClick={() => runItem(onResetLayout)}>
                        <span className="truncate">重置工作区面板布局</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-white/[0.08]" />
                    <div className="px-3 py-1.5 text-[11px] text-[#8E96A4]">
                      LiteCanvas v1.1.4 · 纯本地非破坏性摄影工作台
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Zone 2: Current Project Title */}
      <div className="hidden lg:flex items-center justify-center gap-1.5 min-w-0 max-w-[220px]">
        {isDirty && (
          <span
            aria-label="未保存修改"
            title="当前文档尚未保存为 .lcp 项目（已开启本地实时暂存）"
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
          className="px-2 xl:px-2.5 py-1.5 text-xs font-medium text-[#C8CDD6] hover:text-white bg-[#20232A] hover:bg-[#2A2E37] rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title={`打开图片、RAW 或示例图库 (${sc(SHORTCUT_IDS.openModal)})`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">打开</span>
        </button>

        <div className="flex items-center border-x border-white/[0.08] px-1 gap-0.5">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="撤销"
            title={`撤销 (${sc(SHORTCUT_IDS.undo)})`}
            className="p-1.5 rounded-md text-[#C8CDD6] hover:text-white hover:bg-[#23262E] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="重做"
            title={`重做 (${sc('Mod+Y')})`}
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
            title="前后对比（快捷键 \\），右侧箭头可切换分屏与分割线模式"
            className={`pl-2 xl:pl-2.5 pr-1.5 py-1.5 text-xs font-medium rounded-l-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              compareActive
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-[#C8CDD6] hover:text-white bg-[#20232A] hover:bg-[#2A2E37]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{compareLabel}</span>
          </button>
          <button
            ref={(el) => {
              triggerRefs.current['compare'] = el;
            }}
            type="button"
            aria-label="选择对比模式"
            aria-haspopup="menu"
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
            <div
              ref={menuPanelRef}
              role="menu"
              aria-label="对比模式菜单"
              onKeyDown={handleMenuKeyDown}
              className="absolute right-0 top-full mt-1 min-w-[13rem] bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50"
            >
              <button
                role="menuitem"
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(() => onChangeCompareMode('off'))}
              >
                <span className="flex items-center gap-2">
                  {compareMode === 'off' ? '✓' : ' '} 关闭对比
                </span>
              </button>
              <button
                role="menuitem"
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
                role="menuitem"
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
                role="menuitem"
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
                role="menuitem"
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(onOpenCompareMode)}
              >
                <span className="flex items-center gap-2">
                  <Columns2 className="w-3.5 h-3.5 text-blue-400" />
                  多图比较与选片...
                </span>
                <span className="text-[10px] text-[#8E96A4] font-mono-tabular">
                  {sc(SHORTCUT_IDS.compareModal)}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Split Save Project / Workspace Button */}
        <div className="relative flex items-center">
          <button
            type="button"
            onClick={onSaveProject}
            className="pl-2 xl:pl-2.5 pr-1.5 py-1.5 text-xs font-medium text-[#E4E7EC] hover:text-white bg-[#23262F] hover:bg-[#2C303B] border border-white/[0.08] rounded-l-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title={`保存 .lcp 项目文件 (${sc(SHORTCUT_IDS.saveProject)})`}
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">保存项目</span>
            {isDirty && (
              <span
                aria-label="存在未保存更改"
                title="尚未保存为 .lcp 项目（已实时自动暂存）"
                className="w-1.5 h-1.5 rounded-full bg-amber-400 lg:hidden shrink-0"
              />
            )}
          </button>
          {onSaveWorkspace && (
            <button
              ref={(el) => {
                triggerRefs.current['save-menu'] = el;
              }}
              type="button"
              aria-label="选择保存方式"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'save-menu'}
              onClick={() => setOpenMenu(openMenu === 'save-menu' ? null : 'save-menu')}
              className="px-1.5 py-1.5 text-xs text-[#C8CDD6] hover:text-white bg-[#23262F] hover:bg-[#2C303B] border-y border-r border-white/[0.08] rounded-r-md transition-colors"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          )}

          {openMenu === 'save-menu' && onSaveWorkspace && (
            <div
              ref={menuPanelRef}
              role="menu"
              aria-label="保存选项"
              onKeyDown={handleMenuKeyDown}
              className="absolute right-0 top-full mt-1 min-w-[14.5rem] bg-[#1F2229] border border-white/[0.1] rounded-lg shadow-xl py-1 z-50"
            >
              <button
                role="menuitem"
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(onSaveProject)}
              >
                <span className="truncate">保存当前项目 (.lcp)</span>
                <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">
                  {sc(SHORTCUT_IDS.saveProject)}
                </span>
              </button>
              <button
                role="menuitem"
                type="button"
                className={dropdownItemCls}
                onClick={() => runItem(onSaveWorkspace)}
              >
                <span className="truncate">保存整个工作区 (.lcp)</span>
                <span className="text-[11px] text-[#8E96A4] font-mono-tabular shrink-0">
                  {sc(SHORTCUT_IDS.saveWorkspace)}
                </span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!hasAnyLayers}
          onClick={onOpenExport}
          className="px-2.5 xl:px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 disabled:pointer-events-none rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title={`导出为 JPEG / PNG / WebP / TIFF (${sc(SHORTCUT_IDS.exportImage)})`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>导出图片</span>
        </button>
      </div>
    </header>
  );
};

