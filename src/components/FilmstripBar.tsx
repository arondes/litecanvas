import React, { useEffect, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderPlus,
  Layers,
  Square,
  Star,
} from 'lucide-react';
import type { PhotoRating } from '../types/editor';

export interface FilmstripItem {
  id: string;
  title: string;
  thumbnailSrc: string;
  rating: PhotoRating;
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
  onPrev: () => void;
  onNext: () => void;
  onOpenFiles: () => void;
  onBatchExport: () => void;
  onCreateStack: (targetIds: string[]) => void;
}

export const FilmstripBar: React.FC<FilmstripBarProps> = ({
  items,
  activeId,
  selectedIds,
  onSelectItem,
  onToggleSelectId,
  onClearSelectedIds,
  onSetRating,
  onPrev,
  onNext,
  onOpenFiles,
  onBatchExport,
  onCreateStack,
}) => {
  const [minRating, setMinRating] = useState<0 | 3 | 4 | 5>(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    itemId: string;
  } | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [contextMenu]);

  const filtered = items.filter((item) => item.rating >= minRating);

  const handleLaunchStack = () => {
    const ids = selectedIds.length >= 2 ? selectedIds : [];
    onCreateStack(ids);
  };

  return (
    <section
      aria-label="照片胶片缩略图栏"
      className="h-[92px] bg-[#14161B] border-t border-white/[0.08] px-2.5 py-1.5 flex items-center gap-2.5 select-none shrink-0 z-20 relative"
    >
      {/* Left Navigation + Rating Filter + Batch / Stack Controls */}
      <div className="flex flex-col justify-between h-full shrink-0 pr-2 border-r border-white/[0.08]">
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
              {selectedIds.length >= 2
                ? `堆栈(${selectedIds.length})`
                : '堆栈合成'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <select
            aria-label="按星级筛选照片"
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value) as 0 | 3 | 4 | 5)}
            className="bg-[#1B1E25] border border-white/[0.1] rounded px-1.5 py-0.5 text-[10px] text-[#D0D5DD] focus:outline-none"
          >
            <option value={0}>全部 ({items.length})</option>
            <option value={3}>3★ 及以上</option>
            <option value={4}>4★ 及以上</option>
            <option value={5}>仅 5★</option>
          </select>

          <button
            type="button"
            onClick={onBatchExport}
            aria-label="批量导出当前照片集"
            title="批量导出已打开的照片"
            className="px-1.5 py-0.5 rounded bg-blue-600/20 border border-blue-500/40 hover:bg-blue-600/35 text-[10px] text-blue-200 flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            <span>批量导出</span>
          </button>
        </div>
      </div>

      {/* Scrollable Thumbnail Strip */}
      <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full py-0.5">
        {filtered.length === 0 ? (
          <div className="text-[11px] text-[#7D8594] px-3">
            当前星级筛选下暂无照片，请调整筛选条件或为照片添加星级评分。
          </div>
        ) : (
          filtered.map((item) => {
            const active = item.id === activeId;
            const isChecked = selectedIds.includes(item.id);
            return (
              <div
                key={item.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({
                    x: Math.min(window.innerWidth - 210, e.clientX),
                    y: Math.max(12, e.clientY - 96),
                    itemId: item.id,
                  });
                }}
                className={`h-full w-[142px] rounded-lg border p-1 flex flex-col justify-between transition-colors shrink-0 relative ${
                  isChecked
                    ? 'bg-emerald-600/15 border-emerald-500/70 text-white'
                    : active
                      ? 'bg-blue-600/15 border-blue-500 text-white'
                      : 'bg-[#191C22] border-white/[0.08] text-[#B5BBC6] hover:border-white/25'
                }`}
              >
                <div className="relative flex-1 w-full rounded overflow-hidden bg-black/50 group">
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
                    className="w-full h-full block"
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
                    title="勾选加入堆栈合成 (或按住 Ctrl 点击)"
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

                  {item.isDirty && (
                    <span
                      title="有未保存修改"
                      className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400 shadow"
                    />
                  )}
                </div>

                <div className="flex items-center justify-between gap-1 pt-1">
                  <span className="text-[10px] truncate min-w-0" title={item.title}>
                    {item.title}
                  </span>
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
            );
          })
        )}
      </div>

      {/* Custom Filmstrip Right-click Context Menu */}
      {contextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-52 bg-[#1F2229] border border-white/[0.12] rounded-lg shadow-2xl py-1 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              const targetIds =
                selectedIds.length >= 2
                  ? selectedIds
                  : Array.from(new Set([activeId, contextMenu.itemId]));
              setContextMenu(null);
              onCreateStack(targetIds.length >= 2 ? targetIds : items.map((i) => i.id));
            }}
            className="w-full px-3 py-1.5 text-left text-[#E4E7EC] hover:bg-blue-600 hover:text-white flex items-center gap-2"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {selectedIds.length >= 2
                ? `使用所选 ${selectedIds.length} 张照片创建堆栈`
                : '使用所选照片创建堆栈'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleSelectId(contextMenu.itemId);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#D0D5DD] hover:bg-[#2A2E38]"
          >
            {selectedIds.includes(contextMenu.itemId)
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
