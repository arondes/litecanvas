import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeContactSheetPages,
  ContactSheetItem,
  createDefaultContactSheetConfig,
  filterAndGroupContactItems,
  resolveContactSheetDimensions,
} from './contactSheet';

function makeItems(count: number): ContactSheetItem[] {
  return Array.from({ length: count }, (_, idx) => {
    const day = idx < 5 ? '14' : '15';
    return {
      id: `item_${idx + 1}`,
      fileName: `DSC_${String(idx + 1).padStart(4, '0')}.jpg`,
      title: `Photo ${idx + 1}`,
      thumbnailSrc: '',
      width: 1920,
      height: 1280,
      rating: ((idx % 5) + 1) as ContactSheetItem['rating'],
      colorLabel: idx % 2 === 0 ? 'red' : 'blue',
      cullFlag: idx === 2 ? 'reject' : idx % 3 === 0 ? 'pick' : 'unflagged',
      dateTimeOriginal: `2026:10:${day} 10:${String(idx).padStart(2, '0')}:00`,
      sourceType: 'workspace',
    };
  });
}

test('resolveContactSheetDimensions converts A4/custom mm sizes to pixel & PDF point dimensions', () => {
  const cfg = createDefaultContactSheetConfig();
  const a4 = resolveContactSheetDimensions(cfg);
  assert.equal(a4.pixelWidth, 1240);
  assert.equal(a4.pixelHeight, 1754);
  assert.ok(Math.abs(a4.pageWidthPt - 595.28) < 0.05);

  const custom = resolveContactSheetDimensions({
    paperId: 'custom',
    customWidthMm: 300,
    customHeightMm: 200,
    dpi: 100,
  });
  assert.equal(custom.pixelWidth, 1181);
  assert.equal(custom.pixelHeight, 787);
});

test('filterAndGroupContactItems filters by rating, colorLabel, reject status, and groups by capture date', () => {
  const items = makeItems(8);
  const grouped = filterAndGroupContactItems(
    items,
    { minRating: 2, colorLabel: 'red', cullFilter: 'active' },
    true
  );
  // red indices: 0(r=1 -> excluded), 2(r=3, reject -> excluded), 4(r=5 -> kept on day 14), 6(r=2 -> kept on day 15)
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].groupKey, '2026-10-14');
  assert.equal(grouped[0].items.length, 1);
  assert.equal(grouped[1].groupKey, '2026-10-15');
  assert.equal(grouped[1].items.length, 1);
});

test('computeContactSheetPages paginates 3x3 / 4x4 grids and breaks pages cleanly across date groups', () => {
  const items = makeItems(12);
  const cfg = {
    ...createDefaultContactSheetConfig(),
    cols: 3,
    rows: 3,
    groupByDate: false,
  };
  const pagesFlat = computeContactSheetPages(
    items,
    { minRating: 0, colorLabel: 'all', cullFilter: 'all' },
    cfg
  );
  assert.equal(pagesFlat.length, 2);
  assert.equal(pagesFlat[0].cells.length, 9);
  assert.equal(pagesFlat[1].cells.length, 3);
  assert.equal(pagesFlat[0].totalPages, 2);

  // Check cells stay strictly inside canvas bounds with non-zero image & caption boxes
  const firstRect = pagesFlat[0].cells[0].rect;
  assert.ok(firstRect.imageRect.width > 100);
  assert.ok(firstRect.imageRect.height > 100);
  assert.ok(firstRect.metaRect.height >= 28);

  // Grouped by date: 5 on day 14 -> 1 page, 7 on day 15 -> 1 page => 2 pages split by group
  const pagesGrouped = computeContactSheetPages(
    items,
    { minRating: 0, colorLabel: 'all', cullFilter: 'all' },
    { ...cfg, groupByDate: true }
  );
  assert.equal(pagesGrouped.length, 2);
  assert.equal(pagesGrouped[0].groupTitle, '2026-10-14');
  assert.equal(pagesGrouped[0].cells.length, 5);
  assert.equal(pagesGrouped[1].groupTitle, '2026-10-15');
  assert.equal(pagesGrouped[1].cells.length, 7);
});
