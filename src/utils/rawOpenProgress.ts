export interface RawOpenProgressState {
  fileName: string;
  fileSizeBytes?: number;
  percent: number;
  stageLabel: string;
  detail?: string;
  batchIndex?: number;
  batchTotal?: number;
}

/**
 * Clamps progress to [0, 100] and enforces monotonic non-decreasing steps
 * within a single RAW decode session.
 */
export function clampRawProgressPercent(percent: number, minPrev = 0): number {
  if (!Number.isFinite(percent)) return Math.max(0, Math.min(100, Math.round(minPrev)));
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const prev = Math.max(0, Math.min(100, Math.round(minPrev)));
  return Math.max(prev, clamped);
}

/**
 * Advances asymptotic creep progress during blocking WASM / native decode calls
 * while strictly remaining below `ceiling`.
 */
export function advanceSmoothRawProgress(current: number, ceiling: number): number {
  const safeCeiling = Math.max(0, Math.min(99, Math.floor(ceiling)));
  const cur = Math.max(0, Math.min(safeCeiling, Math.round(current)));
  if (cur >= safeCeiling) return safeCeiling;
  const remaining = safeCeiling - cur;
  const step = Math.max(1, Math.round(remaining * 0.14));
  return Math.min(safeCeiling, cur + step);
}

export function formatRawProgressBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
