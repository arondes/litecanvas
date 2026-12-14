import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrushMask, createProjectFromImage, duplicateLocalMask, resetLocalMaskAdjustments } from './projectOps';
import { evaluateMaskAlphaAt } from './adjustments';
import { ByteBudgetLruCache } from './renderCache';
import {
  BUILTIN_EXPORT_PRESETS,
  computeScaledDimensionsForLongEdge,
  formatBatchExportFilename,
  getExtensionForFormat,
  resolveExportExifSource,
  summarizeExportMetadataPolicy,
} from './exportPresets';
import {
  collectNonPortableAssetNames,
  computeWorkspaceAutosaveSignature,
  resetAutosaveIncrementalState,
  saveAutosaveWorkspace,
} from '../utils/storage';
import { resolvePackageBin } from '../../electron/cli.mjs';

test('ByteBudgetLruCache promotes hits and evicts by entry count and byte budget', () => {
  const cache = new ByteBudgetLruCache<string>({ maxEntries: 3, maxBytes: 4096 });
  cache.set('a', 'val-a', 1500);
  cache.set('b', 'val-b', 1500);
  assert.equal(cache.get('a'), 'val-a'); // 'a' becomes MRU; 'b' is LRU
  cache.set('c', 'val-c', 1500); // 1500+1500+1500 = 4500 > 4096 => evicts 'b'

  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 'val-a');
  assert.equal(cache.get('c'), 'val-c');

  // Entry cap eviction
  cache.set('d', 'val-d', 500);
  cache.set('e', 'val-e', 500); // forces 4 entries if not evicted -> maxEntries=3
  const stats = cache.getStats();
  assert.ok(stats.entries <= 3);
  assert.ok(stats.totalBytes <= 4096);
  assert.ok(stats.evictions >= 2);

  const removed = cache.deleteMatching((key) => key === 'e');
  assert.equal(removed, 1);
  assert.equal(cache.has('e'), false);
});

test('exportPresets computes scaled dimensions, batch templates, and multi-layer EXIF sources', () => {
  assert.ok(BUILTIN_EXPORT_PRESETS.length >= 4);
  assert.equal(getExtensionForFormat('image/tiff'), 'tif');
  assert.equal(getExtensionForFormat('image/jpeg'), 'jpg');

  const scaled = computeScaledDimensionsForLongEdge(6000, 4000, 2048);
  assert.equal(scaled.width, 2048);
  assert.equal(scaled.height, 1365);

  const untouched = computeScaledDimensionsForLongEdge(1200, 800, 2048);
  assert.deepEqual(untouched, { width: 1200, height: 800 });

  const used = new Set<string>();
  const dt = new Date(2026, 11, 15);
  const f1 = formatBatchExportFilename('{date}_{index}_{name}', {
    baseName: 'sunset:fjord.raw',
    index: 0,
    format: 'image/jpeg',
    date: dt,
    usedNames: used,
  });
  const f2 = formatBatchExportFilename('{date}_{index}_{name}', {
    baseName: 'sunset:fjord.raw',
    index: 0,
    format: 'image/jpeg',
    date: dt,
    usedNames: used,
  });
  assert.equal(f1, '20261215_001_sunset_fjord.jpg');
  assert.equal(f2, '20261215_001_sunset_fjord_2.jpg');

  const { state, layerId } = createProjectFromImage({
    name: 'Layer1',
    src: 'data:image/png;base64,AA==',
    width: 1000,
    height: 800,
    exif: {
      fileName: 'a.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 100,
      width: 1000,
      height: 800,
      bitDepth: 8,
      colorProfile: 'sRGB',
      cameraMake: 'Nikon',
      cameraModel: 'Z8',
      gps: { latitude: 1, longitude: 2, altitudeMeters: 10, formatted: '1.0000° N, 2.0000° E' },
    },
  });

  state.assets.asset_b = {
    id: 'asset_b',
    name: 'Layer2',
    src: 'data:image/png;base64,AA==',
    naturalWidth: 1000,
    naturalHeight: 800,
    exif: {
      fileName: 'b.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 100,
      width: 1000,
      height: 800,
      bitDepth: 8,
      colorProfile: 'Display P3',
      cameraMake: 'Leica',
      cameraModel: 'M11',
    },
  };
  state.layers.push({
    ...JSON.parse(JSON.stringify(state.layers[0])),
    id: 'layer_2',
    name: 'Layer2',
    assetId: 'asset_b',
  });

  // Hide first layer so resolver automatically picks visible second layer
  state.layers[0].visible = false;
  const autoResolved = resolveExportExifSource(state);
  assert.equal(autoResolved.selectedLayerId, 'layer_2');
  assert.equal(autoResolved.exif?.cameraModel, 'M11');

  // Explicit preferred layer overrides automatic pick
  const manualResolved = resolveExportExifSource(state, layerId);
  assert.equal(manualResolved.selectedLayerId, layerId);
  assert.equal(manualResolved.exif?.cameraModel, 'Z8');

  const policyKeep = summarizeExportMetadataPolicy(manualResolved.exif, {
    format: 'image/jpeg',
    preserveExif: true,
    stripGps: true,
    embedIcc: true,
    colorSpace: 'Display P3',
  });
  assert.equal(policyKeep.supportsMetadataContainer, true);
  assert.ok(policyKeep.badges.some((b) => b.label === 'GPS 已剥离'));

  const policyWebp = summarizeExportMetadataPolicy(manualResolved.exif, {
    format: 'image/webp',
    preserveExif: true,
    stripGps: false,
    embedIcc: true,
    colorSpace: 'sRGB',
  });
  assert.equal(policyWebp.supportsMetadataContainer, false);
});

test('local brush masks support add + subtract strokes, duplication, and slider reset', () => {
  const mask = createBrushMask(0);
  mask.feather = 0;
  mask.adjustments.exposure = 1.25;
  mask.adjustments.contrast = 22;
  mask.strokes = [
    {
      id: 'st_add',
      mode: 'add',
      size: 160,
      feather: 0,
      points: [{ x: 0.5, y: 0.5 }],
    },
    {
      id: 'st_sub',
      mode: 'subtract',
      size: 60,
      feather: 0,
      points: [{ x: 0.5, y: 0.5 }],
    },
  ];

  // Center is covered by add stroke (r=0.16) then subtracted by erase stroke (r=0.06) -> ~0
  const centerAlpha = evaluateMaskAlphaAt(mask, 0.5, 0.5);
  assert.ok(centerAlpha < 0.05, `expected erased center near 0, got ${centerAlpha}`);

  // Outer ring (dist = 0.10, inside r=0.16, outside r=0.06) remains painted -> > 0.7
  const ringAlpha = evaluateMaskAlphaAt(mask, 0.6, 0.5);
  assert.ok(ringAlpha > 0.7, `expected outer ring > 0.7, got ${ringAlpha}`);

  const dup = duplicateLocalMask(mask);
  assert.notEqual(dup.id, mask.id);
  assert.equal(dup.name, `${mask.name} 副本`);
  assert.equal(dup.strokes?.length, 2);

  const reset = resetLocalMaskAdjustments(dup);
  assert.equal(reset.adjustments.exposure, 0);
  assert.equal(reset.adjustments.contrast, 0);
  assert.equal(reset.strokes?.length, 2); // geometry preserved
});

test('incremental autosave detects non-portable blob assets and skips unchanged revisions', async () => {
  resetAutosaveIncrementalState();
  const { state } = createProjectFromImage({
    name: 'HugeRaw.nef',
    src: 'blob:http://localhost:3000/fake-large-raw',
    width: 6000,
    height: 4000,
  });
  assert.deepEqual(collectNonPortableAssetNames(state), ['HugeRaw.nef']);

  const { state: smallState } = createProjectFromImage({
    name: 'Portable.jpg',
    src: 'data:image/jpeg;base64,AA==',
    width: 800,
    height: 600,
  });
  assert.deepEqual(collectNonPortableAssetNames(smallState), []);

  let writes = 0;
  let capturedNonPortable: string[] | undefined;
  const mockWriter = async (payload: { docs?: Array<{ nonPortableAssetNames?: string[] }> }) => {
    writes += 1;
    capturedNonPortable = payload.docs?.[1]?.nonPortableAssetNames;
  };

  const docEntry = {
    docId: 'doc_1',
    revision: 'rev_1',
    state: smallState,
    isDirty: true,
    thumbnailSrc: 'data:image/jpeg;base64,AA==',
  };
  const blobDocEntry = {
    docId: 'doc_2',
    revision: 'rev_1',
    state,
    isDirty: true,
    thumbnailSrc: 'blob:http://localhost:3000/thumb',
  };

  const sig1 = computeWorkspaceAutosaveSignature([docEntry, blobDocEntry], 0);
  const sig2 = computeWorkspaceAutosaveSignature([docEntry, blobDocEntry], 0);
  assert.equal(sig1, sig2);

  // Without custom writer, matching signature is skipped immediately; with mock writer verify payload & nonPortable metadata
  const res = await saveAutosaveWorkspace([docEntry, blobDocEntry], 0, {
    writer: mockWriter,
  });
  assert.equal(res, 'saved');
  assert.equal(writes, 1);
  assert.deepEqual(capturedNonPortable, ['HugeRaw.nef']);

  // Second call without custom writer sees matching signature and skips IndexedDB write
  const skippedRes = await saveAutosaveWorkspace([docEntry, blobDocEntry], 0);
  assert.equal(skippedRes, 'skipped');
});

test('electron/cli.mjs can be imported safely without executing CLI side effects', () => {
  const tscBin = resolvePackageBin('typescript', 'tsc');
  assert.ok(tscBin.endsWith('tsc'));
});
