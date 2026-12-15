import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { DocumentTabsBar, DocumentTabItem } from './components/DocumentTabsBar';
import { Toolbar } from './components/Toolbar';
import { CanvasViewport } from './components/CanvasViewport';
import { InspectorPanel, InspectorTabId } from './components/InspectorPanel';
import { FilmstripBar, FilmstripItem } from './components/FilmstripBar';
import { StatusBar } from './components/StatusBar';
import {
  BatchExportProgressState,
  CrashRecoveryModal,
  DirtyCloseConfirmModal,
  ExportModal,
  ExportModalOptions,
  NewCanvasModal,
  OpenAssetModal,
  ResizeModal,
  ShortcutsModal,
} from './components/Modals';
import type {
  StackStudioConfirmPayload,
  StackStudioInputFrame,
} from './components/StackStudioModal';
import type { PhotoCompareDocItem } from './components/PhotoCompareModal';
import type { ContactSheetWorkspaceDoc } from './components/ContactSheetModal';
import type { PhotoLayoutWorkspaceDoc } from './components/PhotoLayoutModal';

const StackStudioModal = lazy(() =>
  import('./components/StackStudioModal').then((m) => ({ default: m.StackStudioModal }))
);
const PhotoCompareModal = lazy(() =>
  import('./components/PhotoCompareModal').then((m) => ({ default: m.PhotoCompareModal }))
);
const PhotoStatsModal = lazy(() =>
  import('./components/PhotoStatsModal').then((m) => ({ default: m.PhotoStatsModal }))
);
const ContactSheetModal = lazy(() =>
  import('./components/ContactSheetModal').then((m) => ({ default: m.ContactSheetModal }))
);
const PhotoLayoutModal = lazy(() =>
  import('./components/PhotoLayoutModal').then((m) => ({ default: m.PhotoLayoutModal }))
);
import type { PhotoStatRecord } from './engine/photoStats';
import {
  BUILTIN_FILTER_PRESETS,
  calculateFitZoom,
  clamp,
  computeHistogram,
  computeWhiteBalanceFromPixel,
  createCenteredCropRect,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_HSL,
  HistogramData,
  parseProjectBundleFromLcp,
  serializeProjectToLcp,
  serializeWorkspaceToLcp,
} from './engine/adjustments';
import { autoAdjustEngine } from './engine/autoEnhance';
import {
  clearAssetRenderCache,
  clearLayerRenderCache,
  exportProjectToBlob,
  getImageSourceDimensions,
  LoadedImageCache,
} from './engine/canvasRenderer';
import {
  computeScaledDimensionsForLongEdge,
  DEFAULT_EXPORT_SETTINGS,
  formatBatchExportFilename,
  getExtensionForFormat,
  loadLastExportSettings,
  saveLastExportSettings,
} from './engine/exportPresets';
import {
  analyzeBuildingVerticals,
  analyzeHorizonLine,
  autoDetectHorizonAngle,
  cloneGeometry,
  computeStraightenFromLine,
  computeVerticalPerspectiveFromGuides,
  DEFAULT_GEOMETRY,
  recommendLensProfile,
} from './engine/geometryAndRetouch';
import {
  HistoryManager,
  HistorySnapshotView,
  toEditState,
} from './engine/historyManager';
import {
  addImageLayerToProject,
  addShapeLayerToProject,
  addTextLayerToProject,
  applyCanvasCrop,
  applyEditParamsToLayer,
  createBlankProject,
  createBrushMask,
  createId,
  createLinearMask,
  createProjectFromImage,
  createRadialMask,
  createStackProject,
  deleteLayer,
  duplicateLayer,
  duplicateLocalMask,
  ensurePaintLayer,
  extractEditParams,
  flipProjectCanvas,
  reorderLayer,
  resetLocalMaskAdjustments,
  resizeProject,
  rotateProjectCanvas,
  updateStackProject,
} from './engine/projectOps';
import {
  isRawFileName,
  loadFastEmbeddedRawPreview,
  loadLocalImageFile,
  resolveDataUrlDimensions,
} from './utils/exif';
import {
  getRegisteredRawBitmap,
  isRawBitmapUri,
  registerRawRgbaAsBitmap,
  releaseOrphanRawBitmaps,
} from './utils/rawBitmapCache';
import { BUILTIN_STACK_SETS, rgbaToDataUrl } from './utils/stackSamples';
import { FilmCanvasHandleMode } from './components/FilmLabTab';
import {
  cloneFilmLabConfig,
  createDefaultFilmLabConfig,
  isFilmLabNeutral,
} from './engine/filmEngine';
import {
  cloneColorGrading,
  createPointColorFromRgb,
} from './engine/colorScience';
import {
  AutosaveBundle,
  clearPhotoCatalog,
  clearSessionActiveFlag,
  collectNonPortableAssetNames,
  createSmallThumbnailDataUrl,
  ensureProjectAssetsSerializable,
  loadAutosaveBundle,
  loadCustomFilmRecipes,
  loadCustomPresets,
  loadMaxHistorySetting,
  loadPhotoCatalog,
  loadRecentFiles,
  markSessionActive,
  recordRecentFile,
  SAMPLE_PHOTOS,
  saveAutosaveWorkspace,
  saveCustomFilmRecipes,
  saveCustomPresets,
  saveMaxHistorySetting,
  triggerFileDownload,
  upsertPhotoCatalogEntries,
  wasPreviousSessionUnclean,
} from './utils/storage';
import type {
  Adjustments,
  AutoEnhanceAction,
  AutoWbStrategy,
  BrushSettings,
  CanvasBackground,
  ColorGradingConfig,
  ColorLabel,
  ColorSamplePoint,
  CompareMode,
  CopiedEditParams,
  CropAspectRatio,
  CropRect,
  CullFlag,
  EditSnapshot,
  EditState,
  FilmLabConfig,
  FilmRecipe,
  FilterConfig,
  FilterPreset,
  GeometryConfig,
  GeometryGridPreset,
  GeometryLineSegment,
  GeometryToolMode,
  GuideOverlayType,
  HistoryActionType,
  HslAdjustments,
  ImageLayer,
  Layer,
  LocalMask,
  MaskBrushStroke,
  PaintLayer,
  PaintStroke,
  PhotoCatalogEntry,
  PhotoRating,
  PointColorSwatch,
  ProjectState,
  RawPipelineStage,
  RecentFileEntry,
  RetouchSettings,
  RetouchStroke,
  SamplePhoto,
  SerializedEditSnapshot,
  ShapeKind,
  ShapeSettings,
  StackDocumentMetadata,
  StackMode,
  ToneCurves,
  ToolType,
} from './types/editor';

interface WorkspaceDoc {
  id: string;
  state: ProjectState;
  historyManager: HistoryManager;
  historyRevision: number;
  snapshots: EditSnapshot[];
  selectedLayerId: string | null;
  selectedMaskId: string | null;
  isDirty: boolean;
  zoom: number;
  pan: { x: number; y: number };
  thumbnailSrc: string;
  preAutoBackup: Record<string, Adjustments>;
}

function createInitialDocs(): WorkspaceDoc[] {
  const maxHist = loadMaxHistorySetting(50);
  return SAMPLE_PHOTOS.map((sample) => {
    const { state, layerId } = createProjectFromImage({
      name: sample.title,
      src: sample.src,
      width: sample.width,
      height: sample.height,
      exif: sample.exif,
    });
    const hm = new HistoryManager(state, `打开示例: ${sample.title}`, {
      actionType: 'open_image',
      maxHistory: maxHist,
      selectedLayerId: layerId,
    });
    return {
      id: createId('doc'),
      state,
      historyManager: hm,
      historyRevision: 0,
      snapshots: [],
      selectedLayerId: layerId,
      selectedMaskId: null,
      isDirty: false,
      zoom: 0.45,
      pan: { x: 0, y: 0 },
      thumbnailSrc: sample.src,
      preAutoBackup: {},
    };
  });
}

function hydrateSnapshots(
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
      layers: s.layers,
      assets,
      selectedLayerId: s.selectedLayerId,
    },
  }));
}

function serializeSnapshots(snapshots: EditSnapshot[]): SerializedEditSnapshot[] {
  return snapshots.map((s) => ({
    id: s.id,
    name: s.name,
    createdAt: s.createdAt,
    summary: s.summary,
    project: s.state.project,
    layers: s.state.layers,
    selectedLayerId: s.state.selectedLayerId,
  }));
}

function summarizeSnapshot(state: ProjectState): string {
  const img = state.layers.find((l): l is ImageLayer => l.type === 'image');
  if (!img) return `${state.project.width}×${state.project.height}`;
  const parts: string[] = [];
  if (Math.abs(img.adjustments.exposure) >= 0.05) {
    parts.push(
      `曝光 ${img.adjustments.exposure >= 0 ? '+' : ''}${img.adjustments.exposure.toFixed(1)}`
    );
  }
  if (img.adjustments.contrast !== 0) parts.push(`对比 ${img.adjustments.contrast}`);
  if (img.adjustments.temperature !== 0) parts.push(`色温 ${img.adjustments.temperature}`);
  if (img.filter?.presetId) parts.push(`滤镜`);
  if (img.filmLab && !isFilmLabNeutral(img.filmLab)) parts.push(`胶片`);
  if ((img.geometry?.straighten ?? 0) !== 0) {
    parts.push(`水平 ${img.geometry!.straighten.toFixed(1)}°`);
  }
  return parts.length > 0 ? parts.slice(0, 3).join(' · ') : '原始参数基线';
}

export default function App() {
  const initialDocs = useMemo(() => createInitialDocs(), []);
  const [docs, setDocs] = useState<WorkspaceDoc[]>(initialDocs);
  const docsRef = useRef<WorkspaceDoc[]>(initialDocs);
  const [activeDocId, setActiveDocId] = useState<string>(initialDocs[0].id);
  const activeDocIdRef = useRef<string>(initialDocs[0].id);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) ?? docs[0],
    [docs, activeDocId]
  );

  const projectState = activeDoc.state;
  const selectedLayerId = activeDoc.selectedLayerId;
  const selectedMaskId = activeDoc.selectedMaskId;
  const zoom = activeDoc.zoom;
  const pan = activeDoc.pan;
  const preAutoBackup = activeDoc.preAutoBackup;
  const historyView: HistorySnapshotView = useMemo(
    () => activeDoc.historyManager.getSnapshot(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeDoc.historyManager, activeDoc.state, activeDoc.id, activeDoc.historyRevision]
  );

  const [imageCache, setImageCache] = useState<LoadedImageCache>({});
  const [customPresets, setCustomPresets] = useState<FilterPreset[]>(() =>
    loadCustomPresets()
  );
  const [filmRecipes, setFilmRecipes] = useState<FilmRecipe[]>(() =>
    loadCustomFilmRecipes()
  );
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() =>
    loadRecentFiles()
  );
  const [photoCatalog, setPhotoCatalog] = useState<PhotoCatalogEntry[]>(() =>
    loadPhotoCatalog()
  );

  // Workspace UI state
  const [activeTool, setActiveTool] = useState<ToolType>('move');
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('adjust');
  const [activeFilmHandleMode, setActiveFilmHandleMode] =
    useState<FilmCanvasHandleMode>(null);
  const [guideType, setGuideType] = useState<GuideOverlayType>('off');
  const [showHighlightWarning, setShowHighlightWarning] = useState<boolean>(false);
  const [showShadowWarning, setShowShadowWarning] = useState<boolean>(false);
  const [showFilmstrip, setShowFilmstrip] = useState<boolean>(true);
  const [compareMode, setCompareMode] = useState<CompareMode>('off');
  const [showOriginalPeek, setShowOriginalPeek] = useState<boolean>(false);
  const [splitPosition, setSplitPosition] = useState<number>(0.5);

  // Photography, Picker, Masks, Retouch state
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [colorSample, setColorSample] = useState<ColorSamplePoint | null>(null);
  const [showMaskOverlay, setShowMaskOverlay] = useState<boolean>(false);
  const [maskBrushMode, setMaskBrushMode] = useState<'add' | 'subtract'>('add');
  const [activePointColorId, setActivePointColorId] = useState<string | null>(null);
  const [previewPointColorId, setPreviewPointColorId] = useState<string | null>(null);
  const [copiedParams, setCopiedParams] = useState<CopiedEditParams | null>(null);
  const [wbStrategy, setWbStrategy] = useState<AutoWbStrategy>('auto');

  const [brushSettings, setBrushSettings] = useState<BrushSettings>({
    color: '#3B82F6',
    size: 18,
    opacity: 0.9,
  });
  const [retouchSettings, setRetouchSettings] = useState<RetouchSettings>({
    size: 28,
    feather: 50,
    opacity: 1,
    cloneSource: null,
    pickingCloneSource: false,
  });
  const [shapeSettings, setShapeSettings] = useState<ShapeSettings>({
    shapeKind: 'rect',
    fillColor: 'rgba(59, 130, 246, 0.25)',
    strokeColor: '#3B82F6',
    strokeWidth: 6,
  });

  // Crop state
  const [cropAspect, setCropAspect] = useState<CropAspectRatio>('free');
  const [customCropRatio, setCustomCropRatio] = useState<{ w: number; h: number }>({
    w: 16,
    h: 10,
  });
  const [cropRect, setCropRect] = useState<CropRect>(() =>
    createCenteredCropRect(
      initialDocs[0].state.project.width,
      initialDocs[0].state.project.height,
      'free'
    )
  );
  const [straightenAngle, setStraightenAngle] = useState<number>(0);

  // Standalone Geometry & Perspective Tool State
  const [geometryMode, setGeometryMode] = useState<GeometryToolMode>('overview');
  const [geometryGridPreset, setGeometryGridPreset] =
    useState<GeometryGridPreset>('architectural');
  const [horizonGuideLine, setHorizonGuideLine] = useState<GeometryLineSegment>({
    x1: 0.14,
    y1: 0.5,
    x2: 0.86,
    y2: 0.5,
  });
  const [horizonDetectionMeta, setHorizonDetectionMeta] = useState<{
    angleDeg: number;
    confidence: number;
  } | null>(null);
  const [verticalGuides, setVerticalGuides] = useState<{
    left: GeometryLineSegment;
    right: GeometryLineSegment;
  }>({
    left: { x1: 0.25, y1: 0.14, x2: 0.25, y2: 0.86 },
    right: { x1: 0.75, y1: 0.14, x2: 0.75, y2: 0.86 },
  });
  const [verticalDetectionMeta, setVerticalDetectionMeta] = useState<{
    vertical: number;
    straighten: number;
    confidence: number;
  } | null>(null);

  // Modals, Recovery & Toast
  const [modal, setModal] = useState<
    | null
    | 'new'
    | 'open'
    | 'import-layer'
    | 'resize'
    | 'export'
    | 'batch-export'
    | 'stats'
    | 'contact-sheet'
    | 'layout-studio'
    | 'help'
  >(null);
  const [pendingRecovery, setPendingRecovery] = useState<AutosaveBundle | null>(null);
  const [pendingCloseConfirm, setPendingCloseConfirm] = useState<{
    mode: 'single' | 'batch-reject';
    docIds: string[];
  } | null>(null);
  const [selectedFilmstripIds, setSelectedFilmstripIds] = useState<string[]>([]);
  const [stackStudioState, setStackStudioState] = useState<{
    isOpen: boolean;
    editingDocId: string | null;
    initialFrames: StackStudioInputFrame[];
    initialStackDoc?: StackDocumentMetadata;
    initialMode?: StackMode;
  }>({ isOpen: false, editingDocId: null, initialFrames: [] });
  const [compareWorkspaceState, setCompareWorkspaceState] = useState<{
    isOpen: boolean;
    preselectedIds: string[];
  }>({ isOpen: false, preselectedIds: [] });
  const [batchExportIds, setBatchExportIds] = useState<string[] | undefined>(
    undefined
  );
  const [isExporting, setIsExporting] = useState(false);
  const [isUpgradingRaw, setIsUpgradingRaw] = useState(false);
  const [batchExportProgress, setBatchExportProgress] =
    useState<BatchExportProgressState | null>(null);
  const batchCancelRef = useRef(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(
    null
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  const openImageInputRef = useRef<HTMLInputElement>(null);
  const importLayerInputRef = useRef<HTMLInputElement>(null);
  const openLcpInputRef = useRef<HTMLInputElement>(null);
  const autosaveHydratedRef = useRef(false);
  const histCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawSourceRefMapRef = useRef<
    Map<
      string,
      {
        file?: File & { path?: string };
        filePath?: string;
        stage: RawPipelineStage;
      }
    >
  >(new Map());
  const rawUpgradePromiseMapRef = useRef<Map<string, Promise<boolean>>>(new Map());

  const allPresets = useMemo(
    () => [...BUILTIN_FILTER_PRESETS, ...customPresets],
    [customPresets]
  );

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const getActiveDoc = useCallback((): WorkspaceDoc => {
    return (
      docsRef.current.find((d) => d.id === activeDocIdRef.current) ??
      docsRef.current[0]
    );
  }, []);

  const updateDocById = useCallback(
    (docId: string, updater: (doc: WorkspaceDoc) => WorkspaceDoc) => {
      const next = docsRef.current.map((d) => (d.id === docId ? updater(d) : d));
      docsRef.current = next;
      setDocs(next);
    },
    []
  );

  const updateActiveDoc = useCallback(
    (updater: (doc: WorkspaceDoc) => WorkspaceDoc) => {
      updateDocById(activeDocIdRef.current, updater);
    },
    [updateDocById]
  );

  const fitCanvasToViewport = useCallback(
    (w: number, h: number, targetDocId?: string) => {
      const el = viewportRef.current;
      if (!el) return;
      const nextZoom = calculateFitZoom(w, h, el.clientWidth, el.clientHeight, 72);
      const id = targetDocId ?? activeDocIdRef.current;
      updateDocById(id, (d) => ({ ...d, zoom: nextZoom, pan: { x: 0, y: 0 } }));
    },
    [updateDocById]
  );

  // Check for unclean previous session crash recovery on startup
  useEffect(() => {
    let cancelled = false;
    const wasUnclean = wasPreviousSessionUnclean();
    loadAutosaveBundle().then((saved) => {
      if (cancelled) return;
      autosaveHydratedRef.current = true;
      if (wasUnclean && saved?.state?.project && Array.isArray(saved.state.layers)) {
        setPendingRecovery(saved);
      }
      const cur = getActiveDoc();
      fitCanvasToViewport(cur.state.project.width, cur.state.project.height, cur.id);
    });
    return () => {
      cancelled = true;
    };
  }, [fitCanvasToViewport, getActiveDoc]);

  const handleAcceptRecovery = useCallback(() => {
    if (!pendingRecovery) return;
    const saved = pendingRecovery;
    setPendingRecovery(null);
    clearSessionActiveFlag();
    clearLayerRenderCache();

    const buildDocFromBundle = (b: {
      state: ProjectState;
      history?: import('./types/editor').SerializedHistoryState;
      snapshots?: SerializedEditSnapshot[];
      selectedLayerId?: string | null;
      selectedMaskId?: string | null;
      isDirty?: boolean;
      thumbnailSrc?: string;
    }): WorkspaceDoc => {
      const fallbackSel =
        b.selectedLayerId !== undefined
          ? b.selectedLayerId
          : b.state.layers[b.state.layers.length - 1]?.id ?? null;
      const restoredMgr =
        (b.history && HistoryManager.fromSerialized(b.history, b.state.assets)) ||
        new HistoryManager(b.state, '恢复本地自动保存', {
          actionType: 'open_project',
          maxHistory: loadMaxHistorySetting(50),
          selectedLayerId: fallbackSel,
        });
      restoredMgr.setMaxHistory(loadMaxHistorySetting(restoredMgr.maxHistory));
      const cur = restoredMgr.currentState;
      const finalState: ProjectState = cur
        ? {
            project: cur.project,
            layers: cur.layers,
            assets: cur.assets,
            stackDocument: cur.stackDocument ?? b.state.stackDocument,
          }
        : b.state;
      const finalSel = cur?.selectedLayerId !== undefined ? cur.selectedLayerId : fallbackSel;
      const firstImg = finalState.layers.find((l): l is ImageLayer => l.type === 'image');
      const thumb = b.thumbnailSrc || (firstImg ? finalState.assets[firstImg.assetId]?.src ?? '' : '');
      return {
        id: createId('doc'),
        state: finalState,
        historyManager: restoredMgr,
        historyRevision: 0,
        snapshots: hydrateSnapshots(b.snapshots, finalState.assets),
        selectedLayerId: finalSel,
        selectedMaskId: b.selectedMaskId ?? null,
        isDirty: Boolean(b.isDirty ?? true),
        zoom: 0.5,
        pan: { x: 0, y: 0 },
        thumbnailSrc: thumb,
        preAutoBackup: {},
      };
    };

    const recoveredList: WorkspaceDoc[] =
      Array.isArray(saved.docs) && saved.docs.length > 0
        ? saved.docs.filter((d) => d?.state?.project).map(buildDocFromBundle)
        : [
            buildDocFromBundle({
              state: saved.state,
              history: saved.history,
              snapshots: saved.snapshots,
              isDirty: true,
            }),
          ];

    const targetIdx = Math.max(
      0,
      Math.min(saved.activeDocIndex ?? 0, recoveredList.length - 1)
    );
    const activeRecovered = recoveredList[targetIdx];
    const nextDocs =
      Array.isArray(saved.docs) && saved.docs.length > 0
        ? recoveredList
        : [activeRecovered, ...docsRef.current];

    docsRef.current = nextDocs;
    setDocs(nextDocs);
    activeDocIdRef.current = activeRecovered.id;
    setActiveDocId(activeRecovered.id);
    fitCanvasToViewport(
      activeRecovered.state.project.width,
      activeRecovered.state.project.height,
      activeRecovered.id
    );
    const nonPortableSet = new Set<string>();
    if (Array.isArray(saved.docs)) {
      for (const b of saved.docs) {
        for (const n of b?.nonPortableAssetNames ?? []) nonPortableSet.add(n);
      }
    }
    for (const rd of recoveredList) {
      for (const n of collectNonPortableAssetNames(rd.state)) nonPortableSet.add(n);
    }

    if (nonPortableSet.size > 0) {
      const previewList = Array.from(nonPortableSet).slice(0, 2).join('、');
      showToast(
        `已恢复会话（${recoveredList.length} 个文档）；大图/RAW（${previewList}）需重新打开原文件以恢复完整像素`
      );
    } else {
      showToast(`已恢复上次编辑会话（${recoveredList.length} 个文档）`);
    }
  }, [pendingRecovery, fitCanvasToViewport, showToast]);

  const handleDiscardRecovery = useCallback(() => {
    setPendingRecovery(null);
    clearSessionActiveFlag();
  }, []);

  // Track session dirty flag ONLY after recovery modal has been resolved
  useEffect(() => {
    if (!autosaveHydratedRef.current || pendingRecovery) return;
    const anyDirty = docs.some((d) => d.isDirty);
    markSessionActive(anyDirty);
  }, [docs, pendingRecovery]);

  // Warn before closing browser/Electron window with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (docsRef.current.some((d) => d.isDirty)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Debounced multi-document staged IndexedDB autosave (incremental revision memoized)
  useEffect(() => {
    const anyDirty = docs.some((d) => d.isDirty);
    if (!autosaveHydratedRef.current || pendingRecovery || !anyDirty) return;
    const timer = setTimeout(() => {
      const currentDocs = docsRef.current;
      const activeIdx = Math.max(
        0,
        currentDocs.findIndex((d) => d.id === activeDocIdRef.current)
      );
      void saveAutosaveWorkspace(
        currentDocs.map((d) => ({
          docId: d.id,
          revision: `${d.historyRevision}:${d.state.project.updatedAt}:${d.snapshots.length}:${d.isDirty ? 1 : 0}:${d.selectedLayerId ?? ''}:${d.selectedMaskId ?? ''}`,
          state: d.state,
          history: d.historyManager.toSerialized(),
          snapshots: serializeSnapshots(d.snapshots),
          selectedLayerId: d.selectedLayerId,
          selectedMaskId: d.selectedMaskId,
          isDirty: d.isDirty,
          thumbnailSrc: d.thumbnailSrc,
        })),
        activeIdx
      );
    }, 450);
    return () => clearTimeout(timer);
  }, [docs, activeDocId, pendingRecovery]);

  // Preload HTMLImageElement / registered RAW ImageBitmap assets lazily
  useEffect(() => {
    const assetsToLoad = Object.values(projectState.assets).filter(
      (asset) => !imageCache[asset.id]
    );
    if (assetsToLoad.length === 0) return;

    const immediateBitmaps: LoadedImageCache = {};
    assetsToLoad.forEach((asset) => {
      const bm = getRegisteredRawBitmap(asset.src);
      if (bm) {
        immediateBitmaps[asset.id] = bm;
        return;
      }
      if (isRawBitmapUri(asset.src)) {
        showToast(
          `临时大图缓存「${asset.name}」已失效（刷新或恢复后需重新打开原文件），调色参数已保留`,
          'error'
        );
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        setImageCache((prev) => ({ ...prev, [asset.id]: img }));
      };
      img.onerror = () => {
        if (asset.src?.startsWith('blob:')) {
          showToast(
            `临时大图缓存「${asset.name}」已失效（刷新或恢复后需重新打开原文件），调色参数已保留`,
            'error'
          );
        } else {
          showToast(`素材加载失败: ${asset.name}`, 'error');
        }
      };
      img.src = asset.src;
    });

    if (Object.keys(immediateBitmaps).length > 0) {
      setImageCache((prev) => ({ ...prev, ...immediateBitmaps }));
    }
  }, [projectState.assets, imageCache, showToast]);

  const handleCanvasRendered = useCallback((canvas: HTMLCanvasElement) => {
    if (canvas.width === 0 || canvas.height === 0) return;
    if (!histCanvasRef.current) {
      histCanvasRef.current = document.createElement('canvas');
    }
    const hc = histCanvasRef.current;
    const scale = Math.min(1, 180 / Math.max(canvas.width, canvas.height));
    const sw = Math.max(16, Math.round(canvas.width * scale));
    const sh = Math.max(16, Math.round(canvas.height * scale));
    if (hc.width !== sw) hc.width = sw;
    if (hc.height !== sh) hc.height = sh;
    const hctx = hc.getContext('2d', { willReadFrequently: true });
    if (!hctx) return;
    hctx.clearRect(0, 0, sw, sh);
    hctx.drawImage(canvas, 0, 0, sw, sh);
    const data = hctx.getImageData(0, 0, sw, sh).data;
    setHistogram(computeHistogram(data));
  }, []);

  const selectLayerSafe = useCallback(
    (id: string | null) => {
      updateActiveDoc((d) => ({ ...d, selectedLayerId: id }));
    },
    [updateActiveDoc]
  );

  const commitState = useCallback(
    (
      nextState: ProjectState,
      label: string,
      nextSelectedId?: string | null,
      actionType: HistoryActionType = 'generic'
    ) => {
      const doc = getActiveDoc();
      const sel = nextSelectedId !== undefined ? nextSelectedId : doc.selectedLayerId;
      doc.historyManager.commit(label, nextState, actionType, sel);
      updateDocById(doc.id, (d) => ({
        ...d,
        state: nextState,
        selectedLayerId: sel,
        isDirty: true,
        historyRevision: (d.historyRevision ?? 0) + 1,
      }));
    },
    [getActiveDoc, updateDocById]
  );

  const handleBeginTransaction = useCallback(
    (actionType: HistoryActionType, description: string) => {
      const doc = getActiveDoc();
      doc.historyManager.beginTransaction(
        actionType,
        description,
        doc.state,
        doc.selectedLayerId
      );
    },
    [getActiveDoc]
  );

  const handleCommitTransaction = useCallback(
    (descriptionOverride?: string, actionTypeOverride?: HistoryActionType) => {
      const doc = getActiveDoc();
      const committed = doc.historyManager.commitTransaction(doc.state, {
        description: descriptionOverride,
        actionType: actionTypeOverride,
        selectedLayerId: doc.selectedLayerId,
      });
      if (committed) {
        updateDocById(doc.id, (d) => ({
          ...d,
          isDirty: true,
          historyRevision: (d.historyRevision ?? 0) + 1,
        }));
      }
    },
    [getActiveDoc, updateDocById]
  );

  const restoreFromEditState = useCallback(
    (snap: EditState) => {
      clearLayerRenderCache();
      const nextState: ProjectState = {
        project: snap.project,
        layers: snap.layers,
        assets: snap.assets,
        ...(snap.stackDocument ? { stackDocument: snap.stackDocument } : {}),
      };
      updateActiveDoc((doc) => {
        const nextSel =
          snap.selectedLayerId !== undefined &&
          snap.layers.some((l) => l.id === snap.selectedLayerId)
            ? snap.selectedLayerId
            : snap.layers.some((l) => l.id === doc.selectedLayerId)
              ? doc.selectedLayerId
              : snap.layers[snap.layers.length - 1]?.id ?? null;

        const img = nextState.layers.find((l): l is ImageLayer => l.type === 'image');
        const nextMask =
          !img?.masks || img.masks.length === 0
            ? null
            : img.masks.some((m) => m.id === doc.selectedMaskId)
              ? doc.selectedMaskId
              : img.masks[0].id;

        return {
          ...doc,
          state: nextState,
          selectedLayerId: nextSel,
          selectedMaskId: nextMask,
          isDirty: doc.historyManager.currentIndex > 0,
          historyRevision: (doc.historyRevision ?? 0) + 1,
        };
      });
    },
    [updateActiveDoc]
  );

  const handleUndo = useCallback(() => {
    const snap = getActiveDoc().historyManager.undo();
    if (snap) restoreFromEditState(snap);
  }, [getActiveDoc, restoreFromEditState]);

  const handleRedo = useCallback(() => {
    const snap = getActiveDoc().historyManager.redo();
    if (snap) restoreFromEditState(snap);
  }, [getActiveDoc, restoreFromEditState]);

  const handleJumpToHistory = useCallback(
    (idx: number) => {
      const snap = getActiveDoc().historyManager.jumpTo(idx);
      if (snap) restoreFromEditState(snap);
    },
    [getActiveDoc, restoreFromEditState]
  );

  const handleChangeMaxHistory = useCallback(
    (limit: number) => {
      const doc = getActiveDoc();
      doc.historyManager.setMaxHistory(limit);
      saveMaxHistorySetting(limit);
      updateDocById(doc.id, (d) => ({
        ...d,
        historyRevision: (d.historyRevision ?? 0) + 1,
      }));
      showToast(`最大历史记录数量已设为 ${limit} 步`);
    },
    [getActiveDoc, updateDocById, showToast]
  );

  const handleClearHistory = useCallback(() => {
    const doc = getActiveDoc();
    doc.historyManager.clear(
      toEditState(doc.state, doc.selectedLayerId),
      '当前状态基线'
    );
    updateDocById(doc.id, (d) => ({
      ...d,
      historyRevision: (d.historyRevision ?? 0) + 1,
    }));
    showToast('已清空历史记录并保留当前编辑状态');
  }, [getActiveDoc, updateDocById, showToast]);

  // Multi-tab Document Switching & Rating
  const handleSelectDocTab = useCallback((docId: string) => {
    if (docId === activeDocIdRef.current) return;
    activeDocIdRef.current = docId;
    setActiveDocId(docId);
    setActiveTool((prev) => (prev === 'crop' ? 'move' : prev));
    setHorizonDetectionMeta(null);
    setVerticalDetectionMeta(null);
    const nextDoc = docsRef.current.find((d) => d.id === docId);
    if (nextDoc) {
      const el = viewportRef.current;
      if (el && nextDoc.zoom === 0.45 && nextDoc.pan.x === 0 && nextDoc.pan.y === 0) {
        const fitZ = calculateFitZoom(
          nextDoc.state.project.width,
          nextDoc.state.project.height,
          el.clientWidth,
          el.clientHeight,
          72
        );
        updateDocById(docId, (d) => ({ ...d, zoom: fitZ }));
      }
    }
  }, [updateDocById]);

  const revokeOrphanBlobUrls = useCallback(
    (closedDocs: WorkspaceDoc[], remainingDocs: WorkspaceDoc[]) => {
      const liveSrcs = new Set<string>();
      const liveRawBitmapUris = new Set<string>();
      for (const rd of remainingDocs) {
        for (const asset of Object.values(rd.state.assets)) {
          if (asset.src?.startsWith('blob:')) liveSrcs.add(asset.src);
          if (isRawBitmapUri(asset.src)) liveRawBitmapUris.add(asset.src);
        }
        if (rd.thumbnailSrc?.startsWith('blob:')) liveSrcs.add(rd.thumbnailSrc);
        if (isRawBitmapUri(rd.thumbnailSrc)) liveRawBitmapUris.add(rd.thumbnailSrc);
      }
      for (const cd of closedDocs) {
        for (const asset of Object.values(cd.state.assets)) {
          if (asset.src?.startsWith('blob:') && !liveSrcs.has(asset.src)) {
            URL.revokeObjectURL(asset.src);
          }
          const stillLive = remainingDocs.some((rd) => Boolean(rd.state.assets[asset.id]));
          if (!stillLive) {
            rawSourceRefMapRef.current.delete(asset.id);
          }
        }
        if (cd.thumbnailSrc?.startsWith('blob:') && !liveSrcs.has(cd.thumbnailSrc)) {
          URL.revokeObjectURL(cd.thumbnailSrc);
        }
      }
      releaseOrphanRawBitmaps(liveRawBitmapUris);
    },
    []
  );

  const evictOrphanRenderCache = useCallback(
    (closedDocs: WorkspaceDoc[], remainingDocs: WorkspaceDoc[]) => {
      const liveAssetIds = new Set<string>();
      for (const rd of remainingDocs) {
        for (const assetId of Object.keys(rd.state.assets)) {
          liveAssetIds.add(assetId);
        }
      }
      const orphanIds: string[] = [];
      for (const cd of closedDocs) {
        for (const assetId of Object.keys(cd.state.assets)) {
          if (!liveAssetIds.has(assetId)) {
            orphanIds.push(assetId);
          }
        }
      }
      if (orphanIds.length > 0) {
        clearAssetRenderCache(orphanIds);
      }
    },
    []
  );

  const forceCloseDocTab = useCallback(
    (docId: string) => {
      const target = docsRef.current.find((d) => d.id === docId);
      const idx = docsRef.current.findIndex((d) => d.id === docId);
      const nextDocs = docsRef.current.filter((d) => d.id !== docId);
      if (nextDocs.length === 0) {
        const defaultBlank = createBlankProject({
          name: '未命名画布',
          width: 1920,
          height: 1080,
          dpi: 72,
          background: 'white',
        });
        const maxHist = loadMaxHistorySetting(50);
        const hm = new HistoryManager(defaultBlank, '新建画布 1920×1080', {
          actionType: 'new_canvas',
          maxHistory: maxHist,
          selectedLayerId: null,
        });
        const doc: WorkspaceDoc = {
          id: createId('doc'),
          state: defaultBlank,
          historyManager: hm,
          historyRevision: 0,
          snapshots: [],
          selectedLayerId: null,
          selectedMaskId: null,
          isDirty: false,
          zoom: 0.45,
          pan: { x: 0, y: 0 },
          thumbnailSrc: '',
          preAutoBackup: {},
        };
        if (target) {
          revokeOrphanBlobUrls([target], [doc]);
          evictOrphanRenderCache([target], [doc]);
        }
        docsRef.current = [doc];
        setDocs([doc]);
        activeDocIdRef.current = doc.id;
        setActiveDocId(doc.id);
        return;
      }
      if (target) {
        revokeOrphanBlobUrls([target], nextDocs);
        evictOrphanRenderCache([target], nextDocs);
      }
      docsRef.current = nextDocs;
      setDocs(nextDocs);
      if (activeDocIdRef.current === docId) {
        const nextActive = nextDocs[Math.max(0, idx - 1)] ?? nextDocs[0];
        activeDocIdRef.current = nextActive.id;
        setActiveDocId(nextActive.id);
      }
    },
    [revokeOrphanBlobUrls, evictOrphanRenderCache]
  );

  const handleRequestCloseDocTab = useCallback(
    (docId: string) => {
      const target = docsRef.current.find((d) => d.id === docId);
      if (!target) return;
      if (target.isDirty) {
        setPendingCloseConfirm({ mode: 'single', docIds: [docId] });
        return;
      }
      forceCloseDocTab(docId);
    },
    [forceCloseDocTab]
  );

  const handlePrevPhoto = useCallback(() => {
    if (docsRef.current.length <= 1) return;
    const idx = docsRef.current.findIndex((d) => d.id === activeDocIdRef.current);
    const prevIdx = (idx - 1 + docsRef.current.length) % docsRef.current.length;
    handleSelectDocTab(docsRef.current[prevIdx].id);
  }, [handleSelectDocTab]);

  const handleNextPhoto = useCallback(() => {
    if (docsRef.current.length <= 1) return;
    const idx = docsRef.current.findIndex((d) => d.id === activeDocIdRef.current);
    const nextIdx = (idx + 1) % docsRef.current.length;
    handleSelectDocTab(docsRef.current[nextIdx].id);
  }, [handleSelectDocTab]);

  const handleSetRating = useCallback(
    (docId: string, rating: PhotoRating) => {
      updateDocById(docId, (doc) => {
        const nextLayers = doc.state.layers.map((l) =>
          l.type === 'image' ? ({ ...l, rating } as ImageLayer) : l
        );
        const nextState: ProjectState = {
          ...doc.state,
          project: { ...doc.state.project, updatedAt: Date.now() },
          layers: nextLayers,
        };
        const committed = doc.historyManager.commit(
          `评分调整 (${rating}★)`,
          nextState,
          'rating_change',
          doc.selectedLayerId
        );
        return {
          ...doc,
          state: nextState,
          isDirty: committed ? true : doc.isDirty,
          historyRevision: committed ? (doc.historyRevision ?? 0) + 1 : doc.historyRevision,
        };
      });
    },
    [updateDocById]
  );

  const handleSetCullFlag = useCallback(
    (docId: string, cullFlag: CullFlag) => {
      const labels: Record<CullFlag, string> = {
        pick: '精选 (Pick)',
        reject: '淘汰 (Reject)',
        unflagged: '取消选片标记',
      };
      updateDocById(docId, (doc) => {
        const nextState: ProjectState = {
          ...doc.state,
          project: {
            ...doc.state.project,
            cullFlag,
            updatedAt: Date.now(),
          },
        };
        const committed = doc.historyManager.commit(
          labels[cullFlag],
          nextState,
          'cull_flag_change',
          doc.selectedLayerId
        );
        return {
          ...doc,
          state: nextState,
          isDirty: committed ? true : doc.isDirty,
          historyRevision: committed ? (doc.historyRevision ?? 0) + 1 : doc.historyRevision,
        };
      });
    },
    [updateDocById]
  );

  const handleSetColorLabel = useCallback(
    (docId: string, colorLabel: ColorLabel) => {
      const labels: Record<ColorLabel, string> = {
        none: '清除颜色标签',
        red: '红色标签',
        yellow: '黄色标签',
        green: '绿色标签',
        blue: '蓝色标签',
        purple: '紫色标签',
      };
      updateDocById(docId, (doc) => {
        const nextState: ProjectState = {
          ...doc.state,
          project: {
            ...doc.state.project,
            colorLabel,
            updatedAt: Date.now(),
          },
        };
        const committed = doc.historyManager.commit(
          labels[colorLabel],
          nextState,
          'color_label_change',
          doc.selectedLayerId
        );
        return {
          ...doc,
          state: nextState,
          isDirty: committed ? true : doc.isDirty,
          historyRevision: committed ? (doc.historyRevision ?? 0) + 1 : doc.historyRevision,
        };
      });
    },
    [updateDocById]
  );

  const forceCloseRejectedDocs = useCallback(
    (rejectIds: string[]) => {
      if (rejectIds.length === 0) return;
      const rejectSet = new Set(rejectIds);
      const removed = docsRef.current.filter((d) => rejectSet.has(d.id));
      const remaining = docsRef.current.filter((d) => !rejectSet.has(d.id));
      if (remaining.length === 0) {
        for (const id of rejectIds) {
          forceCloseDocTab(id);
        }
        showToast(`已移除全部 ${rejectIds.length} 张淘汰照片`);
        return;
      }
      revokeOrphanBlobUrls(removed, remaining);
      evictOrphanRenderCache(removed, remaining);
      docsRef.current = remaining;
      setDocs(remaining);
      setSelectedFilmstripIds((prev) => prev.filter((id) => !rejectSet.has(id)));
      if (rejectSet.has(activeDocIdRef.current)) {
        const nextActive = remaining[0];
        activeDocIdRef.current = nextActive.id;
        setActiveDocId(nextActive.id);
      }
      showToast(`已从工作区移除 ${rejectIds.length} 张淘汰照片`);
    },
    [forceCloseDocTab, revokeOrphanBlobUrls, evictOrphanRenderCache, showToast]
  );

  const handleCloseRejectedDocs = useCallback(
    (rejectIds: string[]) => {
      if (rejectIds.length === 0) return;
      const hasDirty = docsRef.current.some(
        (d) => rejectIds.includes(d.id) && d.isDirty
      );
      if (hasDirty) {
        setPendingCloseConfirm({ mode: 'batch-reject', docIds: rejectIds });
        return;
      }
      forceCloseRejectedDocs(rejectIds);
    },
    [forceCloseRejectedDocs]
  );

  const handleOpenCompareMode = useCallback((preselectedIds: string[] = []) => {
    setCompareWorkspaceState({
      isOpen: true,
      preselectedIds,
    });
  }, []);

  const handleBatchExportPicks = useCallback((pickIds: string[]) => {
    setCompareWorkspaceState((prev) => ({ ...prev, isOpen: false }));
    setBatchExportIds(pickIds);
    setModal('batch-export');
  }, []);

  // Target ImageLayer & Asset
  const selectedLayer = useMemo(
    () => projectState.layers.find((l) => l.id === selectedLayerId) || null,
    [projectState.layers, selectedLayerId]
  );

  const targetImageLayer: ImageLayer | null = useMemo(() => {
    if (selectedLayer && selectedLayer.type === 'image') return selectedLayer;
    const fallback = [...projectState.layers]
      .reverse()
      .find((l): l is ImageLayer => l.type === 'image');
    return fallback ?? null;
  }, [selectedLayer, projectState.layers]);

  const targetAsset = targetImageLayer
    ? projectState.assets[targetImageLayer.assetId] ?? null
    : null;

  const targetSourceImage = targetImageLayer
    ? imageCache[targetImageLayer.assetId] ?? null
    : null;

  const selectedMask = useMemo(() => {
    if (!targetImageLayer?.masks) return null;
    return targetImageLayer.masks.find((m) => m.id === selectedMaskId) || null;
  }, [targetImageLayer, selectedMaskId]);

  const previewPointColorSwatch = useMemo(() => {
    if (inspectorTab !== 'adjust' || !previewPointColorId || !targetImageLayer?.pointColors) {
      return null;
    }
    return (
      targetImageLayer.pointColors.find((s) => s.id === previewPointColorId) ?? null
    );
  }, [inspectorTab, previewPointColorId, targetImageLayer]);

  const handleUpdateLayer = useCallback(
    (
      id: string,
      patch: Partial<Layer>,
      commitLabel?: string,
      actionType: HistoryActionType = 'layer_update'
    ) => {
      const doc = getActiveDoc();
      const next: ProjectState = {
        ...doc.state,
        project: { ...doc.state.project, updatedAt: Date.now() },
        layers: doc.state.layers.map((l) =>
          l.id === id ? ({ ...l, ...patch } as Layer) : l
        ),
      };
      if (commitLabel) {
        doc.historyManager.commit(commitLabel, next, actionType, doc.selectedLayerId);
      }
      updateDocById(doc.id, (d) => ({
        ...d,
        state: next,
        isDirty: true,
        historyRevision: commitLabel ? (d.historyRevision ?? 0) + 1 : d.historyRevision,
      }));
    },
    [getActiveDoc, updateDocById]
  );

  // Snapshots CRUD
  const handleCreateSnapshot = useCallback(
    (name: string) => {
      const doc = getActiveDoc();
      const snap: EditSnapshot = {
        id: createId('snap'),
        name,
        createdAt: Date.now(),
        summary: summarizeSnapshot(doc.state),
        state: toEditState(doc.state, doc.selectedLayerId),
      };
      updateDocById(doc.id, (d) => ({
        ...d,
        snapshots: [snap, ...d.snapshots],
        isDirty: true,
      }));
      showToast(`已创建快照「${name}」`);
    },
    [getActiveDoc, updateDocById, showToast]
  );

  const handleApplySnapshot = useCallback(
    (snapId: string) => {
      const doc = getActiveDoc();
      const found = doc.snapshots.find((s) => s.id === snapId);
      if (!found) return;
      clearLayerRenderCache();
      const restoredState: ProjectState = {
        project: JSON.parse(JSON.stringify(found.state.project)),
        layers: JSON.parse(JSON.stringify(found.state.layers)),
        assets: doc.state.assets,
        ...(doc.state.stackDocument
          ? {
              stackDocument: JSON.parse(
                JSON.stringify(doc.state.stackDocument)
              ),
            }
          : {}),
      };
      commitState(
        restoredState,
        `恢复快照: ${found.name}`,
        found.state.selectedLayerId ?? doc.selectedLayerId,
        'apply_snapshot'
      );
      showToast(`已恢复到快照「${found.name}」`);
    },
    [getActiveDoc, commitState, showToast]
  );

  const handleRenameSnapshot = useCallback(
    (snapId: string, name: string) => {
      updateActiveDoc((d) => ({
        ...d,
        snapshots: d.snapshots.map((s) => (s.id === snapId ? { ...s, name } : s)),
        isDirty: true,
      }));
    },
    [updateActiveDoc]
  );

  const handleDeleteSnapshot = useCallback(
    (snapId: string) => {
      updateActiveDoc((d) => ({
        ...d,
        snapshots: d.snapshots.filter((s) => s.id !== snapId),
        isDirty: true,
      }));
    },
    [updateActiveDoc]
  );

  // Local Mask CRUD
  const handleCreateMask = useCallback(
    (type: LocalMask['type']) => {
      if (!targetImageLayer) return;
      const existing = targetImageLayer.masks ?? [];
      const newMask =
        type === 'linear'
          ? createLinearMask(existing.length)
          : type === 'radial'
            ? createRadialMask(existing.length)
            : createBrushMask(existing.length);
      const nextMasks = [...existing, newMask];
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        `新建${newMask.name}`,
        'mask_create'
      );
      updateActiveDoc((d) => ({ ...d, selectedMaskId: newMask.id }));
      setInspectorTab('masks');
    },
    [targetImageLayer, handleUpdateLayer, updateActiveDoc]
  );

  const handleCreateMaskAtGeometry = useCallback(
    (
      type: 'linear' | 'radial',
      geometry: Partial<Pick<LocalMask, 'linear' | 'radial'>>,
      asTransaction = false
    ): string | null => {
      if (!targetImageLayer) return null;
      const doc = getActiveDoc();
      const currentImg = doc.state.layers.find(
        (l): l is ImageLayer => l.id === targetImageLayer.id && l.type === 'image'
      );
      if (!currentImg) return null;
      const existing = currentImg.masks ?? [];
      const baseMask =
        type === 'linear'
          ? createLinearMask(existing.length)
          : createRadialMask(existing.length);
      const newMask: LocalMask = {
        ...baseMask,
        ...(geometry.linear ? { linear: geometry.linear } : {}),
        ...(geometry.radial ? { radial: geometry.radial } : {}),
      };
      if (asTransaction) {
        doc.historyManager.beginTransaction(
          'mask_create',
          `新建${newMask.name}`,
          doc.state,
          doc.selectedLayerId
        );
      }
      const nextMasks = [...existing, newMask];
      const nextState: ProjectState = {
        ...doc.state,
        project: { ...doc.state.project, updatedAt: Date.now() },
        layers: doc.state.layers.map((l) =>
          l.id === currentImg.id ? ({ ...l, masks: nextMasks } as ImageLayer) : l
        ),
      };
      if (!asTransaction) {
        doc.historyManager.commit(
          `新建${newMask.name}`,
          nextState,
          'mask_create',
          doc.selectedLayerId
        );
      }
      updateDocById(doc.id, (d) => ({
        ...d,
        state: nextState,
        selectedMaskId: newMask.id,
        isDirty: true,
        historyRevision: asTransaction ? d.historyRevision : (d.historyRevision ?? 0) + 1,
      }));
      setInspectorTab('masks');
      return newMask.id;
    },
    [targetImageLayer, getActiveDoc, updateDocById]
  );

  const handleUpdateMask = useCallback(
    (maskId: string, patch: Partial<LocalMask>, commitLabel?: string) => {
      if (!targetImageLayer) return;
      const doc = getActiveDoc();
      const currentImg = doc.state.layers.find(
        (l): l is ImageLayer => l.id === targetImageLayer.id && l.type === 'image'
      );
      if (!currentImg) return;
      const nextMasks = (currentImg.masks ?? []).map((m) =>
        m.id === maskId ? { ...m, ...patch } : m
      );
      handleUpdateLayer(
        currentImg.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        commitLabel,
        'mask_update'
      );
    },
    [targetImageLayer, getActiveDoc, handleUpdateLayer]
  );

  const handleDeleteMask = useCallback(
    (maskId: string) => {
      if (!targetImageLayer) return;
      const nextMasks = (targetImageLayer.masks ?? []).filter((m) => m.id !== maskId);
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        '删除局部蒙版',
        'mask_delete'
      );
      updateActiveDoc((d) => ({
        ...d,
        selectedMaskId:
          d.selectedMaskId === maskId
            ? nextMasks[nextMasks.length - 1]?.id ?? null
            : d.selectedMaskId,
      }));
    },
    [targetImageLayer, handleUpdateLayer, updateActiveDoc]
  );

  const handleDuplicateMask = useCallback(
    (maskId: string) => {
      if (!targetImageLayer) return;
      const existing = targetImageLayer.masks ?? [];
      const source = existing.find((m) => m.id === maskId);
      if (!source) return;
      const copy = duplicateLocalMask(source);
      const idx = existing.findIndex((m) => m.id === maskId);
      const nextMasks = [...existing];
      nextMasks.splice(idx + 1, 0, copy);
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        `复制蒙版: ${source.name}`,
        'mask_create'
      );
      updateActiveDoc((d) => ({ ...d, selectedMaskId: copy.id }));
      showToast(`已复制蒙版「${copy.name}」`);
    },
    [targetImageLayer, handleUpdateLayer, updateActiveDoc, showToast]
  );

  const handleResetMaskAdjustments = useCallback(
    (maskId: string) => {
      if (!targetImageLayer) return;
      const existing = targetImageLayer.masks ?? [];
      const source = existing.find((m) => m.id === maskId);
      if (!source) return;
      const nextMasks = existing.map((m) =>
        m.id === maskId ? resetLocalMaskAdjustments(m) : m
      );
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        `重置蒙版调色: ${source.name}`,
        'mask_update'
      );
      showToast(`已重置「${source.name}」的局部调色参数`);
    },
    [targetImageLayer, handleUpdateLayer, showToast]
  );

  const handleMaskBrushStroke = useCallback(
    (maskId: string, stroke: MaskBrushStroke, commit: boolean) => {
      if (!targetImageLayer) return;
      const doc = getActiveDoc();
      const next: ProjectState = {
        ...doc.state,
        project: { ...doc.state.project, updatedAt: Date.now() },
        layers: doc.state.layers.map((l) => {
          if (l.id !== targetImageLayer.id || l.type !== 'image') return l;
          const imgLayer = l as ImageLayer;
          const masks = (imgLayer.masks ?? []).map((m) => {
            if (m.id !== maskId) return m;
            const prevStrokes = m.strokes ?? [];
            const exists = prevStrokes.some((s) => s.id === stroke.id);
            const nextStrokes = exists
              ? prevStrokes.map((s) => (s.id === stroke.id ? stroke : s))
              : [...prevStrokes, stroke];
            return { ...m, strokes: nextStrokes };
          });
          return { ...imgLayer, masks };
        }),
      };
      updateDocById(doc.id, (d) => ({ ...d, state: next, isDirty: true }));
      if (commit) {
        handleCommitTransaction('绘制画笔蒙版', 'mask_brush');
      }
    },
    [targetImageLayer, getActiveDoc, updateDocById, handleCommitTransaction]
  );

  // Retouching & Eraser-on-Retouch handlers
  const handleRetouchStroke = useCallback(
    (stroke: RetouchStroke, commit: boolean) => {
      if (!targetImageLayer) return;
      const doc = getActiveDoc();
      const next: ProjectState = {
        ...doc.state,
        project: { ...doc.state.project, updatedAt: Date.now() },
        layers: doc.state.layers.map((l) => {
          if (l.id !== targetImageLayer.id || l.type !== 'image') return l;
          const imgLayer = l as ImageLayer;
          const prev = imgLayer.retouchStrokes ?? [];
          const exists = prev.some((s) => s.id === stroke.id);
          const nextStrokes = exists
            ? prev.map((s) => (s.id === stroke.id ? stroke : s))
            : [...prev, stroke];
          return { ...imgLayer, retouchStrokes: nextStrokes };
        }),
      };
      updateDocById(doc.id, (d) => ({ ...d, state: next, isDirty: true }));
      if (commit) {
        const label =
          stroke.tool === 'heal'
            ? '修复画笔涂抹'
            : stroke.tool === 'clone'
              ? '仿制图章绘制'
              : stroke.tool === 'blur'
                ? '局部模糊画笔'
                : '局部锐化画笔';
        handleCommitTransaction(label, 'retouch_stroke');
      }
    },
    [targetImageLayer, getActiveDoc, updateDocById, handleCommitTransaction]
  );

  const handleEraseRetouchAt = useCallback(
    (nx: number, ny: number, radiusNorm: number) => {
      if (!targetImageLayer) return;
      const doc = getActiveDoc();
      const next: ProjectState = {
        ...doc.state,
        project: { ...doc.state.project, updatedAt: Date.now() },
        layers: doc.state.layers.map((l) => {
          if (l.id !== targetImageLayer.id || l.type !== 'image') return l;
          const imgLayer = l as ImageLayer;
          const strokes = (imgLayer.retouchStrokes ?? []).filter((st) => {
            const hit = st.points.some(
              (pt) => Math.hypot(pt.x - nx, pt.y - ny) <= radiusNorm * 1.5
            );
            return !hit;
          });
          return { ...imgLayer, retouchStrokes: strokes };
        }),
      };
      updateDocById(doc.id, (d) => ({ ...d, state: next, isDirty: true }));
    },
    [targetImageLayer, getActiveDoc, updateDocById]
  );

  const handleClearRetouchStrokes = useCallback(() => {
    if (!targetImageLayer || !(targetImageLayer.retouchStrokes?.length)) return;
    handleUpdateLayer(
      targetImageLayer.id,
      { retouchStrokes: [] } as Partial<ImageLayer>,
      '清空所有修复画笔笔触',
      'retouch_stroke'
    );
    showToast('已清除当前照片的修复与图章笔触');
  }, [targetImageLayer, handleUpdateLayer, showToast]);

  // Tool switching
  const handleSelectTool = useCallback(
    (tool: ToolType) => {
      if (tool === 'crop') {
        setCropAspect('free');
        setCropRect(
          createCenteredCropRect(
            projectState.project.width,
            projectState.project.height,
            'free'
          )
        );
        setStraightenAngle(0);
      } else if (tool === 'linear-mask' || tool === 'radial-mask') {
        setInspectorTab('masks');
        if (targetImageLayer) {
          const targetType = tool === 'linear-mask' ? 'linear' : 'radial';
          const existing =
            (targetImageLayer.masks ?? []).find(
              (m) => m.id === selectedMaskId && m.type === targetType
            ) ?? (targetImageLayer.masks ?? []).find((m) => m.type === targetType);
          updateActiveDoc((d) => ({
            ...d,
            selectedMaskId: existing ? existing.id : null,
          }));
        }
      }
      setActiveTool(tool);
    },
    [
      projectState.project.width,
      projectState.project.height,
      targetImageLayer,
      selectedMaskId,
      updateActiveDoc,
    ]
  );

  // Adjustments, Curves, HSL, Geometry
  const handleUpdateAdjustments = useCallback(
    (
      nextAdj: Adjustments,
      commitLabel?: string,
      actionType: HistoryActionType = 'adjust_exposure'
    ) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { adjustments: nextAdj } as Partial<ImageLayer>,
        commitLabel,
        actionType
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateCurves = useCallback(
    (nextCurves: ToneCurves, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { curves: nextCurves } as Partial<ImageLayer>,
        commitLabel,
        'adjust_curve'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateHsl = useCallback(
    (nextHsl: HslAdjustments, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { hsl: nextHsl } as Partial<ImageLayer>,
        commitLabel,
        'adjust_hsl'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateColorGrading = useCallback(
    (nextGrading: ColorGradingConfig, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { colorGrading: nextGrading } as Partial<ImageLayer>,
        commitLabel,
        'adjust_color_grading'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdatePointColors = useCallback(
    (nextPointColors: PointColorSwatch[], commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { pointColors: nextPointColors } as Partial<ImageLayer>,
        commitLabel,
        'adjust_point_color'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handlePickPointColor = useCallback(
    (r: number, g: number, b: number) => {
      if (!targetImageLayer) return;
      const existing = targetImageLayer.pointColors ?? [];
      const swatch = createPointColorFromRgb(r, g, b, createId('pc'));
      const next = [...existing.slice(-5), swatch];
      handleUpdateLayer(
        targetImageLayer.id,
        { pointColors: next } as Partial<ImageLayer>,
        `取样点颜色 ${swatch.sampleHex}`,
        'point_color_eyedropper'
      );
      setActivePointColorId(swatch.id);
      setInspectorTab('adjust');
      setActiveTool('move');
      showToast(`已取样目标色 ${swatch.sampleHex}（色相 ${Math.round(swatch.targetHue)}°）`);
    },
    [targetImageLayer, handleUpdateLayer, showToast]
  );

  const handleUpdateBloomLinked = useCallback(
    (intensity: number, commitLabel?: string) => {
      if (!targetImageLayer) return;
      const nextLab = cloneFilmLabConfig(targetImageLayer.filmLab);
      const clamped = clamp(Math.round(intensity), 0, 100);
      nextLab.effects.bloom = {
        ...nextLab.effects.bloom,
        enabled: clamped > 0,
        intensity: clamped,
      };
      if (clamped > 0) {
        nextLab.enabled = true;
      }
      handleUpdateLayer(
        targetImageLayer.id,
        { filmLab: nextLab } as Partial<ImageLayer>,
        commitLabel,
        'film_effect'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateGeometry = useCallback(
    (
      nextGeo: GeometryConfig,
      commitLabel?: string,
      actionType: HistoryActionType = 'adjust_geometry'
    ) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { geometry: nextGeo } as Partial<ImageLayer>,
        commitLabel,
        actionType
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const extractSourcePixelsForAnalysis = useCallback((): {
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  } | null => {
    if (!targetSourceImage) return null;
    const { width: natW, height: natH } = getImageSourceDimensions(targetSourceImage);
    if (!natW || !natH) return null;
    const scale = Math.min(1, 320 / Math.max(natW, natH));
    const sw = Math.max(16, Math.round(natW * scale));
    const sh = Math.max(16, Math.round(natH * scale));
    const off = document.createElement('canvas');
    off.width = sw;
    off.height = sh;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(targetSourceImage, 0, 0, sw, sh);
    return { rgba: ctx.getImageData(0, 0, sw, sh).data, width: sw, height: sh };
  }, [targetSourceImage]);

  const detectHorizonForCurrentImage = useCallback((): number | null => {
    const bundle = extractSourcePixelsForAnalysis();
    if (!bundle) return null;
    return autoDetectHorizonAngle(bundle.rgba, bundle.width, bundle.height);
  }, [extractSourcePixelsForAnalysis]);

  const handleAutoStraighten = useCallback(() => {
    if (!targetImageLayer) return;
    const bundle = extractSourcePixelsForAnalysis();
    if (!bundle) {
      showToast('请先等待照片加载完成', 'error');
      return;
    }
    const res = analyzeHorizonLine(bundle.rgba, bundle.width, bundle.height);
    setHorizonDetectionMeta({ angleDeg: res.angleDeg, confidence: res.confidence });
    if (res.lineNorm) {
      const midY = clamp((res.lineNorm.y1 + res.lineNorm.y2) * 0.5, 0.1, 0.9);
      setHorizonGuideLine({ x1: 0.14, y1: midY, x2: 0.86, y2: midY });
    }
    const geo = cloneGeometry(targetImageLayer.geometry);
    geo.straighten = res.angleDeg;
    handleUpdateGeometry(geo, `自动水平校正 (${res.angleDeg.toFixed(1)}°)`, 'auto_straighten');
    const confPct = Math.round(res.confidence * 100);
    if (res.confidence < 0.45) {
      showToast(
        `地平线检测 ${res.angleDeg > 0 ? '+' : ''}${res.angleDeg.toFixed(1)}°（置信度 ${confPct}% 偏低，可手动微调或画线校正）`
      );
    } else if (Math.abs(res.angleDeg) < 0.2) {
      showToast(`画面地平线已接近水平 0.0°（置信度 ${confPct}%）`);
    } else {
      showToast(
        `已自动拉平地平线 ${res.angleDeg > 0 ? '+' : ''}${res.angleDeg.toFixed(1)}°（置信度 ${confPct}%）`
      );
    }
  }, [targetImageLayer, extractSourcePixelsForAnalysis, handleUpdateGeometry, showToast]);

  const handleCommitHorizonLine = useCallback(
    (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
      if (!targetImageLayer) return;
      const aspect =
        targetImageLayer.transform.width / Math.max(1, targetImageLayer.transform.height);
      const deltaAngle = computeStraightenFromLine(p1, p2, aspect);
      const geo = cloneGeometry(targetImageLayer.geometry);
      const nextAngle = clamp(Math.round((geo.straighten + deltaAngle) * 10) / 10, -45, 45);
      geo.straighten = nextAngle;
      const midY = clamp((p1.y + p2.y) * 0.5, 0.08, 0.92);
      setHorizonGuideLine({ x1: 0.14, y1: midY, x2: 0.86, y2: midY });
      setHorizonDetectionMeta(null);
      handleUpdateGeometry(
        geo,
        `手动水平线校正 (${nextAngle > 0 ? '+' : ''}${nextAngle.toFixed(1)}°)`,
        'adjust_geometry'
      );
      showToast(`已按参考线拉直：水平 ${nextAngle > 0 ? '+' : ''}${nextAngle.toFixed(1)}°`);
    },
    [targetImageLayer, handleUpdateGeometry, showToast]
  );

  const handleAutoVerticalPerspective = useCallback(() => {
    if (!targetImageLayer) return;
    const bundle = extractSourcePixelsForAnalysis();
    if (!bundle) {
      showToast('请先等待照片加载完成', 'error');
      return;
    }
    const res = analyzeBuildingVerticals(bundle.rgba, bundle.width, bundle.height);
    setVerticalDetectionMeta({
      vertical: res.vertical,
      straighten: res.straighten,
      confidence: res.confidence,
    });
    const confPct = Math.round(res.confidence * 100);
    if (res.confidence < 0.25) {
      setVerticalGuides({ left: res.leftGuide, right: res.rightGuide });
      if (activeTool === 'geometry') setGeometryMode('vertical-guides');
      showToast(
        `建筑垂直特征较弱（置信度 ${confPct}%），已放置双线引导供手动贴合外墙边缘`
      );
      return;
    }
    const geo = cloneGeometry(targetImageLayer.geometry);
    geo.vertical = res.vertical;
    geo.straighten = res.straighten;
    setVerticalGuides({
      left: { x1: 0.25, y1: 0.14, x2: 0.25, y2: 0.86 },
      right: { x1: 0.75, y1: 0.14, x2: 0.75, y2: 0.86 },
    });
    handleUpdateGeometry(
      geo,
      `自动建筑垂直校正 (垂直 ${res.vertical})`,
      'auto_vertical_perspective'
    );
    showToast(
      `已校正建筑垂直线（垂直 ${res.vertical} · 水平 ${res.straighten.toFixed(1)}° · 置信度 ${confPct}%）`
    );
  }, [targetImageLayer, activeTool, extractSourcePixelsForAnalysis, handleUpdateGeometry, showToast]);

  const previewVerticalFromGuides = useMemo(() => {
    const aspect = targetImageLayer
      ? targetImageLayer.transform.width / Math.max(1, targetImageLayer.transform.height)
      : 1;
    return computeVerticalPerspectiveFromGuides(
      verticalGuides.left,
      verticalGuides.right,
      aspect
    );
  }, [verticalGuides, targetImageLayer]);

  const handleApplyVerticalGuides = useCallback(() => {
    if (!targetImageLayer) return;
    const geo = cloneGeometry(targetImageLayer.geometry);
    const nextVertical = clamp(geo.vertical + previewVerticalFromGuides.vertical, -100, 100);
    const nextStraighten = clamp(
      Math.round((geo.straighten + previewVerticalFromGuides.straighten) * 10) / 10,
      -45,
      45
    );
    geo.vertical = nextVertical;
    geo.straighten = nextStraighten;
    setVerticalGuides({
      left: { x1: 0.25, y1: 0.14, x2: 0.25, y2: 0.86 },
      right: { x1: 0.75, y1: 0.14, x2: 0.75, y2: 0.86 },
    });
    setVerticalDetectionMeta(null);
    handleUpdateGeometry(
      geo,
      `双线垂直透视校正 (垂直 ${nextVertical})`,
      'auto_vertical_perspective'
    );
    showToast(`已应用双线校正：垂直透视 ${nextVertical} · 水平 ${nextStraighten.toFixed(1)}°`);
  }, [targetImageLayer, previewVerticalFromGuides, handleUpdateGeometry, showToast]);

  const handleResetVerticalGuides = useCallback(() => {
    setVerticalGuides({
      left: { x1: 0.25, y1: 0.14, x2: 0.25, y2: 0.86 },
      right: { x1: 0.75, y1: 0.14, x2: 0.75, y2: 0.86 },
    });
  }, []);

  const handleAutoStraightenInCrop = useCallback(() => {
    const angle = detectHorizonForCurrentImage();
    if (angle === null) return;
    setStraightenAngle(Math.round(angle));
    showToast(`裁剪自动拉平角度：${angle > 0 ? '+' : ''}${angle.toFixed(1)}°`);
  }, [detectHorizonForCurrentImage, showToast]);

  const handleApplyLensProfile = useCallback(
    (enabled: boolean) => {
      if (!targetImageLayer) return;
      const baseGeo: GeometryConfig = {
        ...DEFAULT_GEOMETRY,
        ...targetImageLayer.geometry,
      };
      if (enabled) {
        const rec = recommendLensProfile(targetAsset?.exif);
        const nextGeo: GeometryConfig = {
          ...baseGeo,
          ...rec,
          autoLensProfile: true,
        };
        handleUpdateGeometry(nextGeo, '启用镜头配置文件校正', 'adjust_geometry');
        showToast(
          `已匹配镜头配置 (${targetAsset?.exif?.lensModel || targetAsset?.exif?.focalLength || '通用镜头'})`
        );
      } else {
        const nextGeo: GeometryConfig = {
          ...baseGeo,
          distortion: 0,
          vignette: 0,
          chromaticAberration: 0,
          autoLensProfile: false,
        };
        handleUpdateGeometry(nextGeo, '关闭镜头配置文件校正', 'adjust_geometry');
      }
    },
    [targetImageLayer, targetAsset, handleUpdateGeometry, showToast]
  );

  const handleResetAllAdjustments = useCallback(() => {
    if (!targetImageLayer) return;
    handleUpdateLayer(
      targetImageLayer.id,
      {
        adjustments: { ...DEFAULT_ADJUSTMENTS },
        curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
        hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
        colorGrading: cloneColorGrading(),
        pointColors: [],
        geometry: { ...DEFAULT_GEOMETRY },
        retouchStrokes: [],
        filter: { presetId: null, intensity: 100 },
        filmLab: createDefaultFilmLabConfig(),
      } as Partial<ImageLayer>,
      '重置当前照片全部参数',
      'reset_adjustments'
    );
    setActivePointColorId(null);
    setPreviewPointColorId(null);
    showToast('已重置当前照片的调色、分级、点颜色、曲线、HSL、几何、胶片与修图参数');
  }, [targetImageLayer, handleUpdateLayer, showToast]);

  const handleRunAutoEnhance = useCallback(
    (action: AutoEnhanceAction) => {
      if (!targetImageLayer || !targetSourceImage) {
        showToast('请先等待照片加载完成', 'error');
        return;
      }
      const { width: natW, height: natH } = getImageSourceDimensions(targetSourceImage);
      if (!natW || !natH) return;

      const maxDim = 360;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const sw = Math.max(8, Math.round(natW * scale));
      const sh = Math.max(8, Math.round(natH * scale));

      const off = document.createElement('canvas');
      off.width = sw;
      off.height = sh;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(targetSourceImage, 0, 0, sw, sh);
      const rgba = ctx.getImageData(0, 0, sw, sh).data;

      updateActiveDoc((d) => {
        if (d.preAutoBackup[targetImageLayer.id]) return d;
        return {
          ...d,
          preAutoBackup: {
            ...d.preAutoBackup,
            [targetImageLayer.id]: {
              ...DEFAULT_ADJUSTMENTS,
              ...targetImageLayer.adjustments,
            },
          },
        };
      });

      const isRaw = Boolean(targetAsset?.exif?.fileFormat.startsWith('RAW'));
      const currentAdj: Adjustments = {
        ...DEFAULT_ADJUSTMENTS,
        ...targetImageLayer.adjustments,
      };
      const nextAdj = autoAdjustEngine.applyAction(currentAdj, rgba, sw, sh, action, {
        isRaw,
        wbStrategy,
        exif: targetAsset?.exif,
      });

      const actionNames: Record<AutoEnhanceAction, string> = {
        all: '一键自动优化',
        brightness: '自动亮度',
        exposure: '自动曝光',
        contrast: '自动对比度',
        highlightsShadows: '自动高光与阴影',
        saturation: '自动饱和度',
        whiteBalance: '自动白平衡',
        sharpen: '自动锐化',
      };

      const actionTypes: Record<AutoEnhanceAction, HistoryActionType> = {
        all: 'auto_enhance',
        brightness: 'auto_brightness',
        exposure: 'auto_exposure',
        contrast: 'auto_contrast',
        highlightsShadows: 'auto_highlights_shadows',
        saturation: 'auto_saturation',
        whiteBalance: 'auto_white_balance',
        sharpen: 'auto_sharpen',
      };

      handleUpdateAdjustments(nextAdj, actionNames[action], actionTypes[action]);
      showToast(
        action === 'all'
          ? `已完成${actionNames[action]}（曝光 ${nextAdj.exposure >= 0 ? '+' : ''}${nextAdj.exposure.toFixed(2)} EV，对比 ${nextAdj.contrast}）`
          : `已应用${actionNames[action]}`
      );
    },
    [
      targetImageLayer,
      targetSourceImage,
      targetAsset,
      wbStrategy,
      updateActiveDoc,
      handleUpdateAdjustments,
      showToast,
    ]
  );

  const handleRestorePreAuto = useCallback(() => {
    if (!targetImageLayer) return;
    const saved = preAutoBackup[targetImageLayer.id];
    if (!saved) return;
    handleUpdateAdjustments({ ...saved }, '恢复自动调整前参数', 'restore_pre_auto');
    updateActiveDoc((d) => {
      const next = { ...d.preAutoBackup };
      delete next[targetImageLayer.id];
      return { ...d, preAutoBackup: next };
    });
    showToast('已恢复自动优化前的原始参数');
  }, [targetImageLayer, preAutoBackup, handleUpdateAdjustments, updateActiveDoc, showToast]);

  const handlePickWhiteBalance = useCallback(
    (r: number, g: number, b: number) => {
      if (!targetImageLayer) return;
      const wb = computeWhiteBalanceFromPixel(r, g, b);
      const nextAdj: Adjustments = {
        ...DEFAULT_ADJUSTMENTS,
        ...targetImageLayer.adjustments,
        temperature: wb.temperature,
        tint: wb.tint,
      };
      handleUpdateAdjustments(nextAdj, '白平衡吸管校准', 'white_balance_eyedropper');
      setActiveTool('move');
      showToast(
        `白平衡已校准：色温 ${wb.temperature > 0 ? '+' : ''}${wb.temperature}，色调 ${wb.tint > 0 ? '+' : ''}${wb.tint}`
      );
    },
    [targetImageLayer, handleUpdateAdjustments, showToast]
  );

  const handleCopyParams = useCallback(() => {
    if (!targetImageLayer) return;
    setCopiedParams(extractEditParams(targetImageLayer));
    showToast(`已复制「${targetImageLayer.name}」的调色与几何参数`);
  }, [targetImageLayer, showToast]);

  const handlePasteParams = useCallback(() => {
    if (!targetImageLayer || !copiedParams) return;
    const updated = applyEditParamsToLayer(targetImageLayer, copiedParams);
    handleUpdateLayer(
      targetImageLayer.id,
      {
        adjustments: updated.adjustments,
        curves: updated.curves,
        hsl: updated.hsl,
        colorGrading: updated.colorGrading,
        pointColors: updated.pointColors,
        geometry: updated.geometry,
        filter: updated.filter,
        filmLab: updated.filmLab,
      } as Partial<ImageLayer>,
      '粘贴调色参数',
      'paste_params'
    );
    showToast(`已将参数应用到「${targetImageLayer.name}」`);
  }, [targetImageLayer, copiedParams, handleUpdateLayer, showToast]);

  const handleBatchApplyEdits = useCallback(
    (targetIds: string[]) => {
      const sourceDoc = getActiveDoc();
      const params =
        copiedParams ?? (targetImageLayer ? extractEditParams(targetImageLayer) : null);
      if (!params) {
        showToast('当前没有可同步的调色参数', 'error');
        return;
      }
      const explicitOther = targetIds.filter((id) => id !== sourceDoc.id);
      const effectiveIds = new Set(
        explicitOther.length > 0
          ? explicitOther
          : docsRef.current.filter((d) => d.id !== sourceDoc.id).map((d) => d.id)
      );
      if (effectiveIds.size === 0) {
        showToast('工作区仅有当前一张照片，无需同步');
        return;
      }

      let syncedCount = 0;
      const nextDocs = docsRef.current.map((doc) => {
        if (!effectiveIds.has(doc.id)) return doc;
        let touched = false;
        const nextLayers = doc.state.layers.map((layer) => {
          if (layer.type !== 'image') return layer;
          touched = true;
          return applyEditParamsToLayer(layer, params);
        });
        if (!touched) return doc;
        syncedCount += 1;
        const nextState: ProjectState = {
          ...doc.state,
          project: { ...doc.state.project, updatedAt: Date.now() },
          layers: nextLayers,
        };
        doc.historyManager.commit(
          '批量同步调色参数',
          nextState,
          'paste_params',
          doc.selectedLayerId
        );
        return {
          ...doc,
          state: nextState,
          isDirty: true,
          historyRevision: (doc.historyRevision ?? 0) + 1,
        };
      });

      if (syncedCount > 0) {
        docsRef.current = nextDocs;
        setDocs(nextDocs);
        clearLayerRenderCache();
        showToast(`已将调色参数批量同步到 ${syncedCount} 张照片`);
      } else {
        showToast('目标照片中未找到可调色的图像图层', 'error');
      }
    },
    [getActiveDoc, copiedParams, targetImageLayer, showToast]
  );

  const handleChangeFilter = useCallback(
    (nextFilter: FilterConfig, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { filter: nextFilter } as Partial<ImageLayer>,
        commitLabel,
        nextFilter.presetId ? 'apply_filter' : 'clear_filter'
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateFilmLab = useCallback(
    (
      nextFilmLab: FilmLabConfig,
      commitLabel?: string,
      actionType: HistoryActionType = 'film_effect'
    ) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { filmLab: nextFilmLab } as Partial<ImageLayer>,
        commitLabel,
        actionType
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateFilmPoint = useCallback(
    (mode: 'vignette' | 'lightLeak', nx: number, ny: number) => {
      if (!targetImageLayer) return;
      const base = cloneFilmLabConfig(targetImageLayer.filmLab);
      base.enabled = true;
      if (mode === 'vignette') {
        base.effects.vignette = {
          ...base.effects.vignette,
          enabled: true,
          cx: Number(nx.toFixed(3)),
          cy: Number(ny.toFixed(3)),
        };
      } else {
        base.effects.lightLeak = {
          ...base.effects.lightLeak,
          enabled: true,
          x: Number(nx.toFixed(3)),
          y: Number(ny.toFixed(3)),
        };
      }
      handleUpdateLayer(targetImageLayer.id, { filmLab: base } as Partial<ImageLayer>);
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleSaveFilmRecipe = useCallback(
    (name: string, description: string, config: FilmLabConfig) => {
      const recipe: FilmRecipe = {
        id: createId('film_recipe'),
        name,
        description,
        createdAt: Date.now(),
        config: cloneFilmLabConfig(config),
      };
      setFilmRecipes((prev) => {
        const next = [recipe, ...prev];
        saveCustomFilmRecipes(next);
        return next;
      });
      showToast(`已保存胶片配方「${name}」`);
    },
    [showToast]
  );

  const handleDeleteFilmRecipe = useCallback((id: string) => {
    setFilmRecipes((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveCustomFilmRecipes(next);
      return next;
    });
  }, []);

  const handleImportFilmRecipe = useCallback(
    (recipe: FilmRecipe) => {
      setFilmRecipes((prev) => {
        const next = [recipe, ...prev];
        saveCustomFilmRecipes(next);
        return next;
      });
      if (targetImageLayer) {
        handleUpdateFilmLab(
          cloneFilmLabConfig(recipe.config),
          `导入并应用配方: ${recipe.name}`,
          'film_recipe'
        );
      }
      showToast(`已导入胶片配方「${recipe.name}」`);
    },
    [targetImageLayer, handleUpdateFilmLab, showToast]
  );

  const handleSaveCustomPreset = useCallback(
    (name: string, adjustments: Adjustments) => {
      const preset: FilterPreset = {
        id: createId('preset'),
        name,
        category: '自定义',
        adjustments: { ...adjustments },
        isCustom: true,
      };
      setCustomPresets((prev) => {
        const next = [...prev, preset];
        saveCustomPresets(next);
        return next;
      });
      showToast(`已保存自定义预设「${name}」`);
    },
    [showToast]
  );

  const handleDeleteCustomPreset = useCallback((id: string) => {
    setCustomPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveCustomPresets(next);
      return next;
    });
  }, []);

  // Open new document tab helper
  const openStateAsNewTab = useCallback(
    (
      state: ProjectState,
      layerId: string | null,
      historyLabel: string,
      actionType: HistoryActionType,
      thumbnailSrc: string,
      opts?: { historyMgr?: HistoryManager; snapshots?: EditSnapshot[] }
    ) => {
      const maxHist = loadMaxHistorySetting(50);
      const hm =
        opts?.historyMgr ??
        new HistoryManager(state, historyLabel, {
          actionType,
          maxHistory: maxHist,
          selectedLayerId: layerId,
        });
      const doc: WorkspaceDoc = {
        id: createId('doc'),
        state,
        historyManager: hm,
        historyRevision: 0,
        snapshots: opts?.snapshots ?? [],
        selectedLayerId: layerId,
        selectedMaskId: null,
        isDirty: false,
        zoom: 0.45,
        pan: { x: 0, y: 0 },
        thumbnailSrc,
        preAutoBackup: {},
      };
      const nextDocs = [...docsRef.current, doc];
      docsRef.current = nextDocs;
      setDocs(nextDocs);
      activeDocIdRef.current = doc.id;
      setActiveDocId(doc.id);
      setTimeout(() => {
        fitCanvasToViewport(state.project.width, state.project.height, doc.id);
      }, 20);
    },
    [fitCanvasToViewport]
  );

  // File operations
  const handleCreateBlankProject = (opts: {
    name: string;
    width: number;
    height: number;
    dpi: number;
    background: CanvasBackground;
  }) => {
    const blank = createBlankProject(opts);
    setModal(null);
    openStateAsNewTab(
      blank,
      null,
      `新建画布 ${opts.width}×${opts.height}`,
      'new_canvas',
      ''
    );
  };

  const handleOpenOrAddSample = (sample: SamplePhoto, asLayer: boolean) => {
    setModal(null);
    setRecentFiles(
      recordRecentFile({
        id: sample.id,
        name: sample.title,
        width: sample.width,
        height: sample.height,
        format: sample.exif.fileFormat,
        openedAt: Date.now(),
        thumbnailSrc: sample.src,
        isSample: true,
        sampleId: sample.id,
      })
    );

    if (asLayer) {
      const { state, layerId } = addImageLayerToProject(projectState, {
        name: sample.title,
        src: sample.src,
        width: sample.width,
        height: sample.height,
        exif: sample.exif,
      });
      commitState(state, `导入图层: ${sample.title}`, layerId, 'layer_add');
      setInspectorTab('layers');
      setActiveTool('move');
    } else {
      const { state, layerId } = createProjectFromImage({
        name: sample.title,
        src: sample.src,
        width: sample.width,
        height: sample.height,
        exif: sample.exif,
      });
      openStateAsNewTab(
        state,
        layerId,
        `打开示例: ${sample.title}`,
        'open_image',
        sample.src
      );
    }
  };

  const handleSaveLcpForDoc = useCallback(
    async (docId: string): Promise<boolean> => {
      try {
        const doc = docsRef.current.find((d) => d.id === docId) ?? getActiveDoc();
        const portableState = await ensureProjectAssetsSerializable(doc.state);
        const json = serializeProjectToLcp(
          portableState,
          doc.historyManager.toSerialized(),
          serializeSnapshots(doc.snapshots)
        );
        const safeName = (doc.state.project.name || 'LiteCanvas项目').replace(
          /[\\/:*?"<>|]/g,
          '_'
        );
        const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
        if (desktop?.isElectron && desktop.saveFileDialog) {
          const bytes = new TextEncoder().encode(json);
          const res = await desktop.saveFileDialog({
            defaultName: `${safeName}.lcp`,
            filters: [{ name: 'LiteCanvas 工程文件', extensions: ['lcp'] }],
            data: bytes,
          });
          if (res.canceled) return false;
        } else {
          const blob = new Blob([json], { type: 'application/json' });
          triggerFileDownload(blob, `${safeName}.lcp`);
        }
        updateDocById(doc.id, (d) => ({ ...d, isDirty: false }));
        showToast(`已保存项目文件 ${safeName}.lcp`);
        return true;
      } catch {
        showToast('保存项目文件失败', 'error');
        return false;
      }
    },
    [getActiveDoc, updateDocById, showToast]
  );

  const handleSaveLcpProject = useCallback(async () => {
    await handleSaveLcpForDoc(activeDocIdRef.current);
  }, [handleSaveLcpForDoc]);

  const handleSaveWorkspaceLcp = useCallback(async () => {
    try {
      const currentDocs = docsRef.current;
      const activeIdx = Math.max(
        0,
        currentDocs.findIndex((d) => d.id === activeDocIdRef.current)
      );
      const workspaceDocs = await Promise.all(
        currentDocs.map(async (d) => ({
          state: await ensureProjectAssetsSerializable(d.state),
          history: d.historyManager.toSerialized(),
          snapshots: serializeSnapshots(d.snapshots),
          selectedLayerId: d.selectedLayerId,
          selectedMaskId: d.selectedMaskId,
        }))
      );
      const json = serializeWorkspaceToLcp(workspaceDocs, activeIdx);
      const fileName = 'LiteCanvas_工作区.lcp';
      const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
      if (desktop?.isElectron && desktop.saveFileDialog) {
        const bytes = new TextEncoder().encode(json);
        const res = await desktop.saveFileDialog({
          defaultName: fileName,
          filters: [{ name: 'LiteCanvas 工作区文件', extensions: ['lcp'] }],
          data: bytes,
        });
        if (res.canceled) return;
      } else {
        const blob = new Blob([json], { type: 'application/json' });
        triggerFileDownload(blob, fileName);
      }
      const nextDocs = docsRef.current.map((d) => ({ ...d, isDirty: false }));
      docsRef.current = nextDocs;
      setDocs(nextDocs);
      showToast(`已保存整个工作区 (${workspaceDocs.length} 个文档)`);
    } catch {
      showToast('保存工作区文件失败', 'error');
    }
  }, [showToast]);

  const handleConfirmSaveAndClose = useCallback(async () => {
    if (!pendingCloseConfirm) return;
    const { mode, docIds } = pendingCloseConfirm;
    const dirtyTargets = docsRef.current.filter(
      (d) => docIds.includes(d.id) && d.isDirty
    );
    for (const d of dirtyTargets) {
      const saved = await handleSaveLcpForDoc(d.id);
      if (!saved) return;
    }
    setPendingCloseConfirm(null);
    if (mode === 'batch-reject') {
      forceCloseRejectedDocs(docIds);
    } else if (docIds[0]) {
      forceCloseDocTab(docIds[0]);
    }
  }, [pendingCloseConfirm, handleSaveLcpForDoc, forceCloseRejectedDocs, forceCloseDocTab]);

  const handleConfirmDiscardAndClose = useCallback(() => {
    if (!pendingCloseConfirm) return;
    const { mode, docIds } = pendingCloseConfirm;
    setPendingCloseConfirm(null);
    if (mode === 'batch-reject') {
      forceCloseRejectedDocs(docIds);
    } else if (docIds[0]) {
      forceCloseDocTab(docIds[0]);
    }
  }, [pendingCloseConfirm, forceCloseRejectedDocs, forceCloseDocTab]);

  const openLcpContent = useCallback(
    (rawText: string) => {
      const bundle = parseProjectBundleFromLcp(rawText);
      if (bundle.kind === 'workspace' && bundle.docs && bundle.docs.length > 0) {
        const maxHist = loadMaxHistorySetting(50);
        const loadedDocs: WorkspaceDoc[] = bundle.docs.map((entry) => {
          const firstImg = entry.state.layers.find(
            (l): l is ImageLayer => l.type === 'image'
          );
          const mgr =
            (entry.history &&
              HistoryManager.fromSerialized(entry.history, entry.state.assets)) ||
            new HistoryManager(entry.state, `打开项目: ${entry.state.project.name}`, {
              actionType: 'open_project',
              maxHistory: maxHist,
              selectedLayerId: entry.selectedLayerId ?? firstImg?.id ?? null,
            });
          mgr.setMaxHistory(loadMaxHistorySetting(mgr.maxHistory));
          const selId =
            entry.selectedLayerId ??
            mgr.currentState?.selectedLayerId ??
            firstImg?.id ??
            entry.state.layers[0]?.id ??
            null;
          const hydratedSnapshots = hydrateSnapshots(
            entry.snapshots,
            entry.state.assets
          );
          const thumb = firstImg
            ? entry.state.assets[firstImg.assetId]?.src ?? ''
            : '';
          return {
            id: createId('doc'),
            state: entry.state,
            historyManager: mgr,
            historyRevision: 0,
            snapshots: hydratedSnapshots,
            selectedLayerId: selId,
            selectedMaskId: entry.selectedMaskId ?? null,
            isDirty: false,
            zoom: 0.45,
            pan: { x: 0, y: 0 },
            thumbnailSrc: thumb,
            preAutoBackup: {},
          };
        });
        const activeIdx = Math.max(
          0,
          Math.min(bundle.activeDocIndex ?? 0, loadedDocs.length - 1)
        );
        const activeLoaded = loadedDocs[activeIdx];
        const canReplaceWorkspace = docsRef.current.every((d) => !d.isDirty);
        if (canReplaceWorkspace) {
          revokeOrphanBlobUrls(docsRef.current, loadedDocs);
        }
        const nextDocs = canReplaceWorkspace
          ? loadedDocs
          : [...docsRef.current, ...loadedDocs];
        docsRef.current = nextDocs;
        setDocs(nextDocs);
        activeDocIdRef.current = activeLoaded.id;
        setActiveDocId(activeLoaded.id);
        setTimeout(() => {
          fitCanvasToViewport(
            activeLoaded.state.project.width,
            activeLoaded.state.project.height,
            activeLoaded.id
          );
        }, 20);
        showToast(`已打开工作区项目（${loadedDocs.length} 个标签页）`);
        return;
      }

      const firstImg = bundle.state.layers.find(
        (l): l is ImageLayer => l.type === 'image'
      );
      const mgr =
        bundle.history &&
        HistoryManager.fromSerialized(bundle.history, bundle.state.assets);
      const selId =
        mgr?.currentState?.selectedLayerId ??
        firstImg?.id ??
        bundle.state.layers[0]?.id ??
        null;
      const hydratedSnapshots = hydrateSnapshots(
        bundle.snapshots,
        bundle.state.assets
      );
      const thumb = firstImg
        ? bundle.state.assets[firstImg.assetId]?.src ?? ''
        : '';
      openStateAsNewTab(
        bundle.state,
        selId,
        `打开项目: ${bundle.state.project.name}`,
        'open_project',
        thumb,
        {
          ...(mgr ? { historyMgr: mgr } : {}),
          ...(hydratedSnapshots.length > 0
            ? { snapshots: hydratedSnapshots }
            : {}),
        }
      );
      showToast(`已打开项目「${bundle.state.project.name}」`);
    },
    [fitCanvasToViewport, openStateAsNewTab, revokeOrphanBlobUrls, showToast]
  );

  useEffect(() => {
    const desktop =
      typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (!desktop?.onOpenLcpFile) return;
    return desktop.onOpenLcpFile((payload) => {
      try {
        openLcpContent(payload.content);
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : `无法打开项目「${payload.fileName}」`,
          'error'
        );
      }
    });
  }, [openLcpContent, showToast]);

  const swapAssetSourceInDocs = useCallback(
    async (
      assetId: string,
      next: {
        src: string;
        imageBitmap?: ImageBitmap;
        width: number;
        height: number;
        rawStage: RawPipelineStage;
        exif: import('./types/editor').ExifMetadata;
        filePath?: string;
      }
    ) => {
      const stillReferenced = docsRef.current.some((d) =>
        Boolean(d.state.assets[assetId])
      );
      if (!stillReferenced) {
        if (next.src.startsWith('blob:')) URL.revokeObjectURL(next.src);
        return;
      }

      let resolvedSource: import('./engine/canvasRenderer').CachedImageSource | undefined =
        next.imageBitmap;
      if (!resolvedSource) {
        resolvedSource = await new Promise<HTMLImageElement | undefined>((resolve) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = () => resolve(undefined);
          el.src = next.src;
        });
      }
      if (!resolvedSource) return;

      const oldBlobUrls: string[] = [];
      const nextDocs = docsRef.current.map((doc) => {
        const existingAsset = doc.state.assets[assetId];
        if (!existingAsset) return doc;
        if (existingAsset.src?.startsWith('blob:') && existingAsset.src !== next.src) {
          oldBlobUrls.push(existingAsset.src);
        }

        const nextAsset = {
          ...existingAsset,
          src: next.src,
          naturalWidth: next.width,
          naturalHeight: next.height,
          rawStage: next.rawStage,
          ...(next.filePath ? { sourceFilePath: next.filePath } : {}),
          exif: {
            ...(existingAsset.exif || {}),
            ...next.exif,
            rawParams: {
              ...(existingAsset.exif?.rawParams || {}),
              ...(next.exif.rawParams || {}),
              rawStage: next.rawStage,
            },
          },
        };

        // If project canvas opened at Stage-A preview dimensions (smaller than sensor/full)
        // and user hasn't cropped/resized canvas yet, upgrade canvas & layer transform smoothly.
        const singleImgLayer =
          doc.state.layers.length === 1 && doc.state.layers[0].type === 'image'
            ? doc.state.layers[0]
            : null;
        const canExpandProjectDims =
          Boolean(singleImgLayer) &&
          singleImgLayer!.assetId === assetId &&
          (existingAsset.rawStage === 'embedded-preview' ||
            existingAsset.rawStage === 'working-proxy') &&
          next.width > doc.state.project.width &&
          Math.abs(
            doc.state.project.width / Math.max(1, doc.state.project.height) -
              next.width / Math.max(1, next.height)
          ) < 0.04;

        let nextProject = doc.state.project;
        let nextLayers = doc.state.layers;
        let nextZoom = doc.zoom;
        if (canExpandProjectDims && singleImgLayer) {
          const rx = next.width / Math.max(1, doc.state.project.width);
          const ry = next.height / Math.max(1, doc.state.project.height);
          nextProject = {
            ...doc.state.project,
            width: next.width,
            height: next.height,
          };
          nextLayers = [
            {
              ...singleImgLayer,
              transform: {
                ...singleImgLayer.transform,
                x: singleImgLayer.transform.x * rx,
                y: singleImgLayer.transform.y * ry,
                width: singleImgLayer.transform.width * rx,
                height: singleImgLayer.transform.height * ry,
              },
            },
          ];
          nextZoom = doc.zoom / rx;
        }

        return {
          ...doc,
          zoom: nextZoom,
          state: {
            ...doc.state,
            project: nextProject,
            layers: nextLayers,
            assets: {
              ...doc.state.assets,
              [assetId]: nextAsset,
            },
          },
        };
      });

      docsRef.current = nextDocs;
      setDocs(nextDocs);
      setImageCache((prev) => ({ ...prev, [assetId]: resolvedSource! }));
      clearAssetRenderCache([assetId]);

      const liveRawBitmapUris = new Set<string>();
      for (const rd of nextDocs) {
        for (const a of Object.values(rd.state.assets)) {
          if (isRawBitmapUri(a.src)) liveRawBitmapUris.add(a.src);
        }
        if (isRawBitmapUri(rd.thumbnailSrc)) liveRawBitmapUris.add(rd.thumbnailSrc);
      }
      for (const u of oldBlobUrls) URL.revokeObjectURL(u);
      releaseOrphanRawBitmaps(liveRawBitmapUris);
    },
    []
  );

  const upgradeAssetToFullResolution = useCallback(
    async (assetId: string): Promise<boolean> => {
      const existingInFlight = rawUpgradePromiseMapRef.current.get(assetId);
      if (existingInFlight) return existingInFlight;

      const refEntry = rawSourceRefMapRef.current.get(assetId);
      if (!refEntry || refEntry.stage === 'full') return false;

      const promise = (async () => {
        setIsUpgradingRaw(true);
        try {
          const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
          if (desktop?.isElectron && desktop.decodeRaw && refEntry.filePath) {
            const decoded = await desktop.decodeRaw(refEntry.filePath, { halfSize: false });
            if (decoded) {
              let finalSrc = decoded.dataUrl || '';
              let imageBitmap: ImageBitmap | undefined;
              if (decoded.rgba && decoded.width > 0 && decoded.height > 0) {
                const reg = await registerRawRgbaAsBitmap(
                  decoded.rgba,
                  decoded.width,
                  decoded.height
                );
                finalSrc = reg.uri;
                imageBitmap = reg.imageBitmap;
              }
              const stage: RawPipelineStage = decoded.rawStage ?? 'full';
              await swapAssetSourceInDocs(assetId, {
                src: finalSrc,
                imageBitmap,
                width: decoded.width,
                height: decoded.height,
                rawStage: stage,
                filePath: refEntry.filePath,
                exif: {
                  ...decoded.exif,
                  width: decoded.width,
                  height: decoded.height,
                },
              });
              rawSourceRefMapRef.current.set(assetId, { ...refEntry, stage });
              return true;
            }
          }

          if (refEntry.file) {
            const loaded = await loadLocalImageFile(refEntry.file, { rawHalfSize: false });
            const stage: RawPipelineStage = loaded.rawStage ?? 'full';
            await swapAssetSourceInDocs(assetId, {
              src: loaded.dataUrl,
              imageBitmap: loaded.imageBitmap,
              width: loaded.width,
              height: loaded.height,
              rawStage: stage,
              filePath: loaded.filePath,
              exif: loaded.exif,
            });
            rawSourceRefMapRef.current.set(assetId, { ...refEntry, stage });
            return true;
          }
          return false;
        } catch {
          return false;
        } finally {
          rawUpgradePromiseMapRef.current.delete(assetId);
          if (rawUpgradePromiseMapRef.current.size === 0) {
            setIsUpgradingRaw(false);
          }
        }
      })();

      rawUpgradePromiseMapRef.current.set(assetId, promise);
      return promise;
    },
    [swapAssetSourceInDocs]
  );

  const openOrImportFile = async (file: File, asLayer: boolean) => {
    if (file.name.toLowerCase().endsWith('.lcp')) {
      try {
        const text = await file.text();
        openLcpContent(text);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '无法打开该 .lcp 项目文件',
          'error'
        );
      }
      return;
    }

    const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (isRawFileName(file.name)) {
      try {
        const fastPreview = await loadFastEmbeddedRawPreview(file);
        if (fastPreview) {
          const smallThumb = await createSmallThumbnailDataUrl(fastPreview.dataUrl, 160);
          const initW = fastPreview.sensorWidth || fastPreview.width;
          const initH = fastPreview.sensorHeight || fastPreview.height;
          let createdAssetId = '';
          if (asLayer) {
            const { state } = addImageLayerToProject(projectState, {
              name: fastPreview.name,
              src: fastPreview.dataUrl,
              width: initW,
              height: initH,
              rawStage: 'embedded-preview',
              sourceFilePath: fastPreview.filePath,
              exif: fastPreview.exif,
            });
            const keys = Object.keys(state.assets);
            createdAssetId = keys[keys.length - 1] || '';
            const layerId = state.layers[state.layers.length - 1]?.id;
            commitState(state, `导入图层: ${fastPreview.name}`, layerId, 'layer_add');
            setInspectorTab('layers');
            setActiveTool('move');
          } else {
            const { state, layerId } = createProjectFromImage({
              name: fastPreview.name,
              src: fastPreview.dataUrl,
              width: initW,
              height: initH,
              rawStage: 'embedded-preview',
              sourceFilePath: fastPreview.filePath,
              exif: fastPreview.exif,
            });
            createdAssetId = Object.keys(state.assets)[0] || '';
            openStateAsNewTab(
              state,
              layerId,
              `打开照片: ${fastPreview.name}`,
              'open_image',
              smallThumb || fastPreview.dataUrl
            );
          }

          if (createdAssetId) {
            rawSourceRefMapRef.current.set(createdAssetId, {
              file,
              filePath: fastPreview.filePath,
              stage: 'embedded-preview',
            });
            showToast(
              `已秒开预览「${fastPreview.name}」(${initW}×${initH})，正在后台显影传感器数据…`
            );
            void (async () => {
              try {
                const decoded = await loadLocalImageFile(file, {
                  rawHalfSize: desktop?.isElectron ? false : 'auto',
                });
                const stage: RawPipelineStage = decoded.rawStage ?? 'full';
                await swapAssetSourceInDocs(createdAssetId, {
                  src: decoded.dataUrl,
                  imageBitmap: decoded.imageBitmap,
                  width: decoded.width,
                  height: decoded.height,
                  rawStage: stage,
                  filePath: decoded.filePath || fastPreview.filePath,
                  exif: decoded.exif,
                });
                rawSourceRefMapRef.current.set(createdAssetId, {
                  file,
                  filePath: decoded.filePath || fastPreview.filePath,
                  stage,
                });
                setRecentFiles(
                  recordRecentFile({
                    id: `recent_${decoded.name}`,
                    name: decoded.name,
                    width: decoded.width,
                    height: decoded.height,
                    format: decoded.exif.fileFormat,
                    openedAt: Date.now(),
                    thumbnailSrc: smallThumb,
                    ...(decoded.filePath ? { filePath: decoded.filePath } : {}),
                    exif: decoded.exif,
                  })
                );
              } catch {
                // Keep embedded preview active if background RAW decode fails
              }
            })();
          }
          return;
        }
      } catch {
        // Fall back to direct decode below
      }
    }

    try {
      const loaded = await loadLocalImageFile(file, {
        rawHalfSize: desktop?.isElectron ? false : 'auto',
      });
      const smallThumb = await createSmallThumbnailDataUrl(loaded.dataUrl, 160);
      setRecentFiles(
        recordRecentFile({
          id: `recent_${loaded.name}`,
          name: loaded.name,
          width: loaded.width,
          height: loaded.height,
          format: loaded.exif.fileFormat,
          openedAt: Date.now(),
          thumbnailSrc: smallThumb,
          ...(loaded.filePath ? { filePath: loaded.filePath } : {}),
          exif: loaded.exif,
        })
      );
      setPhotoCatalog(
        upsertPhotoCatalogEntries([
          {
            id: `opened_${loaded.name}_${loaded.exif.fileSizeBytes || loaded.width}`,
            title: loaded.name,
            sourceType: 'recent',
            scannedAt: Date.now(),
            exif: loaded.exif,
          },
        ])
      );

      let createdAssetId = '';
      if (asLayer) {
        const { state, layerId } = addImageLayerToProject(projectState, {
          name: loaded.name,
          src: loaded.dataUrl,
          width: loaded.width,
          height: loaded.height,
          rawStage: loaded.rawStage,
          sourceFilePath: loaded.filePath,
          exif: loaded.exif,
        });
        const keys = Object.keys(state.assets);
        createdAssetId = keys[keys.length - 1] || '';
        commitState(state, `导入图层: ${loaded.name}`, layerId, 'layer_add');
        setInspectorTab('layers');
        setActiveTool('move');
      } else {
        const { state, layerId } = createProjectFromImage({
          name: loaded.name,
          src: loaded.dataUrl,
          width: loaded.width,
          height: loaded.height,
          rawStage: loaded.rawStage,
          sourceFilePath: loaded.filePath,
          exif: loaded.exif,
        });
        createdAssetId = Object.keys(state.assets)[0] || '';
        openStateAsNewTab(
          state,
          layerId,
          `打开照片: ${loaded.name}`,
          'open_image',
          smallThumb || loaded.dataUrl
        );
      }

      const isRaw = Boolean(loaded.exif?.fileFormat?.startsWith('RAW'));
      if (isRaw && createdAssetId && loaded.rawStage && loaded.rawStage !== 'full') {
        rawSourceRefMapRef.current.set(createdAssetId, {
          file,
          filePath: loaded.filePath,
          stage: loaded.rawStage,
        });
      }
      if (
        isRaw &&
        (loaded.decodeEngine === 'libraw-native' ||
          loaded.decodeEngine === 'dcraw-emu' ||
          loaded.decodeEngine === 'libraw' ||
          loaded.decodeEngine === 'libraw-wasm' ||
          loaded.decodeEngine === 'dcraw')
      ) {
        const engineLabel =
          loaded.decodeEngine === 'libraw-native'
            ? 'LibRaw 原生多线程 C++ 引擎'
            : loaded.decodeEngine === 'dcraw-emu'
              ? 'dcraw_emu 多线程传感器引擎'
              : loaded.decodeEngine === 'dcraw'
                ? 'dcraw 备用引擎'
                : 'LibRaw 0.22.1 传感器引擎';
        showToast(
          loaded.warning
            ? `已通过 ${engineLabel}显影「${loaded.name}」(${loaded.width}×${loaded.height})：${loaded.warning}`
            : `已通过 ${engineLabel}全分辨率显影「${loaded.name}」(${loaded.width}×${loaded.height})`
        );
      } else if (isRaw) {
        showToast(
          `已加载「${loaded.name}」内嵌全分辨率预览 (${loaded.width}×${loaded.height})${loaded.warning ? `（${loaded.warning}）` : ''}`
        );
      } else {
        showToast(`已加载「${loaded.name}」(${loaded.exif.fileFormat})`);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '无法读取该图片或 RAW 文件',
        'error'
      );
    }
  };

  const openDesktopAuthorizedPath = useCallback(
    async (fp: string, asLayer: boolean) => {
      const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
      if (!desktop?.readImageFileFromPath) return false;
      const baseName = fp.split(/[/\\]/).pop() || fp;

      // Stage A fast embedded JPEG preview for desktop RAWs before full-res native decode completes
      if (isRawFileName(fp) && desktop.extractRawPreview) {
        try {
          const preview = await desktop.extractRawPreview(fp);
          if (preview && preview.dataUrl && preview.width > 0 && preview.height > 0) {
            const smallThumb = await createSmallThumbnailDataUrl(preview.dataUrl, 160);
            const extUpper = (baseName.split('.').pop() || 'RAW').toUpperCase();
            const previewExif = {
              fileName: baseName,
              fileFormat: `RAW (${extUpper})`,
              width: preview.width,
              height: preview.height,
              bitDepth: 14,
              colorProfile: 'sRGB IEC61966-2.1',
              rawParams: {
                rawFormat: extUpper,
                decodeEngine: 'embedded-preview' as const,
                rawStage: 'embedded-preview' as const,
              },
            };
            let createdAssetId = '';
            if (asLayer) {
              const { state, layerId } = addImageLayerToProject(getActiveDoc().state, {
                name: baseName,
                src: preview.dataUrl,
                width: preview.width,
                height: preview.height,
                rawStage: 'embedded-preview',
                sourceFilePath: fp,
                exif: previewExif,
              });
              const keys = Object.keys(state.assets);
              createdAssetId = keys[keys.length - 1] || '';
              commitState(state, `导入图层: ${baseName}`, layerId, 'layer_add');
              setInspectorTab('layers');
              setActiveTool('move');
            } else {
              const { state, layerId } = createProjectFromImage({
                name: baseName,
                src: preview.dataUrl,
                width: preview.width,
                height: preview.height,
                rawStage: 'embedded-preview',
                sourceFilePath: fp,
                exif: previewExif,
              });
              createdAssetId = Object.keys(state.assets)[0] || '';
              openStateAsNewTab(
                state,
                layerId,
                `打开照片: ${baseName}`,
                'open_image',
                smallThumb || preview.dataUrl
              );
            }
            if (createdAssetId) {
              rawSourceRefMapRef.current.set(createdAssetId, {
                filePath: fp,
                stage: 'embedded-preview',
              });
              showToast(`已秒开预览「${baseName}」，后台原生多线程显影中…`);
              void upgradeAssetToFullResolution(createdAssetId);
            }
            return true;
          }
        } catch {
          // Fall through to full readImageFileFromPath below
        }
      }

      const loaded = await desktop.readImageFileFromPath(fp);
      if (!loaded) return false;
      let finalSrc = loaded.dataUrl || '';
      let registeredThumb = '';
      if (loaded.rgba && loaded.width > 0 && loaded.height > 0) {
        const reg = await registerRawRgbaAsBitmap(
          loaded.rgba,
          loaded.width,
          loaded.height
        );
        finalSrc = reg.uri;
        registeredThumb = reg.thumbnailDataUrl;
      }
      let finalW = loaded.width;
      let finalH = loaded.height;
      if (finalW <= 0 || finalH <= 0) {
        const dims = await resolveDataUrlDimensions(finalSrc);
        finalW = dims.width;
        finalH = dims.height;
      }
      const finalExif = {
        ...loaded.exif,
        width: finalW,
        height: finalH,
      };
      const smallThumb =
        registeredThumb || (await createSmallThumbnailDataUrl(finalSrc, 160));

      setRecentFiles(
        recordRecentFile({
          id: `recent_${loaded.name}`,
          name: loaded.name,
          width: finalW,
          height: finalH,
          format: finalExif.fileFormat,
          openedAt: Date.now(),
          thumbnailSrc: smallThumb,
          filePath: fp,
          exif: finalExif,
        })
      );
      setPhotoCatalog(
        upsertPhotoCatalogEntries([
          {
            id: `opened_${loaded.name}_${finalExif.fileSizeBytes || finalW}`,
            title: loaded.name,
            sourceType: 'recent',
            scannedAt: Date.now(),
            exif: finalExif,
          },
        ])
      );
      let createdAssetId = '';
      if (asLayer) {
        const { state, layerId } = addImageLayerToProject(getActiveDoc().state, {
          name: loaded.name,
          src: finalSrc,
          width: finalW,
          height: finalH,
          rawStage: loaded.rawStage,
          sourceFilePath: fp,
          exif: finalExif,
        });
        const keys = Object.keys(state.assets);
        createdAssetId = keys[keys.length - 1] || '';
        commitState(state, `导入图层: ${loaded.name}`, layerId, 'layer_add');
        setInspectorTab('layers');
        setActiveTool('move');
      } else {
        const { state, layerId } = createProjectFromImage({
          name: loaded.name,
          src: finalSrc,
          width: finalW,
          height: finalH,
          rawStage: loaded.rawStage,
          sourceFilePath: fp,
          exif: finalExif,
        });
        createdAssetId = Object.keys(state.assets)[0] || '';
        openStateAsNewTab(
          state,
          layerId,
          `打开照片: ${loaded.name}`,
          'open_image',
          smallThumb || finalSrc
        );
      }
      const isRaw = Boolean(finalExif?.fileFormat?.startsWith('RAW'));
      if (isRaw && createdAssetId && loaded.rawStage && loaded.rawStage !== 'full') {
        rawSourceRefMapRef.current.set(createdAssetId, {
          filePath: fp,
          stage: loaded.rawStage,
        });
      }
      if (
        isRaw &&
        (loaded.decodeEngine === 'libraw-native' ||
          loaded.decodeEngine === 'dcraw-emu' ||
          loaded.decodeEngine === 'libraw' ||
          loaded.decodeEngine === 'dcraw')
      ) {
        const engineLabel =
          loaded.decodeEngine === 'libraw-native'
            ? 'LibRaw 原生多线程 C++ 引擎'
            : loaded.decodeEngine === 'dcraw-emu'
              ? 'dcraw_emu 多线程传感器引擎'
              : loaded.decodeEngine === 'libraw'
                ? 'LibRaw 0.22.1 传感器引擎'
                : 'dcraw 备用引擎';
        showToast(
          loaded.warning
            ? `已通过 ${engineLabel}显影「${loaded.name}」(${finalW}×${finalH})：${loaded.warning}`
            : `已通过 ${engineLabel}全分辨率显影「${loaded.name}」(${finalW}×${finalH})`
        );
      } else if (isRaw) {
        showToast(
          `已加载「${loaded.name}」内嵌预览 (${finalW}×${finalH})${loaded.warning ? `（${loaded.warning}）` : ''}`
        );
      } else {
        showToast(`已加载「${loaded.name}」(${finalExif.fileFormat})`);
      }
      return true;
    },
    [commitState, getActiveDoc, openStateAsNewTab, showToast, swapAssetSourceInDocs, upgradeAssetToFullResolution]
  );

  const handleOpenRecent = async (entry: RecentFileEntry) => {
    setModal(null);
    if (entry.isSample && entry.sampleId) {
      const found = SAMPLE_PHOTOS.find((s) => s.id === entry.sampleId);
      if (found) {
        handleOpenOrAddSample(found, false);
        return;
      }
    }
    const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (desktop?.isElectron && entry.filePath) {
      try {
        const opened = await openDesktopAuthorizedPath(entry.filePath, false);
        if (opened) return;
      } catch {
        // Fall through to open picker if file moved or unauthorized across session restart
      }
    }
    showToast(`请重新选择本地文件「${entry.name}」以全分辨率打开`);
    openImageInputRef.current?.click();
  };

  const handleTriggerOpenLocalFiles = async (asLayer: boolean) => {
    const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (desktop?.isElectron && desktop.pickFilesDialog && desktop.readImageFileFromPath) {
      try {
        const filePaths = await desktop.pickFilesDialog({
          title: asLayer ? '导入照片作为图层' : '打开照片或 RAW 文件',
          multiple: true,
          filterMode: 'all',
        });
        if (!filePaths || filePaths.length === 0) return;
        for (const fp of filePaths) {
          if (fp.toLowerCase().endsWith('.lcp')) continue;
          await openDesktopAuthorizedPath(fp, asLayer);
        }
        return;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '打开文件失败', 'error');
        return;
      }
    }

    if (asLayer) {
      importLayerInputRef.current?.click();
    } else {
      openImageInputRef.current?.click();
    }
  };

  const handleLocalImagePicked = async (
    e: React.ChangeEvent<HTMLInputElement>,
    asLayer: boolean
  ) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    for (const file of files) {
      await openOrImportFile(file, asLayer);
    }
  };

  const handleOpenLcpFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await openOrImportFile(file, false);
  };

  // Transform / Crop / Resize operations
  const handleConfirmCrop = () => {
    const next = applyCanvasCrop(projectState, cropRect, straightenAngle);
    commitState(
      next,
      `裁剪画布 (${next.project.width}×${next.project.height})`,
      undefined,
      'crop_canvas'
    );
    setActiveTool('move');
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  const handleRotate90 = (cw: boolean) => {
    const angle = cw ? 90 : -90;
    const next = rotateProjectCanvas(projectState, angle, true);
    commitState(
      next,
      cw ? '顺时针旋转 90°' : '逆时针旋转 90°',
      undefined,
      'rotate_canvas'
    );
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  const handleFlip = (axis: 'horizontal' | 'vertical') => {
    const next = flipProjectCanvas(projectState, axis);
    commitState(
      next,
      axis === 'horizontal' ? '水平翻转画布' : '垂直翻转画布',
      undefined,
      'flip_canvas'
    );
  };

  const handleApplyResize = (opts: {
    mode: 'image' | 'canvas';
    width: number;
    height: number;
    dpi: number;
  }) => {
    const next = resizeProject(projectState, opts);
    commitState(
      next,
      `${opts.mode === 'image' ? '调整图像大小' : '调整画布大小'} (${next.project.width}×${next.project.height})`,
      undefined,
      'resize_project'
    );
    setModal(null);
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  // Text / Shape / Paint
  const handlePlaceText = useCallback(
    (x?: number, y?: number) => {
      const doc = getActiveDoc();
      const { state, layerId } = addTextLayerToProject(doc.state, { x, y });
      commitState(state, '添加文字图层', layerId, 'layer_add');
      setActiveTool('move');
      setInspectorTab('layers');
    },
    [getActiveDoc, commitState]
  );

  const handlePlaceShape = useCallback(
    (kind: ShapeKind, x?: number, y?: number) => {
      const doc = getActiveDoc();
      const { state, layerId } = addShapeLayerToProject(doc.state, kind, {
        x,
        y,
        fillColor: shapeSettings.fillColor,
        strokeColor: shapeSettings.strokeColor,
        strokeWidth: shapeSettings.strokeWidth,
      });
      commitState(state, '添加形状图层', layerId, 'layer_add');
      setActiveTool('move');
      setInspectorTab('layers');
    },
    [getActiveDoc, shapeSettings, commitState]
  );

  const handlePaintStroke = useCallback(
    (stroke: PaintStroke, commit: boolean) => {
      const doc = getActiveDoc();
      const ensured = ensurePaintLayer(doc.state);
      const targetId = ensured.layerId;
      const next: ProjectState = {
        ...ensured.state,
        project: { ...ensured.state.project, updatedAt: Date.now() },
        layers: ensured.state.layers.map((l) => {
          if (l.id !== targetId || l.type !== 'paint') return l;
          const paint = l as PaintLayer;
          const exists = paint.strokes.some((s) => s.id === stroke.id);
          const strokes = exists
            ? paint.strokes.map((s) => (s.id === stroke.id ? stroke : s))
            : [...paint.strokes, stroke];
          return { ...paint, strokes };
        }),
      };
      updateDocById(doc.id, (d) => ({
        ...d,
        state: next,
        selectedLayerId: commit ? targetId : d.selectedLayerId,
        isDirty: true,
      }));
      if (commit) {
        handleCommitTransaction(
          stroke.mode === 'eraser' ? '橡皮擦涂抹' : '画笔绘制',
          'paint_stroke'
        );
      }
    },
    [getActiveDoc, updateDocById, handleCommitTransaction]
  );

  const handleDeleteSelectedLayer = useCallback(() => {
    const doc = getActiveDoc();
    if (!doc.selectedLayerId) return;
    const target = doc.state.layers.find((l) => l.id === doc.selectedLayerId);
    if (!target) return;
    const next = deleteLayer(doc.state, doc.selectedLayerId);
    const nextSel = next.layers[next.layers.length - 1]?.id ?? null;
    commitState(next, `删除图层: ${target.name}`, nextSel, 'layer_delete');
  }, [getActiveDoc, commitState]);

  const handleDuplicateSelectedLayer = useCallback(() => {
    const doc = getActiveDoc();
    if (!doc.selectedLayerId) return;
    const { state, layerId } = duplicateLayer(doc.state, doc.selectedLayerId);
    if (layerId) commitState(state, '复制图层', layerId, 'layer_duplicate');
  }, [getActiveDoc, commitState]);

  const handleZoomAction = useCallback(
    (action: 'in' | 'out' | 'fit' | '100' | '200' | '400') => {
      const doc = getActiveDoc();
      if (action === 'in') {
        updateDocById(doc.id, (d) => ({
          ...d,
          zoom: clamp(Number((d.zoom * 1.18).toFixed(3)), 0.05, 4),
        }));
      } else if (action === 'out') {
        updateDocById(doc.id, (d) => ({
          ...d,
          zoom: clamp(Number((d.zoom / 1.18).toFixed(3)), 0.05, 4),
        }));
      } else if (action === '100' || action === '200' || action === '400') {
        const z = action === '100' ? 1 : action === '200' ? 2 : 4;
        updateDocById(doc.id, (d) => ({ ...d, zoom: z, pan: { x: 0, y: 0 } }));
      } else {
        fitCanvasToViewport(doc.state.project.width, doc.state.project.height, doc.id);
      }
    },
    [getActiveDoc, updateDocById, fitCanvasToViewport]
  );

  // Single & Batch Export handler
  const writeBlobToOutput = async (
    blob: Blob,
    filename: string,
    dirHandle?: unknown,
    deduplicate = false
  ): Promise<boolean> => {
    const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
    if (
      desktop?.isElectron &&
      dirHandle &&
      typeof (dirHandle as { kind?: unknown; path?: unknown }).kind === 'string' &&
      (dirHandle as { kind?: string }).kind === 'electron-dir' &&
      typeof (dirHandle as { path?: unknown }).path === 'string'
    ) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await desktop.writeFile(
        (dirHandle as { path: string }).path,
        filename,
        bytes,
        { deduplicate }
      );
      return true;
    }

    if (
      dirHandle &&
      typeof (dirHandle as { getFileHandle?: unknown }).getFileHandle === 'function'
    ) {
      const fh = await (
        dirHandle as {
          getFileHandle: (
            n: string,
            o: { create: boolean }
          ) => Promise<{
            createWritable: () => Promise<{
              write: (b: Blob) => Promise<void>;
              close: () => Promise<void>;
            }>;
          }>;
        }
      ).getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    }

    if (desktop?.isElectron && desktop.saveFileDialog) {
      const ext = filename.split('.').pop()?.toLowerCase() || 'jpg';
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await desktop.saveFileDialog({
        defaultName: filename,
        filters: [{ name: `${ext.toUpperCase()} 图片`, extensions: [ext] }],
        data: bytes,
      });
      return !res.canceled;
    }

    triggerFileDownload(blob, filename);
    return true;
  };

  const ensureDocImagesLoaded = async (state: ProjectState): Promise<LoadedImageCache> => {
    const nextCache: LoadedImageCache = { ...imageCache };
    const missing = Object.values(state.assets).filter((a) => !nextCache[a.id]);
    await Promise.all(
      missing.map(
        (asset) =>
          new Promise<void>((resolve) => {
            const bm = getRegisteredRawBitmap(asset.src);
            if (bm) {
              nextCache[asset.id] = bm;
              resolve();
              return;
            }
            if (isRawBitmapUri(asset.src)) {
              resolve();
              return;
            }
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              nextCache[asset.id] = img;
              resolve();
            };
            img.onerror = () => resolve();
            img.src = asset.src;
          })
      )
    );
    return nextCache;
  };

  const prepareDocForFullResExport = useCallback(
    async (docId: string): Promise<{ state: ProjectState; cache: LoadedImageCache }> => {
      const current = docsRef.current.find((d) => d.id === docId) ?? getActiveDoc();
      const pendingAssetIds = Object.values(current.state.assets)
        .filter(
          (a) =>
            a.rawStage &&
            a.rawStage !== 'full' &&
            rawSourceRefMapRef.current.has(a.id)
        )
        .map((a) => a.id);

      if (pendingAssetIds.length > 0) {
        for (const aid of pendingAssetIds) {
          await upgradeAssetToFullResolution(aid);
        }
      }

      const refreshed = docsRef.current.find((d) => d.id === docId) ?? getActiveDoc();
      const cache = await ensureDocImagesLoaded(refreshed.state);
      return { state: refreshed.state, cache };
    },
    [getActiveDoc, upgradeAssetToFullResolution]
  );

  const runBatchExportList = async (
    targetIds: string[],
    opts: ExportModalOptions
  ) => {
    setIsExporting(true);
    batchCancelRef.current = false;
    try {
      let activeDirHandle = opts.directoryHandle;
      const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
      if (!activeDirHandle && desktop?.isElectron && desktop.pickDirectory) {
        const picked = await desktop.pickDirectory();
        if (!picked) {
          setIsExporting(false);
          return;
        }
        activeDirHandle = { kind: 'electron-dir', path: picked };
      }

      const targets = docsRef.current.filter((d) => targetIds.includes(d.id));
      const usedNames = new Set<string>();
      const failedItems: Array<{ id: string; title: string; error: string }> = [];
      let exportedCount = 0;

      setBatchExportProgress({
        total: targets.length,
        completed: 0,
        currentName: targets[0]?.state.project.name || '',
        cancelled: false,
        failedItems: [],
      });

      for (let i = 0; i < targets.length; i++) {
        if (batchCancelRef.current) {
          setBatchExportProgress((prev) =>
            prev ? { ...prev, cancelled: true } : prev
          );
          break;
        }
        const doc = targets[i];
        setBatchExportProgress({
          total: targets.length,
          completed: i,
          currentName: doc.state.project.name,
          cancelled: false,
          failedItems: [...failedItems],
        });

        try {
          const { state: exportState, cache } = await prepareDocForFullResExport(doc.id);
          const scaledDims = opts.maxLongEdgePx
            ? computeScaledDimensionsForLongEdge(
                exportState.project.width,
                exportState.project.height,
                opts.maxLongEdgePx
              )
            : undefined;
          const blob = await exportProjectToBlob(exportState, cache, allPresets, {
            format: opts.format,
            quality: opts.quality,
            scale: scaledDims ? 1 : opts.scale,
            targetWidth: scaledDims?.width,
            targetHeight: scaledDims?.height,
            dpi: opts.dpi,
            bitDepth: opts.bitDepth,
            embedIcc: opts.embedIcc,
            preserveExif: opts.preserveExif,
            stripGps: opts.stripGps,
            colorSpace: opts.colorSpace,
          });

          const outName = formatBatchExportFilename(opts.filenameTemplate, {
            baseName: doc.state.project.name || `photo_${i + 1}`,
            index: i,
            format: opts.format,
            usedNames,
          });

          const written = await writeBlobToOutput(
            blob,
            outName,
            activeDirHandle,
            true
          );
          if (written) {
            exportedCount++;
          }
        } catch (err) {
          failedItems.push({
            id: doc.id,
            title: doc.state.project.name,
            error: err instanceof Error ? err.message : '导出失败',
          });
        }
      }

      const wasCancelled = batchCancelRef.current;
      setBatchExportProgress({
        total: targets.length,
        completed: wasCancelled ? exportedCount : targets.length,
        currentName: '',
        cancelled: wasCancelled,
        failedItems,
      });

      if (failedItems.length === 0 && !wasCancelled) {
        setModal(null);
        setBatchExportProgress(null);
        if (exportedCount > 0) {
          showToast(
            `已完成批量导出 ${exportedCount} 张照片 (${opts.dpi} DPI · ${opts.colorSpace})`
          );
        }
      } else if (wasCancelled) {
        showToast(
          `已取消批量导出（已成功导出 ${exportedCount}/${targets.length} 张）`
        );
      } else {
        showToast(
          `批量导出完成：成功 ${exportedCount} 张，失败 ${failedItems.length} 张`,
          'error'
        );
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleExport = async (opts: ExportModalOptions) => {
    saveLastExportSettings({
      format: opts.format,
      quality: opts.quality,
      scale: opts.scale,
      dpi: opts.dpi,
      bitDepth: opts.bitDepth,
      colorSpace: opts.colorSpace,
      embedIcc: opts.embedIcc,
      preserveExif: opts.preserveExif,
      stripGps: Boolean(opts.stripGps),
      resizeMode: opts.maxLongEdgePx || opts.targetWidth ? 'dimensions' : 'scale',
      maxLongEdgePx: opts.maxLongEdgePx,
      filenameTemplate: opts.filenameTemplate,
    });

    const ext = getExtensionForFormat(opts.format);
    if (opts.mode === 'batch') {
      await runBatchExportList(opts.batchIds, opts);
      return;
    }

    setIsExporting(true);
    try {
      const doc = getActiveDoc();
      const { state: exportState, cache } = await prepareDocForFullResExport(doc.id);
      const blob = await exportProjectToBlob(exportState, cache, allPresets, {
        format: opts.format,
        quality: opts.quality,
        scale: opts.scale,
        targetWidth: opts.targetWidth,
        targetHeight: opts.targetHeight,
        dpi: opts.dpi,
        bitDepth: opts.bitDepth,
        embedIcc: opts.embedIcc,
        preserveExif: opts.preserveExif,
        stripGps: opts.stripGps,
        exifSourceLayerId: opts.exifSourceLayerId,
        colorSpace: opts.colorSpace,
      });
      const written = await writeBlobToOutput(
        blob,
        `${opts.filename}.${ext}`,
        opts.directoryHandle,
        false
      );
      if (!written) {
        return;
      }
      setModal(null);
      showToast(
        `已成功导出 ${opts.filename}.${ext} (${opts.dpi} DPI · ${opts.colorSpace})`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '图片导出失败，请重试',
        'error'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleQuickReExport = useCallback(async () => {
    const doc = getActiveDoc();
    if (!doc || doc.state.layers.length === 0) return;
    const settings = loadLastExportSettings() ?? DEFAULT_EXPORT_SETTINGS;
    const ext = getExtensionForFormat(settings.format);
    const safeName =
      (doc.state.project.name || 'LiteCanvas_Export').replace(/[\\/:*?"<>|]/g, '_') ||
      'LiteCanvas_Export';

    setIsExporting(true);
    try {
      const { state: exportState, cache } = await prepareDocForFullResExport(doc.id);
      const scaled =
        settings.resizeMode === 'dimensions' && settings.maxLongEdgePx
          ? computeScaledDimensionsForLongEdge(
              exportState.project.width,
              exportState.project.height,
              settings.maxLongEdgePx
            )
          : undefined;
      const blob = await exportProjectToBlob(exportState, cache, allPresets, {
        format: settings.format,
        quality: settings.quality,
        scale: scaled ? 1 : settings.scale,
        targetWidth: scaled?.width,
        targetHeight: scaled?.height,
        dpi: settings.dpi,
        bitDepth: settings.bitDepth,
        embedIcc: settings.embedIcc,
        preserveExif: settings.preserveExif,
        stripGps: settings.stripGps,
        colorSpace: settings.colorSpace,
      });
      await writeBlobToOutput(blob, `${safeName}.${ext}`);
      showToast(
        `已按上次参数快速导出 ${safeName}.${ext} (${settings.colorSpace} · ${settings.dpi} DPI)`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '快速导出失败，请重试',
        'error'
      );
    } finally {
      setIsExporting(false);
    }
  }, [getActiveDoc, prepareDocForFullResExport, allPresets, showToast]);

  // Stack Studio handlers
  const handleOpenStackStudioFromMenu = useCallback(() => {
    if (selectedFilmstripIds.length >= 2) {
      const selectedDocs = docsRef.current.filter((d) =>
        selectedFilmstripIds.includes(d.id)
      );
      const frames: StackStudioInputFrame[] = [];
      for (const doc of selectedDocs) {
        const imgLayer = doc.state.layers.find(
          (l): l is ImageLayer => l.type === 'image'
        );
        const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
        if (asset) {
          frames.push({
            assetId: asset.id,
            name: asset.name,
            src: asset.src,
            width: asset.naturalWidth,
            height: asset.naturalHeight,
            exif: asset.exif,
          });
        }
      }
      if (frames.length >= 2) {
        setStackStudioState({
          isOpen: true,
          editingDocId: null,
          initialFrames: frames,
        });
        return;
      }
    }

    // Open with built-in Macro Focus demo sequence ready to inspect or swap with local files
    const defaultFrames = BUILTIN_STACK_SETS[0].buildFrames().map((pf) => ({
      assetId: pf.assetId,
      name: pf.name,
      src: rgbaToDataUrl(pf.rgba, pf.width, pf.height),
      width: pf.width,
      height: pf.height,
      exif: pf.exif,
      pixelFrame: pf,
    }));
    setStackStudioState({
      isOpen: true,
      editingDocId: null,
      initialFrames: defaultFrames,
      initialMode: 'focus',
    });
  }, [selectedFilmstripIds]);

  const handleCreateStackFromFilmstrip = useCallback((docIds: string[]) => {
    const selectedDocs = docsRef.current.filter((d) => docIds.includes(d.id));
    const frames: StackStudioInputFrame[] = [];
    for (const doc of selectedDocs) {
      const imgLayer = doc.state.layers.find(
        (l): l is ImageLayer => l.type === 'image'
      );
      const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
      if (asset) {
        frames.push({
          assetId: asset.id,
          name: asset.name,
          src: asset.src,
          width: asset.naturalWidth,
          height: asset.naturalHeight,
          exif: asset.exif,
        });
      }
    }
    const finalFrames =
      frames.length >= 2
        ? frames
        : BUILTIN_STACK_SETS[0].buildFrames().map((pf) => ({
            assetId: pf.assetId,
            name: pf.name,
            src: rgbaToDataUrl(pf.rgba, pf.width, pf.height),
            width: pf.width,
            height: pf.height,
            exif: pf.exif,
            pixelFrame: pf,
          }));
    setStackStudioState({
      isOpen: true,
      editingDocId: null,
      initialFrames: finalFrames,
    });
  }, []);

  const handleReopenStackStudioForActiveDoc = useCallback(() => {
    const doc = getActiveDoc();
    const stackDoc = doc.state.stackDocument;
    if (!stackDoc) return;
    const frames: StackStudioInputFrame[] = [];
    for (const sf of stackDoc.sourceFrames) {
      const asset = doc.state.assets[sf.assetId];
      if (asset) {
        frames.push({
          assetId: asset.id,
          name: asset.name,
          src: asset.src,
          width: asset.naturalWidth,
          height: asset.naturalHeight,
          exif: asset.exif,
        });
      }
    }
    if (frames.length === 0) {
      showToast('未找到关联的原始堆栈源照片', 'error');
      return;
    }
    setStackStudioState({
      isOpen: true,
      editingDocId: doc.id,
      initialFrames: frames,
      initialStackDoc: stackDoc,
      initialMode: stackDoc.mode,
    });
  }, [getActiveDoc, showToast]);

  const handleConfirmStackResult = useCallback(
    (payload: StackStudioConfirmPayload) => {
      clearLayerRenderCache();
      const editingDocId = stackStudioState.editingDocId;
      setStackStudioState((prev) => ({ ...prev, isOpen: false }));

      if (editingDocId) {
        const targetDoc = docsRef.current.find((d) => d.id === editingDocId);
        if (targetDoc) {
          const updated = updateStackProject(targetDoc.state, {
            title: payload.title,
            additionalAssets: payload.sourceAssets,
            resultAsset: payload.resultAsset,
            stackMetadata: payload.stackMetadata,
          });
          targetDoc.historyManager.commit(
            `更新${payload.title}`,
            updated.state,
            'stack_update',
            updated.layerId
          );
          updateDocById(editingDocId, (d) => ({
            ...d,
            state: updated.state,
            selectedLayerId: updated.layerId,
            thumbnailSrc: payload.resultAsset.src,
            isDirty: true,
            historyRevision: (d.historyRevision ?? 0) + 1,
          }));
          setSelectedFilmstripIds([]);
          setInspectorTab('layers');
          setTimeout(() => {
            fitCanvasToViewport(
              updated.state.project.width,
              updated.state.project.height,
              editingDocId
            );
          }, 20);
          showToast(`已非破坏性更新堆栈结果「${payload.title}」`);
          return;
        }
      }

      const created = createStackProject({
        title: payload.title,
        sourceAssets: payload.sourceAssets,
        resultAsset: payload.resultAsset,
        stackMetadata: payload.stackMetadata,
      });
      openStateAsNewTab(
        created.state,
        created.layerId,
        `堆栈合成: ${payload.title}`,
        'stack_create',
        payload.resultAsset.src
      );
      setSelectedFilmstripIds([]);
      setInspectorTab('layers');
      showToast(`已生成「${payload.title}」并保留全部原始照片`);
    },
    [
      stackStudioState.editingDocId,
      updateDocById,
      fitCanvasToViewport,
      openStateAsNewTab,
      showToast,
    ]
  );

  // Global keyboard shortcuts (isolated while any modal or overlay studio is open)
  useEffect(() => {
    const isAnyOverlayOpen = Boolean(
      modal ||
        pendingRecovery ||
        pendingCloseConfirm ||
        stackStudioState.isOpen ||
        compareWorkspaceState.isOpen
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (isAnyOverlayOpen) {
        if (e.key === 'Escape') {
          if (pendingCloseConfirm) {
            setPendingCloseConfirm(null);
          } else if (modal) {
            setModal(null);
          }
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();
      const isNumberInputUndoRedo =
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        mod &&
        (lowerKey === 'z' || lowerKey === 'y');
      const isTextInput =
        !isNumberInputUndoRedo &&
        ((target instanceof HTMLInputElement &&
          !['range', 'checkbox', 'radio', 'color', 'button', 'submit'].includes(
            target.type
          )) ||
          target instanceof HTMLTextAreaElement);

      if (isTextInput) return;

      if (e.code === 'Backquote' && !mod && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) {
          setShowOriginalPeek(true);
        }
        return;
      }

      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevPhoto();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextPhoto();
      } else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (mod && e.key.toLowerCase() === 'y') ||
        (mod && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      } else if (target instanceof HTMLSelectElement) {
        return;
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveLcpProject();
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setModal('open');
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        void handleQuickReExport();
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setModal('export');
      } else if (mod && e.key === '0') {
        e.preventDefault();
        handleZoomAction('fit');
      } else if (mod && e.key === '1') {
        e.preventDefault();
        handleZoomAction('100');
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        handleZoomAction('in');
      } else if (mod && e.key === '-') {
        e.preventDefault();
        handleZoomAction('out');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedLayerId) {
          e.preventDefault();
          handleDeleteSelectedLayer();
        }
      } else if (e.code === 'Backslash' || e.key === '\\' || e.key === '|') {
        if (e.shiftKey) {
          const order: CompareMode[] = ['off', 'toggle', 'side-by-side', 'split'];
          setCompareMode((m) => {
            const idx = order.indexOf(m);
            return order[(idx + 1) % order.length];
          });
        } else {
          setCompareMode((m) => (m === 'off' ? 'toggle' : 'off'));
        }
      } else if (e.key === 'Escape') {
        if (activeTool === 'geometry' || activeTool === 'crop') {
          handleSelectTool('move');
        }
      } else if (!mod && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'c' && e.shiftKey) {
          e.preventDefault();
          handleOpenCompareMode(selectedFilmstripIds);
        } else if (lower === 'g' && e.shiftKey) {
          e.preventDefault();
          setModal((prev) => (prev === 'contact-sheet' ? null : 'contact-sheet'));
        } else if (lower === 'l' && e.shiftKey) {
          e.preventDefault();
          setModal((prev) => (prev === 'layout-studio' ? null : 'layout-studio'));
        } else if (lower === 'i' && e.shiftKey) {
          e.preventDefault();
          setModal((prev) => (prev === 'stats' ? null : 'stats'));
        } else if (lower === 'v') handleSelectTool('move');
        else if (lower === 'c') handleSelectTool('crop');
        else if (lower === 'w') handleSelectTool('wb');
        else if (lower === 'i') handleSelectTool('picker');
        else if (lower === 'k') handleSelectTool('heal');
        else if (lower === 's') handleSelectTool('clone');
        else if (lower === 'b' && e.shiftKey) handleSelectTool('blur-brush');
        else if (lower === 'r' && e.shiftKey) handleSelectTool('sharpen-brush');
        else if (lower === 'r') handleSelectTool('geometry');
        else if (lower === 'g') handleSelectTool('linear-mask');
        else if (lower === 'j') handleSelectTool('radial-mask');
        else if (lower === 'b') handleSelectTool('brush');
        else if (lower === 'e') handleSelectTool('eraser');
        else if (lower === 't') handleSelectTool('text');
        else if (lower === 'u') handleSelectTool('shape');
        else if (lower === 'h') handleSelectTool('hand');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Backquote') {
        setShowOriginalPeek(false);
      }
    };
    const onWindowBlur = () => {
      setShowOriginalPeek(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    activeTool,
    modal,
    pendingRecovery,
    pendingCloseConfirm,
    stackStudioState.isOpen,
    compareWorkspaceState.isOpen,
    handlePrevPhoto,
    handleNextPhoto,
    handleUndo,
    handleRedo,
    handleSaveLcpProject,
    handleQuickReExport,
    handleZoomAction,
    handleDeleteSelectedLayer,
    handleSelectTool,
    handleOpenCompareMode,
    selectedFilmstripIds,
    selectedLayerId,
  ]);

  const isMaskBrushMode =
    inspectorTab === 'masks' &&
    activeTool === 'brush' &&
    selectedMask?.type === 'brush';

  const ACCEPTED_IMAGE_FORMATS =
    '.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,.orf,.rw2,.pef,image/*';

  const tabItems: DocumentTabItem[] = useMemo(
    () =>
      docs.map((d) => {
        const img = d.state.layers.find((l): l is ImageLayer => l.type === 'image');
        return {
          id: d.id,
          title: d.state.project.name,
          isDirty: d.isDirty,
          rating: img?.rating ?? 0,
          width: d.state.project.width,
          height: d.state.project.height,
        };
      }),
    [docs]
  );

  const filmstripItems: FilmstripItem[] = useMemo(
    () =>
      docs.map((d) => {
        const img = d.state.layers.find((l): l is ImageLayer => l.type === 'image');
        const asset = img ? d.state.assets[img.assetId] : undefined;
        return {
          id: d.id,
          title: d.state.project.name,
          thumbnailSrc: d.thumbnailSrc,
          rating: img?.rating ?? 0,
          cullFlag: d.state.project.cullFlag ?? 'unflagged',
          colorLabel: d.state.project.colorLabel ?? 'none',
          dateTimeOriginal: asset?.exif?.dateTimeOriginal,
          isDirty: d.isDirty,
          width: d.state.project.width,
          height: d.state.project.height,
        };
      }),
    [docs]
  );

  const compareDocItems: PhotoCompareDocItem[] = useMemo(
    () =>
      docs.map((d) => {
        const img = d.state.layers.find((l): l is ImageLayer => l.type === 'image');
        return {
          id: d.id,
          title: d.state.project.name,
          state: d.state,
          isDirty: d.isDirty,
          rating: img?.rating ?? 0,
          cullFlag: d.state.project.cullFlag ?? 'unflagged',
          colorLabel: d.state.project.colorLabel ?? 'none',
          thumbnailSrc: d.thumbnailSrc,
        };
      }),
    [docs]
  );

  const contactSheetDocs: ContactSheetWorkspaceDoc[] = useMemo(
    () =>
      docs.map((d) => {
        const img = d.state.layers.find((l): l is ImageLayer => l.type === 'image');
        const asset = img ? d.state.assets[img.assetId] : undefined;
        return {
          id: d.id,
          title: d.state.project.name,
          fileName: asset?.exif?.fileName || d.state.project.name,
          thumbnailSrc: d.thumbnailSrc || asset?.src || '',
          width: d.state.project.width,
          height: d.state.project.height,
          rating: img?.rating ?? 0,
          colorLabel: d.state.project.colorLabel ?? 'none',
          cullFlag: d.state.project.cullFlag ?? 'unflagged',
          dateTimeOriginal: asset?.exif?.dateTimeOriginal,
          exif: asset?.exif,
          state: d.state,
        };
      }),
    [docs]
  );

  const layoutWorkspaceDocs: PhotoLayoutWorkspaceDoc[] = useMemo(
    () =>
      docs.map((d) => ({
        id: d.id,
        title: d.state.project.name,
        state: d.state,
        thumbnailSrc: d.thumbnailSrc,
        cullFlag: d.state.project.cullFlag ?? 'unflagged',
      })),
    [docs]
  );

  const workspaceStatRecords: PhotoStatRecord[] = useMemo(
    () =>
      docs.flatMap((d): PhotoStatRecord[] => {
        const img = d.state.layers.find((l): l is ImageLayer => l.type === 'image');
        const asset = img ? d.state.assets[img.assetId] : undefined;
        if (!asset?.exif) return [];
        return [
          {
            id: d.id,
            title: d.state.project.name,
            sourceType: 'workspace',
            exif: asset.exif,
            rating: img?.rating ?? 0,
            cullFlag: d.state.project.cullFlag ?? 'unflagged',
          },
        ];
      }),
    [docs]
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#111215] text-[#F1F3F5] overflow-hidden">
      {/* Hidden local file inputs (supports multiple files) */}
      <input
        ref={openImageInputRef}
        type="file"
        multiple
        accept={ACCEPTED_IMAGE_FORMATS}
        className="hidden"
        onChange={(e) => handleLocalImagePicked(e, false)}
      />
      <input
        ref={importLayerInputRef}
        type="file"
        accept={ACCEPTED_IMAGE_FORMATS}
        className="hidden"
        onChange={(e) => handleLocalImagePicked(e, true)}
      />
      <input
        ref={openLcpInputRef}
        type="file"
        accept=".lcp,.json,application/json"
        className="hidden"
        onChange={handleOpenLcpFilePicked}
      />

      <TopBar
        projectName={projectState.project.name}
        isDirty={activeDoc.isDirty}
        canUndo={historyView.currentIndex > 0}
        canRedo={historyView.currentIndex < historyView.entries.length - 1}
        compareMode={compareMode}
        guideType={guideType}
        showHighlightWarning={showHighlightWarning}
        showShadowWarning={showShadowWarning}
        showFilmstrip={showFilmstrip}
        canSwitchPhotos={docs.length > 1}
        hasSelectedLayer={Boolean(selectedLayerId)}
        canAdjustImage={Boolean(targetImageLayer)}
        hasCopiedParams={Boolean(copiedParams)}
        recentFiles={recentFiles}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onChangeCompareMode={setCompareMode}
        onNewProject={() => setModal('new')}
        onOpenModal={() => setModal('open')}
        onOpenLcpFile={() => openLcpInputRef.current?.click()}
        onOpenRecent={handleOpenRecent}
        onImportImageLayer={() => setModal('import-layer')}
        onOpenStackStudio={handleOpenStackStudioFromMenu}
        onSaveProject={handleSaveLcpProject}
        onSaveWorkspace={handleSaveWorkspaceLcp}
        onOpenExport={() => setModal('export')}
        onQuickReExport={handleQuickReExport}
        canQuickReExport={projectState.layers.length > 0}
        onOpenBatchExport={() => setModal('batch-export')}
        onCopyParams={handleCopyParams}
        onPasteParams={handlePasteParams}
        onResetPhoto={handleResetAllAdjustments}
        onRotate90={handleRotate90}
        onFlip={handleFlip}
        onOpenResize={() => setModal('resize')}
        onAddText={() => handlePlaceText()}
        onAddShape={(kind) => handlePlaceShape(kind)}
        onDuplicateLayer={handleDuplicateSelectedLayer}
        onDeleteLayer={handleDeleteSelectedLayer}
        onMoveLayerOrder={(dir) => {
          if (!selectedLayerId) return;
          const next = reorderLayer(projectState, selectedLayerId, dir);
          if (next !== projectState) {
            commitState(
              next,
              dir === 'up' ? '上移图层' : '下移图层',
              undefined,
              'layer_reorder'
            );
          }
        }}
        onZoomChange={handleZoomAction}
        onChangeGuideType={setGuideType}
        onToggleHighlightWarning={() => setShowHighlightWarning((v) => !v)}
        onToggleShadowWarning={() => setShowShadowWarning((v) => !v)}
        onToggleFilmstrip={() => setShowFilmstrip((v) => !v)}
        onPrevPhoto={handlePrevPhoto}
        onNextPhoto={handleNextPhoto}
        onOpenCompareMode={() => handleOpenCompareMode(selectedFilmstripIds)}
        onOpenContactSheet={() => setModal('contact-sheet')}
        onOpenLayoutStudio={() => setModal('layout-studio')}
        onOpenPhotoStats={() => setModal('stats')}
        onOpenHelp={() => setModal('help')}
      />

      <DocumentTabsBar
        tabs={tabItems}
        activeTabId={activeDoc.id}
        onSelectTab={handleSelectDocTab}
        onCloseTab={handleRequestCloseDocTab}
        onPrevPhoto={handlePrevPhoto}
        onNextPhoto={handleNextPhoto}
        onOpenNewPhoto={() => setModal('open')}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Toolbar
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          onImportLayer={() => setModal('import-layer')}
          onRotate90CW={() => handleRotate90(true)}
          onFlipH={() => handleFlip('horizontal')}
        />

        <CanvasViewport
          viewportRef={viewportRef}
          projectState={projectState}
          imageCache={imageCache}
          presets={allPresets}
          activeTool={activeTool}
          selectedLayerId={selectedLayerId}
          targetImageLayer={targetImageLayer}
          selectedMask={selectedMask}
          showMaskOverlay={showMaskOverlay}
          isMaskBrushMode={isMaskBrushMode}
          maskBrushMode={maskBrushMode}
          zoom={zoom}
          pan={pan}
          guideType={guideType}
          showHighlightWarning={showHighlightWarning}
          showShadowWarning={showShadowWarning}
          compareMode={compareMode}
          showOriginalPeek={showOriginalPeek}
          onChangeCompareMode={setCompareMode}
          splitPosition={splitPosition}
          brushSettings={brushSettings}
          retouchSettings={retouchSettings}
          shapeSettings={shapeSettings}
          cropAspect={cropAspect}
          customCropRatio={customCropRatio}
          cropRect={cropRect}
          straightenAngle={straightenAngle}
          onChangePan={(nextPan) =>
            updateActiveDoc((d) => ({ ...d, pan: nextPan }))
          }
          onChangeSplitPosition={setSplitPosition}
          onZoomWheel={(deltaY) => {
            updateActiveDoc((d) => ({
              ...d,
              zoom: clamp(
                Number((d.zoom * (deltaY < 0 ? 1.08 : 0.92)).toFixed(3)),
                0.05,
                4
              ),
            }));
          }}
          onFitWindow={() =>
            fitCanvasToViewport(
              projectState.project.width,
              projectState.project.height
            )
          }
          onSelectLayer={selectLayerSafe}
          onBeginTransaction={handleBeginTransaction}
          onCommitTransaction={handleCommitTransaction}
          onTransformLayer={(id, nextTransform, commitLabel) => {
            handleUpdateLayer(
              id,
              { transform: nextTransform },
              commitLabel,
              'layer_transform'
            );
          }}
          onPlaceTextAt={(x, y) => handlePlaceText(x, y)}
          onPlaceShapeAt={(x, y, kind) => handlePlaceShape(kind, x, y)}
          onPaintStroke={handlePaintStroke}
          onRetouchStroke={handleRetouchStroke}
          onEraseRetouchAt={handleEraseRetouchAt}
          onSetCloneSource={(nx, ny) => {
            setRetouchSettings((prev) => ({
              ...prev,
              cloneSource: { x: nx, y: ny },
              pickingCloneSource: false,
            }));
            showToast(
              `已设置仿制图章源区域 (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%)`
            );
          }}
          onSampleColor={setColorSample}
          onMaskBrushStroke={handleMaskBrushStroke}
          onCreateMaskWithGeometry={handleCreateMaskAtGeometry}
          onUpdateMaskGeometry={handleUpdateMask}
          onPickWhiteBalance={handlePickWhiteBalance}
          previewPointColorSwatch={previewPointColorSwatch}
          onPickPointColor={handlePickPointColor}
          onChangeCropAspect={setCropAspect}
          onChangeCustomCropRatio={setCustomCropRatio}
          onChangeCropRect={setCropRect}
          onChangeStraightenAngle={setStraightenAngle}
          onAutoStraightenInCrop={handleAutoStraightenInCrop}
          onConfirmCrop={handleConfirmCrop}
          onCancelCrop={() => setActiveTool('move')}
          onDoubleClickTextLayer={(id) => {
            selectLayerSafe(id);
            setInspectorTab('layers');
            setTimeout(() => {
              document.getElementById('text-content-input')?.focus();
            }, 40);
          }}
          onDropImageFile={(file) => openOrImportFile(file, false)}
          onDropImageFiles={async (files) => {
            for (const file of files) {
              await openOrImportFile(file, false);
            }
          }}
          onCanvasRendered={handleCanvasRendered}
          activeFilmHandleMode={
            inspectorTab === 'film' ? activeFilmHandleMode : null
          }
          onUpdateFilmPoint={handleUpdateFilmPoint}
          geometryMode={geometryMode}
          geometryGridPreset={geometryGridPreset}
          horizonGuideLine={horizonGuideLine}
          verticalGuides={verticalGuides}
          onChangeGeometryMode={setGeometryMode}
          onChangeGeometryGridPreset={setGeometryGridPreset}
          onChangeHorizonGuideLine={setHorizonGuideLine}
          onCommitHorizonLine={handleCommitHorizonLine}
          onChangeVerticalGuides={setVerticalGuides}
          onApplyVerticalGuides={handleApplyVerticalGuides}
          onAutoStraighten={handleAutoStraighten}
          onAutoVerticalPerspective={handleAutoVerticalPerspective}
          onUpdateGeometry={handleUpdateGeometry}
          onExitGeometryTool={() => setActiveTool('move')}
          onZoom100={() => handleZoomAction('100')}
          onZoom200={() => handleZoomAction('200')}
          onZoom400={() => handleZoomAction('400')}
          onRotate90={() => handleRotate90(true)}
          onFlipHorizontal={() => handleFlip('horizontal')}
          onFlipVertical={() => handleFlip('vertical')}
          onOpenExport={() => setModal('export')}
          onSaveProject={handleSaveLcpProject}
        />

        <InspectorPanel
          activeTab={inspectorTab}
          onChangeTab={(nextTab) => {
            setInspectorTab(nextTab);
            if (activeTool === 'geometry') setActiveTool('move');
            if (nextTab !== 'film') setActiveFilmHandleMode(null);
          }}
          activeTool={activeTool}
          histogram={histogram}
          showHighlightWarning={showHighlightWarning}
          showShadowWarning={showShadowWarning}
          onToggleHighlightWarning={() => setShowHighlightWarning((v) => !v)}
          onToggleShadowWarning={() => setShowShadowWarning((v) => !v)}
          colorSample={colorSample}
          onCopyHexSample={(hex) => {
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(hex).catch(() => {});
            }
            showToast(`已复制色值 ${hex}`);
          }}
          onUseSampleAsBrushColor={(hex) => {
            setBrushSettings((prev) => ({ ...prev, color: hex }));
            showToast(`画笔颜色已设为 ${hex}`);
          }}
          retouchSettings={retouchSettings}
          onChangeRetouchSettings={setRetouchSettings}
          onClearRetouchStrokes={handleClearRetouchStrokes}
          snapshots={activeDoc.snapshots}
          onCreateSnapshot={handleCreateSnapshot}
          onApplySnapshot={handleApplySnapshot}
          onRenameSnapshot={handleRenameSnapshot}
          onDeleteSnapshot={handleDeleteSnapshot}
          layers={projectState.layers}
          selectedLayerId={selectedLayerId}
          targetImageLayer={targetImageLayer}
          targetSourceImage={targetSourceImage}
          targetAsset={targetAsset}
          presets={allPresets}
          historyEntries={historyView.entries}
          historyIndex={historyView.currentIndex}
          maxHistory={historyView.maxHistory}
          canUndo={historyView.currentIndex > 0}
          canRedo={historyView.currentIndex < historyView.entries.length - 1}
          brushSettings={brushSettings}
          shapeSettings={shapeSettings}
          selectedMaskId={selectedMaskId}
          showMaskOverlay={showMaskOverlay}
          hasCopiedParams={Boolean(copiedParams)}
          wbStrategy={wbStrategy}
          canRestorePreAuto={Boolean(
            targetImageLayer && preAutoBackup[targetImageLayer.id]
          )}
          onChangeWbStrategy={setWbStrategy}
          onRunAutoEnhance={handleRunAutoEnhance}
          onRestorePreAuto={handleRestorePreAuto}
          onChangeBrushSettings={setBrushSettings}
          onChangeShapeSettings={setShapeSettings}
          onBeginTransaction={handleBeginTransaction}
          onCommitTransaction={handleCommitTransaction}
          onUpdateAdjustments={handleUpdateAdjustments}
          onUpdateCurves={handleUpdateCurves}
          onUpdateHsl={handleUpdateHsl}
          onUpdateColorGrading={handleUpdateColorGrading}
          onUpdatePointColors={handleUpdatePointColors}
          activePointColorId={activePointColorId}
          previewPointColorId={previewPointColorId}
          onSelectPointColor={setActivePointColorId}
          onTogglePreviewPointColor={setPreviewPointColorId}
          onUpdateBloomLinked={handleUpdateBloomLinked}
          onUpdateGeometry={handleUpdateGeometry}
          onAutoStraighten={handleAutoStraighten}
          onAutoVerticalPerspective={handleAutoVerticalPerspective}
          onApplyLensProfile={handleApplyLensProfile}
          geometryMode={geometryMode}
          geometryGridPreset={geometryGridPreset}
          horizonDetectionMeta={horizonDetectionMeta}
          verticalDetectionMeta={verticalDetectionMeta}
          previewVerticalFromGuides={previewVerticalFromGuides}
          onChangeGeometryMode={setGeometryMode}
          onChangeGeometryGridPreset={setGeometryGridPreset}
          onApplyVerticalGuides={handleApplyVerticalGuides}
          onResetVerticalGuides={handleResetVerticalGuides}
          onResetAllAdjustments={handleResetAllAdjustments}
          onCopyParams={handleCopyParams}
          onPasteParams={handlePasteParams}
          onActivateTool={handleSelectTool}
          onSaveCustomPreset={handleSaveCustomPreset}
          onDeleteCustomPreset={handleDeleteCustomPreset}
          onChangeFilter={handleChangeFilter}
          onSelectLayer={selectLayerSafe}
          onUpdateLayer={handleUpdateLayer}
          onReorderLayer={(id, dir) => {
            const next = reorderLayer(projectState, id, dir);
            if (next !== projectState) {
              commitState(
                next,
                dir === 'up' ? '上移图层' : '下移图层',
                undefined,
                'layer_reorder'
              );
            }
          }}
          onDuplicateLayer={(id) => {
            const { state, layerId } = duplicateLayer(projectState, id);
            if (layerId) commitState(state, '复制图层', layerId, 'layer_duplicate');
          }}
          onDeleteLayer={(id) => {
            const target = projectState.layers.find((l) => l.id === id);
            const next = deleteLayer(projectState, id);
            const nextSel = next.layers[next.layers.length - 1]?.id ?? null;
            commitState(
              next,
              `删除图层: ${target?.name || ''}`,
              nextSel,
              'layer_delete'
            );
          }}
          onImportImageLayer={() => setModal('import-layer')}
          onAddTextLayer={() => handlePlaceText()}
          onAddShapeLayer={(kind) => handlePlaceShape(kind)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onJumpToHistory={handleJumpToHistory}
          onChangeMaxHistory={handleChangeMaxHistory}
          onClearHistory={handleClearHistory}
          onToggleMaskOverlay={() => setShowMaskOverlay((v) => !v)}
          onSelectMask={(maskId) =>
            updateActiveDoc((d) => ({ ...d, selectedMaskId: maskId }))
          }
          onCreateMask={handleCreateMask}
          onDuplicateMask={handleDuplicateMask}
          onResetMaskAdjustments={handleResetMaskAdjustments}
          maskBrushMode={maskBrushMode}
          onChangeMaskBrushMode={setMaskBrushMode}
          onUpdateMask={handleUpdateMask}
          onDeleteMask={handleDeleteMask}
          stackDocument={projectState.stackDocument}
          onReopenStackStudio={handleReopenStackStudioForActiveDoc}
          filmRecipes={filmRecipes}
          compareMode={compareMode}
          activeFilmHandleMode={activeFilmHandleMode}
          onToggleFilmHandleMode={setActiveFilmHandleMode}
          onToggleCompareOriginal={() =>
            setCompareMode((m) => (m === 'off' ? 'toggle' : 'off'))
          }
          onUpdateFilmLab={handleUpdateFilmLab}
          onSaveFilmRecipe={handleSaveFilmRecipe}
          onDeleteFilmRecipe={handleDeleteFilmRecipe}
          onImportFilmRecipe={handleImportFilmRecipe}
          canUpgradeRaw={Boolean(
            targetAsset &&
              targetAsset.rawStage &&
              targetAsset.rawStage !== 'full' &&
              rawSourceRefMapRef.current.has(targetAsset.id)
          )}
          isUpgradingRaw={isUpgradingRaw}
          onUpgradeRawFullRes={() => {
            if (targetAsset) {
              void upgradeAssetToFullResolution(targetAsset.id).then((ok) => {
                if (ok) showToast(`已升级「${targetAsset.name}」至全分辨率原片`);
              });
            }
          }}
          onOpenPhotoStats={() => setModal('stats')}
        />
      </div>

      {showFilmstrip && (
        <FilmstripBar
          items={filmstripItems}
          activeId={activeDoc.id}
          selectedIds={selectedFilmstripIds}
          onSelectItem={handleSelectDocTab}
          onToggleSelectId={(id) =>
            setSelectedFilmstripIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
            )
          }
          onClearSelectedIds={() => setSelectedFilmstripIds([])}
          onSetRating={handleSetRating}
          onSetCullFlag={handleSetCullFlag}
          onSetColorLabel={handleSetColorLabel}
          onPrev={handlePrevPhoto}
          onNext={handleNextPhoto}
          onOpenFiles={() => handleTriggerOpenLocalFiles(false)}
          onBatchExport={() => {
            setBatchExportIds(undefined);
            setModal('batch-export');
          }}
          onBatchApplyEdits={handleBatchApplyEdits}
          onCreateStack={handleCreateStackFromFilmstrip}
          onOpenCompare={handleOpenCompareMode}
          onOpenContactSheet={() => setModal('contact-sheet')}
          onOpenLayoutStudio={() => setModal('layout-studio')}
          onOpenPhotoStats={() => setModal('stats')}
        />
      )}

      <StatusBar
        width={projectState.project.width}
        height={projectState.project.height}
        dpi={projectState.project.dpi}
        zoom={zoom}
        activeTool={activeTool}
        compareMode={compareMode}
        selectedLayerName={selectedLayer?.name ?? null}
        layerCount={projectState.layers.length}
        guideType={guideType}
        colorSample={colorSample}
        showFilmstrip={showFilmstrip}
        onZoomAction={handleZoomAction}
        onChangeGuideType={setGuideType}
        onToggleFilmstrip={() => setShowFilmstrip((v) => !v)}
      />

      {/* Modals */}
      {pendingRecovery && (
        <CrashRecoveryModal
          projectName={
            pendingRecovery.projectName || pendingRecovery.state.project.name
          }
          savedAt={pendingRecovery.savedAt}
          onRecover={handleAcceptRecovery}
          onDiscard={handleDiscardRecovery}
        />
      )}
      {pendingCloseConfirm && (
        <DirtyCloseConfirmModal
          dirtyDocNames={docs
            .filter((d) => pendingCloseConfirm.docIds.includes(d.id) && d.isDirty)
            .map((d) => d.state.project.name)}
          mode={pendingCloseConfirm.mode}
          onSaveAndClose={handleConfirmSaveAndClose}
          onDiscardAndClose={handleConfirmDiscardAndClose}
          onCancel={() => setPendingCloseConfirm(null)}
        />
      )}
      {modal === 'new' && (
        <NewCanvasModal
          onClose={() => setModal(null)}
          onCreate={handleCreateBlankProject}
        />
      )}
      {(modal === 'open' || modal === 'import-layer') && (
        <OpenAssetModal
          mode={modal === 'import-layer' ? 'import-layer' : 'open'}
          recentFiles={recentFiles}
          onClose={() => setModal(null)}
          onPickLocalImage={() => {
            setModal(null);
            void handleTriggerOpenLocalFiles(modal === 'import-layer');
          }}
          onPickLocalLcp={() => openLcpInputRef.current?.click()}
          onSelectRecent={handleOpenRecent}
          onSelectSample={handleOpenOrAddSample}
        />
      )}
      {modal === 'resize' && (
        <ResizeModal
          currentWidth={projectState.project.width}
          currentHeight={projectState.project.height}
          currentDpi={projectState.project.dpi}
          onClose={() => setModal(null)}
          onApply={handleApplyResize}
        />
      )}
      {(modal === 'export' || modal === 'batch-export') && (
        <ExportModal
          projectName={projectState.project.name}
          width={projectState.project.width}
          height={projectState.project.height}
          dpi={projectState.project.dpi}
          isExporting={isExporting}
          initialBatchMode={modal === 'batch-export'}
          initialBatchSelectedIds={batchExportIds}
          batchItems={tabItems.map((t) => ({
            id: t.id,
            title: t.title,
            width: t.width,
            height: t.height,
          }))}
          projectState={projectState}
          imageCache={imageCache}
          presets={allPresets}
          batchProgress={batchExportProgress}
          onCancelBatchExport={() => {
            batchCancelRef.current = true;
          }}
          onRetryFailedBatch={(failedIds, opts) => {
            void runBatchExportList(failedIds, opts);
          }}
          onClose={() => {
            setBatchExportIds(undefined);
            setBatchExportProgress(null);
            setModal(null);
          }}
          onExport={handleExport}
        />
      )}
      {modal === 'help' && <ShortcutsModal onClose={() => setModal(null)} />}
      <Suspense fallback={null}>
        {modal === 'stats' && (
          <PhotoStatsModal
            workspaceRecords={workspaceStatRecords}
            catalogEntries={photoCatalog}
            onClose={() => setModal(null)}
            onSelectWorkspaceDoc={handleSelectDocTab}
            onAddScannedEntries={(entries) =>
              setPhotoCatalog(upsertPhotoCatalogEntries(entries))
            }
            onClearCatalog={() => setPhotoCatalog(clearPhotoCatalog())}
          />
        )}
        {modal === 'contact-sheet' && (
          <ContactSheetModal
            workspaceDocs={contactSheetDocs}
            imageCache={imageCache}
            onClose={() => setModal(null)}
            onSetRating={handleSetRating}
            onSetCullFlag={handleSetCullFlag}
            onSetColorLabel={handleSetColorLabel}
            onOpenDocInEditor={handleSelectDocTab}
            onToast={showToast}
          />
        )}
        {modal === 'layout-studio' && (
          <PhotoLayoutModal
            docs={layoutWorkspaceDocs}
            activeDocId={activeDoc.id}
            preselectedIds={selectedFilmstripIds}
            imageCache={imageCache}
            presets={allPresets}
            onClose={() => setModal(null)}
            onCreateProjectDoc={(layoutState, primaryLayerId, thumbSrc) => {
              openStateAsNewTab(
                layoutState,
                primaryLayerId,
                `生成摄影排版: ${layoutState.project.name}`,
                'new_canvas',
                thumbSrc
              );
              setInspectorTab('layers');
            }}
            onToast={showToast}
          />
        )}
        {compareWorkspaceState.isOpen && (
          <PhotoCompareModal
            docs={compareDocItems}
            activeDocId={activeDoc.id}
            preselectedIds={compareWorkspaceState.preselectedIds}
            imageCache={imageCache}
            presets={allPresets}
            onClose={() =>
              setCompareWorkspaceState((prev) => ({ ...prev, isOpen: false }))
            }
            onSetActiveDoc={handleSelectDocTab}
            onSetRating={handleSetRating}
            onSetCullFlag={handleSetCullFlag}
            onSetColorLabel={handleSetColorLabel}
            onImportMorePhotos={() => handleTriggerOpenLocalFiles(false)}
            onCloseRejectedDocs={handleCloseRejectedDocs}
            onBatchExportPicks={handleBatchExportPicks}
          />
        )}
        {stackStudioState.isOpen && (
          <StackStudioModal
            initialFrames={stackStudioState.initialFrames}
            initialStackDoc={stackStudioState.initialStackDoc}
            initialMode={stackStudioState.initialMode}
            onClose={() =>
              setStackStudioState((prev) => ({ ...prev, isOpen: false }))
            }
            onConfirm={handleConfirmStackResult}
          />
        )}
      </Suspense>

      {/* Non-blocking Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-11 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg text-xs font-medium shadow-xl border ${
            toast.tone === 'error'
              ? 'bg-red-950/95 border-red-500/50 text-red-100'
              : 'bg-[#1D212A]/95 border-white/15 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
