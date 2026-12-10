import type {
  FilmRecipe,
  FilterPreset,
  ProjectState,
  RecentFileEntry,
  SamplePhoto,
  SerializedEditSnapshot,
  SerializedHistoryState,
} from '../types/editor';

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
      exposureBias: '-0.3 EV',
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
      exposureBias: '+0.3 EV',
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
      exposureBias: '0.0 EV',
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
const MAX_HISTORY_KEY = 'litecanvas_max_history_v1';
const SESSION_DIRTY_KEY = 'litecanvas_session_dirty_v1';

export interface AutosaveBundle {
  state: ProjectState;
  history?: SerializedHistoryState;
  snapshots?: SerializedEditSnapshot[];
  savedAt?: number;
  projectName?: string;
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

/**
 * Atomic staged autosave: writes payload into staging slot first, then promotes to active key.
 */
export async function saveAutosaveProject(
  state: ProjectState,
  history?: SerializedHistoryState,
  snapshots?: SerializedEditSnapshot[]
): Promise<void> {
  try {
    const db = await openDb();
    const payload: AutosaveBundle = {
      state,
      ...(history ? { history } : {}),
      ...(snapshots && snapshots.length > 0 ? { snapshots } : {}),
      savedAt: Date.now(),
      projectName: state.project.name,
    };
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
    db.close();
  } catch {
    // Silent fallback
  }
}

export async function loadAutosaveBundle(): Promise<AutosaveBundle | null> {
  try {
    const db = await openDb();
    const res = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(AUTOSAVE_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!res || typeof res !== 'object') return null;
    if ('state' in res && (res as AutosaveBundle).state?.project) {
      return res as AutosaveBundle;
    }
    if ('project' in res && 'layers' in res) {
      return { state: res as ProjectState };
    }
    return null;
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
    const existing = loadRecentFiles().filter(
      (item) => item.name !== entry.name
    );
    const next = [entry, ...existing].slice(0, 6);
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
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
