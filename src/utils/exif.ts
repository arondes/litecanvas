import type { ExifMetadata } from '../types/editor';

const RAW_EXTENSIONS = ['.nef', '.arw', '.cr2', '.cr3', '.raf', '.dng'];

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    const ch = view.getUint8(offset + i);
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readRational(
  view: DataView,
  offset: number,
  little: boolean,
  signed = false
): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = signed ? view.getInt32(offset, little) : view.getUint32(offset, little);
  const den = signed ? view.getInt32(offset + 4, little) : view.getUint32(offset + 4, little);
  if (!den) return null;
  return num / den;
}

function parseIfd(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  little: boolean,
  out: Record<number, unknown>
): void {
  const dirStart = tiffStart + ifdOffset;
  if (dirStart + 2 > view.byteLength) return;
  const count = view.getUint16(dirStart, little);
  for (let i = 0; i < count; i++) {
    const entry = dirStart + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const numValues = view.getUint32(entry + 4, little);

    const typeSize =
      type === 1 || type === 2 || type === 7
        ? 1
        : type === 3
          ? 2
          : type === 4 || type === 9
            ? 4
            : type === 5 || type === 10
              ? 8
              : 1;
    const totalBytes = numValues * typeSize;
    const valueOffset =
      totalBytes <= 4 ? entry + 8 : tiffStart + view.getUint32(entry + 8, little);

    if (valueOffset + totalBytes > view.byteLength) continue;

    if (type === 2) {
      out[tag] = readAscii(view, valueOffset, numValues);
    } else if (type === 3 && numValues >= 1) {
      out[tag] = view.getUint16(valueOffset, little);
    } else if (type === 4 && numValues >= 1) {
      out[tag] = view.getUint32(valueOffset, little);
    } else if (type === 5) {
      out[tag] = readRational(view, valueOffset, little, false);
    } else if (type === 10) {
      out[tag] = readRational(view, valueOffset, little, true);
    }
  }
}

export interface ParsedExifResult {
  orientation: number;
  exif: Partial<ExifMetadata>;
}

/**
 * Parses Orientation + camera EXIF fields from a JPEG or TIFF/RAW buffer.
 */
export function parseExifFromBuffer(buffer: ArrayBuffer): ParsedExifResult {
  const view = new DataView(buffer);
  const empty: ParsedExifResult = { orientation: 1, exif: {} };
  if (view.byteLength < 12) return empty;

  let tiffStart = -1;

  // Check if JPEG (0xFFD8)
  if (view.getUint16(0, false) === 0xffd8) {
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 <= view.byteLength && view.getUint32(offset + 2, false) === 0x45786966) {
          tiffStart = offset + 8;
          break;
        }
      }
      if ((marker & 0xff00) !== 0xff00) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) break;
      offset += segLen;
    }
  } else {
    // Check if TIFF / DNG / NEF / ARW / CR2 (starts with II* or MM*)
    const byteOrder = view.getUint16(0, false);
    if (byteOrder === 0x4949 || byteOrder === 0x4d4d) {
      tiffStart = 0;
    }
  }

  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return empty;

  const endianMarker = view.getUint16(tiffStart, false);
  if (endianMarker !== 0x4949 && endianMarker !== 0x4d4d) return empty;
  const little = endianMarker === 0x4949;
  const ifd0Offset = view.getUint32(tiffStart + 4, little);

  const tags: Record<number, unknown> = {};
  parseIfd(view, tiffStart, ifd0Offset, little, tags);

  const exifIfdPtr = tags[0x8769];
  if (typeof exifIfdPtr === 'number') {
    parseIfd(view, tiffStart, exifIfdPtr, little, tags);
  }

  const orientation =
    typeof tags[0x0112] === 'number' && tags[0x0112] >= 1 && tags[0x0112] <= 8
      ? (tags[0x0112] as number)
      : 1;

  const expTime = tags[0x829a];
  let shutterSpeed: string | undefined;
  if (typeof expTime === 'number' && expTime > 0) {
    shutterSpeed =
      expTime >= 1 ? `${expTime.toFixed(1)}s` : `1/${Math.round(1 / expTime)}s`;
  }

  const fNum = tags[0x829d];
  const focal = tags[0x920a];
  const ev = tags[0x9204];

  return {
    orientation,
    exif: {
      cameraMake: typeof tags[0x010f] === 'string' ? tags[0x010f] : undefined,
      cameraModel: typeof tags[0x0110] === 'string' ? tags[0x0110] : undefined,
      lensModel: typeof tags[0xa434] === 'string' ? tags[0xa434] : undefined,
      dateTimeOriginal:
        typeof tags[0x9003] === 'string'
          ? tags[0x9003]
          : typeof tags[0x0132] === 'string'
            ? tags[0x0132]
            : undefined,
      iso: typeof tags[0x8827] === 'number' ? tags[0x8827] : undefined,
      aperture: typeof fNum === 'number' ? `f/${fNum.toFixed(1)}` : undefined,
      shutterSpeed,
      focalLength: typeof focal === 'number' ? `${Math.round(focal)} mm` : undefined,
      exposureBias:
        typeof ev === 'number' ? `${ev >= 0 ? '+' : ''}${ev.toFixed(1)} EV` : undefined,
    },
  };
}

/**
 * Finds the absolute largest full-resolution embedded JPEG preview inside a RAW file by parsing JPEG SOF dimensions.
 */
function findLargestEmbeddedJpeg(buffer: ArrayBuffer): { blob: Blob; width: number; height: number } | null {
  const bytes = new Uint8Array(buffer);
  let bestBlob: Blob | null = null;
  let maxWidth = 0;
  let maxHeight = 0;

  for (let i = 0; i < bytes.length - 4; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      for (let j = i + 256; j < bytes.length - 1; j++) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          const end = j + 2;
          let pos = i + 2;
          let w = 0;
          let h = 0;
          while (pos < end - 8) {
            if (bytes[pos] === 0xff) {
              const marker = bytes[pos + 1];
              if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
                h = (bytes[pos + 5] << 8) | bytes[pos + 6];
                w = (bytes[pos + 7] << 8) | bytes[pos + 8];
                break;
              }
              const len = (bytes[pos + 2] << 8) | bytes[pos + 3];
              if (len < 2) break;
              pos += 2 + len;
            } else {
              pos++;
            }
          }

          if (w > 0 && h > 0 && w * h > maxWidth * maxHeight) {
            maxWidth = w;
            maxHeight = h;
            bestBlob = new Blob([bytes.slice(i, end)], { type: 'image/jpeg' });
          }
          i = j + 1;
          break;
        }
      }
    }
  }

  if (bestBlob && maxWidth > 0 && maxHeight > 0) {
    return { blob: bestBlob, width: maxWidth, height: maxHeight };
  }
  return null;
}

/**
 * Loads JPEG / PNG / WebP / BMP / TIFF / RAW files, extracts EXIF & embedded previews,
 * and auto-corrects EXIF orientation.
 */
export async function loadLocalImageFile(file: File & { path?: string }): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  name: string;
  exif: ExifMetadata;
}> {
  const lowerName = file.name.toLowerCase();
  const isRaw = RAW_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
  const realPath = (desktop?.getFilePath && desktop.getFilePath(file)) || file.path;

  if (isRaw && desktop?.decodeRaw && realPath) {
    try {
      const decoded = await desktop.decodeRaw(realPath);
      if (decoded) {
        const formatLabel = `RAW (${(file.name.split('.').pop() || 'RAW').toUpperCase()})`;
        const parsedExif = parseExifFromBuffer(await file.arrayBuffer());
        return {
          dataUrl: decoded.dataUrl,
          width: decoded.width,
          height: decoded.height,
          name: file.name,
          exif: {
            fileName: file.name,
            fileFormat: formatLabel,
            fileSizeBytes: file.size,
            width: decoded.width,
            height: decoded.height,
            bitDepth: 14,
            colorProfile: 'sRGB IEC61966-2.1',
            ...parsedExif.exif,
            ...(decoded.exif || {}),
          },
        };
      }
    } catch {
      // Fallback to web decoding if desktop raw decode fails
    }
  }

  const buffer = await file.arrayBuffer();
  const isTiff = lowerName.endsWith('.tif') || lowerName.endsWith('.tiff');

  const parsedExif = parseExifFromBuffer(buffer);
  let decodeBlob: Blob = file;
  let formatLabel = (file.name.split('.').pop() || 'IMG').toUpperCase();
  let explicitWidth = 0;
  let explicitHeight = 0;

  if (isRaw) {
    const largest = findLargestEmbeddedJpeg(buffer);
    if (!largest) {
      throw new Error(
        `该 RAW 文件 (${formatLabel}) 未包含可直接解码的全分辨率内嵌预览图，请先转换为 DNG/TIFF`
      );
    }
    decodeBlob = largest.blob;
    explicitWidth = largest.width;
    explicitHeight = largest.height;
    formatLabel = `RAW (${formatLabel})`;
  } else if (isTiff) {
    // Try embedded JPEG inside TIFF if browser can't natively render TIFF
    formatLabel = 'TIFF';
  }

  const objectUrl = URL.createObjectURL(decodeBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error(`无法解码该图片格式 (${file.name})，请确认文件未损坏`));
      el.src = objectUrl;
    });

    const natW = explicitWidth > 0 ? explicitWidth : (img.naturalWidth || img.width);
    const natH = explicitHeight > 0 ? explicitHeight : (img.naturalHeight || img.height);
    const orientation = parsedExif.orientation;

    const canvas = document.createElement('canvas');
    const swapped = orientation >= 5 && orientation <= 8;
    canvas.width = swapped ? natH : natW;
    canvas.height = swapped ? natW : natH;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法初始化图片解码画布');

    switch (orientation) {
      case 2:
        ctx.transform(-1, 0, 0, 1, natW, 0);
        break;
      case 3:
        ctx.transform(-1, 0, 0, -1, natW, natH);
        break;
      case 4:
        ctx.transform(1, 0, 0, -1, 0, natH);
        break;
      case 5:
        ctx.transform(0, 1, 1, 0, 0, 0);
        break;
      case 6:
        ctx.transform(0, 1, -1, 0, natH, 0);
        break;
      case 7:
        ctx.transform(0, -1, -1, 0, natH, natW);
        break;
      case 8:
        ctx.transform(0, -1, 1, 0, 0, natW);
        break;
      default:
        break;
    }

    ctx.drawImage(img, 0, 0, natW, natH);
    const outMime =
      file.type === 'image/png'
        ? 'image/png'
        : file.type === 'image/webp'
          ? 'image/webp'
          : 'image/png';
    const dataUrl = canvas.toDataURL(outMime);

    return {
      dataUrl,
      width: canvas.width,
      height: canvas.height,
      name: file.name,
      exif: {
        fileName: file.name,
        fileFormat: formatLabel,
        fileSizeBytes: file.size,
        width: canvas.width,
        height: canvas.height,
        bitDepth: isRaw ? 14 : 8,
        colorProfile: 'sRGB IEC61966-2.1',
        ...parsedExif.exif,
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
