import { DEFAULT_ADJUSTMENTS } from './adjustments';
import { BUILTIN_FILM_PRESETS, isFilmLabNeutral } from './filmEngine';
import { isFourPointIdentity } from './geometryAndRetouch';
import { cloneLayers, cloneStackDocument } from './projectOps';
import type {
  Adjustments,
  AssetRecord,
  EditSnapshot,
  EditState,
  HistoryActionType,
  HistoryEntry,
  ImageLayer,
  ProjectState,
  SerializedEditSnapshot,
  SerializedHistoryEntry,
  SerializedHistoryState,
} from '../types/editor';

export const DEFAULT_MAX_HISTORY = 50;
export const MIN_MAX_HISTORY = 10;
export const MAX_MAX_HISTORY = 200;

let historySeq = 1;

function nextEntryId(): string {
  return `hist_${Date.now().toString(36)}_${(historySeq++).toString(36)}`;
}

/**
 * Clones only lightweight edit parameters (project metadata & layers),
 * keeping heavy binary/base64 image assets shared by reference (Copy-on-Write).
 */
export function cloneEditState(state: ProjectState | EditState): EditState {
  const selectedLayerId =
    'selectedLayerId' in state ? state.selectedLayerId : undefined;
  return {
    project: { ...state.project },
    layers: cloneLayers(state.layers),
    assets: state.assets,
    ...(state.stackDocument
      ? { stackDocument: cloneStackDocument(state.stackDocument) }
      : {}),
    ...(selectedLayerId !== undefined ? { selectedLayerId } : {}),
  };
}

export function toEditState(
  state: ProjectState,
  selectedLayerId?: string | null
): EditState {
  return {
    ...cloneEditState(state),
    selectedLayerId:
      selectedLayerId !== undefined
        ? selectedLayerId
        : state.layers[state.layers.length - 1]?.id ?? null,
  };
}

/**
 * Compares two EditStates structurally, ignoring volatile timestamps (`updatedAt`).
 */
export function areEditStatesEqual(
  a: ProjectState | EditState,
  b: ProjectState | EditState
): boolean {
  if (a === b) return true;
  if (
    a.project.width !== b.project.width ||
    a.project.height !== b.project.height ||
    a.project.dpi !== b.project.dpi ||
    a.project.background !== b.project.background ||
    a.project.name !== b.project.name ||
    (a.project.cullFlag ?? 'unflagged') !== (b.project.cullFlag ?? 'unflagged') ||
    (a.project.colorLabel ?? 'none') !== (b.project.colorLabel ?? 'none')
  ) {
    return false;
  }
  if (a.layers.length !== b.layers.length) return false;
  if (JSON.stringify(a.layers) !== JSON.stringify(b.layers)) return false;
  return (
    JSON.stringify(a.stackDocument ?? null) ===
    JSON.stringify(b.stackDocument ?? null)
  );
}

const ADJ_LABELS: Array<{ key: keyof Adjustments; label: string; unit?: string }> = [
  { key: 'exposure', label: '曝光', unit: 'EV' },
  { key: 'contrast', label: '对比度' },
  { key: 'highlights', label: '高光' },
  { key: 'shadows', label: '阴影' },
  { key: 'whites', label: '白色' },
  { key: 'blacks', label: '黑色' },
  { key: 'brightness', label: '亮度' },
  { key: 'temperature', label: '色温' },
  { key: 'tint', label: '色调' },
  { key: 'vibrance', label: '自然饱和度' },
  { key: 'saturation', label: '饱和度' },
  { key: 'clarity', label: '清晰度' },
  { key: 'texture', label: '纹理' },
  { key: 'dehaze', label: '去雾' },
  { key: 'sharpen', label: '锐化' },
  { key: 'denoiseLuma', label: '亮度降噪' },
  { key: 'denoiseColor', label: '色彩降噪' },
];

export function computeEditDeltaSummary(
  beforeState: EditState,
  afterState: EditState,
  actionType: HistoryActionType
): string | undefined {
  if (
    beforeState.project.width !== afterState.project.width ||
    beforeState.project.height !== afterState.project.height
  ) {
    return `${beforeState.project.width}×${beforeState.project.height} → ${afterState.project.width}×${afterState.project.height}`;
  }

  if (beforeState.layers.length !== afterState.layers.length) {
    return `图层数量 ${beforeState.layers.length} → ${afterState.layers.length}`;
  }

  const beforeImg = beforeState.layers.find((l): l is ImageLayer => l.type === 'image');
  const afterImg = afterState.layers.find((l): l is ImageLayer => l.type === 'image');

  if (beforeImg && afterImg && beforeImg.id === afterImg.id) {
    if (
      beforeImg.filter.presetId !== afterImg.filter.presetId ||
      beforeImg.filter.intensity !== afterImg.filter.intensity
    ) {
      if (!afterImg.filter.presetId) return '恢复原图无滤镜';
      return `强度 ${afterImg.filter.intensity}%`;
    }

    const diffs: string[] = [];
    for (const item of ADJ_LABELS) {
      const prevV = beforeImg.adjustments?.[item.key] ?? DEFAULT_ADJUSTMENTS[item.key];
      const nextV = afterImg.adjustments?.[item.key] ?? DEFAULT_ADJUSTMENTS[item.key];
      if (Math.abs(prevV - nextV) > 0.001) {
        const formatted =
          item.key === 'exposure'
            ? `${nextV >= 0 ? '+' : ''}${nextV.toFixed(2)} EV`
            : `${nextV > 0 ? '+' : ''}${Math.round(nextV)}`;
        diffs.push(`${item.label} ${formatted}`);
      }
    }
    if (diffs.length > 0) {
      return diffs.slice(0, 2).join(' · ') + (diffs.length > 2 ? ` 等${diffs.length}项` : '');
    }

    // Check geometry diffs
    const gPrev = beforeImg.geometry;
    const gNext = afterImg.geometry;
    if (gPrev || gNext) {
      const gDiffs: string[] = [];
      if (Math.abs((gPrev?.straighten ?? 0) - (gNext?.straighten ?? 0)) > 0.05) {
        const s = gNext?.straighten ?? 0;
        gDiffs.push(`水平 ${s >= 0 ? '+' : ''}${s.toFixed(1)}°`);
      }
      if ((gPrev?.vertical ?? 0) !== (gNext?.vertical ?? 0)) {
        gDiffs.push(`垂直透视 ${gNext?.vertical ?? 0}`);
      }
      if ((gPrev?.horizontal ?? 0) !== (gNext?.horizontal ?? 0)) {
        gDiffs.push(`水平透视 ${gNext?.horizontal ?? 0}`);
      }
      if ((gPrev?.distortion ?? 0) !== (gNext?.distortion ?? 0)) {
        gDiffs.push(`畸变 ${gNext?.distortion ?? 0}`);
      }
      if ((gPrev?.vignette ?? 0) !== (gNext?.vignette ?? 0)) {
        gDiffs.push(`暗角 ${gNext?.vignette ?? 0}`);
      }
      if ((gPrev?.chromaticAberration ?? 0) !== (gNext?.chromaticAberration ?? 0)) {
        gDiffs.push(`色差 ${gNext?.chromaticAberration ?? 0}`);
      }
      if (JSON.stringify(gPrev?.fourPoint ?? null) !== JSON.stringify(gNext?.fourPoint ?? null)) {
        gDiffs.push(isFourPointIdentity(gNext?.fourPoint) ? '重置四点透视' : '四点透视校正');
      }
      if ((gPrev?.autoCropCompensate ?? true) !== (gNext?.autoCropCompensate ?? true)) {
        gDiffs.push((gNext?.autoCropCompensate ?? true) ? '自动裁切补偿开' : '自动裁切补偿关');
      }
      if (gDiffs.length > 0) return gDiffs.slice(0, 2).join(' · ');
    }

    // Check retouching stroke count
    const rPrev = beforeImg.retouchStrokes?.length ?? 0;
    const rNext = afterImg.retouchStrokes?.length ?? 0;
    if (rPrev !== rNext) {
      return `修复笔触 共 ${rNext} 笔`;
    }

    // Check 3-way Color Grading diffs
    if (JSON.stringify(beforeImg.colorGrading ?? null) !== JSON.stringify(afterImg.colorGrading ?? null)) {
      const cg = afterImg.colorGrading;
      if (!cg) return '重置三向色彩分级';
      return `混合 ${cg.blending}% · 平衡 ${cg.balance > 0 ? '+' : ''}${cg.balance}`;
    }

    // Check Point Color diffs
    if (JSON.stringify(beforeImg.pointColors ?? []) !== JSON.stringify(afterImg.pointColors ?? [])) {
      const cnt = afterImg.pointColors?.length ?? 0;
      return cnt > 0 ? `点颜色 共 ${cnt} 组` : '清空点颜色';
    }

    // Check Film Lab diffs
    const fPrev = beforeImg.filmLab;
    const fNext = afterImg.filmLab;
    if (JSON.stringify(fPrev ?? null) !== JSON.stringify(fNext ?? null)) {
      if (isFilmLabNeutral(fNext)) {
        return fNext?.enabled === false ? '已关闭胶片实验室效果' : '恢复无胶片模拟';
      }
      if (
        (fPrev?.effects.bloom.intensity !== fNext?.effects.bloom.intensity ||
          fPrev?.effects.bloom.enabled !== fNext?.effects.bloom.enabled) &&
        fNext
      ) {
        return fNext.effects.bloom.enabled
          ? `高光弥散 ${fNext.effects.bloom.intensity}%`
          : '关闭高光弥散';
      }
      if (fPrev?.presetId !== fNext?.presetId && fNext?.presetId) {
        const found = BUILTIN_FILM_PRESETS.find((p) => p.id === fNext.presetId);
        return found ? `${found.eraLabel} · ${found.name} (${fNext.presetIntensity}%)` : `胶片强度 ${fNext.presetIntensity}%`;
      }
      if (fPrev?.presetIntensity !== fNext?.presetIntensity && fNext?.presetId) {
        return `风格强度 ${fNext.presetIntensity}%`;
      }
      if (fPrev?.seed !== fNext?.seed && fNext) {
        return `随机纹理种子 #${fNext.seed}`;
      }
      if (actionType === 'film_recipe') {
        return '应用胶片配方组合';
      }
      return '胶片质感参数调整';
    }
  }

  if (actionType === 'cull_flag_change' || (beforeState.project.cullFlag ?? 'unflagged') !== (afterState.project.cullFlag ?? 'unflagged')) {
    const flagMap = { pick: '精选 (Pick)', reject: '淘汰 (Reject)', unflagged: '未标记' } as const;
    return `选片旗标: ${flagMap[afterState.project.cullFlag ?? 'unflagged']}`;
  }
  if (actionType === 'color_label_change' || (beforeState.project.colorLabel ?? 'none') !== (afterState.project.colorLabel ?? 'none')) {
    const colorMap = {
      none: '无标签',
      red: '红色',
      yellow: '黄色',
      green: '绿色',
      blue: '蓝色',
      purple: '紫色',
    } as const;
    return `颜色标签: ${colorMap[afterState.project.colorLabel ?? 'none']}`;
  }
  if (actionType === 'rating_change' || (beforeImg?.rating ?? 0) !== (afterImg?.rating ?? 0)) {
    return `星级评定 ${beforeImg?.rating ?? 0}★ → ${afterImg?.rating ?? 0}★`;
  }
  if (actionType === 'rotate_canvas') return '画布旋转';
  if (actionType === 'flip_canvas') return '画布镜像';
  if (actionType === 'apply_snapshot') return '应用快照方案';
  if (
    actionType === 'stack_create' ||
    actionType === 'stack_align' ||
    actionType === 'stack_fuse' ||
    actionType === 'stack_update'
  ) {
    const stack = afterState.stackDocument;
    if (stack) {
      const modeNames = {
        focus: '景深合成',
        hdr: 'HDR 曝光融合',
        denoise: '降噪堆栈',
        blend: '像素叠加',
      };
      const used = stack.sourceFrames.filter((f) => f.included).length;
      return `${modeNames[stack.mode]} · ${used}/${stack.sourceFrames.length} 张`;
    }
    return '堆栈合成更新';
  }
  return undefined;
}

export interface HistoryTransaction {
  actionType: HistoryActionType;
  description: string;
  beforeState: EditState;
}

export interface HistorySnapshotView {
  entries: HistoryEntry[];
  currentIndex: number;
  maxHistory: number;
  revision: number;
}

/**
 * Photoshop-style Command + Lightweight State Snapshot HistoryManager.
 * - Never duplicates pixel assets across history steps.
 * - Supports transactions so continuous slider drags collapse into 1 entry.
 * - Supports non-destructive time travel (jumpTo, undo, redo) & branch truncation.
 */
export class HistoryManager {
  private _entries: HistoryEntry[] = [];
  private _currentIndex = -1;
  private _maxHistory: number;
  private _nextHistoryId = 1;
  private _revision = 0;
  private _activeTx: HistoryTransaction | null = null;

  constructor(
    initialState: ProjectState | EditState,
    initialLabel = '打开照片',
    options?: {
      actionType?: HistoryActionType;
      maxHistory?: number;
      selectedLayerId?: string | null;
    }
  ) {
    this._maxHistory = clampMaxHistory(options?.maxHistory ?? DEFAULT_MAX_HISTORY);
    const snap = toEditState(initialState, options?.selectedLayerId);
    const entry: HistoryEntry = {
      id: nextEntryId(),
      historyId: this._nextHistoryId++,
      actionType: options?.actionType ?? 'open_image',
      label: initialLabel,
      timestamp: Date.now(),
      beforeState: snap,
      afterState: snap,
      snapshot: snap,
    };
    this._entries = [entry];
    this._currentIndex = 0;
  }

  get entries(): readonly HistoryEntry[] {
    return this._entries;
  }

  get currentIndex(): number {
    return this._currentIndex;
  }

  get historyCount(): number {
    return this._entries.length;
  }

  get maxHistory(): number {
    return this._maxHistory;
  }

  get canUndo(): boolean {
    return this._currentIndex > 0;
  }

  get canRedo(): boolean {
    return this._currentIndex >= 0 && this._currentIndex < this._entries.length - 1;
  }

  get currentEntry(): HistoryEntry | null {
    return this._entries[this._currentIndex] ?? null;
  }

  get currentState(): EditState | null {
    return this.currentEntry ? cloneEditState(this.currentEntry.afterState) : null;
  }

  hasActiveTransaction(): boolean {
    return this._activeTx !== null;
  }

  getSnapshot(): HistorySnapshotView {
    return {
      entries: this._entries.slice(),
      currentIndex: this._currentIndex,
      maxHistory: this._maxHistory,
      revision: this._revision,
    };
  }

  /**
   * Begins an editing transaction (e.g., slider drag, curve point drag, brush stroke).
   * Multiple live preview updates can happen before `commitTransaction()` produces one entry.
   */
  beginTransaction(
    actionType: HistoryActionType,
    description: string,
    beforeState: ProjectState | EditState,
    selectedLayerId?: string | null
  ): void {
    // Do not overwrite an already-open transaction of the same kind during drag
    if (this._activeTx) return;
    this._activeTx = {
      actionType,
      description,
      beforeState: toEditState(beforeState, selectedLayerId),
    };
  }

  /**
   * Completes the open transaction and emits a single HistoryEntry if state changed.
   */
  commitTransaction(
    finalState: ProjectState | EditState,
    options?: {
      description?: string;
      actionType?: HistoryActionType;
      selectedLayerId?: string | null;
    }
  ): HistoryEntry | null {
    const tx = this._activeTx;
    this._activeTx = null;
    if (!tx) {
      return this.commit(
        options?.description ?? '编辑调整',
        finalState,
        options?.actionType ?? 'generic',
        options?.selectedLayerId
      );
    }

    const afterSnap = toEditState(finalState, options?.selectedLayerId ?? tx.beforeState.selectedLayerId);
    if (areEditStatesEqual(tx.beforeState, afterSnap)) {
      return null;
    }

    return this.appendEntry(
      options?.actionType ?? tx.actionType,
      options?.description ?? tx.description,
      tx.beforeState,
      afterSnap
    );
  }

  cancelTransaction(): EditState | null {
    const tx = this._activeTx;
    this._activeTx = null;
    return tx ? cloneEditState(tx.beforeState) : null;
  }

  /**
   * Records a completed atomic edit step. Truncates any future entries if currently
   * positioned at an earlier history index.
   */
  commit(
    description: string,
    newState: ProjectState | EditState,
    actionType: HistoryActionType = 'generic',
    selectedLayerId?: string | null
  ): HistoryEntry | null {
    this._activeTx = null;
    const prevEntry = this._entries[this._currentIndex];
    const beforeSnap = prevEntry
      ? prevEntry.afterState
      : toEditState(newState, selectedLayerId);
    const afterSnap = toEditState(
      newState,
      selectedLayerId !== undefined ? selectedLayerId : beforeSnap.selectedLayerId
    );

    if (prevEntry && areEditStatesEqual(beforeSnap, afterSnap)) {
      return null;
    }

    return this.appendEntry(actionType, description, beforeSnap, afterSnap);
  }

  private appendEntry(
    actionType: HistoryActionType,
    description: string,
    beforeState: EditState,
    afterState: EditState
  ): HistoryEntry {
    // Discard future unexecuted entries beyond current pointer
    const head = this._entries.slice(0, this._currentIndex + 1);
    const deltaSummary = computeEditDeltaSummary(beforeState, afterState, actionType);

    const entry: HistoryEntry = {
      id: nextEntryId(),
      historyId: this._nextHistoryId++,
      actionType,
      label: description,
      timestamp: Date.now(),
      beforeState,
      afterState,
      snapshot: afterState,
      deltaSummary,
    };

    const nextEntries = [...head, entry];
    this._entries = nextEntries;
    this._currentIndex = nextEntries.length - 1;
    this.enforceMaxLimit();
    this._revision++;
    return entry;
  }

  undo(): EditState | null {
    this._activeTx = null;
    if (!this.canUndo) return null;
    this._currentIndex -= 1;
    this._revision++;
    return cloneEditState(this._entries[this._currentIndex].afterState);
  }

  redo(): EditState | null {
    this._activeTx = null;
    if (!this.canRedo) return null;
    this._currentIndex += 1;
    this._revision++;
    return cloneEditState(this._entries[this._currentIndex].afterState);
  }

  jumpTo(historyIndex: number): EditState | null {
    this._activeTx = null;
    if (historyIndex < 0 || historyIndex >= this._entries.length) return null;
    if (historyIndex === this._currentIndex) {
      return cloneEditState(this._entries[this._currentIndex].afterState);
    }
    this._currentIndex = historyIndex;
    this._revision++;
    return cloneEditState(this._entries[historyIndex].afterState);
  }

  setMaxHistory(limit: number): void {
    const clamped = clampMaxHistory(limit);
    if (clamped === this._maxHistory) return;
    this._maxHistory = clamped;
    this.enforceMaxLimit();
    this._revision++;
  }

  private enforceMaxLimit(): void {
    if (this._entries.length <= this._maxHistory) return;
    const next = this._entries.slice();
    let idx = this._currentIndex;

    // Trim oldest entries first while preserving current index
    while (next.length > this._maxHistory && idx > 0) {
      next.shift();
      idx--;
    }
    // If still above limit (many future entries), trim from the tail
    while (next.length > this._maxHistory) {
      next.pop();
    }

    this._entries = next;
    this._currentIndex = Math.max(0, Math.min(idx, next.length - 1));
  }

  clear(baselineState?: ProjectState | EditState, label = '当前状态基线'): void {
    this._activeTx = null;
    const base = baselineState
      ? toEditState(baselineState)
      : this.currentState ?? {
          project: {
            version: '1.1',
            id: 'empty',
            name: '空白画布',
            width: 1920,
            height: 1080,
            dpi: 72,
            background: 'white',
            updatedAt: Date.now(),
          },
          layers: [],
          assets: {},
        };

    const entry: HistoryEntry = {
      id: nextEntryId(),
      historyId: this._nextHistoryId++,
      actionType: 'generic',
      label,
      timestamp: Date.now(),
      beforeState: base,
      afterState: base,
      snapshot: base,
    };
    this._entries = [entry];
    this._currentIndex = 0;
    this._revision++;
  }

  /**
   * Serializes history entries WITHOUT duplicating asset pixel data/dataUrls.
   */
  toSerialized(): SerializedHistoryState {
    const serializedEntries: SerializedHistoryEntry[] = this._entries.map((e) => ({
      id: e.id,
      historyId: e.historyId,
      actionType: e.actionType,
      label: e.label,
      timestamp: e.timestamp,
      beforeProject: { ...e.beforeState.project },
      beforeLayers: cloneLayers(e.beforeState.layers),
      beforeSelectedLayerId: e.beforeState.selectedLayerId ?? null,
      ...(e.beforeState.stackDocument
        ? {
            beforeStackDocument: cloneStackDocument(e.beforeState.stackDocument),
          }
        : {}),
      afterProject: { ...e.afterState.project },
      afterLayers: cloneLayers(e.afterState.layers),
      afterSelectedLayerId: e.afterState.selectedLayerId ?? null,
      ...(e.afterState.stackDocument
        ? {
            afterStackDocument: cloneStackDocument(e.afterState.stackDocument),
          }
        : {}),
      deltaSummary: e.deltaSummary,
    }));

    return {
      entries: serializedEntries,
      currentIndex: this._currentIndex,
      maxHistory: this._maxHistory,
    };
  }

  static fromSerialized(
    serialized: SerializedHistoryState,
    assets: Record<string, AssetRecord>
  ): HistoryManager | null {
    if (!serialized || !Array.isArray(serialized.entries) || serialized.entries.length === 0) {
      return null;
    }

    const restoredEntries: HistoryEntry[] = serialized.entries.map((se, i) => {
      const beforeState: EditState = {
        project: { ...se.beforeProject },
        layers: cloneLayers(se.beforeLayers),
        assets,
        selectedLayerId: se.beforeSelectedLayerId ?? null,
        ...(se.beforeStackDocument
          ? {
              stackDocument: cloneStackDocument(se.beforeStackDocument),
            }
          : {}),
      };
      const afterState: EditState = {
        project: { ...se.afterProject },
        layers: cloneLayers(se.afterLayers),
        assets,
        selectedLayerId: se.afterSelectedLayerId ?? null,
        ...(se.afterStackDocument
          ? {
              stackDocument: cloneStackDocument(se.afterStackDocument),
            }
          : {}),
      };
      return {
        id: se.id || nextEntryId(),
        historyId: typeof se.historyId === 'number' ? se.historyId : i + 1,
        actionType: se.actionType || 'generic',
        label: se.label || `步骤 ${i + 1}`,
        timestamp: typeof se.timestamp === 'number' ? se.timestamp : Date.now(),
        beforeState,
        afterState,
        snapshot: afterState,
        deltaSummary: se.deltaSummary,
      };
    });

    const mgr = Object.create(HistoryManager.prototype) as HistoryManager;
    mgr._entries = restoredEntries;
    mgr._maxHistory = clampMaxHistory(serialized.maxHistory ?? DEFAULT_MAX_HISTORY);
    mgr._currentIndex = Math.max(
      0,
      Math.min(serialized.currentIndex ?? restoredEntries.length - 1, restoredEntries.length - 1)
    );
    mgr._nextHistoryId =
      restoredEntries.reduce((maxId, e) => Math.max(maxId, e.historyId), 0) + 1;
    mgr._revision = 0;
    mgr._activeTx = null;
    mgr.enforceMaxLimit();
    return mgr;
  }
}

export function clampMaxHistory(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_MAX_HISTORY;
  return Math.max(MIN_MAX_HISTORY, Math.min(MAX_MAX_HISTORY, Math.round(val)));
}

export function isDocDirtyAtState(
  savedHistoryId: number | null,
  currentHistoryId: number | null,
  snapshotRevision: number,
  savedSnapshotRevision: number
): boolean {
  return currentHistoryId !== savedHistoryId || snapshotRevision !== savedSnapshotRevision;
}

export function hydrateSnapshots(
  serialized: SerializedEditSnapshot[] | undefined,
  assets: ProjectState['assets']
): EditSnapshot[] {
  if (!serialized || serialized.length === 0) return [];
  return serialized.map((s) => ({
    id: s.id,
    name: s.name,
    createdAt: s.createdAt,
    summary: s.summary,
    state: {
      project: s.project,
      layers: cloneLayers(s.layers),
      assets,
      selectedLayerId: s.selectedLayerId,
      ...(s.stackDocument
        ? { stackDocument: cloneStackDocument(s.stackDocument) }
        : {}),
    },
  }));
}

export function serializeSnapshots(snapshots: EditSnapshot[]): SerializedEditSnapshot[] {
  return snapshots.map((s) => ({
    id: s.id,
    name: s.name,
    createdAt: s.createdAt,
    summary: s.summary,
    project: { ...s.state.project },
    layers: cloneLayers(s.state.layers),
    selectedLayerId: s.state.selectedLayerId,
    ...(s.state.stackDocument
      ? { stackDocument: cloneStackDocument(s.state.stackDocument) }
      : {}),
  }));
}

