import type {
  FilmRecipe,
  FilterPreset,
  ProjectState,
  RecentFileEntry,
  SamplePhoto,
  SerializedEditSnapshot,
  SerializedHistoryState,
} from '../types/editor';
import {
  bitmapToSmallDataUrl,
  getRegisteredRawBitmap,
  getRegisteredRawThumbnail,
  isRawBitmapUri,
} from './rawBitmapCache';

export const SAMPLE_PHOTOS: SamplePhoto[] = [
  {
    id: 'sample_fjord',
    title: '北欧峡湾日落',
    subtitle: '1920 × 1080 · 风景调色',
    src: './src/assets/images/sample_landscape_fjord_1796824162409.jpg',
    width: 1920,
    height: 1080,
    exif: {
      fileName: 'nordic_fjord_sunset.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 2_840_120,
      width: 1920,
      height: 1080,
      bitDepth: 8,
      colorProfile: 'sRGB IEC61966-2.1',
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
      dateTimeOriginal: '2026:10:14 17:42:09',
      iso: 100,
      aperture: 'f/8.0',
      shutterSpeed: '1/125s',
      focalLength: '28 mm',
      focalLengthIn35mm: '28 mm',
      exposureBias: '-0.3 EV',
      gps: {
        latitude: 62.1018,
        longitude: 7.1142,
        altitudeMeters: 42,
        formatted: '62.1018° N, 7.1142° E',
      },
      rawParams: {
        exposureProgram: '光圈优先 (A/Av)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '手动白平衡',
        colorSpace: 'sRGB',
      },
    },
  },
  {
    id: 'sample_portrait',
    title: '窗边自然人像',
    subtitle: '1080 × 1440 · 人像修图',
    src: './src/assets/images/sample_portrait_studio_1796824164191.jpg',
    width: 1080,
    height: 1440,
    exif: {
      fileName: 'window_portrait_natural.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 2_195_440,
      width: 1080,
      height: 1440,
      bitDepth: 8,
      colorProfile: 'sRGB IEC61966-2.1',
      cameraMake: 'Sony',
      cameraModel: 'ILCE-7M4',
      lensModel: 'FE 50mm F1.2 GM',
      dateTimeOriginal: '2026:11:02 10:18:33',
      iso: 200,
      aperture: 'f/1.8',
      shutterSpeed: '1/320s',
      focalLength: '50 mm',
      focalLengthIn35mm: '50 mm',
      exposureBias: '+0.3 EV',
      rawParams: {
        exposureProgram: '光圈优先 (A/Av)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '自动白平衡',
        colorSpace: 'sRGB',
      },
    },
  },
  {
    id: 'sample_coffee',
    title: '石材静物手冲',
    subtitle: '1200 × 1200 · 静物合成',
    src: './src/assets/images/sample_still_coffee_1796824162295.jpg',
    width: 1200,
    height: 1200,
    exif: {
      fileName: 'travertine_espresso_still.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 1_960_300,
      width: 1200,
      height: 1200,
      bitDepth: 8,
      colorProfile: 'sRGB IEC61966-2.1',
      cameraMake: 'Fujifilm',
      cameraModel: 'X-T5',
      lensModel: 'XF35mmF1.4 R',
      dateTimeOriginal: '2026:11:19 09:05:12',
      iso: 160,
      aperture: 'f/4.0',
      shutterSpeed: '1/160s',
      focalLength: '35 mm',
      focalLengthIn35mm: '53 mm',
      exposureBias: '0.0 EV',
      gps: {
        latitude: 35.662,
        longitude: 139.7038,
        altitudeMeters: 28,
        formatted: '35.6620° N, 139.7038° E',
      },
      rawParams: {
        exposureProgram: '手动曝光 (M)',
        meteringMode: '点测光',
        whiteBalanceMode: '自动白平衡',
        colorSpace: 'sRGB',
      },
    },
  },
];

const DB_NAME = 'litecanvas_storage';
const STORE_NAME = 'autosave';
const AUTOSAVE_KEY = 'current_project';
const AUTOSAVE_STAGING_KEY = 'current_project_staging';
const CUSTOM_PRESETS_KEY = 'litecanvas_custom_presets_v1';
const CUSTOM_FILM_RECIPES_KEY = 'litecanvas_film_recipes_v1';
const RECENT_FILES_KEY = 'litecanvas_recent_files_v1';
const PHOTO_CATALOG_KEY = 'litecanvas_photo_exif_catalog_v1';
const MAX_HISTORY_KEY = 'litecanvas_max_history_v1';
const SESSION_DIRTY_KEY = 'litecanvas_session_dirty_v1';

export interface AutosaveDocBundle {
  docId?: string;
  revision?: string;
  state: ProjectState;
  history?: SerializedHistoryState;
  snapshots?: SerializedEditSnapshot[];
  selectedLayerId?: string | null;
  selectedMaskId?: string | null;
  isDirty?: boolean;
  thumbnailSrc?: string;
  nonPortableAssetNames?: string[];
}

export interface AutosaveBundle {
  state: ProjectState;
  history?: SerializedHistoryState;
  snapshots?: SerializedEditSnapshot[];
  docs?: AutosaveDocBundle[];
  activeDocIndex?: number;
  savedAt?: number;
  projectName?: string;
}

const MAX_INLINE_AUTOSAVE_BLOB_BYTES = 20 * 1024 * 1024;
const MAX_AUTOSAVE_WORKSPACE_BYTES = 48 * 1024 * 1024;
const blobToDataUrlCache = new Map<string, string>();
const serializedDocMemo = new Map<
  string,
  { revision: string; doc: AutosaveDocBundle }
>();
let lastWorkspaceSaveSignature = '';

export function collectNonPortableAssetNames(state: ProjectState): string[] {
  const names: string[] = [];
  for (const asset of Object.values(state.assets || {})) {
    if (
      asset &&
      typeof asset.src === 'string' &&
      (asset.src.startsWith('blob:') || isRawBitmapUri(asset.src))
    ) {
      names.push(asset.name || asset.id);
    }
  }
  return names;
}

let latestAutosaveGeneration = 0;
let autosaveWriteQueue: Promise<void> = Promise.resolve();
const serializedLengthMemo = new WeakMap<object, number>();

function estimateJsonByteLength(obj: unknown): number {
  if (!obj || typeof obj !== 'object') return 0;
  const cached = serializedLengthMemo.get(obj);
  if (cached !== undefined) return cached;
  const len = JSON.stringify(obj).length;
  serializedLengthMemo.set(obj, len);
  return len;
}

export function resetAutosaveIncrementalState(): void {
  serializedDocMemo.clear();
  lastWorkspaceSaveSignature = '';
}

async function blobUrlToDataUrl(url: string): Promise<string> {
  if (!url.startsWith('blob:')) return url;
  const cached = blobToDataUrlCache.get(url);
  if (cached) return cached;
  const res = await fetch(url);
  const blob = await res.blob();
  if (blob.size > MAX_INLINE_AUTOSAVE_BLOB_BYTES) {
    // Skip inline base64 serialization for massive decoded RAW buffers to protect IndexedDB quota
    return url;
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || url));
    reader.onerror = () => reject(new Error('无法读取本地图像数据'));
    reader.readAsDataURL(blob);
  });
  if (blobToDataUrlCache.size >= 16) {
    const oldest = blobToDataUrlCache.keys().next().value;
    if (oldest !== undefined) blobToDataUrlCache.delete(oldest);
  }
  blobToDataUrlCache.set(url, dataUrl);
  return dataUrl;
}

export async function ensureProjectAssetsSerializable(
  state: ProjectState
): Promise<ProjectState> {
  const entries = Object.entries(state.assets);
  const needsConvert = entries.some(([, asset]) => asset.src?.startsWith('blob:'));
  if (!needsConvert) return state;

  const nextAssets: ProjectState['assets'] = { ...state.assets };
  await Promise.all(
    entries.map(async ([id, asset]) => {
      if (asset.src?.startsWith('blob:')) {
        try {
          const dataUrl = await blobUrlToDataUrl(asset.src);
          nextAssets[id] = { ...asset, src: dataUrl };
        } catch {
          // Keep existing reference if blob already revoked
        }
      }
    })
  );
  return { ...state, assets: nextAssets };
}

function estimateAssetSrcBytes(state: ProjectState): number {
  let bytes = 0;
  for (const asset of Object.values(state.assets || {})) {
    if (typeof asset?.src === 'string') {
      bytes += asset.src.length;
    }
  }
  return bytes;
}

export function compactAutosaveDocsForBudget(
  docs: AutosaveDocBundle[],
  activeDocIndex: number,
  maxBytes = MAX_AUTOSAVE_WORKSPACE_BYTES
): AutosaveDocBundle[] {
  if (docs.length === 0) return docs;
  const estimateDoc = (d: AutosaveDocBundle) =>
    estimateAssetSrcBytes(d.state) +
    (d.history ? estimateJsonByteLength(d.history) : 0) +
    (d.snapshots ? estimateJsonByteLength(d.snapshots) : 0) +
    (d.thumbnailSrc?.length ?? 0);

  let total = docs.reduce((s, d) => s + estimateDoc(d), 0);
  if (total <= maxBytes) return docs;

  // Step 1: Drop thumbnails & non-active tab history/snapshots first
  let compacted = docs.map((d, idx) => {
    if (idx === activeDocIndex) return d;
    return {
      ...d,
      history: undefined,
      snapshots: undefined,
      thumbnailSrc: '',
    };
  });
  total = compacted.reduce((s, d) => s + estimateDoc(d), 0);
  if (total <= maxBytes) return compacted;

  // Step 2: Strip active tab snapshots/excess history if still above budget
  compacted = compacted.map((d, idx) =>
    idx === activeDocIndex ? { ...d, snapshots: undefined, thumbnailSrc: '' } : d
  );
  total = compacted.reduce((s, d) => s + estimateDoc(d), 0);
  if (total <= maxBytes) return compacted;

  // Step 3: Trim inactive tabs that exceed budget while preserving the active tab
  const activeOnly = compacted[activeDocIndex];
  let running = activeOnly ? estimateDoc(activeOnly) : 0;
  return compacted.filter((d, idx) => {
    if (idx === activeDocIndex) return true;
    const sz = estimateDoc(d);
    if (running + sz <= maxBytes) {
      running += sz;
      return true;
    }
    return false;
  });
}

const THUMB_MAX_CONCURRENCY = 2;
let activeThumbnailJobs = 0;
const thumbnailWaiters: Array<() => void> = [];

function acquireThumbnailSlot(): Promise<void> {
  if (activeThumbnailJobs < THUMB_MAX_CONCURRENCY) {
    activeThumbnailJobs += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    thumbnailWaiters.push(() => {
      activeThumbnailJobs += 1;
      resolve();
    });
  });
}

function releaseThumbnailSlot(): void {
  activeThumbnailJobs = Math.max(0, activeThumbnailJobs - 1);
  const next = thumbnailWaiters.shift();
  if (next) {
    setTimeout(next, 0);
  }
}

export async function createSmallThumbnailDataUrl(
  src: string,
  maxDim = 160
): Promise<string> {
  if (!src || src.startsWith('./') || src.startsWith('/assets/')) return src;
  if (isRawBitmapUri(src)) {
    if (maxDim <= 180) {
      const cachedThumb = getRegisteredRawThumbnail(src);
      if (cachedThumb) return cachedThumb;
    }
    const bm = getRegisteredRawBitmap(src);
    return bm ? bitmapToSmallDataUrl(bm, maxDim, 0.78) : '';
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  await acquireThumbnailSlot();
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('thumb fail'));
      el.src = src;
    });
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return '';
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return '';
  } finally {
    releaseThumbnailSlot();
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeAutosavePayload(payload: AutosaveBundle): Promise<void> {
  const db = await openDb();
  try {
    // Step 1: Write temporary staging entry
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(payload, AUTOSAVE_STAGING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    // Step 2: Atomically replace active key and remove staging
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload, AUTOSAVE_KEY);
      store.delete(AUTOSAVE_STAGING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Atomic staged autosave for single active document (kept for compatibility).
 */
export async function saveAutosaveProject(
  state: ProjectState,
  history?: SerializedHistoryState,
  snapshots?: SerializedEditSnapshot[]
): Promise<void> {
  try {
    const safeState = await ensureProjectAssetsSerializable(state);
    const payload: AutosaveBundle = {
      state: safeState,
      ...(history ? { history } : {}),
      ...(snapshots && snapshots.length > 0 ? { snapshots } : {}),
      savedAt: Date.now(),
      projectName: safeState.project.name,
    };
    await writeAutosavePayload(payload);
  } catch {
    // Silent fallback
  }
}

/**
 * Computes a compact incremental workspace signature from doc revisions so unchanged
 * tabs and idle sessions avoid redundant IndexedDB writes and asset serialization.
 */
export function computeWorkspaceAutosaveSignature(
  docs: Array<Pick<AutosaveDocBundle, 'docId' | 'revision' | 'state'>>,
  activeDocIndex: number
): string {
  return `${activeDocIndex}::${docs
    .map(
      (d) =>
        `${d.docId ?? d.state.project.id}@${d.revision ?? d.state.project.updatedAt}`
    )
    .join('|')}`;
}

/**
 * Atomic staged autosave for the full multi-document workspace.
 * Reuses cached per-document serialized bundles when `docId` + `revision` are unchanged.
 */
export async function saveAutosaveWorkspace(
  docs: AutosaveDocBundle[],
  activeDocIndex = 0,
  options?: {
    writer?: (payload: AutosaveBundle) => Promise<void>;
    onError?: (err: Error) => void;
  }
): Promise<'saved' | 'skipped' | 'error'> {
  if (docs.length === 0) return 'skipped';
  const generation = ++latestAutosaveGeneration;

  const execute = async (): Promise<'saved' | 'skipped' | 'error'> => {
    if (generation !== latestAutosaveGeneration) {
      return 'skipped';
    }
    try {
      const safeInputIndex = Math.max(0, Math.min(activeDocIndex, docs.length - 1));
      const workspaceSig = computeWorkspaceAutosaveSignature(docs, safeInputIndex);
      if (workspaceSig === lastWorkspaceSaveSignature && !options?.writer) {
        return 'skipped';
      }

      const activeDocIds = new Set<string>();
      const serializedDocs: AutosaveDocBundle[] = await Promise.all(
        docs.map(async (d) => {
          const key = d.docId ?? d.state.project.id;
          activeDocIds.add(key);
          const rev = d.revision ?? String(d.state.project.updatedAt);
          const cached = serializedDocMemo.get(key);
          if (cached && cached.revision === rev) {
            return cached.doc;
          }
          const safeState = await ensureProjectAssetsSerializable(d.state);
          const nonPortableAssetNames = collectNonPortableAssetNames(safeState);
          const safeThumb =
            d.thumbnailSrc &&
            !d.thumbnailSrc.startsWith('blob:') &&
            !isRawBitmapUri(d.thumbnailSrc)
              ? d.thumbnailSrc
              : '';
          const bundle: AutosaveDocBundle = {
            ...d,
            docId: key,
            revision: rev,
            state: safeState,
            thumbnailSrc: safeThumb,
            ...(nonPortableAssetNames.length > 0 ? { nonPortableAssetNames } : {}),
          };
          serializedDocMemo.set(key, { revision: rev, doc: bundle });
          return bundle;
        })
      );

      if (generation !== latestAutosaveGeneration) {
        return 'skipped';
      }

      // Prune closed tabs from per-doc serialization cache
      for (const cachedKey of Array.from(serializedDocMemo.keys())) {
        if (!activeDocIds.has(cachedKey)) {
          serializedDocMemo.delete(cachedKey);
        }
      }

      const safeIndex = Math.max(0, Math.min(safeInputIndex, serializedDocs.length - 1));
      const boundedDocs = compactAutosaveDocsForBudget(serializedDocs, safeIndex);
      const boundedIdx = Math.max(0, Math.min(safeIndex, boundedDocs.length - 1));
      const primary = boundedDocs[boundedIdx];
      const dirtyNames = boundedDocs
        .filter((d) => d.isDirty)
        .map((d) => d.state.project.name);
      const payload: AutosaveBundle = {
        state: primary.state,
        ...(primary.history ? { history: primary.history } : {}),
        ...(primary.snapshots && primary.snapshots.length > 0
          ? { snapshots: primary.snapshots }
          : {}),
        docs: boundedDocs,
        activeDocIndex: boundedIdx,
        savedAt: Date.now(),
        projectName:
          dirtyNames.length > 1
            ? `${primary.state.project.name} 等 ${dirtyNames.length} 个未保存标签页`
            : primary.state.project.name,
      };
      const writeFn = options?.writer ?? writeAutosavePayload;
      await writeFn(payload);
      if (generation === latestAutosaveGeneration) {
        lastWorkspaceSaveSignature = workspaceSig;
      }
      return 'saved';
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      options?.onError?.(error);
      return 'error';
    }
  };

  // Single-writer queue ensures staggered autosave writes never race or overwrite newer state out-of-order
  const queued = autosaveWriteQueue.then(execute, execute);
  autosaveWriteQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}

function normalizeLoadedAutosave(raw: unknown): AutosaveBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  if ('state' in raw && (raw as AutosaveBundle).state?.project) {
    return raw as AutosaveBundle;
  }
  if ('project' in raw && 'layers' in raw) {
    return { state: raw as ProjectState };
  }
  return null;
}

export async function loadAutosaveBundle(): Promise<AutosaveBundle | null> {
  try {
    const db = await openDb();
    const [activeRaw, stagingRaw] = await new Promise<[unknown, unknown]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const r1 = store.get(AUTOSAVE_KEY);
      const r2 = store.get(AUTOSAVE_STAGING_KEY);
      let v1: unknown = null;
      let v2: unknown = null;
      r1.onsuccess = () => {
        v1 = r1.result ?? null;
      };
      r2.onsuccess = () => {
        v2 = r2.result ?? null;
      };
      tx.oncomplete = () => resolve([v1, v2]);
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    const active = normalizeLoadedAutosave(activeRaw);
    const staging = normalizeLoadedAutosave(stagingRaw);
    if (active && staging) {
      return (staging.savedAt ?? 0) > (active.savedAt ?? 0) ? staging : active;
    }
    return staging || active;
  } catch {
    return null;
  }
}

export async function clearAutosaveBundle(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(AUTOSAVE_KEY);
      store.delete(AUTOSAVE_STAGING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Silent fallback
  }
}

export function markSessionActive(dirty: boolean): void {
  try {
    localStorage.setItem(
      SESSION_DIRTY_KEY,
      JSON.stringify({ dirty, updatedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

export function clearSessionActiveFlag(): void {
  try {
    localStorage.removeItem(SESSION_DIRTY_KEY);
  } catch {
    // ignore
  }
}

export function wasPreviousSessionUnclean(): boolean {
  try {
    const raw = localStorage.getItem(SESSION_DIRTY_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { dirty?: boolean };
    return Boolean(parsed?.dirty);
  } catch {
    return false;
  }
}

export function loadMaxHistorySetting(fallback = 50): number {
  try {
    const raw = localStorage.getItem(MAX_HISTORY_KEY);
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 10 && parsed <= 200 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function saveMaxHistorySetting(limit: number): void {
  try {
    localStorage.setItem(MAX_HISTORY_KEY, String(limit));
  } catch {
    // ignore storage errors
  }
}

export function loadCustomPresets(): FilterPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: FilterPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage errors
  }
}

export function loadCustomFilmRecipes(): FilmRecipe[] {
  try {
    const raw = localStorage.getItem(CUSTOM_FILM_RECIPES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomFilmRecipes(recipes: FilmRecipe[]): void {
  try {
    localStorage.setItem(CUSTOM_FILM_RECIPES_KEY, JSON.stringify(recipes));
  } catch {
    // ignore storage errors
  }
}

export function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_FILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentFile(entry: RecentFileEntry): RecentFileEntry[] {
  try {
    const safeThumb =
      entry.thumbnailSrc &&
      !entry.thumbnailSrc.startsWith('blob:') &&
      !isRawBitmapUri(entry.thumbnailSrc) &&
      entry.thumbnailSrc.length <= 180_000
        ? entry.thumbnailSrc
        : '';
    const safeEntry: RecentFileEntry = {
      ...entry,
      thumbnailSrc: safeThumb,
    };
    const existing = loadRecentFiles().filter(
      (item) => item.name !== safeEntry.name
    );
    const next = [safeEntry, ...existing].slice(0, 6);
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadRecentFiles();
  }
}

export function clearRecentFiles(): RecentFileEntry[] {
  try {
    localStorage.removeItem(RECENT_FILES_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}

export function loadPhotoCatalog(): import('../types/editor').PhotoCatalogEntry[] {
  try {
    const raw = localStorage.getItem(PHOTO_CATALOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function upsertPhotoCatalogEntries(
  entries: import('../types/editor').PhotoCatalogEntry[]
): import('../types/editor').PhotoCatalogEntry[] {
  try {
    const map = new Map<string, import('../types/editor').PhotoCatalogEntry>();
    for (const existing of loadPhotoCatalog()) {
      map.set(existing.id, existing);
    }
    for (const entry of entries) {
      map.set(entry.id, entry);
    }
    const next = Array.from(map.values())
      .sort((a, b) => b.scannedAt - a.scannedAt)
      .slice(0, 300);
    localStorage.setItem(PHOTO_CATALOG_KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadPhotoCatalog();
  }
}

export function clearPhotoCatalog(): import('../types/editor').PhotoCatalogEntry[] {
  try {
    localStorage.removeItem(PHOTO_CATALOG_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}

export function updatePhotoCatalogMetadata(
  id: string,
  updates: {
    rating?: import('../types/editor').PhotoRating;
    cullFlag?: import('../types/editor').CullFlag;
    colorLabel?: import('../types/editor').ColorLabel;
  }
): import('../types/editor').PhotoCatalogEntry[] {
  try {
    const list = loadPhotoCatalog();
    const next = list.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          exif: {
            ...item.exif,
            ...(updates.rating !== undefined ? { rating: updates.rating } : {}),
            ...(updates.cullFlag !== undefined ? { cullFlag: updates.cullFlag } : {}),
            ...(updates.colorLabel !== undefined ? { colorLabel: updates.colorLabel } : {}),
          },
        };
      }
      return item;
    });
    localStorage.setItem(PHOTO_CATALOG_KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadPhotoCatalog();
  }
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
