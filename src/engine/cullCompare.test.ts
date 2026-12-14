import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPanDeltaToNormalized,
  assignCompareSlot,
  computeEffectivePaneScale,
  computeTenengradSharpnessScore,
  filterAndSortCompareCandidates,
  normalizedPanToPixels,
  resolveInitialCompareSelection,
  sanitizeCompareSelection,
  stepFlickerSide,
  stepZoomFromWheel,
  summarizeCullCounts,
  swapCompareSlots,
  toggleMultiCompareCandidate,
} from './cullCompare';

test('resolveInitialCompareSelection chooses active + neighbor or preselected multi-grid', () => {
  const docs = ['d1', 'd2', 'd3', 'd4', 'd5'];

  const twoUp = resolveInitialCompareSelection(docs, 'd2', []);
  assert.equal(twoUp.mode, 'side-by-side');
  assert.equal(twoUp.slotAId, 'd2');
  assert.equal(twoUp.slotBId, 'd1');
  assert.deepEqual(twoUp.multiIds, ['d2', 'd1', 'd3', 'd4']);

  const threeSelected = resolveInitialCompareSelection(docs, 'd1', ['d2', 'd4', 'd5']);
  assert.equal(threeSelected.mode, 'multi-grid');
  assert.equal(threeSelected.multiSlotCount, 3);
  assert.equal(threeSelected.slotAId, 'd2');
  assert.equal(threeSelected.slotBId, 'd4');
  assert.deepEqual(threeSelected.multiIds, ['d2', 'd4', 'd5']);
});

test('assignCompareSlot, swapCompareSlots, and toggleMultiCompareCandidate maintain valid slots', () => {
  let state = resolveInitialCompareSelection(['d1', 'd2', 'd3', 'd4', 'd5'], 'd1');
  state = assignCompareSlot(state, 'B', 'd3');
  assert.equal(state.slotBId, 'd3');

  state = swapCompareSlots(state);
  assert.equal(state.slotAId, 'd3');
  assert.equal(state.slotBId, 'd1');

  // Cannot drop below 2 slots in multi-grid
  let twoOnly = {
    ...state,
    multiIds: ['d1', 'd2'],
    multiSlotCount: 2 as 2 | 3 | 4,
  };
  twoOnly = toggleMultiCompareCandidate(twoOnly, 'd1');
  assert.deepEqual(twoOnly.multiIds, ['d1', 'd2']);

  // Add up to 4 and replace 4th when full
  const three = toggleMultiCompareCandidate(twoOnly, 'd3');
  assert.deepEqual(three.multiIds, ['d1', 'd2', 'd3']);
  assert.equal(three.multiSlotCount, 3);
  const four = toggleMultiCompareCandidate(three, 'd4');
  assert.deepEqual(four.multiIds, ['d1', 'd2', 'd3', 'd4']);
  const replaced = toggleMultiCompareCandidate(four, 'd5');
  assert.deepEqual(replaced.multiIds, ['d1', 'd2', 'd3', 'd5']);

  // Sanitize drops closed doc IDs
  const sanitized = sanitizeCompareSelection(replaced, ['d2', 'd5']);
  assert.equal(sanitized.slotAId, 'd2');
  assert.equal(sanitized.slotBId, 'd5');
  assert.deepEqual(sanitized.multiIds, ['d2', 'd5']);
});

test('sync zoom & normalized pan math keeps relative subject alignment across resolutions', () => {
  const fitA = computeEffectivePaneScale('fit', 6000, 4000, 640, 440, 40);
  const fitB = computeEffectivePaneScale('fit', 3000, 2000, 640, 440, 40);
  assert.ok(fitA > 0 && fitB > fitA);
  assert.equal(computeEffectivePaneScale(1, 6000, 4000, 640, 440), 1);
  assert.equal(computeEffectivePaneScale(2, 6000, 4000, 640, 440), 2);

  const zoomedIn = stepZoomFromWheel(1.0, -100);
  assert.ok(zoomedIn > 1.0);
  const zoomedOut = stepZoomFromWheel(zoomedIn, 100);
  assert.ok(zoomedOut < zoomedIn);

  // Dragging 150px right on a 600px displayed image shifts normPanX by +0.25,
  // which translates to 300px on a 1200px displayed image (exact same subject offset!)
  const p = applyPanDeltaToNormalized(0, 0, 150, -60, 600, 400);
  assert.equal(p.nx, 0.25);
  assert.equal(p.ny, -0.15);
  const pxB = normalizedPanToPixels(p.nx, p.ny, 1200, 800);
  assert.equal(pxB.x, 300);
  assert.equal(pxB.y, -120);
});

test('flicker side stepping, cull counts, filtering and sorting work accurately', () => {
  assert.equal(stepFlickerSide('A'), 'B');
  assert.equal(stepFlickerSide('B'), 'A');

  const candidates = [
    { id: '1', title: 'shot1', width: 1000, height: 1000, rating: 3 as const, cullFlag: 'unflagged' as const, sharpnessScore: 42 },
    { id: '2', title: 'shot2', width: 1000, height: 1000, rating: 5 as const, cullFlag: 'pick' as const, sharpnessScore: 91 },
    { id: '3', title: 'shot3', width: 1000, height: 1000, rating: 1 as const, cullFlag: 'reject' as const, sharpnessScore: 18 },
    { id: '4', title: 'shot4', width: 1000, height: 1000, rating: 4 as const, cullFlag: 'pick' as const, sharpnessScore: 84 },
  ];

  const counts = summarizeCullCounts(candidates);
  assert.deepEqual(counts, { total: 4, picks: 2, rejects: 1, unflagged: 1 });

  const picksOnly = filterAndSortCompareCandidates(candidates, {
    flagFilter: 'pick',
    minRating: 0,
    sortBy: 'sharpness',
  });
  assert.deepEqual(picksOnly.map((c) => c.id), ['2', '4']);

  const activeByRating = filterAndSortCompareCandidates(candidates, {
    flagFilter: 'active',
    minRating: 3,
    sortBy: 'rating',
  });
  assert.deepEqual(activeByRating.map((c) => c.id), ['2', '4', '1']);
});

test('computeTenengradSharpnessScore ranks sharp image significantly higher than blurry image', () => {
  const w = 64;
  const h = 64;
  const sharp = new Uint8ClampedArray(w * h * 4);
  const flat = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const sv = x % 2 === 0 ? 240 : 20;
      sharp[i] = sv; sharp[i + 1] = sv; sharp[i + 2] = sv; sharp[i + 3] = 255;

      const fv = 128;
      flat[i] = fv; flat[i + 1] = fv; flat[i + 2] = fv; flat[i + 3] = 255;
    }
  }

  const sharpScore = computeTenengradSharpnessScore(sharp, w, h);
  const flatScore = computeTenengradSharpnessScore(flat, w, h);
  assert.ok(sharpScore > 80, `Expected high sharpness, got ${sharpScore}`);
  assert.equal(flatScore, 0);
});
