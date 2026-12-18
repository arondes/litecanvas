import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crop,
  Eye,
  FolderPlus,
  Layers,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  analyzeImageSequence,
  computeCommonCropRegion,
  computeSourceRowRangeForRefRoi,
  scaleCropRect,
  scaleInverseMatrixBetweenSizes,
  type StackPixelFrame,
} from '../engine/stackRegistration';
import {
  assertStackMemoryBudget,
  assertStackOutputMemoryBudget,
  cropRgbaRegion,
  DEFAULT_BLEND_PARAMS,
  DEFAULT_DENOISE_PARAMS,
  DEFAULT_FOCUS_PARAMS,
  DEFAULT_HDR_PARAMS,
  fuseStackTiled,
  renderAlignmentOverlayPreview,
  type AlignedFrameBuffer,
  type StackFusionOutput,
  type StackTileParams,
} from '../engine/stackFusion';
import { loadLocalImageFile } from '../utils/exif';
import { getRegisteredRawThumbnail, isRawBitmapUri } from '../utils/rawBitmapCache';
import {
  BUILTIN_STACK_SETS,
  decodeAssetWithFullDims,
  openStackImageSourceHandle,
  rgbaToDataUrl,
  rgbaToStackResultSrc,
} from '../utils/stackSamples';
import { stackWorkerClient } from '../utils/stackWorkerClient';
import type {
  AssetRecord,
  CropRect,
  DenoiseFusionParams,
  ExifMetadata,
  FocusFusionParams,
  HdrFusionParams,
  PixelBlendParams,
  StackCropMode,
  StackDocumentMetadata,
  StackFeatureDetector,
  StackMode,
  StackSequenceAnalysis,
  StackSourceFrameMeta,
  StackTransformModel,
} from '../types/editor';

export interface StackStudioInputFrame {
  assetId: string;
  name: string;
  src: string;
  width: number;
  height: number;
  exif?: ExifMetadata;
  pixelFrame?: StackPixelFrame;
}

export interface StackStudioConfirmPayload {
  mode: StackMode;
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
}

interface StackStudioModalProps {
  initialFrames: StackStudioInputFrame[];
  initialStackDoc?: StackDocumentMetadata;
  initialMode?: StackMode;
  onClose: () => void;
  onConfirm: (payload: StackStudioConfirmPayload) => void;
}

type PreviewViewMode =
  | 'result'
  | 'reference'
  | 'alignment'
  | 'focus_source'
  | 'sharpness_map'
  | 'ghost_map';

interface LoadedSequenceItem {
  assetId: string;
  name: string;
  src: string;
  thumbSrc: string;
  fullWidth: number;
  fullHeight: number;
  exif?: ExifMetadata;
  pixelFrame: StackPixelFrame;
}

const MODE_LABELS: Array<{ id: StackMode; label: string; hint: string }> = [
  { id: 'focus', label: '景深合成', hint: '多焦点微观清晰融合' },
  { id: 'hdr', label: 'HDR 曝光融合', hint: '高光阴影动态范围扩展' },
  { id: 'denoise', label: '降噪堆栈', hint: '多帧统计抑制高感噪点' },
  { id: 'blend', label: '像素叠加', hint: '星轨最大值 / 光绘平均' },
];

export const StackStudioModal: React.FC<StackStudioModalProps> = ({
  initialFrames,
  initialStackDoc,
  initialMode,
  onClose,
  onConfirm,
}) => {
  const [items, setItems] = useState<LoadedSequenceItem[]>([]);
  const [isLoadingFrames, setIsLoadingFrames] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isConfirmingFullRes, setIsConfirmingFullRes] = useState<boolean>(false);
  const [confirmProgressPct, setConfirmProgressPct] = useState<number>(0);
  const [processError, setProcessError] = useState<string | null>(null);

  // Configuration state
  const [mode, setMode] = useState<StackMode>(
    initialStackDoc?.mode ?? initialMode ?? 'focus'
  );
  const [autoAlign, setAutoAlign] = useState<boolean>(
    initialStackDoc?.autoAlign ?? true
  );
  const [detector, setDetector] = useState<StackFeatureDetector>(
    initialStackDoc?.detector ?? 'orb'
  );
  const [transformModel, setTransformModel] = useState<StackTransformModel>(
    initialStackDoc?.transformModel ?? 'auto'
  );
  const [eccRefine, setEccRefine] = useState<boolean>(
    initialStackDoc?.eccRefine ?? true
  );
  const [cropMode, setCropMode] = useState<StackCropMode>(
    initialStackDoc?.cropMode ?? 'auto_common'
  );

  // Per-mode fusion parameters
  const [focusParams, setFocusParams] = useState<FocusFusionParams>(
    initialStackDoc?.focusParams ?? { ...DEFAULT_FOCUS_PARAMS }
  );
  const [hdrParams, setHdrParams] = useState<HdrFusionParams>(
    initialStackDoc?.hdrParams ?? { ...DEFAULT_HDR_PARAMS }
  );
  const [denoiseParams, setDenoiseParams] = useState<DenoiseFusionParams>(
    initialStackDoc?.denoiseParams ?? { ...DEFAULT_DENOISE_PARAMS }
  );
  const [blendParams, setBlendParams] = useState<PixelBlendParams>(
    initialStackDoc?.blendParams ?? { ...DEFAULT_BLEND_PARAMS }
  );

  // Alignment & selection state
  const [referenceAssetId, setReferenceAssetId] = useState<string>(
    initialStackDoc?.referenceAssetId ?? ''
  );
  const [excludedIds, setExcludedIds] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    if (initialStackDoc) {
      initialStackDoc.sourceFrames.forEach((f) => {
        if (!f.included) map[f.assetId] = true;
      });
    }
    return map;
  });

  const [sequenceAnalysis, setSequenceAnalysis] =
    useState<StackSequenceAnalysis | null>(
      initialStackDoc?.sequenceAnalysis ?? null
    );
  const [frameMetas, setFrameMetas] = useState<StackSourceFrameMeta[]>(
    initialStackDoc?.sourceFrames ?? []
  );
  const [warpedBuffers, setWarpedBuffers] = useState<
    Array<{ rgba: Uint8ClampedArray; validMask: Uint8Array }>
  >([]);
  const [autoCropRect, setAutoCropRect] = useState<CropRect>({
    x: 0,
    y: 0,
    width: 480,
    height: 320,
  });
  const [manualCropRect, setManualCropRect] = useState<CropRect>(
    initialStackDoc?.cropRect ?? { x: 0, y: 0, width: 480, height: 320 }
  );

  // Fusion outputs & preview URLs
  const [fusionOutput, setFusionOutput] = useState<StackFusionOutput | null>(
    null
  );
  const [resultDataUrl, setResultDataUrl] = useState<string>('');
  const [refDataUrl, setRefDataUrl] = useState<string>('');
  const [alignOverlayUrl, setAlignOverlayUrl] = useState<string>('');
  const [focusSourceUrl, setFocusSourceUrl] = useState<string>('');
  const [sharpnessMapUrl, setSharpnessMapUrl] = useState<string>('');
  const [ghostMapUrl, setGhostMapUrl] = useState<string>('');
  const [elapsedMs, setElapsedMs] = useState<number>(0);

  // Preview UI controls
  const [viewMode, setViewMode] = useState<PreviewViewMode>('result');
  const [splitCompare, setSplitCompare] = useState<boolean>(false);
  const [splitPos, setSplitPos] = useState<number>(0.5);
  const [alignInspectIdx, setAlignInspectIdx] = useState<number>(0);
  const [showCropGuide, setShowCropGuide] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);
  const draggingSplitRef = useRef<boolean>(false);
  const alignAbortRef = useRef<AbortController | null>(null);
  const alignGenRef = useRef<number>(0);
  const fusionAbortRef = useRef<AbortController | null>(null);
  const fusionGenRef = useRef<number>(0);
  const confirmAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      alignAbortRef.current?.abort();
      fusionAbortRef.current?.abort();
      confirmAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        confirmAbortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Hydrate initial frames into proxy pixel buffers (while preserving original full dims/src)
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      setIsLoadingFrames(true);
      setProcessError(null);
      try {
        const sourceList: StackStudioInputFrame[] =
          initialFrames.length > 0
            ? initialFrames
            : BUILTIN_STACK_SETS[0].buildFrames().map((pf) => ({
                assetId: pf.assetId,
                name: pf.name,
                src: rgbaToDataUrl(pf.rgba, pf.width, pf.height),
                width: pf.width,
                height: pf.height,
                exif: pf.exif,
                pixelFrame: pf,
              }));

        // Upfront memory check before proxy decode & output allocation (LC-12)
        const activeMode = initialStackDoc?.mode ?? initialMode ?? 'focus';
        const refEst = sourceList[0];
        if (refEst) {
          assertStackMemoryBudget(720, 720, sourceList.length, activeMode);
          assertStackOutputMemoryBudget(refEst.width || 640, refEst.height || 480);
        }

        const loaded: LoadedSequenceItem[] = [];
        for (const f of sourceList) {
          if (f.pixelFrame) {
            const thumbSrc =
              f.src && isRawBitmapUri(f.src)
                ? getRegisteredRawThumbnail(f.src) || rgbaToDataUrl(f.pixelFrame.rgba, f.pixelFrame.width, f.pixelFrame.height)
                : f.src || rgbaToDataUrl(f.pixelFrame.rgba, f.pixelFrame.width, f.pixelFrame.height);
            loaded.push({
              assetId: f.assetId,
              name: f.name,
              src: f.src || thumbSrc,
              thumbSrc,
              fullWidth: f.width || f.pixelFrame.width,
              fullHeight: f.height || f.pixelFrame.height,
              exif: f.exif,
              pixelFrame: f.pixelFrame,
            });
          } else {
            const decoded = await decodeAssetWithFullDims(
              f.assetId,
              f.name,
              f.src,
              f.exif,
              720
            );
            const rawThumb =
              f.src && isRawBitmapUri(f.src)
                ? getRegisteredRawThumbnail(f.src) || rgbaToDataUrl(decoded.frame.rgba, decoded.frame.width, decoded.frame.height)
                : f.src;
            loaded.push({
              assetId: f.assetId,
              name: f.name,
              src: f.src || rawThumb,
              thumbSrc: rawThumb,
              fullWidth: f.width > 0 ? f.width : decoded.fullWidth,
              fullHeight: f.height > 0 ? f.height : decoded.fullHeight,
              exif: f.exif,
              pixelFrame: decoded.frame,
            });
          }
        }
        if (cancelled) return;

        const { analysis } = analyzeImageSequence(
          loaded.map((l) => l.pixelFrame),
          initialStackDoc?.mode ?? initialMode
        );
        setItems(loaded);
        setSequenceAnalysis(analysis);

        const preferredRef =
          initialStackDoc?.referenceAssetId &&
          loaded.some((l) => l.assetId === initialStackDoc.referenceAssetId)
            ? initialStackDoc.referenceAssetId
            : loaded[analysis.recommendedReferenceIndex]?.assetId ??
              loaded[0]?.assetId ??
              '';
        setReferenceAssetId(preferredRef);

        if (!initialStackDoc && !initialMode) {
          setMode(analysis.recommendedMode);
        }
      } catch (err) {
        if (!cancelled) {
          setProcessError(
            err instanceof Error ? err.message : '导入堆栈图片序列失败'
          );
        }
      } finally {
        if (!cancelled) setIsLoadingFrames(false);
      }
    };
    hydrate();
    return () => {
      cancelled = true;
    };
  }, [initialFrames, initialStackDoc, initialMode]);

  // Run registration in Web Worker when items / reference / alignment options change (LC-11, LC-12)
  const runAlignment = useCallback(
    async (
      seqItems: LoadedSequenceItem[],
      refId: string,
      opts: {
        autoAlign: boolean;
        detector: StackFeatureDetector;
        transformModel: StackTransformModel;
        eccRefine: boolean;
      },
      customExcluded: Record<string, boolean>
    ) => {
      if (seqItems.length === 0) return;
      alignAbortRef.current?.abort();
      const ctrl = new AbortController();
      alignAbortRef.current = ctrl;
      const gen = ++alignGenRef.current;

      setIsProcessing(true);
      setProcessError(null);

      try {
        const refIdx = Math.max(
          0,
          seqItems.findIndex((item) => item.assetId === refId)
        );
        const refFrame = seqItems[refIdx].pixelFrame;
        assertStackMemoryBudget(refFrame.width, refFrame.height, seqItems.length, mode);

        const pixelFrames = seqItems.map((i) => i.pixelFrame);
        const { analysis } = analyzeImageSequence(pixelFrames, mode);
        if (gen !== alignGenRef.current || ctrl.signal.aborted) return;
        setSequenceAnalysis(analysis);

        const aligned = await stackWorkerClient.alignSequence(
          pixelFrames,
          refIdx,
          opts,
          ctrl.signal
        );
        if (gen !== alignGenRef.current || ctrl.signal.aborted) return;

        // Apply user exclusion overrides cleanly without discarding failure reasons
        const mergedMetas = aligned.metas.map((m, idx) => {
          if (idx === refIdx) return { ...m, included: true };
          if (customExcluded[m.assetId] !== undefined) {
            return { ...m, included: !customExcluded[m.assetId] };
          }
          return m;
        });

        const activeMasks = aligned.warpedFrames
          .filter((_, idx) => mergedMetas[idx]?.included)
          .map((w) => w.validMask);
        const common = computeCommonCropRegion(
          activeMasks,
          refFrame.width,
          refFrame.height
        );

        setFrameMetas(mergedMetas);
        setWarpedBuffers(aligned.warpedFrames);
        setAutoCropRect(common);
        setManualCropRect(common);
        setRefDataUrl(rgbaToDataUrl(refFrame.rgba, refFrame.width, refFrame.height));

        const firstNonRef = mergedMetas.findIndex((_, idx) => idx !== refIdx);
        setAlignInspectIdx(firstNonRef >= 0 ? firstNonRef : 0);
      } catch (err) {
        if (ctrl.signal.aborted || gen !== alignGenRef.current) return;
        setProcessError(
          err instanceof Error ? err.message : '自动对齐计算出现异常'
        );
      } finally {
        if (gen === alignGenRef.current) {
          setIsProcessing(false);
        }
      }
    },
    [mode]
  );

  // Trigger alignment automatically after initial load or alignment option updates
  useEffect(() => {
    if (isLoadingFrames || items.length === 0) return;
    const t = setTimeout(() => {
      runAlignment(
        items,
        referenceAssetId,
        { autoAlign, detector, transformModel, eccRefine },
        excludedIds
      );
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isLoadingFrames,
    items,
    referenceAssetId,
    autoAlign,
    detector,
    transformModel,
    eccRefine,
  ]);

  const refIdx = useMemo(() => {
    const idx = items.findIndex((i) => i.assetId === referenceAssetId);
    return idx >= 0 ? idx : 0;
  }, [items, referenceAssetId]);

  const activeCropRect: CropRect = useMemo(() => {
    const refF = items[refIdx]?.pixelFrame;
    if (!refF) return autoCropRect;
    if (cropMode === 'max_bounds') {
      return { x: 0, y: 0, width: refF.width, height: refF.height };
    }
    if (cropMode === 'manual') {
      const x = Math.max(0, Math.min(refF.width - 16, Math.round(manualCropRect.x)));
      const y = Math.max(0, Math.min(refF.height - 16, Math.round(manualCropRect.y)));
      const width = Math.max(16, Math.min(refF.width - x, Math.round(manualCropRect.width)));
      const height = Math.max(16, Math.min(refF.height - y, Math.round(manualCropRect.height)));
      return { x, y, width, height };
    }
    return autoCropRect;
  }, [items, refIdx, cropMode, manualCropRect, autoCropRect]);

  // Run proxy fusion pipeline in Web Worker whenever warpedBuffers, inclusion, crop, mode, or params change (LC-11)
  const runFusion = useCallback(async () => {
    if (
      items.length === 0 ||
      warpedBuffers.length !== items.length ||
      frameMetas.length !== items.length
    ) {
      return;
    }
    const refF = items[refIdx]?.pixelFrame;
    if (!refF) return;
    const expectedLen = refF.width * refF.height * 4;
    if (warpedBuffers.some((b) => b.rgba.length !== expectedLen)) {
      return;
    }

    fusionAbortRef.current?.abort();
    const ctrl = new AbortController();
    fusionAbortRef.current = ctrl;
    const gen = ++fusionGenRef.current;

    const t0 = performance.now();
    const activeFrames: AlignedFrameBuffer[] = [];
    let mappedRefIdx = 0;

    items.forEach((item, idx) => {
      const meta = frameMetas[idx];
      const included = meta ? meta.included : true;
      if (!included) return;
      if (idx === refIdx) mappedRefIdx = activeFrames.length;
      activeFrames.push({
        assetId: item.assetId,
        name: item.name,
        rgba: warpedBuffers[idx].rgba,
        validMask: warpedBuffers[idx].validMask,
        evEstimate: meta?.evEstimate ?? 0,
      });
    });

    if (activeFrames.length === 0) {
      activeFrames.push({
        assetId: refF.assetId,
        name: refF.name,
        rgba: refF.rgba,
        validMask: new Uint8Array(refF.width * refF.height).fill(1),
        evEstimate: 0,
      });
      mappedRefIdx = 0;
    }

    let rawOutput: StackFusionOutput;
    try {
      assertStackMemoryBudget(refF.width, refF.height, activeFrames.length, mode);
      const tileParams: StackTileParams = {
        mode,
        focusParams,
        hdrParams,
        denoiseParams,
        blendParams,
      };
      rawOutput = await stackWorkerClient.fuseTile(
        activeFrames,
        refF.width,
        refF.height,
        mappedRefIdx,
        tileParams,
        ctrl.signal
      );
      if (gen !== fusionGenRef.current || ctrl.signal.aborted) return;
      setProcessError(null);
    } catch (err) {
      if (ctrl.signal.aborted || gen !== fusionGenRef.current) return;
      setProcessError(err instanceof Error ? err.message : '堆栈合成计算超出资源限制');
      return;
    }

    const croppedMain = cropRgbaRegion(
      rawOutput.rgba,
      refF.width,
      refF.height,
      activeCropRect
    );
    const croppedRef = cropRgbaRegion(
      refF.rgba,
      refF.width,
      refF.height,
      activeCropRect
    );

    setResultDataUrl(
      rgbaToDataUrl(croppedMain.rgba, croppedMain.width, croppedMain.height)
    );
    setRefDataUrl(
      rgbaToDataUrl(croppedRef.rgba, croppedRef.width, croppedRef.height)
    );

    if (rawOutput.focusSourceMapRgba) {
      const c = cropRgbaRegion(
        rawOutput.focusSourceMapRgba,
        refF.width,
        refF.height,
        activeCropRect
      );
      setFocusSourceUrl(rgbaToDataUrl(c.rgba, c.width, c.height));
    } else {
      setFocusSourceUrl('');
    }

    if (rawOutput.sharpnessMapRgba) {
      const c = cropRgbaRegion(
        rawOutput.sharpnessMapRgba,
        refF.width,
        refF.height,
        activeCropRect
      );
      setSharpnessMapUrl(rgbaToDataUrl(c.rgba, c.width, c.height));
    } else {
      setSharpnessMapUrl('');
    }

    if (rawOutput.ghostMaskRgba) {
      const c = cropRgbaRegion(
        rawOutput.ghostMaskRgba,
        refF.width,
        refF.height,
        activeCropRect
      );
      setGhostMapUrl(rgbaToDataUrl(c.rgba, c.width, c.height));
    } else {
      setGhostMapUrl('');
    }

    // Alignment overlay check (Reference vs inspected warped frame)
    const inspectBuf = warpedBuffers[alignInspectIdx] ?? warpedBuffers[refIdx];
    const overlayRgba = renderAlignmentOverlayPreview(
      refF.rgba,
      inspectBuf.rgba,
      inspectBuf.validMask,
      refF.width,
      refF.height
    );
    setAlignOverlayUrl(rgbaToDataUrl(overlayRgba, refF.width, refF.height));

    setFusionOutput({
      ...rawOutput,
      rgba: croppedMain.rgba,
      width: croppedMain.width,
      height: croppedMain.height,
    });
    setElapsedMs(Math.round(performance.now() - t0));
  }, [
    items,
    warpedBuffers,
    refIdx,
    frameMetas,
    mode,
    focusParams,
    hdrParams,
    denoiseParams,
    blendParams,
    activeCropRect,
    alignInspectIdx,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runFusion();
    }, 35);
    return () => clearTimeout(timer);
  }, [runFusion]);

  // Toggle frame inclusion & update common crop cleanly
  const handleToggleInclude = (assetId: string) => {
    if (assetId === referenceAssetId) return;
    const nextExcluded = { ...excludedIds };
    const currentlyIncluded =
      frameMetas.find((m) => m.assetId === assetId)?.included ?? true;
    nextExcluded[assetId] = currentlyIncluded;
    setExcludedIds(nextExcluded);

    const nextMetas = frameMetas.map((m) =>
      m.assetId === assetId ? { ...m, included: !currentlyIncluded } : m
    );
    setFrameMetas(nextMetas);

    const refF = items[refIdx]?.pixelFrame;
    if (refF && warpedBuffers.length === items.length) {
      const activeMasks = warpedBuffers
        .filter((_, idx) => nextMetas[idx]?.included)
        .map((w) => w.validMask);
      const common = computeCommonCropRegion(
        activeMasks,
        refF.width,
        refF.height
      );
      setAutoCropRect(common);
      if (cropMode === 'auto_common') setManualCropRect(common);
    }
  };

  // Switch reference frame & re-run alignment
  const handleSelectReference = (assetId: string) => {
    setReferenceAssetId(assetId);
    setExcludedIds((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  };

  // Load built-in traditional CV demo sequence
  const handleLoadSampleSet = (setId: string) => {
    const found = BUILTIN_STACK_SETS.find((s) => s.id === setId);
    if (!found) return;
    setIsLoadingFrames(true);
    setWarpedBuffers([]);
    setFrameMetas([]);
    setResultDataUrl('');
    setRefDataUrl('');
    setAlignOverlayUrl('');
    setFocusSourceUrl('');
    setSharpnessMapUrl('');
    setGhostMapUrl('');
    const frames = found.buildFrames();
    const loaded: LoadedSequenceItem[] = frames.map((pf) => {
      const url = rgbaToDataUrl(pf.rgba, pf.width, pf.height);
      return {
        assetId: pf.assetId,
        name: pf.name,
        src: url,
        thumbSrc: url,
        fullWidth: pf.width,
        fullHeight: pf.height,
        exif: pf.exif,
        pixelFrame: pf,
      };
    });
    const { analysis } = analyzeImageSequence(frames, found.recommendedMode);
    setExcludedIds({});
    setItems(loaded);
    setMode(found.recommendedMode);
    setSequenceAnalysis(analysis);
    setReferenceAssetId(
      loaded[analysis.recommendedReferenceIndex]?.assetId ?? loaded[0].assetId
    );
    setViewMode('result');
    setIsLoadingFrames(false);
  };

  // Import additional local files into sequence
  const handleAddLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setIsLoadingFrames(true);
    setProcessError(null);
    try {
      assertStackMemoryBudget(720, 720, items.length + files.length, mode);
      const added: LoadedSequenceItem[] = [];
      for (const file of files) {
        const loaded = await loadLocalImageFile(file);
        const id = `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const decoded = await decodeAssetWithFullDims(
          id,
          loaded.name,
          loaded.dataUrl,
          loaded.exif,
          720
        );
        const thumbSrc = isRawBitmapUri(loaded.dataUrl)
          ? getRegisteredRawThumbnail(loaded.dataUrl) || rgbaToDataUrl(decoded.frame.rgba, decoded.frame.width, decoded.frame.height)
          : loaded.dataUrl;
        added.push({
          assetId: id,
          name: loaded.name,
          src: loaded.dataUrl,
          thumbSrc,
          fullWidth: decoded.fullWidth,
          fullHeight: decoded.fullHeight,
          exif: loaded.exif,
          pixelFrame: decoded.frame,
        });
      }
      const nextItems = [...items, ...added];
      setItems(nextItems);
      if (!referenceAssetId && nextItems[0]) {
        setReferenceAssetId(nextItems[0].assetId);
      }
    } catch (err) {
      setProcessError(
        err instanceof Error ? err.message : '导入本地照片失败'
      );
    } finally {
      setIsLoadingFrames(false);
    }
  };

  const handleRemoveFrame = (assetId: string) => {
    if (items.length <= 2) return;
    const next = items.filter((i) => i.assetId !== assetId);
    setItems(next);
    if (assetId === referenceAssetId && next[0]) {
      setReferenceAssetId(next[0].assetId);
    }
  };

  // Switch stack mode (keep viewMode valid)
  const handleChangeMode = (nextMode: StackMode) => {
    setMode(nextMode);
    if (
      (viewMode === 'focus_source' || viewMode === 'sharpness_map') &&
      nextMode !== 'focus'
    ) {
      setViewMode('result');
    }
    if (viewMode === 'ghost_map' && nextMode !== 'hdr') {
      setViewMode('result');
    }
  };

  // Confirm & bake full-resolution StackDocument into LiteCanvas (LC-10)
  const handleConfirm = async () => {
    if (!fusionOutput || !resultDataUrl || items.length === 0 || isConfirmingFullRes) return;
    const refItem = items[refIdx] ?? items[0];
    const modeTitle =
      MODE_LABELS.find((m) => m.id === mode)?.label ?? '图像堆栈';
    const cleanRefName = refItem.name.replace(/\.[^.]+$/, '');

    confirmAbortRef.current?.abort();
    const ctrl = new AbortController();
    confirmAbortRef.current = ctrl;

    setIsConfirmingFullRes(true);
    setConfirmProgressPct(2);
    setProcessError(null);

    try {
      const refProxyW = refItem.pixelFrame.width;
      const refProxyH = refItem.pixelFrame.height;

      const activeEntries = items
        .map((it, idx) => ({
          item: it,
          meta: frameMetas[idx],
          origIdx: idx,
        }))
        .filter((e) => (e.meta ? e.meta.included : true));
      if (activeEntries.length === 0) {
        activeEntries.push({
          item: refItem,
          meta: frameMetas[refIdx],
          origIdx: refIdx,
        });
      }

      const mappedRefIdx = Math.max(
        0,
        activeEntries.findIndex((e) => e.item.assetId === refItem.assetId)
      );

      const needsFullResPass =
        refItem.fullWidth > refProxyW ||
        refItem.fullHeight > refProxyH ||
        activeEntries.some((e) => e.item.fullWidth > e.item.pixelFrame.width);

      let finalRgba: Uint8ClampedArray;
      let finalW: number;
      let finalH: number;
      let fullCropRect: CropRect;
      let scaledMetas: StackSourceFrameMeta[];
      let finalExif: ExifMetadata;

      if (!needsFullResPass) {
        finalRgba = fusionOutput.rgba;
        finalW = fusionOutput.width;
        finalH = fusionOutput.height;
        fullCropRect = { ...activeCropRect };
        scaledMetas = frameMetas.map((m) => ({
          ...m,
          inverseMatrix: [...m.inverseMatrix] as StackSourceFrameMeta['inverseMatrix'],
        }));
      } else {
        // Open lightweight full-res image/bitmap handles and compute scaled transforms
        const handles = await Promise.all(
          items.map((it) => openStackImageSourceHandle(it.name, it.src, it.pixelFrame))
        );
        if (ctrl.signal.aborted) return;

        const refHandle = handles[refIdx] ?? handles[0];
        const fullRefW = refHandle.width;
        const fullRefH = refHandle.height;

        fullCropRect = scaleCropRect(
          activeCropRect,
          refProxyW,
          refProxyH,
          fullRefW,
          fullRefH
        );

        assertStackOutputMemoryBudget(fullCropRect.width, fullCropRect.height);

        scaledMetas = frameMetas.map((m, idx) => {
          const item = items[idx];
          const h = handles[idx];
          if (!item || !h) return m;
          const fullInv =
            idx === refIdx
              ? ([1, 0, 0, 0, 1, 0, 0, 0, 1] as StackSourceFrameMeta['inverseMatrix'])
              : scaleInverseMatrixBetweenSizes(
                  m.inverseMatrix,
                  refProxyW,
                  refProxyH,
                  fullRefW,
                  fullRefH,
                  item.pixelFrame.width,
                  item.pixelFrame.height,
                  h.width,
                  h.height
                );
          return {
            ...m,
            width: h.width,
            height: h.height,
            inverseMatrix: fullInv,
          };
        });

        const tileParams: StackTileParams = {
          mode,
          focusParams,
          hdrParams,
          denoiseParams,
          blendParams,
        };

        const tiledOut = await fuseStackTiled({
          fullWidth: fullRefW,
          fullHeight: fullRefH,
          cropRect: fullCropRect,
          frameCount: activeEntries.length,
          referenceIndex: mappedRefIdx,
          params: tileParams,
          processTile: async (extX, extY, extW, extH) => {
            if (ctrl.signal.aborted) {
              throw new Error('已取消全分辨率堆栈合成');
            }
            const strips = activeEntries.map((entry) => {
              const handle = handles[entry.origIdx];
              const meta = scaledMetas[entry.origIdx];
              const inv = meta?.inverseMatrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
              const range = computeSourceRowRangeForRefRoi(
                inv,
                extX,
                extY,
                extW,
                extH,
                handle.width,
                handle.height,
                3
              );
              const stripRgba = handle.readStripRgba(range.srcY, range.srcH);
              return {
                assetId: entry.item.assetId,
                name: entry.item.name,
                evEstimate: meta?.evEstimate ?? 0,
                srcRgba: stripRgba,
                srcW: handle.width,
                srcStripStartY: range.srcY,
                srcStripH: range.srcH,
                srcTotalH: handle.height,
                invMatrix: inv,
              };
            });
            return stackWorkerClient.warpAndFuseTile(
              strips,
              extX,
              extY,
              extW,
              extH,
              mappedRefIdx,
              tileParams,
              ctrl.signal
            );
          },
          onProgress: (frac) => {
            setConfirmProgressPct(Math.max(5, Math.min(96, Math.round(frac * 92))));
          },
        });

        if (ctrl.signal.aborted) return;
        finalRgba = tiledOut.rgba;
        finalW = tiledOut.width;
        finalH = tiledOut.height;
      }

      setConfirmProgressPct(98);
      const { src: bakedSrc } = await rgbaToStackResultSrc(finalRgba, finalW, finalH);
      if (ctrl.signal.aborted) return;

      const sourceAssets: AssetRecord[] = items.map((it) => ({
        id: it.assetId,
        name: it.name,
        src: it.src,
        naturalWidth: it.fullWidth,
        naturalHeight: it.fullHeight,
        exif: it.exif,
      }));

      finalExif = {
        fileName: `${cleanRefName}_${mode}_stack.png`,
        fileFormat: 'PNG (Stack)',
        width: finalW,
        height: finalH,
        bitDepth: 8,
        cameraModel: refItem.exif?.cameraModel,
        lensModel: refItem.exif?.lensModel,
        focalLength: refItem.exif?.focalLength,
      };

      onConfirm({
        mode,
        title: `${modeTitle} · ${cleanRefName}`,
        sourceAssets,
        resultAsset: {
          name: `${cleanRefName}_${mode}_stack.png`,
          src: bakedSrc,
          width: finalW,
          height: finalH,
          exif: finalExif,
        },
        stackMetadata: {
          version: '1.0',
          mode,
          referenceAssetId: refItem.assetId,
          autoAlign,
          detector,
          transformModel,
          eccRefine,
          cropMode,
          cropRect: fullCropRect,
          sourceFrames: scaledMetas,
          focusParams,
          hdrParams,
          denoiseParams,
          blendParams,
          sequenceAnalysis: sequenceAnalysis ?? {
            frameCount: items.length,
            recommendedReferenceIndex: refIdx,
            sizeConsistent: true,
            hasExposureSpread: false,
            evRange: 0,
            hasMotionRisk: false,
            recommendedMode: mode,
            warnings: [],
          },
        },
      });
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setProcessError(
          err instanceof Error ? err.message : '全分辨率堆栈合成失败'
        );
      }
    } finally {
      setIsConfirmingFullRes(false);
      setConfirmProgressPct(0);
    }
  };

  // Drag handler for split compare divider
  const updateSplitFromPointer = (clientX: number) => {
    const el = previewBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    setSplitPos(Math.max(0.05, Math.min(0.95, ratio)));
  };

  const activePreviewUrl =
    viewMode === 'reference'
      ? refDataUrl
      : viewMode === 'alignment'
        ? alignOverlayUrl
        : viewMode === 'focus_source'
          ? focusSourceUrl || resultDataUrl
          : viewMode === 'sharpness_map'
            ? sharpnessMapUrl || resultDataUrl
            : viewMode === 'ghost_map'
              ? ghostMapUrl || resultDataUrl
              : resultDataUrl;

  const failedFrames = frameMetas.filter((m) => !m.alignment.success);
  const includedCount = frameMetas.filter((m) => m.included).length;
  const refFullW = items[refIdx]?.pixelFrame.width ?? 1;
  const refFullH = items[refIdx]?.pixelFrame.height ?? 1;
  const cropAreaPct = Math.round(
    ((activeCropRect.width * activeCropRect.height) /
      Math.max(1, refFullW * refFullH)) *
      100
  );

  // Force re-warping preview check if user manually triggers align
  const handleManualRealign = () => {
    void runAlignment(
      items,
      referenceAssetId,
      { autoAlign, detector, transformModel, eccRefine },
      excludedIds
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Stack Studio 自动堆栈与图像合成工作台"
      className="fixed inset-0 z-50 bg-[#0D0F13] text-[#F1F3F5] flex flex-col select-none"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,image/*"
        className="hidden"
        onChange={handleAddLocalFiles}
      />

      {/* Top Bar */}
      <header className="h-12 bg-[#15181E] border-b border-white/[0.08] px-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Layers className="w-4 h-4 text-blue-400" />
            <span className="text-sm font-semibold text-white whitespace-nowrap">
              Stack Studio
            </span>
          </div>
          <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap hidden md:inline-block">
            传统 CV 算法引擎 · 非 AI 合成
          </span>

          {/* 4-Mode Segmented Switcher */}
          <nav
            aria-label="堆栈合成模式"
            className="flex items-center bg-[#0F1115] border border-white/[0.08] rounded-lg p-0.5 gap-0.5 ml-2"
          >
            {MODE_LABELS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleChangeMode(m.id)}
                title={m.hint}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === m.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-[#9BA3B0] hover:text-white hover:bg-[#1E222A]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleManualRealign}
            disabled={isLoadingFrames || isProcessing || items.length === 0}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.08] text-[#E4E7EC] flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isProcessing ? 'animate-spin' : ''}`}
            />
            <span>开始对齐与合成</span>
          </button>

          <button
            type="button"
            onClick={() => {
              confirmAbortRef.current?.abort();
              onClose();
            }}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-[#1D2028] hover:bg-[#272B36] text-[#B5BBC6] hover:text-white whitespace-nowrap"
          >
            取消
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            disabled={!resultDataUrl || isLoadingFrames || isProcessing || isConfirmingFullRes}
            className="px-3.5 py-1.5 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap"
          >
            {isConfirmingFullRes ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>全分辨率输出 {confirmProgressPct}%...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>确认并导入编辑器</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Center Split: Preview Canvas + Parameter Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left/Center Preview Stage */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#0A0C0F]">
          {/* Preview View Switcher Toolbar */}
          <div className="h-10 bg-[#13151A] border-b border-white/[0.06] px-3 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => setViewMode('result')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                  viewMode === 'result'
                    ? 'bg-[#262B36] text-white'
                    : 'text-[#8E96A4] hover:text-white'
                }`}
              >
                最终合成结果
              </button>
              <button
                type="button"
                onClick={() => setViewMode('reference')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                  viewMode === 'reference'
                    ? 'bg-[#262B36] text-white'
                    : 'text-[#8E96A4] hover:text-white'
                }`}
              >
                参考原图
              </button>
              <button
                type="button"
                onClick={() => setViewMode('alignment')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                  viewMode === 'alignment'
                    ? 'bg-[#262B36] text-white'
                    : 'text-[#8E96A4] hover:text-white'
                }`}
              >
                对齐叠加检查
              </button>

              {mode === 'focus' && (
                <>
                  <button
                    type="button"
                    onClick={() => setViewMode('focus_source')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                      viewMode === 'focus_source'
                        ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40'
                        : 'text-[#8E96A4] hover:text-white'
                    }`}
                  >
                    焦点来源图
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('sharpness_map')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                      viewMode === 'sharpness_map'
                        ? 'bg-[#262B36] text-white'
                        : 'text-[#8E96A4] hover:text-white'
                    }`}
                  >
                    清晰度权重图
                  </button>
                </>
              )}

              {mode === 'hdr' && (
                <button
                  type="button"
                  onClick={() => setViewMode('ghost_map')}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                    viewMode === 'ghost_map'
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                      : 'text-[#8E96A4] hover:text-white'
                  }`}
                >
                  运动鬼影检测图
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {viewMode === 'alignment' && items.length > 1 && (
                <select
                  aria-label="选择对齐检查帧"
                  value={alignInspectIdx}
                  onChange={(e) => setAlignInspectIdx(Number(e.target.value))}
                  className="bg-[#1B1E25] border border-white/[0.1] rounded px-2 py-0.5 text-[11px] text-[#E4E7EC]"
                >
                  {items.map((it, i) => (
                    <option key={it.assetId} value={i}>
                      对比帧: {it.name} {i === refIdx ? '(参考)' : ''}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                aria-pressed={splitCompare}
                onClick={() => {
                  setSplitCompare((v) => !v);
                  if (!splitCompare) setViewMode('result');
                }}
                className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap ${
                  splitCompare
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'bg-[#1D2028] text-[#B5BBC6] hover:text-white'
                }`}
              >
                <SplitSquareHorizontal className="w-3 h-3" />
                <span>分割对比</span>
              </button>

              <button
                type="button"
                aria-pressed={showCropGuide}
                onClick={() => setShowCropGuide((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap ${
                  showCropGuide
                    ? 'bg-blue-600/25 text-blue-200 border border-blue-500/40'
                    : 'bg-[#1D2028] text-[#B5BBC6] hover:text-white'
                }`}
              >
                <Crop className="w-3 h-3" />
                <span>裁切框</span>
              </button>

              <span className="text-[11px] font-mono-tabular text-[#8E96A4] hidden xl:inline">
                {activeCropRect.width}×{activeCropRect.height} ({cropAreaPct}%) ·{' '}
                {elapsedMs}ms
              </span>
            </div>
          </div>

          {/* Explicit Warnings / Failure Diagnostics Banner */}
          {(processError ||
            failedFrames.length > 0 ||
            fusionOutput?.exposureWarning ||
            (sequenceAnalysis?.warnings.length ?? 0) > 0) && (
            <div className="px-3.5 py-2 bg-[#1A1612] border-b border-amber-500/25 text-[11px] text-amber-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">
                  {processError
                    ? processError
                    : failedFrames.length > 0
                      ? `${failedFrames.length} 张照片对齐未通过（${failedFrames[0].alignment.failureMessage}），已自动排除；您可在右侧报告中切换参考图或手动强制纳入。`
                      : fusionOutput?.exposureWarning ||
                        sequenceAnalysis?.warnings[0]}
                </span>
              </div>
              {viewMode === 'focus_source' && (
                <span className="text-[10px] text-emerald-300 shrink-0">
                  彩色区块代表对应清晰像素所取用的源帧
                </span>
              )}
            </div>
          )}

          {/* Main Image Preview Viewport */}
          <div className="flex-1 relative flex items-center justify-center p-5 overflow-hidden">
            {isLoadingFrames ? (
              <div className="text-xs text-[#9BA3B0] flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                <span>正在解码序列帧并分析特征点...</span>
              </div>
            ) : activePreviewUrl ? (
              <div
                ref={previewBoxRef}
                onPointerMove={(e) => {
                  if (draggingSplitRef.current) {
                    updateSplitFromPointer(e.clientX);
                  }
                }}
                onPointerUp={() => {
                  draggingSplitRef.current = false;
                }}
                onPointerLeave={() => {
                  draggingSplitRef.current = false;
                }}
                className="relative max-w-full max-h-full rounded-lg overflow-hidden border border-white/[0.1] shadow-2xl bg-[#111318]"
              >
                {splitCompare && refDataUrl && resultDataUrl ? (
                  <div className="relative select-none">
                    <img
                      src={resultDataUrl}
                      alt="合成结果"
                      className="max-w-full max-h-[calc(100vh-270px)] object-contain block"
                    />
                    <div
                      className="absolute inset-0 overflow-hidden pointer-events-none"
                      style={{
                        clipPath: `inset(0 ${Math.round((1 - splitPos) * 100)}% 0 0)`,
                      }}
                    >
                      <img
                        src={refDataUrl}
                        alt="参考原图"
                        className="w-full h-full object-contain block"
                      />
                    </div>
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={(e) => {
                        draggingSplitRef.current = true;
                        updateSplitFromPointer(e.clientX);
                      }}
                      style={{ left: `${splitPos * 100}%` }}
                      className="absolute inset-y-0 w-0.5 bg-amber-400 cursor-ew-resize flex items-center justify-center"
                    >
                      <div className="w-6 h-6 rounded-full bg-amber-400 text-black flex items-center justify-center shadow-lg text-[10px] font-bold">
                        ⇄
                      </div>
                    </div>
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/70 text-[10px] text-white">
                      参考原图
                    </span>
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-blue-600/85 text-[10px] text-white">
                      {MODE_LABELS.find((m) => m.id === mode)?.label}结果
                    </span>
                  </div>
                ) : (
                  <div className="relative">
                    <img
                      src={activePreviewUrl}
                      alt="Stack Studio 预览"
                      className="max-w-full max-h-[calc(100vh-270px)] object-contain block"
                    />
                    {showCropGuide && viewMode === 'alignment' && (
                      <div
                        className="absolute border-2 border-dashed border-cyan-400 bg-cyan-400/5 pointer-events-none"
                        style={{
                          left: `${(activeCropRect.x / refFullW) * 100}%`,
                          top: `${(activeCropRect.y / refFullH) * 100}%`,
                          width: `${(activeCropRect.width / refFullW) * 100}%`,
                          height: `${(activeCropRect.height / refFullH) * 100}%`,
                        }}
                      />
                    )}
                    {viewMode === 'focus_source' && (
                      <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded bg-black/80 border border-white/10 flex items-center gap-2.5 text-[10px]">
                        {items
                          .filter((_, idx) => frameMetas[idx]?.included)
                          .slice(0, 5)
                          .map((it, idx) => {
                            const colors = [
                              '#3b82f6',
                              '#10b981',
                              '#f59e0b',
                              '#f43f5e',
                              '#8b5cf6',
                            ];
                            return (
                              <span
                                key={it.assetId}
                                className="flex items-center gap-1 text-[#E4E7EC]"
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-sm inline-block"
                                  style={{
                                    backgroundColor: colors[idx % colors.length],
                                  }}
                                />
                                <span className="max-w-[150px] truncate">
                                  {it.name}
                                </span>
                              </span>
                            );
                          })}
                      </div>
                    )}
                    {viewMode === 'alignment' && (
                      <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded bg-black/80 border border-white/10 text-[10px] text-[#E4E7EC]">
                        绿/品红叠加检查：完全对齐的纹理呈中性灰，错位边缘呈红绿重影
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-[#7D8594]">暂无可预览图像</div>
            )}
          </div>
        </div>

        {/* Right Controls & Quality Report Sidebar */}
        <aside className="w-[348px] bg-[#15171D] border-l border-white/[0.08] flex flex-col shrink-0 overflow-y-auto studio-scroll p-3.5 space-y-4">
          {/* 1. Sequence Analysis Summary */}
          {sequenceAnalysis && (
            <section className="rounded-lg bg-[#1B1E26] border border-white/[0.07] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                  <span>序列分析摘要</span>
                </h3>
                <span className="text-[10px] font-mono-tabular text-[#9BA3B0]">
                  参与 {includedCount}/{items.length} 张
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="bg-[#12141A] rounded px-2 py-1.5 flex justify-between">
                  <span className="text-[#8E96A4]">尺寸检查</span>
                  <span
                    className={
                      sequenceAnalysis.sizeConsistent
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    }
                  >
                    {sequenceAnalysis.sizeConsistent ? '一致' : '存在差异'}
                  </span>
                </div>
                <div className="bg-[#12141A] rounded px-2 py-1.5 flex justify-between">
                  <span className="text-[#8E96A4]">曝光跨度</span>
                  <span className="font-mono-tabular text-[#E4E7EC]">
                    {sequenceAnalysis.evRange.toFixed(1)} EV
                  </span>
                </div>
                <div className="bg-[#12141A] rounded px-2 py-1.5 flex justify-between col-span-2">
                  <span className="text-[#8E96A4]">自动参考帧</span>
                  <span className="text-blue-300 truncate max-w-[180px]">
                    {items[refIdx]?.name}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* 2. Alignment & Crop Controls */}
          <section className="rounded-lg bg-[#1B1E26] border border-white/[0.07] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
                <span>自动对齐与裁剪</span>
              </h3>
              <label className="flex items-center gap-1.5 text-[11px] text-[#D0D5DD] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAlign}
                  onChange={(e) => setAutoAlign(e.target.checked)}
                  className="rounded border-white/20 bg-[#111215]"
                />
                <span>自动对齐</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[10px] text-[#8E96A4] block">
                  特征点算法
                </label>
                <select
                  aria-label="特征点算法"
                  value={detector}
                  disabled={!autoAlign}
                  onChange={(e) =>
                    setDetector(e.target.value as StackFeatureDetector)
                  }
                  className="w-full bg-[#111318] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC] disabled:opacity-40"
                >
                  <option value="orb">ORB (快速稳健)</option>
                  <option value="akaze">AKAZE (细节纹理)</option>
                  <option value="sift">SIFT (大尺度/旋转)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-[#8E96A4] block">
                  几何变换模型
                </label>
                <select
                  aria-label="几何变换模型"
                  value={transformModel}
                  disabled={!autoAlign}
                  onChange={(e) =>
                    setTransformModel(e.target.value as StackTransformModel)
                  }
                  className="w-full bg-[#111318] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC] disabled:opacity-40"
                >
                  <option value="auto">自动逐级优选</option>
                  <option value="translation">平移 (Translation)</option>
                  <option value="similarity">相似 (平移+旋转+缩放)</option>
                  <option value="affine">仿射 (Affine)</option>
                  <option value="homography">单应透视 (Homography)</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between text-[11px] text-[#D0D5DD] cursor-pointer pt-0.5">
              <span>ECC 梯度亚像素精细对齐</span>
              <input
                type="checkbox"
                checked={eccRefine}
                disabled={!autoAlign}
                onChange={(e) => setEccRefine(e.target.checked)}
                className="rounded border-white/20 bg-[#111215]"
              />
            </label>

            <div className="space-y-1 pt-1 border-t border-white/[0.06]">
              <label className="text-[10px] text-[#8E96A4] block">
                对齐后有效区域裁剪
              </label>
              <select
                aria-label="有效区域裁剪模式"
                value={cropMode}
                onChange={(e) => setCropMode(e.target.value as StackCropMode)}
                className="w-full bg-[#111318] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#E4E7EC]"
              >
                <option value="auto_common">自动裁剪公共有效区域 (无黑边)</option>
                <option value="max_bounds">保留参考图原始尺寸</option>
                <option value="manual">手动调整裁剪区域</option>
              </select>

              {cropMode === 'manual' && (
                <div className="grid grid-cols-4 gap-1.5 pt-1.5">
                  {(
                    [
                      ['X', 'x', refFullW - 16],
                      ['Y', 'y', refFullH - 16],
                      ['宽', 'width', refFullW],
                      ['高', 'height', refFullH],
                    ] as const
                  ).map(([lbl, key, maxVal]) => (
                    <label key={key} className="space-y-0.5 block">
                      <span className="text-[10px] text-[#8E96A4] block">
                        {lbl}
                      </span>
                      <input
                        type="number"
                        min={key === 'width' || key === 'height' ? 16 : 0}
                        max={maxVal}
                        value={manualCropRect[key]}
                        onChange={(e) =>
                          setManualCropRect((prev) => ({
                            ...prev,
                            [key]: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full bg-[#111318] border border-white/[0.1] rounded px-1.5 py-0.5 text-[11px] font-mono-tabular text-white"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 3. Dynamic Fusion Parameters */}
          <section className="rounded-lg bg-[#1B1E26] border border-white/[0.07] p-3 space-y-2.5">
            <h3 className="text-xs font-semibold text-white">
              {MODE_LABELS.find((m) => m.id === mode)?.label}参数
            </h3>

            {mode === 'focus' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['simple', '简单模式'],
                      ['standard', '标准模式'],
                      ['detail', '细节优先'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        setFocusParams((p) => ({ ...p, preset: id }))
                      }
                      className={`py-1 rounded text-[11px] font-medium ${
                        focusParams.preset === id
                          ? 'bg-blue-600 text-white'
                          : 'bg-[#12141A] text-[#9BA3B0] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <SliderRow
                  label="清晰度检测半径"
                  valueLabel={`${focusParams.sharpnessRadius} px`}
                  min={1}
                  max={5}
                  step={1}
                  value={focusParams.sharpnessRadius}
                  onChange={(v) =>
                    setFocusParams((p) => ({ ...p, sharpnessRadius: v }))
                  }
                />
                <SliderRow
                  label="过渡平滑度"
                  valueLabel={`${focusParams.blendSmoothness}%`}
                  min={10}
                  max={100}
                  step={5}
                  value={focusParams.blendSmoothness}
                  onChange={(v) =>
                    setFocusParams((p) => ({ ...p, blendSmoothness: v }))
                  }
                />
                <SliderRow
                  label="细节优先权重"
                  valueLabel={`${focusParams.detailPriority}%`}
                  min={10}
                  max={100}
                  step={5}
                  value={focusParams.detailPriority}
                  onChange={(v) =>
                    setFocusParams((p) => ({ ...p, detailPriority: v }))
                  }
                />
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#D0D5DD]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={focusParams.haloSuppression}
                      onChange={(e) =>
                        setFocusParams((p) => ({
                          ...p,
                          haloSuppression: e.target.checked,
                        }))
                      }
                    />
                    <span>抑制光晕 (Halo)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={focusParams.protectBackground}
                      onChange={(e) =>
                        setFocusParams((p) => ({
                          ...p,
                          protectBackground: e.target.checked,
                        }))
                      }
                    />
                    <span>保护背景虚化</span>
                  </label>
                </div>
              </div>
            )}

            {mode === 'hdr' && (
              <div className="space-y-2.5">
                <SliderRow
                  label="HDR 融合强度"
                  valueLabel={`${hdrParams.strength}%`}
                  min={10}
                  max={100}
                  step={5}
                  value={hdrParams.strength}
                  onChange={(v) =>
                    setHdrParams((p) => ({ ...p, strength: v }))
                  }
                />
                <SliderRow
                  label="高光层次保护"
                  valueLabel={`${hdrParams.highlightProtection}%`}
                  min={0}
                  max={100}
                  step={5}
                  value={hdrParams.highlightProtection}
                  onChange={(v) =>
                    setHdrParams((p) => ({ ...p, highlightProtection: v }))
                  }
                />
                <SliderRow
                  label="阴影细节提升"
                  valueLabel={`${hdrParams.shadowLift}%`}
                  min={0}
                  max={100}
                  step={5}
                  value={hdrParams.shadowLift}
                  onChange={(v) =>
                    setHdrParams((p) => ({ ...p, shadowLift: v }))
                  }
                />
                <label className="flex items-center justify-between text-[11px] text-[#D0D5DD] cursor-pointer">
                  <span>运动物体鬼影抑制 (Ghost Removal)</span>
                  <input
                    type="checkbox"
                    checked={hdrParams.ghostRemoval}
                    onChange={(e) =>
                      setHdrParams((p) => ({
                        ...p,
                        ghostRemoval: e.target.checked,
                      }))
                    }
                  />
                </label>
                {hdrParams.ghostRemoval && (
                  <SliderRow
                    label="鬼影敏感度"
                    valueLabel={`${hdrParams.ghostSensitivity}%`}
                    min={15}
                    max={90}
                    step={5}
                    value={hdrParams.ghostSensitivity}
                    onChange={(v) =>
                      setHdrParams((p) => ({ ...p, ghostSensitivity: v }))
                    }
                  />
                )}
                <SliderRow
                  label="整体明暗平衡"
                  valueLabel={`${hdrParams.toneBalance > 0 ? '+' : ''}${hdrParams.toneBalance}`}
                  min={-50}
                  max={50}
                  step={5}
                  value={hdrParams.toneBalance}
                  onChange={(v) =>
                    setHdrParams((p) => ({ ...p, toneBalance: v }))
                  }
                />
              </div>
            )}

            {mode === 'denoise' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['sigma_clip', 'Sigma 剔除'],
                      ['median', '中值统计'],
                      ['mean', '均值叠加'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        setDenoiseParams((p) => ({ ...p, method: id }))
                      }
                      className={`py-1 rounded text-[11px] font-medium ${
                        denoiseParams.method === id
                          ? 'bg-blue-600 text-white'
                          : 'bg-[#12141A] text-[#9BA3B0] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {denoiseParams.method === 'sigma_clip' && (
                  <SliderRow
                    label="异常噪点阈值 (Sigma)"
                    valueLabel={`${denoiseParams.sigmaThreshold.toFixed(1)}σ`}
                    min={1.2}
                    max={3.5}
                    step={0.1}
                    value={denoiseParams.sigmaThreshold}
                    onChange={(v) =>
                      setDenoiseParams((p) => ({ ...p, sigmaThreshold: v }))
                    }
                  />
                )}
                <SliderRow
                  label="边缘细节保护"
                  valueLabel={`${denoiseParams.detailProtection}%`}
                  min={10}
                  max={100}
                  step={5}
                  value={denoiseParams.detailProtection}
                  onChange={(v) =>
                    setDenoiseParams((p) => ({ ...p, detailProtection: v }))
                  }
                />
                <label className="flex items-center justify-between text-[11px] text-[#D0D5DD] cursor-pointer">
                  <span>参考帧移动防重影保护</span>
                  <input
                    type="checkbox"
                    checked={denoiseParams.ghostProtection}
                    onChange={(e) =>
                      setDenoiseParams((p) => ({
                        ...p,
                        ghostProtection: e.target.checked,
                      }))
                    }
                  />
                </label>
              </div>
            )}

            {mode === 'blend' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['max', '最大值 (星轨)'],
                      ['screen', '滤色叠加'],
                      ['average', '均值混合'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        setBlendParams((p) => ({ ...p, blendMethod: id }))
                      }
                      className={`py-1 rounded text-[11px] font-medium ${
                        blendParams.blendMethod === id
                          ? 'bg-blue-600 text-white'
                          : 'bg-[#12141A] text-[#9BA3B0] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <SliderRow
                  label="叠加混合比例"
                  valueLabel={`${Math.round(blendParams.opacity * 100)}%`}
                  min={10}
                  max={100}
                  step={5}
                  value={Math.round(blendParams.opacity * 100)}
                  onChange={(v) =>
                    setBlendParams((p) => ({ ...p, opacity: v / 100 }))
                  }
                />
              </div>
            )}
          </section>

          {/* 4. Per-Frame Alignment Quality Report */}
          <section className="rounded-lg bg-[#1B1E26] border border-white/[0.07] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white">
                各帧对齐质量报告
              </h3>
              <span className="text-[10px] text-[#8E96A4]">
                可切换参考或排除失败帧
              </span>
            </div>

            <div className="space-y-2">
              {frameMetas.map((m, idx) => {
                const isRef = m.assetId === referenceAssetId;
                const rep = m.alignment;
                return (
                  <div
                    key={m.assetId}
                    className={`rounded-md border p-2 space-y-1.5 ${
                      isRef
                        ? 'bg-blue-600/10 border-blue-500/40'
                        : rep.success
                          ? 'bg-[#13161C] border-white/[0.06]'
                          : 'bg-red-950/25 border-red-500/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {rep.success ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        )}
                        <span className="text-[11px] font-medium text-white truncate">
                          {m.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isRef ? (
                          <span className="px-1.5 py-0.5 rounded bg-blue-600 text-[10px] text-white">
                            参考帧
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSelectReference(m.assetId)}
                              className="px-1.5 py-0.5 rounded bg-[#222631] hover:bg-[#2C313F] text-[10px] text-[#C8CDD6]"
                            >
                              设为参考
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleInclude(m.assetId)}
                              className={`px-1.5 py-0.5 rounded text-[10px] ${
                                m.included
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-[#252832] text-[#8E96A4]'
                              }`}
                            >
                              {m.included ? '已纳入' : '已排除'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isRef ? (
                      <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#9BA3B0]">
                        <span>锐度 {m.sharpnessScore}</span>
                        <span>特征点 {m.featureCount}</span>
                        <span>
                          {m.evEstimate >= 0 ? '+' : ''}
                          {m.evEstimate.toFixed(1)} EV
                        </span>
                      </div>
                    ) : rep.success ? (
                      <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular text-[#9BA3B0]">
                        <span>
                          匹配 {rep.inlierCount}/{rep.matchCount}
                        </span>
                        <span>误差 {rep.reprojectionError}px</span>
                        <span>
                          置信 {Math.round(rep.confidence * 100)}%
                        </span>
                        <span>
                          偏移 {rep.estimatedShiftPx.dx},{rep.estimatedShiftPx.dy}
                        </span>
                        <span>旋转 {rep.estimatedRotationDeg}°</span>
                        <span>
                          模型 {rep.transformType.slice(0, 5)}
                          {rep.eccRefined ? '+ECC' : ''}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 text-[10px] text-red-300">
                        <span>{rep.failureMessage}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setAlignInspectIdx(idx);
                            setViewMode('alignment');
                          }}
                          className="underline shrink-0 text-red-200 flex items-center gap-0.5"
                        >
                          <Eye className="w-3 h-3" />
                          <span>检查</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </aside>
      </div>

      {/* Bottom Sequence Strip & Built-in Sample Presets */}
      <footer className="h-[108px] bg-[#13151A] border-t border-white/[0.08] px-3 py-2 flex items-center gap-3 shrink-0">
        <div className="flex flex-col justify-between h-full shrink-0 pr-3 border-r border-white/[0.08] w-[196px]">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full px-2.5 py-1.5 rounded-md bg-[#20242E] hover:bg-[#2A2F3C] border border-white/[0.08] text-xs font-medium text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5 text-blue-400" />
            <span>添加本地照片序列...</span>
          </button>

          <div className="space-y-1">
            <div className="text-[10px] text-[#7D8594]">载入测试序列：</div>
            <div className="grid grid-cols-3 gap-1">
              {BUILTIN_STACK_SETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleLoadSampleSet(preset.id)}
                  title={preset.title}
                  className="px-1.5 py-1 rounded bg-[#1B1E26] hover:bg-blue-600/25 border border-white/[0.07] text-[10px] text-[#D0D5DD] hover:text-white truncate"
                >
                  {preset.recommendedMode === 'focus'
                    ? '景深样本'
                    : preset.recommendedMode === 'hdr'
                      ? 'HDR样本'
                      : '降噪样本'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full">
          {items.map((it, idx) => {
            const meta = frameMetas[idx];
            const isRef = it.assetId === referenceAssetId;
            const included = meta ? meta.included : true;
            return (
              <div
                key={it.assetId}
                className={`h-full w-[196px] rounded-lg border p-1.5 flex flex-col justify-between shrink-0 ${
                  isRef
                    ? 'bg-blue-600/15 border-blue-500/70'
                    : included
                      ? 'bg-[#191C23] border-white/[0.08]'
                      : 'bg-[#14161B] border-white/[0.05] opacity-60'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <img
                    src={it.thumbSrc}
                    alt={it.name}
                    className="w-12 h-10 rounded object-cover bg-black shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div
                      className="text-[11px] font-medium text-white truncate"
                      title={it.name}
                    >
                      {it.name}
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#8E96A4]">
                      {it.fullWidth}×{it.fullHeight}
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#9BA3B0]">
                      {meta
                        ? `${meta.evEstimate >= 0 ? '+' : ''}${meta.evEstimate.toFixed(1)}EV`
                        : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => handleSelectReference(it.assetId)}
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      isRef
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#232732] text-[#B5BBC6] hover:text-white'
                    }`}
                  >
                    {isRef ? '参考帧' : '设参考'}
                  </button>

                  <div className="flex items-center gap-1">
                    {!isRef && (
                      <label className="flex items-center gap-1 text-[10px] text-[#C8CDD6] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => handleToggleInclude(it.assetId)}
                        />
                        <span>纳入</span>
                      </label>
                    )}
                    {items.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveFrame(it.assetId)}
                        aria-label={`移出 ${it.name}`}
                        title="从序列中移出"
                        className="p-0.5 text-[#7D8594] hover:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </footer>
    </div>
  );
};

const SliderRow: React.FC<{
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (val: number) => void;
}> = ({ label, valueLabel, min, max, step, value, onChange }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[#9BA3B0]">{label}</span>
      <span className="font-mono-tabular text-[#E4E7EC]">{valueLabel}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="studio-slider w-full"
    />
  </div>
);
