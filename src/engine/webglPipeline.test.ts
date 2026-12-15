import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_MASK_ADJUSTMENTS,
  isSafeProjectAssetSrc,
} from './adjustments';
import { estimateDehazeAtmosphere } from './colorScience';
import { createBlankProject } from './projectOps';
import { ByteBudgetLruCache } from './renderCache';
import { isRawBitmapUri } from '../utils/rawBitmapCache';
import { collectNonPortableAssetNames } from '../utils/storage';
import {
  canRunFilmLabOnGpu,
  createDefaultFilmLabConfig,
  prepareFilmLabGpuUniforms,
} from './filmEngine';
import {
  buildBrushMaskTextureBytes,
  computeExportTileGrid,
  computeScaledPreviewDimensions,
  computeViewportRoiRect,
  DETAIL_FRAG_SRC,
  encodeLocalMasks,
  encodePointColorUniforms,
  FILM_FRAG_SRC,
  GLOW_BLUR_FRAG_SRC,
  GLOW_EXTRACT_FRAG_SRC,
  GRADE_FRAG_SRC,
  isWebGL2ProfileSupported,
  MAX_GPU_BRUSH_MASKS,
  MAX_GPU_MASKS,
  MAX_GPU_POINT_COLORS,
  packCurveLutRgba,
  TEX_BLUR_FRAG_SRC,
  VERTEX_SHADER_SRC,
  webgl2Engine,
} from './webglPipeline';
import type { LocalMask, PointColorSwatch } from '../types/editor';

test('computeScaledPreviewDimensions bounds 60MP previews and keeps 1:1 on fullResolution', () => {
  // 60MP full-frame sensor (9504 x 6336) at interactive overview limit 1800px
  const overview = computeScaledPreviewDimensions(9504, 6336, false, 1800);
  assert.equal(overview.width, 1800);
  assert.equal(overview.height, 1200);
  assert.ok(Math.abs(overview.scale - 1800 / 9504) < 1e-6);

  // Portrait orientation
  const portrait = computeScaledPreviewDimensions(6336, 9504, false, 2400);
  assert.equal(portrait.height, 2400);
  assert.equal(portrait.width, 1600);

  // Full resolution export keeps 1:1 pixel dimensions
  const full = computeScaledPreviewDimensions(9504, 6336, true, 1800);
  assert.deepEqual(full, { width: 9504, height: 6336, scale: 1 });

  // Smaller images do not upscale beyond 1:1
  const small = computeScaledPreviewDimensions(1200, 800, false, 1800);
  assert.deepEqual(small, { width: 1200, height: 800, scale: 1 });
});

test('packCurveLutRgba encodes identity ramp and non-linear S-curves accurately', () => {
  const idPack = packCurveLutRgba(DEFAULT_CURVES);
  assert.equal(idPack.active, false);
  assert.equal(idPack.data.length, 256 * 4);
  assert.equal(idPack.data[0], 0);
  assert.equal(idPack.data[128 * 4 + 3], 128);
  assert.equal(idPack.data[255 * 4], 255);

  const customCurves = {
    ...DEFAULT_CURVES,
    rgb: [
      { x: 0, y: 0 },
      { x: 64, y: 38 },
      { x: 192, y: 224 },
      { x: 255, y: 255 },
    ],
    red: [
      { x: 0, y: 0 },
      { x: 128, y: 168 },
      { x: 255, y: 255 },
    ],
  };
  const customPack = packCurveLutRgba(customCurves);
  assert.equal(customPack.active, true);
  // Master curve stored in Alpha channel: compressed shadows, lifted highlights
  assert.ok(customPack.data[64 * 4 + 3] < 64);
  assert.ok(customPack.data[192 * 4 + 3] > 192);
  // Red channel LUT stored in R channel
  assert.ok(customPack.data[128 * 4] > 128);
  // Green/Blue stay identity
  assert.equal(customPack.data[128 * 4 + 1], 128);
  assert.equal(customPack.data[128 * 4 + 2], 128);
});

test('encodePointColorUniforms filters disabled swatches and caps at GPU limit', () => {
  const swatches: PointColorSwatch[] = [
    {
      id: 'skip-disabled',
      name: 'Disabled',
      sampleHex: '#ff0000',
      sampleRgb: [255, 0, 0],
      targetHue: 0,
      targetSat: 0.9,
      targetLum: 0.5,
      range: 45,
      hueShift: 20,
      satShift: 0,
      lumShift: 0,
      enabled: false,
    },
    {
      id: 'skip-noop',
      name: 'Zero Shift',
      sampleHex: '#00ff00',
      sampleRgb: [0, 255, 0],
      targetHue: 120,
      targetSat: 0.8,
      targetLum: 0.5,
      range: 45,
      hueShift: 0,
      satShift: 0,
      lumShift: 0,
      enabled: true,
    },
    {
      id: 'active-blue',
      name: 'Sky Blue',
      sampleHex: '#2563eb',
      sampleRgb: [37, 99, 235],
      targetHue: 221,
      targetSat: 0.83,
      targetLum: 0.53,
      range: 60,
      hueShift: -12,
      satShift: 18,
      lumShift: -8,
      enabled: true,
    },
  ];

  const encoded = encodePointColorUniforms(swatches);
  assert.equal(encoded.count, 1);
  assert.equal(encoded.targets[0], 221);
  assert.ok(Math.abs(encoded.targets[1] - 0.83) < 1e-5);
  assert.equal(encoded.targets[3], 60);
  assert.deepEqual(Array.from(encoded.shifts.slice(0, 3)), [-12, 18, -8]);

  // Exceeding MAX_GPU_POINT_COLORS marks profile as needing CPU fallback
  const manySwatches: PointColorSwatch[] = Array.from(
    { length: MAX_GPU_POINT_COLORS + 1 },
    (_, i) => ({
      id: `pc-${i}`,
      name: `Color ${i}`,
      sampleHex: '#ff0000',
      sampleRgb: [255, 0, 0] as [number, number, number],
      targetHue: (i * 40) % 360,
      targetSat: 0.7,
      targetLum: 0.5,
      range: 35,
      hueShift: 10,
      satShift: 5,
      lumShift: 0,
      enabled: true,
    })
  );
  const fullProfile = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: null, intensity: 100 },
    BUILTIN_FILTER_PRESETS,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    manySwatches
  );
  assert.equal(isWebGL2ProfileSupported(fullProfile), false);
});

test('encodeLocalMasks handles linear, radial, and brush limits cleanly', () => {
  const mkLinear = (id: string): LocalMask => ({
    id,
    name: id,
    type: 'linear',
    visible: true,
    inverted: false,
    feather: 50,
    opacity: 0.8,
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, exposure: 0.5, clarity: 25 },
    linear: { x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 },
  });
  const mkBrush = (id: string): LocalMask => ({
    id,
    name: id,
    type: 'brush',
    visible: true,
    inverted: true,
    feather: 40,
    opacity: 1,
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, contrast: 20 },
    strokes: [
      {
        id: 'st-1',
        mode: 'add',
        size: 120,
        feather: 50,
        points: [{ x: 0.5, y: 0.5 }],
      },
    ],
  });

  const valid = encodeLocalMasks([mkLinear('lin-1'), mkBrush('br-1')]);
  assert.equal(valid.supported, true);
  assert.equal(valid.count, 2);
  assert.equal(valid.hasLocalClarity, true);
  assert.equal(valid.brushMasks.length, 1);
  assert.equal(valid.brushChannel[0], -1);
  assert.equal(valid.brushChannel[1], 0);
  assert.equal(valid.meta[4], 3); // brush typeCode
  assert.equal(valid.meta[7], 1); // inverted flag

  // Exceeding MAX_GPU_MASKS triggers fallback flag
  const tooMany = Array.from({ length: MAX_GPU_MASKS + 1 }, (_, i) => mkLinear(`m-${i}`));
  assert.equal(encodeLocalMasks(tooMany).supported, false);

  // Exceeding MAX_GPU_BRUSH_MASKS triggers fallback flag
  const tooManyBrushes = Array.from(
    { length: MAX_GPU_BRUSH_MASKS + 1 },
    (_, i) => mkBrush(`b-${i}`)
  );
  assert.equal(encodeLocalMasks(tooManyBrushes).supported, false);
});

test('buildBrushMaskTextureBytes rasterizes brush strokes across add/subtract modes', () => {
  const brushMask: LocalMask = {
    id: 'b-test',
    name: 'Brush',
    type: 'brush',
    visible: true,
    inverted: true, // raw brush channel ignores inverted (shader handles invert)
    feather: 30,
    opacity: 0.5,
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS },
    strokes: [
      {
        id: 'add-center',
        mode: 'add',
        size: 300,
        feather: 40,
        points: [{ x: 0.5, y: 0.5 }],
      },
      {
        id: 'sub-center',
        mode: 'subtract',
        size: 60,
        feather: 0,
        points: [{ x: 0.5, y: 0.5 }],
      },
    ],
  };

  const w = 32;
  const h = 32;
  const bytes = buildBrushMaskTextureBytes([brushMask], w, h);
  assert.equal(bytes.length, w * h * 4);

  // Edge (0,0) outside stroke -> 0
  assert.equal(bytes[0], 0);
  // Ring around center (~x=12, y=16) inside add stroke -> > 150
  const ringVal = bytes[(16 * w + 12) * 4];
  assert.ok(ringVal > 150, `Expected ring alpha > 150, got ${ringVal}`);
  // Exact center subtracted out -> smaller than ring
  const centerVal = bytes[(16 * w + 16) * 4];
  assert.ok(centerVal < ringVal, `Expected subtracted center (${centerVal}) < ring (${ringVal})`);
});

test('estimateDehazeAtmosphere extracts valid dark-channel airlight map', () => {
  const w = 32;
  const h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const haze = 140 + Math.round((x / w) * 80);
      rgba[idx] = haze;
      rgba[idx + 1] = haze + 5;
      rgba[idx + 2] = Math.min(255, haze + 12);
      rgba[idx + 3] = 255;
    }
  }
  const est = estimateDehazeAtmosphere(rgba, w, h);
  assert.ok(est);
  assert.equal(est.dw, w);
  assert.equal(est.dh, h);
  assert.ok(est.airR > 0.5 && est.airR <= 0.98);
  assert.ok(est.airB >= est.airR);
  assert.equal(est.smoothDark.length, w * h);
});

test('ByteBudgetLruCache onEvict fires for LRU eviction, deletion, and clear', () => {
  const evicted: string[] = [];
  const cache = new ByteBudgetLruCache<{ id: string }>({
    maxEntries: 2,
    maxBytes: 1000,
    onEvict: (val) => evicted.push(val.id),
  });

  cache.set('k1', { id: 'one' }, 100);
  cache.set('k2', { id: 'two' }, 100);
  cache.set('k3', { id: 'three' }, 100); // evicts k1
  assert.deepEqual(evicted, ['one']);

  cache.deleteMatching((key) => key === 'k2');
  assert.deepEqual(evicted, ['one', 'two']);

  cache.clear();
  assert.deepEqual(evicted, ['one', 'two', 'three']);
});

test('GLSL ES 3.00 shaders start cleanly and webgl2Engine degrades gracefully in Node', () => {
  for (const src of [
    VERTEX_SHADER_SRC,
    GRADE_FRAG_SRC,
    TEX_BLUR_FRAG_SRC,
    DETAIL_FRAG_SRC,
    GLOW_EXTRACT_FRAG_SRC,
    GLOW_BLUR_FRAG_SRC,
    FILM_FRAG_SRC,
  ]) {
    assert.ok(src.startsWith('#version 300 es\n'), 'Shader must start with #version 300 es at byte 0');
  }
  assert.ok(DETAIL_FRAG_SRC.includes('in vec2 v_fullUv;'), 'DETAIL_FRAG_SRC must declare v_fullUv');

  assert.equal(webgl2Engine.isAvailable(), false);
  const diag = webgl2Engine.getDiagnostics();
  assert.equal(diag.available, false);
  assert.equal(diag.sourceTextureCount, 0);
  assert.equal(diag.sourceTextureBytes, 0);
  assert.equal(diag.fboBytes, 0);
  assert.equal(diag.totalGpuBytes, 0);
  assert.equal(diag.gpuRenderCount, 0);

  const profile = composeEffectiveProfile(
    { ...DEFAULT_ADJUSTMENTS, exposure: 0.6 },
    { presetId: null, intensity: 100 },
    BUILTIN_FILTER_PRESETS
  );
  const res = webgl2Engine.render(
    {} as HTMLImageElement,
    'asset-1',
    'asset-1',
    1200,
    800,
    profile
  );
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'webgl2-unavailable');
});

test('computeViewportRoiRect crops 60MP zoomed viewports into compact tiles and skips fit mode', () => {
  const projW = 9504;
  const projH = 6336;
  const vpW = 1280;
  const vpH = 720;

  // At zoomed-out fit scale (~0.11x), entire canvas is visible -> returns null (no ROI crop needed)
  const fitRoi = computeViewportRoiRect({
    projectWidth: projW,
    projectHeight: projH,
    viewportWidth: vpW,
    viewportHeight: vpH,
    zoom: 0.11,
    panX: 0,
    panY: 0,
  });
  assert.equal(fitRoi, null);

  // At 100% zoom (1:1 pixel inspection), only ~1-2MP tile around viewport center is processed instead of 60MP
  const roi100 = computeViewportRoiRect({
    projectWidth: projW,
    projectHeight: projH,
    viewportWidth: vpW,
    viewportHeight: vpH,
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  assert.ok(roi100);
  assert.ok(roi100.width < 2200 && roi100.height < 1400, `Unexpected huge ROI ${roi100.width}x${roi100.height}`);
  assert.ok(roi100.width * roi100.height < 3_500_000);
  // Centered around projW/2, projH/2
  const centerX = roi100.x + roi100.width / 2;
  const centerY = roi100.y + roi100.height / 2;
  assert.ok(Math.abs(centerX - projW / 2) <= 64);
  assert.ok(Math.abs(centerY - projH / 2) <= 64);

  // At 200% zoom with positive panX (moved image right -> looking near left edge), ROI shifts left
  const roi200Panned = computeViewportRoiRect({
    projectWidth: projW,
    projectHeight: projH,
    viewportWidth: vpW,
    viewportHeight: vpH,
    zoom: 2,
    panX: 3000,
    panY: 1800,
  });
  assert.ok(roi200Panned);
  assert.ok(roi200Panned.x < roi100.x);
  assert.ok(roi200Panned.y < roi100.y);
  assert.ok(roi200Panned.x >= 0 && roi200Panned.y >= 0);
  assert.ok(roi200Panned.x + roi200Panned.width <= projW);
  assert.ok(roi200Panned.y + roi200Panned.height <= projH);
});

test('litecanvas-bitmap URI schema validation and autosave non-portable asset detection', () => {
  const sampleUri = 'litecanvas-bitmap://550e8400-e29b-41d4-a716-446655440000';
  assert.equal(isRawBitmapUri(sampleUri), true);
  assert.equal(isRawBitmapUri('blob:http://localhost:3000/123'), false);
  assert.equal(isSafeProjectAssetSrc(sampleUri), true);
  assert.equal(isSafeProjectAssetSrc('litecanvas-bitmap://../etc/passwd'), false);

  const proj = createBlankProject({ name: 'RAW Test', width: 1000, height: 800 });
  proj.assets['raw-1'] = {
    id: 'raw-1',
    name: 'DSC_0001.NEF',
    src: sampleUri,
    naturalWidth: 1000,
    naturalHeight: 800,
  };
  assert.deepEqual(collectNonPortableAssetNames(proj), ['DSC_0001.NEF']);
});

test('electron native rawWorker parses 8-bit and 16-bit P6 PPM directly into packed RGBA without PNG', () => {
  const require = createRequire(import.meta.url);
  const workerApi = require('../../electron/rawWorker.cjs') as {
    parsePpmToRgba: (buf: Buffer) => { width: number; height: number; rgba: Uint8Array };
    resolveWorkerEnvThreads: () => number;
  };

  assert.ok(workerApi.resolveWorkerEnvThreads() >= 1);

  // 8-bit 2x1 P6 PPM with comment line
  const header8 = Buffer.from('P6\n# LiteCanvas test comment\n2 1\n255\n', 'ascii');
  const pixels8 = Buffer.from([12, 34, 56, 200, 150, 100]);
  const res8 = workerApi.parsePpmToRgba(Buffer.concat([header8, pixels8]));
  assert.equal(res8.width, 2);
  assert.equal(res8.height, 1);
  assert.deepEqual(Array.from(res8.rgba), [12, 34, 56, 255, 200, 150, 100, 255]);

  // 16-bit 1x1 P6 PPM (big-endian MSB -> MSB extraction to 8-bit RGBA)
  const header16 = Buffer.from('P6\n1 1\n65535\n', 'ascii');
  const pixels16 = Buffer.from([0xab, 0x01, 0xcd, 0x02, 0xef, 0x03]);
  const res16 = workerApi.parsePpmToRgba(Buffer.concat([header16, pixels16]));
  assert.equal(res16.width, 1);
  assert.equal(res16.height, 1);
  assert.deepEqual(Array.from(res16.rgba), [0xab, 0xcd, 0xef, 255]);
});

test('canRunFilmLabOnGpu gates dust/scratches cleanly and prepares GPU uniforms', () => {
  const base = createDefaultFilmLabConfig(42);
  assert.equal(canRunFilmLabOnGpu(base), true);

  const gpuSupported = createDefaultFilmLabConfig(42);
  gpuSupported.presetId = 'film_1950_slide';
  gpuSupported.presetIntensity = 80;
  gpuSupported.effects.vignette.enabled = true;
  gpuSupported.effects.vignette.intensity = 55;
  gpuSupported.effects.lightLeak.enabled = true;
  gpuSupported.effects.lightLeak.intensity = 40;
  gpuSupported.effects.halation.enabled = true;
  gpuSupported.effects.halation.intensity = 50;
  gpuSupported.effects.bloom.enabled = true;
  gpuSupported.effects.bloom.intensity = 45;
  gpuSupported.effects.fade.enabled = true;
  gpuSupported.effects.fade.blackLift = 30;
  gpuSupported.effects.grain.enabled = true;
  gpuSupported.effects.grain.intensity = 35;
  assert.equal(canRunFilmLabOnGpu(gpuSupported), true);

  const uniforms = prepareFilmLabGpuUniforms(gpuSupported);
  assert.equal(uniforms.active, true);
  assert.equal(uniforms.simActive, true);
  assert.equal(uniforms.curveLutRgba.length, 256 * 4);
  assert.equal(uniforms.matrix.length, 9);
  assert.equal(uniforms.vigEnabled, true);
  assert.equal(uniforms.leakEnabled, true);
  assert.equal(uniforms.halEnabled, true);
  assert.equal(uniforms.bloomEnabled, true);
  assert.equal(uniforms.fadeEnabled, true);
  assert.equal(uniforms.grainEnabled, true);

  const withScratches = createDefaultFilmLabConfig(42);
  withScratches.effects.scratches.enabled = true;
  withScratches.effects.scratches.density = 30;
  withScratches.effects.scratches.opacity = 50;
  assert.equal(canRunFilmLabOnGpu(withScratches), false);

  const withDust = createDefaultFilmLabConfig(42);
  withDust.effects.dust.enabled = true;
  withDust.effects.dust.count = 20;
  withDust.effects.dust.opacity = 40;
  assert.equal(canRunFilmLabOnGpu(withDust), false);
});

test('computeExportTileGrid partitions 60MP frames seamlessly with halo padding', () => {
  const totalW = 9504;
  const totalH = 6336;
  const tiles = computeExportTileGrid(totalW, totalH, 1536, 32);

  // 9504 / 1536 = 7 cols (ceil), 6336 / 1536 = 5 rows (ceil) -> 35 tiles
  assert.equal(tiles.length, 35);

  let coveredArea = 0;
  for (const t of tiles) {
    assert.ok(t.tileRect.width > 0 && t.tileRect.height > 0);
    assert.ok(t.paddedRect.x >= 0 && t.paddedRect.y >= 0);
    assert.ok(t.paddedRect.x + t.paddedRect.width <= totalW);
    assert.ok(t.paddedRect.y + t.paddedRect.height <= totalH);
    assert.equal(t.insetX, t.tileRect.x - t.paddedRect.x);
    assert.equal(t.insetY, t.tileRect.y - t.paddedRect.y);
    coveredArea += t.tileRect.width * t.tileRect.height;
  }
  assert.equal(coveredArea, totalW * totalH);

  // Top-left corner tile has zero left/top inset and right/bottom 32px halo
  const topLeft = tiles[0];
  assert.equal(topLeft.tileRect.x, 0);
  assert.equal(topLeft.tileRect.y, 0);
  assert.equal(topLeft.insetX, 0);
  assert.equal(topLeft.insetY, 0);
  assert.equal(topLeft.paddedRect.width, 1536 + 32);
  assert.equal(topLeft.paddedRect.height, 1536 + 32);

  // Interior tile gets 32px halo on both sides -> insetX === 32, insetY === 32
  const interior = tiles[8];
  assert.equal(interior.insetX, 32);
  assert.equal(interior.insetY, 32);
  assert.equal(interior.paddedRect.width, 1536 + 64);
  assert.equal(interior.paddedRect.height, 1536 + 64);
});


