import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Columns2,
  Download,
  Eye,
  Flag,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Grid,
  Link2,
  Link2Off,
  Maximize2,
  Play,
  Pause,
  RotateCcw,
  SplitSquareHorizontal,
  Star,
  Trash2,
  Unlink2,
  X,
  Zap,
} from 'lucide-react';
import {
  CachedImageSource,
  getImageSourceDimensions,
  LoadedImageCache,
  renderProjectToCanvas,
} from '../engine/canvasRenderer';
import { getRegisteredRawBitmap } from '../utils/rawBitmapCache';
import {
  applyPanDeltaToNormalized,
  assignCompareSlot,
  clampZoom,
  CompareCandidateMeta,
  CompareFlagFilter,
  CompareSelectionState,
  CompareSortMode,
  computeEffectivePaneScale,
  computeTenengradSharpnessScore,
  filterAndSortCompareCandidates,
  normalizedPanToPixels,
  PaneViewportTransform,
  resolveInitialCompareSelection,
  sanitizeCompareSelection,
  stepFlickerSide,
  stepZoomFromWheel,
  summarizeCullCounts,
  swapCompareSlots,
  toggleMultiCompareCandidate,
} from '../engine/cullCompare';
import { COLOR_LABEL_META } from '../engine/contactSheet';
import type {
  ColorLabel,
  CullFlag,
  FilterPreset,
  ImageLayer,
  PhotoCompareViewMode,
  PhotoRating,
  ProjectState,
} from '../types/editor';

export interface PhotoCompareDocItem {
  id: string;
  title: string;
  state: ProjectState;
  isDirty: boolean;
  rating: PhotoRating;
  cullFlag: CullFlag;
  colorLabel?: ColorLabel;
  thumbnailSrc: string;
}

interface PhotoCompareModalProps {
  docs: PhotoCompareDocItem[];
  activeDocId: string;
  preselectedIds: string[];
  imageCache: LoadedImageCache;
  presets: FilterPreset[];
  onClose: () => void;
  onSetActiveDoc: (docId: string) => void;
  onSetRating: (docId: string, rating: PhotoRating) => void;
  onSetCullFlag: (docId: string, flag: CullFlag) => void;
  onSetColorLabel: (docId: string, label: ColorLabel) => void;
  onImportMorePhotos: () => void;
  onCloseRejectedDocs: (rejectIds: string[]) => void;
  onBatchExportPicks: (pickIds: string[]) => void;
}

function getDocPrimaryExifSummary(doc: PhotoCompareDocItem): string {
  const imgLayer = doc.state.layers.find((l): l is ImageLayer => l.type === 'image');
  const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
  const exif = asset?.exif;
  const parts: string[] = [`${doc.state.project.width}×${doc.state.project.height}`];
  if (exif?.focalLength) parts.push(exif.focalLength);
  if (exif?.aperture) parts.push(exif.aperture);
  if (exif?.shutterSpeed) parts.push(exif.shutterSpeed);
  if (exif?.iso) parts.push(`ISO ${exif.iso}`);
  if (exif?.exposureBias) parts.push(exif.exposureBias);
  if (exif?.fileFormat?.startsWith('RAW')) {
    const cfa = exif.rawParams?.cfaPattern ? ` ${exif.rawParams.cfaPattern}` : '';
    parts.push(`${exif.bitDepth}-bit RAW${cfa}`);
  }
  if (exif?.gps) parts.push(`GPS ${exif.gps.formatted}`);
  return parts.join(' · ');
}

interface CompareCanvasSurfaceProps {
  doc: PhotoCompareDocItem;
  slotKey: string;
  imageCache: LoadedImageCache;
  presets: FilterPreset[];
  viewportTransform: PaneViewportTransform;
  showOriginal: boolean;
  showGrid: boolean;
  clipPath?: string;
  isTransparentLayer?: boolean;
  onMeasuredSize?: (w: number, h: number) => void;
  onWheelZoom: (slotKey: string, deltaY: number) => void;
  onPanDelta: (slotKey: string, dx: number, dy: number, dispW: number, dispH: number) => void;
  onDoubleClickToggleZoom: () => void;
}

const CompareCanvasSurface: React.FC<CompareCanvasSurfaceProps> = ({
  doc,
  slotKey,
  imageCache,
  presets,
  viewportTransform,
  showOriginal,
  showGrid,
  clipPath,
  isTransparentLayer = false,
  onMeasuredSize,
  onWheelZoom,
  onPanDelta,
  onDoubleClickToggleZoom,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 600, h: 420 });
  const [localCacheVer, setLocalCacheVer] = useState(0);
  const localCacheRef = useRef<LoadedImageCache>({});
  const dragRef = useRef<{ startX: number; startY: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth || 600;
      const h = el.clientHeight || 420;
      setBoxSize({ w, h });
      onMeasuredSize?.(w, h);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [onMeasuredSize]);

  // Ensure all assets referenced by this doc are decoded in memory
  useEffect(() => {
    let cancelled = false;
    const assets = Object.values(doc.state.assets);
    for (const asset of assets) {
      if (!asset.src) continue;
      if (imageCache[asset.id] || localCacheRef.current[asset.id]) continue;
      const bm = getRegisteredRawBitmap(asset.src);
      if (bm) {
        localCacheRef.current[asset.id] = bm;
        setLocalCacheVer((v) => v + 1);
        continue;
      }
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        localCacheRef.current[asset.id] = img;
        setLocalCacheVer((v) => v + 1);
      };
      img.src = asset.src;
    }
    return () => {
      cancelled = true;
    };
  }, [doc.state.assets, imageCache]);

  const mergedCache = useMemo(
    () => ({ ...localCacheRef.current, ...imageCache }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [imageCache, localCacheVer, doc.id]
  );

  const scale = computeEffectivePaneScale(
    viewportTransform.zoomMode,
    doc.state.project.width,
    doc.state.project.height,
    boxSize.w,
    boxSize.h,
    24
  );

  const dispW = Math.max(1, Math.round(doc.state.project.width * scale));
  const dispH = Math.max(1, Math.round(doc.state.project.height * scale));
  const panPx = normalizedPanToPixels(
    viewportTransform.normPanX,
    viewportTransform.normPanY,
    dispW,
    dispH
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const maxProjectDim = Math.max(
      doc.state.project.width,
      doc.state.project.height,
      1
    );
    const displayedMaxDim = Math.max(dispW, dispH);
    const useFullRes = scale >= 0.85 || maxProjectDim <= 2400;
    const dynamicPreviewDim = Math.min(
      3000,
      Math.max(1000, Math.round(displayedMaxDim * 1.4))
    );

    renderProjectToCanvas(canvas, doc.state, mergedCache, {
      fullResolution: useFullRes,
      maxPreviewDim: dynamicPreviewDim,
      showOriginal,
      presets,
    });
  }, [doc.state, mergedCache, presets, scale, dispW, dispH, showOriginal]);

  // Non-passive wheel listener so zoom never triggers passive-listener console errors
  const wheelHandlerRef = useRef<(deltaY: number) => void>(() => {});
  wheelHandlerRef.current = (deltaY: number) => onWheelZoom(slotKey, deltaY);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      wheelHandlerRef.current(e.deltaY);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  return (
    <div
      ref={containerRef}
      data-testid={`compare-surface-${slotKey}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { startX: e.clientX, startY: e.clientY };
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        dragRef.current = { startX: e.clientX, startY: e.clientY };
        onPanDelta(slotKey, dx, dy, dispW, dispH);
      }}
      onPointerUp={(e) => {
        if (dragRef.current) {
          dragRef.current = null;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClickToggleZoom();
      }}
      style={clipPath ? { clipPath } : undefined}
      className={`relative w-full h-full overflow-hidden flex items-center justify-center cursor-grab active:cursor-grabbing select-none ${
        isTransparentLayer ? '' : 'bg-[#0D0E12]'
      }`}
    >
      <div
        style={{
          width: `${dispW}px`,
          height: `${dispH}px`,
          transform: `translate(${panPx.x}px, ${panPx.y}px)`,
        }}
        className="relative shrink-0 shadow-[0_14px_40px_rgba(0,0,0,0.65)] ring-1 ring-white/15"
      >
        <canvas
          ref={canvasRef}
          data-testid={`compare-canvas-${slotKey}`}
          data-doc-id={doc.id}
          data-show-original={String(showOriginal)}
          data-zoom-scale={scale.toFixed(3)}
          style={{
            width: '100%',
            height: '100%',
            imageRendering: scale >= 2 ? 'pixelated' : 'auto',
          }}
          className="block"
        />
        {showGrid && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none"
          >
            <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/45" />
            <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/45" />
            <div className="absolute left-0 right-0 top-1/3 h-px bg-white/45" />
            <div className="absolute left-0 right-0 top-2/3 h-px bg-white/45" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-px bg-blue-400/80" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-5 w-px bg-blue-400/80" />
          </div>
        )}
      </div>
    </div>
  );
};

export const PhotoCompareModal: React.FC<PhotoCompareModalProps> = ({
  docs,
  activeDocId,
  preselectedIds,
  imageCache,
  presets,
  onClose,
  onSetActiveDoc,
  onSetRating,
  onSetCullFlag,
  onSetColorLabel,
  onImportMorePhotos,
  onCloseRejectedDocs,
  onBatchExportPicks,
}) => {
  const [selection, setSelection] = useState<CompareSelectionState>(() =>
    resolveInitialCompareSelection(
      docs.map((d) => d.id),
      activeDocId,
      preselectedIds
    )
  );

  // Sync & viewport transform state
  const [syncZoom, setSyncZoom] = useState(true);
  const [syncPan, setSyncPan] = useState(true);
  const [sharedViewport, setSharedViewport] = useState<PaneViewportTransform>({
    zoomMode: 'fit',
    normPanX: 0,
    normPanY: 0,
  });
  const [paneViewports, setPaneViewports] = useState<
    Record<string, PaneViewportTransform>
  >({});

  // Original vs Processed toggles (global and per-slot)
  const [globalShowOriginal, setGlobalShowOriginal] = useState(false);
  const [paneOriginalMap, setPaneOriginalMap] = useState<Record<string, boolean>>({});

  // Composition rule-of-thirds overlay
  const [showGrid, setShowGrid] = useState(false);

  // Split A/B wipe ratio
  const [splitPos, setSplitPos] = useState(0.5);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const draggingSplitRef = useRef(false);

  // Flicker mode auto-blink state
  const [autoFlicker, setAutoFlicker] = useState(false);
  const [flickerIntervalMs, setFlickerIntervalMs] = useState<400 | 800 | 1500>(800);

  // Candidate tray filter & sort
  const [flagFilter, setFlagFilter] = useState<CompareFlagFilter>('all');
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [minRating, setMinRating] = useState<PhotoRating>(0);
  const [sortBy, setSortBy] = useState<CompareSortMode>('order');

  // Computed Tenengrad focus sharpness scores per doc
  const [sharpnessMap, setSharpnessMap] = useState<Record<string, number>>({});
  const measuredSizeRef = useRef<{ w: number; h: number }>({ w: 600, h: 420 });

  // Keep selection sanitized if user deletes/closes documents or imports new ones
  useEffect(() => {
    setSelection((prev) =>
      sanitizeCompareSelection(
        prev,
        docs.map((d) => d.id)
      )
    );
  }, [docs]);

  // Compute deterministic Tenengrad focus sharpness index on lightweight offscreen thumbnails
  useEffect(() => {
    let cancelled = false;
    const computeNext = async () => {
      const updates: Record<string, number> = {};
      for (const doc of docs) {
        if (sharpnessMap[doc.id] !== undefined) continue;
        const imgLayer = doc.state.layers.find((l): l is ImageLayer => l.type === 'image');
        const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
        const src = asset?.src || doc.thumbnailSrc;
        if (!src) {
          updates[doc.id] = 0;
          continue;
        }
        try {
          const img: CachedImageSource =
            (asset && imageCache[asset.id]) ||
            getRegisteredRawBitmap(src) ||
            (await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = reject;
              el.src = src;
            }));
          if (cancelled) return;
          const dims = getImageSourceDimensions(img);
          const natW = dims.width || 1;
          const natH = dims.height || 1;
          const scale = Math.min(1, 260 / Math.max(natW, natH));
          const sw = Math.max(8, Math.round(natW * scale));
          const sh = Math.max(8, Math.round(natH * scale));
          const off = document.createElement('canvas');
          off.width = sw;
          off.height = sh;
          const ctx = off.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(img, 0, 0, sw, sh);
            const data = ctx.getImageData(0, 0, sw, sh).data;
            updates[doc.id] = computeTenengradSharpnessScore(data, sw, sh);
          }
        } catch {
          updates[doc.id] = 0;
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setSharpnessMap((prev) => ({ ...prev, ...updates }));
      }
    };
    void computeNext();
    return () => {
      cancelled = true;
    };
  }, [docs, imageCache, sharpnessMap]);

  // Flicker timer
  useEffect(() => {
    if (selection.mode !== 'flicker' || !autoFlicker) return;
    const id = window.setInterval(() => {
      setSelection((prev) => ({
        ...prev,
        flickerSide: stepFlickerSide(prev.flickerSide),
      }));
    }, flickerIntervalMs);
    return () => window.clearInterval(id);
  }, [selection.mode, autoFlicker, flickerIntervalMs]);

  const docById = useMemo(() => {
    const map = new Map<string, PhotoCompareDocItem>();
    for (const d of docs) map.set(d.id, d);
    return map;
  }, [docs]);

  const docA = docById.get(selection.slotAId) ?? docs[0];
  const docB = docById.get(selection.slotBId) ?? docs[1] ?? docs[0];

  const multiDocs = useMemo(() => {
    const list = selection.multiIds
      .map((id) => docById.get(id))
      .filter((d): d is PhotoCompareDocItem => Boolean(d));
    return list.slice(0, selection.multiSlotCount);
  }, [selection.multiIds, selection.multiSlotCount, docById]);

  const cullCounts = useMemo(
    () => summarizeCullCounts(docs),
    [docs]
  );

  const candidateList = useMemo(() => {
    const mapped: Array<CompareCandidateMeta & { doc: PhotoCompareDocItem }> =
      docs.map((doc) => {
        const imgLayer = doc.state.layers.find(
          (l): l is ImageLayer => l.type === 'image'
        );
        const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
        return {
          id: doc.id,
          title: doc.title,
          width: doc.state.project.width,
          height: doc.state.project.height,
          rating: doc.rating,
          cullFlag: doc.cullFlag,
          colorLabel: doc.colorLabel ?? 'none',
          dateTimeOriginal: asset?.exif?.dateTimeOriginal,
          sharpnessScore: sharpnessMap[doc.id],
          doc,
        };
      });
    return filterAndSortCompareCandidates(mapped, {
      flagFilter,
      minRating,
      colorLabel: colorFilter,
      sortBy,
    });
  }, [docs, sharpnessMap, flagFilter, minRating, colorFilter, sortBy]);

  const getViewportForSlot = useCallback(
    (slotKey: string): PaneViewportTransform => {
      const local = paneViewports[slotKey];
      return {
        zoomMode: syncZoom
          ? sharedViewport.zoomMode
          : local?.zoomMode ?? sharedViewport.zoomMode,
        normPanX: syncPan
          ? sharedViewport.normPanX
          : local?.normPanX ?? sharedViewport.normPanX,
        normPanY: syncPan
          ? sharedViewport.normPanY
          : local?.normPanY ?? sharedViewport.normPanY,
      };
    },
    [paneViewports, sharedViewport, syncZoom, syncPan]
  );

  const setZoomPreset = useCallback(
    (zoomMode: 'fit' | number) => {
      setSharedViewport((prev) => ({
        ...prev,
        zoomMode,
        ...(zoomMode === 'fit' ? { normPanX: 0, normPanY: 0 } : {}),
      }));
      if (!syncZoom) {
        setPaneViewports((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(next)) {
            next[k] = {
              ...next[k],
              zoomMode,
              ...(zoomMode === 'fit' ? { normPanX: 0, normPanY: 0 } : {}),
            };
          }
          return next;
        });
      }
    },
    [syncZoom]
  );

  const handleResetView = useCallback(() => {
    setSharedViewport({ zoomMode: 'fit', normPanX: 0, normPanY: 0 });
    setPaneViewports({});
  }, []);

  const handleWheelZoom = useCallback(
    (slotKey: string, deltaY: number) => {
      const refDoc =
        slotKey === 'A'
          ? docA
          : slotKey === 'B'
            ? docB
            : docById.get(slotKey.replace(/^multi-/, '')) ?? docA;
      const w = refDoc?.state.project.width ?? 1920;
      const h = refDoc?.state.project.height ?? 1080;

      if (syncZoom) {
        setSharedViewport((prev) => {
          const curScale = computeEffectivePaneScale(
            prev.zoomMode,
            w,
            h,
            measuredSizeRef.current.w,
            measuredSizeRef.current.h,
            24
          );
          return {
            ...prev,
            zoomMode: stepZoomFromWheel(curScale, deltaY),
          };
        });
      } else {
        setPaneViewports((prev) => {
          const cur = prev[slotKey] ?? sharedViewport;
          const curScale = computeEffectivePaneScale(
            cur.zoomMode,
            w,
            h,
            measuredSizeRef.current.w,
            measuredSizeRef.current.h,
            24
          );
          return {
            ...prev,
            [slotKey]: {
              ...cur,
              zoomMode: stepZoomFromWheel(curScale, deltaY),
            },
          };
        });
      }
    },
    [docA, docB, docById, syncZoom, sharedViewport]
  );

  const handlePanDelta = useCallback(
    (slotKey: string, dx: number, dy: number, dispW: number, dispH: number) => {
      if (syncPan) {
        setSharedViewport((prev) => {
          const next = applyPanDeltaToNormalized(
            prev.normPanX,
            prev.normPanY,
            dx,
            dy,
            dispW,
            dispH
          );
          return { ...prev, normPanX: next.nx, normPanY: next.ny };
        });
      } else {
        setPaneViewports((prev) => {
          const cur = prev[slotKey] ?? sharedViewport;
          const next = applyPanDeltaToNormalized(
            cur.normPanX,
            cur.normPanY,
            dx,
            dy,
            dispW,
            dispH
          );
          return {
            ...prev,
            [slotKey]: {
              ...cur,
              normPanX: next.nx,
              normPanY: next.ny,
            },
          };
        });
      }
    },
    [syncPan, sharedViewport]
  );

  const handleToggleDoubleClickZoom = useCallback(() => {
    setSharedViewport((prev) =>
      prev.zoomMode === 'fit'
        ? { ...prev, zoomMode: 1 }
        : { zoomMode: 'fit', normPanX: 0, normPanY: 0 }
    );
  }, []);

  // Focused document for quick keyboard culling (P/X/U/1-5)
  const focusedDoc = useMemo(() => {
    if (selection.mode === 'flicker') {
      return selection.flickerSide === 'A' ? docA : docB;
    }
    return selection.activeFillTarget === 'A' ? docA : docB;
  }, [selection.mode, selection.flickerSide, selection.activeFillTarget, docA, docB]);

  // Modal keyboard shortcuts (captured so editor shortcuts under modal don't collide)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === ' ' && selection.mode === 'flicker') {
        e.preventDefault();
        e.stopPropagation();
        setAutoFlicker(false);
        setSelection((prev) => ({
          ...prev,
          flickerSide: stepFlickerSide(prev.flickerSide),
        }));
        return;
      }
      if (e.key === '\\') {
        e.preventDefault();
        e.stopPropagation();
        setGlobalShowOriginal((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        setZoomPreset('fit');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        e.stopPropagation();
        setZoomPreset(1);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && focusedDoc) {
        const lower = e.key.toLowerCase();
        if (lower === 'p') {
          e.preventDefault();
          e.stopPropagation();
          onSetCullFlag(
            focusedDoc.id,
            focusedDoc.cullFlag === 'pick' ? 'unflagged' : 'pick'
          );
        } else if (lower === 'x') {
          e.preventDefault();
          e.stopPropagation();
          onSetCullFlag(
            focusedDoc.id,
            focusedDoc.cullFlag === 'reject' ? 'unflagged' : 'reject'
          );
        } else if (lower === 'u') {
          e.preventDefault();
          e.stopPropagation();
          onSetCullFlag(focusedDoc.id, 'unflagged');
        } else if (lower === 's') {
          e.preventDefault();
          e.stopPropagation();
          setSelection((prev) => swapCompareSlots(prev));
        } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          const num = Number(e.key) as PhotoRating;
          onSetRating(focusedDoc.id, focusedDoc.rating === num ? 0 : num);
        } else if (e.key === '0') {
          e.preventDefault();
          e.stopPropagation();
          onSetRating(focusedDoc.id, 0);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    selection.mode,
    focusedDoc,
    onClose,
    onSetCullFlag,
    onSetRating,
    setZoomPreset,
  ]);

  const displayedZoomLabel = useMemo(() => {
    if (sharedViewport.zoomMode === 'fit') return '适应';
    return `${Math.round(clampZoom(sharedViewport.zoomMode) * 100)}%`;
  }, [sharedViewport.zoomMode]);

  const renderPaneHeader = (
    slotLabel: string,
    slotKey: string,
    doc: PhotoCompareDocItem,
    accentClass: string,
    options?: {
      isActiveTarget?: boolean;
      onMakeTarget?: () => void;
      onRemoveMulti?: () => void;
    }
  ) => {
    const paneOrig = globalShowOriginal || Boolean(paneOriginalMap[slotKey]);
    const sharpness = sharpnessMap[doc.id];

    return (
      <div
        onClick={() => options?.onMakeTarget?.()}
        className={`h-9 px-2.5 bg-[#15171D] border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0 ${
          options?.onMakeTarget ? 'cursor-pointer' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded text-[11px] font-semibold font-mono-tabular shrink-0 ${accentClass}`}
          >
            {slotLabel}
          </span>
          <span className="text-xs font-medium text-white truncate">
            {doc.title}
          </span>
          <span
            className={`${
              selection.mode === 'multi-grid' && selection.multiSlotCount >= 3
                ? 'hidden 2xl:inline'
                : 'hidden xl:inline'
            } text-[11px] text-[#8E96A4] font-mono-tabular truncate`}
          >
            {getDocPrimaryExifSummary(doc)}
            {sharpness !== undefined ? ` · 锐度 ${sharpness.toFixed(1)}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (globalShowOriginal) {
                setGlobalShowOriginal(false);
                setPaneOriginalMap((prev) => ({ ...prev, [slotKey]: false }));
              } else {
                setPaneOriginalMap((prev) => ({
                  ...prev,
                  [slotKey]: !prev[slotKey],
                }));
              }
            }}
            aria-pressed={paneOrig}
            title="切换该窗口显示原始图像 vs 处理后效果"
            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
              paneOrig
                ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
                : 'bg-[#20242D] hover:bg-[#2A2F3A] text-[#C8CDD6]'
            }`}
          >
            {paneOrig ? '原图' : '已调色'}
          </button>

          {selection.mode === 'multi-grid' && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelection((prev) => assignCompareSlot(prev, 'A', doc.id));
                }}
                title="设为对比基准 A"
                className="px-1.5 py-1 rounded bg-[#20242D] hover:bg-blue-600/30 text-[10px] text-[#C8CDD6] hover:text-white whitespace-nowrap"
              >
                设为 A
              </button>
              {options?.onRemoveMulti && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    options.onRemoveMulti?.();
                  }}
                  aria-label={`从多图网格移除 ${doc.title}`}
                  title="移出对比网格"
                  className="p-1 rounded hover:bg-white/10 text-[#8E96A4] hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderPaneFooter = (doc: PhotoCompareDocItem, compact = false) => {
    return (
      <div className="h-9 px-2.5 bg-[#15171D] border-t border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onSetCullFlag(doc.id, doc.cullFlag === 'pick' ? 'unflagged' : 'pick')
            }
            aria-pressed={doc.cullFlag === 'pick'}
            aria-label={`标记 ${doc.title} 为精选`}
            title="精选保留 (P)"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
              doc.cullFlag === 'pick'
                ? 'bg-emerald-600/25 border border-emerald-500/60 text-emerald-200'
                : 'bg-[#20242D] hover:bg-[#2A2F3A] text-[#C8CDD6]'
            }`}
          >
            <Check className="w-3 h-3" />
            <span>{compact ? '精选' : '精选 (P)'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSetCullFlag(
                doc.id,
                doc.cullFlag === 'reject' ? 'unflagged' : 'reject'
              )
            }
            aria-pressed={doc.cullFlag === 'reject'}
            aria-label={`标记 ${doc.title} 为淘汰`}
            title="标记淘汰 (X)"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
              doc.cullFlag === 'reject'
                ? 'bg-rose-600/25 border border-rose-500/60 text-rose-200'
                : 'bg-[#20242D] hover:bg-[#2A2F3A] text-[#C8CDD6]'
            }`}
          >
            <X className="w-3 h-3" />
            <span>{compact ? '淘汰' : '淘汰 (X)'}</span>
          </button>

          <div
            className="flex items-center gap-0.5 pl-1.5"
            role="group"
            aria-label={`${doc.title} 比较评分`}
          >
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() =>
                  onSetRating(
                    doc.id,
                    (doc.rating === star ? 0 : star) as PhotoRating
                  )
                }
                aria-label={`${doc.title} 评 ${star} 星`}
                className="p-0.5 hover:scale-110 transition-transform"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    star <= doc.rating
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-[#687082] hover:text-[#B5BBC6]'
                  }`}
                />
              </button>
            ))}
          </div>

          <div
            className="hidden sm:flex items-center gap-1 pl-1.5 border-l border-white/[0.08]"
            role="group"
            aria-label={`${doc.title} 颜色标签`}
          >
            {(['red', 'yellow', 'green', 'blue', 'purple'] as const).map((col) => {
              const active = (doc.colorLabel ?? 'none') === col;
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => onSetColorLabel(doc.id, active ? 'none' : col)}
                  aria-label={`${doc.title} 设为${COLOR_LABEL_META[col].label}`}
                  title={`${COLOR_LABEL_META[col].label}（再次点击取消）`}
                  className={`w-2.5 h-2.5 rounded-full border transition-transform ${
                    active ? 'ring-2 ring-white scale-125' : 'border-white/30 opacity-65 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: COLOR_LABEL_META[col].hex }}
                />
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onSetActiveDoc(doc.id);
            onClose();
          }}
          className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium whitespace-nowrap shrink-0"
        >
          进入精修
        </button>
      </div>
    );
  };

  const rejectIds = useMemo(
    () => docs.filter((d) => d.cullFlag === 'reject').map((d) => d.id),
    [docs]
  );
  const pickIds = useMemo(
    () => docs.filter((d) => d.cullFlag === 'pick').map((d) => d.id),
    [docs]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="照片比较与选片模式"
      data-testid="photo-compare-workspace"
      data-compare-view-mode={selection.mode}
      className="fixed inset-0 z-[100] bg-[#0F1014] text-[#F1F3F5] flex flex-col overflow-hidden select-none"
    >
      {/* Top Toolbar */}
      <header className="h-12 bg-[#16181E] border-b border-white/[0.08] px-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Columns2 className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white whitespace-nowrap">
              照片比较与选片
            </h2>
          </div>

          <div className="hidden lg:flex items-center gap-1.5 text-xs text-[#8E96A4] font-mono-tabular whitespace-nowrap border-l border-white/[0.08] pl-3">
            <span>共 {cullCounts.total} 张</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-300">精选 {cullCounts.picks}</span>
            <span aria-hidden="true">·</span>
            <span className="text-rose-300">淘汰 {cullCounts.rejects}</span>
          </div>
        </div>

        {/* Center: 4 Compare Mode Switches */}
        <div
          role="tablist"
          aria-label="比较视图模式"
          className="flex items-center gap-1 bg-[#101217] p-1 rounded-lg border border-white/[0.08] shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === 'side-by-side'}
            onClick={() =>
              setSelection((prev) => ({ ...prev, mode: 'side-by-side' }))
            }
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              selection.mode === 'side-by-side'
                ? 'bg-blue-600 text-white'
                : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E212A]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>左右并排</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === 'split-ab'}
            onClick={() =>
              setSelection((prev) => ({ ...prev, mode: 'split-ab' }))
            }
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              selection.mode === 'split-ab'
                ? 'bg-blue-600 text-white'
                : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E212A]'
            }`}
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5" />
            <span>A/B 分割</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === 'flicker'}
            onClick={() =>
              setSelection((prev) => ({ ...prev, mode: 'flicker' }))
            }
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              selection.mode === 'flicker'
                ? 'bg-blue-600 text-white'
                : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E212A]'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>闪烁对比</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === 'multi-grid'}
            onClick={() =>
              setSelection((prev) => ({ ...prev, mode: 'multi-grid' }))
            }
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              selection.mode === 'multi-grid'
                ? 'bg-blue-600 text-white'
                : 'text-[#B5BBC6] hover:text-white hover:bg-[#1E212A]'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            <span>多图细节</span>
          </button>
        </div>

        {/* Right: Return to Editor */}
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-md bg-[#242833] hover:bg-[#2F3442] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          <span>返回编辑 (Esc)</span>
        </button>
      </header>

      {/* Secondary Sync, Original Toggle, Zoom & Mode Strip */}
      <div className="h-10 bg-[#13151A] border-b border-white/[0.08] px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto studio-scroll">
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Sync Zoom & Sync Pan */}
          <button
            type="button"
            onClick={() => setSyncZoom((v) => !v)}
            aria-pressed={syncZoom}
            title="开启后所有对比窗口同步放大/缩小"
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              syncZoom
                ? 'bg-blue-600/20 border border-blue-500/50 text-blue-200'
                : 'bg-[#1F222A] border border-white/[0.08] text-[#9BA3B0] hover:text-white'
            }`}
          >
            {syncZoom ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
            <span>同步缩放</span>
          </button>

          <button
            type="button"
            onClick={() => setSyncPan((v) => !v)}
            aria-pressed={syncPan}
            title="开启后拖动任一照片同步平移观察同位置细节"
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              syncPan
                ? 'bg-blue-600/20 border border-blue-500/50 text-blue-200'
                : 'bg-[#1F222A] border border-white/[0.08] text-[#9BA3B0] hover:text-white'
            }`}
          >
            {syncPan ? <Link2 className="w-3.5 h-3.5" /> : <Unlink2 className="w-3.5 h-3.5" />}
            <span>同步平移</span>
          </button>

          {/* Global Original vs Processed Toggle */}
          <button
            type="button"
            onClick={() => setGlobalShowOriginal((v) => !v)}
            aria-pressed={globalShowOriginal}
            title="全局切换对比原图未调色效果 vs 当前处理后效果 (\)"
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              globalShowOriginal
                ? 'bg-amber-500/25 border border-amber-400/60 text-amber-200'
                : 'bg-[#1F222A] border border-white/[0.08] text-[#C8CDD6] hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{globalShowOriginal ? '正在查看原图 (\\)' : '查看原图 (\\)'}</span>
          </button>

          {/* Composition Rule-of-Thirds Grid Toggle */}
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            aria-pressed={showGrid}
            title="显示三分法与中心十字构图网格，辅助判断构图与地平线"
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              showGrid
                ? 'bg-emerald-600/20 border border-emerald-500/50 text-emerald-200'
                : 'bg-[#1F222A] border border-white/[0.08] text-[#C8CDD6] hover:text-white'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>构图网格</span>
          </button>

          {selection.mode !== 'multi-grid' && (
            <button
              type="button"
              onClick={() => setSelection((prev) => swapCompareSlots(prev))}
              title="交换 A 与 B 的位置 (S)"
              className="px-2.5 py-1 rounded bg-[#1F222A] hover:bg-[#2A2F3A] border border-white/[0.08] text-xs text-[#D0D5DD] flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>交换 A/B</span>
            </button>
          )}

          {selection.mode === 'multi-grid' && (
            <div className="flex items-center gap-0.5 pl-1 border-l border-white/[0.08]">
              {([2, 3, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() =>
                    setSelection((prev) => ({
                      ...prev,
                      multiSlotCount: cnt,
                      multiIds: Array.from(
                        new Set([...prev.multiIds, ...docs.map((d) => d.id)])
                      ).slice(0, cnt),
                    }))
                  }
                  aria-pressed={selection.multiSlotCount === cnt}
                  className={`px-2 py-1 rounded text-xs font-medium whitespace-nowrap ${
                    selection.multiSlotCount === cnt
                      ? 'bg-blue-600 text-white'
                      : 'bg-[#1F222A] text-[#B5BBC6] hover:text-white'
                  }`}
                >
                  {cnt === 3 ? <Grid3x3 className="w-3 h-3 inline mr-1" /> : null}
                  {cnt}图并排
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Zoom Presets & Reset View */}
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[11px] font-mono-tabular text-[#8E96A4] mr-1">
            倍率: <strong className="text-white">{displayedZoomLabel}</strong>
          </span>
          <button
            type="button"
            onClick={() => setZoomPreset('fit')}
            aria-pressed={sharedViewport.zoomMode === 'fit'}
            className={`px-2 py-1 rounded text-xs whitespace-nowrap ${
              sharedViewport.zoomMode === 'fit'
                ? 'bg-blue-600 text-white'
                : 'bg-[#1F222A] hover:bg-[#2A2F3A] text-[#C8CDD6]'
            }`}
          >
            适应
          </button>
          {[1, 2, 4].map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoomPreset(z)}
              aria-pressed={sharedViewport.zoomMode === z}
              className={`px-2 py-1 rounded text-xs font-mono-tabular whitespace-nowrap ${
                sharedViewport.zoomMode === z
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#1F222A] hover:bg-[#2A2F3A] text-[#C8CDD6]'
              }`}
            >
              {z * 100}%
            </button>
          ))}
          <button
            type="button"
            onClick={handleResetView}
            title="重置缩放与平移视角"
            className="px-2 py-1 rounded bg-[#1F222A] hover:bg-[#2A2F3A] text-xs text-[#C8CDD6] flex items-center gap-1 whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            <span>重置视角</span>
          </button>
        </div>
      </div>

      {/* Main Comparison Viewport */}
      <main className="flex-1 min-h-0 overflow-hidden bg-[#0B0C0F]">
        {!docA ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-sm text-[#8E96A4]">
            <p>当前工作区暂无可比较的照片。</p>
            <button
              type="button"
              onClick={onImportMorePhotos}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              打开多张照片开始比较
            </button>
          </div>
        ) : selection.mode === 'side-by-side' ? (
          <div className="w-full h-full grid grid-cols-2 divide-x divide-white/[0.1]">
            {/* Pane A */}
            <div
              className={`flex flex-col min-w-0 min-h-0 ${
                selection.activeFillTarget === 'A'
                  ? 'ring-1 ring-inset ring-blue-500/45'
                  : ''
              }`}
            >
              {renderPaneHeader(
                'A · 基准',
                'A',
                docA,
                'bg-blue-600/30 text-blue-200 border border-blue-500/50',
                {
                  isActiveTarget: selection.activeFillTarget === 'A',
                  onMakeTarget: () =>
                    setSelection((prev) => ({ ...prev, activeFillTarget: 'A' })),
                }
              )}
              <div className="flex-1 min-h-0 relative">
                <CompareCanvasSurface
                  doc={docA}
                  slotKey="A"
                  imageCache={imageCache}
                  presets={presets}
                  viewportTransform={getViewportForSlot('A')}
                  showOriginal={globalShowOriginal || Boolean(paneOriginalMap['A'])}
                  showGrid={showGrid}
                  onMeasuredSize={(w, h) => {
                    measuredSizeRef.current = { w, h };
                  }}
                  onWheelZoom={handleWheelZoom}
                  onPanDelta={handlePanDelta}
                  onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                />
              </div>
              {renderPaneFooter(docA)}
            </div>

            {/* Pane B */}
            <div
              className={`flex flex-col min-w-0 min-h-0 ${
                selection.activeFillTarget === 'B'
                  ? 'ring-1 ring-inset ring-amber-500/45'
                  : ''
              }`}
            >
              {renderPaneHeader(
                'B · 候选',
                'B',
                docB,
                'bg-amber-500/25 text-amber-200 border border-amber-400/50',
                {
                  isActiveTarget: selection.activeFillTarget === 'B',
                  onMakeTarget: () =>
                    setSelection((prev) => ({ ...prev, activeFillTarget: 'B' })),
                }
              )}
              <div className="flex-1 min-h-0 relative">
                <CompareCanvasSurface
                  doc={docB}
                  slotKey="B"
                  imageCache={imageCache}
                  presets={presets}
                  viewportTransform={getViewportForSlot('B')}
                  showOriginal={globalShowOriginal || Boolean(paneOriginalMap['B'])}
                  showGrid={showGrid}
                  onWheelZoom={handleWheelZoom}
                  onPanDelta={handlePanDelta}
                  onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                />
              </div>
              {renderPaneFooter(docB)}
            </div>
          </div>
        ) : selection.mode === 'split-ab' ? (
          <div className="w-full h-full flex flex-col min-h-0">
            <div className="grid grid-cols-2 divide-x divide-white/[0.1] shrink-0">
              {renderPaneHeader(
                'A · 左侧',
                'A',
                docA,
                'bg-blue-600/30 text-blue-200 border border-blue-500/50'
              )}
              {renderPaneHeader(
                'B · 右侧',
                'B',
                docB,
                'bg-amber-500/25 text-amber-200 border border-amber-400/50'
              )}
            </div>

            <div
              ref={splitContainerRef}
              onPointerMove={(e) => {
                if (!draggingSplitRef.current || !splitContainerRef.current) return;
                const rect = splitContainerRef.current.getBoundingClientRect();
                const ratio = Math.max(
                  0.04,
                  Math.min(0.96, (e.clientX - rect.left) / Math.max(1, rect.width))
                );
                setSplitPos(ratio);
              }}
              onPointerUp={() => {
                draggingSplitRef.current = false;
              }}
              className="flex-1 min-h-0 relative overflow-hidden"
            >
              {/* Layer B (Right full layer) */}
              <div className="absolute inset-0">
                <CompareCanvasSurface
                  doc={docB}
                  slotKey="B"
                  imageCache={imageCache}
                  presets={presets}
                  viewportTransform={getViewportForSlot('A')}
                  showOriginal={globalShowOriginal || Boolean(paneOriginalMap['B'])}
                  showGrid={showGrid}
                  onWheelZoom={handleWheelZoom}
                  onPanDelta={handlePanDelta}
                  onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                />
              </div>

              {/* Layer A (Left clipped layer) */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ clipPath: `inset(0 ${(1 - splitPos) * 100}% 0 0)` }}
              >
                <CompareCanvasSurface
                  doc={docA}
                  slotKey="A"
                  imageCache={imageCache}
                  presets={presets}
                  viewportTransform={getViewportForSlot('B')}
                  showOriginal={globalShowOriginal || Boolean(paneOriginalMap['A'])}
                  showGrid={showGrid}
                  onMeasuredSize={(w, h) => {
                    measuredSizeRef.current = { w, h };
                  }}
                  onWheelZoom={handleWheelZoom}
                  onPanDelta={handlePanDelta}
                  onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                />
              </div>

              {/* Draggable Vertical Wipe Line */}
              <div
                style={{ left: `${splitPos * 100}%` }}
                className="absolute inset-y-0 -translate-x-1/2 w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.9)] z-20"
              >
                <button
                  type="button"
                  aria-label="拖动 A/B 分割对比线"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingSplitRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerUp={(e) => {
                    draggingSplitRef.current = false;
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                  }}
                  className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-11 rounded-full bg-white text-black shadow-xl flex items-center justify-center text-xs font-bold cursor-ew-resize"
                >
                  ⇆
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-white/[0.1] shrink-0">
              {renderPaneFooter(docA, true)}
              {renderPaneFooter(docB, true)}
            </div>
          </div>
        ) : selection.mode === 'flicker' ? (
          (() => {
            const isSideA = selection.flickerSide === 'A';
            const visibleDoc = isSideA ? docA : docB;
            const slotKey = isSideA ? 'A' : 'B';
            const sideOrig = globalShowOriginal || Boolean(paneOriginalMap[slotKey]);
            return (
              <div className="w-full h-full flex flex-col min-h-0">
                {/* Flicker control bar */}
                <div className="h-11 px-3 bg-[#15171D] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFlicker(false);
                        setSelection((prev) => ({ ...prev, flickerSide: 'A' }));
                      }}
                      aria-pressed={isSideA}
                      className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                        isSideA
                          ? 'bg-blue-600 text-white'
                          : 'bg-[#20242D] text-[#B5BBC6] hover:text-white'
                      }`}
                    >
                      A: {docA.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFlicker(false);
                        setSelection((prev) => ({ ...prev, flickerSide: 'B' }));
                      }}
                      aria-pressed={!isSideA}
                      className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                        !isSideA
                          ? 'bg-amber-500 text-black font-semibold'
                          : 'bg-[#20242D] text-[#B5BBC6] hover:text-white'
                      }`}
                    >
                      B: {docB.title}
                    </button>

                    <span className="hidden xl:inline text-[11px] text-[#8E96A4] font-mono-tabular truncate pl-2">
                      {getDocPrimaryExifSummary(visibleDoc)}
                      {sharpnessMap[visibleDoc.id] !== undefined
                        ? ` · 锐度 ${sharpnessMap[visibleDoc.id].toFixed(1)}`
                        : ''}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (globalShowOriginal) {
                          setGlobalShowOriginal(false);
                          setPaneOriginalMap((prev) => ({ ...prev, [slotKey]: false }));
                        } else {
                          setPaneOriginalMap((prev) => ({
                            ...prev,
                            [slotKey]: !prev[slotKey],
                          }));
                        }
                      }}
                      aria-pressed={sideOrig}
                      className={`px-2 py-1 rounded text-xs whitespace-nowrap ${
                        sideOrig
                          ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
                          : 'bg-[#20242D] hover:bg-[#2A2F3A] text-[#C8CDD6]'
                      }`}
                    >
                      {sideOrig ? '原图' : '已调色'}
                    </button>

                    <button
                      type="button"
                      data-testid="flicker-toggle-btn"
                      onClick={() => {
                        setAutoFlicker(false);
                        setSelection((prev) => ({
                          ...prev,
                          flickerSide: stepFlickerSide(prev.flickerSide),
                        }));
                      }}
                      className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>立即切换 A / B (Space)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAutoFlicker((v) => !v)}
                      aria-pressed={autoFlicker}
                      className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                        autoFlicker
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#20242D] hover:bg-[#2A2F3A] text-[#D0D5DD]'
                      }`}
                    >
                      {autoFlicker ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      <span>{autoFlicker ? '暂停闪烁' : '自动闪烁'}</span>
                    </button>

                    <select
                      aria-label="自动闪烁间隔"
                      value={flickerIntervalMs}
                      onChange={(e) =>
                        setFlickerIntervalMs(Number(e.target.value) as 400 | 800 | 1500)
                      }
                      className="bg-[#1B1E25] border border-white/[0.1] rounded px-2 py-1 text-xs text-[#D0D5DD] font-mono-tabular"
                    >
                      <option value={400}>0.4s 极速</option>
                      <option value={800}>0.8s 标准</option>
                      <option value={1500}>1.5s 慢速</option>
                    </select>
                  </div>
                </div>

                <div className="flex-1 min-h-0 relative">
                  <CompareCanvasSurface
                    doc={visibleDoc}
                    slotKey="flicker"
                    imageCache={imageCache}
                    presets={presets}
                    viewportTransform={getViewportForSlot('A')}
                    showOriginal={sideOrig}
                    showGrid={showGrid}
                    onMeasuredSize={(w, h) => {
                      measuredSizeRef.current = { w, h };
                    }}
                    onWheelZoom={handleWheelZoom}
                    onPanDelta={handlePanDelta}
                    onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                  />
                  <div
                    data-testid="flicker-active-badge"
                    className={`absolute top-3 left-3 z-20 px-3 py-1 rounded text-xs font-semibold shadow-lg pointer-events-none ${
                      isSideA
                        ? 'bg-blue-600/90 text-white'
                        : 'bg-amber-500/95 text-black'
                    }`}
                  >
                    当前显示: {isSideA ? 'A' : 'B'} · {visibleDoc.title}
                    {sideOrig ? ' (原图)' : ''}
                  </div>
                </div>

                {renderPaneFooter(visibleDoc)}
              </div>
            );
          })()
        ) : (
          /* Multi-Photo Detail Grid (2 / 3 / 4 synced panes) */
          <div
            data-testid="multi-grid-container"
            className={`w-full h-full grid gap-[1px] bg-white/[0.1] ${
              multiDocs.length === 3
                ? 'grid-cols-3 grid-rows-1'
                : multiDocs.length <= 2
                  ? 'grid-cols-2 grid-rows-1'
                  : 'grid-cols-2 grid-rows-2'
            }`}
          >
            {multiDocs.map((mDoc, index) => {
              const slotKey = `multi-${mDoc.id}`;
              return (
                <div key={mDoc.id} className="flex flex-col min-w-0 min-h-0 bg-[#0D0E12]">
                  {renderPaneHeader(
                    `#${index + 1}`,
                    slotKey,
                    mDoc,
                    index === 0
                      ? 'bg-blue-600/30 text-blue-200 border border-blue-500/50'
                      : 'bg-[#262B36] text-[#E4E7EC] border border-white/15',
                    {
                      onRemoveMulti:
                        multiDocs.length > 2
                          ? () =>
                              setSelection((prev) =>
                                toggleMultiCompareCandidate(prev, mDoc.id)
                              )
                          : undefined,
                    }
                  )}
                  <div className="flex-1 min-h-0 relative">
                    <CompareCanvasSurface
                      doc={mDoc}
                      slotKey={slotKey}
                      imageCache={imageCache}
                      presets={presets}
                      viewportTransform={getViewportForSlot(slotKey)}
                      showOriginal={
                        globalShowOriginal || Boolean(paneOriginalMap[slotKey])
                      }
                      showGrid={showGrid}
                      onMeasuredSize={(w, h) => {
                        if (index === 0) measuredSizeRef.current = { w, h };
                      }}
                      onWheelZoom={handleWheelZoom}
                      onPanDelta={handlePanDelta}
                      onDoubleClickToggleZoom={handleToggleDoubleClickZoom}
                    />
                  </div>
                  {renderPaneFooter(mDoc, true)}
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Candidate Filmstrip & Culling Action Bar */}
      <section
        aria-label="候选照片选片胶片栏"
        className="h-[118px] bg-[#14161C] border-t border-white/[0.08] px-3 py-2 flex items-center gap-3 shrink-0"
      >
        {/* Left Culling Filter & Batch Cleanup Controls */}
        <div className="flex flex-col justify-between h-full shrink-0 pr-3 border-r border-white/[0.08] gap-1">
          <div className="flex items-center gap-1.5">
            {selection.mode !== 'multi-grid' && (
              <div className="flex items-center rounded bg-[#1C1F27] p-0.5 border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() =>
                    setSelection((prev) => ({ ...prev, activeFillTarget: 'A' }))
                  }
                  className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                    selection.activeFillTarget === 'A'
                      ? 'bg-blue-600 text-white'
                      : 'text-[#9BA3B0] hover:text-white'
                  }`}
                >
                  点选放入 A
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelection((prev) => ({ ...prev, activeFillTarget: 'B' }))
                  }
                  className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                    selection.activeFillTarget === 'B'
                      ? 'bg-amber-500 text-black font-semibold'
                      : 'text-[#9BA3B0] hover:text-white'
                  }`}
                >
                  点选放入 B
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onImportMorePhotos}
              className="px-2 py-1 rounded bg-[#1F232C] hover:bg-[#2A2F3A] border border-white/[0.08] text-[11px] text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
            >
              <FolderPlus className="w-3 h-3" />
              <span>导入多图</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="选片标记筛选"
              value={flagFilter}
              onChange={(e) => setFlagFilter(e.target.value as CompareFlagFilter)}
              className="bg-[#1B1E25] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
            >
              <option value="all">全部标记 ({cullCounts.total})</option>
              <option value="pick">仅精选 ({cullCounts.picks})</option>
              <option value="active">未淘汰 ({cullCounts.total - cullCounts.rejects})</option>
              <option value="reject">已淘汰 ({cullCounts.rejects})</option>
            </select>

            <select
              aria-label="颜色标签筛选"
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value as ColorLabel | 'all')}
              className="bg-[#1B1E25] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
            >
              <option value="all">全部色标</option>
              <option value="red">红标</option>
              <option value="yellow">黄标</option>
              <option value="green">绿标</option>
              <option value="blue">蓝标</option>
              <option value="purple">紫标</option>
            </select>

            <select
              aria-label="对比星级筛选"
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value) as PhotoRating)}
              className="bg-[#1B1E25] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
            >
              <option value={0}>全部星级</option>
              <option value={3}>3★+</option>
              <option value={4}>4★+</option>
              <option value={5}>仅 5★</option>
            </select>

            <select
              aria-label="候选照片排序方式"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CompareSortMode)}
              className="bg-[#1B1E25] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#D0D5DD]"
            >
              <option value="order">打开顺序</option>
              <option value="captureTime">按拍摄时间</option>
              <option value="sharpness">按对焦锐度↓</option>
              <option value="rating">按星级↓</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={pickIds.length === 0}
              onClick={() => onBatchExportPicks(pickIds)}
              className="px-2 py-0.5 rounded bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/35 disabled:opacity-35 text-[11px] text-emerald-200 flex items-center gap-1 whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              <span>导出精选 ({pickIds.length})</span>
            </button>
            <button
              type="button"
              disabled={rejectIds.length === 0}
              onClick={() => onCloseRejectedDocs(rejectIds)}
              className="px-2 py-0.5 rounded bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600/35 disabled:opacity-35 text-[11px] text-rose-200 flex items-center gap-1 whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              <span>移除淘汰 ({rejectIds.length})</span>
            </button>
          </div>
        </div>

        {/* Candidate Cards */}
        <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full py-0.5">
          {candidateList.length === 0 ? (
            <div className="text-xs text-[#7D8594] px-3">
              当前筛选条件下暂无匹配照片，请调整标记或星级筛选。
            </div>
          ) : (
            candidateList.map(({ doc, sharpnessScore }) => {
              const isA = selection.slotAId === doc.id;
              const isB = selection.slotBId === doc.id;
              const multiIdx = selection.multiIds.indexOf(doc.id);
              const inMulti =
                selection.mode === 'multi-grid' &&
                multiIdx >= 0 &&
                multiIdx < selection.multiSlotCount;

              return (
                <div
                  key={doc.id}
                  className={`h-full w-[166px] rounded-lg border p-1 flex flex-col justify-between shrink-0 transition-colors ${
                    selection.mode === 'multi-grid'
                      ? inMulti
                        ? 'bg-blue-600/15 border-blue-500/80 text-white'
                        : 'bg-[#191C23] border-white/[0.08] text-[#B5BBC6] hover:border-white/25'
                      : isA
                        ? 'bg-blue-600/15 border-blue-500/80 text-white'
                        : isB
                          ? 'bg-amber-500/15 border-amber-400/80 text-white'
                          : 'bg-[#191C23] border-white/[0.08] text-[#B5BBC6] hover:border-white/25'
                  } ${doc.cullFlag === 'reject' ? 'opacity-60' : ''}`}
                >
                  <div className="relative flex-1 w-full rounded overflow-hidden bg-black/50 group">
                    <button
                      type="button"
                      onClick={() => {
                        if (selection.mode === 'multi-grid') {
                          setSelection((prev) =>
                            toggleMultiCompareCandidate(prev, doc.id)
                          );
                        } else {
                          setSelection((prev) =>
                            assignCompareSlot(prev, prev.activeFillTarget, doc.id)
                          );
                        }
                      }}
                      aria-label={`选择 ${doc.title} 加入对比`}
                      className="w-full h-full block"
                    >
                      {doc.thumbnailSrc ? (
                        <img
                          src={doc.thumbnailSrc}
                          alt={doc.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] text-[#7D8594]">
                          画布
                        </div>
                      )}
                    </button>

                    {/* Slot badges */}
                    <div className="absolute top-1 left-1 flex items-center gap-1 pointer-events-none">
                      {selection.mode === 'multi-grid' ? (
                        inMulti && (
                          <span className="px-1.5 py-0.2 rounded bg-blue-600 text-[10px] font-semibold text-white">
                            #{multiIdx + 1}
                          </span>
                        )
                      ) : (
                        <>
                          {isA && (
                            <span className="px-1.5 py-0.2 rounded bg-blue-600 text-[10px] font-semibold text-white">
                              A
                            </span>
                          )}
                          {isB && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-500 text-[10px] font-semibold text-black">
                              B
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {/* Cull Flag & Quick A/B Assign on Hover */}
                    <div className="absolute top-1 right-1 flex items-center gap-0.5">
                      {doc.cullFlag === 'pick' && (
                        <span
                          aria-label="已标精选"
                          className="p-0.5 rounded bg-emerald-600 text-white"
                        >
                          <Flag className="w-2.5 h-2.5" />
                        </span>
                      )}
                      {doc.cullFlag === 'reject' && (
                        <span
                          aria-label="已标淘汰"
                          className="p-0.5 rounded bg-rose-600 text-white"
                        >
                          <X className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    {selection.mode !== 'multi-grid' && (
                      <div className="absolute bottom-1 right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelection((prev) => assignCompareSlot(prev, 'A', doc.id));
                          }}
                          className="px-1 py-0.2 rounded bg-black/80 hover:bg-blue-600 text-[9px] text-white font-semibold"
                        >
                          A
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelection((prev) => assignCompareSlot(prev, 'B', doc.id));
                          }}
                          className="px-1 py-0.2 rounded bg-black/80 hover:bg-amber-500 hover:text-black text-[9px] text-white font-semibold"
                        >
                          B
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1 text-[10px]">
                    <div className="flex items-center gap-1 min-w-0">
                      {doc.colorLabel && doc.colorLabel !== 'none' && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: COLOR_LABEL_META[doc.colorLabel].hex }}
                        />
                      )}
                      <span className="truncate font-medium min-w-0" title={doc.title}>
                        {doc.title}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[#8E96A4] shrink-0">
                      {doc.rating > 0 ? `${doc.rating}★` : ''}
                      {doc.rating > 0 && sharpnessScore !== undefined ? ' · ' : ''}
                      {sharpnessScore !== undefined ? `锐${Math.round(sharpnessScore)}` : ''}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
