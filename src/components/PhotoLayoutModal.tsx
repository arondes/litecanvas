import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  ImagePlus,
  Layers,
  LayoutGrid,
  MoveHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CachedImageSource,
  getImageSourceDimensions,
  isImageSourceReady,
  LoadedImageCache,
  renderProjectToCanvas,
} from '../engine/canvasRenderer';
import {
  getRegisteredRawBitmap,
  getRegisteredRawThumbnail,
} from '../utils/rawBitmapCache';
import {
  buildProjectStateFromLayout,
  computePhotoLayoutSpec,
  computeSlotImageTransform,
  createDefaultLayoutConfig,
  LAYOUT_CANVAS_PRESETS,
  LayoutCanvasPresetId,
  LayoutSlotAdjustment,
  LayoutSourcePhoto,
  PHOTO_LAYOUT_MODES,
  PhotoLayoutConfig,
  PhotoLayoutModeId,
  PhotoLayoutSpec,
} from '../engine/photoLayout';
import { loadLocalImageFile } from '../utils/exif';
import { triggerFileDownload } from '../utils/storage';
import type {
  CullFlag,
  FilterPreset,
  ImageLayer,
  ProjectState,
} from '../types/editor';

export interface PhotoLayoutWorkspaceDoc {
  id: string;
  title: string;
  state: ProjectState;
  thumbnailSrc: string;
  cullFlag: CullFlag;
}

interface PhotoLayoutModalProps {
  docs: PhotoLayoutWorkspaceDoc[];
  activeDocId: string;
  preselectedIds: string[];
  imageCache: LoadedImageCache;
  presets: FilterPreset[];
  onClose: () => void;
  onCreateProjectDoc: (
    state: ProjectState,
    primaryLayerId: string | null,
    thumbnailSrc: string
  ) => void;
  onToast: (text: string, tone?: 'info' | 'error') => void;
}

const BG_SWATCHES = [
  { label: '纯白画廊', color: '#FFFFFF' },
  { label: '暖宣纸', color: '#F4F1EA' },
  { label: '柔灰卡纸', color: '#E5E7EB' },
  { label: '深碳灰', color: '#14161B' },
  { label: '暗房黑', color: '#090A0D' },
];

function drawSpecPreviewToCanvas(
  canvas: HTMLCanvasElement,
  spec: PhotoLayoutSpec,
  slots: Array<{
    photo: LayoutSourcePhoto | null;
    adj: LayoutSlotAdjustment;
  }>,
  loadedImgs: Record<string, CachedImageSource>,
  scaleRatio = 1
): void {
  const w = Math.max(120, Math.round(spec.canvasWidth * scaleRatio));
  const h = Math.max(120, Math.round(spec.canvasHeight * scaleRatio));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(scaleRatio, scaleRatio);

  ctx.fillStyle = spec.backgroundColor;
  ctx.fillRect(0, 0, spec.canvasWidth, spec.canvasHeight);

  // 1. Draw photo slots
  spec.slots.forEach((slot, idx) => {
    const entry = slots[idx];
    const photo = entry?.photo;
    const adj = entry?.adj ?? {
      photoId: '',
      fitMode: 'cover',
      panX: 0,
      panY: 0,
    };

    ctx.fillStyle = 'rgba(128, 134, 148, 0.14)';
    ctx.fillRect(slot.x, slot.y, slot.width, slot.height);

    const img = photo ? loadedImgs[photo.id] : undefined;
    if (isImageSourceReady(img)) {
      const { width: iw, height: ih } = getImageSourceDimensions(img);
      const { drawX, drawY, drawW, drawH } = computeSlotImageTransform(
        slot,
        iw,
        ih,
        adj.fitMode,
        adj.panX,
        adj.panY
      );
      ctx.save();
      ctx.beginPath();
      ctx.rect(slot.x, slot.y, slot.width, slot.height);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(155, 163, 176, 0.55)';
      ctx.font = `500 ${Math.max(18, Math.round(spec.canvasHeight * 0.015))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `槽位 ${idx + 1}`,
        slot.x + slot.width / 2,
        slot.y + slot.height / 2
      );
    }

    if (slot.badgeText) {
      const bw = Math.min(slot.width * 0.75, Math.max(180, slot.badgeText.length * 16 + 34));
      const bh = Math.max(36, Math.round(spec.canvasHeight * 0.025));
      ctx.fillStyle = 'rgba(12, 14, 19, 0.72)';
      ctx.fillRect(slot.x + 20, slot.y + 18, bw, bh);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.max(16, Math.round(spec.canvasHeight * 0.013))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(slot.badgeText, slot.x + 34, slot.y + 18 + bh / 2);
    }
  });

  // 2. Draw shapes (frame borders, rules, sprocket holes, film red pick highlights)
  for (const sh of spec.shapes) {
    ctx.save();
    ctx.lineWidth = sh.strokeWidth;
    ctx.strokeStyle = sh.strokeColor;
    ctx.fillStyle = sh.fillColor;
    const x0 = sh.x - sh.width / 2;
    const y0 = sh.y - sh.height / 2;
    if (sh.shapeKind === 'rect') {
      if (sh.fillColor !== 'transparent') {
        ctx.fillRect(x0, y0, sh.width, sh.height);
      }
      if (sh.strokeWidth > 0 && sh.strokeColor !== 'transparent') {
        ctx.strokeRect(x0, y0, sh.width, sh.height);
      }
    } else if (sh.shapeKind === 'line') {
      ctx.beginPath();
      ctx.moveTo(x0, sh.y);
      ctx.lineTo(x0 + sh.width, sh.y);
      ctx.stroke();
    } else if (sh.shapeKind === 'circle') {
      ctx.beginPath();
      ctx.ellipse(sh.x, sh.y, sh.width / 2, sh.height / 2, 0, 0, Math.PI * 2);
      if (sh.fillColor !== 'transparent') ctx.fill();
      if (sh.strokeWidth > 0 && sh.strokeColor !== 'transparent') ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Draw typography & EXIF captions
  for (const tx of spec.texts) {
    ctx.save();
    ctx.fillStyle = tx.color;
    ctx.font = `${tx.fontStyle} ${tx.fontWeight} ${tx.fontSize}px ${tx.fontFamily}`;
    ctx.textAlign = tx.textAlign;
    ctx.textBaseline = 'middle';
    ctx.fillText(tx.text, tx.x, tx.y, tx.width);
    ctx.restore();
  }

  ctx.restore();
}

export const PhotoLayoutModal: React.FC<PhotoLayoutModalProps> = ({
  docs,
  activeDocId,
  preselectedIds,
  imageCache,
  presets,
  onClose,
  onCreateProjectDoc,
  onToast,
}) => {
  const [config, setConfig] = useState<PhotoLayoutConfig>(() =>
    createDefaultLayoutConfig('diptych')
  );
  const [extraPhotos, setExtraPhotos] = useState<LayoutSourcePhoto[]>([]);
  const [renderedVariants, setRenderedVariants] = useState<
    Record<string, { src: string; width: number; height: number }>
  >({});
  const [slotAdjs, setSlotAdjs] = useState<LayoutSlotAdjustment[]>([]);
  const [activeSlotIndex, setActiveSlotIndex] = useState(0);
  const [isBuilding, setIsBuilding] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const loadedImgsRef = useRef<Record<string, CachedImageSource>>({});
  const loadedSrcMapRef = useRef<Record<string, string>>({});
  const [imgCacheVer, setImgCacheVer] = useState(0);

  // Render edited & original snapshots for workspace docs so Before/After and adjusted photos reflect actual edits
  useEffect(() => {
    let cancelled = false;
    const nextVariants: Record<string, { src: string; width: number; height: number }> = {};

    const run = async () => {
      for (const doc of docs) {
        const imgLayer = doc.state.layers.find(
          (l): l is ImageLayer => l.type === 'image'
        );
        const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
        // Wait until asset image is cached if present
        if (asset && !imageCache[asset.id] && asset.src) {
          const bm = getRegisteredRawBitmap(asset.src);
          if (bm) {
            imageCache[asset.id] = bm;
          } else {
            await new Promise<void>((resolve) => {
              const el = new Image();
              el.onload = () => {
                imageCache[asset.id] = el;
                resolve();
              };
              el.onerror = () => resolve();
              el.src = asset.src;
            });
          }
        }
        if (cancelled) return;

        const maxDim = 1800;
        const offEdited = document.createElement('canvas');
        renderProjectToCanvas(offEdited, doc.state, imageCache, {
          fullResolution: false,
          maxPreviewDim: maxDim,
          showOriginal: false,
          presets,
        });
        nextVariants[doc.id] = {
          src: offEdited.toDataURL('image/jpeg', 0.92),
          width: doc.state.project.width,
          height: doc.state.project.height,
        };

        const offOrig = document.createElement('canvas');
        renderProjectToCanvas(offOrig, doc.state, imageCache, {
          fullResolution: false,
          maxPreviewDim: maxDim,
          showOriginal: true,
          presets,
        });
        nextVariants[`${doc.id}::orig`] = {
          src: offOrig.toDataURL('image/jpeg', 0.92),
          width: doc.state.project.width,
          height: doc.state.project.height,
        };
      }
      if (!cancelled) {
        setRenderedVariants(nextVariants);
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [docs, imageCache, presets]);

  // Build unified pool of LayoutSourcePhotos (Edited workspace docs + Original variants + local imports)
  const photoPool: LayoutSourcePhoto[] = useMemo(() => {
    const out: LayoutSourcePhoto[] = [];
    for (const doc of docs) {
      const imgLayer = doc.state.layers.find(
        (l): l is ImageLayer => l.type === 'image'
      );
      const asset = imgLayer ? doc.state.assets[imgLayer.assetId] : undefined;
      const edited = renderedVariants[doc.id];
      const orig = renderedVariants[`${doc.id}::orig`];

      out.push({
        id: doc.id,
        title: doc.title,
        src: edited?.src || doc.thumbnailSrc || asset?.src || '',
        width: doc.state.project.width,
        height: doc.state.project.height,
        exif: asset?.exif,
        cullFlag: doc.cullFlag,
        isEditedVariant: true,
      });

      if (orig?.src || asset?.src) {
        out.push({
          id: `${doc.id}::orig`,
          title: `${doc.title} (原图)`,
          src: orig?.src || asset?.src || doc.thumbnailSrc,
          width: doc.state.project.width,
          height: doc.state.project.height,
          exif: asset?.exif,
          cullFlag: doc.cullFlag,
          isEditedVariant: false,
        });
      }
    }
    return [...out, ...extraPhotos];
  }, [docs, renderedVariants, extraPhotos]);

  const editedOnlyPool = useMemo(
    () => photoPool.filter((p) => !p.id.endsWith('::orig')),
    [photoPool]
  );

  const currentModeDef = useMemo(
    () =>
      PHOTO_LAYOUT_MODES.find((m) => m.id === config.mode) ?? PHOTO_LAYOUT_MODES[0],
    [config.mode]
  );
  const currentVariantDef = useMemo(
    () =>
      currentModeDef.variants.find((v) => v.id === config.variant) ??
      currentModeDef.variants[0],
    [currentModeDef, config.variant]
  );
  const slotCount = currentVariantDef.slotCount;

  // Auto-seed slot assignments when mode/variant/workspace changes
  const seedSlotsForMode = useCallback(
    (mode: PhotoLayoutModeId, count: number): LayoutSlotAdjustment[] => {
      if (mode === 'before-after') {
        const targetId = docs.some((d) => d.id === activeDocId)
          ? activeDocId
          : docs[0]?.id ?? '';
        const origId = targetId ? `${targetId}::orig` : '';
        return [
          {
            photoId: origId || editedOnlyPool[0]?.id || '',
            fitMode: 'contain',
            panX: 0,
            panY: 0,
          },
          {
            photoId: targetId || editedOnlyPool[1]?.id || editedOnlyPool[0]?.id || '',
            fitMode: 'contain',
            panX: 0,
            panY: 0,
          },
        ];
      }

      const orderedIds = Array.from(
        new Set([
          ...preselectedIds,
          activeDocId,
          ...editedOnlyPool.map((p) => p.id),
        ])
      ).filter((id) => editedOnlyPool.some((p) => p.id === id));

      const defaultFit =
        mode === 'white-border' || mode === 'exhibition' ? 'contain' : 'cover';

      return Array.from({ length: count }, (_, idx) => ({
        photoId:
          orderedIds[idx % Math.max(1, orderedIds.length)] ??
          editedOnlyPool[0]?.id ??
          '',
        fitMode: defaultFit,
        panX: 0,
        panY: 0,
      }));
    },
    [docs, activeDocId, preselectedIds, editedOnlyPool]
  );

  useEffect(() => {
    setSlotAdjs((prev) => {
      if (prev.length === slotCount && prev.every((s) => s.photoId)) return prev;
      return seedSlotsForMode(config.mode, slotCount);
    });
  }, [config.mode, slotCount, seedSlotsForMode]);

  const handleSelectMode = (nextMode: PhotoLayoutModeId) => {
    const def =
      PHOTO_LAYOUT_MODES.find((m) => m.id === nextMode) ?? PHOTO_LAYOUT_MODES[0];
    const nextCfg = createDefaultLayoutConfig(nextMode);
    setConfig(nextCfg);
    setSlotAdjs(seedSlotsForMode(nextMode, def.variants[0].slotCount));
    setActiveSlotIndex(0);
  };

  const resolvedSlots = useMemo(() => {
    return Array.from({ length: slotCount }, (_, idx) => {
      const adj = slotAdjs[idx] ?? {
        photoId: editedOnlyPool[0]?.id ?? '',
        fitMode: 'cover' as const,
        panX: 0,
        panY: 0,
      };
      const photo = photoPool.find((p) => p.id === adj.photoId) ?? null;
      return { photo, adj };
    });
  }, [slotCount, slotAdjs, photoPool, editedOnlyPool]);

  const spec = useMemo(
    () =>
      computePhotoLayoutSpec(
        config,
        resolvedSlots.map((s) => s.photo)
      ),
    [config, resolvedSlots]
  );

  // Preload HTMLImageElements / registered RAW ImageBitmaps for all photoPool items
  useEffect(() => {
    let cancelled = false;
    for (const p of photoPool) {
      if (!p.src) continue;
      if (loadedSrcMapRef.current[p.id] === p.src && loadedImgsRef.current[p.id]) continue;
      const bm = getRegisteredRawBitmap(p.src);
      if (bm) {
        loadedImgsRef.current[p.id] = bm;
        loadedSrcMapRef.current[p.id] = p.src;
        setImgCacheVer((v) => v + 1);
        continue;
      }
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        loadedImgsRef.current[p.id] = img;
        loadedSrcMapRef.current[p.id] = p.src;
        setImgCacheVer((v) => v + 1);
      };
      img.src = p.src;
    }
    return () => {
      cancelled = true;
    };
  }, [photoPool]);

  // Draw scaled preview onto live canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const previewScale = Math.min(1, 1400 / Math.max(spec.canvasWidth, spec.canvasHeight));
    drawSpecPreviewToCanvas(
      canvas,
      spec,
      resolvedSlots,
      loadedImgsRef.current,
      previewScale
    );
  }, [spec, resolvedSlots, imgCacheVer]);

  // Esc closes modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handleImportLocalForLayout = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const imported: LayoutSourcePhoto[] = [];
    for (const file of files.slice(0, 12)) {
      try {
        const res = await loadLocalImageFile(file);
        imported.push({
          id: `layout-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: file.name.replace(/\.[^/.]+$/, ''),
          src: res.dataUrl,
          width: res.width,
          height: res.height,
          exif: res.exif,
          cullFlag: 'unflagged',
        });
      } catch {
        // skip
      }
    }
    if (imported.length > 0) {
      setExtraPhotos((prev) => [...prev, ...imported]);
      // Assign first imported photo to active slot
      setSlotAdjs((prev) =>
        prev.map((s, idx) =>
          idx === activeSlotIndex ? { ...s, photoId: imported[0].id } : s
        )
      );
      onToast(`已导入 ${imported.length} 张照片用于排版`);
    }
  };

  const handleSwapSlots = () => {
    if (slotAdjs.length < 2) return;
    const idxA = Math.min(activeSlotIndex, slotAdjs.length - 1);
    const idxB = (idxA + 1) % slotAdjs.length;
    setSlotAdjs((prev) => {
      const next = [...prev];
      const tmp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = tmp;
      return next;
    });
  };

  const handleBuildToEditableLayers = async () => {
    setIsBuilding(true);
    try {
      // Ensure every slot image is decoded & cropped cleanly to slot bounds when fitMode === 'cover'
      const slotAssets = await Promise.all(
        spec.slots.map(async (slot, idx) => {
          const entry = resolvedSlots[idx];
          if (!entry?.photo || !entry.photo.src) return null;
          let img: CachedImageSource | undefined = loadedImgsRef.current[entry.photo.id];
          if (!isImageSourceReady(img)) {
            const bm = getRegisteredRawBitmap(entry.photo.src);
            if (bm) {
              img = bm;
            } else {
              img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = reject;
                el.src = entry.photo!.src;
              });
            }
            loadedImgsRef.current[entry.photo.id] = img;
            loadedSrcMapRef.current[entry.photo.id] = entry.photo.src;
          }

          const imgDims = getImageSourceDimensions(img);
          const iw = imgDims.width || entry.photo.width;
          const ih = imgDims.height || entry.photo.height;

          if (entry.adj.fitMode === 'cover') {
            // Bake exact slot-aspect bitmap so ImageLayer fits slot boundaries cleanly with zero overlap
            const targetW = Math.max(64, Math.round(slot.width));
            const targetH = Math.max(64, Math.round(slot.height));
            const off = document.createElement('canvas');
            off.width = targetW;
            off.height = targetH;
            const octx = off.getContext('2d');
            if (octx) {
              const { drawX, drawY, drawW, drawH } = computeSlotImageTransform(
                { ...slot, x: 0, y: 0, width: targetW, height: targetH },
                iw,
                ih,
                'cover',
                entry.adj.panX,
                entry.adj.panY
              );
              octx.imageSmoothingEnabled = true;
              octx.imageSmoothingQuality = 'high';
              octx.drawImage(img, drawX, drawY, drawW, drawH);
              return {
                photo: entry.photo,
                renderedSrc: off.toDataURL('image/jpeg', 0.95),
                width: targetW,
                height: targetH,
                adjustment: { ...entry.adj, fitMode: 'contain' as const, panX: 0, panY: 0 },
              };
            }
          }

          return {
            photo: entry.photo,
            renderedSrc: entry.photo.src,
            width: iw,
            height: ih,
            adjustment: entry.adj,
          };
        })
      );

      const projName =
        config.titleText.trim() && config.titleText.trim() !== '摄影联画作品'
          ? `${currentModeDef.name.split(' ')[0]} · ${config.titleText.trim()}`
          : `${currentModeDef.name.split(' ')[0]}作品`;

      const { state, primaryLayerId } = buildProjectStateFromLayout({
        projectName: projName,
        spec,
        slotAssets,
      });

      // Generate thumbnail preview for Document tab / Filmstrip
      const thumbCanvas = document.createElement('canvas');
      drawSpecPreviewToCanvas(
        thumbCanvas,
        spec,
        resolvedSlots,
        loadedImgsRef.current,
        Math.min(1, 360 / Math.max(spec.canvasWidth, spec.canvasHeight))
      );

      onCreateProjectDoc(
        state,
        primaryLayerId,
        thumbCanvas.toDataURL('image/jpeg', 0.85)
      );
      onClose();
      onToast(`已将「${currentModeDef.name}」生成为可编辑多图层画布`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成排版图层失败', 'error');
    } finally {
      setIsBuilding(false);
    }
  };

  const handleExportImage = async (fmt: 'jpeg' | 'png') => {
    setIsBuilding(true);
    try {
      const fullCanvas = document.createElement('canvas');
      drawSpecPreviewToCanvas(
        fullCanvas,
        spec,
        resolvedSlots,
        loadedImgsRef.current,
        1
      );
      const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
      const blob = await new Promise<Blob>((resolve, reject) => {
        fullCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('排版图导出失败'))),
          mime,
          fmt === 'jpeg' ? 0.94 : undefined
        );
      });
      const cleanName = (config.titleText.trim() || currentModeDef.name).replace(
        /[\\/:*?"<>|]/g,
        '_'
      );
      triggerFileDownload(blob, `${cleanName}.${fmt === 'png' ? 'png' : 'jpg'}`);
      onToast(`已导出高分辨率拼图 (${spec.canvasWidth}×${spec.canvasHeight} px)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '拼图导出失败', 'error');
    } finally {
      setIsBuilding(false);
    }
  };

  const activeSlot = resolvedSlots[activeSlotIndex];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="摄影拼图与作品排版工坊"
      data-testid="photo-layout-modal"
      data-layout-mode={config.mode}
      className="fixed inset-0 z-[105] bg-[#0F1115] text-[#F1F3F5] flex flex-col overflow-hidden select-none"
    >
      <input
        ref={localFileInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.nef,.arw,.cr2,.cr3,.raf,.dng,image/*"
        className="hidden"
        onChange={handleImportLocalForLayout}
      />

      {/* Top Header */}
      <header className="h-12 bg-[#16181E] border-b border-white/[0.08] px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <LayoutGrid className="w-4 h-4 text-amber-300 shrink-0" />
          <h2 className="text-sm font-semibold text-white whitespace-nowrap">
            摄影组合与作品排版工坊
          </h2>
          <span className="hidden lg:inline text-xs text-[#8E96A4] truncate">
            {currentModeDef.shortDesc} · {spec.canvasWidth}×{spec.canvasHeight} px
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBuilding}
            onClick={() => void handleExportImage('jpeg')}
            className="px-2.5 py-1.5 rounded bg-[#222631] hover:bg-[#2C3140] border border-white/[0.1] text-xs text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>导出 JPEG</span>
          </button>
          <button
            type="button"
            disabled={isBuilding}
            onClick={() => void handleExportImage('png')}
            className="px-2.5 py-1.5 rounded bg-[#222631] hover:bg-[#2C3140] border border-white/[0.1] text-xs text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>导出 PNG</span>
          </button>
          <button
            type="button"
            disabled={isBuilding}
            onClick={() => void handleBuildToEditableLayers()}
            className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{isBuilding ? '正在生成...' : '生成到画布（独立图层）'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded bg-[#242833] hover:bg-[#303544] border border-white/[0.1] text-xs text-[#E4E7EC] flex items-center gap-1 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>关闭</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Mode & Style Sidebar */}
        <aside className="w-80 bg-[#14161B] border-r border-white/[0.08] p-3.5 overflow-y-auto studio-scroll space-y-4 shrink-0">
          {/* 1. 8 Photography Modes */}
          <section className="space-y-2">
            <span className="text-xs font-semibold text-white block">
              摄影排版样式 (8 种经典表达)
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {PHOTO_LAYOUT_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMode(m.id)}
                  className={`px-2 py-2 rounded-lg border text-left transition-colors ${
                    config.mode === m.id
                      ? 'bg-blue-600/20 border-blue-500 text-white font-semibold'
                      : 'bg-[#191C24] border-white/[0.08] text-[#C8CDD6] hover:border-white/25'
                  }`}
                >
                  <div className="text-[11px] truncate">{m.name}</div>
                </button>
              ))}
            </div>
          </section>

          {/* 2. Sub-variant & Canvas Aspect */}
          <section className="space-y-2 pt-3 border-t border-white/[0.08]">
            {currentModeDef.variants.length > 1 && (
              <div className="space-y-1.5">
                <span className="text-[11px] text-[#8E96A4] block">构图变体</span>
                <div className="grid grid-cols-1 gap-1">
                  {currentModeDef.variants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setConfig((c) => ({ ...c, variant: v.id }));
                        setSlotAdjs(seedSlotsForMode(config.mode, v.slotCount));
                        setActiveSlotIndex(0);
                      }}
                      className={`px-2.5 py-1.5 rounded text-xs text-left border flex items-center justify-between ${
                        config.variant === v.id
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#191C24] border-white/[0.08] text-[#C8CDD6]'
                      }`}
                    >
                      <span>{v.label}</span>
                      <span className="text-[10px] font-mono-tabular text-[#8E96A4]">
                        {v.slotCount} 图
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="layout-canvas-preset" className="text-[11px] text-[#8E96A4]">
                画布画幅比例
              </label>
              <select
                id="layout-canvas-preset"
                value={config.canvasPreset}
                onChange={(e) =>
                  setConfig((c) => ({
                    ...c,
                    canvasPreset: e.target.value as LayoutCanvasPresetId,
                  }))
                }
                className="w-full bg-[#101216] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-white"
              >
                {LAYOUT_CANVAS_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* 3. Matte Background, Padding & Gap */}
          <section className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-semibold text-white block">画框留白与卡纸底色</span>
            <div className="flex items-center gap-2">
              {BG_SWATCHES.map((sw) => (
                <button
                  key={sw.color}
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, backgroundColor: sw.color }))}
                  aria-label={sw.label}
                  title={sw.label}
                  className={`w-6 h-6 rounded-md border transition-transform ${
                    config.backgroundColor.toUpperCase() === sw.color
                      ? 'ring-2 ring-blue-400 scale-110 border-white'
                      : 'border-white/25'
                  }`}
                  style={{ backgroundColor: sw.color }}
                />
              ))}
              <input
                type="color"
                aria-label="自定义排版背景色"
                value={config.backgroundColor}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, backgroundColor: e.target.value }))
                }
                className="w-7 h-6 rounded bg-transparent border border-white/20 cursor-pointer"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#8E96A4]">外框留白 (Padding)</span>
                <span className="font-mono-tabular text-white">{config.paddingPx}px</span>
              </div>
              <input
                type="range"
                min={24}
                max={360}
                value={config.paddingPx}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, paddingPx: Number(e.target.value) }))
                }
                className="studio-slider w-full"
              />
            </div>

            {slotCount > 1 && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E96A4]">照片间距 (Gap)</span>
                  <span className="font-mono-tabular text-white">{config.gapPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={160}
                  value={config.gapPx}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, gapPx: Number(e.target.value) }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            )}
          </section>

          {/* 4. Typography, EXIF Plaque & Film Accents */}
          <section className="space-y-2 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-semibold text-white block">策展文字与铭牌标注</span>
            <input
              type="text"
              aria-label="作品主标题"
              placeholder="标题 / 展览名"
              value={config.titleText}
              onChange={(e) =>
                setConfig((c) => ({ ...c, titleText: e.target.value }))
              }
              className="w-full bg-[#101216] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-white"
            />
            {(config.mode === 'portfolio' || config.mode === 'exhibition') && (
              <input
                type="text"
                aria-label="作品副标题"
                placeholder="副标题 / 年份或印刷说明"
                value={config.subtitleText}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, subtitleText: e.target.value }))
                }
                className="w-full bg-[#101216] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-white"
              />
            )}
            {config.mode === 'film-contact' && (
              <input
                type="text"
                aria-label="胶片片头标识"
                value={config.filmStockLabel}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, filmStockLabel: e.target.value }))
                }
                className="w-full bg-[#101216] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs font-mono-tabular text-amber-300"
              />
            )}
            {config.mode === 'before-after' && (
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  aria-label="原图角标文字"
                  value={config.beforeLabel}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, beforeLabel: e.target.value }))
                  }
                  className="bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-[11px] font-mono-tabular text-white"
                />
                <input
                  type="text"
                  aria-label="调色后角标文字"
                  value={config.afterLabel}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, afterLabel: e.target.value }))
                  }
                  className="bg-[#101216] border border-white/[0.1] rounded px-2 py-1 text-[11px] font-mono-tabular text-white"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <label className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#191C24] border border-white/[0.06] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showCaptions}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, showCaptions: e.target.checked }))
                  }
                  className="accent-blue-500"
                />
                <span>显示标题文字</span>
              </label>
              <label className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#191C24] border border-white/[0.06] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showExifLine}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, showExifLine: e.target.checked }))
                  }
                  className="accent-blue-500"
                />
                <span>显示相机 EXIF</span>
              </label>
              <label className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#191C24] border border-white/[0.06] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showFrameRule}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, showFrameRule: e.target.checked }))
                  }
                  className="accent-blue-500"
                />
                <span>画框细边线</span>
              </label>
              {config.mode === 'film-contact' && (
                <label className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#191C24] border border-white/[0.06] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showFilmPickMarks}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        showFilmPickMarks: e.target.checked,
                      }))
                    }
                    className="accent-rose-500"
                  />
                  <span>红笔精选圈注</span>
                </label>
              )}
            </div>
          </section>
        </aside>

        {/* Center Live Layout Canvas & Slot Controls */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0B0C0F]">
          <div className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-auto">
            <canvas
              ref={canvasRef}
              data-testid="photo-layout-canvas"
              data-slot-count={spec.slots.length}
              style={{
                maxHeight: 'calc(100vh - 260px)',
                maxWidth: '100%',
                width: 'auto',
                height: 'auto',
              }}
              className="shadow-[0_24px_70px_rgba(0,0,0,0.8)] ring-1 ring-white/15 rounded-xs"
            />
          </div>

          {/* Bottom Slot Inspector & Photo Picker Bar */}
          <div className="h-[132px] bg-[#14161B] border-t border-white/[0.08] px-3 py-2 flex items-center gap-3 shrink-0">
            {/* Active Slot Selector & Fit/Pan */}
            <div className="w-72 h-full flex flex-col justify-between pr-3 border-r border-white/[0.08] shrink-0">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1 overflow-x-auto studio-scroll">
                  {Array.from({ length: slotCount }, (_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActiveSlotIndex(idx)}
                      className={`px-2 py-1 rounded text-[11px] font-mono-tabular whitespace-nowrap ${
                        activeSlotIndex === idx
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'bg-[#1E222B] text-[#B5BBC6] hover:text-white'
                      }`}
                    >
                      槽位 {idx + 1}
                    </button>
                  ))}
                </div>
                {slotCount > 1 && (
                  <button
                    type="button"
                    onClick={handleSwapSlots}
                    title="与下一槽位交换照片"
                    className="p-1 rounded bg-[#1E222B] hover:bg-[#2A303D] text-[#D0D5DD] shrink-0"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {activeSlot && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#8E96A4] truncate">
                      {activeSlot.photo?.title || '未选照片'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setSlotAdjs((prev) =>
                            prev.map((s, i) =>
                              i === activeSlotIndex
                                ? {
                                    ...s,
                                    fitMode:
                                      s.fitMode === 'cover' ? 'contain' : 'cover',
                                  }
                                : s
                            )
                          )
                        }
                        className="px-2 py-0.5 rounded bg-[#222631] border border-white/[0.08] text-white"
                      >
                        {activeSlot.adj.fitMode === 'cover' ? '裁切填满' : '完整适应'}
                      </button>
                      <button
                        type="button"
                        onClick={() => localFileInputRef.current?.click()}
                        className="px-1.5 py-0.5 rounded bg-[#222631] hover:bg-[#2C3140] border border-white/[0.08] text-blue-300 flex items-center gap-1"
                        title="导入本地图片填充此槽位"
                      >
                        <ImagePlus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {activeSlot.adj.fitMode === 'cover' && (
                    <div className="flex items-center gap-2 text-[10px] text-[#8E96A4]">
                      <MoveHorizontal className="w-3 h-3 shrink-0" />
                      <span>微调偏移</span>
                      <input
                        type="range"
                        min={-100}
                        max={100}
                        value={Math.round(activeSlot.adj.panX * 100)}
                        onChange={(e) => {
                          const v = Number(e.target.value) / 100;
                          setSlotAdjs((prev) =>
                            prev.map((s, i) =>
                              i === activeSlotIndex ? { ...s, panX: v } : s
                            )
                          );
                        }}
                        className="studio-slider flex-1"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="text-[10px] text-[#7D8594] flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                <span className="truncate">点击右侧照片即可填入当前「槽位 {activeSlotIndex + 1}」</span>
              </div>
            </div>

            {/* Candidate Photo Strip */}
            <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full py-0.5">
              {photoPool.map((p) => {
                const isSelectedForActive =
                  resolvedSlots[activeSlotIndex]?.photo?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setSlotAdjs((prev) =>
                        prev.map((s, i) =>
                          i === activeSlotIndex ? { ...s, photoId: p.id } : s
                        )
                      )
                    }
                    className={`h-full w-[132px] rounded-lg border p-1 flex flex-col justify-between shrink-0 text-left transition-colors ${
                      isSelectedForActive
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#191C24] border-white/[0.08] text-[#B5BBC6] hover:border-white/25'
                    }`}
                  >
                    <div className="flex-1 w-full rounded overflow-hidden bg-black/40 relative">
                      {p.src ? (
                        <img
                          src={getRegisteredRawThumbnail(p.src) || p.src}
                          alt={p.title}
                          className="w-full h-full object-cover"
                        />
                      ) : null}
                      {p.isEditedVariant === false && (
                        <span className="absolute top-1 left-1 px-1 py-0.2 rounded bg-black/75 text-[9px] font-mono-tabular text-amber-300">
                          原图
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] truncate pt-1" title={p.title}>
                      {p.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};
