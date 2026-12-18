import React from 'react';
import { Loader2, X } from 'lucide-react';
import {
  formatRawProgressBytes,
  type RawOpenProgressState,
} from '../utils/rawOpenProgress';

interface RawOpenProgressModalProps {
  progress: RawOpenProgressState;
  onCancel: () => void;
}

export const RawOpenProgressModal: React.FC<RawOpenProgressModalProps> = ({
  progress,
  onCancel,
}) => {
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
  const sizeLabel = formatRawProgressBytes(progress.fileSizeBytes);
  const batchLabel =
    progress.batchTotal && progress.batchTotal > 1 && progress.batchIndex
      ? `(${progress.batchIndex} / ${progress.batchTotal})`
      : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="raw-open-progress-title"
      data-testid="raw-open-progress-modal"
    >
      <div className="w-full max-w-md rounded-lg bg-[#181A20] border border-white/[0.12] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
            <h2
              id="raw-open-progress-title"
              className="text-xs font-semibold text-[#F2F4F8] truncate"
            >
              正在显影 RAW 原片 {batchLabel}
            </h2>
          </div>
          <span
            className="font-mono-tabular text-xs font-semibold text-blue-300 shrink-0"
            data-testid="raw-open-progress-percent"
          >
            {pct}%
          </span>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span
              className="text-[#E4E7EC] font-medium truncate"
              title={progress.fileName}
            >
              {progress.fileName}
            </span>
            {sizeLabel && (
              <span className="font-mono-tabular text-[#8E96A4] shrink-0">
                {sizeLabel}
              </span>
            )}
          </div>

          <div
            role="progressbar"
            aria-label="RAW 显影进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="w-full h-2 rounded-full bg-[#101216] border border-white/[0.08] overflow-hidden"
          >
            <div
              className="h-full bg-gradient-to-r from-blue-500 to-cyan-400 transition-all duration-150 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <p
              className="text-[11px] text-[#9BA3B0] truncate"
              title={progress.stageLabel}
              data-testid="raw-open-progress-stage"
            >
              {progress.stageLabel}
            </p>
            <button
              type="button"
              onClick={onCancel}
              className="px-2.5 py-1 rounded bg-[#242833] hover:bg-[#2E3442] border border-white/[0.1] text-[11px] text-[#D0D5DD] hover:text-white flex items-center gap-1 shrink-0 transition-colors"
            >
              <X className="w-3 h-3" />
              <span>取消打开</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
