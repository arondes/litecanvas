import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  parseProjectBundleFromLcp,
  serializeProjectToLcp,
} from './adjustments';
import {
  applyFilmLabToPixels,
  createDefaultFilmLabConfig,
} from './filmEngine';
import { applyProfileToPixels } from './adjustments';
import {
  buildIccProfileBytes,
  encodeRgbaToTiffBuffer,
  encodeRgbaToTiffBufferAsync,
  parseIccProfileSummary,
} from './exportBinary';
import {
  HistoryManager,
  hydrateSnapshots,
  isDocDirtyAtState,
  serializeSnapshots,
  toEditState,
} from './historyManager';
import {
  buildZipStoreArchive,
  decodeLcpPackageBytes,
  encodeZipLcpContainer,
  externalizeProjectAssetsForZip,
  extractZipStoreArchive,
  isZipContainerBytes,
  rehydrateLcpAssetUris,
} from './lcpContainer';
import { MemoryBudgetCoordinator } from './memoryBudget';
import {
  cloneProjectState,
  createBlankProject,
  createLinearMask,
  createProjectFromImage,
  createStackProject,
  duplicateLayer,
  duplicateLocalMask,
  MAX_CANVAS_DIMENSION,
  resizeProject,
} from './projectOps';
import { ByteBudgetLruCache } from './renderCache';
import {
  computeSafeStackTileHeight,
  DEFAULT_BLEND_PARAMS,
  DEFAULT_DENOISE_PARAMS,
  DEFAULT_FOCUS_PARAMS,
  DEFAULT_HDR_PARAMS,
  fuseStackTiled,
} from './stackFusion';
import {
  computeSourceRowRangeForRefRoi,
  IDENTITY_MATRIX,
  scaleCropRect,
  scaleInverseMatrix,
  scaleInverseMatrixBetweenSizes,
} from './stackRegistration';
import { findLargestEmbeddedJpegInFile } from '../utils/exif';
import { MAX_RAW_FILE_BYTES, validateRawFileSize } from '../utils/rawDecoder';
import {
  resetAutosaveIncrementalState,
  saveAutosaveWorkspace,
} from '../utils/storage';

/* 1. .lcp ZIP v2 self-contained packaging & CRC32 integrity (LC-14) */
test('lcpContainer builds, verifies CRC32, externalizes, and rehydrates ZIP .lcp bundles', async () => {
  const proj = createBlankProject({ name: 'ZIP Test', width: 200, height: 150 });
  proj.assets['raw_asset'] = {
    id: 'raw_asset',
    name: 'DSC0001.ARW',
    src: 'litecanvas-bitmap://raw_1',
    naturalWidth: 200,
    naturalHeight: 150,
  };

  const binaryMap = new Map<string, Uint8Array>();
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const { state: externalizedState, unresolvedNames } = await externalizeProjectAssetsForZip(
    proj,
    async (asset) => (asset.id === 'raw_asset' ? { bytes: fakePng, ext: 'png' } : null),
    binaryMap
  );
  assert.deepEqual(unresolvedNames, []);
  assert.equal(externalizedState.assets['raw_asset'].src, 'lcp-asset://assets/raw_asset.png');
  assert.equal(binaryMap.size, 1);

  const lcpJson = serializeProjectToLcp(externalizedState);
  const zipBytes = encodeZipLcpContainer(lcpJson, binaryMap);
  assert.equal(isZipContainerBytes(zipBytes), true);

  const decoded = decodeLcpPackageBytes(zipBytes);
  assert.equal(decoded.isZipContainer, true);
  assert.ok(decoded.assets.has('lcp-asset://assets/raw_asset.png'));

  const bundle = parseProjectBundleFromLcp(decoded.rawJson);
  const rehydrated = rehydrateLcpAssetUris(
    bundle,
    decoded.assets,
    (_uri, data) => `blob:rehydrated-${data.byteLength}`
  );
  assert.equal(rehydrated.kind, 'single');
  if (rehydrated.kind === 'single') {
    assert.equal(rehydrated.state.assets['raw_asset'].src, 'blob:rehydrated-8');
  }

  // Corrupt a payload byte inside ZIP and verify CRC32 fails loudly
  const corrupted = new Uint8Array(zipBytes);
  const files = extractZipStoreArchive(zipBytes);
  assert.ok(files.has('manifest.json'));
  const rawArchive = buildZipStoreArchive([{ name: 'a.bin', data: new Uint8Array([10, 20, 30]) }]);
  rawArchive[35] ^= 0xff; // flip data byte
  assert.throws(() => extractZipStoreArchive(rawArchive), /CRC32/);
  assert.ok(corrupted.length > 0);
});

/* 2. Dirty state via savedHistoryId + snapshot stackDocument preservation (LC-05 / P0-2 / LC-15) */
test('isDocDirtyAtState stays dirty when undone past save point and snapshots preserve stackDocument', () => {
  // Saved at step 1 (historyId=2), then undone back to index 0 (historyId=1)
  assert.equal(isDocDirtyAtState(2, 2, 0, 0), false);
  assert.equal(isDocDirtyAtState(2, 1, 0, 0), true);
  // Snapshot renamed or created bumps snapshotRevision
  assert.equal(isDocDirtyAtState(2, 2, 1, 0), true);
  assert.equal(isDocDirtyAtState(2, 2, 1, 1), false);

  const stackProj = createStackProject({
    title: 'HDR Stack',
    sourceAssets: [
      {
        id: 'f0',
        name: 'f0.jpg',
        src: 'data:image/png;base64,AA==',
        naturalWidth: 100,
        naturalHeight: 80,
      },
    ],
    resultAsset: {
      name: 'stack.png',
      src: 'data:image/png;base64,AA==',
      width: 100,
      height: 80,
    },
    stackMetadata: {
      version: '1.0',
      mode: 'hdr',
      referenceAssetId: 'f0',
      cropMode: 'auto_common',
      sourceFrames: [
        {
          assetId: 'f0',
          name: 'f0.jpg',
          width: 100,
          height: 80,
          included: true,
          sharpnessScore: 20,
          featureCount: 30,
          exposureMean: 120,
          evEstimate: 0,
          inverseMatrix: [...IDENTITY_MATRIX],
          alignment: {
            success: true,
            isReference: true,
            matchCount: 32,
            inlierCount: 30,
            inlierRatio: 0.94,
            reprojectionError: 0.4,
            overlapRatio: 0.99,
            confidence: 0.95,
            transformType: 'affine',
            estimatedShiftPx: { dx: 0, dy: 0 },
            estimatedRotationDeg: 0,
            estimatedScale: 1,
            eccRefined: true,
          },
        },
      ],
      cropRect: { x: 2, y: 3, width: 96, height: 74 },
      detector: 'orb',
      transformModel: 'affine',
      eccRefine: true,
      autoAlign: true,
      focusParams: { ...DEFAULT_FOCUS_PARAMS },
      hdrParams: { ...DEFAULT_HDR_PARAMS },
      denoiseParams: { ...DEFAULT_DENOISE_PARAMS },
      blendParams: { ...DEFAULT_BLEND_PARAMS },
      sequenceAnalysis: {
        frameCount: 1,
        recommendedReferenceIndex: 0,
        sizeConsistent: true,
        hasExposureSpread: true,
        evRange: 2,
        hasMotionRisk: false,
        recommendedMode: 'hdr',
        warnings: [],
      },
    },
  });

  const snapState = toEditState(stackProj.state, stackProj.layerId);
  const serialized = serializeSnapshots([
    {
      id: 'snap_1',
      name: 'Stack v1',
      createdAt: 123,
      summary: 'HDR',
      state: snapState,
    },
  ]);
  assert.equal(serialized[0].stackDocument?.mode, 'hdr');
  assert.deepEqual(serialized[0].stackDocument?.cropRect, { x: 2, y: 3, width: 96, height: 74 });

  const hydrated = hydrateSnapshots(serialized, stackProj.state.assets);
  assert.equal(hydrated[0].state.stackDocument?.mode, 'hdr');
  assert.equal(hydrated[0].state.stackDocument?.sourceFrames.length, 1);
  // Mutating hydrated snapshot must not mutate serialized copy
  hydrated[0].state.stackDocument!.cropRect.x = 999;
  assert.equal(serialized[0].stackDocument?.cropRect.x, 2);
});

/* 3. Stack Studio full-res proxy-to-full matrix scaling & tiled fusion (LC-10) */
test('Stack registration matrix scaling and fuseStackTiled preserve full resolution cleanly', async () => {
  // Translation in 720px proxy space (dx=10, dy=5) scaled 4x to 2880px full resolution => dx=40, dy=20
  const proxyM: [number, number, number, number, number, number, number, number, number] = [
    1, 0, 10,
    0, 1, 5,
    0, 0, 1,
  ];
  const fullM = scaleInverseMatrix(proxyM, 0.25, 0.25);
  assert.ok(Math.abs(fullM[2] - 40) < 1e-6);
  assert.ok(Math.abs(fullM[5] - 20) < 1e-6);

  const fullBetween = scaleInverseMatrixBetweenSizes(
    proxyM,
    720,
    480,
    2880,
    1920,
    720,
    480,
    2880,
    1920
  );
  assert.ok(Math.abs(fullBetween[2] - 40) < 1e-6);
  assert.ok(Math.abs(fullBetween[5] - 20) < 1e-6);

  const scaledCrop = scaleCropRect({ x: 10, y: 20, width: 700, height: 440 }, 720, 480, 2880, 1920);
  assert.deepEqual(scaledCrop, { x: 40, y: 80, width: 2800, height: 1760 });

  const range = computeSourceRowRangeForRefRoi(fullM, 100, 100, 200, 120, 2880, 1920, 4);
  assert.equal(range.srcY, 116); // 100 + 20 - 4
  assert.equal(range.srcH, 128); // 120 + 2*pad(4)

  const safeTileH = computeSafeStackTileHeight(6000, 4000, 6, 'hdr');
  assert.ok(safeTileH >= 64 && safeTileH < 4000);

  // Tiled fusion recombining 2 frames over a cropped region
  const makeSolid = (w: number, h: number, v: number) => {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = v;
      out[i * 4 + 1] = v;
      out[i * 4 + 2] = v;
      out[i * 4 + 3] = 255;
    }
    return out;
  };

  let progressCalls = 0;
  const fused = await fuseStackTiled({
    fullWidth: 160,
    fullHeight: 140,
    cropRect: { x: 10, y: 8, width: 120, height: 110 },
    frameCount: 2,
    referenceIndex: 0,
    params: {
      mode: 'blend',
      focusParams: { ...DEFAULT_FOCUS_PARAMS },
      hdrParams: { ...DEFAULT_HDR_PARAMS },
      denoiseParams: { ...DEFAULT_DENOISE_PARAMS },
      blendParams: { blendMethod: 'average', opacity: 1 },
    },
    fetchTileFrames: async (_x, _y, w, h) => [
      {
        assetId: 'a',
        name: 'a',
        rgba: makeSolid(w, h, 100),
        validMask: new Uint8Array(w * h).fill(1),
        evEstimate: 0,
      },
      {
        assetId: 'b',
        name: 'b',
        rgba: makeSolid(w, h, 200),
        validMask: new Uint8Array(w * h).fill(1),
        evEstimate: 0,
      },
    ],
    onProgress: () => {
      progressCalls += 1;
    },
  });
  assert.equal(fused.width, 120);
  assert.equal(fused.height, 110);
  assert.ok(progressCalls >= 1);
  assert.ok(Math.abs(fused.rgba[0] - 150) <= 1);
});

/* 4. ICC wtpt D50 compliance across all spaces (LC-17) */
test('buildIccProfileBytes embeds D50 wtpt across sRGB, Display P3, and Adobe RGB', () => {
  for (const space of ['sRGB', 'Display P3', 'Adobe RGB'] as const) {
    const icc = buildIccProfileBytes(space);
    const summary = parseIccProfileSummary(icc);
    assert.equal(summary.signature, 'acsp');
    assert.ok(summary.whitePointXyz, `${space} missing wtpt`);
    assert.ok(Math.abs(summary.whitePointXyz[0] - 0.9642) < 0.001);
    assert.ok(Math.abs(summary.whitePointXyz[1] - 1.0) < 0.001);
    assert.ok(Math.abs(summary.whitePointXyz[2] - 0.8249) < 0.001);
  }
});

/* 5. TIFF 3-ch RGB opaque / 4-ch ExtraSamples=2 / async multi-strip & abort (LC-18 / LC-19 / P0-4) */
function readTiffIfd0Tags(buf: ArrayBuffer): Map<number, { type: number; count: number; value: number }> {
  const dv = new DataView(buf);
  const ifdOff = dv.getUint32(4, true);
  const count = dv.getUint16(ifdOff, true);
  const tags = new Map<number, { type: number; count: number; value: number }>();
  for (let i = 0; i < count; i++) {
    const base = ifdOff + 2 + i * 12;
    const tag = dv.getUint16(base, true);
    const type = dv.getUint16(base + 2, true);
    const cnt = dv.getUint32(base + 4, true);
    const value = type === 3 && cnt === 1 ? dv.getUint16(base + 8, true) : dv.getUint32(base + 8, true);
    tags.set(tag, { type, count: cnt, value });
  }
  return tags;
}

test('TIFF encoder uses 3-ch RGB when opaque, ExtraSamples=2 when transparent, and honors AbortSignal', async () => {
  const opaque = new Uint8ClampedArray([
    10, 20, 30, 255,
    40, 50, 60, 255,
    70, 80, 90, 255,
    100, 110, 120, 255,
  ]);
  const tiffOpaque = encodeRgbaToTiffBuffer(opaque, 2, 2, { dpi: 300, bitDepth: 8 });
  const tagsOpaque = readTiffIfd0Tags(tiffOpaque);
  assert.equal(tagsOpaque.get(277)?.value, 3); // SamplesPerPixel = 3
  assert.equal(tagsOpaque.has(338), false); // No ExtraSamples when opaque

  const withAlpha = new Uint8ClampedArray(opaque);
  withAlpha[3] = 128;
  const tiffAlpha = await encodeRgbaToTiffBufferAsync(withAlpha, 2, 2, {
    dpi: 300,
    bitDepth: 16,
  });
  const tagsAlpha = readTiffIfd0Tags(tiffAlpha);
  assert.equal(tagsAlpha.get(277)?.value, 4); // SamplesPerPixel = 4
  assert.equal(tagsAlpha.get(338)?.value, 2); // ExtraSamples = 2 (Unassociated alpha)

  // Multi-strip trigger (> 256 KB) & abort check
  const bigW = 1024;
  const bigH = 128;
  const bigRgba = new Uint8ClampedArray(bigW * bigH * 4).fill(255);
  const multiTiff = await encodeRgbaToTiffBufferAsync(bigRgba, bigW, bigH, {
    dpi: 72,
    bitDepth: 8,
  });
  const multiTags = readTiffIfd0Tags(multiTiff);
  assert.ok((multiTags.get(273)?.count ?? 1) > 1);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => encodeRgbaToTiffBufferAsync(bigRgba, bigW, bigH, { dpi: 72, signal: ac.signal }),
    (err: Error) => err.name === 'AbortError'
  );
});

/* 6. ByteBudgetLruCache NaN/maxEntry guards & MemoryBudgetCoordinator eviction (LC-04 / LC-21) */
test('ByteBudgetLruCache guards invalid sizes and MemoryBudgetCoordinator evicts by priority', () => {
  const evicted: string[] = [];
  const cache = new ByteBudgetLruCache<string>({
    maxEntries: 4,
    maxBytes: 4096,
    maxEntryBytes: 2048,
    onEvict: (_v, k) => evicted.push(k),
  });

  assert.equal(cache.set('nan', 'x', Number.NaN), false);
  assert.equal(cache.set('neg', 'x', -10), false);
  assert.equal(cache.set('oversize', 'x', 3000), false);
  assert.ok(evicted.includes('oversize'));

  cache.set('a', 'va', 1500);
  cache.set('b', 'vb', 1500);
  assert.equal(cache.getStats().totalBytes, 3000);

  const coord = new MemoryBudgetCoordinator(4 * 1024 * 1024);
  let lowBytes = 3 * 1024 * 1024;
  let highBytes = 3 * 1024 * 1024;
  coord.register({
    id: 'low_prio',
    priority: 10,
    getBytes: () => lowBytes,
    reclaimToBytes: (t) => {
      const drop = Math.max(0, lowBytes - t);
      lowBytes -= drop;
      return drop;
    },
  });
  coord.register({
    id: 'high_prio',
    priority: 30,
    getBytes: () => highBytes,
    reclaimToBytes: (t) => {
      const drop = Math.max(0, highBytes - t);
      highBytes -= drop;
      return drop;
    },
  });

  const reclaimed = coord.enforce(0);
  assert.equal(reclaimed, 2 * 1024 * 1024);
  assert.equal(lowBytes, 1 * 1024 * 1024); // low priority evicted first
  assert.equal(highBytes, 3 * 1024 * 1024); // high priority untouched
});

/* 7. RAW size pre-check & bounded sliced JPEG scanner (LC-16) */
test('validateRawFileSize rejects oversized RAWs and findLargestEmbeddedJpegInFile scans bounded slices', async () => {
  assert.throws(() => validateRawFileSize({ name: 'empty.nef', size: 0 }), RangeError);
  assert.throws(
    () => validateRawFileSize({ name: 'huge.cr3', size: MAX_RAW_FILE_BYTES + 1 }),
    RangeError
  );
  assert.doesNotThrow(() => validateRawFileSize({ name: 'ok.arw', size: 42 * 1024 * 1024 }));

  // Construct synthetic >32MB Blob containing a minimal valid JPEG SOF0 header near the end
  const jpeg = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0xb0, 0x06, 0x40, 0x03, 0x01, 0x11, 0x00, // SOF0 1600x1200
    0xff, 0xd9, // EOI
  ]);
  const pad = new Uint8Array(33 * 1024 * 1024);
  const blob = new Blob([pad, jpeg]);
  const found = await findLargestEmbeddedJpegInFile(blob, {
    chunkBytes: 8 * 1024 * 1024,
  });
  assert.ok(found);
  assert.equal(found.width, 1600);
  assert.equal(found.height, 1200);
});

/* 8. Single-writer autosave serialization & stale generation discard (LC-07 / LC-24) */
test('saveAutosaveWorkspace serializes concurrent writes, drops superseded generations, and reports errors', async () => {
  resetAutosaveIncrementalState();
  const doc1 = createBlankProject({ name: 'Doc 1', width: 100, height: 100 });
  const doc2 = createBlankProject({ name: 'Doc 2', width: 100, height: 100 });

  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const writtenNames: string[] = [];

  const p1 = saveAutosaveWorkspace([{ docId: 'd1', revision: 'r1', state: doc1 }], 0, {
    writer: async (payload) => {
      await firstGate;
      writtenNames.push(payload.projectName ?? '');
    },
  });
  const p2 = saveAutosaveWorkspace([{ docId: 'd1', revision: 'r2', state: doc2 }], 0, {
    writer: async (payload) => {
      writtenNames.push(payload.projectName ?? '');
    },
  });

  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  // First generation is discarded immediately once superseded by p2
  assert.equal(r1, 'skipped');
  assert.equal(r2, 'saved');
  assert.deepEqual(writtenNames, ['Doc 2']);

  let capturedErr = '';
  const errRes = await saveAutosaveWorkspace([{ docId: 'd1', revision: 'r3', state: doc2 }], 0, {
    writer: async () => {
      throw new Error('quota exceeded');
    },
    onError: (err) => {
      capturedErr = err.message;
    },
  });
  assert.equal(errRes, 'error');
  assert.equal(capturedErr, 'quota exceeded');
});

/* 9. Structural cloning & canvas dimension NaN/Infinity/ceiling validation (LC-history / LC-26) */
test('structural cloning isolates mutations and canvas dimensions sanitize NaN/Infinity/ceiling', () => {
  const proj = createBlankProject({ width: Number.NaN, height: Number.POSITIVE_INFINITY });
  assert.equal(proj.project.width, 1920);
  assert.equal(proj.project.height, 1080);

  const clamped = createBlankProject({ width: 99999, height: 2 });
  assert.equal(clamped.project.width, MAX_CANVAS_DIMENSION);
  assert.equal(clamped.project.height, 16);

  const resized = resizeProject(proj, { width: 50000, height: Number.NaN, mode: 'canvas', dpi: 300 });
  assert.equal(resized.project.width, MAX_CANVAS_DIMENSION);
  assert.equal(resized.project.height, 1080);

  const masked = createLinearMask(0, { x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 });
  const maskedCopy = duplicateLocalMask(masked);
  maskedCopy.adjustments.exposure = 1.5;
  assert.equal(masked.adjustments.exposure, -0.4);

  const withImg = createProjectFromImage({
    name: 'Layer Test',
    src: 'data:image/png;base64,AA==',
    width: 200,
    height: 120,
  }).state;
  const copy = cloneProjectState(withImg);
  copy.layers[0].name = 'Mutated';
  assert.notEqual(withImg.layers[0].name, 'Mutated');

  const dup = duplicateLayer(withImg, withImg.layers[0].id);
  assert.ok(dup.layerId);
  assert.notEqual(dup.layerId, withImg.layers[0].id);

  const hm = new HistoryManager(withImg, 'Init', { actionType: 'open_image' });
  const ser = hm.toSerialized();
  const restored = HistoryManager.fromSerialized(ser, withImg.assets);
  assert.ok(restored);
  assert.equal(restored.entries.length, 1);
  assert.equal(restored.entries[0].afterState.project.width, 200);
});

/* 10. Film Lab single-application parity (LC-20) */
test('applyProfileToPixels runs Film Lab stage exactly once when profile is otherwise neutral', () => {
  const w = 16;
  const h = 16;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    src[i * 4] = (i * 11) % 256;
    src[i * 4 + 1] = (i * 17) % 256;
    src[i * 4 + 2] = (i * 23) % 256;
    src[i * 4 + 3] = 255;
  }

  const filmLab = createDefaultFilmLabConfig();
  filmLab.enabled = true;
  filmLab.presetId = 'film_1990_portrait';
  filmLab.presetIntensity = 85;
  filmLab.seed = 4242;

  const direct = new Uint8ClampedArray(src);
  applyFilmLabToPixels(direct, w, h, filmLab);

  const prof = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: null, intensity: 100 },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    filmLab
  );
  const viaProfile = new Uint8ClampedArray(src.length);
  applyProfileToPixels(src, viaProfile, w, h, prof);

  assert.deepEqual(Array.from(viaProfile), Array.from(direct));
});
