import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatShortcut,
  isMacPlatform,
  MAX_CANVAS_PIXELS,
  SHORTCUT_GROUPS,
  SHORTCUT_IDS,
  shouldIgnoreGlobalShortcut,
  validateCanvasDimensions,
} from '../utils/shortcuts';
import { sanitizeExportFilenameStem } from './exportPresets';

test('platform detection and shortcut formatting work for Windows/Linux and macOS', () => {
  assert.equal(isMacPlatform({ platform: 'MacIntel', userAgent: 'Mozilla/5.0' }), true);
  assert.equal(isMacPlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0' }), false);

  assert.equal(formatShortcut('Mod+Shift+S', false), 'Ctrl+Shift+S');
  assert.equal(formatShortcut('Mod+Shift+S', true), '⌘⇧S');
  assert.equal(formatShortcut('Alt+←', false), 'Alt+←');
  assert.equal(formatShortcut('Alt+←', true), '⌥←');
  assert.equal(formatShortcut('Delete', true), '⌫');
  assert.equal(formatShortcut('Mod+Y / Mod+Shift+Z', true), '⌘Y / ⌘⇧Z');
});

test('shortcut registry covers documented key bindings without omitting new shortcuts', () => {
  const flatIds = SHORTCUT_GROUPS.flatMap((g) => g.items.map((i) => i.pattern));
  assert.ok(flatIds.includes('Mod+N'));
  assert.ok(flatIds.includes('Mod+Shift+S'));
  assert.ok(flatIds.includes('Mod+2 / Mod+3'));
  assert.ok(flatIds.includes('F1 / ?'));
  assert.ok(flatIds.includes('Shift+B / Shift+R'));
  assert.equal(SHORTCUT_IDS.newCanvas, 'Mod+N');
  assert.equal(SHORTCUT_IDS.saveWorkspace, 'Mod+Shift+S');
});

test('global shortcut guard prevents layer deletion & tool switching inside text/select/range inputs', () => {
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'INPUT', type: 'text' },
      mod: false,
      alt: false,
      key: 'Delete',
    }),
    true
  );
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'SELECT' },
      mod: false,
      alt: false,
      key: 'Backspace',
    }),
    true
  );
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'INPUT', type: 'range' },
      mod: false,
      alt: false,
      key: 'Delete',
    }),
    true
  );
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'DIV', isContentEditable: true },
      mod: false,
      alt: false,
      key: 'v',
    }),
    true
  );
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'SELECT' },
      mod: false,
      alt: false,
      key: 'Escape',
    }),
    false
  );
  assert.equal(
    shouldIgnoreGlobalShortcut({
      target: { tagName: 'CANVAS' },
      mod: false,
      alt: false,
      key: 'Delete',
    }),
    false
  );
});

test('canvas dimension validator blocks tiny, oversized, and >100MP canvases', () => {
  assert.equal(validateCanvasDimensions(1920, 1080, 72).valid, true);
  assert.equal(validateCanvasDimensions(8, 1080, 72).valid, false);
  assert.equal(validateCanvasDimensions(16384, 16384, 72).valid, false);
  assert.ok(10000 * 10000 <= MAX_CANVAS_PIXELS);
  assert.equal(validateCanvasDimensions(10000, 10000, 72).valid, true);
  assert.equal(validateCanvasDimensions(12000, 12000, 72).valid, false);
  assert.equal(validateCanvasDimensions(1920, 1080, 0).valid, false);
});

test('sanitizeExportFilenameStem strips existing image extensions cleanly', () => {
  assert.equal(sanitizeExportFilenameStem('sunset_01.jpg'), 'sunset_01');
  assert.equal(sanitizeExportFilenameStem('DSC_1234.TIFF'), 'DSC_1234');
  assert.equal(sanitizeExportFilenameStem('portrait:final?.png'), 'portrait_final_');
  assert.equal(sanitizeExportFilenameStem('   '), 'LiteCanvas_导出');
});
