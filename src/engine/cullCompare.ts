import type { ColorLabel, CullFlag, PhotoCompareViewMode, PhotoRating } from '../types/editor';

export interface CompareCandidateMeta {
  id: string;
  title: string;
  width: number;
  height: number;
  rating: PhotoRating;
  cullFlag: CullFlag;
  colorLabel?: ColorLabel;
  dateTimeOriginal?: string;
  sharpnessScore?: number;
}

export interface CompareSelectionState {
  mode: PhotoCompareViewMode;
  slotAId: string;
  slotBId: string;
  multiIds: string[];
  activeFillTarget: 'A' | 'B';
  flickerSide: 'A' | 'B';
  multiSlotCount: 2 | 3 | 4;
}

export interface PaneViewportTransform {
  zoomMode: 'fit' | number; // 'fit' or explicit scale multiplier (e.g. 1.0 = 100%, 2.0 = 200%)
  normPanX: number; // pan offset normalized by viewport image span (-1.25 .. 1.25)
  normPanY: number; // pan offset normalized by viewport image span (-1.25 .. 1.25)
}

export type CompareFlagFilter = 'all' | 'pick' | 'active' | 'reject';
export type CompareSortMode = 'order' | 'rating' | 'sharpness' | 'captureTime';

export function clampZoom(zoom: number): number {
  return Math.max(0.1, Math.min(4, Number(zoom.toFixed(3))));
}

export function clampNormalizedPan(nx: number, ny: number): { nx: number; ny: number } {
  return {
    nx: Math.max(-1.25, Math.min(1.25, nx)),
    ny: Math.max(-1.25, Math.min(1.25, ny)),
  };
}

export function computeEffectivePaneScale(
  zoomMode: 'fit' | number,
  imgW: number,
  imgH: number,
  viewportW: number,
  viewportH: number,
  paddingPx = 36
): number {
  const safeW = Math.max(1, imgW);
  const safeH = Math.max(1, imgH);
  const availW = Math.max(80, viewportW - paddingPx);
  const availH = Math.max(80, viewportH - paddingPx);
  const fitScale = Math.min(availW / safeW, availH / safeH, 1.5);
  if (zoomMode === 'fit') {
    return Number(Math.max(0.05, fitScale).toFixed(4));
  }
  return clampZoom(zoomMode);
}

export function stepZoomFromWheel(
  currentScale: number,
  deltaY: number
): number {
  const factor = deltaY < 0 ? 1.12 : 0.89;
  return clampZoom(currentScale * factor);
}

export function applyPanDeltaToNormalized(
  currentNormX: number,
  currentNormY: number,
  dxPx: number,
  dyPx: number,
  displayedW: number,
  displayedH: number
): { nx: number; ny: number } {
  const refW = Math.max(160, displayedW);
  const refH = Math.max(160, displayedH);
  return clampNormalizedPan(
    currentNormX + dxPx / refW,
    currentNormY + dyPx / refH
  );
}

export function normalizedPanToPixels(
  normX: number,
  normY: number,
  displayedW: number,
  displayedH: number
): { x: number; y: number } {
  const refW = Math.max(160, displayedW);
  const refH = Math.max(160, displayedH);
  return {
    x: normX * refW,
    y: normY * refH,
  };
}

export function resolveInitialCompareSelection(
  candidateIds: string[],
  activeId: string,
  preselectedIds: string[] = []
): CompareSelectionState {
  const validPre = preselectedIds.filter((id) => candidateIds.includes(id));
  const pool = candidateIds;

  let slotAId = validPre[0] || (pool.includes(activeId) ? activeId : pool[0] ?? '');
  let slotBId =
    validPre[1] ||
    pool.find((id) => id !== slotAId) ||
    slotAId;

  const multiSeed =
    validPre.length >= 2
      ? validPre.slice(0, 4)
      : Array.from(new Set([slotAId, slotBId, ...pool])).filter(Boolean).slice(0, 4);

  const initialMode: PhotoCompareViewMode =
    validPre.length >= 3 ? 'multi-grid' : 'side-by-side';

  const multiSlotCount: 2 | 3 | 4 =
    multiSeed.length >= 4 ? 4 : multiSeed.length === 3 ? 3 : 2;

  return {
    mode: initialMode,
    slotAId,
    slotBId,
    multiIds: multiSeed,
    activeFillTarget: 'B',
    flickerSide: 'A',
    multiSlotCount,
  };
}

export function sanitizeCompareSelection(
  state: CompareSelectionState,
  candidateIds: string[]
): CompareSelectionState {
  if (candidateIds.length === 0) {
    return {
      ...state,
      slotAId: '',
      slotBId: '',
      multiIds: [],
    };
  }
  const slotAId = candidateIds.includes(state.slotAId)
    ? state.slotAId
    : candidateIds[0];
  const slotBId = candidateIds.includes(state.slotBId)
    ? state.slotBId
    : candidateIds.find((id) => id !== slotAId) ?? slotAId;

  const keptMulti = state.multiIds.filter((id) => candidateIds.includes(id));
  const paddedMulti = Array.from(
    new Set([...keptMulti, slotAId, slotBId, ...candidateIds])
  ).slice(0, Math.min(4, Math.max(state.multiSlotCount, keptMulti.length || 2)));

  return {
    ...state,
    slotAId,
    slotBId,
    multiIds: paddedMulti,
  };
}

export function swapCompareSlots(
  state: CompareSelectionState
): CompareSelectionState {
  return {
    ...state,
    slotAId: state.slotBId,
    slotBId: state.slotAId,
  };
}

export function assignCompareSlot(
  state: CompareSelectionState,
  slot: 'A' | 'B',
  docId: string
): CompareSelectionState {
  if (slot === 'A') {
    return { ...state, slotAId: docId };
  }
  return { ...state, slotBId: docId };
}

export function toggleMultiCompareCandidate(
  state: CompareSelectionState,
  docId: string
): CompareSelectionState {
  const exists = state.multiIds.includes(docId);
  if (exists) {
    if (state.multiIds.length <= 2) {
      return state;
    }
    const next = state.multiIds.filter((id) => id !== docId);
    const nextCount = (next.length >= 4 ? 4 : next.length === 3 ? 3 : 2) as 2 | 3 | 4;
    return {
      ...state,
      multiIds: next,
      multiSlotCount: nextCount,
    };
  }
  if (state.multiIds.length < 4) {
    const next = [...state.multiIds, docId];
    const nextCount = (next.length >= 4 ? 4 : next.length === 3 ? 3 : 2) as 2 | 3 | 4;
    return {
      ...state,
      multiIds: next,
      multiSlotCount: nextCount,
    };
  }
  // Replace last slot while preserving earlier pinned slots
  const next = [...state.multiIds.slice(0, 3), docId];
  return {
    ...state,
    multiIds: next,
    multiSlotCount: 4,
  };
}

export function stepFlickerSide(side: 'A' | 'B'): 'A' | 'B' {
  return side === 'A' ? 'B' : 'A';
}

export function summarizeCullCounts(
  items: ReadonlyArray<{ cullFlag?: CullFlag }>
): {
  total: number;
  picks: number;
  rejects: number;
  unflagged: number;
} {
  let picks = 0;
  let rejects = 0;
  let unflagged = 0;
  for (const item of items) {
    const flag = item.cullFlag ?? 'unflagged';
    if (flag === 'pick') picks++;
    else if (flag === 'reject') rejects++;
    else unflagged++;
  }
  return {
    total: items.length,
    picks,
    rejects,
    unflagged,
  };
}

export function filterAndSortCompareCandidates<T extends CompareCandidateMeta>(
  items: ReadonlyArray<T>,
  options: {
    flagFilter: CompareFlagFilter;
    minRating: PhotoRating;
    colorLabel?: ColorLabel | 'all';
    sortBy: CompareSortMode;
  }
): T[] {
  const filtered = items.filter((item) => {
    if (item.rating < options.minRating) return false;
    if (
      options.colorLabel &&
      options.colorLabel !== 'all' &&
      (item.colorLabel ?? 'none') !== options.colorLabel
    ) {
      return false;
    }
    const flag = item.cullFlag ?? 'unflagged';
    if (options.flagFilter === 'pick') return flag === 'pick';
    if (options.flagFilter === 'reject') return flag === 'reject';
    if (options.flagFilter === 'active') return flag !== 'reject';
    return true;
  });

  if (options.sortBy === 'order') {
    return filtered;
  }

  return [...filtered].sort((a, b) => {
    if (options.sortBy === 'rating') {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return (b.sharpnessScore ?? 0) - (a.sharpnessScore ?? 0);
    }
    if (options.sortBy === 'captureTime') {
      const ta = a.dateTimeOriginal || '';
      const tb = b.dateTimeOriginal || '';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.title.localeCompare(b.title, 'zh-CN');
    }
    // sortBy === 'sharpness'
    const sa = a.sharpnessScore ?? -1;
    const sb = b.sharpnessScore ?? -1;
    if (sb !== sa) return sb - sa;
    return b.rating - a.rating;
  });
}

/**
 * Deterministic traditional CV focus sharpness index (0..100 scale) using
 * Tenengrad Sobel gradient energy on luminance pixels. Non-AI.
 */
export function computeTenengradSharpnessScore(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  if (width < 3 || height < 3 || rgba.length < width * height * 4) {
    return 0;
  }
  let energySum = 0;
  let count = 0;
  const stepX = Math.max(1, Math.floor(width / 240));
  const stepY = Math.max(1, Math.floor(height / 180));

  const lumaAt = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };

  for (let y = 1; y < height - 1; y += stepY) {
    for (let x = 1; x < width - 1; x += stepX) {
      const center = lumaAt(x, y);
      const left = lumaAt(x - 1, y);
      const right = lumaAt(x + 1, y);
      const up = lumaAt(x, y - 1);
      const down = lumaAt(x, y + 1);
      const gx =
        -lumaAt(x - 1, y - 1) +
        lumaAt(x + 1, y - 1) -
        2 * left +
        2 * right -
        lumaAt(x - 1, y + 1) +
        lumaAt(x + 1, y + 1);
      const gy =
        -lumaAt(x - 1, y - 1) -
        2 * up -
        lumaAt(x + 1, y - 1) +
        lumaAt(x - 1, y + 1) +
        2 * down +
        lumaAt(x + 1, y + 1);
      const lap = Math.abs(4 * center - left - right - up - down) * 0.5;
      energySum += Math.sqrt(gx * gx + gy * gy) / 4 + lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const meanGrad = energySum / count;
  // Map typical photo gradient (0..55) into calibrated 0..100 score
  const normalized = (1 - Math.exp(-meanGrad / 16)) * 100;
  return Number(Math.max(0, Math.min(100, normalized)).toFixed(1));
}
