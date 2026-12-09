import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, Upload, X } from 'lucide-react';
import {
  clamp,
  clampCropRect,
  createCenteredCropRect,
  getAspectRatioNumeric,
  hitTestLayers,
} from '../engine/adjustments';
import { LoadedImageCache, renderProjectToCanvas } from '../engine/canvasRenderer';
import type {
  BrushSettings,
  CompareMode,
  CropAspectRatio,
  CropRect,
  FilterPreset,
  ImageLayer,
  Layer,
  LocalMask,
  MaskBrushStroke,
  PaintStroke,
  ProjectState,
  ShapeSettings,
  ToolType,
} from '../types/editor';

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
  zoom: number;
  pan: { x: number; y: number };
  showGrid: boolean;
  compareMode: CompareMode;
  splitPosition: number;
  brushSettings: BrushSettings;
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
  onTransformLayer: (
    id: string,
    nextTransform: Layer['transform'],
    commitLabel?: string
  ) => void;
  onPlaceTextAt: (x: number, y: number) => void;
  onPlaceShapeAt: (x: number, y: number, kind: ShapeSettings['shapeKind']) => void;
  onPaintStroke: (stroke: PaintStroke, commit: boolean) => void;
  onMaskBrushStroke: (maskId: string, stroke: MaskBrushStroke, commit: boolean) => void;
  onUpdateMaskGeometry: (
    maskId: string,
    patch: Partial<LocalMask>,
    commitLabel?: string
  ) => void;
  onPickWhiteBalance: (r: number, g: number, b: number) => void;
  onChangeCropAspect: (aspect: CropAspectRatio) => void;
  onChangeCustomCropRatio: (ratio: { w: number; h: number }) => void;
  onChangeCropRect: (rect: CropRect) => void;
  onChangeStraightenAngle: (angle: number) => void;
  onConfirmCrop: () => void;
  onCancelCrop: () => void;
  onDoubleClickTextLayer: (layerId: string) => void;
  onDropImageFile: (file: File) => void;
  onCanvasRendered?: (canvas: HTMLCanvasElement) => void;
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
      kind: 'mask-brush';
      maskId: string;
      stroke: MaskBrushStroke;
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
  zoom,
  pan,
  showGrid,
  compareMode,
  splitPosition,
  brushSettings,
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
  onTransformLayer,
  onPlaceTextAt,
  onPlaceShapeAt,
  onPaintStroke,
  onMaskBrushStroke,
  onUpdateMaskGeometry,
  onPickWhiteBalance,
  onChangeCropAspect,
  onChangeCustomCropRatio,
  onChangeCropRect,
  onChangeStraightenAngle,
  onConfirmCrop,
  onCancelCrop,
  onDoubleClickTextLayer,
  onDropImageFile,
  onCanvasRendered,
  viewportRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const artboardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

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

  // Re-render primary canvas whenever project state, images, mask overlay, or compare mode changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderProjectToCanvas(canvas, projectState, imageCache, {
      fullResolution: false,
      showOriginal: compareMode === 'toggle',
      presets,
      skipBackgroundFill: projectState.project.background === 'transparent',
      overlayMaskLayerId:
        showMaskOverlay && selectedMask && targetImageLayer
          ? targetImageLayer.id
          : null,
      overlayMask: showMaskOverlay ? selectedMask : null,
    });
    onCanvasRendered?.(canvas);

    if (
      (compareMode === 'side-by-side' || compareMode === 'split') &&
      originalCanvasRef.current
    ) {
      renderProjectToCanvas(originalCanvasRef.current, projectState, imageCache, {
        fullResolution: false,
        showOriginal: true,
        presets,
        skipBackgroundFill: projectState.project.background === 'transparent',
      });
    }
  }, [
    projectState,
    imageCache,
    compareMode,
    presets,
    showMaskOverlay,
    selectedMask,
    targetImageLayer,
    onCanvasRendered,
  ]);

  const clientToCanvas = (clientX: number, clientY: number) => {
    const rect = artboardRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top) / zoom,
    };
  };

  const sampleOriginalPixelAt = (canvasX: number, canvasY: number) => {
    const off = document.createElement('canvas');
    renderProjectToCanvas(off, projectState, imageCache, {
      fullResolution: false,
      showOriginal: true,
      presets,
      skipBackgroundFill: false,
    });
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const px = clamp(Math.round(canvasX), 0, Math.max(0, off.width - 1));
    const py = clamp(Math.round(canvasY), 0, Math.max(0, off.height - 1));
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

    if (activeTool === 'text') {
      onPlaceTextAt(pt.x, pt.y);
      return;
    }

    if (activeTool === 'shape') {
      onPlaceShapeAt(pt.x, pt.y, shapeSettings.shapeKind);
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
      const norm = canvasPtToImageNorm(pt.x, pt.y, targetImageLayer);
      const stroke: MaskBrushStroke = {
        id: `mstroke_${Date.now()}`,
        mode: 'add',
        size: brushSettings.size * 2.5,
        feather: selectedMask.feather,
        points: [{ x: norm.nx, y: norm.ny }],
      };
      dragRef.current = { kind: 'mask-brush', maskId: selectedMask.id, stroke };
      onMaskBrushStroke(selectedMask.id, stroke, false);
      return;
    }

    if (activeTool === 'brush' || activeTool === 'eraser') {
      e.currentTarget.setPointerCapture(e.pointerId);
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

    if (activeTool === 'move') {
      const hit = hitTestLayers(projectState.layers, pt.x, pt.y);
      if (hit) {
        onSelectLayer(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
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
    if (!drag) return;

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
    } else if (drag.kind === 'mask-brush') {
      onMaskBrushStroke(drag.maskId, drag.stroke, true);
    } else if (drag.kind === 'mask-linear-handle' && selectedMask?.linear) {
      onUpdateMaskGeometry(
        drag.maskId,
        { linear: selectedMask.linear },
        '调整线性渐变范围'
      );
    } else if (drag.kind === 'mask-radial-handle' && selectedMask?.radial) {
      onUpdateMaskGeometry(
        drag.maskId,
        { radial: selectedMask.radial },
        '调整径向渐变范围'
      );
    } else if (drag.kind === 'move-layer') {
      const current = projectState.layers.find((l) => l.id === drag.layerId);
      if (
        current &&
        (current.transform.x !== drag.origTransform.x ||
          current.transform.y !== drag.origTransform.y)
      ) {
        onTransformLayer(drag.layerId, current.transform, '移动图层位置');
      }
    } else if (drag.kind === 'resize-layer') {
      const current = projectState.layers.find((l) => l.id === drag.layerId);
      if (current) {
        onTransformLayer(drag.layerId, current.transform, '缩放图层');
      }
    } else if (drag.kind === 'rotate-layer') {
      const current = projectState.layers.find((l) => l.id === drag.layerId);
      if (current) {
        onTransformLayer(drag.layerId, current.transform, '旋转图层');
      }
    }
  };

  const selectedLayer = projectState.layers.find(
    (l) => l.id === selectedLayerId
  );
  const showTransformBox =
    compareMode !== 'side-by-side' &&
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
      : activeTool === 'wb' ||
          activeTool === 'brush' ||
          activeTool === 'eraser' ||
          activeTool === 'text' ||
          activeTool === 'shape'
        ? 'cursor-crosshair'
        : 'cursor-default';

  return (
    <main
      ref={viewportRef}
      aria-label="图片编辑画布区域"
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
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
        const file = e.dataTransfer.files?.[0];
        if (file) onDropImageFile(file);
      }}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) > 0) {
          onZoomWheel(e.deltaY);
        }
      }}
      className={`relative flex-1 bg-[#111215] overflow-hidden select-none ${cursorClass}`}
    >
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

      {/* Before / After Compare Indicator */}
      {compareMode === 'toggle' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-amber-500/90 text-black text-xs font-semibold px-3 py-1 rounded-md shadow-lg pointer-events-none">
          正在预览原图效果（按 \ 键或点击「对比原图」恢复）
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
            <canvas
              ref={originalCanvasRef}
              style={{ width: '100%', height: '100%' }}
              className="absolute inset-0 block"
            />
          )}

          <canvas
            ref={canvasRef}
            data-testid="editor-canvas"
            style={{
              width: '100%',
              height: '100%',
              clipPath:
                compareMode === 'split'
                  ? `inset(0 0 0 ${splitPosition * 100}%)`
                  : undefined,
              transform:
                activeTool === 'crop' && straightenAngle !== 0
                  ? `rotate(${straightenAngle}deg)`
                  : undefined,
            }}
            className="block relative"
          />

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

          {/* Auxiliary Grid Overlay */}
          {showGrid && (
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3"
            >
              {Array.from({ length: 9 }).map((_, idx) => (
                <div key={idx} className="border border-white/20" />
              ))}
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
