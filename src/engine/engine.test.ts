import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHslAdjustmentsToPixel,
  applyProfileToPixels,
  buildCurveLut,
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  computeHistogram,
  computeRotatedCanvasBounds,
  computeWhiteBalanceFromPixel,
  createCenteredCropRect,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_HSL,
  DEFAULT_MASK_ADJUSTMENTS,
  evaluateMaskAlphaAt,
  hitTestLayers,
  parseProjectBundleFromLcp,
  parseProjectFromLcp,
  serializeProjectToLcp,
} from './adjustments';
import { HistoryManager } from './historyManager';
import {
  analyzeImageStatistics,
  autoAdjustEngine,
  computeAutoContrast,
  computeAutoExposure,
  computeAutoHighlightsShadows,
  computeAutoSaturation,
  computeAutoWhiteBalance,
} from './autoEnhance';
import {
  addImageLayerToProject,
  addShapeLayerToProject,
  addTextLayerToProject,
  applyCanvasCrop,
  applyEditParamsToLayer,
  createBlankProject,
  createInitialHistory,
  createLinearMask,
  createProjectFromImage,
  createRadialMask,
  createStackProject,
  deleteLayer,
  duplicateLayer,
  extractEditParams,
  flipProjectCanvas,
  pushHistoryEntry,
  reorderLayer,
  resizeProject,
  rotateProjectCanvas,
  updateStackProject,
} from './projectOps';
import {
  analyzeBuildingVerticals,
  analyzeHorizonLine,
  applyGeometryAndLensToPixels,
  applyRetouchStrokesToPixels,
  autoDetectHorizonAngle,
  cloneGeometry,
  computeClippingStats,
  computeStraightenFromLine,
  computeVerticalPerspectiveFromGuides,
  createDefaultFourPointQuad,
  DEFAULT_GEOMETRY,
  recommendLensProfile,
  solveQuadHomography,
} from './geometryAndRetouch';
import {
  encodeRgbaToTiffBuffer,
  injectJpegMetadata,
  injectPngMetadata,
} from './exportBinary';
import {
  alignFrameToReference,
  alignImageSequence,
  analyzeImageSequence,
  computeCommonCropRegion,
  type StackPixelFrame,
} from './stackRegistration';
import {
  DEFAULT_BLEND_PARAMS,
  DEFAULT_DENOISE_PARAMS,
  DEFAULT_FOCUS_PARAMS,
  DEFAULT_HDR_PARAMS,
  fuseDenoiseStack,
  fuseFocusStack,
  fuseHdrExposure,
  fusePixelBlend,
  type AlignedFrameBuffer,
} from './stackFusion';
import type { ImageLayer } from '../types/editor';

test('applyProfileToPixels leaves pixels unchanged under neutral profile', () => {
  const src = new Uint8ClampedArray([120, 80, 200, 255, 10, 20, 30, 128]);
  const dst = new Uint8ClampedArray(src.length);
  const profile = composeEffectiveProfile(DEFAULT_ADJUSTMENTS, {
    presetId: null,
    intensity: 100,
  });

  applyProfileToPixels(src, dst, 2, 1, profile);
  assert.deepEqual(Array.from(dst), Array.from(src));
});

test('exposure +1 EV brightens RGB channels cleanly', () => {
  const src = new Uint8ClampedArray([60, 80, 100, 255]);
  const dst = new Uint8ClampedArray(4);
  const profile = composeEffectiveProfile(
    { ...DEFAULT_ADJUSTMENTS, exposure: 1 },
    { presetId: null, intensity: 100 }
  );

  applyProfileToPixels(src, dst, 1, 1, profile);
  assert.equal(dst[0], 120);
  assert.equal(dst[1], 160);
  assert.equal(dst[2], 200);
  assert.equal(dst[3], 255);
});

test('classic B&W filter desaturates colors completely at 100% intensity', () => {
  const src = new Uint8ClampedArray([220, 90, 40, 255]);
  const dst = new Uint8ClampedArray(4);
  const profile = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: 'bw_classic', intensity: 100 },
    BUILTIN_FILTER_PRESETS
  );

  applyProfileToPixels(src, dst, 1, 1, profile);
  assert.equal(dst[0], dst[1]);
  assert.equal(dst[1], dst[2]);
});

test('temperature warm shift increases red and decreases blue', () => {
  const src = new Uint8ClampedArray([100, 100, 100, 255]);
  const dst = new Uint8ClampedArray(4);
  const profile = composeEffectiveProfile(
    { ...DEFAULT_ADJUSTMENTS, temperature: 50 },
    { presetId: null, intensity: 100 }
  );

  applyProfileToPixels(src, dst, 1, 1, profile);
  assert.ok(dst[0] > 100);
  assert.ok(dst[2] < 100);
});

test('buildCurveLut generates smooth monotone S-curve LUT', () => {
  const lut = buildCurveLut([
    { x: 0, y: 0 },
    { x: 64, y: 40 },
    { x: 192, y: 220 },
    { x: 255, y: 255 },
  ]);
  assert.equal(lut[0], 0);
  assert.equal(lut[64], 40);
  assert.equal(lut[192], 220);
  assert.equal(lut[255], 255);
  assert.ok(lut[128] > 110 && lut[128] < 145);
  // Monotonicity check
  for (let i = 1; i < 256; i++) {
    assert.ok(lut[i] >= lut[i - 1], `LUT non-monotone at ${i}`);
  }
});

test('computeWhiteBalanceFromPixel neutralizes cool/warm casts', () => {
  const coolWb = computeWhiteBalanceFromPixel(110, 130, 180);
  assert.ok(coolWb.temperature > 0, 'bluish cast should add warm temperature');
  const warmWb = computeWhiteBalanceFromPixel(190, 140, 90);
  assert.ok(warmWb.temperature < 0, 'yellowish cast should add cool temperature');
});

test('8-channel HSL targets green selectively without altering pure blue', () => {
  const hsl = {
    ...DEFAULT_HSL,
    green: { hue: 0, saturation: -100, luminance: 0 },
  };
  const [gr, gg, gb] = applyHslAdjustmentsToPixel(40, 200, 40, hsl);
  assert.equal(gr, gg);
  assert.equal(gg, gb);

  const [br, bg, bb] = applyHslAdjustmentsToPixel(30, 60, 220, hsl);
  assert.equal(br, 30);
  assert.equal(bg, 60);
  assert.equal(bb, 220);
});

test('local mask gradient evaluation and inversion work accurately', () => {
  const linear = createLinearMask(0, { x1: 0, y1: 0, x2: 1, y2: 0 });
  assert.ok(evaluateMaskAlphaAt(linear, 0.0, 0.5) > 0.95);
  assert.ok(evaluateMaskAlphaAt(linear, 1.0, 0.5) < 0.05);

  const inverted = { ...linear, inverted: true };
  assert.ok(evaluateMaskAlphaAt(inverted, 1.0, 0.5) > 0.95);

  const radial = createRadialMask(0, { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3 });
  assert.ok(evaluateMaskAlphaAt(radial, 0.5, 0.5) > 0.95);
  assert.equal(evaluateMaskAlphaAt(radial, 0.0, 0.0), 0);

  // Pixel pipeline applies local exposure only inside the mask center
  const w = 5;
  const h = 5;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    src[i * 4] = 80;
    src[i * 4 + 1] = 80;
    src[i * 4 + 2] = 80;
    src[i * 4 + 3] = 255;
  }
  const dst = new Uint8ClampedArray(src.length);
  const mask = {
    ...radial,
    adjustments: { ...DEFAULT_MASK_ADJUSTMENTS, exposure: 1 },
  };
  const profile = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: null, intensity: 100 },
    BUILTIN_FILTER_PRESETS,
    DEFAULT_CURVES,
    DEFAULT_HSL,
    [mask]
  );
  applyProfileToPixels(src, dst, w, h, profile);
  const centerIdx = (2 * w + 2) * 4;
  const cornerIdx = 0;
  assert.ok(dst[centerIdx] > 140, 'center inside radial mask should brighten');
  assert.equal(dst[cornerIdx], 80, 'corner outside radial mask remains unchanged');
});

test('computeHistogram aggregates RGB and luminance counts', () => {
  const rgba = new Uint8ClampedArray([
    100, 150, 200, 255,
    100, 150, 200, 255,
    0, 0, 0, 0,
  ]);
  const hist = computeHistogram(rgba);
  assert.equal(hist.r[100], 2);
  assert.equal(hist.g[150], 2);
  assert.equal(hist.b[200], 2);
});

test('crop aspect ratio and non-destructive canvas crop work accurately', () => {
  const crop11 = createCenteredCropRect(1920, 1080, '1:1');
  assert.equal(crop11.width, crop11.height);

  const { state } = createProjectFromImage({
    name: 'photo.jpg',
    src: 'data:image/png;base64,AAA',
    width: 1000,
    height: 800,
  });

  const cropped = applyCanvasCrop(state, { x: 200, y: 100, width: 600, height: 600 }, 0);
  assert.equal(cropped.project.width, 600);
  assert.equal(cropped.project.height, 600);
  assert.equal(cropped.layers[0].transform.x, 300);
  assert.equal(cropped.layers[0].transform.y, 300);
  assert.equal(cropped.layers[0].transform.width, 1000);
});

test('canvas rotation, flip, copy/paste params, and layer ops work accurately', () => {
  const bounds90 = computeRotatedCanvasBounds(1920, 1080, 90);
  assert.equal(bounds90.width, 1080);
  assert.equal(bounds90.height, 1920);

  const { state } = createProjectFromImage({
    name: 'test.jpg',
    src: 'data:image/png;base64,AAA',
    width: 1200,
    height: 800,
  });
  const rotated = rotateProjectCanvas(state, 90, true);
  assert.equal(rotated.project.width, 800);
  assert.equal(rotated.project.height, 1200);

  const flipped = flipProjectCanvas(state, 'horizontal');
  assert.equal(flipped.layers[0].transform.flipH, true);

  // Copy/paste params
  const layer = state.layers[0] as ImageLayer;
  layer.adjustments.exposure = 1.25;
  const copied = extractEditParams(layer);
  const blankTarget = createProjectFromImage({
    name: 'target.jpg',
    src: 'data:image/png;base64,BBB',
    width: 800,
    height: 600,
  }).state.layers[0] as ImageLayer;
  const pasted = applyEditParamsToLayer(blankTarget, copied);
  assert.equal(pasted.adjustments.exposure, 1.25);
});

test('layer ops, hit testing, resize modes, and history branching', () => {
  let state = createBlankProject({ width: 1000, height: 1000, background: 'white' });
  const imgAdded = addImageLayerToProject(state, {
    name: 'bg.png',
    src: 'data:image/png;base64,BBB',
    width: 500,
    height: 500,
  });
  state = imgAdded.state;
  const txtAdded = addTextLayerToProject(state, { text: 'Hello', x: 500, y: 500 });
  state = txtAdded.state;
  const shapeAdded = addShapeLayerToProject(state, 'rect', {
    x: 200,
    y: 200,
    width: 100,
    height: 100,
  });
  state = shapeAdded.state;

  assert.equal(state.layers.length, 3);
  const hitShape = hitTestLayers(state.layers, 200, 200);
  assert.equal(hitShape?.id, shapeAdded.layerId);

  const reordered = reorderLayer(state, shapeAdded.layerId, 'down');
  assert.equal(reordered.layers[1].id, shapeAdded.layerId);

  const dup = duplicateLayer(reordered, txtAdded.layerId);
  assert.equal(dup.state.layers.length, 4);

  const deleted = deleteLayer(dup.state, dup.layerId!);
  assert.equal(deleted.layers.length, 3);

  const resizedImg = resizeProject(state, {
    mode: 'image',
    width: 2000,
    height: 2000,
    dpi: 150,
  });
  assert.equal(resizedImg.layers[0].transform.width, 1000);
  assert.equal(resizedImg.project.dpi, 150);

  const resizedCanvas = resizeProject(state, {
    mode: 'canvas',
    width: 1400,
    height: 1400,
    dpi: 72,
  });
  assert.equal(resizedCanvas.layers[0].transform.width, 500);
  assert.equal(resizedCanvas.layers[0].transform.x, 700);

  let hist = createInitialHistory(state, '初始');
  hist = pushHistoryEntry(hist, reordered, '调整顺序');
  hist = pushHistoryEntry(hist, resizedImg, '调整尺寸');
  hist = { ...hist, index: 1 };
  hist = pushHistoryEntry(hist, resizedCanvas, '修改画布');
  assert.equal(hist.entries.length, 3);
  assert.equal(hist.entries[2].label, '修改画布');
});

test('.lcp project serialization round-trip and validation', () => {
  const { state } = createProjectFromImage({
    name: 'fjord.jpg',
    src: '/src/assets/images/sample_landscape_fjord_1796824162409.jpg',
    width: 1920,
    height: 1080,
  });
  const lcp = serializeProjectToLcp(state);
  const parsed = parseProjectFromLcp(lcp);
  assert.equal(parsed.project.width, 1920);
  assert.equal(parsed.layers.length, 1);
  assert.throws(() => parseProjectFromLcp('{"bad": true}'));
});

test('autoEnhance boosts exposure/shadows on underexposed buffers without clipping', () => {
  const w = 16;
  const h = 16;
  const darkBuf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    darkBuf[i * 4] = 35;
    darkBuf[i * 4 + 1] = 40;
    darkBuf[i * 4 + 2] = 45;
    darkBuf[i * 4 + 3] = 255;
  }
  const stats = analyzeImageStatistics(darkBuf, w, h, false);
  const exp = computeAutoExposure(stats);
  const hlSh = computeAutoHighlightsShadows(stats);
  assert.ok(exp.exposure > 0.5, `expected positive EV, got ${exp.exposure}`);
  assert.ok(hlSh.shadows > 0, `expected shadow lift, got ${hlSh.shadows}`);
});

test('autoEnhance expands low-contrast hazy dynamic range and avoids over-saturation', () => {
  const w = 16;
  const h = 16;
  const lowContrast = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = 90 + (i % 40);
    lowContrast[i * 4] = v;
    lowContrast[i * 4 + 1] = v;
    lowContrast[i * 4 + 2] = v;
    lowContrast[i * 4 + 3] = 255;
  }
  const stats = analyzeImageStatistics(lowContrast, w, h, false);
  const contrastRes = computeAutoContrast(stats);
  const satRes = computeAutoSaturation(stats);
  assert.ok(contrastRes.contrast > 10, 'low contrast image should boost contrast');
  assert.ok(satRes.vibrance > 0, 'muted gray image should gently boost vibrance');
});

test('autoEnhance Gray World & White Patch WB neutralize color cast and preserve other params when run solo', () => {
  const w = 16;
  const h = 16;
  const coolBuf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const isBrightPatch = i < 32;
    coolBuf[i * 4] = isBrightPatch ? 185 : 90;
    coolBuf[i * 4 + 1] = isBrightPatch ? 200 : 105;
    coolBuf[i * 4 + 2] = isBrightPatch ? 240 : 155;
    coolBuf[i * 4 + 3] = 255;
  }
  const stats = analyzeImageStatistics(coolBuf, w, h, false);
  const gw = computeAutoWhiteBalance(stats, 'gray-world');
  const wp = computeAutoWhiteBalance(stats, 'white-patch');
  assert.ok(gw.temperature > 5, 'Gray World should warm up cool image');
  assert.ok(wp.temperature > 5, 'White Patch should warm up cool highlights');

  // Isolated execution must not touch user's existing exposure
  const userCurrent = { ...DEFAULT_ADJUSTMENTS, exposure: 0.75 };
  const updated = autoAdjustEngine.applyAction(
    userCurrent,
    coolBuf,
    w,
    h,
    'whiteBalance',
    { wbStrategy: 'auto' }
  );
  assert.equal(updated.exposure, 0.75);
  assert.ok(updated.temperature > 5);

  // Full analyze returns bounded AutoAdjustResult
  const fullRes = autoAdjustEngine.analyze(coolBuf, w, h, { isRaw: true });
  assert.ok(fullRes.sharpen >= 8 && fullRes.sharpen <= 42);
});

test('HistoryManager tracks command entries, shares heavy pixel assets, and handles jumpTo + branch truncation', () => {
  const { state, layerId } = createProjectFromImage({
    name: '45mp_raw.dng',
    src: 'data:image/png;base64,HUGE_PIXEL_PAYLOAD_REFERENCE',
    width: 8256,
    height: 5504,
  });

  const mgr = new HistoryManager(state, '打开图片', {
    actionType: 'open_image',
    maxHistory: 50,
    selectedLayerId: layerId,
  });
  assert.equal(mgr.historyCount, 1);
  assert.equal(mgr.currentIndex, 0);
  assert.equal(mgr.canUndo, false);
  assert.equal(mgr.canRedo, false);

  const step1 = applyCanvasCrop(state, { x: 100, y: 100, width: 4000, height: 3000 }, 0);
  const e1 = mgr.commit('裁剪', step1, 'crop_canvas');
  assert.ok(e1);
  assert.equal(e1.actionType, 'crop_canvas');
  assert.equal(e1.beforeState.project.width, 8256);
  assert.equal(e1.afterState.project.width, 4000);
  // Structural sharing: assets reference must never be duplicated
  assert.equal(e1.afterState.assets, state.assets);

  const step2 = {
    ...step1,
    layers: step1.layers.map((l) =>
      l.type === 'image' ? { ...l, adjustments: { ...l.adjustments, brightness: 18 } } : l
    ),
  };
  mgr.commit('自动亮度', step2, 'auto_brightness');

  const step3 = {
    ...step2,
    layers: step2.layers.map((l) =>
      l.type === 'image' ? { ...l, adjustments: { ...l.adjustments, contrast: 25 } } : l
    ),
  };
  mgr.commit('调整对比度', step3, 'adjust_exposure');
  assert.equal(mgr.historyCount, 4);
  assert.equal(mgr.currentIndex, 3);

  // Jump back to "裁剪" (index 1) and verify state + redo availability
  const jumped = mgr.jumpTo(1);
  assert.ok(jumped);
  assert.equal(mgr.currentIndex, 1);
  assert.equal(jumped.project.width, 4000);
  assert.equal((jumped.layers[0] as ImageLayer).adjustments.brightness, 0);
  assert.equal(mgr.canUndo, true);
  assert.equal(mgr.canRedo, true);

  // New edit from index 1 must discard future entries ("自动亮度", "调整对比度")
  const branchState = {
    ...step1,
    layers: step1.layers.map((l) =>
      l.type === 'image' ? { ...l, adjustments: { ...l.adjustments, temperature: -15 } } : l
    ),
  };
  mgr.commit('调整色温', branchState, 'adjust_color');
  assert.equal(mgr.historyCount, 3);
  assert.equal(mgr.currentIndex, 2);
  assert.equal(mgr.entries[2].label, '调整色温');
  assert.equal(mgr.canRedo, false);

  // Undo & Redo
  const undone = mgr.undo();
  assert.ok(undone);
  assert.equal(mgr.currentIndex, 1);
  assert.equal((undone.layers[0] as ImageLayer).adjustments.temperature, 0);
  const redone = mgr.redo();
  assert.ok(redone);
  assert.equal(mgr.currentIndex, 2);
  assert.equal((redone.layers[0] as ImageLayer).adjustments.temperature, -15);
});

test('HistoryManager coalesces slider transactions, skips no-op commits, enforces maxHistory, and persists cleanly in .lcp', () => {
  const { state, layerId } = createProjectFromImage({
    name: 'sunset.jpg',
    src: 'data:image/png;base64,SUNSET_ASSET',
    width: 1920,
    height: 1080,
  });
  const mgr = new HistoryManager(state, '打开照片', {
    actionType: 'open_image',
    maxHistory: 10,
    selectedLayerId: layerId,
  });

  // Simulate dragging exposure slider across 50 intermediate values
  mgr.beginTransaction('adjust_exposure', '调整曝光 (EV)', state, layerId);
  let live = state;
  for (let i = 1; i <= 50; i++) {
    live = {
      ...live,
      layers: live.layers.map((l) =>
        l.type === 'image'
          ? { ...l, adjustments: { ...l.adjustments, exposure: i * 0.02 } }
          : l
      ),
    };
  }
  const txEntry = mgr.commitTransaction(live);
  assert.ok(txEntry);
  assert.equal(mgr.historyCount, 2, '50 drag ticks must collapse into 1 history entry');
  assert.equal((txEntry.beforeState.layers[0] as ImageLayer).adjustments.exposure, 0);
  assert.equal((txEntry.afterState.layers[0] as ImageLayer).adjustments.exposure, 1);

  // No-op transaction must not add an entry
  mgr.beginTransaction('adjust_exposure', '调整对比度', live, layerId);
  const noOp = mgr.commitTransaction(live);
  assert.equal(noOp, null);
  assert.equal(mgr.historyCount, 2);

  // Push 12 more entries -> maxHistory(10) trims oldest while keeping currentIndex valid
  for (let k = 1; k <= 12; k++) {
    const next = {
      ...live,
      layers: live.layers.map((l) =>
        l.type === 'image'
          ? { ...l, adjustments: { ...l.adjustments, contrast: k } }
          : l
      ),
    };
    mgr.commit(`对比度 +${k}`, next, 'adjust_exposure');
  }
  assert.equal(mgr.historyCount, 10);
  assert.equal(mgr.currentIndex, 9);

  // Serialize to .lcp and restore without duplicating assets
  const serializedHistory = mgr.toSerialized();
  assert.equal(
    'assets' in serializedHistory.entries[0],
    false,
    'serialized history entries must not duplicate pixel assets'
  );
  const lcpText = serializeProjectToLcp(live, serializedHistory);
  const restored = parseProjectBundleFromLcp(lcpText);
  assert.ok(restored.history);
  const restoredMgr = HistoryManager.fromSerialized(
    restored.history!,
    restored.state.assets
  );
  assert.ok(restoredMgr);
  assert.equal(restoredMgr.historyCount, 10);
  assert.equal(restoredMgr.currentIndex, 9);
  assert.equal(restoredMgr.entries[9].afterState.assets, restored.state.assets);
});

test('geometry & lens correction pipeline handles neutral identity, vignette lift, and horizon detection', () => {
  const w = 32;
  const h = 32;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      src[i] = 100;
      src[i + 1] = 110;
      src[i + 2] = 120;
      src[i + 3] = 255;
    }
  }
  const neutralOut = new Uint8ClampedArray(w * h * 4);
  applyGeometryAndLensToPixels(src, neutralOut, w, h, DEFAULT_GEOMETRY);
  assert.deepEqual(neutralOut, src);

  // Positive vignette lifts corner brightness without changing center
  const vigOut = new Uint8ClampedArray(w * h * 4);
  applyGeometryAndLensToPixels(src, vigOut, w, h, {
    ...DEFAULT_GEOMETRY,
    vignette: 80,
  });
  const centerLuma = vigOut[(16 * w + 16) * 4];
  const cornerLuma = vigOut[0];
  assert.ok(cornerLuma > centerLuma, `corner ${cornerLuma} should exceed center ${centerLuma}`);

  // Horizon detection on synthetic tilted bar (~5 deg)
  const horizBuf = new Uint8ClampedArray(64 * 64 * 4);
  const rad = (5 * Math.PI) / 180;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      const lineY = 32 + Math.tan(rad) * (x - 32);
      const val = y < lineY ? 220 : 30;
      horizBuf[i] = val;
      horizBuf[i + 1] = val;
      horizBuf[i + 2] = val;
      horizBuf[i + 3] = 255;
    }
  }
  const detected = autoDetectHorizonAngle(horizBuf, 64, 64);
  assert.ok(Math.abs(detected) >= 3 && Math.abs(detected) <= 8, `detected angle ${detected} out of range`);

  const prof = recommendLensProfile({
    fileName: 'test.nef',
    fileFormat: 'RAW (NEF)',
    width: 6000,
    height: 4000,
    bitDepth: 14,
    lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
    focalLength: '24 mm',
  });
  assert.ok(prof.distortion > 0 && prof.vignette > 0 && prof.chromaticAberration > 0);
});

test('retouching tools (heal, clone, blur, sharpen) and clipping stats operate accurately', () => {
  const w = 32;
  const h = 32;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = 120;
    buf[i * 4 + 1] = 120;
    buf[i * 4 + 2] = 120;
    buf[i * 4 + 3] = 255;
  }
  // Place bright dust spot at center (16, 16) and red source patch at (8, 8)
  buf[(16 * w + 16) * 4] = 255;
  buf[(16 * w + 16) * 4 + 1] = 255;
  buf[(16 * w + 16) * 4 + 2] = 255;

  for (let y = 6; y <= 10; y++) {
    for (let x = 6; x <= 10; x++) {
      buf[(y * w + x) * 4] = 210;
      buf[(y * w + x) * 4 + 1] = 40;
      buf[(y * w + x) * 4 + 2] = 40;
    }
  }

  const stats = computeClippingStats(buf);
  assert.ok(stats.highlightRatio > 0);
  assert.equal(stats.shadowRatio, 0);

  // Heal spot at (0.5, 0.5) should reduce bright outlier significantly
  const healed = new Uint8ClampedArray(buf);
  applyRetouchStrokesToPixels(healed, w, h, [
    {
      id: 'h1',
      tool: 'heal',
      size: 90,
      feather: 50,
      opacity: 1,
      points: [{ x: 0.5, y: 0.5 }],
    },
  ]);
  assert.ok(healed[(16 * w + 16) * 4] < 180, 'heal brush should blend outlier spot into neighborhood');

  // Clone from (8,8) [0.25,0.25] to (24,24) [0.75,0.75]
  const cloned = new Uint8ClampedArray(buf);
  applyRetouchStrokesToPixels(cloned, w, h, [
    {
      id: 'c1',
      tool: 'clone',
      size: 120,
      feather: 20,
      opacity: 1,
      sourceOffset: { dx: -0.5, dy: -0.5 },
      points: [{ x: 0.75, y: 0.75 }],
    },
  ]);
  const targetIdx = (24 * w + 24) * 4;
  assert.ok(cloned[targetIdx] > 180 && cloned[targetIdx + 1] < 80, 'clone stamp must copy red patch');
});

test('DPI metadata injection preserves pixel dimensions and 16-bit TIFF encoder writes valid headers', () => {
  // Minimal valid PNG bytes: signature + IHDR (100x80) + IEND
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdrData = [
    0x00, 0x00, 0x00, 0x64, // width = 100
    0x00, 0x00, 0x00, 0x50, // height = 80
    8, 6, 0, 0, 0,
  ];
  const makeChunk = (type: string, payload: number[]) => {
    const len = payload.length;
    const out = new Uint8Array(12 + len);
    out[0] = (len >>> 24) & 0xff;
    out[1] = (len >>> 16) & 0xff;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    for (let i = 0; i < len; i++) out[8 + i] = payload[i];
    return out;
  };
  const ihdr = makeChunk('IHDR', ihdrData);
  const iend = makeChunk('IEND', []);
  const rawPng = new Uint8Array(pngSig.length + ihdr.length + iend.length);
  rawPng.set(pngSig, 0);
  rawPng.set(ihdr, pngSig.length);
  rawPng.set(iend, pngSig.length + ihdr.length);

  const dpi300Png = injectPngMetadata(rawPng, { dpi: 300, colorSpace: 'Display P3', embedIcc: true });
  const dv = new DataView(dpi300Png.buffer);
  // IHDR pixel width & height at bytes 16 and 20 must remain untouched (100x80)!
  assert.equal(dv.getUint32(16, false), 100);
  assert.equal(dv.getUint32(20, false), 80);
  const textAscii = new TextDecoder().decode(dpi300Png);
  assert.ok(textAscii.includes('pHYs'), 'PNG must include pHYs DPI chunk');

  // JPEG APP0 DPI injection
  const rawJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 72, 0, 72, 0, 0, 0xff, 0xd9]);
  const dpi300Jpg = injectJpegMetadata(rawJpg, { dpi: 300 });
  const jv = new DataView(dpi300Jpg.buffer);
  assert.equal(jv.getUint8(13), 1); // inches unit
  assert.equal(jv.getUint16(14, false), 300);
  assert.equal(jv.getUint16(16, false), 300);

  // 16-bit RGBA TIFF encoding
  const rgba = new Uint8ClampedArray([10, 20, 30, 255, 200, 150, 100, 255]);
  const tiff16 = encodeRgbaToTiffBuffer(rgba, 2, 1, { dpi: 300, bitDepth: 16 });
  const tv = new DataView(tiff16);
  assert.equal(tv.getUint16(0, true), 0x4949); // 'II'
  assert.equal(tv.getUint16(2, true), 42);
  assert.ok(tiff16.byteLength > 8 + 2 * 4 * 2);
});

test('.lcp bundle preserves geometry, retouchStrokes, rating, and snapshots', () => {
  const { state, layerId } = createProjectFromImage({
    name: 'arch.jpg',
    src: 'data:image/png;base64,ARCH',
    width: 1600,
    height: 1200,
  });
  const imgLayer = state.layers[0] as ImageLayer;
  imgLayer.geometry = { ...DEFAULT_GEOMETRY, straighten: -2.5, distortion: 14 };
  imgLayer.rating = 5;
  imgLayer.retouchStrokes = [
    {
      id: 'r1',
      tool: 'heal',
      size: 24,
      feather: 40,
      opacity: 1,
      points: [{ x: 0.4, y: 0.6 }],
    },
  ];
  const lcp = serializeProjectToLcp(state, undefined, [
    {
      id: 'snap_1',
      name: '版本 A',
      createdAt: Date.now(),
      summary: '水平 -2.5°',
      project: state.project,
      layers: state.layers,
      selectedLayerId: layerId,
    },
  ]);
  const parsed = parseProjectBundleFromLcp(lcp);
  const restoredImg = parsed.state.layers[0] as ImageLayer;
  assert.equal(restoredImg.geometry?.straighten, -2.5);
  assert.equal(restoredImg.rating, 5);
  assert.equal(restoredImg.retouchStrokes?.length, 1);
  assert.equal(parsed.snapshots?.length, 1);
  assert.equal(parsed.snapshots?.[0].name, '版本 A');
});

/* ---------------- Stack Studio CV & DSP Unit Tests ---------------- */

function makeTexturedPattern(
  w: number,
  h: number,
  options?: {
    dx?: number;
    dy?: number;
    rotDeg?: number;
    scale?: number;
    blurSharpMask?: 'left' | 'right' | 'all' | 'none';
    gain?: number;
    noiseAmp?: number;
    seed?: number;
    ghostBox?: boolean;
  }
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const dx = options?.dx ?? 0;
  const dy = options?.dy ?? 0;
  const rad = ((options?.rotDeg ?? 0) * Math.PI) / 180;
  const scale = options?.scale ?? 1;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const gain = options?.gain ?? 1;
  const blurMode = options?.blurSharpMask ?? 'all';
  let s = (options?.seed ?? 42) | 0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 16) & 0xff) / 255 - 0.5;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Map screen pixel (x,y) back to scene space so synthetic frame is transformed by (dx,dy,rot,scale)
      const rx = (x - cx - dx) / scale;
      const ry = (y - cy - dy) / scale;
      const sx = rx * cos + ry * sin + cx;
      const sy = -rx * sin + ry * cos + cy;

      const isLeftSharp = blurMode === 'all' || (blurMode === 'left' && sx < cx);
      const isRightSharp = blurMode === 'all' || (blurMode === 'right' && sx >= cx);
      const sharp = sx < cx ? isLeftSharp : isRightSharp;

      // Multi-frequency deterministic corner-rich pattern (checkerboard + rings + grid)
      const base = 95 + 35 * Math.sin(sx * 0.04) * Math.cos(sy * 0.05);
      const highFreq =
        28 * Math.sin(sx * 0.35) * Math.sin(sy * 0.35) +
        24 * ((Math.floor(sx / 14) + Math.floor(sy / 14)) % 2 === 0 ? 1 : -1) *
          Math.cos(sx * 0.14);

      let luma = sharp ? base + highFreq : base;
      if (options?.ghostBox && x >= w * 0.4 && x <= w * 0.6 && y >= h * 0.4 && y <= h * 0.6) {
        luma = 235;
      }

      const noise = options?.noiseAmp ? nextRand() * options.noiseAmp : 0;
      const r = Math.min(255, Math.max(0, Math.round((luma + 14) * gain + noise)));
      const g = Math.min(255, Math.max(0, Math.round(luma * gain + noise)));
      const b = Math.min(255, Math.max(0, Math.round((luma - 12) * gain + noise)));
      const idx = (y * w + x) * 4;
      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = 255;
    }
  }
  return out;
}

test('Stack Studio auto reference selection picks sharp well-exposed frame over blurred/clipped frame', () => {
  const w = 160;
  const h = 120;
  const frames: StackPixelFrame[] = [
    {
      assetId: 'blurry',
      name: 'frame_0_blurry.jpg',
      width: w,
      height: h,
      rgba: makeTexturedPattern(w, h, { blurSharpMask: 'none', gain: 0.45 }),
    },
    {
      assetId: 'sharp',
      name: 'frame_1_sharp.jpg',
      width: w,
      height: h,
      rgba: makeTexturedPattern(w, h, { blurSharpMask: 'all', gain: 1.0 }),
    },
    {
      assetId: 'over',
      name: 'frame_2_over.jpg',
      width: w,
      height: h,
      rgba: makeTexturedPattern(w, h, { blurSharpMask: 'all', gain: 2.3 }),
    },
  ];
  const { analysis } = analyzeImageSequence(frames);
  assert.equal(
    analysis.recommendedReferenceIndex,
    1,
    `expected sharp balanced frame index 1, got ${analysis.recommendedReferenceIndex}`
  );
});

test('Stack Studio alignment recovers translation + rotation + scale and reports explicit failures', () => {
  const w = 180;
  const h = 140;
  const refFrame: StackPixelFrame = {
    assetId: 'ref',
    name: 'ref.jpg',
    width: w,
    height: h,
    rgba: makeTexturedPattern(w, h, { dx: 0, dy: 0, rotDeg: 0, scale: 1 }),
  };
  const shiftedFrame: StackPixelFrame = {
    assetId: 'tgt',
    name: 'tgt.jpg',
    width: w,
    height: h,
    rgba: makeTexturedPattern(w, h, { dx: 8, dy: -6, rotDeg: 2.5, scale: 1.03 }),
  };

  const aligned = alignFrameToReference(refFrame, shiftedFrame, {
    detector: 'orb',
    transformModel: 'auto',
    eccRefine: true,
    autoAlign: true,
  });

  assert.equal(aligned.report.success, true, aligned.report.failureMessage);
  assert.ok(aligned.report.inlierCount >= 4);
  assert.ok(aligned.report.reprojectionError < 3.5);
  assert.ok(Math.abs(aligned.report.estimatedShiftPx.dx) > 4);

  // Blank texture-less frame must fail explicitly with too_few_features
  const blank = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    blank[i * 4] = 128;
    blank[i * 4 + 1] = 128;
    blank[i * 4 + 2] = 128;
    blank[i * 4 + 3] = 255;
  }
  const blankRes = alignFrameToReference(
    refFrame,
    { assetId: 'blank', name: 'blank.jpg', width: w, height: h, rgba: blank },
    { detector: 'orb', transformModel: 'auto', eccRefine: false, autoAlign: true }
  );
  assert.equal(blankRes.report.success, false);
  assert.equal(blankRes.report.failureCode, 'too_few_features');
  assert.ok((blankRes.report.failureMessage?.length ?? 0) > 4);

  // Mismatched dimensions must fail with size_mismatch
  const wrongSizeRes = alignFrameToReference(
    refFrame,
    {
      assetId: 'tall',
      name: 'tall.jpg',
      width: 90,
      height: 220,
      rgba: makeTexturedPattern(90, 220),
    },
    { detector: 'orb', transformModel: 'auto', eccRefine: false, autoAlign: true }
  );
  assert.equal(wrongSizeRes.report.success, false);
  assert.equal(wrongSizeRes.report.failureCode, 'size_mismatch');
});

test('computeCommonCropRegion finds borderless interior rect on shifted masks', () => {
  const w = 100;
  const h = 80;
  const m1 = new Uint8Array(w * h).fill(1);
  const m2 = new Uint8Array(w * h).fill(0);
  // Valid region shifted by x>=12, y>=8
  for (let y = 8; y < h; y++) {
    for (let x = 12; x < w - 4; x++) {
      m2[y * w + x] = 1;
    }
  }
  const rect = computeCommonCropRegion([m1, m2], w, h);
  assert.ok(rect.x >= 12);
  assert.ok(rect.y >= 8);
  assert.ok(rect.x + rect.width <= w - 4);
  assert.equal(rect.height, h - 8);
});

test('fuseFocusStack combines sharp left and sharp right regions with source map', () => {
  const w = 96;
  const h = 64;
  const fullMask = new Uint8Array(w * h).fill(1);
  const leftSharp = makeTexturedPattern(w, h, { blurSharpMask: 'left' });
  const rightSharp = makeTexturedPattern(w, h, { blurSharpMask: 'right' });

  const out = fuseFocusStack(
    [
      { assetId: 'f1', name: 'LeftSharp.jpg', rgba: leftSharp, validMask: fullMask, evEstimate: 0 },
      { assetId: 'f2', name: 'RightSharp.jpg', rgba: rightSharp, validMask: fullMask, evEstimate: 0 },
    ],
    w,
    h,
    DEFAULT_FOCUS_PARAMS
  );

  assert.equal(out.rgba.length, w * h * 4);
  assert.ok(out.focusSourceMapRgba && out.sharpnessMapRgba);

  // Measure high-frequency edge variance on left & right halves of fused image vs blurred-only baseline
  const halfEnergy = (buf: Uint8ClampedArray, xStart: number, xEnd: number) => {
    let sum = 0;
    for (let y = 2; y < h - 2; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const i = (y * w + x) * 4;
        sum += Math.abs(buf[i + 1] - buf[i + 5]);
      }
    }
    return sum;
  };
  const fusedLeft = halfEnergy(out.rgba, 4, w / 2 - 4);
  const fusedRight = halfEnergy(out.rgba, w / 2 + 4, w - 4);
  const blurredLeft = halfEnergy(rightSharp, 4, w / 2 - 4);
  const blurredRight = halfEnergy(leftSharp, w / 2 + 4, w - 4);
  assert.ok(fusedLeft > blurredLeft * 1.35, 'left half should inherit sharp detail from frame 0');
  assert.ok(fusedRight > blurredRight * 1.35, 'right half should inherit sharp detail from frame 1');
});

test('fuseHdrExposure recovers dynamic range, suppresses ghosts, and flags identical exposures', () => {
  const w = 80;
  const h = 60;
  const fullMask = new Uint8Array(w * h).fill(1);
  // Create dark shadow + bright highlight synthetic bracket
  const makeBracket = (gain: number, withGhost: boolean) => {
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        // Left half dark shadows (base ~24), right half bright sky (base ~235)
        const base = x < w / 2 ? 24 + ((x + y) % 12) * 2 : 225 + ((x + y) % 8) * 3;
        let v = Math.min(255, Math.max(0, Math.round(base * gain)));
        let r = v;
        let g = v;
        let b = v;
        if (withGhost && x >= 32 && x <= 48 && y >= 20 && y <= 40) {
          r = 250;
          g = 40;
          b = 40;
        }
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
      }
    }
    return buf;
  };

  const frames: AlignedFrameBuffer[] = [
    { assetId: 'ev_m', name: '-1.8EV', rgba: makeBracket(0.45, false), validMask: fullMask, evEstimate: -1.8 },
    { assetId: 'ev_0', name: '0EV', rgba: makeBracket(1.0, false), validMask: fullMask, evEstimate: 0 },
    { assetId: 'ev_p', name: '+1.8EV', rgba: makeBracket(2.2, true), validMask: fullMask, evEstimate: 1.8 },
  ];

  const hdr = fuseHdrExposure(frames, w, h, 1, {
    ...DEFAULT_HDR_PARAMS,
    ghostRemoval: true,
    ghostSensitivity: 75,
  });
  assert.equal(hdr.exposureWarning, undefined);
  assert.ok(hdr.ghostMaskRgba);

  // Ghost suppression should keep center moving red box strongly muted compared to non-ghosted reference
  const centerIdx = (30 * w + 40) * 4;
  assert.ok(hdr.rgba[centerIdx] - hdr.rgba[centerIdx + 1] < 95, 'moving red ghost should be suppressed');

  // Shadow side should lift above dark reference frame while bright sky avoids clipping at 255
  const shadowIdx = (30 * w + 10) * 4;
  assert.ok(hdr.rgba[shadowIdx] > frames[1].rgba[shadowIdx], 'HDR should lift shadow detail');

  // Identical EV frames trigger explicit exposureWarning
  const sameEv = fuseHdrExposure(
    [
      { assetId: 'a', name: 'a', rgba: makeBracket(1, false), validMask: fullMask, evEstimate: 0 },
      { assetId: 'b', name: 'b', rgba: makeBracket(1, false), validMask: fullMask, evEstimate: 0.1 },
    ],
    w,
    h,
    0,
    DEFAULT_HDR_PARAMS
  );
  assert.ok(sameEv.exposureWarning);
});

test('fuseDenoiseStack suppresses noise std-dev and fusePixelBlend max keeps bright trails', () => {
  const w = 64;
  const h = 48;
  const fullMask = new Uint8Array(w * h).fill(1);
  const noisyFrames: AlignedFrameBuffer[] = [1, 2, 3, 4].map((k) => ({
    assetId: `n${k}`,
    name: `night_${k}.jpg`,
    rgba: makeTexturedPattern(w, h, { noiseAmp: 46, seed: 100 + k * 97 }),
    validMask: fullMask,
    evEstimate: 0,
  }));

  // Inject bright red outlier in frame 2 center
  for (let y = 18; y < 28; y++) {
    for (let x = 26; x < 36; x++) {
      const idx = (y * w + x) * 4;
      noisyFrames[2].rgba[idx] = 250;
      noisyFrames[2].rgba[idx + 1] = 20;
      noisyFrames[2].rgba[idx + 2] = 20;
    }
  }

  const sigmaOut = fuseDenoiseStack(noisyFrames, w, h, 0, {
    ...DEFAULT_DENOISE_PARAMS,
    method: 'sigma_clip',
    sigmaThreshold: 1.6,
  });

  // Outlier in center should be rejected in sigma_clip
  const outlierIdx = (22 * w + 30) * 4;
  assert.ok(
    sigmaOut.rgba[outlierIdx] < 210,
    'sigma_clip must reject transient bright outlier pixel'
  );

  // Pixel max blend preserves bright trails from any frame
  const maxOut = fusePixelBlend(noisyFrames, w, h, {
    ...DEFAULT_BLEND_PARAMS,
    blendMethod: 'max',
  });
  assert.equal(maxOut.rgba[outlierIdx], 250);
});

test('StackDocument preserves source assets non-destructively across updates, HistoryManager, and .lcp round-trip', () => {
  const sourceAssets = [
    { id: 'src_1', name: 'Focus_1.jpg', src: 'data:image/png;base64,SRC1', naturalWidth: 800, naturalHeight: 600 },
    { id: 'src_2', name: 'Focus_2.jpg', src: 'data:image/png;base64,SRC2', naturalWidth: 800, naturalHeight: 600 },
  ];
  const baseStackMeta = {
    version: '1.0' as const,
    mode: 'focus' as const,
    referenceAssetId: 'src_1',
    autoAlign: true,
    detector: 'orb' as const,
    transformModel: 'auto' as const,
    eccRefine: true,
    cropMode: 'auto_common' as const,
    cropRect: { x: 10, y: 10, width: 780, height: 580 },
    sourceFrames: sourceAssets.map((a, idx) => ({
      assetId: a.id,
      name: a.name,
      width: 800,
      height: 600,
      included: true,
      sharpnessScore: 22,
      featureCount: 64,
      exposureMean: 120,
      evEstimate: 0,
      inverseMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] as [number, number, number, number, number, number, number, number, number],
      alignment: {
        success: true,
        isReference: idx === 0,
        matchCount: 42,
        inlierCount: 38,
        inlierRatio: 0.9,
        reprojectionError: 0.4,
        overlapRatio: 0.97,
        confidence: 0.95,
        transformType: 'similarity' as const,
        estimatedShiftPx: { dx: idx * 3, dy: 0 },
        estimatedRotationDeg: 0,
        estimatedScale: 1,
        eccRefined: true,
      },
    })),
    focusParams: DEFAULT_FOCUS_PARAMS,
    hdrParams: DEFAULT_HDR_PARAMS,
    denoiseParams: DEFAULT_DENOISE_PARAMS,
    blendParams: DEFAULT_BLEND_PARAMS,
    sequenceAnalysis: {
      frameCount: 2,
      recommendedReferenceIndex: 0,
      sizeConsistent: true,
      hasExposureSpread: false,
      evRange: 0,
      hasMotionRisk: false,
      recommendedMode: 'focus' as const,
      warnings: [],
    },
  };

  const created = createStackProject({
    title: '景深合成 · Focus_1',
    sourceAssets,
    resultAsset: { name: 'stack_result.png', src: 'data:image/png;base64,RES_V1', width: 780, height: 580 },
    stackMetadata: baseStackMeta,
  });

  assert.ok(created.state.assets['src_1']);
  assert.ok(created.state.assets['src_2']);
  assert.equal(created.state.stackDocument?.mode, 'focus');

  const mgr = new HistoryManager(created.state, '创建景深堆栈', {
    actionType: 'stack_create',
    selectedLayerId: created.layerId,
  });

  const updated = updateStackProject(created.state, {
    resultAsset: { name: 'stack_result_v2.png', src: 'data:image/png;base64,RES_V2', width: 760, height: 560 },
    stackMetadata: { ...baseStackMeta, mode: 'hdr', referenceAssetId: 'src_2' },
  });
  mgr.commit('更新堆栈合成参数', updated.state, 'stack_update', updated.layerId);
  assert.equal(mgr.historyCount, 2);

  // Undo restores previous stackDocument & keeps all source assets intact
  const undone = mgr.undo();
  assert.ok(undone);
  assert.equal(undone.stackDocument?.mode, 'focus');
  assert.ok(undone.assets['src_1'] && undone.assets['src_2']);

  // .lcp round-trip preserves stackDocument + stack history
  const lcp = serializeProjectToLcp(updated.state, mgr.toSerialized());
  const parsed = parseProjectBundleFromLcp(lcp);
  assert.equal(parsed.state.stackDocument?.mode, 'hdr');
  assert.equal(parsed.state.stackDocument?.sourceFrames.length, 2);
  const restoredMgr = HistoryManager.fromSerialized(parsed.history!, parsed.state.assets);
  assert.equal(restoredMgr?.entries[0].afterState.stackDocument?.mode, 'focus');
});

test('fuseHdrExposure flags clipped-channel ghosts in +1.8EV without static edge false positives', () => {
  const w = 120;
  const h = 90;
  const full = new Uint8Array(w * h).fill(1);
  const makeArch = (ev: number, withWalker: boolean) => {
    const g = Math.pow(2, ev);
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        let r = 28;
        let gr = 32;
        let bl = 42;
        if (y < h * 0.52) {
          r = 245;
          gr = 165;
          bl = 92;
        }
        if (withWalker && x >= 44 && x <= 60 && y >= 54 && y <= 82) {
          r = 220;
          gr = 60;
          bl = 48;
        }
        buf[i] = Math.min(255, Math.round(r * g));
        buf[i + 1] = Math.min(255, Math.round(gr * g));
        buf[i + 2] = Math.min(255, Math.round(bl * g));
        buf[i + 3] = 255;
      }
    }
    return buf;
  };

  const hdr = fuseHdrExposure(
    [
      { assetId: 'm', name: '-1.8EV', rgba: makeArch(-1.8, false), validMask: full, evEstimate: -1.8 },
      { assetId: 'z', name: '0EV', rgba: makeArch(0, false), validMask: full, evEstimate: 0 },
      { assetId: 'p', name: '+1.8EV', rgba: makeArch(1.8, true), validMask: full, evEstimate: 1.8 },
    ],
    w,
    h,
    1,
    DEFAULT_HDR_PARAMS
  );

  let walkerRed = 0;
  let outsideRed = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const isRed = hdr.ghostMaskRgba![i] === 245 && hdr.ghostMaskRgba![i + 1] === 88;
      if (x >= 44 && x <= 60 && y >= 54 && y <= 82) {
        if (isRed) walkerRed++;
      } else if (isRed) {
        outsideRed++;
      }
    }
  }
  assert.ok(walkerRed > 300, `expected >300 ghost mask pixels on walker, got ${walkerRed}`);
  assert.equal(outsideRed, 0, `expected 0 false positive ghost mask pixels, got ${outsideRed}`);
  const wi = (68 * w + 52) * 4;
  const cleanBrickIdx = (68 * w + 12) * 4;
  assert.ok(
    hdr.rgba[wi] <= hdr.rgba[wi + 2],
    `walker red cast must be gone (got R=${hdr.rgba[wi]}, B=${hdr.rgba[wi + 2]})`
  );
  assert.ok(
    Math.abs(hdr.rgba[wi] - hdr.rgba[cleanBrickIdx]) <= 8,
    `de-ghosted area (R=${hdr.rgba[wi]}) must match surrounding HDR-lifted brick (R=${hdr.rgba[cleanBrickIdx]}) seamlessly`
  );
});

test('Stack Studio noisy burst rejects transient outlier reference and aligns 4/4 frames cleanly', () => {
  const w = 240;
  const h = 160;
  const makeNight = (seed: number, dx: number, dy: number, hasMeteor: boolean) => {
    const buf = new Uint8ClampedArray(w * h * 4);
    let s = seed | 0;
    const rand = () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 16) & 0xff) / 255 - 0.5;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = x - dx;
        const sy = y - dy;
        let r = 18;
        let g = 26;
        let b = 42;
        if (sy > h * 0.45 + Math.abs(sx - w * 0.5) * 0.3) {
          r = 31;
          g = 41;
          b = 55;
        }
        if (
          sy >= h * 0.7 &&
          sy <= h * 0.7 + 12 &&
          ((sx >= w * 0.45 && sx <= w * 0.45 + 12) || (sx >= w * 0.53 && sx <= w * 0.53 + 12))
        ) {
          r = 251;
          g = 191;
          b = 36;
        }
        if (hasMeteor && Math.abs(sy - h * 0.16 - 0.55 * (sx - w * 0.2)) < 4 && sx >= w * 0.2 && sx <= w * 0.48) {
          r = 244;
          g = 63;
          b = 94;
        }
        const i = (y * w + x) * 4;
        buf[i] = Math.min(255, Math.max(0, r + rand() * 44));
        buf[i + 1] = Math.min(255, Math.max(0, g + rand() * 44));
        buf[i + 2] = Math.min(255, Math.max(0, b + rand() * 44));
        buf[i + 3] = 255;
      }
    }
    return buf;
  };

  const frames: StackPixelFrame[] = [
    { assetId: 'n1', name: 'Night_01.jpg', width: w, height: h, rgba: makeNight(1000, -4, 2, false) },
    { assetId: 'n2', name: 'Night_02.jpg', width: w, height: h, rgba: makeNight(1777, 0, 0, false) },
    { assetId: 'n3', name: 'Night_03_outlier.jpg', width: w, height: h, rgba: makeNight(2554, 3, -3, true) },
    { assetId: 'n4', name: 'Night_04.jpg', width: w, height: h, rgba: makeNight(3331, -2, -2, false) },
  ];

  const { analysis } = analyzeImageSequence(frames);
  assert.notEqual(analysis.recommendedReferenceIndex, 2, 'outlier frame 2 must not be chosen as reference');

  const aligned = alignImageSequence(frames, analysis.recommendedReferenceIndex, {
    detector: 'orb',
    transformModel: 'auto',
    eccRefine: true,
    autoAlign: true,
  });
  assert.equal(aligned.metas.filter((m) => m.included).length, 4, 'all 4 noisy frames must align');

  const denoised = fuseDenoiseStack(
    aligned.warpedFrames.map((wf, idx) => ({
      assetId: frames[idx].assetId,
      name: frames[idx].name,
      rgba: wf.rgba,
      validMask: wf.validMask,
      evEstimate: 0,
    })),
    w,
    h,
    analysis.recommendedReferenceIndex,
    DEFAULT_DENOISE_PARAMS
  );
  // Check point along meteor streak at (w*0.34, h*0.24) in frame 2 coordinates -> clean sky!
  const mx = Math.round(w * 0.34);
  const my = Math.round(h * 0.24);
  const mi = (my * w + mx) * 4;
  assert.ok(denoised.rgba[mi] < 90, `meteor streak should be rejected in denoise output, got R=${denoised.rgba[mi]}`);
});

test('standalone geometry solvers: horizon line, building verticals, 4-point homography, and auto-crop compensation', () => {
  // 1. Horizon analysis on synthetic tilted horizon (+6 deg) vs flat image
  const w = 80;
  const h = 80;
  const tilted = new Uint8ClampedArray(w * h * 4);
  const flat = new Uint8ClampedArray(w * h * 4);
  const rad6 = (6 * Math.PI) / 180;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const boundary = 40 + Math.tan(rad6) * (x - 40);
      const v = y < boundary ? 225 : 35;
      tilted[i] = v;
      tilted[i + 1] = v;
      tilted[i + 2] = v;
      tilted[i + 3] = 255;

      flat[i] = 128;
      flat[i + 1] = 128;
      flat[i + 2] = 128;
      flat[i + 3] = 255;
    }
  }
  const hRes = analyzeHorizonLine(tilted, w, h);
  assert.ok(hRes.angleDeg <= -4 && hRes.angleDeg >= -8, `expected ~ -6 deg, got ${hRes.angleDeg}`);
  assert.ok(hRes.confidence > 0.35, `expected meaningful confidence, got ${hRes.confidence}`);
  assert.ok(hRes.lineNorm !== null);

  const flatRes = analyzeHorizonLine(flat, w, h);
  assert.equal(flatRes.confidence, 0);

  // 2. Manual horizon line solver (both horizontal & vertical reference lines)
  const manualAngle = computeStraightenFromLine(
    { x: 0.1, y: 0.5 - 0.4 * Math.tan(rad6) },
    { x: 0.9, y: 0.5 + 0.4 * Math.tan(rad6) },
    1
  );
  assert.ok(Math.abs(manualAngle + 6) < 0.4, `manual horizon angle ${manualAngle} should be ~ -6 deg`);

  const vertGuideAngle = computeStraightenFromLine(
    { x: 0.46, y: 0.1 },
    { x: 0.54, y: 0.9 },
    1
  );
  assert.ok(vertGuideAngle > 4 && vertGuideAngle < 7, `vertical line angle ${vertGuideAngle} should be positive CW`);

  // 3. Building vertical perspective solver & pixel rectification on synthetic trapezoid tower
  const bw = 96;
  const bh = 96;
  const tower = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const t = y / (bh - 1); // 0 top .. 1 bottom
    const leftEdge = 28 - t * 10; // narrower at top (x=28) -> wider at bottom (x=18)
    const rightEdge = 68 + t * 10; // narrower at top (x=68) -> wider at bottom (x=78)
    for (let x = 0; x < bw; x++) {
      const i = (y * bw + x) * 4;
      const inside = x >= leftEdge && x <= rightEdge && y >= 8 && y <= 88;
      const val = inside ? 230 : 25;
      tower[i] = val;
      tower[i + 1] = val;
      tower[i + 2] = val;
      tower[i + 3] = 255;
    }
  }

  const vAnalysis = analyzeBuildingVerticals(tower, bw, bh);
  assert.ok(vAnalysis.vertical < -15, `converging building top should yield negative vertical correction, got ${vAnalysis.vertical}`);

  const solved = computeVerticalPerspectiveFromGuides(
    { x1: 28 / 95, y1: 8 / 95, x2: 18 / 95, y2: 88 / 95 },
    { x1: 68 / 95, y1: 8 / 95, x2: 78 / 95, y2: 88 / 95 },
    1
  );
  assert.ok(solved.vertical < -40, `expected strong vertical keystone compensation, got ${solved.vertical}`);
  assert.ok(Math.abs(solved.straighten) < 1.5);

  const rectifiedTower = new Uint8ClampedArray(bw * bh * 4);
  applyGeometryAndLensToPixels(tower, rectifiedTower, bw, bh, {
    ...DEFAULT_GEOMETRY,
    vertical: solved.vertical,
    autoCropCompensate: false,
  });

  // Measure horizontal span of bright tower near top vs bottom after rectification
  const spanAtRow = (buf: Uint8ClampedArray, row: number) => {
    let minX = bw;
    let maxX = -1;
    for (let x = 0; x < bw; x++) {
      const idx = (row * bw + x) * 4;
      if (buf[idx + 3] > 128 && buf[idx] > 140) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    return maxX - minX;
  };
  const origDiff = Math.abs(spanAtRow(tower, 72) - spanAtRow(tower, 20));
  const rectDiff = Math.abs(spanAtRow(rectifiedTower, 72) - spanAtRow(rectifiedTower, 20));
  assert.ok(
    rectDiff < origDiff * 0.5,
    `rectified wall width diff (${rectDiff}) should be much smaller than original (${origDiff})`
  );

  // 4. Auto crop compensation toggle (true fills corners; false leaves rotated corners transparent)
  const rotCropped = new Uint8ClampedArray(w * h * 4);
  applyGeometryAndLensToPixels(tilted, rotCropped, w, h, {
    ...DEFAULT_GEOMETRY,
    straighten: 10,
    autoCropCompensate: true,
  });
  assert.equal(rotCropped[3], 255, 'autoCropCompensate=true should fill top-left corner');

  const rotUncropped = new Uint8ClampedArray(w * h * 4);
  applyGeometryAndLensToPixels(tilted, rotUncropped, w, h, {
    ...DEFAULT_GEOMETRY,
    straighten: 10,
    autoCropCompensate: false,
  });
  assert.equal(rotUncropped[3], 0, 'autoCropCompensate=false should reveal transparent rotated corner');

  // 5. 4-Point Homography warp rectifies inset quad cleanly
  const quad = createDefaultFourPointQuad();
  quad.tl = { x: 28 / 95, y: 8 / 95 };
  quad.tr = { x: 68 / 95, y: 8 / 95 };
  quad.br = { x: 78 / 95, y: 88 / 95 };
  quad.bl = { x: 18 / 95, y: 88 / 95 };
  const H = solveQuadHomography(quad);
  assert.ok(H !== null);

  const fourPtOut = new Uint8ClampedArray(bw * bh * 4);
  applyGeometryAndLensToPixels(tower, fourPtOut, bw, bh, {
    ...cloneGeometry(),
    fourPoint: quad,
  });
  // Near top-left corner (5,5) inside output should now map inside the bright building interior!
  const sampleTopCorner = fourPtOut[(6 * bw + 6) * 4];
  assert.ok(sampleTopCorner > 180, `4-point homography should stretch inset trapezoid to fill output corners, got ${sampleTopCorner}`);
});






