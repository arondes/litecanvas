import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Compass,
  Download,
  FlipHorizontal,
  FlipVertical,
  Grid3X3,
  RotateCcw,
  RotateCw,
  Save,
  Scan,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  clamp,
  clampCropRect,
  createCenteredCropRect,
  getAspectRatioNumeric,
  hitTestLayers,
} from '../engine/adjustments';
import {
  LoadedImageCache,
  renderClippingOverlay,
  renderProjectToCanvas,
  renderProjectToCanvasAsync,
} from '../engine/canvasRenderer';
import {
  cloneGeometry,
  computeStraightenFromLine,
  createDefaultFourPointQuad,
} from '../engine/geometryAndRetouch';
import {
  computeViewportRoiRect,
  type ViewportRoiRect,
} from '../engine/webglPipeline';
import type {
  BrushSettings,
  ColorSamplePoint,
  CompareMode,
  CropAspectRatio,
  CropRect,
  FilterPreset,
  FourPointQuad,
  GeometryConfig,
  GeometryGridPreset,
  GeometryLineSegment,
  GeometryToolMode,
  GuideOverlayType,
  HistoryActionType,
  ImageLayer,
  Layer,
  LocalMask,
  MaskBrushStroke,
  PaintStroke,
  PointColorSwatch,
  ProjectState,
  RetouchSettings,
  RetouchStroke,
  ShapeSettings,
  ToolType,
} from '../types/editor';
import type { FilmCanvasHandleMode } from './FilmLabTab';

interface CanvasViewportProps {
  projectState: ProjectState;
  imageCache: LoadedImageCache;
  presets: FilterPreset[];
  activeTool: ToolType;
  selectedLayerId: string | null;
  targetImageLayer: ImageLayer | null;
  selectedMask: LocalMask | null;
  showMaskOverlay: boolean;
  isMaskBrushMode: boolean;
  maskBrushMode?: 'add' | 'subtract';
  zoom: number;
  pan: { x: number; y: number };
  guideType: GuideOverlayType;
  showHighlightWarning: boolean;
  showShadowWarning: boolean;
  compareMode: CompareMode;
  showOriginalPeek?: boolean;
  onChangeCompareMode?: (mode: CompareMode) => void;
  splitPosition: number;
  brushSettings: BrushSettings;
  retouchSettings: RetouchSettings;
  shapeSettings: ShapeSettings;
  cropAspect: CropAspectRatio;
  customCropRatio: { w: number; h: number };
  cropRect: CropRect;
  straightenAngle: number;
  onChangePan: (pan: { x: number; y: number }) => void;
  onChangeSplitPosition: (pos: number) => void;
  onZoomWheel: (deltaY: number) => void;
  onFitWindow: () => void;
  onSelectLayer: (id: string | null) => void;
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onTransformLayer: (
    id: string,
    nextTransform: Layer['transform'],
    commitLabel?: string
  ) => void;
  onPlaceTextAt: (x: number, y: number) => void;
  onPlaceShapeAt: (x: number, y: number, kind: ShapeSettings['shapeKind']) => void;
  onPaintStroke: (stroke: PaintStroke, commit: boolean) => void;
  onRetouchStroke: (stroke: RetouchStroke, commit: boolean) => void;
  onEraseRetouchAt: (nx: number, ny: number, radiusNorm: number) => void;
  onSetCloneSource: (nx: number, ny: number) => void;
  onSampleColor: (sample: ColorSamplePoint) => void;
  onMaskBrushStroke: (maskId: string, stroke: MaskBrushStroke, commit: boolean) => void;
  onCreateMaskWithGeometry?: (
    type: 'linear' | 'radial',
    geometry: Partial<Pick<LocalMask, 'linear' | 'radial'>>,
    asTransaction?: boolean
  ) => string | null;
  onUpdateMaskGeometry: (
    maskId: string,
    patch: Partial<LocalMask>,
    commitLabel?: string
  ) => void;
  onPickWhiteBalance: (r: number, g: number, b: number) => void;
  previewPointColorSwatch?: PointColorSwatch | null;
  onPickPointColor?: (r: number, g: number, b: number) => void;
  onChangeCropAspect: (aspect: CropAspectRatio) => void;
  onChangeCustomCropRatio: (ratio: { w: number; h: number }) => void;
  onChangeCropRect: (rect: CropRect) => void;
  onChangeStraightenAngle: (angle: number) => void;
  onAutoStraightenInCrop?: () => void;
  onConfirmCrop: () => void;
  onCancelCrop: () => void;
  onDoubleClickTextLayer: (layerId: string) => void;
  onDropImageFile: (file: File) => void;
  onDropImageFiles?: (files: File[]) => void;
  onCanvasRendered?: (canvas: HTMLCanvasElement) => void;
  activeFilmHandleMode?: FilmCanvasHandleMode;
  onUpdateFilmPoint?: (mode: 'vignette' | 'lightLeak', nx: number, ny: number) => void;
  geometryMode: GeometryToolMode;
  geometryGridPreset: GeometryGridPreset;
  horizonGuideLine: GeometryLineSegment;
  verticalGuides: { left: GeometryLineSegment; right: GeometryLineSegment };
  onChangeGeometryMode: (mode: GeometryToolMode) => void;
  onChangeGeometryGridPreset: (preset: GeometryGridPreset) => void;
  onChangeHorizonGuideLine: (line: GeometryLineSegment) => void;
  onCommitHorizonLine: (p1: { x: number; y: number }, p2: { x: number; y: number }) => void;
  onChangeVerticalGuides: (guides: {
    left: GeometryLineSegment;
    right: GeometryLineSegment;
  }) => void;
  onApplyVerticalGuides: () => void;
  onAutoStraighten: () => void;
  onAutoVerticalPerspective: () => void;
  onUpdateGeometry: (
    next: GeometryConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onExitGeometryTool: () => void;
  onZoom100?: () => void;
  onZoom200?: () => void;
  onZoom400?: () => void;
  onRotate90?: () => void;
  onFlipHorizontal?: () => void;
  onFlipVertical?: () => void;
  onOpenExport?: () => void;
  onSaveProject?: () => void;
  viewportRef: React.RefObject<HTMLDivElement | null>;
}

type DragState =
  | { kind: 'pan'; startClientX: number; startClientY: number; startPanX: number; startPanY: number }
  | { kind: 'split-wipe' }
  | {
      kind: 'move-layer';
      layerId: string;
      startCanvasX: number;
      startCanvasY: number;
      origX: number;
      origY: number;
      origTransform: Layer['transform'];
    }
  | {
      kind: 'resize-layer';
      layerId: string;
      handle: string;
      startCanvasX: number;
      startCanvasY: number;
      origTransform: Layer['transform'];
      keepRatio: boolean;
    }
  | {
      kind: 'rotate-layer';
      layerId: string;
      origTransform: Layer['transform'];
    }
  | {
      kind: 'crop-move';
      startCanvasX: number;
      startCanvasY: number;
      origRect: CropRect;
    }
  | {
      kind: 'crop-resize';
      handle: string;
      startCanvasX: number;
      startCanvasY: number;
      origRect: CropRect;
    }
  | {
      kind: 'paint';
      stroke: PaintStroke;
    }
  | {
      kind: 'retouch';
      stroke: RetouchStroke;
    }
  | {
      kind: 'erase-retouch';
    }
  | {
      kind: 'mask-brush';
      maskId: string;
      stroke: MaskBrushStroke;
    }
  | {
      kind: 'mask-linear-draw';
      startNorm: { x: number; y: number };
      curNorm: { x: number; y: number };
      createdMaskId: string | null;
    }
  | {
      kind: 'mask-radial-draw';
      centerNorm: { x: number; y: number };
      curNorm: { x: number; y: number };
      createdMaskId: string | null;
    }
  | {
      kind: 'mask-linear-handle';
      maskId: string;
      pointKey: 'start' | 'end';
      origLinear: NonNullable<LocalMask['linear']>;
    }
  | {
      kind: 'mask-radial-handle';
      maskId: string;
      mode: 'center' | 'radius';
      origRadial: NonNullable<LocalMask['radial']>;
    }
  | {
      kind: 'film-point-handle';
      mode: 'vignette' | 'lightLeak';
    }
  | {
      kind: 'horizon-draw';
      p1: { x: number; y: number };
      p2: { x: number; y: number };
    }
  | {
      kind: 'horizon-endpoint';
      endpoint: 'p1' | 'p2';
      origLine: GeometryLineSegment;
    }
  | {
      kind: 'vertical-guide-handle';
      side: 'left' | 'right';
      endpoint: 'p1' | 'p2';
      origGuide: GeometryLineSegment;
    }
  | {
      kind: 'four-point-handle';
      corner: keyof FourPointQuad;
      origQuad: FourPointQuad;
    };

const CROP_RATIOS: Array<{ id: CropAspectRatio; label: string }> = [
  { id: 'free', label: '自由' },
  { id: '1:1', label: '1:1' },
  { id: '4:3', label: '4:3' },
  { id: '3:2', label: '3:2' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '3:4', label: '3:4' },
  { id: 'custom', label: '自定义' },
];

function canvasPtToImageNorm(
  ptX: number,
  ptY: number,
  layer: ImageLayer
): { nx: number; ny: number } {
  const dx = ptX - layer.transform.x;
  const dy = ptY - layer.transform.y;
  const rad = (-layer.transform.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = (dx * cos - dy * sin) / (layer.transform.scaleX || 1);
  const ly = (dx * sin + dy * cos) / (layer.transform.scaleY || 1);
  return {
    nx: clamp(lx / Math.max(1, layer.transform.width) + 0.5, 0, 1),
    ny: clamp(ly / Math.max(1, layer.transform.height) + 0.5, 0, 1),
  };
}

export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  projectState,
  imageCache,
  presets,
  activeTool,
  selectedLayerId,
  targetImageLayer,
  selectedMask,
  showMaskOverlay,
  isMaskBrushMode,
  maskBrushMode = 'add',
  zoom,
  pan,
  guideType,
  showHighlightWarning,
  showShadowWarning,
  compareMode,
  showOriginalPeek = false,
  onChangeCompareMode,
  splitPosition,
  brushSettings,
  retouchSettings,
  shapeSettings,
  cropAspect,
  customCropRatio,
  cropRect,
  straightenAngle,
  onChangePan,
  onChangeSplitPosition,
  onZoomWheel,
  onFitWindow,
  onSelectLayer,
  onBeginTransaction,
  onCommitTransaction,
  onTransformLayer,
  onPlaceTextAt,
  onPlaceShapeAt,
  onPaintStroke,
  onRetouchStroke,
  onEraseRetouchAt,
  onSetCloneSource,
  onSampleColor,
  onMaskBrushStroke,
  onCreateMaskWithGeometry,
  onUpdateMaskGeometry,
  onPickWhiteBalance,
  previewPointColorSwatch = null,
  onPickPointColor,
  onChangeCropAspect,
  onChangeCustomCropRatio,
  onChangeCropRect,
  onChangeStraightenAngle,
  onAutoStraightenInCrop,
  onConfirmCrop,
  onCancelCrop,
  onDoubleClickTextLayer,
  onDropImageFile,
  onDropImageFiles,
  onCanvasRendered,
  activeFilmHandleMode = null,
  onUpdateFilmPoint,
  geometryMode,
  geometryGridPreset,
  horizonGuideLine,
  verticalGuides,
  onChangeGeometryMode,
  onChangeGeometryGridPreset,
  onChangeHorizonGuideLine,
  onCommitHorizonLine,
  onChangeVerticalGuides,
  onApplyVerticalGuides,
  onAutoStraighten,
  onAutoVerticalPerspective,
  onUpdateGeometry,
  onExitGeometryTool,
  onZoom100,
  onZoom200,
  onZoom400,
  onRotate90,
  onFlipHorizontal,
  onFlipVertical,
  onOpenExport,
  onSaveProject,
  viewportRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clipOverlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const artboardRef = useRef<HTMLDivElement>(null);
  const committedRoiRef = useRef<ViewportRoiRect | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [vpSize, setVpSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const interactTimerRef = useRef<number | null>(null);
  const lastHistogramEmitRef = useRef(0);

  // Measure viewport dimensions for viewport ROI tiled rendering
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const syncSize = () => {
      const rect = vp.getBoundingClientRect();
      setVpSize((prev) =>
        prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) }
      );
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncSize);
      return () => window.removeEventListener('resize', syncSize);
    }
    const ro = new ResizeObserver(syncSize);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [viewportRef]);

  // Track active slider / canvas drag interactions for 2-tier fast interactive preview -> crisp settle
  useEffect(() => {
    const bumpInteraction = () => {
      setIsInteracting(true);
      if (interactTimerRef.current !== null) {
        window.clearTimeout(interactTimerRef.current);
      }
      interactTimerRef.current = window.setTimeout(() => {
        setIsInteracting(false);
        interactTimerRef.current = null;
      }, 140);
    };
    const settleSoon = () => {
      if (interactTimerRef.current !== null) {
        window.clearTimeout(interactTimerRef.current);
      }
      interactTimerRef.current = window.setTimeout(() => {
        setIsInteracting(false);
        interactTimerRef.current = null;
      }, 40);
    };
    const onInput = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
        bumpInteraction();
      }
    };
    window.addEventListener('input', onInput, true);
    window.addEventListener('pointerup', settleSoon, true);
    window.addEventListener('pointercancel', settleSoon, true);
    return () => {
      window.removeEventListener('input', onInput, true);
      window.removeEventListener('pointerup', settleSoon, true);
      window.removeEventListener('pointercancel', settleSoon, true);
      if (interactTimerRef.current !== null) {
        window.clearTimeout(interactTimerRef.current);
      }
    };
  }, []);

  // Track Spacebar for temporary pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const maxProjectDim = Math.max(projectState.project.width, projectState.project.height, 1);
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const displayedMaxDim = Math.ceil(maxProjectDim * zoom * dpr);
  const activeRoiRect: ViewportRoiRect | null =
    compareMode !== 'side-by-side' &&
    activeTool !== 'crop' &&
    maxProjectDim > 2400 &&
    vpSize.width > 0 &&
    vpSize.height > 0
      ? computeViewportRoiRect({
          projectWidth: projectState.project.width,
          projectHeight: projectState.project.height,
          viewportWidth: vpSize.width,
          viewportHeight: vpSize.height,
          zoom,
          panX: pan.x,
          panY: pan.y,
        })
      : null;

  const baseFullRes = activeRoiRect !== null || maxProjectDim <= 2400;
  const basePreviewDim = Math.min(
    maxProjectDim,
    Math.max(1800, Math.min(3200, Math.ceil(displayedMaxDim * 1.35)))
  );
  const effectiveShowOriginal = compareMode === 'toggle' || showOriginalPeek;
  const useFullRes = isInteracting && !effectiveShowOriginal ? false : baseFullRes;
  const dynamicPreviewDim =
    isInteracting && !effectiveShowOriginal
      ? Math.min(1150, basePreviewDim)
      : basePreviewDim;

  const applyCanvasRoiPlacement = (
    el: HTMLCanvasElement | null,
    roi: ViewportRoiRect | null,
    projW: number,
    projH: number
  ) => {
    if (!el) return;
    if (!roi) {
      el.style.left = '0%';
      el.style.top = '0%';
      el.style.width = '100%';
      el.style.height = '100%';
      return;
    }
    el.style.left = `${(roi.x / Math.max(1, projW)) * 100}%`;
    el.style.top = `${(roi.y / Math.max(1, projH)) * 100}%`;
    el.style.width = `${(roi.width / Math.max(1, projW)) * 100}%`;
    el.style.height = `${(roi.height / Math.max(1, projH)) * 100}%`;
  };

  // Coalesce renders via requestAnimationFrame + offscreen Web Worker cancellation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const abortCtrl = new AbortController();
    const roiSnapshot = activeRoiRect;
    const rafId = window.requestAnimationFrame(() => {
      if (abortCtrl.signal.aborted) return;

      void renderProjectToCanvasAsync(canvas, projectState, imageCache, {
        fullResolution: useFullRes,
        maxPreviewDim: dynamicPreviewDim,
        showOriginal: effectiveShowOriginal,
        presets,
        skipBackgroundFill: projectState.project.background === 'transparent',
        overlayMaskLayerId:
          showMaskOverlay && selectedMask && targetImageLayer
            ? targetImageLayer.id
            : null,
        overlayMask: showMaskOverlay ? selectedMask : null,
        previewPointColorLayerId:
          previewPointColorSwatch && targetImageLayer
            ? targetImageLayer.id
            : null,
        previewPointColor: previewPointColorSwatch,
        roiRect: roiSnapshot,
        signal: abortCtrl.signal,
      }).then((committed) => {
        if (!committed || abortCtrl.signal.aborted) return;

        committedRoiRef.current = roiSnapshot;
        applyCanvasRoiPlacement(
          canvas,
          roiSnapshot,
          projectState.project.width,
          projectState.project.height
        );

        const now = performance.now();
        if (!isInteracting || now - lastHistogramEmitRef.current >= 90) {
          lastHistogramEmitRef.current = now;
          onCanvasRendered?.(canvas);
        }

        if (clipOverlayCanvasRef.current && (showHighlightWarning || showShadowWarning)) {
          renderClippingOverlay(
            canvas,
            clipOverlayCanvasRef.current,
            showHighlightWarning,
            showShadowWarning
          );
          applyCanvasRoiPlacement(
            clipOverlayCanvasRef.current,
            roiSnapshot,
            projectState.project.width,
            projectState.project.height
          );
        }

        if (
          (compareMode === 'side-by-side' || compareMode === 'split') &&
          originalCanvasRef.current
        ) {
          const origRoi = compareMode === 'split' ? roiSnapshot : null;
          renderProjectToCanvas(originalCanvasRef.current, projectState, imageCache, {
            fullResolution: useFullRes,
            maxPreviewDim: dynamicPreviewDim,
            showOriginal: true,
            presets,
            skipBackgroundFill: projectState.project.background === 'transparent',
            roiRect: origRoi,
          });
          applyCanvasRoiPlacement(
            originalCanvasRef.current,
            origRoi,
            projectState.project.width,
            projectState.project.height
          );
        }
      });
    });

    return () => {
      abortCtrl.abort();
      window.cancelAnimationFrame(rafId);
    };
  }, [
    projectState,
    imageCache,
    useFullRes,
    dynamicPreviewDim,
    isInteracting,
    compareMode,
    effectiveShowOriginal,
    presets,
    showMaskOverlay,
    selectedMask,
    previewPointColorSwatch,
    targetImageLayer,
    showHighlightWarning,
    showShadowWarning,
    onCanvasRendered,
    activeRoiRect?.x,
    activeRoiRect?.y,
    activeRoiRect?.width,
    activeRoiRect?.height,
  ]);

  const clientToCanvas = (clientX: number, clientY: number) => {
    const rect = artboardRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top) / zoom,
    };
  };

  const sampleRenderedColorAt = (canvasX: number, canvasY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const projX = clamp(Math.round(canvasX), 0, Math.max(0, projectState.project.width - 1));
    const projY = clamp(Math.round(canvasY), 0, Math.max(0, projectState.project.height - 1));
    const roi = committedRoiRef.current;
    const srcX = roi ? roi.x : 0;
    const srcY = roi ? roi.y : 0;
    const srcW = roi ? roi.width : projectState.project.width;
    const srcH = roi ? roi.height : projectState.project.height;
    const sx = canvas.width / Math.max(1, srcW);
    const sy = canvas.height / Math.max(1, srcH);
    const px = clamp(Math.round((canvasX - srcX) * sx), 0, canvas.width - 1);
    const py = clamp(Math.round((canvasY - srcY) * sy), 0, canvas.height - 1);
    const data = ctx.getImageData(px, py, 1, 1).data;
    const r = data[0];
    const g = data[1];
    const b = data[2];
    const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
    const luma = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    onSampleColor({
      x: projX,
      y: projY,
      r,
      g,
      b,
      luma,
      hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
    });
  };

  const sampleOriginalPixelAt = (canvasX: number, canvasY: number) => {
    const off = document.createElement('canvas');
    renderProjectToCanvas(off, projectState, imageCache, {
      fullResolution: false,
      maxPreviewDim: 1200,
      showOriginal: true,
      presets,
      skipBackgroundFill: false,
    });
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const sx = off.width / Math.max(1, projectState.project.width);
    const sy = off.height / Math.max(1, projectState.project.height);
    const px = clamp(Math.round(canvasX * sx), 0, Math.max(0, off.width - 1));
    const py = clamp(Math.round(canvasY * sy), 0, Math.max(0, off.height - 1));
    const data = ctx.getImageData(px, py, 1, 1).data;
    onPickWhiteBalance(data[0], data[1], data[2]);
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || spacePressed || activeTool === 'hand') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      return;
    }

    if (e.button !== 0 || compareMode === 'side-by-side') return;

    const pt = clientToCanvas(e.clientX, e.clientY);

    if (activeTool === 'wb') {
      sampleOriginalPixelAt(pt.x, pt.y);
      return;
    }

    if (activeTool === 'point-color-picker') {
      const canvas = canvasRef.current;
      if (canvas && canvas.width > 0 && canvas.height > 0 && onPickPointColor) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const roi = committedRoiRef.current;
          const srcX = roi ? roi.x : 0;
          const srcY = roi ? roi.y : 0;
          const srcW = roi ? roi.width : projectState.project.width;
          const srcH = roi ? roi.height : projectState.project.height;
          const sx = canvas.width / Math.max(1, srcW);
          const sy = canvas.height / Math.max(1, srcH);
          const px = clamp(Math.round((pt.x - srcX) * sx), 0, canvas.width - 1);
          const py = clamp(Math.round((pt.y - srcY) * sy), 0, canvas.height - 1);
          const data = ctx.getImageData(px, py, 1, 1).data;
          onPickPointColor(data[0], data[1], data[2]);
        }
      }
      return;
    }

    if (activeTool === 'picker') {
      sampleRenderedColorAt(pt.x, pt.y);
      return;
    }

    if (activeTool === 'text') {
      onPlaceTextAt(pt.x, pt.y);
      return;
    }

    if (activeTool === 'shape') {
      onPlaceShapeAt(pt.x, pt.y, shapeSettings.shapeKind);
      return;
    }

    if (
      activeTool === 'geometry' &&
      geometryMode === 'horizon-line' &&
      targetImageLayer
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const p = { x: norm.nx, y: norm.ny };
      dragRef.current = { kind: 'horizon-draw', p1: p, p2: p };
      onChangeHorizonGuideLine({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
      return;
    }

    if (
      activeTool === 'brush' &&
      isMaskBrushMode &&
      selectedMask &&
      selectedMask.type === 'brush' &&
      targetImageLayer
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      onBeginTransaction(
        'mask_brush',
        maskBrushMode === 'subtract' ? '擦除画笔蒙版' : '绘制画笔蒙版'
      );
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const stroke: MaskBrushStroke = {
        id: `mstroke_${Date.now()}`,
        mode: maskBrushMode,
        size: brushSettings.size * 2.5,
        feather: selectedMask.feather,
        points: [{ x: norm.nx, y: norm.ny }],
      };
      dragRef.current = { kind: 'mask-brush', maskId: selectedMask.id, stroke };
      onMaskBrushStroke(selectedMask.id, stroke, false);
      return;
    }

    if (
      (activeTool === 'heal' ||
        activeTool === 'clone' ||
        activeTool === 'blur-brush' ||
        activeTool === 'sharpen-brush') &&
      targetImageLayer
    ) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      if (
        activeTool === 'clone' &&
        (e.altKey || retouchSettings.pickingCloneSource)
      ) {
        onSetCloneSource(norm.nx, norm.ny);
        return;
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      const mappedTool: RetouchStroke['tool'] =
        activeTool === 'heal'
          ? 'heal'
          : activeTool === 'clone'
            ? 'clone'
            : activeTool === 'blur-brush'
              ? 'blur'
              : 'sharpen';
      const label =
        mappedTool === 'heal'
          ? '修复画笔涂抹'
          : mappedTool === 'clone'
            ? '仿制图章绘制'
            : mappedTool === 'blur'
              ? '局部模糊画笔'
              : '局部锐化画笔';
      onBeginTransaction('retouch_stroke', label);

      const sourceOffset =
        mappedTool === 'clone'
          ? retouchSettings.cloneSource
            ? {
                dx: retouchSettings.cloneSource.x - norm.nx,
                dy: retouchSettings.cloneSource.y - norm.ny,
              }
            : { dx: -0.08, dy: -0.06 }
          : undefined;

      const stroke: RetouchStroke = {
        id: `retouch_${Date.now()}`,
        tool: mappedTool,
        size: retouchSettings.size * 1.4,
        feather: retouchSettings.feather,
        opacity: retouchSettings.opacity,
        ...(sourceOffset ? { sourceOffset } : {}),
        points: [{ x: norm.nx, y: norm.ny }],
      };
      dragRef.current = { kind: 'retouch', stroke };
      onRetouchStroke(stroke, false);
      return;
    }

    if (activeTool === 'brush' || activeTool === 'eraser') {
      if (
        activeTool === 'eraser' &&
        selectedLayer?.type === 'image' &&
        (selectedLayer.retouchStrokes?.length ?? 0) > 0
      ) {
        e.currentTarget.setPointerCapture(e.pointerId);
        onBeginTransaction('retouch_stroke', '橡皮擦清除修复笔触');
        const norm = canvasPtToImageNorm(pt.x, pt.y, selectedLayer);
        const radiusNorm = Math.max(0.015, brushSettings.size / 1000);
        dragRef.current = { kind: 'erase-retouch' };
        onEraseRetouchAt(norm.nx, norm.ny, radiusNorm);
        return;
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      onBeginTransaction(
        'paint_stroke',
        activeTool === 'eraser' ? '橡皮擦涂抹' : '画笔绘制'
      );
      const stroke: PaintStroke = {
        id: `stroke_${Date.now()}`,
        mode: activeTool === 'eraser' ? 'eraser' : 'brush',
        color: brushSettings.color,
        size: brushSettings.size,
        opacity: brushSettings.opacity,
        points: [pt],
      };
      dragRef.current = { kind: 'paint', stroke };
      onPaintStroke(stroke, false);
      return;
    }

    if (
      (activeTool === 'linear-mask' || activeTool === 'radial-mask') &&
      targetImageLayer
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      if (activeTool === 'linear-mask') {
        dragRef.current = {
          kind: 'mask-linear-draw',
          startNorm: { x: norm.nx, y: norm.ny },
          curNorm: { x: norm.nx, y: norm.ny },
          createdMaskId: null,
        };
      } else {
        dragRef.current = {
          kind: 'mask-radial-draw',
          centerNorm: { x: norm.nx, y: norm.ny },
          curNorm: { x: norm.nx, y: norm.ny },
          createdMaskId: null,
        };
      }
      return;
    }

    if (activeTool === 'move') {
      const hit = hitTestLayers(projectState.layers, pt.x, pt.y);
      if (hit) {
        onSelectLayer(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        onBeginTransaction('layer_transform', '移动图层位置');
        dragRef.current = {
          kind: 'move-layer',
          layerId: hit.id,
          startCanvasX: pt.x,
          startCanvasY: pt.y,
          origX: hit.transform.x,
          origY: hit.transform.y,
          origTransform: { ...hit.transform },
        };
      } else {
        onSelectLayer(null);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      if (activeTool === 'picker' && compareMode !== 'side-by-side') {
        const pt = clientToCanvas(e.clientX, e.clientY);
        if (
          pt.x >= 0 &&
          pt.y >= 0 &&
          pt.x <= projectState.project.width &&
          pt.y <= projectState.project.height
        ) {
          sampleRenderedColorAt(pt.x, pt.y);
        }
      }
      return;
    }

    if (drag.kind === 'pan') {
      onChangePan({
        x: drag.startPanX + (e.clientX - drag.startClientX),
        y: drag.startPanY + (e.clientY - drag.startClientY),
      });
      return;
    }

    if (drag.kind === 'split-wipe') {
      const rect = artboardRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0.04, 0.96);
      onChangeSplitPosition(ratio);
      return;
    }

    const pt = clientToCanvas(e.clientX, e.clientY);

    if (drag.kind === 'film-point-handle' && targetImageLayer && onUpdateFilmPoint) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      onUpdateFilmPoint(drag.mode, norm.nx, norm.ny);
      return;
    }

    if (drag.kind === 'horizon-draw' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      drag.p2 = { x: norm.nx, y: norm.ny };
      onChangeHorizonGuideLine({
        x1: drag.p1.x,
        y1: drag.p1.y,
        x2: drag.p2.x,
        y2: drag.p2.y,
      });
      return;
    }

    if (drag.kind === 'horizon-endpoint' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const nextLine =
        drag.endpoint === 'p1'
          ? { ...drag.origLine, x1: norm.nx, y1: norm.ny }
          : { ...drag.origLine, x2: norm.nx, y2: norm.ny };
      drag.origLine = nextLine;
      onChangeHorizonGuideLine(nextLine);
      return;
    }

    if (drag.kind === 'vertical-guide-handle' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const nextGuide =
        drag.endpoint === 'p1'
          ? { ...drag.origGuide, x1: norm.nx, y1: norm.ny }
          : { ...drag.origGuide, x2: norm.nx, y2: norm.ny };
      drag.origGuide = nextGuide;
      onChangeVerticalGuides({
        ...verticalGuides,
        [drag.side]: nextGuide,
      });
      return;
    }

    if (drag.kind === 'four-point-handle' && targetImageLayer) {
      const rect = artboardRef.current?.getBoundingClientRect();
      // Allow slightly extended coords -0.15..1.15 relative to layer box
      const dx = pt.x - targetImageLayer.transform.x;
      const dy = pt.y - targetImageLayer.transform.y;
      const rad = (-targetImageLayer.transform.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const lx = (dx * cos - dy * sin) / (targetImageLayer.transform.scaleX || 1);
      const ly = (dx * sin + dy * cos) / (targetImageLayer.transform.scaleY || 1);
      const nx = rect
        ? clamp(lx / Math.max(1, targetImageLayer.transform.width) + 0.5, -0.15, 1.15)
        : 0;
      const ny = rect
        ? clamp(ly / Math.max(1, targetImageLayer.transform.height) + 0.5, -0.15, 1.15)
        : 0;
      const nextQuad: FourPointQuad = {
        ...drag.origQuad,
        [drag.corner]: { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) },
      };
      drag.origQuad = nextQuad;
      const baseGeo = cloneGeometry(targetImageLayer.geometry);
      onUpdateGeometry({ ...baseGeo, fourPoint: nextQuad });
      return;
    }

    if (drag.kind === 'mask-brush' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const updated: MaskBrushStroke = {
        ...drag.stroke,
        points: [...drag.stroke.points, { x: norm.nx, y: norm.ny }],
      };
      drag.stroke = updated;
      onMaskBrushStroke(drag.maskId, updated, false);
      return;
    }

    if (drag.kind === 'mask-linear-draw' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      drag.curNorm = { x: norm.nx, y: norm.ny };
      const dist = Math.hypot(norm.nx - drag.startNorm.x, norm.ny - drag.startNorm.y);
      const linearGeom = {
        x1: drag.startNorm.x,
        y1: drag.startNorm.y,
        x2: norm.nx,
        y2: norm.ny,
      };
      if (!drag.createdMaskId && dist > 0.015 && onCreateMaskWithGeometry) {
        drag.createdMaskId = onCreateMaskWithGeometry(
          'linear',
          { linear: linearGeom },
          true
        );
      } else if (drag.createdMaskId) {
        onUpdateMaskGeometry(drag.createdMaskId, { linear: linearGeom });
      }
      return;
    }

    if (drag.kind === 'mask-radial-draw' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      drag.curNorm = { x: norm.nx, y: norm.ny };
      const dx = Math.abs(norm.nx - drag.centerNorm.x);
      const dy = Math.abs(norm.ny - drag.centerNorm.y);
      const dist = Math.hypot(dx, dy);
      const rx = clamp(Math.max(0.05, dx || dist), 0.05, 0.95);
      const ry = clamp(Math.max(0.05, dy || dist), 0.05, 0.95);
      const radialGeom = {
        cx: drag.centerNorm.x,
        cy: drag.centerNorm.y,
        rx,
        ry,
        feather: 50,
        invert: false,
      };
      if (!drag.createdMaskId && dist > 0.015 && onCreateMaskWithGeometry) {
        drag.createdMaskId = onCreateMaskWithGeometry(
          'radial',
          { radial: radialGeom },
          true
        );
      } else if (drag.createdMaskId) {
        onUpdateMaskGeometry(drag.createdMaskId, { radial: radialGeom });
      }
      return;
    }

    if (drag.kind === 'mask-linear-handle' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const nextLinear =
        drag.pointKey === 'start'
          ? { ...drag.origLinear, x1: norm.nx, y1: norm.ny }
          : { ...drag.origLinear, x2: norm.nx, y2: norm.ny };
      onUpdateMaskGeometry(drag.maskId, { linear: nextLinear });
      return;
    }

    if (drag.kind === 'mask-radial-handle' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      if (drag.mode === 'center') {
        onUpdateMaskGeometry(drag.maskId, {
          radial: { ...drag.origRadial, cx: norm.nx, cy: norm.ny },
        });
      } else {
        const rx = clamp(Math.abs(norm.nx - drag.origRadial.cx), 0.05, 0.95);
        const ry = clamp(
          Math.max(0.05, Math.abs(norm.ny - drag.origRadial.cy) || rx),
          0.05,
          0.95
        );
        onUpdateMaskGeometry(drag.maskId, {
          radial: { ...drag.origRadial, rx, ry },
        });
      }
      return;
    }

    if (drag.kind === 'retouch' && targetImageLayer) {
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const updated: RetouchStroke = {
        ...drag.stroke,
        points: [...drag.stroke.points, { x: norm.nx, y: norm.ny }],
      };
      drag.stroke = updated;
      onRetouchStroke(updated, false);
      return;
    }

    if (drag.kind === 'erase-retouch' && selectedLayer?.type === 'image') {
      const norm = canvasPtToImageNorm(pt.x, pt.y, selectedLayer);
      const radiusNorm = Math.max(0.015, brushSettings.size / 1000);
      onEraseRetouchAt(norm.nx, norm.ny, radiusNorm);
      return;
    }

    if (drag.kind === 'paint') {
      const updatedStroke: PaintStroke = {
        ...drag.stroke,
        points: [...drag.stroke.points, pt],
      };
      drag.stroke = updatedStroke;
      onPaintStroke(updatedStroke, false);
      return;
    }

    if (drag.kind === 'move-layer') {
      const dx = pt.x - drag.startCanvasX;
      const dy = pt.y - drag.startCanvasY;
      onTransformLayer(drag.layerId, {
        ...drag.origTransform,
        x: Math.round(drag.origX + dx),
        y: Math.round(drag.origY + dy),
      });
      return;
    }

    if (drag.kind === 'rotate-layer') {
      const dx = pt.x - drag.origTransform.x;
      const dy = pt.y - drag.origTransform.y;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      onTransformLayer(drag.layerId, {
        ...drag.origTransform,
        rotation: Math.round(angle),
      });
      return;
    }

    if (drag.kind === 'resize-layer') {
      const dx = pt.x - drag.startCanvasX;
      const dy = pt.y - drag.startCanvasY;
      const rad = (-drag.origTransform.rotation * Math.PI) / 180;
      const localDx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const localDy = dx * Math.sin(rad) + dy * Math.cos(rad);

      let newW = drag.origTransform.width;
      let newH = drag.origTransform.height;

      if (drag.handle.includes('e')) newW += localDx * 2;
      if (drag.handle.includes('w')) newW -= localDx * 2;
      if (drag.handle.includes('s')) newH += localDy * 2;
      if (drag.handle.includes('n')) newH -= localDy * 2;

      newW = Math.max(16, Math.round(newW));
      newH = Math.max(16, Math.round(newH));

      if (drag.keepRatio && drag.handle.length === 2) {
        const ratio =
          drag.origTransform.width / Math.max(1, drag.origTransform.height);
        newH = Math.max(16, Math.round(newW / ratio));
      }

      onTransformLayer(drag.layerId, {
        ...drag.origTransform,
        width: newW,
        height: newH,
      });
      return;
    }

    if (drag.kind === 'crop-move') {
      const dx = pt.x - drag.startCanvasX;
      const dy = pt.y - drag.startCanvasY;
      onChangeCropRect(
        clampCropRect(
          {
            ...drag.origRect,
            x: drag.origRect.x + dx,
            y: drag.origRect.y + dy,
          },
          projectState.project.width,
          projectState.project.height
        )
      );
      return;
    }

    if (drag.kind === 'crop-resize') {
      const dx = pt.x - drag.startCanvasX;
      const dy = pt.y - drag.startCanvasY;
      let { x, y, width, height } = drag.origRect;

      if (drag.handle.includes('e')) width += dx;
      if (drag.handle.includes('s')) height += dy;
      if (drag.handle.includes('w')) {
        x += dx;
        width -= dx;
      }
      if (drag.handle.includes('n')) {
        y += dy;
        height -= dy;
      }

      const ratio = getAspectRatioNumeric(cropAspect, customCropRatio);
      if (ratio) {
        width = Math.max(24, width);
        height = width / ratio;
      }

      onChangeCropRect(
        clampCropRect(
          { x, y, width, height },
          projectState.project.width,
          projectState.project.height,
          24
        )
      );
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;

    if (drag.kind === 'paint') {
      onPaintStroke(drag.stroke, true);
    } else if (drag.kind === 'retouch') {
      onRetouchStroke(drag.stroke, true);
    } else if (drag.kind === 'erase-retouch') {
      onCommitTransaction('橡皮擦清除修复笔触', 'retouch_stroke');
    } else if (drag.kind === 'mask-brush') {
      onMaskBrushStroke(drag.maskId, drag.stroke, true);
    } else if (drag.kind === 'mask-linear-draw') {
      if (drag.createdMaskId) {
        onCommitTransaction('新建线性渐变蒙版', 'mask_create');
      }
    } else if (drag.kind === 'mask-radial-draw') {
      if (drag.createdMaskId) {
        onCommitTransaction('新建径向渐变蒙版', 'mask_create');
      }
    } else if (drag.kind === 'mask-linear-handle') {
      onCommitTransaction('调整线性渐变范围', 'mask_update');
    } else if (drag.kind === 'mask-radial-handle') {
      onCommitTransaction('调整径向渐变范围', 'mask_update');
    } else if (drag.kind === 'film-point-handle') {
      onCommitTransaction(
        drag.mode === 'vignette' ? '拖动暗角中心位置' : '拖动漏光中心位置',
        'film_effect'
      );
    } else if (drag.kind === 'horizon-draw') {
      const dist = Math.hypot(drag.p2.x - drag.p1.x, drag.p2.y - drag.p1.y);
      if (dist > 0.015) {
        onCommitHorizonLine(drag.p1, drag.p2);
      }
    } else if (drag.kind === 'horizon-endpoint') {
      onCommitHorizonLine(
        { x: drag.origLine.x1, y: drag.origLine.y1 },
        { x: drag.origLine.x2, y: drag.origLine.y2 }
      );
    } else if (drag.kind === 'four-point-handle') {
      onCommitTransaction('四点透视校正', 'four_point_perspective');
    } else if (drag.kind === 'move-layer') {
      onCommitTransaction('移动图层位置', 'layer_transform');
    } else if (drag.kind === 'resize-layer') {
      onCommitTransaction('缩放图层', 'layer_transform');
    } else if (drag.kind === 'rotate-layer') {
      onCommitTransaction('旋转图层', 'layer_transform');
    }
  };

  const selectedLayer = projectState.layers.find(
    (l) => l.id === selectedLayerId
  );
  const showTransformBox =
    compareMode === 'off' &&
    !showOriginalPeek &&
    activeTool === 'move' &&
    selectedLayer &&
    selectedLayer.visible &&
    !selectedLayer.locked &&
    selectedLayer.type !== 'paint';

  const showMaskHandles =
    compareMode !== 'side-by-side' &&
    targetImageLayer &&
    selectedMask &&
    (selectedMask.type === 'linear' || selectedMask.type === 'radial') &&
    (activeTool === 'linear-mask' || activeTool === 'radial-mask');

  const artW = projectState.project.width * zoom;
  const artH = projectState.project.height * zoom;
  const sideZoom = zoom * 0.62;
  const sideArtW = projectState.project.width * sideZoom;
  const sideArtH = projectState.project.height * sideZoom;

  const cursorClass =
    spacePressed || activeTool === 'hand'
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool === 'geometry' && geometryMode === 'horizon-line'
        ? 'cursor-crosshair'
        : activeTool === 'wb' ||
            activeTool === 'picker' ||
            activeTool === 'point-color-picker' ||
            activeTool === 'heal' ||
            activeTool === 'clone' ||
            activeTool === 'blur-brush' ||
            activeTool === 'sharpen-brush' ||
            activeTool === 'brush' ||
            activeTool === 'eraser' ||
            activeTool === 'linear-mask' ||
            activeTool === 'radial-mask' ||
            activeTool === 'text' ||
            activeTool === 'shape'
          ? 'cursor-crosshair'
          : 'cursor-default';

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  // Global dismiss listener for context menu
  useEffect(() => {
    if (!contextMenu) return;
    const handleGlobalPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.canvas-context-menu')) return;
      setContextMenu(null);
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    const timer = setTimeout(() => {
      window.addEventListener('pointerdown', handleGlobalPointerDown);
      window.addEventListener('keydown', handleGlobalKeyDown);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', handleGlobalPointerDown);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [contextMenu]);

  return (
    <main
      ref={viewportRef}
      aria-label="图片编辑画布区域"
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onContextMenu={(e) => {
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY });
      }}
      onClick={() => {
        if (contextMenu) setContextMenu(null);
      }}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget || activeTool === 'hand') {
          onFitWindow();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length === 0) return;
        if (onDropImageFiles) {
          onDropImageFiles(files);
        } else {
          onDropImageFile(files[0]);
        }
      }}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) > 0) {
          onZoomWheel(e.deltaY);
        }
      }}
      className={`relative flex-1 bg-[#111215] overflow-hidden select-none ${cursorClass}`}
    >
      {/* Context Menu Overlay rendered in Portal for perfect screen positioning */}
      {contextMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="menu"
            aria-label="画布右键快捷菜单"
            className="canvas-context-menu fixed z-[99999] bg-[#1A1D24]/98 backdrop-blur-md border border-white/[0.14] rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.7)] py-1.5 min-w-[210px] text-xs text-[#E4E7EC] select-none"
            style={{
              left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 220)),
              top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 360)),
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="px-3 py-1 text-[10px] font-semibold text-[#8E96A4] uppercase tracking-wider border-b border-white/[0.08] mb-1 flex items-center justify-between">
              <span>画布快捷操作</span>
              <span className="text-[9px] text-[#636B78] font-normal">ESC 关闭</span>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onZoom100?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <ZoomIn className="w-3.5 h-3.5 text-blue-400 group-hover:text-blue-300" />
                <span>100% 原始比例</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">1:1</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onFitWindow();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Scan className="w-3.5 h-3.5 text-sky-400 group-hover:text-sky-300" />
                <span>适应窗口</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">Ctrl+0</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onZoom200?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <ZoomIn className="w-3.5 h-3.5 text-[#8E96A4] group-hover:text-white" />
                <span>200% 局部放大</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">200%</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onZoom400?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <ZoomIn className="w-3.5 h-3.5 text-[#8E96A4] group-hover:text-white" />
                <span>400% 局部放大</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">400%</span>
            </button>

            <div className="my-1 border-t border-white/[0.08]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onRotate90?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <RotateCw className="w-3.5 h-3.5 text-amber-400 group-hover:text-amber-300" />
                <span>顺时针旋转 90°</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">90°</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onFlipHorizontal?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center gap-2 transition-colors group cursor-pointer"
            >
              <FlipHorizontal className="w-3.5 h-3.5 text-emerald-400 group-hover:text-emerald-300" />
              <span>水平翻转</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onFlipVertical?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center gap-2 transition-colors group cursor-pointer"
            >
              <FlipVertical className="w-3.5 h-3.5 text-teal-400 group-hover:text-teal-300" />
              <span>垂直翻转</span>
            </button>

            <div className="my-1 border-t border-white/[0.08]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onOpenExport?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Download className="w-3.5 h-3.5 text-indigo-400 group-hover:text-indigo-300" />
                <span>快速导出...</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">Ctrl+E</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onSaveProject?.();
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-blue-600/35 hover:text-white flex items-center justify-between transition-colors group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Save className="w-3.5 h-3.5 text-green-400 group-hover:text-green-300" />
                <span>保存项目 (.lcp)</span>
              </div>
              <span className="text-[10px] text-[#8E96A4] group-hover:text-white/80 font-mono">Ctrl+S</span>
            </button>
          </div>,
          document.body
        )}
      {/* Drag and drop overlay */}
      {isDraggingFile && (
        <div className="absolute inset-4 z-50 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-950/60 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload className="w-8 h-8 text-blue-300" />
          <p className="text-sm font-semibold text-white">
            松开鼠标即可打开照片或导入 RAW 文件
          </p>
        </div>
      )}

      {/* Floating Crop Bar when Crop Tool is active */}
      {activeTool === 'crop' && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#1B1E25]/95 backdrop-blur-md border border-white/[0.12] rounded-xl px-2.5 py-1.5 shadow-2xl flex items-center gap-2.5 max-w-[96%] overflow-x-auto whitespace-nowrap"
        >
          <div className="flex items-center gap-1 shrink-0">
            {CROP_RATIOS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  onChangeCropAspect(r.id);
                  onChangeCropRect(
                    createCenteredCropRect(
                      projectState.project.width,
                      projectState.project.height,
                      r.id,
                      customCropRatio
                    )
                  );
                }}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  cropAspect === r.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                }`}
              >
                {r.label}
              </button>
            ))}

            {cropAspect === 'custom' && (
              <div className="flex items-center gap-1 pl-1 shrink-0">
                <input
                  type="number"
                  min={1}
                  max={99}
                  aria-label="自定义比例宽"
                  value={customCropRatio.w}
                  onChange={(e) => {
                    const w = Math.max(1, Number(e.target.value) || 1);
                    const nextRatio = { ...customCropRatio, w };
                    onChangeCustomCropRatio(nextRatio);
                    onChangeCropRect(
                      createCenteredCropRect(
                        projectState.project.width,
                        projectState.project.height,
                        'custom',
                        nextRatio
                      )
                    );
                  }}
                  className="w-10 bg-[#121418] border border-white/[0.12] rounded px-1 py-0.5 text-[11px] font-mono-tabular text-white text-center"
                />
                <span className="text-[11px] text-[#8E96A4]">:</span>
                <input
                  type="number"
                  min={1}
                  max={99}
                  aria-label="自定义比例高"
                  value={customCropRatio.h}
                  onChange={(e) => {
                    const h = Math.max(1, Number(e.target.value) || 1);
                    const nextRatio = { ...customCropRatio, h };
                    onChangeCustomCropRatio(nextRatio);
                    onChangeCropRect(
                      createCenteredCropRect(
                        projectState.project.width,
                        projectState.project.height,
                        'custom',
                        nextRatio
                      )
                    );
                  }}
                  className="w-10 bg-[#121418] border border-white/[0.12] rounded px-1 py-0.5 text-[11px] font-mono-tabular text-white text-center"
                />
              </div>
            )}
          </div>

          <div className="h-4 w-px bg-white/10 shrink-0" />

          <div className="flex items-center gap-1.5 shrink-0">
            <label htmlFor="crop-straighten" className="text-[11px] text-[#9BA3B0] whitespace-nowrap">
              校正
            </label>
            <input
              id="crop-straighten"
              type="range"
              min={-45}
              max={45}
              step={1}
              value={straightenAngle}
              onChange={(e) => onChangeStraightenAngle(Number(e.target.value))}
              className="studio-slider w-20"
            />
            <span className="font-mono-tabular text-[11px] text-[#E4E7EC] w-8 text-right">
              {straightenAngle}°
            </span>
            {straightenAngle !== 0 && (
              <button
                type="button"
                onClick={() => onChangeStraightenAngle(0)}
                aria-label="重置校正角度"
                className="p-1 rounded hover:bg-white/10 text-[#9BA3B0] hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            {onAutoStraightenInCrop && (
              <button
                type="button"
                onClick={onAutoStraightenInCrop}
                title="基于图像边缘自动拉平水平线"
                className="px-1.5 py-0.5 rounded bg-[#252934] hover:bg-[#313644] text-[10px] text-blue-300 flex items-center gap-1 whitespace-nowrap"
              >
                <Compass className="w-3 h-3" />
                <span>自动拉平</span>
              </button>
            )}
          </div>

          <div className="h-4 w-px bg-white/10 shrink-0" />

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-mono-tabular text-[11px] text-[#9BA3B0]">
              {Math.round(cropRect.width)}×{Math.round(cropRect.height)}
            </span>
            <button
              type="button"
              onClick={onCancelCrop}
              className="px-2 py-1 text-xs rounded-md bg-[#262A34] hover:bg-[#323744] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>取消</span>
            </button>
            <button
              type="button"
              onClick={onConfirmCrop}
              className="px-2.5 py-1 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>确认裁剪</span>
            </button>
          </div>
        </div>
      )}

      {/* Floating Geometry & Perspective Studio Bar */}
      {activeTool === 'geometry' && targetImageLayer && (() => {
        const curGeo = cloneGeometry(targetImageLayer.geometry);
        const autoCropOn = curGeo.autoCropCompensate !== false;
        return (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#1B1E25]/95 backdrop-blur-md border border-white/[0.12] rounded-xl px-2.5 py-1.5 shadow-2xl flex items-center gap-2 max-w-[96%] overflow-x-auto whitespace-nowrap"
          >
            <div className="flex items-center gap-1 shrink-0">
              {(
                [
                  { id: 'overview', label: '滑块' },
                  { id: 'horizon-line', label: '水平线' },
                  { id: 'vertical-guides', label: '建筑垂直' },
                  { id: 'four-point', label: '四点透视' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeGeometryMode(m.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    geometryMode === m.id
                      ? 'bg-sky-600 text-white'
                      : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-white/10 shrink-0" />

            <button
              type="button"
              onClick={onAutoStraighten}
              title="传统边缘与直线检测自动拉平地平线"
              className="px-2 py-1 text-[11px] rounded bg-[#252934] hover:bg-[#313644] text-sky-200 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              <span>地平线检测</span>
            </button>

            <button
              type="button"
              onClick={onAutoVerticalPerspective}
              title="自动识别建筑立面垂直线并校正透视"
              className="px-2 py-1 text-[11px] rounded bg-[#252934] hover:bg-[#313644] text-sky-200 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Scan className="w-3.5 h-3.5 text-sky-400" />
              <span>垂直识别</span>
            </button>

            {geometryMode === 'vertical-guides' && (
              <button
                type="button"
                onClick={onApplyVerticalGuides}
                className="px-2.5 py-1 text-[11px] font-semibold rounded bg-sky-600 hover:bg-sky-500 text-white whitespace-nowrap shrink-0"
              >
                应用双线校正
              </button>
            )}

            <div className="h-4 w-px bg-white/10 shrink-0" />

            <div className="flex items-center gap-1 shrink-0">
              <Grid3X3 className="w-3.5 h-3.5 text-[#8E96A4]" />
              <select
                aria-label="透视工具网格模式"
                value={geometryGridPreset}
                onChange={(e) =>
                  onChangeGeometryGridPreset(e.target.value as GeometryGridPreset)
                }
                className="bg-[#121418] border border-white/[0.12] rounded px-1.5 py-0.5 text-[11px] text-[#E4E7EC] focus:outline-none"
              >
                <option value="architectural">建筑网格</option>
                <option value="fine">精细网格</option>
                <option value="thirds">三分法</option>
                <option value="none">无网格</option>
              </select>
            </div>

            <button
              type="button"
              aria-pressed={autoCropOn}
              onClick={() =>
                onUpdateGeometry(
                  { ...curGeo, autoCropCompensate: !autoCropOn },
                  !autoCropOn ? '开启自动裁切补偿' : '关闭自动裁切补偿',
                  'adjust_geometry'
                )
              }
              className={`px-2 py-1 text-[11px] rounded border transition-colors whitespace-nowrap shrink-0 ${
                autoCropOn
                  ? 'bg-blue-600/25 border-blue-400/50 text-blue-200'
                  : 'bg-[#252934] border-white/10 text-[#9BA3B0]'
              }`}
            >
              自动裁切:{autoCropOn ? '开' : '关'}
            </button>

            <button
              type="button"
              onClick={onExitGeometryTool}
              className="px-2.5 py-1 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              <span>完成</span>
            </button>
          </div>
        );
      })()}

      {/* Before / After Compare HUD */}
      {(compareMode !== 'off' || showOriginalPeek) && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          data-testid="compare-hud"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#1B1E25]/95 backdrop-blur-md border border-white/[0.14] rounded-lg px-2.5 py-1 shadow-2xl flex items-center gap-2 text-[11px]"
        >
          <span
            className={`px-2 py-0.5 rounded font-semibold ${
              effectiveShowOriginal
                ? 'bg-amber-500 text-black'
                : 'bg-blue-600/80 text-white'
            }`}
          >
            {effectiveShowOriginal
              ? showOriginalPeek
                ? '临时预览原图 (松开 ` 恢复)'
                : '原图对比（调整前）'
              : compareMode === 'split'
                ? '左右滑动分割对比'
                : '双栏并排对比'}
          </span>

          {onChangeCompareMode && !showOriginalPeek && (
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'toggle', label: '全图切换' },
                  { id: 'side-by-side', label: '并排' },
                  { id: 'split', label: '分割线' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeCompareMode(item.id)}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    compareMode === item.id
                      ? 'bg-white/20 text-white font-medium'
                      : 'text-[#9BA3B0] hover:text-white hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onChangeCompareMode('off')}
                aria-label="退出前后对比"
                className="p-0.5 rounded text-[#9BA3B0] hover:text-white hover:bg-white/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {compareMode === 'side-by-side' ? (
        /* Side-by-Side Dual Pane View */
        <div className="w-full h-full grid grid-cols-2">
          <div className="relative h-full border-r border-white/15 overflow-hidden flex items-center justify-center">
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded bg-black/75 border border-white/15 text-[11px] font-medium text-[#E4E7EC]">
              原图（调整前）
            </div>
            <div
              style={{
                width: `${sideArtW}px`,
                height: `${sideArtH}px`,
                transform: `translate(${pan.x * 0.6}px, ${pan.y * 0.6}px)`,
              }}
              className={`shadow-[0_14px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/15 ${
                projectState.project.background === 'transparent' ? 'checkerboard-bg' : ''
              }`}
            >
              <canvas
                ref={originalCanvasRef}
                style={{ width: '100%', height: '100%' }}
                className="block"
              />
            </div>
          </div>

          <div className="relative h-full overflow-hidden flex items-center justify-center">
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded bg-blue-600/85 border border-blue-400/40 text-[11px] font-medium text-white">
              调整后效果
            </div>
            <div
              ref={artboardRef}
              style={{
                width: `${sideArtW}px`,
                height: `${sideArtH}px`,
                transform: `translate(${pan.x * 0.6}px, ${pan.y * 0.6}px)`,
              }}
              className={`shadow-[0_14px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/15 ${
                projectState.project.background === 'transparent' ? 'checkerboard-bg' : ''
              }`}
            >
              <canvas
                ref={canvasRef}
                data-testid="editor-canvas"
                style={{ width: '100%', height: '100%' }}
                className="block"
              />
            </div>
          </div>
        </div>
      ) : (
        /* Single Artboard Container (normal, toggle, or split-wipe) */
        <div
          ref={artboardRef}
          style={{
            width: `${artW}px`,
            height: `${artH}px`,
            left: '50%',
            top: '50%',
            transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))`,
          }}
          className={`absolute shadow-[0_18px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/15 ${
            projectState.project.background === 'transparent' ? 'checkerboard-bg' : ''
          }`}
        >
          {compareMode === 'split' && (
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              <canvas
                ref={originalCanvasRef}
                style={{ left: '0%', top: '0%', width: '100%', height: '100%' }}
                className="absolute block"
              />
            </div>
          )}

          <div
            style={{
              clipPath:
                compareMode === 'split'
                  ? `inset(0 0 0 ${splitPosition * 100}%)`
                  : undefined,
              transform:
                activeTool === 'crop' && straightenAngle !== 0
                  ? `rotate(${straightenAngle}deg)`
                  : undefined,
            }}
            className="absolute inset-0 overflow-hidden"
          >
            <canvas
              ref={canvasRef}
              data-testid="editor-canvas"
              style={{
                left: '0%',
                top: '0%',
                width: '100%',
                height: '100%',
                imageRendering: zoom >= 2 ? 'pixelated' : 'auto',
              }}
              className="block absolute"
            />
          </div>

          {/* Non-destructive Highlight / Shadow Clipping Warning Overlay */}
          {(showHighlightWarning || showShadowWarning) && (
            <div
              style={{
                clipPath:
                  compareMode === 'split'
                    ? `inset(0 0 0 ${splitPosition * 100}%)`
                    : undefined,
              }}
              className="absolute inset-0 overflow-hidden pointer-events-none z-10"
            >
              <canvas
                ref={clipOverlayCanvasRef}
                aria-label="高光与阴影溢出警告图层"
                style={{ left: '0%', top: '0%', width: '100%', height: '100%' }}
                className="absolute block"
              />
            </div>
          )}

          {/* Split-wipe Draggable Divider */}
          {compareMode === 'split' && (
            <>
              <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/70 text-[11px] font-medium text-white pointer-events-none">
                原图
              </div>
              <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-blue-600/85 text-[11px] font-medium text-white pointer-events-none">
                调整后
              </div>
              <div
                style={{ left: `${splitPosition * 100}%` }}
                className="absolute inset-y-0 -translate-x-1/2 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.9)] z-20"
              >
                <button
                  type="button"
                  aria-label="拖动对比分割线"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragRef.current = { kind: 'split-wipe' };
                  }}
                  className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-10 rounded-full bg-white text-black shadow-lg flex items-center justify-center text-[10px] font-bold cursor-ew-resize"
                >
                  ⇆
                </button>
              </div>
            </>
          )}

          {/* Composition Guide Lines Overlay */}
          {guideType !== 'off' && (
            <svg
              aria-hidden="true"
              data-guide={guideType}
              className="absolute inset-0 w-full h-full pointer-events-none z-15"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {guideType === 'thirds' && (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                </>
              )}
              {guideType === 'golden' && (
                <>
                  <line x1="38.2" y1="0" x2="38.2" y2="100" stroke="rgba(251,191,36,0.55)" strokeWidth="0.35" />
                  <line x1="61.8" y1="0" x2="61.8" y2="100" stroke="rgba(251,191,36,0.55)" strokeWidth="0.35" />
                  <line x1="0" y1="38.2" x2="100" y2="38.2" stroke="rgba(251,191,36,0.55)" strokeWidth="0.35" />
                  <line x1="0" y1="61.8" x2="100" y2="61.8" stroke="rgba(251,191,36,0.55)" strokeWidth="0.35" />
                </>
              )}
              {guideType === 'center' && (
                <>
                  <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(96,165,250,0.65)" strokeWidth="0.4" strokeDasharray="1.5 1.2" />
                  <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(96,165,250,0.65)" strokeWidth="0.4" strokeDasharray="1.5 1.2" />
                </>
              )}
              {guideType === 'horizon' && (
                <>
                  <line x1="0" y1="25" x2="100" y2="25" stroke="rgba(255,255,255,0.28)" strokeWidth="0.3" strokeDasharray="1 1" />
                  <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(96,165,250,0.75)" strokeWidth="0.45" />
                  <line x1="0" y1="75" x2="100" y2="75" stroke="rgba(255,255,255,0.28)" strokeWidth="0.3" strokeDasharray="1 1" />
                </>
              )}
              {guideType === 'vertical' && (
                <>
                  <line x1="25" y1="0" x2="25" y2="100" stroke="rgba(255,255,255,0.28)" strokeWidth="0.3" strokeDasharray="1 1" />
                  <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(96,165,250,0.75)" strokeWidth="0.45" />
                  <line x1="75" y1="0" x2="75" y2="100" stroke="rgba(255,255,255,0.28)" strokeWidth="0.3" strokeDasharray="1 1" />
                </>
              )}
            </svg>
          )}

          {/* Dedicated Geometry Architectural Alignment Grid */}
          {activeTool === 'geometry' && geometryGridPreset !== 'none' && (
            <svg
              aria-hidden="true"
              data-geometry-grid={geometryGridPreset}
              className="absolute inset-0 w-full h-full pointer-events-none z-16"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {geometryGridPreset === 'thirds' && (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(56,189,248,0.55)" strokeWidth="0.35" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(56,189,248,0.55)" strokeWidth="0.35" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(56,189,248,0.55)" strokeWidth="0.35" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(56,189,248,0.55)" strokeWidth="0.35" />
                </>
              )}
              {(geometryGridPreset === 'architectural' || geometryGridPreset === 'fine') &&
                (() => {
                  const divs = geometryGridPreset === 'fine' ? 12 : 8;
                  const lines: React.ReactNode[] = [];
                  for (let i = 1; i < divs; i++) {
                    const pos = (i / divs) * 100;
                    const isCenter = i === divs / 2;
                    lines.push(
                      <line
                        key={`vx_${i}`}
                        x1={pos}
                        y1="0"
                        x2={pos}
                        y2="100"
                        stroke={isCenter ? 'rgba(56,189,248,0.72)' : 'rgba(56,189,248,0.34)'}
                        strokeWidth={isCenter ? '0.45' : '0.25'}
                      />,
                      <line
                        key={`hx_${i}`}
                        x1="0"
                        y1={pos}
                        x2="100"
                        y2={pos}
                        stroke={isCenter ? 'rgba(56,189,248,0.72)' : 'rgba(56,189,248,0.34)'}
                        strokeWidth={isCenter ? '0.45' : '0.25'}
                      />
                    );
                  }
                  return lines;
                })()}
            </svg>
          )}

          {/* Clone Stamp Source Point Crosshair Indicator */}
          {activeTool === 'clone' && targetImageLayer && retouchSettings.cloneSource && (
            <div
              style={{
                left: `${(targetImageLayer.transform.x / projectState.project.width) * 100}%`,
                top: `${(targetImageLayer.transform.y / projectState.project.height) * 100}%`,
                width: `${Math.abs(targetImageLayer.transform.width * targetImageLayer.transform.scaleX) * zoom}px`,
                height: `${Math.abs(targetImageLayer.transform.height * targetImageLayer.transform.scaleY) * zoom}px`,
                transform: `translate(-50%, -50%) rotate(${targetImageLayer.transform.rotation}deg)`,
              }}
              className="absolute pointer-events-none z-20"
            >
              <div
                style={{
                  left: `${retouchSettings.cloneSource.x * 100}%`,
                  top: `${retouchSettings.cloneSource.y * 100}%`,
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-amber-400 shadow-[0_0_6px_rgba(0,0,0,0.85)] flex items-center justify-center"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              </div>
            </div>
          )}

          {/* Interactive Local Mask Handles (Linear / Radial Gradient) */}
          {showMaskHandles && targetImageLayer && selectedMask && (
            <div
              style={{
                left: `${(targetImageLayer.transform.x / projectState.project.width) * 100}%`,
                top: `${(targetImageLayer.transform.y / projectState.project.height) * 100}%`,
                width: `${Math.abs(targetImageLayer.transform.width * targetImageLayer.transform.scaleX) * zoom}px`,
                height: `${Math.abs(targetImageLayer.transform.height * targetImageLayer.transform.scaleY) * zoom}px`,
                transform: `translate(-50%, -50%) rotate(${targetImageLayer.transform.rotation}deg)`,
              }}
              className="absolute pointer-events-none z-20"
            >
              {selectedMask.type === 'linear' && selectedMask.linear && (
                <>
                  <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none">
                    <line
                      x1={`${selectedMask.linear.x1 * 100}%`}
                      y1={`${selectedMask.linear.y1 * 100}%`}
                      x2={`${selectedMask.linear.x2 * 100}%`}
                      y2={`${selectedMask.linear.y2 * 100}%`}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                  </svg>
                  <button
                    type="button"
                    aria-label="线性渐变起点"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      onBeginTransaction('mask_update', '调整线性渐变范围');
                      dragRef.current = {
                        kind: 'mask-linear-handle',
                        maskId: selectedMask.id,
                        pointKey: 'start',
                        origLinear: { ...selectedMask.linear! },
                      };
                    }}
                    style={{
                      left: `${selectedMask.linear.x1 * 100}%`,
                      top: `${selectedMask.linear.y1 * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-blue-500 border-2 border-white shadow-md pointer-events-auto cursor-move"
                  />
                  <button
                    type="button"
                    aria-label="线性渐变终点"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      onBeginTransaction('mask_update', '调整线性渐变范围');
                      dragRef.current = {
                        kind: 'mask-linear-handle',
                        maskId: selectedMask.id,
                        pointKey: 'end',
                        origLinear: { ...selectedMask.linear! },
                      };
                    }}
                    style={{
                      left: `${selectedMask.linear.x2 * 100}%`,
                      top: `${selectedMask.linear.y2 * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-amber-400 border-2 border-white shadow-md pointer-events-auto cursor-move"
                  />
                </>
              )}

              {selectedMask.type === 'radial' && selectedMask.radial && (
                <>
                  <div
                    style={{
                      left: `${selectedMask.radial.cx * 100}%`,
                      top: `${selectedMask.radial.cy * 100}%`,
                      width: `${selectedMask.radial.rx * 200}%`,
                      height: `${selectedMask.radial.ry * 200}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-white/90 shadow-sm pointer-events-none"
                  />
                  <button
                    type="button"
                    aria-label="径向渐变中心点"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      onBeginTransaction('mask_update', '调整径向渐变范围');
                      dragRef.current = {
                        kind: 'mask-radial-handle',
                        maskId: selectedMask.id,
                        mode: 'center',
                        origRadial: { ...selectedMask.radial! },
                      };
                    }}
                    style={{
                      left: `${selectedMask.radial.cx * 100}%`,
                      top: `${selectedMask.radial.cy * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-blue-500 border-2 border-white shadow-md pointer-events-auto cursor-move"
                  />
                  <button
                    type="button"
                    aria-label="径向渐变半径控制点"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      onBeginTransaction('mask_update', '调整径向渐变范围');
                      dragRef.current = {
                        kind: 'mask-radial-handle',
                        maskId: selectedMask.id,
                        mode: 'radius',
                        origRadial: { ...selectedMask.radial! },
                      };
                    }}
                    style={{
                      left: `${(selectedMask.radial.cx + selectedMask.radial.rx) * 100}%`,
                      top: `${selectedMask.radial.cy * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-amber-400 border-2 border-white shadow-md pointer-events-auto cursor-ew-resize"
                  />
                </>
              )}
            </div>
          )}

          {/* Interactive Film Lab Vignette / Light Leak Position Handle */}
          {targetImageLayer &&
            activeFilmHandleMode &&
            targetImageLayer.filmLab && (
              <div
                style={{
                  left: `${(targetImageLayer.transform.x / projectState.project.width) * 100}%`,
                  top: `${(targetImageLayer.transform.y / projectState.project.height) * 100}%`,
                  width: `${Math.abs(targetImageLayer.transform.width * targetImageLayer.transform.scaleX) * zoom}px`,
                  height: `${Math.abs(targetImageLayer.transform.height * targetImageLayer.transform.scaleY) * zoom}px`,
                  transform: `translate(-50%, -50%) rotate(${targetImageLayer.transform.rotation}deg)`,
                }}
                className="absolute pointer-events-none z-25"
              >
                {(() => {
                  const ptX =
                    activeFilmHandleMode === 'vignette'
                      ? targetImageLayer.filmLab.effects.vignette.cx
                      : targetImageLayer.filmLab.effects.lightLeak.x;
                  const ptY =
                    activeFilmHandleMode === 'vignette'
                      ? targetImageLayer.filmLab.effects.vignette.cy
                      : targetImageLayer.filmLab.effects.lightLeak.y;
                  return (
                    <button
                      type="button"
                      aria-label={
                        activeFilmHandleMode === 'vignette'
                          ? '拖动暗角中心点'
                          : '拖动漏光中心点'
                      }
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        onBeginTransaction(
                          'film_effect',
                          activeFilmHandleMode === 'vignette'
                            ? '拖动暗角中心位置'
                            : '拖动漏光中心位置'
                        );
                        dragRef.current = {
                          kind: 'film-point-handle',
                          mode: activeFilmHandleMode,
                        };
                      }}
                      style={{
                        left: `${ptX * 100}%`,
                        top: `${ptY * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-amber-400 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.8)] pointer-events-auto cursor-move flex items-center justify-center"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-black" />
                    </button>
                  );
                })()}
              </div>
            )}

          {/* Interactive Geometry Tool Overlays (Horizon Line / Building Verticals / 4-Point Quad) */}
          {activeTool === 'geometry' && targetImageLayer && (
            <div
              style={{
                left: `${(targetImageLayer.transform.x / projectState.project.width) * 100}%`,
                top: `${(targetImageLayer.transform.y / projectState.project.height) * 100}%`,
                width: `${Math.abs(targetImageLayer.transform.width * targetImageLayer.transform.scaleX) * zoom}px`,
                height: `${Math.abs(targetImageLayer.transform.height * targetImageLayer.transform.scaleY) * zoom}px`,
                transform: `translate(-50%, -50%) rotate(${targetImageLayer.transform.rotation}deg)`,
              }}
              className="absolute pointer-events-none z-25"
            >
              {geometryMode === 'horizon-line' && (() => {
                const aspect =
                  targetImageLayer.transform.width /
                  Math.max(1, targetImageLayer.transform.height);
                const previewDelta = computeStraightenFromLine(
                  { x: horizonGuideLine.x1, y: horizonGuideLine.y1 },
                  { x: horizonGuideLine.x2, y: horizonGuideLine.y2 },
                  aspect
                );
                const midX = (horizonGuideLine.x1 + horizonGuideLine.x2) * 50;
                const midY = (horizonGuideLine.y1 + horizonGuideLine.y2) * 50;
                return (
                  <>
                    <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none">
                      <line
                        x1={`${horizonGuideLine.x1 * 100}%`}
                        y1={`${horizonGuideLine.y1 * 100}%`}
                        x2={`${horizonGuideLine.x2 * 100}%`}
                        y2={`${horizonGuideLine.y2 * 100}%`}
                        stroke="#FBBF24"
                        strokeWidth="2"
                      />
                    </svg>
                    <div
                      style={{ left: `${midX}%`, top: `${midY}%` }}
                      className="absolute -translate-x-1/2 -translate-y-7 px-2 py-0.5 rounded bg-black/80 border border-amber-400/50 text-[10px] font-mono-tabular text-amber-200 whitespace-nowrap shadow"
                    >
                      参考线校正 {previewDelta >= 0 ? '+' : ''}
                      {previewDelta.toFixed(1)}°
                    </div>
                    <button
                      type="button"
                      aria-label="水平线起点"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        dragRef.current = {
                          kind: 'horizon-endpoint',
                          endpoint: 'p1',
                          origLine: { ...horizonGuideLine },
                        };
                      }}
                      style={{
                        left: `${horizonGuideLine.x1 * 100}%`,
                        top: `${horizonGuideLine.y1 * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-amber-400 border-2 border-white shadow-md pointer-events-auto cursor-move"
                    />
                    <button
                      type="button"
                      aria-label="水平线终点"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        dragRef.current = {
                          kind: 'horizon-endpoint',
                          endpoint: 'p2',
                          origLine: { ...horizonGuideLine },
                        };
                      }}
                      style={{
                        left: `${horizonGuideLine.x2 * 100}%`,
                        top: `${horizonGuideLine.y2 * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-amber-400 border-2 border-white shadow-md pointer-events-auto cursor-move"
                    />
                  </>
                );
              })()}

              {geometryMode === 'vertical-guides' && (
                <>
                  <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none">
                    <line
                      x1={`${verticalGuides.left.x1 * 100}%`}
                      y1={`${verticalGuides.left.y1 * 100}%`}
                      x2={`${verticalGuides.left.x2 * 100}%`}
                      y2={`${verticalGuides.left.y2 * 100}%`}
                      stroke="#38BDF8"
                      strokeWidth="2"
                    />
                    <line
                      x1={`${verticalGuides.right.x1 * 100}%`}
                      y1={`${verticalGuides.right.y1 * 100}%`}
                      x2={`${verticalGuides.right.x2 * 100}%`}
                      y2={`${verticalGuides.right.y2 * 100}%`}
                      stroke="#FBBF24"
                      strokeWidth="2"
                    />
                  </svg>
                  {(['left', 'right'] as const).map((side) => {
                    const g = verticalGuides[side];
                    const cls =
                      side === 'left'
                        ? 'bg-sky-400 border-white'
                        : 'bg-amber-400 border-white';
                    return (
                      <React.Fragment key={side}>
                        <button
                          type="button"
                          aria-label={`${side === 'left' ? '左' : '右'}垂直线顶端`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            dragRef.current = {
                              kind: 'vertical-guide-handle',
                              side,
                              endpoint: 'p1',
                              origGuide: { ...g },
                            };
                          }}
                          style={{ left: `${g.x1 * 100}%`, top: `${g.y1 * 100}%` }}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 shadow-md pointer-events-auto cursor-move ${cls}`}
                        />
                        <button
                          type="button"
                          aria-label={`${side === 'left' ? '左' : '右'}垂直线底端`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            dragRef.current = {
                              kind: 'vertical-guide-handle',
                              side,
                              endpoint: 'p2',
                              origGuide: { ...g },
                            };
                          }}
                          style={{ left: `${g.x2 * 100}%`, top: `${g.y2 * 100}%` }}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 shadow-md pointer-events-auto cursor-move ${cls}`}
                        />
                      </React.Fragment>
                    );
                  })}
                </>
              )}

              {geometryMode === 'four-point' && (() => {
                const quad =
                  targetImageLayer.geometry?.fourPoint ?? createDefaultFourPointQuad();
                const corners: Array<{ key: keyof FourPointQuad; label: string }> = [
                  { key: 'tl', label: '四点透视左上角' },
                  { key: 'tr', label: '四点透视右上角' },
                  { key: 'br', label: '四点透视右下角' },
                  { key: 'bl', label: '四点透视左下角' },
                ];
                return (
                  <>
                    <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none">
                      <line
                        x1={`${quad.tl.x * 100}%`}
                        y1={`${quad.tl.y * 100}%`}
                        x2={`${quad.tr.x * 100}%`}
                        y2={`${quad.tr.y * 100}%`}
                        stroke="#38BDF8"
                        strokeWidth="1.75"
                        strokeDasharray="4 3"
                      />
                      <line
                        x1={`${quad.tr.x * 100}%`}
                        y1={`${quad.tr.y * 100}%`}
                        x2={`${quad.br.x * 100}%`}
                        y2={`${quad.br.y * 100}%`}
                        stroke="#38BDF8"
                        strokeWidth="1.75"
                        strokeDasharray="4 3"
                      />
                      <line
                        x1={`${quad.br.x * 100}%`}
                        y1={`${quad.br.y * 100}%`}
                        x2={`${quad.bl.x * 100}%`}
                        y2={`${quad.bl.y * 100}%`}
                        stroke="#38BDF8"
                        strokeWidth="1.75"
                        strokeDasharray="4 3"
                      />
                      <line
                        x1={`${quad.bl.x * 100}%`}
                        y1={`${quad.bl.y * 100}%`}
                        x2={`${quad.tl.x * 100}%`}
                        y2={`${quad.tl.y * 100}%`}
                        stroke="#38BDF8"
                        strokeWidth="1.75"
                        strokeDasharray="4 3"
                      />
                    </svg>
                    {corners.map((c) => {
                      const ptCorner = quad[c.key];
                      return (
                        <button
                          key={c.key}
                          type="button"
                          aria-label={c.label}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            onBeginTransaction('four_point_perspective', '四点透视校正');
                            dragRef.current = {
                              kind: 'four-point-handle',
                              corner: c.key,
                              origQuad: {
                                tl: { ...quad.tl },
                                tr: { ...quad.tr },
                                br: { ...quad.br },
                                bl: { ...quad.bl },
                              },
                            };
                          }}
                          style={{
                            left: `${ptCorner.x * 100}%`,
                            top: `${ptCorner.y * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-sm bg-sky-400 border-2 border-white shadow-md pointer-events-auto cursor-move"
                        />
                      );
                    })}
                  </>
                );
              })()}
            </div>
          )}

          {/* Transform Selection Box */}
          {showTransformBox && selectedLayer && (
            <div
              onDoubleClick={() => {
                if (selectedLayer.type === 'text') {
                  onDoubleClickTextLayer(selectedLayer.id);
                }
              }}
              style={{
                left: `${(selectedLayer.transform.x / projectState.project.width) * 100}%`,
                top: `${(selectedLayer.transform.y / projectState.project.height) * 100}%`,
                width: `${Math.abs(selectedLayer.transform.width * selectedLayer.transform.scaleX) * zoom}px`,
                height: `${Math.abs(selectedLayer.transform.height * selectedLayer.transform.scaleY) * zoom}px`,
                transform: `translate(-50%, -50%) rotate(${selectedLayer.transform.rotation}deg)`,
              }}
              className="absolute border-[1.5px] border-blue-500 pointer-events-none"
            >
              {/* Rotation Knob */}
              <div className="absolute left-1/2 -top-7 -translate-x-1/2 flex flex-col items-center pointer-events-auto">
                <button
                  type="button"
                  aria-label="旋转图层"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    onBeginTransaction('layer_transform', '旋转图层');
                    dragRef.current = {
                      kind: 'rotate-layer',
                      layerId: selectedLayer.id,
                      origTransform: { ...selectedLayer.transform },
                    };
                  }}
                  className="w-3.5 h-3.5 rounded-full bg-white border-2 border-blue-500 shadow cursor-grab active:cursor-grabbing"
                />
                <div className="w-px h-3.5 bg-blue-500" />
              </div>

              {/* 8 Resize Handles */}
              {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map(
                (handle) => {
                  const posCls: Record<string, string> = {
                    nw: '-top-1.5 -left-1.5 cursor-nwse-resize',
                    n: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
                    ne: '-top-1.5 -right-1.5 cursor-nesw-resize',
                    e: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize',
                    se: '-bottom-1.5 -right-1.5 cursor-nwse-resize',
                    s: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
                    sw: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
                    w: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize',
                  };
                  return (
                    <button
                      key={handle}
                      type="button"
                      aria-label={`调整大小 ${handle}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        onBeginTransaction('layer_transform', '缩放图层');
                        dragRef.current = {
                          kind: 'resize-layer',
                          layerId: selectedLayer.id,
                          handle,
                          startCanvasX: clientToCanvas(e.clientX, e.clientY).x,
                          startCanvasY: clientToCanvas(e.clientX, e.clientY).y,
                          origTransform: { ...selectedLayer.transform },
                          keepRatio: selectedLayer.type === 'image' && !e.shiftKey,
                        };
                      }}
                      className={`absolute w-3 h-3 bg-white border-2 border-blue-500 rounded-xs shadow pointer-events-auto ${posCls[handle]}`}
                    />
                  );
                }
              )}
            </div>
          )}

          {/* Interactive Crop Overlay */}
          {activeTool === 'crop' && (
            <div className="absolute inset-0 overflow-hidden">
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const pt = clientToCanvas(e.clientX, e.clientY);
                  dragRef.current = {
                    kind: 'crop-move',
                    startCanvasX: pt.x,
                    startCanvasY: pt.y,
                    origRect: { ...cropRect },
                  };
                }}
                style={{
                  left: `${(cropRect.x / projectState.project.width) * 100}%`,
                  top: `${(cropRect.y / projectState.project.height) * 100}%`,
                  width: `${(cropRect.width / projectState.project.width) * 100}%`,
                  height: `${(cropRect.height / projectState.project.height) * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.65)',
                }}
                className="absolute border-2 border-white cursor-move"
              >
                {/* Rule-of-thirds lines */}
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/25" />
                  ))}
                </div>

                {/* Crop Resize Handles */}
                {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map(
                  (handle) => {
                    const posCls: Record<string, string> = {
                      nw: '-top-1.5 -left-1.5 cursor-nwse-resize',
                      n: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
                      ne: '-top-1.5 -right-1.5 cursor-nesw-resize',
                      e: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize',
                      se: '-bottom-1.5 -right-1.5 cursor-nwse-resize',
                      s: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
                      sw: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
                      w: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize',
                    };
                    return (
                      <button
                        key={handle}
                        type="button"
                        aria-label={`裁剪控制点 ${handle}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          const pt = clientToCanvas(e.clientX, e.clientY);
                          dragRef.current = {
                            kind: 'crop-resize',
                            handle,
                            startCanvasX: pt.x,
                            startCanvasY: pt.y,
                            origRect: { ...cropRect },
                          };
                        }}
                        className={`absolute w-3.5 h-3.5 bg-white border border-black/40 rounded-xs shadow ${posCls[handle]}`}
                      />
                    );
                  }
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </main>
  );
};
