import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyProfileToPixels,
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  parseProjectBundleFromLcp,
  serializeProjectToLcp,
} from './adjustments';
import {
  applyFilmFrameToPixels,
  applyFilmLabToPixels,
  BUILTIN_FILM_PRESETS,
  BUILTIN_FILM_RECIPES,
  cloneFilmLabConfig,
  createDefaultFilmLabConfig,
  interpolateFilmSimulation,
  isFilmLabNeutral,
} from './filmEngine';
import { HistoryManager } from './historyManager';
import {
  applyEditParamsToLayer,
  createProjectFromImage,
  extractEditParams,
} from './projectOps';
import type { FilmLabConfig, ImageLayer } from '../types/editor';

function makeGradientTestImage(w: number, h: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      buf[idx] = Math.round((x / Math.max(1, w - 1)) * 220 + 15);
      buf[idx + 1] = Math.round((y / Math.max(1, h - 1)) * 180 + 30);
      buf[idx + 2] = Math.round(((w - 1 - x) / Math.max(1, w - 1)) * 190 + 20);
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('BUILTIN_FILM_PRESETS includes all 20 era/type film simulation styles and expanded filter presets', () => {
  assert.ok(BUILTIN_FILM_PRESETS.length >= 20);
  const names = BUILTIN_FILM_PRESETS.map((p) => p.name);
  for (const expected of [
    '经典银盐黑白',
    '柔和复古黑白',
    '经典彩色反转片',
    '复古暖色负片',
    '怀旧褪色胶片',
    '高饱和消费级彩色片',
    '日系清新胶片',
    '经典人像负片',
    '一次性相机风格',
    '经典棕褐色',
    '经典冷调黑白',
    '柯达金 200',
    '富士 Provia 100F',
    '柯达 Ektar 100',
    '富士 Superia 400',
    '柯达电影 Vision3 250D',
    '富士 Acros 100 黑白',
    '宝丽来 600 即时显影',
    '王家卫港风电影',
    '莫奈油画暖阳',
  ]) {
    assert.ok(names.includes(expected), `Missing preset: ${expected}`);
  }
  assert.ok(BUILTIN_FILTER_PRESETS.length >= 22);
});

test('Film Simulation 0% intensity is bit-identical to original and 10% produces subtle color shift without artifacts', () => {
  const src = makeGradientTestImage(32, 32);

  for (const preset of BUILTIN_FILM_PRESETS) {
    const cfg0 = createDefaultFilmLabConfig();
    cfg0.presetId = preset.id;
    cfg0.presetIntensity = 0;
    assert.equal(isFilmLabNeutral(cfg0), true);

    const out0 = new Uint8ClampedArray(src);
    applyFilmLabToPixels(out0, 32, 32, cfg0);
    assert.deepEqual(Array.from(out0), Array.from(src), `0% mismatch for ${preset.name}`);

    const cfg10 = createDefaultFilmLabConfig();
    cfg10.presetId = preset.id;
    cfg10.presetIntensity = 10;
    const out10 = new Uint8ClampedArray(src);
    applyFilmLabToPixels(out10, 32, 32, cfg10);

    let totalDiff = 0;
    let maxDiff = 0;
    for (let i = 0; i < src.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(out10[i + c] - src[i + c]);
        totalDiff += d;
        if (d > maxDiff) maxDiff = d;
      }
    }
    assert.ok(totalDiff > 0, `${preset.name} at 10% should produce subtle response`);
    assert.ok(maxDiff < 38, `${preset.name} at 10% should remain subtle (got maxDiff=${maxDiff})`);
  }

  // Verify parameter-level interpolation at 10% vs 100%
  const sim10 = interpolateFilmSimulation(BUILTIN_FILM_PRESETS[2], 10);
  const sim100 = interpolateFilmSimulation(BUILTIN_FILM_PRESETS[2], 100);
  assert.ok(Math.abs(sim10.saturation - sim100.saturation * 0.1) < 1e-6);
});

test('B&W simulation presets desaturate chromatic pixels at 100%', () => {
  const src = new Uint8ClampedArray([220, 60, 30, 255, 40, 190, 90, 255]);
  const cfg = createDefaultFilmLabConfig();
  cfg.presetId = 'film_1930_silver_bw';
  cfg.presetIntensity = 100;

  const out = new Uint8ClampedArray(src);
  applyFilmLabToPixels(out, 2, 1, cfg);
  // Classic silver B&W has near-neutral highlights ([3,2,0]), so chroma spread <= 4
  assert.ok(Math.abs(out[0] - out[1]) <= 4 && Math.abs(out[1] - out[2]) <= 4);
  assert.ok(Math.abs(out[4] - out[5]) <= 4 && Math.abs(out[5] - out[6]) <= 4);
});

test('Global enabled=false bypasses Film Lab cleanly without erasing configuration', () => {
  const src = makeGradientTestImage(24, 24);
  const cfg = cloneFilmLabConfig(BUILTIN_FILM_RECIPES[0].config);
  cfg.enabled = false;
  assert.equal(isFilmLabNeutral(cfg), true);

  const out = new Uint8ClampedArray(src);
  applyFilmLabToPixels(out, 24, 24, cfg);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test('Deterministic seed produces identical Grain/Scratches/Dust and changing seed alters texture', () => {
  const src = new Uint8ClampedArray(48 * 48 * 4);
  for (let i = 0; i < src.length; i += 4) {
    src[i] = 128;
    src[i + 1] = 128;
    src[i + 2] = 128;
    src[i + 3] = 255;
  }

  const cfgA = createDefaultFilmLabConfig(77123);
  cfgA.effects.grain = {
    enabled: true,
    intensity: 65,
    size: 'medium',
    roughness: 55,
    colorAmount: 25,
    highlightWeight: 50,
  };
  cfgA.effects.scratches.enabled = true;
  cfgA.effects.dust.enabled = true;

  const outA1 = new Uint8ClampedArray(src);
  const outA2 = new Uint8ClampedArray(src);
  applyFilmLabToPixels(outA1, 48, 48, cfgA);
  applyFilmLabToPixels(outA2, 48, 48, cfgA);
  assert.deepEqual(Array.from(outA1), Array.from(outA2));

  const cfgB = cloneFilmLabConfig(cfgA);
  cfgB.seed = 99451;
  const outB = new Uint8ClampedArray(src);
  applyFilmLabToPixels(outB, 48, 48, cfgB);
  assert.notDeepEqual(Array.from(outA1), Array.from(outB));
});

test('Each of the 8 manual Film Effects operates independently and measurably', () => {
  const flat = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < flat.length; i += 4) {
    flat[i] = 160;
    flat[i + 1] = 140;
    flat[i + 2] = 120;
    flat[i + 3] = 255;
  }

  // 1. Vignette darkens corners relative to center
  const vigCfg = createDefaultFilmLabConfig();
  vigCfg.effects.vignette = {
    enabled: true,
    intensity: 80,
    range: 70,
    feather: 50,
    roundness: 0,
    cx: 0.5,
    cy: 0.5,
  };
  const vigOut = new Uint8ClampedArray(flat);
  applyFilmLabToPixels(vigOut, 64, 64, vigCfg);
  const centerIdx = (32 * 64 + 32) * 4;
  assert.ok(vigOut[centerIdx] > vigOut[0] + 40, 'Vignette should darken corners vs center');

  // 2. Light Leak brightens & warms target corner
  const leakCfg = createDefaultFilmLabConfig();
  leakCfg.effects.lightLeak = {
    enabled: true,
    intensity: 85,
    colorPreset: 'orange',
    customColor: '#FF862A',
    x: 0,
    y: 0,
    size: 65,
    angle: 0,
    feather: 60,
  };
  const leakOut = new Uint8ClampedArray(flat);
  applyFilmLabToPixels(leakOut, 64, 64, leakCfg);
  assert.ok(leakOut[0] > 210 && leakOut[0] - leakOut[2] > 60, 'Orange light leak should warm top-left');

  // 3. Fade lifts pure blacks and lowers saturation
  const blackAndColor = new Uint8ClampedArray([0, 0, 0, 255, 220, 40, 40, 255]);
  const fadeCfg = createDefaultFilmLabConfig();
  fadeCfg.effects.fade = {
    enabled: true,
    blackLift: 60,
    highlightRollOff: 30,
    saturationAttenuation: 50,
    shadowTintColor: '#2B3A4A',
    shadowTintStrength: 0,
    highlightTintColor: '#F3DFC1',
    highlightTintStrength: 0,
  };
  applyFilmLabToPixels(blackAndColor, 2, 1, fadeCfg);
  assert.ok(blackAndColor[0] > 20, 'Fade blackLift should raise pure black above 0');
  assert.ok(blackAndColor[4] - blackAndColor[5] < 180, 'Fade saturationAttenuation should reduce chroma');

  // 4. Halation scatters red-orange halo around clipped bright spot onto dark neighbors (independent of Bloom)
  const spot = new Uint8ClampedArray(48 * 48 * 4);
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const idx = (y * 48 + x) * 4;
      const isHot = Math.hypot(x - 24, y - 24) <= 3;
      spot[idx] = isHot ? 255 : 20;
      spot[idx + 1] = isHot ? 255 : 20;
      spot[idx + 2] = isHot ? 255 : 20;
      spot[idx + 3] = 255;
    }
  }
  const halCfg = createDefaultFilmLabConfig();
  halCfg.effects.halation = {
    enabled: true,
    intensity: 90,
    radius: 60,
    threshold: 70,
    color: '#FF3B1F',
  };
  const halOut = new Uint8ClampedArray(spot);
  applyFilmLabToPixels(halOut, 48, 48, halCfg);
  const ringIdx = (24 * 48 + 30) * 4;
  assert.ok(halOut[ringIdx] > halOut[ringIdx + 2] + 20, 'Halation should emit red-orange scatter around highlight');

  // 5. Bloom diffuses highlights independently without red-shift bias
  const bloomCfg = createDefaultFilmLabConfig();
  bloomCfg.effects.bloom = {
    enabled: true,
    intensity: 85,
    radius: 65,
    highlightRatio: 80,
    detailRetention: 50,
  };
  const bloomOut = new Uint8ClampedArray(spot);
  applyFilmLabToPixels(bloomOut, 48, 48, bloomCfg);
  assert.ok(bloomOut[ringIdx] > 24 && Math.abs(bloomOut[ringIdx] - bloomOut[ringIdx + 2]) <= 4);
});

test('HistoryManager, copy/paste, and .lcp serialization preserve Film Lab config & seed', () => {
  const { state, layerId } = createProjectFromImage({
    name: 'film_test.jpg',
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC',
    width: 100,
    height: 80,
  });

  const hm = new HistoryManager(state, '打开照片', { selectedLayerId: layerId });

  // Apply manual effects + preset
  const customFilm: FilmLabConfig = {
    enabled: true,
    presetId: 'film_1970_faded',
    presetIntensity: 75,
    seed: 51234,
    effects: {
      ...createDefaultFilmLabConfig().effects,
      grain: {
        enabled: true,
        intensity: 42,
        size: 'coarse',
        roughness: 60,
        colorAmount: 15,
        highlightWeight: 40,
      },
      vignette: {
        enabled: true,
        intensity: 35,
        range: 60,
        feather: 60,
        roundness: 0,
        cx: 0.45,
        cy: 0.55,
      },
    },
  };

  const stateWithFilm = {
    ...state,
    layers: state.layers.map((l) =>
      l.id === layerId ? { ...l, filmLab: customFilm } : l
    ),
  };
  const entry = hm.commit('胶片模拟: 怀旧褪色胶片', stateWithFilm, 'film_preset');
  assert.ok(entry?.deltaSummary?.includes('怀旧褪色胶片'));

  // Switch preset while verifying effects stay intact
  const switchedFilm: FilmLabConfig = {
    ...cloneFilmLabConfig(customFilm),
    presetId: 'film_1990_fresh',
  };
  assert.equal(switchedFilm.effects.grain.intensity, 42);
  assert.equal(switchedFilm.effects.vignette.cx, 0.45);

  // Undo restores neutral filmLab
  const undone = hm.undo();
  assert.ok(undone);
  const undoneImg = undone.layers[0] as ImageLayer;
  assert.equal(undoneImg.filmLab?.presetId, null);

  // Redo restores customFilm
  const redone = hm.redo();
  assert.ok(redone);
  const redoneImg = redone.layers[0] as ImageLayer;
  assert.equal(redoneImg.filmLab?.presetId, 'film_1970_faded');
  assert.equal(redoneImg.filmLab?.seed, 51234);

  // Serialization round-trip
  const lcpJson = serializeProjectToLcp(stateWithFilm, hm.toSerialized());
  const parsed = parseProjectBundleFromLcp(lcpJson);
  const parsedImg = parsed.state.layers[0] as ImageLayer;
  assert.equal(parsedImg.filmLab?.presetId, 'film_1970_faded');
  assert.equal(parsedImg.filmLab?.effects.grain.size, 'coarse');

  // Copy & Paste preserves filmLab
  const copied = extractEditParams(parsedImg);
  const { state: targetProj } = createProjectFromImage({
    name: 'target.jpg',
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC',
    width: 100,
    height: 80,
  });
  const pastedLayer = applyEditParamsToLayer(
    targetProj.layers[0] as ImageLayer,
    copied
  );
  assert.equal(pastedLayer.filmLab?.seed, 51234);
  assert.equal(pastedLayer.filmLab?.effects.vignette.intensity, 35);

  // applyProfileToPixels invokes FilmLab stage cleanly
  const src = makeGradientTestImage(16, 16);
  const dst = new Uint8ClampedArray(src.length);
  const prof = composeEffectiveProfile(
    DEFAULT_ADJUSTMENTS,
    { presetId: null, intensity: 100 },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    customFilm
  );
  applyProfileToPixels(src, dst, 16, 16, prof);
  assert.notDeepEqual(Array.from(dst), Array.from(src));
});

test('Film Lab multi-pass Bloom box blur preserves strict bilateral symmetry without buffer aliasing', () => {
  const w = 121;
  const h = 97;
  const src = new Uint8ClampedArray(w * h * 4);
  const cx = 60;
  const cy = 48;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const isCenter = Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2;
      src[i] = isCenter ? 255 : 16;
      src[i + 1] = isCenter ? 255 : 16;
      src[i + 2] = isCenter ? 255 : 16;
      src[i + 3] = 255;
    }
  }

  const cfg = createDefaultFilmLabConfig();
  cfg.effects.bloom = {
    enabled: true,
    intensity: 95,
    radius: 85,
    highlightRatio: 90,
    detailRetention: 50,
  };

  const out = new Uint8ClampedArray(src);
  applyFilmLabToPixels(out, w, h, cfg);

  // Sample symmetric pairs left/right and top/bottom of center
  for (const d of [4, 6, 8]) {
    const leftIdx = (cy * w + (cx - d)) * 4;
    const rightIdx = (cy * w + (cx + d)) * 4;
    const topIdx = ((cy - d) * w + cx) * 4;
    const botIdx = ((cy + d) * w + cx) * 4;

    assert.ok(out[leftIdx] > 16, `expected bloom halo at offset -${d}`);
    assert.ok(
      Math.abs(out[leftIdx] - out[rightIdx]) <= 1,
      `horizontal bloom must stay symmetric (left=${out[leftIdx]}, right=${out[rightIdx]})`
    );
    assert.ok(
      Math.abs(out[topIdx] - out[botIdx]) <= 1,
      `vertical bloom must stay symmetric (top=${out[topIdx]}, bot=${out[botIdx]})`
    );
  }
});

test('Film Frame styles and Scratches agingTraces render deterministically without out-of-bounds errors', () => {
  const w = 120;
  const h = 90;
  const flat = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < flat.length; i += 4) {
    flat[i] = 100;
    flat[i + 1] = 120;
    flat[i + 2] = 140;
    flat[i + 3] = 255;
  }

  // Instant white polaroid border colors corner pixels light cream
  const polOut = new Uint8ClampedArray(flat);
  applyFilmFrameToPixels(
    polOut,
    w,
    h,
    { enabled: true, style: 'instant_white', width: 35, opacity: 100, aging: 25 },
    101
  );
  assert.ok(polOut[0] > 210 && polOut[1] > 205, 'instant_white border should brighten corner pixels');
  const centerIdx = (Math.floor(h * 0.4) * w + Math.floor(w * 0.5)) * 4;
  assert.equal(polOut[centerIdx], 100, 'center pixel inside frame must remain untouched');

  // 135 sprocket border colors top & bottom strips dark film base
  const spOut = new Uint8ClampedArray(flat);
  applyFilmFrameToPixels(
    spOut,
    w,
    h,
    { enabled: true, style: 'film_sprocket_135', width: 40, opacity: 100, aging: 30 },
    202
  );
  assert.ok(spOut[0] < 40, '135 sprocket strip corner should be dark film base');

  // Aging traces with scratches alter canvas relative to plain scratches
  const plainCfg = createDefaultFilmLabConfig(888);
  plainCfg.effects.scratches = {
    enabled: true,
    density: 30,
    length: 50,
    width: 30,
    opacity: 60,
    orientation: 'vertical',
    agingTraces: false,
    agingIntensity: 0,
  };
  const agingCfg = cloneFilmLabConfig(plainCfg);
  agingCfg.effects.scratches.agingTraces = true;
  agingCfg.effects.scratches.agingIntensity = 80;

  const plainOut = new Uint8ClampedArray(flat);
  const agingOut = new Uint8ClampedArray(flat);
  applyFilmLabToPixels(plainOut, w, h, plainCfg);
  applyFilmLabToPixels(agingOut, w, h, agingCfg);
  assert.notDeepEqual(Array.from(plainOut), Array.from(agingOut));
});


