import React, { useState } from 'react';
import { Bookmark, Camera, Check, Clock, Edit3, Plus, Trash2 } from 'lucide-react';
import type { EditSnapshot } from '../types/editor';

interface SnapshotsTabProps {
  snapshots: EditSnapshot[];
  onCreateSnapshot: (name: string) => void;
  onApplySnapshot: (id: string) => void;
  onRenameSnapshot: (id: string, name: string) => void;
  onDeleteSnapshot: (id: string) => void;
}

export const SnapshotsTab: React.FC<SnapshotsTabProps> = ({
  snapshots,
  onCreateSnapshot,
  onApplySnapshot,
  onRenameSnapshot,
  onDeleteSnapshot,
}) => {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newName.trim() || `方案 ${snapshots.length + 1}`;
    onCreateSnapshot(label);
    setNewName('');
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-[#E4E7EC]">编辑快照</span>
          <span className="text-[11px] font-mono-tabular text-[#8E96A4]">
            ({snapshots.length})
          </span>
        </div>
      </div>

      {/* Create New Snapshot Form */}
      <form
        onSubmit={handleSubmit}
        className="p-3 border-b border-white/[0.08] bg-[#14161A] space-y-2 shrink-0"
      >
        <div className="flex gap-1.5">
          <input
            type="text"
            aria-label="快照名称"
            placeholder="例如：暗调电影风格 / 自然明亮"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="flex-1 min-w-0 bg-[#121418] border border-white/[0.1] focus:border-blue-500 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none"
          />
          <button
            type="submit"
            aria-label="保存当前为快照"
            className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>创建快照</span>
          </button>
        </div>
        <p className="text-[10px] text-[#7D8594] leading-snug">
          快照用于保存当前照片的调色、曲线、HSL 与几何方案，方便随时切换对比多种风格。
        </p>
      </form>

      {/* Snapshots List */}
      <div
        role="list"
        aria-label="编辑快照列表"
        className="flex-1 overflow-y-auto studio-scroll p-2.5 space-y-2"
      >
        {snapshots.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2">
            <Bookmark className="w-6 h-6 text-[#4D5463] mx-auto" />
            <div className="text-xs text-[#9BA3B0]">暂无保存的编辑快照</div>
            <div className="text-[11px] text-[#6E7684] leading-relaxed">
              调整出满意风格后点击上方「创建快照」，即可为同一张照片保存版本 A、B、C 进行对比。
            </div>
          </div>
        ) : (
          snapshots.map((snap) => {
            const timeStr = new Date(snap.createdAt).toLocaleTimeString('zh-CN', {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            const isRenaming = editingId === snap.id;

            return (
              <div
                key={snap.id}
                role="listitem"
                className="rounded-lg border border-white/[0.08] bg-[#1C1F26] p-2.5 space-y-1.5 hover:border-blue-500/40 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  {isRenaming ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (editingText.trim()) {
                          onRenameSnapshot(snap.id, editingText.trim());
                        }
                        setEditingId(null);
                      }}
                      className="flex-1 flex items-center gap-1"
                    >
                      <input
                        type="text"
                        value={editingText}
                        autoFocus
                        onChange={(e) => setEditingText(e.target.value)}
                        onBlur={() => {
                          if (editingText.trim()) {
                            onRenameSnapshot(snap.id, editingText.trim());
                          }
                          setEditingId(null);
                        }}
                        className="flex-1 bg-[#121418] border border-blue-500 rounded px-2 py-0.5 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="确认重命名快照"
                        className="p-1 rounded bg-blue-600 text-white"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onApplySnapshot(snap.id)}
                      className="flex-1 min-w-0 text-left flex items-center gap-1.5 group"
                      title="点击恢复到此快照状态"
                    >
                      <Bookmark className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span className="text-xs font-semibold text-[#E4E7EC] group-hover:text-blue-300 truncate">
                        {snap.name}
                      </span>
                    </button>
                  )}

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] font-mono-tabular text-[#7D8594] flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5 opacity-60" />
                      {timeStr}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(snap.id);
                        setEditingText(snap.name);
                      }}
                      aria-label={`重命名快照 ${snap.name}`}
                      className="p-1 rounded text-[#8E96A4] hover:text-white hover:bg-white/10"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSnapshot(snap.id)}
                      aria-label={`删除快照 ${snap.name}`}
                      className="p-1 rounded text-[#8E96A4] hover:text-red-300 hover:bg-red-500/15"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-tabular text-[#9BA3B0] truncate">
                    {snap.summary}
                  </span>
                  <button
                    type="button"
                    onClick={() => onApplySnapshot(snap.id)}
                    className="px-2 py-0.5 rounded bg-[#262A35] hover:bg-blue-600 text-[11px] text-[#D0D5DD] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    恢复此方案
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
