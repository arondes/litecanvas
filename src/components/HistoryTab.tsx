import React from 'react';
import { History, RotateCcw } from 'lucide-react';
import type { HistoryEntry } from '../types/editor';

interface HistoryTabProps {
  entries: HistoryEntry[];
  currentIndex: number;
  onJumpToIndex: (index: number) => void;
}

export const HistoryTab: React.FC<HistoryTabProps> = ({
  entries,
  currentIndex,
  onJumpToIndex,
}) => {
  return (
    <div className="flex flex-col h-full">
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-[#D0D5DD] flex items-center gap-1.5">
          <History className="w-3.5 h-3.5 text-blue-400" />
          编辑步骤记录
        </span>
        <span className="text-[11px] font-mono-tabular text-[#8E96A4]">
          {currentIndex + 1} / {entries.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll p-2 space-y-1">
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
              onClick={() => onJumpToIndex(idx)}
              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                isCurrent
                  ? 'bg-blue-600/20 border border-blue-500/60 text-white'
                  : isFuture
                    ? 'bg-[#17191E] border border-transparent text-[#6E7684] hover:text-[#B5BBC6] hover:bg-[#1F2229]'
                    : 'bg-[#1D2027] border border-white/[0.05] text-[#D0D5DD] hover:bg-[#242832]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono-tabular text-[10px] w-5 text-[#7D8594]">
                  #{idx + 1}
                </span>
                <span className="text-xs truncate">{entry.label}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono-tabular text-[10px] text-[#7D8594]">
                  {timeStr}
                </span>
                {isCurrent && <RotateCcw className="w-3 h-3 text-blue-400" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
