import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { Toolbar } from './components/Toolbar';
import { CanvasViewport } from './components/CanvasViewport';
import { InspectorPanel, InspectorTabId } from './components/InspectorPanel';
import { StatusBar } from './components/StatusBar';
import {
  ExportModal,
  NewCanvasModal,
  OpenAssetModal,
  ResizeModal,
  ShortcutsModal,
} from './components/Modals';
import {
  BUILTIN_FILTER_PRESETS,
  calculateFitZoom,
  clamp,
  computeHistogram,
  computeWhiteBalanceFromPixel,
  createCenteredCropRect,
  DEFAULT_ADJUSTMENTS,
  HistogramData,
  parseProjectFromLcp,
  serializeProjectToLcp,
} from './engine/adjustments';
import {
  clearLayerRenderCache,
  exportProjectToBlob,
  LoadedImageCache,
} from './engine/canvasRenderer';
import {
  addImageLayerToProject,
  addShapeLayerToProject,
  addTextLayerToProject,
  applyCanvasCrop,
  applyEditParamsToLayer,
  cloneProjectState,
  createBlankProject,
  createBrushMask,
  createId,
  createInitialHistory,
  createLinearMask,
  createProjectFromImage,
  createRadialMask,
  deleteLayer,
  duplicateLayer,
  ensurePaintLayer,
  extractEditParams,
  flipProjectCanvas,
  HistoryStack,
  pushHistoryEntry,
  reorderLayer,
  resizeProject,
  rotateProjectCanvas,
} from './engine/projectOps';
import { loadLocalImageFile } from './utils/exif';
import {
  loadAutosaveProject,
  loadCustomPresets,
  loadRecentFiles,
  recordRecentFile,
  SAMPLE_PHOTOS,
  saveAutosaveProject,
  saveCustomPresets,
  triggerFileDownload,
} from './utils/storage';
import type {
  Adjustments,
  BrushSettings,
  CanvasBackground,
  ColorSpaceProfile,
  CompareMode,
  CopiedEditParams,
  CropAspectRatio,
  CropRect,
  FilterConfig,
  FilterPreset,
  HslAdjustments,
  ImageLayer,
  Layer,
  LocalMask,
  MaskBrushStroke,
  PaintLayer,
  PaintStroke,
  ProjectState,
  RecentFileEntry,
  SamplePhoto,
  ShapeKind,
  ShapeSettings,
  ToneCurves,
  ToolType,
} from './types/editor';

function makeInitialSampleProject(): { state: ProjectState; layerId: string } {
  const first = SAMPLE_PHOTOS[0];
  return createProjectFromImage({
    name: first.title,
    src: first.src,
    width: first.width,
    height: first.height,
    exif: first.exif,
  });
}

export default function App() {
  const initialBundle = useMemo(() => makeInitialSampleProject(), []);

  const [projectState, setProjectState] = useState<ProjectState>(initialBundle.state);
  const [history, setHistory] = useState<HistoryStack>(() =>
    createInitialHistory(initialBundle.state, '打开示例照片')
  );
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(
    initialBundle.layerId
  );
  const [imageCache, setImageCache] = useState<LoadedImageCache>({});
  const [customPresets, setCustomPresets] = useState<FilterPreset[]>(() =>
    loadCustomPresets()
  );
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() =>
    loadRecentFiles()
  );

  // Workspace UI state
  const [activeTool, setActiveTool] = useState<ToolType>('move');
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('adjust');
  const [zoom, setZoom] = useState<number>(0.45);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [compareMode, setCompareMode] = useState<CompareMode>('off');
  const [splitPosition, setSplitPosition] = useState<number>(0.5);

  // V1.1 Photography & Local Mask state
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(null);
  const [showMaskOverlay, setShowMaskOverlay] = useState<boolean>(false);
  const [copiedParams, setCopiedParams] = useState<CopiedEditParams | null>(null);

  // Tool options
  const [brushSettings, setBrushSettings] = useState<BrushSettings>({
    color: '#3B82F6',
    size: 18,
    opacity: 0.9,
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
      initialBundle.state.project.width,
      initialBundle.state.project.height,
      'free'
    )
  );
  const [straightenAngle, setStraightenAngle] = useState<number>(0);

  // Modals & Toast
  const [modal, setModal] = useState<
    null | 'new' | 'open' | 'import-layer' | 'resize' | 'export' | 'help'
  >(null);
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(
    null
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  const openImageInputRef = useRef<HTMLInputElement>(null);
  const importLayerInputRef = useRef<HTMLInputElement>(null);
  const openLcpInputRef = useRef<HTMLInputElement>(null);
  const autosaveHydratedRef = useRef(false);
  const histCanvasRef = useRef<HTMLCanvasElement | null>(null);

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

  const fitCanvasToViewport = useCallback((w: number, h: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const nextZoom = calculateFitZoom(w, h, el.clientWidth, el.clientHeight, 72);
    setZoom(nextZoom);
    setPan({ x: 0, y: 0 });
  }, []);

  // Hydrate autosaved project on startup if available
  useEffect(() => {
    let cancelled = false;
    loadAutosaveProject().then((saved) => {
      if (cancelled) return;
      autosaveHydratedRef.current = true;
      if (saved && saved.project && Array.isArray(saved.layers)) {
        setProjectState(saved);
        setHistory(createInitialHistory(saved, '恢复本地项目'));
        setSelectedLayerId(saved.layers[saved.layers.length - 1]?.id ?? null);
        fitCanvasToViewport(saved.project.width, saved.project.height);
      } else {
        fitCanvasToViewport(
          initialBundle.state.project.width,
          initialBundle.state.project.height
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fitCanvasToViewport, initialBundle]);

  // Debounced IndexedDB autosave
  useEffect(() => {
    const timer = setTimeout(() => {
      if (autosaveHydratedRef.current) {
        saveAutosaveProject(projectState);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [projectState]);

  // Preload HTMLImageElement assets into imageCache
  useEffect(() => {
    const missing = Object.values(projectState.assets).filter(
      (asset) => !imageCache[asset.id]
    );
    if (missing.length === 0) return;

    missing.forEach((asset) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        setImageCache((prev) => ({ ...prev, [asset.id]: img }));
      };
      img.onerror = () => {
        showToast(`素材加载失败: ${asset.name}`, 'error');
      };
      img.src = asset.src;
    });
  }, [projectState.assets, imageCache, showToast]);

  // Lightweight live histogram computation from downsampled canvas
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

  const commitState = useCallback(
    (nextState: ProjectState, label: string, nextSelectedId?: string | null) => {
      setProjectState(nextState);
      setHistory((prev) => pushHistoryEntry(prev, nextState, label));
      if (nextSelectedId !== undefined) {
        setSelectedLayerId(nextSelectedId);
      }
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.index <= 0) return prev;
      const nextIndex = prev.index - 1;
      const snap = cloneProjectState(prev.entries[nextIndex].snapshot);
      clearLayerRenderCache();
      setProjectState(snap);
      setSelectedLayerId((cur) =>
        snap.layers.some((l) => l.id === cur)
          ? cur
          : snap.layers[snap.layers.length - 1]?.id ?? null
      );
      return { ...prev, index: nextIndex };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.index >= prev.entries.length - 1) return prev;
      const nextIndex = prev.index + 1;
      const snap = cloneProjectState(prev.entries[nextIndex].snapshot);
      clearLayerRenderCache();
      setProjectState(snap);
      setSelectedLayerId((cur) =>
        snap.layers.some((l) => l.id === cur)
          ? cur
          : snap.layers[snap.layers.length - 1]?.id ?? null
      );
      return { ...prev, index: nextIndex };
    });
  }, []);

  const handleJumpToHistory = useCallback((idx: number) => {
    setHistory((prev) => {
      if (idx < 0 || idx >= prev.entries.length) return prev;
      const snap = cloneProjectState(prev.entries[idx].snapshot);
      clearLayerRenderCache();
      setProjectState(snap);
      setSelectedLayerId((cur) =>
        snap.layers.some((l) => l.id === cur)
          ? cur
          : snap.layers[snap.layers.length - 1]?.id ?? null
      );
      return { ...prev, index: idx };
    });
  }, []);

  // Determine target ImageLayer and Asset for Adjustments / Masks / Filters / Info tabs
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

  // Layer updates
  const handleUpdateLayer = useCallback(
    (id: string, patch: Partial<Layer>, commitLabel?: string) => {
      setProjectState((prev) => {
        const next: ProjectState = {
          ...prev,
          project: { ...prev.project, updatedAt: Date.now() },
          layers: prev.layers.map((l) =>
            l.id === id ? ({ ...l, ...patch } as Layer) : l
          ),
        };
        if (commitLabel) {
          setHistory((h) => pushHistoryEntry(h, next, commitLabel));
        }
        return next;
      });
    },
    []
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
        `新建${newMask.name}`
      );
      setSelectedMaskId(newMask.id);
      setInspectorTab('masks');
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleUpdateMask = useCallback(
    (maskId: string, patch: Partial<LocalMask>, commitLabel?: string) => {
      if (!targetImageLayer) return;
      const nextMasks = (targetImageLayer.masks ?? []).map((m) =>
        m.id === maskId ? { ...m, ...patch } : m
      );
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        commitLabel
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

  const handleDeleteMask = useCallback(
    (maskId: string) => {
      if (!targetImageLayer) return;
      const nextMasks = (targetImageLayer.masks ?? []).filter((m) => m.id !== maskId);
      handleUpdateLayer(
        targetImageLayer.id,
        { masks: nextMasks } as Partial<ImageLayer>,
        '删除局部蒙版'
      );
      if (selectedMaskId === maskId) {
        setSelectedMaskId(nextMasks[nextMasks.length - 1]?.id ?? null);
      }
    },
    [targetImageLayer, selectedMaskId, handleUpdateLayer]
  );

  const handleMaskBrushStroke = useCallback(
    (maskId: string, stroke: MaskBrushStroke, commit: boolean) => {
      if (!targetImageLayer) return;
      setProjectState((prev) => {
        const next: ProjectState = {
          ...prev,
          project: { ...prev.project, updatedAt: Date.now() },
          layers: prev.layers.map((l) => {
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
        if (commit) {
          setHistory((h) => pushHistoryEntry(h, next, '绘制画笔蒙版'));
        }
        return next;
      });
    },
    [targetImageLayer]
  );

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
      } else if (tool === 'linear-mask') {
        setInspectorTab('masks');
        if (targetImageLayer) {
          const existing = (targetImageLayer.masks ?? []).find(
            (m) => m.id === selectedMaskId && m.type === 'linear'
          ) ?? (targetImageLayer.masks ?? []).find((m) => m.type === 'linear');
          if (existing) {
            setSelectedMaskId(existing.id);
          } else {
            handleCreateMask('linear');
          }
        }
      } else if (tool === 'radial-mask') {
        setInspectorTab('masks');
        if (targetImageLayer) {
          const existing = (targetImageLayer.masks ?? []).find(
            (m) => m.id === selectedMaskId && m.type === 'radial'
          ) ?? (targetImageLayer.masks ?? []).find((m) => m.type === 'radial');
          if (existing) {
            setSelectedMaskId(existing.id);
          } else {
            handleCreateMask('radial');
          }
        }
      }
      setActiveTool(tool);
    },
    [
      projectState.project.width,
      projectState.project.height,
      targetImageLayer,
      selectedMaskId,
      handleCreateMask,
    ]
  );

  const handleUpdateAdjustments = useCallback(
    (nextAdj: Adjustments, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { adjustments: nextAdj } as Partial<ImageLayer>,
        commitLabel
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
        commitLabel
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
        commitLabel
      );
    },
    [targetImageLayer, handleUpdateLayer]
  );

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
      handleUpdateAdjustments(nextAdj, '白平衡吸管校准');
      setActiveTool('move');
      showToast(`白平衡已校准：色温 ${wb.temperature > 0 ? '+' : ''}${wb.temperature}，色调 ${wb.tint > 0 ? '+' : ''}${wb.tint}`);
    },
    [targetImageLayer, handleUpdateAdjustments, showToast]
  );

  const handleCopyParams = useCallback(() => {
    if (!targetImageLayer) return;
    setCopiedParams(extractEditParams(targetImageLayer));
    showToast(`已复制「${targetImageLayer.name}」的调色参数`);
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
        filter: updated.filter,
      } as Partial<ImageLayer>,
      '粘贴调色参数'
    );
    showToast(`已将调色参数应用到「${targetImageLayer.name}」`);
  }, [targetImageLayer, copiedParams, handleUpdateLayer, showToast]);

  const handleChangeFilter = useCallback(
    (nextFilter: FilterConfig, commitLabel?: string) => {
      if (!targetImageLayer) return;
      handleUpdateLayer(
        targetImageLayer.id,
        { filter: nextFilter } as Partial<ImageLayer>,
        commitLabel
      );
    },
    [targetImageLayer, handleUpdateLayer]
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

  // File operations
  const handleCreateBlankProject = (opts: {
    name: string;
    width: number;
    height: number;
    dpi: number;
    background: CanvasBackground;
  }) => {
    clearLayerRenderCache();
    const blank = createBlankProject(opts);
    setProjectState(blank);
    setHistory(createInitialHistory(blank, `新建画布 ${opts.width}×${opts.height}`));
    setSelectedLayerId(null);
    setSelectedMaskId(null);
    setModal(null);
    fitCanvasToViewport(opts.width, opts.height);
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
      commitState(state, `导入图层: ${sample.title}`, layerId);
      setInspectorTab('layers');
      setActiveTool('move');
    } else {
      clearLayerRenderCache();
      const { state, layerId } = createProjectFromImage({
        name: sample.title,
        src: sample.src,
        width: sample.width,
        height: sample.height,
        exif: sample.exif,
      });
      setProjectState(state);
      setHistory(createInitialHistory(state, `打开示例: ${sample.title}`));
      setSelectedLayerId(layerId);
      setSelectedMaskId(null);
      fitCanvasToViewport(state.project.width, state.project.height);
    }
  };

  const handleOpenRecent = (entry: RecentFileEntry) => {
    setModal(null);
    if (entry.isSample && entry.sampleId) {
      const found = SAMPLE_PHOTOS.find((s) => s.id === entry.sampleId);
      if (found) {
        handleOpenOrAddSample(found, false);
        return;
      }
    }
    if (entry.thumbnailSrc) {
      clearLayerRenderCache();
      const { state, layerId } = createProjectFromImage({
        name: entry.name,
        src: entry.thumbnailSrc,
        width: entry.width,
        height: entry.height,
      });
      setProjectState(state);
      setHistory(createInitialHistory(state, `打开最近文件: ${entry.name}`));
      setSelectedLayerId(layerId);
      setSelectedMaskId(null);
      fitCanvasToViewport(state.project.width, state.project.height);
    } else {
      setModal('open');
    }
  };

  const openOrImportFile = async (file: File, asLayer: boolean) => {
    if (file.name.toLowerCase().endsWith('.lcp')) {
      try {
        const text = await file.text();
        const parsed = parseProjectFromLcp(text);
        clearLayerRenderCache();
        setProjectState(parsed);
        setHistory(createInitialHistory(parsed, `打开项目: ${parsed.project.name}`));
        setSelectedLayerId(parsed.layers[parsed.layers.length - 1]?.id ?? null);
        setSelectedMaskId(null);
        fitCanvasToViewport(parsed.project.width, parsed.project.height);
        showToast(`已恢复项目「${parsed.project.name}」`);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '无法打开该 .lcp 项目文件',
          'error'
        );
      }
      return;
    }

    try {
      const loaded = await loadLocalImageFile(file);
      setRecentFiles(
        recordRecentFile({
          id: `recent_${loaded.name}`,
          name: loaded.name,
          width: loaded.width,
          height: loaded.height,
          format: loaded.exif.fileFormat,
          openedAt: Date.now(),
          thumbnailSrc: loaded.dataUrl,
        })
      );

      if (asLayer) {
        const { state, layerId } = addImageLayerToProject(projectState, {
          name: loaded.name,
          src: loaded.dataUrl,
          width: loaded.width,
          height: loaded.height,
          exif: loaded.exif,
        });
        commitState(state, `导入图层: ${loaded.name}`, layerId);
        setInspectorTab('layers');
        setActiveTool('move');
      } else {
        clearLayerRenderCache();
        const { state, layerId } = createProjectFromImage({
          name: loaded.name,
          src: loaded.dataUrl,
          width: loaded.width,
          height: loaded.height,
          exif: loaded.exif,
        });
        setProjectState(state);
        setHistory(createInitialHistory(state, `打开照片: ${loaded.name}`));
        setSelectedLayerId(layerId);
        setSelectedMaskId(null);
        fitCanvasToViewport(state.project.width, state.project.height);
      }
      showToast(`已加载「${loaded.name}」(${loaded.exif.fileFormat})`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '无法读取该图片或 RAW 文件',
        'error'
      );
    }
  };

  const handleLocalImagePicked = async (
    e: React.ChangeEvent<HTMLInputElement>,
    asLayer: boolean
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await openOrImportFile(file, asLayer);
  };

  const handleSaveLcpProject = useCallback(() => {
    try {
      const json = serializeProjectToLcp(projectState);
      const blob = new Blob([json], { type: 'application/json' });
      const safeName = (projectState.project.name || 'LiteCanvas项目').replace(
        /[\\/:*?"<>|]/g,
        '_'
      );
      triggerFileDownload(blob, `${safeName}.lcp`);
      showToast(`已保存项目文件 ${safeName}.lcp`);
    } catch {
      showToast('保存项目文件失败', 'error');
    }
  }, [projectState, showToast]);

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
      `裁剪画布 (${next.project.width}×${next.project.height})`
    );
    setActiveTool('move');
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  const handleRotate90 = (cw: boolean) => {
    const angle = cw ? 90 : -90;
    const next = rotateProjectCanvas(projectState, angle, true);
    commitState(next, cw ? '顺时针旋转 90°' : '逆时针旋转 90°');
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  const handleFlip = (axis: 'horizontal' | 'vertical') => {
    const next = flipProjectCanvas(projectState, axis);
    commitState(next, axis === 'horizontal' ? '水平翻转画布' : '垂直翻转画布');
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
      `${opts.mode === 'image' ? '调整图像大小' : '调整画布大小'} (${next.project.width}×${next.project.height})`
    );
    setModal(null);
    fitCanvasToViewport(next.project.width, next.project.height);
  };

  // Text / Shape / Paint
  const handlePlaceText = useCallback(
    (x?: number, y?: number) => {
      const { state, layerId } = addTextLayerToProject(projectState, { x, y });
      commitState(state, '添加文字图层', layerId);
      setActiveTool('move');
      setInspectorTab('layers');
    },
    [projectState, commitState]
  );

  const handlePlaceShape = useCallback(
    (kind: ShapeKind, x?: number, y?: number) => {
      const { state, layerId } = addShapeLayerToProject(projectState, kind, {
        x,
        y,
        fillColor: shapeSettings.fillColor,
        strokeColor: shapeSettings.strokeColor,
        strokeWidth: shapeSettings.strokeWidth,
      });
      commitState(state, '添加形状图层', layerId);
      setActiveTool('move');
      setInspectorTab('layers');
    },
    [projectState, shapeSettings, commitState]
  );

  const handlePaintStroke = useCallback(
    (stroke: PaintStroke, commit: boolean) => {
      setProjectState((prev) => {
        const ensured = ensurePaintLayer(prev);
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
        if (commit) {
          setSelectedLayerId(targetId);
          setHistory((h) =>
            pushHistoryEntry(
              h,
              next,
              stroke.mode === 'eraser' ? '橡皮擦涂抹' : '画笔绘制'
            )
          );
        }
        return next;
      });
    },
    []
  );

  const handleDeleteSelectedLayer = useCallback(() => {
    if (!selectedLayerId) return;
    const target = projectState.layers.find((l) => l.id === selectedLayerId);
    if (!target) return;
    const next = deleteLayer(projectState, selectedLayerId);
    const nextSel = next.layers[next.layers.length - 1]?.id ?? null;
    commitState(next, `删除图层: ${target.name}`, nextSel);
  }, [selectedLayerId, projectState, commitState]);

  const handleDuplicateSelectedLayer = useCallback(() => {
    if (!selectedLayerId) return;
    const { state, layerId } = duplicateLayer(projectState, selectedLayerId);
    if (layerId) commitState(state, '复制图层', layerId);
  }, [selectedLayerId, projectState, commitState]);

  const handleZoomAction = useCallback(
    (action: 'in' | 'out' | 'fit' | '100') => {
      if (action === 'in') {
        setZoom((z) => clamp(Number((z * 1.18).toFixed(3)), 0.05, 4));
      } else if (action === 'out') {
        setZoom((z) => clamp(Number((z / 1.18).toFixed(3)), 0.05, 4));
      } else if (action === '100') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else {
        fitCanvasToViewport(projectState.project.width, projectState.project.height);
      }
    },
    [fitCanvasToViewport, projectState.project.width, projectState.project.height]
  );

  // Export handler
  const handleExport = async (opts: {
    filename: string;
    format: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
    quality: number;
    scale: number;
    colorSpace: ColorSpaceProfile;
    preserveExif: boolean;
  }) => {
    setIsExporting(true);
    try {
      const blob = await exportProjectToBlob(
        projectState,
        imageCache,
        allPresets,
        opts
      );
      const ext =
        opts.format === 'image/png'
          ? 'png'
          : opts.format === 'image/webp'
            ? 'webp'
            : opts.format === 'image/tiff'
              ? 'tiff'
              : 'jpg';
      triggerFileDownload(blob, `${opts.filename}.${ext}`);
      setModal(null);
      showToast(`已成功导出 ${opts.filename}.${ext} (${opts.colorSpace})`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '图片导出失败，请重试',
        'error'
      );
    } finally {
      setIsExporting(false);
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if (isEditingText) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (mod && e.key.toLowerCase() === 'y') ||
        (mod && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveLcpProject();
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setModal('open');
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
      } else if (e.key === '\\') {
        setCompareMode((m) => (m === 'off' ? 'toggle' : 'off'));
      } else if (!mod) {
        const lower = e.key.toLowerCase();
        if (lower === 'v') handleSelectTool('move');
        else if (lower === 'c') handleSelectTool('crop');
        else if (lower === 'w') handleSelectTool('wb');
        else if (lower === 'g') handleSelectTool('linear-mask');
        else if (lower === 'j') handleSelectTool('radial-mask');
        else if (lower === 'b') handleSelectTool('brush');
        else if (lower === 'e') handleSelectTool('eraser');
        else if (lower === 't') handleSelectTool('text');
        else if (lower === 'u') handleSelectTool('shape');
        else if (lower === 'h') handleSelectTool('hand');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleSaveLcpProject,
    handleZoomAction,
    handleDeleteSelectedLayer,
    handleSelectTool,
    selectedLayerId,
  ]);

  const isMaskBrushMode =
    inspectorTab === 'masks' &&
    activeTool === 'brush' &&
    selectedMask?.type === 'brush';

  const ACCEPTED_IMAGE_FORMATS =
    '.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,image/*';

  return (
    <div className="h-screen w-screen flex flex-col bg-[#111215] text-[#F1F3F5] overflow-hidden">
      {/* Hidden local file inputs */}
      <input
        ref={openImageInputRef}
        type="file"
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
        canUndo={history.index > 0}
        canRedo={history.index < history.entries.length - 1}
        compareMode={compareMode}
        showGrid={showGrid}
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
        onSaveProject={handleSaveLcpProject}
        onOpenExport={() => setModal('export')}
        onCopyParams={handleCopyParams}
        onPasteParams={handlePasteParams}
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
            commitState(next, dir === 'up' ? '上移图层' : '下移图层');
          }
        }}
        onZoomChange={handleZoomAction}
        onToggleGrid={() => setShowGrid((g) => !g)}
        onOpenHelp={() => setModal('help')}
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
          zoom={zoom}
          pan={pan}
          showGrid={showGrid}
          compareMode={compareMode}
          splitPosition={splitPosition}
          brushSettings={brushSettings}
          shapeSettings={shapeSettings}
          cropAspect={cropAspect}
          customCropRatio={customCropRatio}
          cropRect={cropRect}
          straightenAngle={straightenAngle}
          onChangePan={setPan}
          onChangeSplitPosition={setSplitPosition}
          onZoomWheel={(deltaY) => {
            setZoom((z) =>
              clamp(Number((z * (deltaY < 0 ? 1.08 : 0.92)).toFixed(3)), 0.05, 4)
            );
          }}
          onFitWindow={() =>
            fitCanvasToViewport(
              projectState.project.width,
              projectState.project.height
            )
          }
          onSelectLayer={setSelectedLayerId}
          onTransformLayer={(id, nextTransform, commitLabel) => {
            handleUpdateLayer(
              id,
              { transform: nextTransform },
              commitLabel
            );
          }}
          onPlaceTextAt={(x, y) => handlePlaceText(x, y)}
          onPlaceShapeAt={(x, y, kind) => handlePlaceShape(kind, x, y)}
          onPaintStroke={handlePaintStroke}
          onMaskBrushStroke={handleMaskBrushStroke}
          onUpdateMaskGeometry={handleUpdateMask}
          onPickWhiteBalance={handlePickWhiteBalance}
          onChangeCropAspect={setCropAspect}
          onChangeCustomCropRatio={setCustomCropRatio}
          onChangeCropRect={setCropRect}
          onChangeStraightenAngle={setStraightenAngle}
          onConfirmCrop={handleConfirmCrop}
          onCancelCrop={() => setActiveTool('move')}
          onDoubleClickTextLayer={(id) => {
            setSelectedLayerId(id);
            setInspectorTab('layers');
            setTimeout(() => {
              document.getElementById('text-content-input')?.focus();
            }, 40);
          }}
          onDropImageFile={(file) => openOrImportFile(file, false)}
          onCanvasRendered={handleCanvasRendered}
        />

        <InspectorPanel
          activeTab={inspectorTab}
          onChangeTab={setInspectorTab}
          activeTool={activeTool}
          histogram={histogram}
          layers={projectState.layers}
          selectedLayerId={selectedLayerId}
          targetImageLayer={targetImageLayer}
          targetSourceImage={targetSourceImage}
          targetAsset={targetAsset}
          presets={allPresets}
          historyEntries={history.entries}
          historyIndex={history.index}
          brushSettings={brushSettings}
          shapeSettings={shapeSettings}
          selectedMaskId={selectedMaskId}
          showMaskOverlay={showMaskOverlay}
          hasCopiedParams={Boolean(copiedParams)}
          onChangeBrushSettings={setBrushSettings}
          onChangeShapeSettings={setShapeSettings}
          onUpdateAdjustments={handleUpdateAdjustments}
          onUpdateCurves={handleUpdateCurves}
          onUpdateHsl={handleUpdateHsl}
          onCopyParams={handleCopyParams}
          onPasteParams={handlePasteParams}
          onActivateTool={handleSelectTool}
          onSaveCustomPreset={handleSaveCustomPreset}
          onDeleteCustomPreset={handleDeleteCustomPreset}
          onChangeFilter={handleChangeFilter}
          onSelectLayer={setSelectedLayerId}
          onUpdateLayer={handleUpdateLayer}
          onReorderLayer={(id, dir) => {
            const next = reorderLayer(projectState, id, dir);
            if (next !== projectState) {
              commitState(next, dir === 'up' ? '上移图层' : '下移图层');
            }
          }}
          onDuplicateLayer={(id) => {
            const { state, layerId } = duplicateLayer(projectState, id);
            if (layerId) commitState(state, '复制图层', layerId);
          }}
          onDeleteLayer={(id) => {
            const target = projectState.layers.find((l) => l.id === id);
            const next = deleteLayer(projectState, id);
            const nextSel = next.layers[next.layers.length - 1]?.id ?? null;
            commitState(next, `删除图层: ${target?.name || ''}`, nextSel);
          }}
          onImportImageLayer={() => setModal('import-layer')}
          onAddTextLayer={() => handlePlaceText()}
          onAddShapeLayer={(kind) => handlePlaceShape(kind)}
          onJumpToHistory={handleJumpToHistory}
          onToggleMaskOverlay={() => setShowMaskOverlay((v) => !v)}
          onSelectMask={setSelectedMaskId}
          onCreateMask={handleCreateMask}
          onUpdateMask={handleUpdateMask}
          onDeleteMask={handleDeleteMask}
        />
      </div>

      <StatusBar
        width={projectState.project.width}
        height={projectState.project.height}
        dpi={projectState.project.dpi}
        zoom={zoom}
        activeTool={activeTool}
        compareMode={compareMode}
        selectedLayerName={selectedLayer?.name ?? null}
        layerCount={projectState.layers.length}
        showGrid={showGrid}
        onZoomAction={handleZoomAction}
        onToggleGrid={() => setShowGrid((g) => !g)}
      />

      {/* Modals */}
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
          onPickLocalImage={() =>
            modal === 'import-layer'
              ? importLayerInputRef.current?.click()
              : openImageInputRef.current?.click()
          }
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
      {modal === 'export' && (
        <ExportModal
          projectName={projectState.project.name}
          width={projectState.project.width}
          height={projectState.project.height}
          isExporting={isExporting}
          onClose={() => setModal(null)}
          onExport={handleExport}
        />
      )}
      {modal === 'help' && <ShortcutsModal onClose={() => setModal(null)} />}

      {/* Non-blocking Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-11 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-medium shadow-xl border ${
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
