import React from 'react';
import { ChevronLeft, ChevronRight, Plus, Star, X } from 'lucide-react';
import type { PhotoRating } from '../types/editor';

export interface DocumentTabItem {
  id: string;
  title: string;
  isDirty: boolean;
  rating: PhotoRating;
  width: number;
  height: number;
}

interface DocumentTabsBarProps {
  tabs: DocumentTabItem[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onPrevPhoto: () => void;
  onNextPhoto: () => void;
  onOpenNewPhoto: () => void;
}

export const DocumentTabsBar: React.FC<DocumentTabsBarProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onPrevPhoto,
  onNextPhoto,
  onOpenNewPhoto,
}) => {
  const activeIndex = tabs.findIndex((t) => t.id === activeTabId);
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const handleTabListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (tabs.length <= 1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (Math.max(0, activeIndex) + 1) % tabs.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (Math.max(0, activeIndex) - 1 + tabs.length) % tabs.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = tabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = tabs[nextIdx];
      if (targetTab) {
        onSelectTab(targetTab.id);
        tabRefs.current[targetTab.id]?.focus();
      }
    }
  };

  return (
    <div
      aria-label="文档标签栏"
      className="h-8 bg-[#13151A] border-b border-white/[0.08] px-2 flex items-center justify-between gap-2 select-none shrink-0 z-20"
    >
      <div
        role="tablist"
        aria-label="已打开照片标签页"
        onKeyDown={handleTabListKeyDown}
        className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto studio-scroll"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="presentation"
              className={`group flex items-center rounded-md border text-xs transition-colors shrink-0 max-w-[200px] ${
                active
                  ? 'bg-[#222630] border-white/[0.14] text-white'
                  : 'bg-transparent border-transparent text-[#8E96A4] hover:text-[#D0D5DD] hover:bg-[#1B1E25]'
              }`}
            >
              <button
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelectTab(tab.id)}
                title={`${tab.title} (${tab.width}×${tab.height})${tab.isDirty ? ' · 未保存修改' : ''}`}
                className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 min-w-0 text-left whitespace-nowrap focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-400 rounded-l-md"
              >
                {tab.isDirty && (
                  <span
                    aria-label="未保存修改"
                    title="未保存修改"
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  />
                )}
                <span className="truncate text-[11px] font-medium max-w-[125px]">
                  {tab.title}
                </span>
                {tab.rating > 0 && (
                  <span className="text-[10px] font-mono-tabular text-amber-300 flex items-center gap-0.5 shrink-0">
                    <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                    {tab.rating}
                  </span>
                )}
              </button>

              <button
                type="button"
                tabIndex={active ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                aria-label={`关闭 ${tab.title}`}
                title={`关闭 ${tab.title}`}
                className="p-1 mr-0.5 rounded text-[#7D8594] hover:text-white hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onOpenNewPhoto}
          aria-label="在新标签页打开照片"
          title="打开照片到新标签页"
          className="p-1 rounded-md text-[#8E96A4] hover:text-white hover:bg-[#1E2128] transition-colors shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick Prev / Next Photo Navigation */}
      <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-white/[0.08]">
        <span className="text-[10px] font-mono-tabular text-[#7D8594] hidden sm:inline mr-1">
          {activeIndex + 1}/{tabs.length}
        </span>
        <button
          type="button"
          disabled={tabs.length <= 1}
          onClick={onPrevPhoto}
          aria-label="上一张照片"
          title="上一张照片 (Alt+←)"
          className="p-1 rounded text-[#A0A8B5] hover:text-white hover:bg-[#23262F] disabled:opacity-35 disabled:pointer-events-none transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={tabs.length <= 1}
          onClick={onNextPhoto}
          aria-label="下一张照片"
          title="下一张照片 (Alt+→)"
          className="p-1 rounded text-[#A0A8B5] hover:text-white hover:bg-[#23262F] disabled:opacity-35 disabled:pointer-events-none transition-colors"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
