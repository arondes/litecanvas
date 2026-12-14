/**
 * Pure TypeScript multi-page PDF 1.4 writer embedding JPEG streams (/DCTDecode).
 * Zero external dependencies — generates valid cross-reference tables and page sizes
 * in exact PDF points (1 inch = 72 pt).
 */

export interface PdfJpegPageInput {
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  /** Physical PDF page width in points (72 pt = 1 inch) */
  pageWidthPt: number;
  /** Physical PDF page height in points (72 pt = 1 inch) */
  pageHeightPt: number;
}

const textEncoder = new TextEncoder();

export function mmToPdfPoints(mm: number): number {
  return Number(((mm / 25.4) * 72).toFixed(2));
}

export function pixelsToPdfPoints(px: number, dpi = 150): number {
  const safeDpi = Math.max(36, dpi);
  return Number(((px / safeDpi) * 72).toFixed(2));
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeAscii(str: string): Uint8Array {
  return textEncoder.encode(str);
}

/**
 * Assembles one or more JPEG-rendered pages into a standards-compliant PDF 1.4 binary buffer.
 */
export function encodeJpegPagesToPdfBytes(
  pages: ReadonlyArray<PdfJpegPageInput>
): Uint8Array {
  if (pages.length === 0) {
    throw new Error('至少需要一页内容才能导出 PDF');
  }

  // Object numbering:
  // 1 = Catalog
  // 2 = Pages root
  // For each page i (0-based):
  //   pageObj = 3 + i * 3
  //   imgObj  = 4 + i * 3
  //   cntObj  = 5 + i * 3
  const objects: Uint8Array[] = [];
  const offsets: number[] = [0]; // 1-based later; index 0 unused

  const pushObject = (id: number, bodyChunks: Uint8Array[]) => {
    const header = encodeAscii(`${id} 0 obj\n`);
    const footer = encodeAscii(`\nendobj\n`);
    objects.push(concatUint8Arrays([header, ...bodyChunks, footer]));
  };

  const pageRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
  pushObject(1, [encodeAscii('<< /Type /Catalog /Pages 2 0 R >>')]);
  pushObject(2, [
    encodeAscii(`<< /Type /Pages /Count ${pages.length} /Kids [ ${pageRefs} ] >>`),
  ]);

  pages.forEach((page, idx) => {
    const pageObjId = 3 + idx * 3;
    const imgObjId = 4 + idx * 3;
    const cntObjId = 5 + idx * 3;
    const wPt = Math.max(72, Number(page.pageWidthPt.toFixed(2)));
    const hPt = Math.max(72, Number(page.pageHeightPt.toFixed(2)));
    const pxW = Math.max(1, Math.round(page.pixelWidth));
    const pxH = Math.max(1, Math.round(page.pixelHeight));

    pushObject(pageObjId, [
      encodeAscii(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] ` +
          `/Resources << /XObject << /Im${idx} ${imgObjId} 0 R >> >> ` +
          `/Contents ${cntObjId} 0 R >>`
      ),
    ]);

    const imgDict = encodeAscii(
      `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${page.jpegBytes.length} >>\nstream\n`
    );
    const imgEnd = encodeAscii('\nendstream');
    pushObject(imgObjId, [imgDict, page.jpegBytes, imgEnd]);

    const contentStr = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im${idx} Do\nQ\n`;
    pushObject(cntObjId, [
      encodeAscii(
        `<< /Length ${contentStr.length} >>\nstream\n${contentStr}endstream`
      ),
    ]);
  });

  // Binary PDF header with 4 high-bit bytes so binary transfers treat it as binary
  const pdfHeader = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
    0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // % binary comment
  ]);

  let cursor = pdfHeader.length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(cursor);
    cursor += objects[i].length;
  }

  const totalObjs = objects.length + 1;
  const xrefLines = [`xref\n0 ${totalObjs}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    const offStr = String(offsets[i]).padStart(10, '0');
    xrefLines.push(`${offStr} 00000 n \n`);
  }
  const xrefBytes = encodeAscii(xrefLines.join(''));
  const trailerBytes = encodeAscii(
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${cursor}\n%%EOF\n`
  );

  return concatUint8Arrays([pdfHeader, ...objects, xrefBytes, trailerBytes]);
}
