import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import {
  applyColorGradingToPixel,
  applyDehazeToPixels,
  applyPointColorMaskOverlay,
  applyPointColorsToPixel,
  applyTextureToPixels,
  BUILTIN_COLOR_GRADING_PRESETS,
  cloneColorGrading,
  computeGradingZoneWeights,
  createPointColorFromRgb,
  DEFAULT_COLOR_GRADING,
  evaluatePointColorWeight,
  hasActivePointColors,
  isColorGradingNeutral,
  prepareColorGrading,
} from './colorScience';
import {
  applyProfileToPixels,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  hashEffectiveProfile,
  isProfileNeutral,
  parseProjectFromLcp,
  serializeProjectToLcp,
} from './adjustments';
import { HistoryManager } from './historyManager';
import { createProjectFromImage, extractEditParams, applyEditParamsToLayer } from './projectOps';
import type { ImageLayer } from '../types/editor';

test('computeGradingZoneWeights sums to 1 and responds to balance & blending', () => {
  for (const balance of [-80, 0, 80]) {
    for (const blending of [0, 50, 100]) {
      for (let i = 0; i <= 10; i++) {
        const w = computeGradingZoneWeights(i / 10, blending, balance);
        const sum = w.shadows + w.midtones + w.highlights;
        assert.ok(Math.abs(sum - 1) < 1e-6, `sum=${sum} at l=${i / 10}`);
        assert.ok(w.shadows >= 0 && w.midtones >= 0 && w.highlights >= 0);
      }
    }
  }

  const darkW = computeGradingZoneWeights(0.05, 50, 0);
  const midW = computeGradingZoneWeights(0.5, 50, 0);
  const brightW = computeGradingZoneWeights(0.95, 50, 0);
  assert.ok(darkW.shadows > darkW.midtones && darkW.shadows > darkW.highlights);
  assert.ok(midW.midtones > midW.shadows && midW.midtones > midW.highlights);
  assert.ok(brightW.highlights > brightW.midtones && brightW.highlights > brightW.shadows);

  // Positive balance shifts crossover darker, giving highlights greater share at mid-gray
  const negBal = computeGradingZoneWeights(0.55, 45, -75);
  const posBal = computeGradingZoneWeights(0.55, 45, 75);
  assert.ok(posBal.highlights > negBal.highlights);
});

test('3-way Color Grading applies shadow/highlight tints and respects neutral bypass', () => {
  assert.equal(isColorGradingNeutral(DEFAULT_COLOR_GRADING), true);
  const neutralPrep = prepareColorGrading(DEFAULT_COLOR_GRADING);
  assert.equal(neutralPrep.active, false);
  assert.deepEqual(applyColorGradingToPixel(80, 120, 160, neutralPrep), [80, 120, 160]);

  const grading = cloneColorGrading({
    shadows: { hue: 200, saturation: 70, luminance: 0 }, // cool cyan-blue shadows
    midtones: { hue: 0, saturation: 0, luminance: 0 },
    highlights: { hue: 35, saturation: 70, luminance: 15 }, // warm orange-amber highlights + brighter
    blending: 40,
    balance: 0,
  });
  assert.equal(isColorGradingNeutral(grading), false);
  const prep = prepareColorGrading(grading);
  assert.equal(prep.active, true);

  const [sr, sg, sb] = applyColorGradingToPixel(40, 40, 40, prep);
  assert.ok(sb > sr && sg > sr, `expected cool shadow tint, got ${sr},${sg},${sb}`);

  const [hr, hg, hb] = applyColorGradingToPixel(210, 210, 210, prep);
  assert.ok(hr > hb, `expected warm highlight tint, got ${hr},${hg},${hb}`);
  assert.ok((hr + hg + hb) / 3 > 210, 'highlight luminance boost should brighten bright pixels');

  // Verify built-in presets are valid non-neutral configurations
  assert.equal(BUILTIN_COLOR_GRADING_PRESETS.length, 4);
  for (const preset of BUILTIN_COLOR_GRADING_PRESETS) {
    assert.equal(isColorGradingNeutral(preset.config), false);
  }
});

test('Point Color targets sampled hue range selectively and supports mask overlay', () => {
  const swatch = createPointColorFromRgb(230, 80, 35, 'pc-1');
  assert.equal(swatch.sampleHex, '#E65023');
  assert.equal(swatch.enabled, true);
  assert.equal(hasActivePointColors([swatch]), false);

  const activeSwatch = {
    ...swatch,
    range: 35,
    hueShift: 65,
    satShift: 20,
    lumShift: -15,
  };
  assert.equal(hasActivePointColors([activeSwatch]), true);
  assert.equal(hasActivePointColors([{ ...activeSwatch, enabled: false }]), false);

  // Target pixel has high weight; unrelated green & gray pixels have ~0 weight
  const targetWeight = evaluatePointColorWeight(activeSwatch.targetHue, activeSwatch.targetSat, activeSwatch.targetLum, activeSwatch);
  const greenWeight = evaluatePointColorWeight(120, 0.7, 0.45, activeSwatch);
  const grayWeight = evaluatePointColorWeight(0, 0.01, 0.5, activeSwatch);
  assert.ok(targetWeight > 0.9);
  assert.ok(greenWeight < 0.05);
  assert.ok(grayWeight < 0.05);

  const [tr, tg, tb] = applyPointColorsToPixel(230, 80, 35, [activeSwatch]);
  assert.ok(Math.abs(tg - 80) > 25 || Math.abs(tr - 230) > 25, 'sampled color should shift noticeably');

  const [gr, gg, gb] = applyPointColorsToPixel(45, 185, 60, [activeSwatch]);
  assert.ok(Math.abs(gr - 45) <= 1 && Math.abs(gg - 185) <= 1 && Math.abs(gb - 60) <= 1);

  // Selection overlay preserves matched pixel color while dimming non-matched pixels
  const buf = new Uint8ClampedArray([
    230, 80, 35, 255, // pixel 0: matched orange-red
    45, 185, 60, 255, // pixel 1: unmatched green
  ]);
  applyPointColorMaskOverlay(buf, activeSwatch);
  assert.ok(buf[0] > 210 && buf[1] < 95, 'matched pixel keeps vivid hue');
  assert.ok(buf[5] < 70, `unmatched green pixel should be dimmed/desaturated, got G=${buf[5]}`);
});

test('Texture enhances or smooths micro-detail without changing neutral pixels', () => {
  const w = 16;
  const h = 16;
  const base = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const val = (x + y) % 2 === 0 ? 112 : 144;
      const idx = (y * w + x) * 4;
      base[idx] = val;
      base[idx + 1] = val;
      base[idx + 2] = val;
      base[idx + 3] = 255;
    }
  }

  const zero = new Uint8ClampedArray(base);
  applyTextureToPixels(zero, w, h, 0);
  assert.deepEqual(zero, base);

  const boosted = new Uint8ClampedArray(base);
  applyTextureToPixels(boosted, w, h, 85);
  const diffBoost = Math.abs(boosted[0] - boosted[4]);
  const diffBase = Math.abs(base[0] - base[4]);
  assert.ok(diffBoost > diffBase, `expected positive texture to boost micro-contrast (${diffBoost} > ${diffBase})`);

  const smoothed = new Uint8ClampedArray(base);
  applyTextureToPixels(smoothed, w, h, -85);
  const diffSmooth = Math.abs(smoothed[0] - smoothed[4]);
  assert.ok(diffSmooth < diffBase, `expected negative texture to smooth micro-contrast (${diffSmooth} < ${diffBase})`);
});

test('Dehaze recovers contrast on hazy scenes and negative dehaze adds mist', () => {
  const w = 24;
  const h = 24;
  const base = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      // Top sky veil vs hazy foreground terrain
      const isSky = y < h / 2;
      base[idx] = isSky ? 225 : 138;
      base[idx + 1] = isSky ? 230 : 146;
      base[idx + 2] = isSky ? 238 : 156;
      base[idx + 3] = 255;
    }
  }

  const zero = new Uint8ClampedArray(base);
  applyDehazeToPixels(zero, w, h, 0);
  assert.deepEqual(zero, base);

  const dehazed = new Uint8ClampedArray(base);
  applyDehazeToPixels(dehazed, w, h, 75);
  const bottomIdx = (20 * w + 12) * 4;
  assert.ok(
    dehazed[bottomIdx] < base[bottomIdx],
    `expected dehaze to deepen hazy foreground (${dehazed[bottomIdx]} < ${base[bottomIdx]})`
  );

  const misted = new Uint8ClampedArray(base);
  applyDehazeToPixels(misted, w, h, -75);
  assert.ok(
    misted[bottomIdx] > base[bottomIdx],
    `expected negative dehaze to brighten/veil foreground (${misted[bottomIdx]} > ${base[bottomIdx]})`
  );
});

const VALID_2X2_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC';

test('Test PNG fixture is genuinely decodable 2x2 RGBA PNG', () => {
  const b64 = VALID_2X2_PNG_DATA_URI.split(',')[1];
  const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  assert.deepEqual(Array.from(bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let hasIend = false;
  const idatParts: Uint8Array[] = [];
  while (pos + 12 <= bytes.length) {
    const len = dv.getUint32(pos, false);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const payload = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, false);
      height = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(4, false);
    } else if (type === 'IDAT') {
      idatParts.push(payload);
    } else if (type === 'IEND') {
      hasIend = true;
    }
    pos += 12 + len;
  }
  assert.equal(width, 2);
  assert.equal(height, 2);
  assert.equal(hasIend, true);
  const compressed = Buffer.concat(idatParts.map((p) => Buffer.from(p)));
  const rawScanlines = inflateSync(compressed);
  // 2 rows * (1 filter byte + 2 * 4 RGBA bytes) = 18 bytes
  assert.equal(rawScanlines.length, 18);
  assert.equal(rawScanlines[1], 220);
  assert.equal(rawScanlines[2], 80);
  assert.equal(rawScanlines[3], 40);
  assert.equal(rawScanlines[4], 255);
});

test('Pipeline profile, copy/paste, HistoryManager, and .lcp round-trip preserve color science edits', () => {
  const { state: project } = createProjectFromImage({
    name: 'test.jpg',
    src: VALID_2X2_PNG_DATA_URI,
    width: 12,
    height: 12,
  });
  const layer = project.layers[0] as ImageLayer;

  const neutralProfile = composeEffectiveProfile(
    layer.adjustments,
    layer.filter,
    undefined,
    layer.curves,
    layer.hsl,
    layer.masks,
    layer.geometry,
    layer.retouchStrokes,
    layer.filmLab,
    layer.colorGrading,
    layer.pointColors
  );
  assert.equal(isProfileNeutral(neutralProfile), true);

  const editedLayer: ImageLayer = {
    ...layer,
    adjustments: { ...DEFAULT_ADJUSTMENTS, texture: 28, dehaze: 34 },
    colorGrading: cloneColorGrading(BUILTIN_COLOR_GRADING_PRESETS[0].config),
    pointColors: [{ ...createPointColorFromRgb(210, 90, 40, 'pc-1'), hueShift: 22 }],
  };

  const editedProfile = composeEffectiveProfile(
    editedLayer.adjustments,
    editedLayer.filter,
    undefined,
    editedLayer.curves,
    editedLayer.hsl,
    editedLayer.masks,
    editedLayer.geometry,
    editedLayer.retouchStrokes,
    editedLayer.filmLab,
    editedLayer.colorGrading,
    editedLayer.pointColors
  );
  assert.equal(isProfileNeutral(editedProfile), false);
  assert.notEqual(hashEffectiveProfile(neutralProfile), hashEffectiveProfile(editedProfile));

  const src = new Uint8ClampedArray(12 * 12 * 4);
  for (let i = 0; i < 12 * 12; i++) {
    const idx = i * 4;
    src[idx] = (i % 2 === 0 ? 190 : 110);
    src[idx + 1] = 100;
    src[idx + 2] = 65;
    src[idx + 3] = 255;
  }
  const dst = new Uint8ClampedArray(src.length);
  applyProfileToPixels(src, dst, 12, 12, editedProfile);
  assert.notDeepEqual(dst, src);

  // Copy/paste params round-trip
  const copied = extractEditParams(editedLayer);
  const pastedLayer = applyEditParamsToLayer(layer, copied);
  assert.equal(pastedLayer.adjustments.texture, 28);
  assert.equal(pastedLayer.adjustments.dehaze, 34);
  assert.equal(pastedLayer.colorGrading?.shadows.hue, 196);
  assert.equal(pastedLayer.pointColors?.length, 1);

  // HistoryManager records color science diffs cleanly across individual commits
  const hm = new HistoryManager(project);
  const step1Layer: ImageLayer = {
    ...layer,
    adjustments: { ...DEFAULT_ADJUSTMENTS, texture: 28, dehaze: 34 },
  };
  const e1 = hm.commit('质感与去雾', { ...project, layers: [step1Layer] }, 'adjust_detail');
  assert.ok(e1?.deltaSummary?.includes('纹理'));
  assert.ok(e1?.deltaSummary?.includes('去雾'));

  const step2Layer: ImageLayer = {
    ...step1Layer,
    colorGrading: editedLayer.colorGrading,
  };
  const e2 = hm.commit('三向色彩分级', { ...project, layers: [step2Layer] }, 'adjust_color_grading');
  assert.ok(e2?.deltaSummary?.includes('混合') && e2?.deltaSummary?.includes('平衡'));

  const e3 = hm.commit('点颜色调整', { ...project, layers: [editedLayer] }, 'adjust_point_color');
  assert.ok(e3?.deltaSummary?.includes('点颜色 共 1 组'));

  const nextProject = { ...project, layers: [editedLayer] };

  // .lcp round-trip
  const raw = serializeProjectToLcp(nextProject);
  const parsed = parseProjectFromLcp(raw);
  const parsedLayer = parsed.layers[0] as ImageLayer;
  assert.equal(parsedLayer.adjustments.texture, 28);
  assert.equal(parsedLayer.adjustments.dehaze, 34);
  assert.equal(parsedLayer.colorGrading?.highlights.hue, 36);
  assert.equal(parsedLayer.pointColors?.[0].hueShift, 22);
});
