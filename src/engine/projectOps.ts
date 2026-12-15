import {
  clamp,
  computeRotatedCanvasBounds,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_HSL,
  DEFAULT_MASK_ADJUSTMENTS,
} from './adjustments';
import { cloneGeometry } from './geometryAndRetouch';
import { cloneFilmLabConfig, createDefaultFilmLabConfig } from './filmEngine';
import { cloneColorGrading, clonePointColors } from './colorScience';
import type {
  AssetRecord,
  CanvasBackground,
  CopiedEditParams,
  CropRect,
  ExifMetadata,
  HistoryEntry,
  ImageLayer,
  Layer,
  LocalMask,
  PaintLayer,
  ProjectState,
  RawPipelineStage,
  ShapeKind,
  ShapeLayer,
  StackDocumentMetadata,
  TextLayer,
} from '../types/editor';

export function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}_${Date.now().toString(36)}`;
}

export function cloneProjectState(state: ProjectState): ProjectState {
  return {
    project: { ...state.project },
    layers: JSON.parse(JSON.stringify(state.layers)) as Layer[],
    assets: state.assets,
    ...(state.stackDocument
      ? { stackDocument: JSON.parse(JSON.stringify(state.stackDocument)) as StackDocumentMetadata }
      : {}),
  };
}

export function createBlankProject(options: {
  name?: string;
  width: number;
  height: number;
  dpi?: number;
  background?: CanvasBackground;
}): ProjectState {
  return {
    project: {
      version: '1.1',
      id: createId('proj'),
      name: options.name || '未命名画布',
      width: Math.max(16, Math.round(options.width)),
      height: Math.max(16, Math.round(options.height)),
      dpi: options.dpi || 72,
      background: options.background || 'white',
      updatedAt: Date.now(),
    },
    layers: [],
    assets: {},
  };
}

export function createProjectFromImage(asset: {
  name: string;
  src: string;
  width: number;
  height: number;
  rawStage?: RawPipelineStage;
  sourceFilePath?: string;
  exif?: ExifMetadata;
}): { state: ProjectState; layerId: string } {
  const assetId = createId('asset');
  const layerId = createId('layer');
  const assetRec: AssetRecord = {
    id: assetId,
    name: asset.name,
    src: asset.src,
    naturalWidth: asset.width,
    naturalHeight: asset.height,
    ...(asset.rawStage ? { rawStage: asset.rawStage } : {}),
    ...(asset.sourceFilePath ? { sourceFilePath: asset.sourceFilePath } : {}),
    exif: asset.exif,
  };

  const layer: ImageLayer = {
    id: layerId,
    type: 'image',
    name: asset.name.replace(/\.[^.]+$/, '') || '主照片',
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    assetId,
    transform: {
      x: asset.width / 2,
      y: asset.height / 2,
      width: asset.width,
      height: asset.height,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
    hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
    colorGrading: cloneColorGrading(),
    pointColors: [],
    masks: [],
    geometry: cloneGeometry(),
    retouchStrokes: [],
    rating: 0,
    filter: { presetId: null, intensity: 100 },
    filmLab: createDefaultFilmLabConfig(),
  };

  const state: ProjectState = {
    project: {
      version: '1.1',
      id: createId('proj'),
      name: asset.name.replace(/\.[^.]+$/, '') || '摄影后期项目',
      width: asset.width,
      height: asset.height,
      dpi: 72,
      background: 'transparent',
      updatedAt: Date.now(),
    },
    layers: [layer],
    assets: { [assetId]: assetRec },
  };

  return { state, layerId };
}

export function addImageLayerToProject(
  state: ProjectState,
  asset: {
    name: string;
    src: string;
    width: number;
    height: number;
    rawStage?: RawPipelineStage;
    sourceFilePath?: string;
    exif?: ExifMetadata;
  }
): { state: ProjectState; layerId: string } {
  const next = cloneProjectState(state);
  const assetId = createId('asset');
  const layerId = createId('layer');

  next.assets = {
    ...state.assets,
    [assetId]: {
      id: assetId,
      name: asset.name,
      src: asset.src,
      naturalWidth: asset.width,
      naturalHeight: asset.height,
      ...(asset.rawStage ? { rawStage: asset.rawStage } : {}),
      ...(asset.sourceFilePath ? { sourceFilePath: asset.sourceFilePath } : {}),
      exif: asset.exif,
    },
  };

  const fitRatio = Math.min(
    1,
    (next.project.width * 0.75) / Math.max(1, asset.width),
    (next.project.height * 0.75) / Math.max(1, asset.height)
  );

  const layer: ImageLayer = {
    id: layerId,
    type: 'image',
    name: asset.name.replace(/\.[^.]+$/, '') || `照片图层 ${next.layers.length + 1}`,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    assetId,
    transform: {
      x: next.project.width / 2,
      y: next.project.height / 2,
      width: Math.round(asset.width * fitRatio),
      height: Math.round(asset.height * fitRatio),
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
    hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
    colorGrading: cloneColorGrading(),
    pointColors: [],
    masks: [],
    geometry: cloneGeometry(),
    retouchStrokes: [],
    rating: 0,
    filter: { presetId: null, intensity: 100 },
    filmLab: createDefaultFilmLabConfig(),
  };

  next.layers.push(layer);
  next.project.updatedAt = Date.now();
  return { state: next, layerId };
}

export function addTextLayerToProject(
  state: ProjectState,
  options?: Partial<Pick<TextLayer, 'text' | 'color' | 'fontSize'>> & {
    x?: number;
    y?: number;
  }
): { state: ProjectState; layerId: string } {
  const next = cloneProjectState(state);
  const layerId = createId('layer');
  const fontSize = options?.fontSize || Math.max(36, Math.round(next.project.width * 0.045));
  const text = options?.text || 'LiteCanvas 水印';
  const estWidth = Math.max(240, Math.round(fontSize * text.length * 0.75));
  const estHeight = Math.max(60, Math.round(fontSize * 1.4));

  const layer: TextLayer = {
    id: layerId,
    type: 'text',
    name: `文字 · ${text.slice(0, 10)}`,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    text,
    fontFamily: '"Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSize,
    color: options?.color || '#FFFFFF',
    fontWeight: 700,
    fontStyle: 'normal',
    textAlign: 'center',
    letterSpacing: 1,
    lineHeight: 1.25,
    transform: {
      x: options?.x ?? next.project.width / 2,
      y: options?.y ?? next.project.height / 2,
      width: estWidth,
      height: estHeight,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
  };

  next.layers.push(layer);
  next.project.updatedAt = Date.now();
  return { state: next, layerId };
}

export function addShapeLayerToProject(
  state: ProjectState,
  shapeKind: ShapeKind,
  options?: {
    fillColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }
): { state: ProjectState; layerId: string } {
  const next = cloneProjectState(state);
  const layerId = createId('layer');
  const baseSize = Math.max(
    120,
    Math.round(Math.min(next.project.width, next.project.height) * 0.24)
  );
  const labels: Record<ShapeKind, string> = {
    rect: '矩形',
    circle: '圆形',
    line: '直线',
    arrow: '箭头',
  };

  const layer: ShapeLayer = {
    id: layerId,
    type: 'shape',
    name: `${labels[shapeKind]} ${next.layers.length + 1}`,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    shapeKind,
    fillColor:
      shapeKind === 'line' || shapeKind === 'arrow'
        ? 'transparent'
        : options?.fillColor ?? 'rgba(59, 130, 246, 0.25)',
    strokeColor: options?.strokeColor ?? '#3B82F6',
    strokeWidth: options?.strokeWidth ?? 6,
    transform: {
      x: options?.x ?? next.project.width / 2,
      y: options?.y ?? next.project.height / 2,
      width: options?.width ?? baseSize,
      height:
        options?.height ??
        (shapeKind === 'line' || shapeKind === 'arrow' ? 40 : baseSize),
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
  };

  next.layers.push(layer);
  next.project.updatedAt = Date.now();
  return { state: next, layerId };
}

export function ensurePaintLayer(state: ProjectState): {
  state: ProjectState;
  layerId: string;
} {
  const existing = [...state.layers]
    .reverse()
    .find((l) => l.type === 'paint' && l.visible && !l.locked);
  if (existing) {
    return { state, layerId: existing.id };
  }
  const next = cloneProjectState(state);
  const layerId = createId('layer');
  const paintLayer: PaintLayer = {
    id: layerId,
    type: 'paint',
    name: `画笔涂鸦 ${next.layers.filter((l) => l.type === 'paint').length + 1}`,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    strokes: [],
    transform: {
      x: next.project.width / 2,
      y: next.project.height / 2,
      width: next.project.width,
      height: next.project.height,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
  };
  next.layers.push(paintLayer);
  next.project.updatedAt = Date.now();
  return { state: next, layerId };
}

export function createLinearMask(
  count: number,
  coords?: { x1: number; y1: number; x2: number; y2: number }
): LocalMask {
  return {
    id: createId('mask'),
    name: `线性渐变 ${count + 1}`,
    type: 'linear',
    visible: true,
    inverted: false,
    opacity: 1,
    feather: 50,
    linear: coords ?? { x1: 0.5, y1: 0.05, x2: 0.5, y2: 0.55 },
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, exposure: -0.4 },
  };
}

export function createRadialMask(
  count: number,
  coords?: { cx: number; cy: number; rx: number; ry: number }
): LocalMask {
  return {
    id: createId('mask'),
    name: `径向渐变 ${count + 1}`,
    type: 'radial',
    visible: true,
    inverted: false,
    opacity: 1,
    feather: 60,
    radial: coords ?? { cx: 0.5, cy: 0.45, rx: 0.28, ry: 0.28 },
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, exposure: 0.45 },
  };
}

export function createBrushMask(count: number): LocalMask {
  return {
    id: createId('mask'),
    name: `画笔蒙版 ${count + 1}`,
    type: 'brush',
    visible: true,
    inverted: false,
    opacity: 1,
    feather: 55,
    strokes: [],
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, exposure: 0.4 },
  };
}

export function duplicateLocalMask(mask: LocalMask): LocalMask {
  return {
    ...JSON.parse(JSON.stringify(mask)),
    id: createId('mask'),
    name: `${mask.name} 副本`,
  };
}

export function resetLocalMaskAdjustments(mask: LocalMask): LocalMask {
  return {
    ...mask,
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS },
  };
}

export function extractEditParams(layer: ImageLayer): CopiedEditParams {
  return {
    adjustments: { ...layer.adjustments },
    curves: layer.curves ? JSON.parse(JSON.stringify(layer.curves)) : undefined,
    hsl: layer.hsl ? JSON.parse(JSON.stringify(layer.hsl)) : undefined,
    colorGrading: cloneColorGrading(layer.colorGrading),
    pointColors: clonePointColors(layer.pointColors),
    geometry: cloneGeometry(layer.geometry),
    filter: { ...layer.filter },
    filmLab: layer.filmLab ? cloneFilmLabConfig(layer.filmLab) : createDefaultFilmLabConfig(),
  };
}

export function applyEditParamsToLayer(
  layer: ImageLayer,
  params: CopiedEditParams
): ImageLayer {
  return {
    ...layer,
    adjustments: { ...DEFAULT_ADJUSTMENTS, ...params.adjustments },
    curves: params.curves
      ? JSON.parse(JSON.stringify(params.curves))
      : JSON.parse(JSON.stringify(DEFAULT_CURVES)),
    hsl: params.hsl
      ? JSON.parse(JSON.stringify(params.hsl))
      : JSON.parse(JSON.stringify(DEFAULT_HSL)),
    colorGrading: cloneColorGrading(params.colorGrading),
    pointColors: clonePointColors(params.pointColors),
    geometry: cloneGeometry(params.geometry),
    filter: { ...params.filter },
    filmLab: params.filmLab
      ? cloneFilmLabConfig(params.filmLab)
      : createDefaultFilmLabConfig(),
  };
}

export function applyCanvasCrop(
  state: ProjectState,
  crop: CropRect,
  straightenAngle = 0
): ProjectState {
  const next = cloneProjectState(state);
  const newW = Math.max(16, Math.round(crop.width));
  const newH = Math.max(16, Math.round(crop.height));
  const cropCenterX = crop.x + newW / 2;
  const cropCenterY = crop.y + newH / 2;

  const rad = (straightenAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  next.layers = next.layers.map((layer) => {
    const dx = layer.transform.x - cropCenterX;
    const dy = layer.transform.y - cropCenterY;
    const rotX = dx * cos - dy * sin + newW / 2;
    const rotY = dx * sin + dy * cos + newH / 2;
    return {
      ...layer,
      transform: {
        ...layer.transform,
        x: rotX,
        y: rotY,
        rotation: layer.transform.rotation + straightenAngle,
      },
    };
  });

  next.project.width = newW;
  next.project.height = newH;
  next.project.updatedAt = Date.now();
  return next;
}

export function rotateProjectCanvas(
  state: ProjectState,
  angleDeg: number,
  expandCanvas = true
): ProjectState {
  const next = cloneProjectState(state);
  const oldW = next.project.width;
  const oldH = next.project.height;
  const bounds = expandCanvas
    ? computeRotatedCanvasBounds(oldW, oldH, angleDeg)
    : { width: oldW, height: oldH };

  const oldCx = oldW / 2;
  const oldCy = oldH / 2;
  const newCx = bounds.width / 2;
  const newCy = bounds.height / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  next.layers = next.layers.map((layer) => {
    const dx = layer.transform.x - oldCx;
    const dy = layer.transform.y - oldCy;
    return {
      ...layer,
      transform: {
        ...layer.transform,
        x: dx * cos - dy * sin + newCx,
        y: dx * sin + dy * cos + newCy,
        rotation: ((layer.transform.rotation + angleDeg) % 360 + 360) % 360,
      },
    };
  });

  next.project.width = bounds.width;
  next.project.height = bounds.height;
  next.project.updatedAt = Date.now();
  return next;
}

export function flipProjectCanvas(
  state: ProjectState,
  axis: 'horizontal' | 'vertical'
): ProjectState {
  const next = cloneProjectState(state);
  const cx = next.project.width / 2;
  const cy = next.project.height / 2;

  next.layers = next.layers.map((layer) => {
    const t = layer.transform;
    if (axis === 'horizontal') {
      return {
        ...layer,
        transform: {
          ...t,
          x: cx + (cx - t.x),
          rotation: -t.rotation,
          flipH: !t.flipH,
        },
      };
    }
    return {
      ...layer,
      transform: {
        ...t,
        y: cy + (cy - t.y),
        rotation: -t.rotation,
        flipV: !t.flipV,
      },
    };
  });

  next.project.updatedAt = Date.now();
  return next;
}

export function resizeProject(
  state: ProjectState,
  options: {
    mode: 'image' | 'canvas';
    width: number;
    height: number;
    dpi: number;
  }
): ProjectState {
  const next = cloneProjectState(state);
  const newW = clamp(Math.round(options.width), 16, 8192);
  const newH = clamp(Math.round(options.height), 16, 8192);
  const oldW = next.project.width;
  const oldH = next.project.height;

  if (options.mode === 'image') {
    const sx = newW / Math.max(1, oldW);
    const sy = newH / Math.max(1, oldH);
    next.layers = next.layers.map((layer) => {
      const updated: Layer = {
        ...layer,
        transform: {
          ...layer.transform,
          x: layer.transform.x * sx,
          y: layer.transform.y * sy,
          width: layer.transform.width * sx,
          height: layer.transform.height * sy,
        },
      };
      if (updated.type === 'text') {
        updated.fontSize = Math.max(8, Math.round(updated.fontSize * ((sx + sy) / 2)));
      }
      return updated;
    });
  } else {
    const offsetX = (newW - oldW) / 2;
    const offsetY = (newH - oldH) / 2;
    next.layers = next.layers.map((layer) => ({
      ...layer,
      transform: {
        ...layer.transform,
        x: layer.transform.x + offsetX,
        y: layer.transform.y + offsetY,
      },
    }));
  }

  next.project.width = newW;
  next.project.height = newH;
  next.project.dpi = clamp(Math.round(options.dpi), 72, 600);
  next.project.updatedAt = Date.now();
  return next;
}

export function reorderLayer(
  state: ProjectState,
  layerId: string,
  direction: 'up' | 'down'
): ProjectState {
  const next = cloneProjectState(state);
  const idx = next.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) return state;

  const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
  if (targetIdx < 0 || targetIdx >= next.layers.length) return state;

  const [item] = next.layers.splice(idx, 1);
  next.layers.splice(targetIdx, 0, item);
  next.project.updatedAt = Date.now();
  return next;
}

export function duplicateLayer(
  state: ProjectState,
  layerId: string
): { state: ProjectState; layerId: string | null } {
  const next = cloneProjectState(state);
  const idx = next.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) return { state, layerId: null };

  const copy = JSON.parse(JSON.stringify(next.layers[idx])) as Layer;
  copy.id = createId('layer');
  copy.name = `${copy.name} 副本`;
  copy.transform.x += 24;
  copy.transform.y += 24;
  next.layers.splice(idx + 1, 0, copy);
  next.project.updatedAt = Date.now();
  return { state: next, layerId: copy.id };
}

export function deleteLayer(state: ProjectState, layerId: string): ProjectState {
  const next = cloneProjectState(state);
  next.layers = next.layers.filter((l) => l.id !== layerId);
  next.project.updatedAt = Date.now();
  return next;
}

import { cloneEditState, computeEditDeltaSummary } from './historyManager';

export interface HistoryStack {
  entries: HistoryEntry[];
  index: number;
}

export const MAX_HISTORY_LENGTH = 50;

export function createInitialHistory(
  initialState: ProjectState,
  label = '打开照片'
): HistoryStack {
  const snap = cloneEditState(initialState);
  return {
    entries: [
      {
        id: createId('hist'),
        historyId: 1,
        actionType: 'open_image',
        label,
        timestamp: Date.now(),
        beforeState: snap,
        afterState: snap,
        snapshot: snap,
      },
    ],
    index: 0,
  };
}

export function pushHistoryEntry(
  history: HistoryStack,
  snapshot: ProjectState,
  label: string
): HistoryStack {
  const sliced = history.entries.slice(0, history.index + 1);
  const prev = sliced[sliced.length - 1];
  const beforeState = prev ? prev.afterState : cloneEditState(snapshot);
  const afterState = cloneEditState(snapshot);
  const nextHistoryId =
    sliced.reduce((maxId, e) => Math.max(maxId, e.historyId || 0), 0) + 1;
  const entry: HistoryEntry = {
    id: createId('hist'),
    historyId: nextHistoryId,
    actionType: 'generic',
    label,
    timestamp: Date.now(),
    beforeState,
    afterState,
    snapshot: afterState,
    deltaSummary: computeEditDeltaSummary(beforeState, afterState, 'generic'),
  };
  const nextEntries = [...sliced, entry];
  if (nextEntries.length > MAX_HISTORY_LENGTH) {
    nextEntries.shift();
  }
  return {
    entries: nextEntries,
    index: nextEntries.length - 1,
  };
}

export function createStackProject(options: {
  title: string;
  sourceAssets: AssetRecord[];
  resultAsset: {
    name: string;
    src: string;
    width: number;
    height: number;
    exif?: ExifMetadata;
  };
  stackMetadata: Omit<
    StackDocumentMetadata,
    'targetLayerId' | 'resultAssetId' | 'createdAt' | 'updatedAt'
  >;
}): { state: ProjectState; layerId: string; resultAssetId: string } {
  const resultAssetId = createId('stack_res');
  const layerId = createId('layer');
  const now = Date.now();

  const assetsMap: Record<string, AssetRecord> = {};
  for (const srcAsset of options.sourceAssets) {
    assetsMap[srcAsset.id] = srcAsset;
  }
  assetsMap[resultAssetId] = {
    id: resultAssetId,
    name: options.resultAsset.name,
    src: options.resultAsset.src,
    naturalWidth: options.resultAsset.width,
    naturalHeight: options.resultAsset.height,
    exif: options.resultAsset.exif,
  };

  const layer: ImageLayer = {
    id: layerId,
    type: 'image',
    name: options.title,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    assetId: resultAssetId,
    transform: {
      x: options.resultAsset.width / 2,
      y: options.resultAsset.height / 2,
      width: options.resultAsset.width,
      height: options.resultAsset.height,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
    },
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
    hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
    masks: [],
    geometry: cloneGeometry(),
    retouchStrokes: [],
    rating: 0,
    filter: { presetId: null, intensity: 100 },
    filmLab: createDefaultFilmLabConfig(),
  };

  const stackDocument: StackDocumentMetadata = {
    ...JSON.parse(JSON.stringify(options.stackMetadata)),
    targetLayerId: layerId,
    resultAssetId,
    createdAt: now,
    updatedAt: now,
  };

  const state: ProjectState = {
    project: {
      version: '1.1',
      id: createId('proj'),
      name: options.title,
      width: options.resultAsset.width,
      height: options.resultAsset.height,
      dpi: 72,
      background: 'transparent',
      updatedAt: now,
    },
    layers: [layer],
    assets: assetsMap,
    stackDocument,
  };

  return { state, layerId, resultAssetId };
}

export function updateStackProject(
  state: ProjectState,
  options: {
    title?: string;
    additionalAssets?: AssetRecord[];
    resultAsset: {
      name: string;
      src: string;
      width: number;
      height: number;
      exif?: ExifMetadata;
    };
    stackMetadata: Omit<
      StackDocumentMetadata,
      'targetLayerId' | 'resultAssetId' | 'createdAt' | 'updatedAt'
    >;
  }
): { state: ProjectState; layerId: string; resultAssetId: string } {
  const next = cloneProjectState(state);
  const now = Date.now();
  const resultAssetId = createId('stack_res');

  const mergedAssets: Record<string, AssetRecord> = { ...state.assets };
  if (options.additionalAssets) {
    for (const a of options.additionalAssets) {
      mergedAssets[a.id] = a;
    }
  }
  mergedAssets[resultAssetId] = {
    id: resultAssetId,
    name: options.resultAsset.name,
    src: options.resultAsset.src,
    naturalWidth: options.resultAsset.width,
    naturalHeight: options.resultAsset.height,
    exif: options.resultAsset.exif,
  };
  next.assets = mergedAssets;

  const targetId =
    next.stackDocument?.targetLayerId ??
    next.layers.find((l) => l.type === 'image')?.id ??
    createId('layer');

  let foundLayer = false;
  next.layers = next.layers.map((layer) => {
    if (layer.id === targetId && layer.type === 'image') {
      foundLayer = true;
      return {
        ...layer,
        assetId: resultAssetId,
        name: options.title || layer.name,
        transform: {
          ...layer.transform,
          x: options.resultAsset.width / 2,
          y: options.resultAsset.height / 2,
          width: options.resultAsset.width,
          height: options.resultAsset.height,
        },
      };
    }
    return layer;
  });

  if (!foundLayer) {
    next.layers.unshift({
      id: targetId,
      type: 'image',
      name: options.title || '堆栈合成结果',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      assetId: resultAssetId,
      transform: {
        x: options.resultAsset.width / 2,
        y: options.resultAsset.height / 2,
        width: options.resultAsset.width,
        height: options.resultAsset.height,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        flipH: false,
        flipV: false,
      },
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      curves: JSON.parse(JSON.stringify(DEFAULT_CURVES)),
      hsl: JSON.parse(JSON.stringify(DEFAULT_HSL)),
      masks: [],
      geometry: cloneGeometry(),
      retouchStrokes: [],
      rating: 0,
      filter: { presetId: null, intensity: 100 },
      filmLab: createDefaultFilmLabConfig(),
    });
  }

  if (options.title) {
    next.project.name = options.title;
  }
  next.project.width = options.resultAsset.width;
  next.project.height = options.resultAsset.height;
  next.project.updatedAt = now;

  next.stackDocument = {
    ...JSON.parse(JSON.stringify(options.stackMetadata)),
    targetLayerId: targetId,
    resultAssetId,
    createdAt: next.stackDocument?.createdAt ?? now,
    updatedAt: now,
  };

  return { state: next, layerId: targetId, resultAssetId };
}
