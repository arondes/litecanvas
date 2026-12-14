import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeJpegPagesToPdfBytes,
  mmToPdfPoints,
  pixelsToPdfPoints,
} from './pdfWriter';

test('mmToPdfPoints and pixelsToPdfPoints compute physical PDF point units accurately', () => {
  assert.ok(Math.abs(mmToPdfPoints(25.4) - 72) < 0.01);
  assert.ok(Math.abs(mmToPdfPoints(210) - 595.28) < 0.05);
  assert.equal(pixelsToPdfPoints(300, 150), 144);
});

test('encodeJpegPagesToPdfBytes creates valid multi-page PDF 1.4 with DCTDecode images and xref', () => {
  const fakeJpg1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const fakeJpg2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x12, 0xff, 0xd9]);

  const pdfBytes = encodeJpegPagesToPdfBytes([
    {
      jpegBytes: fakeJpg1,
      pixelWidth: 1240,
      pixelHeight: 1754,
      pageWidthPt: 595.28,
      pageHeightPt: 841.89,
    },
    {
      jpegBytes: fakeJpg2,
      pixelWidth: 1240,
      pixelHeight: 1754,
      pageWidthPt: 595.28,
      pageHeightPt: 841.89,
    },
  ]);

  const ascii = new TextDecoder('latin1').decode(pdfBytes);
  assert.ok(ascii.startsWith('%PDF-1.4\n'));
  assert.ok(ascii.includes('/Count 2 /Kids [ 3 0 R 6 0 R ]'));
  assert.ok(ascii.includes('/Filter /DCTDecode'));
  assert.ok(ascii.includes('/MediaBox [0 0 595.28 841.89]'));
  assert.ok(ascii.includes('/Im0 Do'));
  assert.ok(ascii.includes('/Im1 Do'));
  assert.ok(ascii.includes('xref\n0 9\n'));
  assert.ok(ascii.trimEnd().endsWith('%%EOF'));

  // Verify xref byte offset for object 1 actually points to "1 0 obj"
  const xrefIdx = ascii.indexOf('xref\n');
  const firstEntryMatch = ascii
    .slice(xrefIdx)
    .match(/0000000000 65535 f \n(\d{10}) 00000 n/);
  assert.ok(firstEntryMatch);
  const obj1Offset = Number(firstEntryMatch[1]);
  assert.equal(ascii.slice(obj1Offset, obj1Offset + 7), '1 0 obj');
});
