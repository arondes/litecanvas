import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Columns2,
  CopyCheck,
  Download,
  FolderOpen,
  FolderPlus,
  Grid3x3,
  Layers,
  LayoutGrid,
  Square,
  Star,
  X,
} from 'lucide-react';
import { COLOR_LABEL_META, extractCaptureDateGroupKey } from '../engine/contactSheet';
import { parseExifTimestampMs } from '../engine/photoStats';
import type { ColorLabel, CullFlag, PhotoRating } from '../types/editor';

export interface FilmstripItem {
  id: string;
  title: string;
  thumbnailSrc: string;
  rating: PhotoRating;
  cullFlag?: CullFlag;
  colorLabel?: ColorLabel;
  dateTimeOriginal?: string;
  isDirty: boolean;
  width: number;
  height: number;
}

interface FilmstripBarProps {
  items: FilmstripItem[];
  activeId: string;
  selectedIds: string[];
  onSelectItem: (id: string) => void;
  onToggleSelectId: (id: string) => void;
  onClearSelectedIds: () => void;
  onSetRating: (id: string, rating: PhotoRating) => void;
  onSetCullFlag: (id: string, flag: CullFlag) => void;
  onSetColorLabel: (id: string, label: ColorLabel) => void;
  onPrev: () => void;
  onNext: () => void;
  onOpenFiles: () => void;
  onBatchExport: () => void;
  onBatchApplyEdits?: (targetIds: string[]) => void;
  onCreateStack: (targetIds: string[]) => void;
  onOpenCompare: (targetIds: string[]) => void;
  onOpenContactSheet: () => void;
  onOpenLayoutStudio: () => void;
  onOpenPhotoStats: () => void;
  onOpenLibraryBrowser?: () => void;
}

const COLOR_LABEL_ORDER: ColorLabel[] = ['red', 'yellow', 'green', 'blue', 'purple', 'none'];

export const FilmstripBar: React.FC<FilmstripBarProps> = ({
  items,
  activeId,
  selectedIds,
  onSelectItem,
  onToggleSelectId,
  onClearSelectedIds,
  onSetRating,
  onSetCullFlag,
  onSetColorLabel,
  onPrev,
  onNext,
  onOpenFiles,
  onBatchExport,
  onBatchApplyEdits,
  onCreateStack,
  onOpenCompare,
  onOpenContactSheet,
  onOpenLayoutStudio,
  onOpenPhotoStats,
  onOpenLibraryBrowser,
}) => {
  const [minRating, setMinRating] = useState<0 | 3 | 4 | 5>(0);
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [cullFilter, setCullFilter] = useState<'all' | 'active' | 'pick' | 'reject'>('all');
  const [groupByTime, setGroupByTime] = useState(false);
  const [colorPopoverItemId, setColorPopoverItemId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    itemId: string;
  } | null>(null);

  useEffect(() => {
    if (!contextMenu && !colorPopoverItemId) return;
    const close = () => {
      setContextMenu(null);
      setColorPopoverItemId(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [contextMenu, colorPopoverItemId]);

  const filtered = useMemo(() => {
    const base = items.filter((item) => {
      if (item.rating < minRating) return false;
      if (colorFilter !== 'all' && (item.colorLabel ?? 'none') !== colorFilter) {
        return false;
      }
      const flag = item.cullFlag ?? 'unflagged';
      if (cullFilter === 'pick') return flag === 'pick';
      if (cullFilter === 'reject') return flag === 'reject';
      if (cullFilter === 'active') return flag !== 'reject';
      return true;
    });

    if (!groupByTime) return base;

    return [...base].sort((a, b) => {
      const ta = parseExifTimestampMs(a.dateTimeOriginal) ?? Number.MAX_SAFE_INTEGER;
      const tb = parseExifTimestampMs(b.dateTimeOriginal) ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.title.localeCompare(b.title, 'zh-CN');
    });
  }, [items, minRating, colorFilter, cullFilter, groupByTime]);

  const handleLaunchStack = () => {
    const ids = selectedIds.length >= 2 ? selectedIds : [];
    onCreateStack(ids);
  };

  const contextItem = contextMenu
    ? items.find((i) => i.id === contextMenu.itemId) ?? null
    : null;

  return (
    <section
      aria-label="照片胶片缩略图栏"
      className="h-[106px] bg-[#14161B] border-t border-white/[0.08] px-2.5 py-1.5 flex items-center gap-2.5 select-none shrink-0 z-20 relative"
    >
      {/* Left Navigation + Culling Filters + Workspace Launches */}
      <div className="flex flex-col justify-between h-full shrink-0 pr-2.5 border-r border-white/[0.08] gap-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={items.length <= 1}
            onClick={onPrev}
            aria-label="胶片栏上一张"
            title="上一张"
            className="p-1 rounded bg-[#1F222A] hover:bg-[#2A2E38] disabled:opacity-35 text-[#D0D5DD]"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={items.length <= 1}
            onClick={onNext}
            aria-label="胶片栏下一张"
            title="下一张"
            className="p-1 rounded bg-[#1F222A] hover:bg-[#2A2E38] disabled:opacity-35 text-[#D0D5DD]"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenFiles}
            aria-label="批量打开照片"
            title="导入多张照片到工作区"
            className="px-1.5 py-1 rounded bg-[#1F222A] hover:bg-[#2A2E38] text-[10px] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <FolderPlus className="w-3 h-3" />
            <span>导入</span>
          </button>
          <button
            type="button"
            onClick={handleLaunchStack}
            aria-label="创建堆栈合成"
            title={
              selectedIds.length >= 2
                ? `使用已选的 ${selectedIds.length} 张照片进入 Stack Studio`
                : '打开 Stack Studio 自动堆栈与合成工作台'
            }
            className="px-1.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/35 text-[10px] text-emerald-200 flex items-center gap-1 whitespace-nowrap"
          >
            <Layers className="w-3 h-3" />
            <span>
              {selectedIds.length >= 2 ? `堆栈(${selectedIds.length})` : '堆栈'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenCompare(selectedIds)}
            aria-label="打开照片比较与选片模式"
            title={
              selectedIds.length >= 2
                ? `比较已勾选的 ${selectedIds.length} 张照片 (Shift+C)`
                : '打开多图比较与选片模式：并排/分割/闪烁/同步放大选片 (Shift+C)'
            }
            className="px-1.5 py-1 rounded bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/35 text-[10px] text-amber-200 flex items-center gap-1 whitespace-nowrap"
          >
            <Columns2 className="w-3 h-3" />
            <span>
              {selectedIds.length >= 2
                ? `比较(${selectedIds.length})`
                : '比较选片'}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenContactSheet}
            aria-label="打开联系表与照片索引"
            title="生成摄影联系表与索引页 (支持 JPEG / PNG / 多页 PDF · Shift+G)"
            className="px-1.5 py-1 rounded bg-[#1F222A] hover:bg-[#2A2E38] border border-white/[0.1] text-[10px] text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
          >
            <Grid3x3 className="w-3 h-3 text-blue-400" />
            <span>联系表</span>
          </button>
          <button
            type="button"
            onClick={onOpenLayoutStudio}
            aria-label="打开摄影排版与拼图工坊"
            title="创建双联画 / 三联画 / 作品集 / 白边 / 胶片接触印拼图 (Shift+L)"
            className="px-1.5 py-1 rounded bg-[#1F222A] hover:bg-[#2A2E38] border border-white/[0.1] text-[10px] text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
          >
            <LayoutGrid className="w-3 h-3 text-amber-300" />
            <span>排版拼图</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <select
            aria-label="按星级筛选照片"
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value) as 0 | 3 | 4 | 5)}
            className="bg-[#1B1E25] border border-white/[0.1] rounded px-1 py-0.5 text-[10px] text-[#D0D5DD] focus:outline-none"
          >
            <option value={0}>全部 ({items.length})</option>
            <option value={3}>3★+</option>
            <option value={4}>4★+</option>
            <option value={5}>仅5★</option>
          </select>

          <select
            aria-label="按颜色标签筛选照片"
            value={colorFilter}
            onChange={(e) => setColorFilter(e.target.value as ColorLabel | 'all')}
            className="bg-[#1B1E25] border border-white/[0.1] rounded px-1 py-0.5 text-[10px] text-[#D0D5DD] focus:outline-none"
          >
            <option value="all">全部色标</option>
            <option value="red">红标</option>
            <option value="yellow">黄标</option>
            <option value="green">绿标</option>
            <option value="blue">蓝标</option>
            <option value="purple">紫标</option>
          </select>

          <select
            aria-label="按精选或拒绝标记筛选"
            value={cullFilter}
            onChange={(e) =>
              setCullFilter(e.target.value as 'all' | 'active' | 'pick' | 'reject')
            }
            className="bg-[#1B1E25] border border-white/[0.1] rounded px-1 py-0.5 text-[10px] text-[#D0D5DD] focus:outline-none"
          >
            <option value="all">全部状态</option>
            <option value="active">隐藏拒绝</option>
            <option value="pick">仅精选</option>
            <option value="reject">已拒绝</option>
          </select>

          <button
            type="button"
            onClick={() => setGroupByTime((v) => !v)}
            aria-pressed={groupByTime}
            aria-label="按拍摄时间分组"
            title="按拍摄日期顺序分组显示照片"
            className={`px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1 whitespace-nowrap transition-colors ${
              groupByTime
                ? 'bg-blue-600/25 border-blue-500/60 text-blue-200'
                : 'bg-[#1F222A] hover:bg-[#2A2E38] border-white/[0.1] text-[#C8CDD6]'
            }`}
          >
            <Calendar className="w-3 h-3" />
            <span>按时间</span>
          </button>

          <button
            type="button"
            onClick={onOpenPhotoStats}
            aria-label="打开摄影统计与参数分布"
            title="查看焦段、光圈、ISO、快门与镜头比例统计 (Shift+I)"
            className="px-1.5 py-0.5 rounded bg-[#1F222A] hover:bg-[#2A2E38] border border-white/[0.1] text-[10px] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
          >
            <BarChart3 className="w-3 h-3 text-blue-400" />
            <span>拍摄统计</span>
          </button>

          {onOpenLibraryBrowser && (
            <button
              type="button"
              onClick={onOpenLibraryBrowser}
              aria-label="打开 DAM Lite 照片库"
              title="打开 DAM Lite 照片库与智能收藏夹 (Shift+D)"
              className="px-1.5 py-0.5 rounded bg-[#1F222A] hover:bg-[#2A2E38] border border-white/[0.1] text-[10px] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
            >
              <FolderOpen className="w-3 h-3 text-emerald-400" />
              <span>照片库</span>
            </button>
          )}

          {onBatchApplyEdits && (
            <button
              type="button"
              disabled={items.length <= 1}
              onClick={() => onBatchApplyEdits(selectedIds)}
              aria-label="批量同步调色参数"
              title={
                selectedIds.length >= 1
                  ? `将当前调色参数批量套用到已选的 ${selectedIds.length} 张照片`
                  : '将当前调色参数批量同步到工作区其余照片'
              }
              className="px-1.5 py-0.5 rounded bg-violet-600/20 border border-violet-500/40 hover:bg-violet-600/35 disabled:opacity-40 text-[10px] text-violet-200 flex items-center gap-1 whitespace-nowrap"
            >
              <CopyCheck className="w-3 h-3" />
              <span>
                {selectedIds.length >= 1
                  ? `同步调色(${selectedIds.length})`
                  : '同步调色'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onBatchExport}
            aria-label="批量导出当前照片集"
            title="批量导出已打开的照片"
            className="px-1.5 py-0.5 rounded bg-blue-600/20 border border-blue-500/40 hover:bg-blue-600/35 text-[10px] text-blue-200 flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            <span>导出</span>
          </button>
        </div>
      </div>

      {/* Scrollable Thumbnail Strip */}
      <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full py-0.5">
        {filtered.length === 0 ? (
          <div className="text-[11px] text-[#7D8594] px-3">
            当前星级 / 色标 / 选片筛选下暂无照片，请调整筛选条件。
          </div>
        ) : (
          filtered.map((item, idx) => {
            const active = item.id === activeId;
            const isChecked = selectedIds.includes(item.id);
            const label = item.colorLabel ?? 'none';
            const labelHex = COLOR_LABEL_META[label].hex;
            const prevGroup =
              groupByTime && idx > 0
                ? extractCaptureDateGroupKey(filtered[idx - 1].dateTimeOriginal)
                : null;
            const curGroup = groupByTime
              ? extractCaptureDateGroupKey(item.dateTimeOriginal)
              : null;
            const showDateHeader = groupByTime && curGroup !== prevGroup;

            return (
              <React.Fragment key={item.id}>
                {showDateHeader && curGroup && (
                  <div
                    data-testid="filmstrip-date-group"
                    className="h-full px-2 border-l border-white/[0.12] bg-[#101216] rounded-l flex flex-col justify-center shrink-0"
                  >
                    <span className="text-[10px] font-mono-tabular font-semibold text-amber-300 whitespace-nowrap">
                      {curGroup}
                    </span>
                    <span className="text-[9px] text-[#7D8594] whitespace-nowrap">
                      拍摄组
                    </span>
                  </div>
                )}

                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setColorPopoverItemId(null);
                    setContextMenu({
                      x: Math.min(window.innerWidth - 230, e.clientX),
                      y: Math.max(12, e.clientY - 220),
                      itemId: item.id,
                    });
                  }}
                  className={`h-full w-[148px] rounded-lg border p-1 flex flex-col justify-between transition-colors shrink-0 relative ${
                    isChecked
                      ? 'bg-emerald-600/15 border-emerald-500/70 text-white'
                      : active
                        ? 'bg-blue-600/15 border-blue-500 text-white'
                        : 'bg-[#191C22] border-white/[0.08] text-[#B5BBC6] hover:border-white/25'
                  } ${item.cullFlag === 'reject' ? 'opacity-55' : ''}`}
                >
                  <div className="relative flex-1 min-h-0 w-full rounded bg-black/50 group">
                    <button
                      type="button"
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) {
                          onToggleSelectId(item.id);
                        } else {
                          onSelectItem(item.id);
                        }
                      }}
                      aria-label={`切换到 ${item.title}`}
                      className="w-full h-full min-h-0 block rounded overflow-hidden"
                    >
                      {item.thumbnailSrc ? (
                        <img
                          src={item.thumbnailSrc}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] text-[#7D8594]">
                          画布
                        </div>
                      )}
                    </button>

                    {/* Multi-select checkbox overlay */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelectId(item.id);
                      }}
                      aria-label={`多选 ${item.title}`}
                      title="勾选加入堆栈或比较 (或按住 Ctrl 点击)"
                      className={`absolute top-1 left-1 p-0.5 rounded bg-black/65 transition-opacity ${
                        isChecked
                          ? 'opacity-100 text-emerald-400'
                          : 'opacity-0 group-hover:opacity-90 text-white/80 hover:text-white'
                      }`}
                    >
                      {isChecked ? (
                        <CheckSquare className="w-3.5 h-3.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {/* Quick Pick / Reject toggle on bottom-left */}
                    <div className="absolute bottom-1 left-1 flex items-center gap-0.5">
                      {item.cullFlag === 'pick' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetCullFlag(item.id, 'unflagged');
                          }}
                          title="已标精选（点击取消）"
                          aria-label={`${item.title} 已标精选`}
                          className="p-0.5 rounded bg-emerald-600/90 text-white shadow"
                        >
                          <Check className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {item.cullFlag === 'reject' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetCullFlag(item.id, 'unflagged');
                          }}
                          title="已标拒绝（点击取消）"
                          aria-label={`${item.title} 已标拒绝`}
                          className="p-0.5 rounded bg-rose-600/90 text-white shadow"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {(!item.cullFlag || item.cullFlag === 'unflagged') && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetCullFlag(item.id, 'reject');
                          }}
                          title="标记为拒绝"
                          aria-label={`标记 ${item.title} 为拒绝`}
                          className="p-0.5 rounded bg-black/65 text-white/75 hover:bg-rose-600 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>

                    {/* Color Label Swatch Button (top-right) */}
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColorPopoverItemId((cur) =>
                          cur === item.id ? null : item.id
                        );
                      }}
                      aria-label={`${item.title} 颜色标签 (${COLOR_LABEL_META[label].label})`}
                      title={`颜色标签: ${COLOR_LABEL_META[label].label}（点击切换）`}
                      className={`absolute top-1 right-1 w-3.5 h-3.5 rounded-full border transition-all ${
                        label === 'none'
                          ? 'border-white/60 bg-black/60 opacity-0 group-hover:opacity-100'
                          : 'border-white/90 opacity-100 shadow'
                      }`}
                      style={
                        label !== 'none' ? { backgroundColor: labelHex } : undefined
                      }
                    />

                    {/* Inline Quick Color Label Popover */}
                    {colorPopoverItemId === item.id && (
                      <div
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute top-5 right-1 z-30 bg-[#1B1E26] border border-white/15 rounded-md p-1.5 flex items-center gap-1 shadow-xl"
                      >
                        {COLOR_LABEL_ORDER.map((col) => (
                          <button
                            key={col}
                            type="button"
                            onClick={() => {
                              onSetColorLabel(item.id, col);
                              setColorPopoverItemId(null);
                            }}
                            aria-label={`设为${COLOR_LABEL_META[col].label}`}
                            title={COLOR_LABEL_META[col].label}
                            className={`w-3.5 h-3.5 rounded-full border ${
                              col === label ? 'ring-1 ring-white scale-110' : ''
                            } ${
                              col === 'none'
                                ? 'border-white/40 bg-transparent'
                                : 'border-white/40'
                            }`}
                            style={
                              col !== 'none'
                                ? { backgroundColor: COLOR_LABEL_META[col].hex }
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    )}

                    {item.isDirty && (
                      <span
                        title="有未保存修改"
                        className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400 shadow"
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1">
                    <div className="flex items-center gap-1 min-w-0">
                      {label !== 'none' && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: labelHex }}
                        />
                      )}
                      <span
                        className={`text-[10px] truncate min-w-0 ${
                          item.cullFlag === 'reject' ? 'line-through text-[#7D8594]' : ''
                        }`}
                        title={item.title}
                      >
                        {item.title}
                      </span>
                    </div>
                    <div
                      className="flex items-center shrink-0"
                      role="group"
                      aria-label={`${item.title} 评级`}
                    >
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetRating(
                              item.id,
                              (item.rating === star ? 0 : star) as PhotoRating
                            );
                          }}
                          aria-label={`评为 ${star} 星`}
                          className="p-0.2 hover:scale-110 transition-transform"
                        >
                          <Star
                            className={`w-2.5 h-2.5 ${
                              star <= item.rating
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-[#687082] hover:text-[#A0A8B5]'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      {/* Custom Filmstrip Right-click Context Menu */}
      {contextMenu && contextItem && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 bg-[#1F2229] border border-white/[0.12] rounded-lg shadow-2xl py-1 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              onSetCullFlag(
                contextItem.id,
                contextItem.cullFlag === 'pick' ? 'unflagged' : 'pick'
              );
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-emerald-600 hover:text-white flex items-center justify-between"
          >
            <span>{contextItem.cullFlag === 'pick' ? '✓ 精选保留' : '标记为精选'}</span>
            <span className="text-[10px] opacity-75">Pick</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSetCullFlag(
                contextItem.id,
                contextItem.cullFlag === 'reject' ? 'unflagged' : 'reject'
              );
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-rose-600 hover:text-white flex items-center justify-between"
          >
            <span>{contextItem.cullFlag === 'reject' ? '✓ 已标记拒绝' : '标记为拒绝 (淘汰)'}</span>
            <span className="text-[10px] opacity-75">Reject</span>
          </button>

          <div className="px-3 py-1.5 border-y border-white/[0.08] flex items-center justify-between">
            <span className="text-[11px] text-[#9BA3B0]">颜色标签</span>
            <div className="flex items-center gap-1.5">
              {COLOR_LABEL_ORDER.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => {
                    onSetColorLabel(contextItem.id, col);
                    setContextMenu(null);
                  }}
                  aria-label={`颜色标签 ${COLOR_LABEL_META[col].label}`}
                  title={COLOR_LABEL_META[col].label}
                  className={`w-3.5 h-3.5 rounded-full border ${
                    (contextItem.colorLabel ?? 'none') === col
                      ? 'ring-2 ring-white scale-110'
                      : 'border-white/35'
                  }`}
                  style={
                    col !== 'none'
                      ? { backgroundColor: COLOR_LABEL_META[col].hex }
                      : undefined
                  }
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const targetIds =
                selectedIds.length >= 2
                  ? selectedIds
                  : Array.from(new Set([activeId, contextItem.id]));
              setContextMenu(null);
              onOpenCompare(targetIds);
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-amber-600 hover:text-white flex items-center gap-2"
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>加入照片比较与选片</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              onOpenContactSheet();
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-blue-600 hover:text-white flex items-center gap-2"
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            <span>生成联系表索引...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              onOpenLayoutStudio();
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-blue-600 hover:text-white flex items-center gap-2"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>用所选照片做双联/三联排版...</span>
          </button>
          {onBatchApplyEdits && items.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const targetIds =
                  selectedIds.length >= 1 ? selectedIds : [contextItem.id];
                setContextMenu(null);
                onBatchApplyEdits(targetIds);
              }}
              className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-violet-600 hover:text-white flex items-center gap-2"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              <span>
                {selectedIds.length >= 1
                  ? `同步当前调色到所选 (${selectedIds.length})`
                  : '同步当前调色到此照片'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const targetIds =
                selectedIds.length >= 2
                  ? selectedIds
                  : Array.from(new Set([activeId, contextItem.id]));
              setContextMenu(null);
              onCreateStack(targetIds.length >= 2 ? targetIds : items.map((i) => i.id));
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-blue-600 hover:text-white flex items-center gap-2"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {selectedIds.length >= 2
                ? `使用所选 ${selectedIds.length} 张创建堆栈`
                : '使用所选照片创建堆栈'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleSelectId(contextItem.id);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#D0D5DD] hover:bg-[#2A2E38]"
          >
            {selectedIds.includes(contextItem.id)
              ? '取消多选此照片'
              : '勾选此照片加入多选'}
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onClearSelectedIds();
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-[#9BA3B0] hover:bg-[#2A2E38]"
            >
              清空多选 ({selectedIds.length})
            </button>
          )}
        </div>
      )}
    </section>
  );
};
