import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyProfileToPixels16,
  BUILTIN_FILTER_PRESETS,
  composeEffectiveProfile,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_RAW_DEVELOP,
  expandRgba8To16,
  getRawWbPresetMultipliers,
  isRawDevelopNeutral,
  mapDemosaicToLibRawQual,
  packRgba16To8,
  parseProjectBundleFromLcp,
  serializeProjectToLcp,
} from './adjustments';
import {
  convertSrgbRgba16ColorSpace,
  encodeRgbaToTiffBuffer,
} from './exportBinary';
import {
  applyEditParamsToLayer,
  createProjectFromImage,
  extractEditParams,
} from './projectOps';
import {
  advanceSmoothRawProgress,
  clampRawProgressPercent,
  formatRawProgressBytes,
} from '../utils/rawOpenProgress';
import { hasTrue16BitSourceForProject } from './canvasRenderer';
import type { ImageLayer } from '../types/editor';

test('rawDevelop utility helpers and neutral detection behave accurately', () => {
  assert.equal(DEFAULT_RAW_DEVELOP.neutralBaseline, false);
  assert.equal(isRawDevelopNeutral(undefined), true);
  assert.equal(isRawDevelopNeutral(DEFAULT_RAW_DEVELOP), true);
  assert.equal(
    isRawDevelopNeutral({ ...DEFAULT_RAW_DEVELOP, highlightRecovery: 35 }),
    false
  );
  assert.equal(
    isRawDevelopNeutral({ ...DEFAULT_RAW_DEVELOP, wbPreset: 'daylight' }),
    false
  );
  assert.equal(
    isRawDevelopNeutral({ ...DEFAULT_RAW_DEVELOP, neutralBaseline: true }),
    false
  );

  assert.equal(mapDemosaicToLibRawQual('linear'), 0);
  assert.equal(mapDemosaicToLibRawQual('ahd'), 3);
  assert.equal(mapDemosaicToLibRawQual('dcb'), 4);
  assert.equal(mapDemosaicToLibRawQual('dht'), 11);

  const tungsten = getRawWbPresetMultipliers('tungsten');
  assert.ok(tungsten[0] < 1 && tungsten[2] > 1);
  const daylight = getRawWbPresetMultipliers('daylight');
  assert.ok(daylight[0] > 1 && daylight[2] < 1);
});

test('rawOpenProgress helpers clamp, advance monotonically, and format sizes', () => {
  assert.equal(clampRawProgressPercent(-5, 0), 0);
  assert.equal(clampRawProgressPercent(42, 0), 42);
  assert.equal(clampRawProgressPercent(18, 42), 42);
  assert.equal(clampRawProgressPercent(135, 42), 100);

  let cur = 46;
  for (let i = 0; i < 40; i++) {
    const next = advanceSmoothRawProgress(cur, 75);
    assert.ok(next >= cur && next <= 75);
    cur = next;
  }
  assert.equal(advanceSmoothRawProgress(75, 75), 75);
  assert.equal(formatRawProgressBytes(25 * 1024 * 1024), '25.0 MB');
  assert.equal(formatRawProgressBytes(512 * 1024), '512 KB');
  assert.equal(formatRawProgressBytes(0), '');
});

test('applyProfileToPixels16 preserves 16-bit smooth tonal gradation without 8-bit quantization', () => {
  const width = 32;
  const height = 1;
  const src16 = new Uint16Array(width * height * 4);
  for (let i = 0; i < width; i++) {
    // 16-bit ramp spaced by 64 units (~1/4 of a single 8-bit step)
    const val = 10000 + i * 64;
    src16[i * 4] = val;
    src16[i * 4 + 1] = val;
    src16[i * 4 + 2] = val;
    src16[i * 4 + 3] = 65535;
  }

  const dst16 = new Uint16Array(src16.length);
  const profile = composeEffectiveProfile(
    { ...DEFAULT_ADJUSTMENTS, exposure: 0.35, contrast: 12 },
    { presetId: null, intensity: 100 },
    BUILTIN_FILTER_PRESETS
  );
  applyProfileToPixels16(src16, dst16, width, height, profile);

  // Verify consecutive pixels remain strictly monotonic & finely resolved (< 256 spacing)
  for (let i = 1; i < width; i++) {
    const prev = dst16[(i - 1) * 4];
    const curr = dst16[i * 4];
    assert.ok(curr > prev, `expected monotonic 16-bit ramp at ${i}: ${prev} -> ${curr}`);
    assert.ok(curr - prev < 256, `expected sub-8-bit step at ${i}: diff=${curr - prev}`);
  }
});

test('applyProfileToPixels16 applies RAW highlightRecovery, black/white points, WB preset, and neutralBaseline', () => {
  // Single bright saturated red/highlight pixel + dark shadow pixel
  const src16 = new Uint16Array([
    62000, 56000, 52000, 65535,
    12000, 12000, 12000, 65535,
  ]);

  const recoveredDst = new Uint16Array(src16.length);
  const recProfile = composeEffectiveProfile(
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
    undefined,
    { ...DEFAULT_RAW_DEVELOP, highlightRecovery: 90, blackPoint: 15, whitePoint: -10 }
  );
  applyProfileToPixels16(src16, recoveredDst, 2, 1, recProfile);
  assert.ok(recoveredDst[0] < src16[0], 'highlightRecovery should compress bright highlights');
  assert.ok(recoveredDst[4] < src16[4], 'positive blackPoint should lower shadow pedestal');

  // Tungsten WB preset cools reds & boosts blues
  const wbDst = new Uint16Array(src16.length);
  const wbProfile = composeEffectiveProfile(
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
    undefined,
    { ...DEFAULT_RAW_DEVELOP, wbPreset: 'tungsten', neutralBaseline: false }
  );
  applyProfileToPixels16(src16, wbDst, 2, 1, wbProfile);
  assert.ok(wbDst[4] < wbDst[6], 'tungsten WB should boost blue relative to red');

  // Explicit neutralBaseline=true softens midtones/highlights for linear headroom vs default
  const linDst = new Uint16Array(src16.length);
  const linProfile = composeEffectiveProfile(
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
    undefined,
    { ...DEFAULT_RAW_DEVELOP, neutralBaseline: true }
  );
  applyProfileToPixels16(src16, linDst, 2, 1, linProfile);
  assert.ok(linDst[0] < src16[0] && linDst[4] < src16[4], 'neutralBaseline=true should relax headroom cleanly');
});

test('packRgba16To8 and expandRgba8To16 convert cleanly', () => {
  const src16 = new Uint16Array([0, 32896, 65535, 65535]);
  const packed = packRgba16To8(src16);
  assert.deepEqual(Array.from(packed), [0, 128, 255, 255]);
  const expanded = expandRgba8To16(packed);
  assert.deepEqual(Array.from(expanded), [0, 128 * 257, 65535, 65535]);
});

test('encodeRgbaToTiffBuffer writes true 16-bit rgba16 samples without 8-bit * 257 truncation', () => {
  // Choose arbitrary 16-bit values NOT divisible by 257
  const src16 = new Uint16Array([
    12345, 23456, 34567, 65535,
    45678, 54321, 61111, 65535,
  ]);
  const tiff = encodeRgbaToTiffBuffer(new Uint8ClampedArray(0), 2, 1, {
    dpi: 300,
    bitDepth: 16,
    rgba16: src16,
    colorSpace: 'sRGB',
    embedIcc: false,
    preserveExif: false,
    stripGps: true,
  });

  const view = new DataView(tiff);
  const bytes = new Uint8Array(tiff);
  // Locate StripOffsets (tag 273) inside IFD0
  const ifdOffset = view.getUint32(4, true);
  const tagCount = view.getUint16(ifdOffset, true);
  let stripOffset = -1;
  let bitsPerSampleOffset = -1;
  for (let i = 0; i < tagCount; i++) {
    const entryOff = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(entryOff, true);
    if (tag === 273) stripOffset = view.getUint32(entryOff + 8, true);
    if (tag === 258) bitsPerSampleOffset = view.getUint32(entryOff + 8, true);
  }
  assert.ok(stripOffset > 0 && bitsPerSampleOffset > 0);
  assert.equal(view.getUint16(bitsPerSampleOffset, true), 16);

  // Verify opaque RGB TIFF wrote exact 16-bit little-endian samples: 12345, 23456, 34567...
  assert.equal(view.getUint16(stripOffset, true), 12345);
  assert.equal(view.getUint16(stripOffset + 2, true), 23456);
  assert.equal(view.getUint16(stripOffset + 4, true), 34567);
  assert.equal(view.getUint16(stripOffset + 6, true), 45678);
  assert.equal(view.getUint16(stripOffset + 8, true), 54321);
  assert.equal(view.getUint16(stripOffset + 10, true), 61111);
  assert.equal(bytes.byteLength, stripOffset + 12);
});

test('convertSrgbRgba16ColorSpace preserves 16-bit precision for Adobe RGB and Display P3', () => {
  const adobePx = new Uint16Array([65535, 0, 0, 65535]);
  convertSrgbRgba16ColorSpace(adobePx, 'Adobe RGB');
  // Pure sRGB red has lower R value inside larger Adobe RGB gamut, G & B remain 0
  assert.ok(adobePx[0] > 48000 && adobePx[0] < 60000);
  assert.equal(adobePx[1], 0);
  assert.equal(adobePx[2], 0);

  const p3Px = new Uint16Array([0, 65535, 0, 65535]);
  convertSrgbRgba16ColorSpace(p3Px, 'Display P3');
  assert.ok(p3Px[0] > 20000 && p3Px[1] > 60000);
});

test('rawDevelop round-trips through extractEditParams, applyEditParamsToLayer, and .lcp serialization', () => {
  const proj = createProjectFromImage({
    name: 'RAW Shot',
    src: 'litecanvas-bitmap://raw_mock_1',
    width: 1200,
    height: 800,
    rawStage: 'full',
    exif: {
      fileName: 'shot.dng',
      fileFormat: 'DNG',
      width: 1200,
      height: 800,
      bitDepth: 16,
      rawParams: {
        decodeEngine: 'libraw-wasm',
        rawStage: 'full',
        bitsPerSample: 16,
      },
    },
  });
  const layer = proj.state.layers[0] as ImageLayer;
  layer.rawDevelop = {
    highlightRecovery: 48,
    blackPoint: -12,
    whitePoint: 18,
    wbPreset: 'cloudy',
    demosaic: 'dcb',
    neutralBaseline: false,
  };

  // Copy & paste edit params preserve rawDevelop
  const copied = extractEditParams(layer);
  assert.deepEqual(copied.rawDevelop, layer.rawDevelop);

  const targetProj = createProjectFromImage({
    name: 'RAW Target',
    src: 'litecanvas-bitmap://raw_mock_2',
    width: 1200,
    height: 800,
  });
  const pasted = applyEditParamsToLayer(targetProj.state.layers[0] as ImageLayer, copied);
  assert.deepEqual(pasted.rawDevelop, layer.rawDevelop);

  // Serialize & re-parse .lcp preserves rawDevelop cleanly
  const lcp = serializeProjectToLcp(proj.state);
  const parsed = parseProjectBundleFromLcp(lcp);
  const parsedLayer = parsed.state.layers[0] as ImageLayer;
  assert.deepEqual(parsedLayer.rawDevelop, layer.rawDevelop);

  // Non-registered bitmap URI reports false for true 16-bit source
  assert.equal(hasTrue16BitSourceForProject(proj.state), false);
});
