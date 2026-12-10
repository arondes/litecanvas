import React from 'react';
import {
  CheckCircle2,
  Clock,
  History,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { HistoryEntry } from '../types/editor';

interface HistoryTabProps {
  entries: HistoryEntry[];
  currentIndex: number;
  maxHistory: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onJumpToIndex: (index: number) => void;
  onChangeMaxHistory: (limit: number) => void;
  onClearHistory: () => void;
}

const MAX_HISTORY_OPTIONS = [20, 50, 100, 200];

export const HistoryTab: React.FC<HistoryTabProps> = ({
  entries,
  currentIndex,
  maxHistory,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onJumpToIndex,
  onChangeMaxHistory,
  onClearHistory,
}) => {
  const futureCount = Math.max(0, entries.length - 1 - currentIndex);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <History className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-[#E4E7EC]">历史记录</span>
          <span className="text-[11px] font-mono-tabular text-[#8E96A4]">
            ({currentIndex + 1}/{entries.length})
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="撤销上一步 (Ctrl+Z)"
            aria-label="历史面板撤销"
            className="p-1 rounded bg-[#22252E] hover:bg-[#2B303C] disabled:opacity-35 disabled:pointer-events-none text-[#D0D5DD]"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="重做下一步 (Ctrl+Y)"
            aria-label="历史面板重做"
            className="p-1 rounded bg-[#22252E] hover:bg-[#2B303C] disabled:opacity-35 disabled:pointer-events-none text-[#D0D5DD]"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={entries.length <= 1}
            onClick={onClearHistory}
            title="清空历史记录（保留当前画面为基线）"
            aria-label="清空历史记录"
            className="p-1 rounded bg-[#22252E] hover:bg-red-500/20 hover:text-red-300 disabled:opacity-35 disabled:pointer-events-none text-[#9BA3B0]"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Config Bar */}
      <div className="px-3.5 py-2 bg-[#14161A] border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
        <label
          htmlFor="history-max-limit"
          className="text-[11px] text-[#8E96A4] whitespace-nowrap"
        >
          最大记录数
        </label>
        <div className="flex items-center gap-2">
          <select
            id="history-max-limit"
            aria-label="最大历史记录数量"
            value={maxHistory}
            onChange={(e) => onChangeMaxHistory(Number(e.target.value))}
            className="bg-[#1D2027] border border-white/[0.1] rounded px-2 py-0.5 text-[11px] font-mono-tabular text-[#E4E7EC] focus:outline-none focus:border-blue-500"
          >
            {MAX_HISTORY_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt} 步
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Future branch warning when stepped back */}
      {futureCount > 0 && (
        <div
          role="status"
          className="px-3.5 py-1.5 bg-amber-500/10 border-b border-amber-500/25 text-[11px] text-amber-200/90 shrink-0"
        >
          当前处于历史回溯状态，继续编辑将清除后续 {futureCount} 条未执行记录。
        </div>
      )}

      {/* Chronological Timeline List */}
      <div
        role="list"
        aria-label="编辑历史记录列表"
        className="flex-1 overflow-y-auto studio-scroll p-2 space-y-1"
      >
        {entries.map((entry, idx) => {
          const isCurrent = idx === currentIndex;
          const isFuture = idx > currentIndex;
          const timeStr = new Date(entry.timestamp).toLocaleTimeString('zh-CN', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });

          return (
            <button
              key={entry.id}
              type="button"
              role="listitem"
              aria-current={isCurrent ? 'step' : undefined}
              onClick={() => onJumpToIndex(idx)}
              className={`w-full px-2.5 py-2 rounded-lg text-left transition-colors border ${
                isCurrent
                  ? 'bg-blue-600/20 border-blue-500/65 text-white shadow-sm'
                  : isFuture
                    ? 'bg-[#15171C] border-dashed border-white/[0.06] text-[#6E7684] opacity-70 hover:opacity-100 hover:text-[#B5BBC6] hover:bg-[#1C1F26]'
                    : 'bg-[#1D2027] border-white/[0.06] text-[#D0D5DD] hover:bg-[#242832] hover:border-white/[0.12]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isCurrent
                        ? 'bg-blue-400 ring-2 ring-blue-400/30'
                        : isFuture
                          ? 'border border-[#6E7684] bg-transparent'
                          : 'bg-[#7D8594]'
                    }`}
                  />
                  <span
                    className={`text-xs font-medium truncate ${
                      isFuture ? 'line-through decoration-white/20' : ''
                    }`}
                  >
                    {entry.label}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isCurrent && (
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/25 border border-blue-400/40 text-[10px] font-medium text-blue-200 flex items-center gap-0.5">
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      <span>当前状态</span>
                    </span>
                  )}
                  {isFuture && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[10px] text-[#8E96A4]">
                      未执行
                    </span>
                  )}
                  <span className="font-mono-tabular text-[10px] text-[#7D8594] flex items-center gap-0.5">
                    <Clock className="w-2.5 h-2.5 opacity-60" />
                    {timeStr}
                  </span>
                </div>
              </div>

              {entry.deltaSummary && (
                <div
                  className={`mt-1 pl-4 text-[10px] font-mono-tabular truncate ${
                    isCurrent
                      ? 'text-blue-200/80'
                      : isFuture
                        ? 'text-[#6E7684]'
                        : 'text-[#8E96A4]'
                  }`}
                >
                  {entry.deltaSummary}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Footer Shortcut Hint */}
      <div className="px-3.5 py-2 border-t border-white/[0.06] bg-[#14161A] text-[10px] text-[#7D8594] flex items-center justify-between shrink-0">
        <span>点击任意节点直达该状态</span>
        <span className="font-mono-tabular">Ctrl+Z 撤销 · Ctrl+Y 重做</span>
      </div>
    </div>
  );
};
