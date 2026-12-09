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
  parseProjectFromLcp,
  serializeProjectToLcp,
} from './adjustments';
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
  deleteLayer,
  duplicateLayer,
  extractEditParams,
  flipProjectCanvas,
  pushHistoryEntry,
  reorderLayer,
  resizeProject,
  rotateProjectCanvas,
} from './projectOps';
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
