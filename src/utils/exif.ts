import type { ExifMetadata, RawDecodeEngine, RawDevelopConfig, RawPipelineStage } from '../types/editor';
import { DEFAULT_RAW_DEVELOP, mapDemosaicToLibRawQual } from '../engine/adjustments';
import {
  decodeRawInBrowserWorker,
  MAX_RAW_FILE_BYTES,
  type BrowserRawDecodeProgress,
} from './rawDecoder';
import { getRegisteredRawBitmap, isRawBitmapUri, registerRawRgbaAsBitmap } from './rawBitmapCache';

export const MAX_IMAGE_FILE_BYTES = MAX_RAW_FILE_BYTES;
const RAW_EXTENSIONS = ['.nef', '.arw', '.cr2', '.cr3', '.raf', '.dng', '.orf', '.rw2', '.pef'];

export function isRawFileName(fileName: string): boolean {
  const lowerName = fileName.toLowerCase();
  return RAW_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    const ch = view.getUint8(offset + i);
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

const CFA_COLOR_MAP: Record<number, string> = {
  0: 'R',
  1: 'G',
  2: 'B',
  3: 'C',
  4: 'M',
  5: 'Y',
  6: 'W',
};

const COMPRESSION_LABELS: Record<number, string> = {
  1: '未压缩 (Uncompressed)',
  5: 'LZW 无损压缩',
  6: 'JPEG (旧式)',
  7: 'JPEG 无损 / 流压缩',
  8: 'Deflate (ZIP)',
  32767: 'Sony ARW 压缩',
  34712: 'JPEG 2000',
  34713: 'Nikon NEF 压缩',
  34892: 'Lossy JPEG (DNG)',
};

const EXPOSURE_PROGRAM_LABELS: Record<number, string> = {
  1: '手动曝光 (M)',
  2: '程序自动 (P)',
  3: '光圈优先 (A/Av)',
  4: '快门优先 (S/Tv)',
  5: '创意程序 (景深优先)',
  6: '运动程序 (高速)',
  7: '人像模式',
  8: '风景模式',
};

const METERING_MODE_LABELS: Record<number, string> = {
  1: '平均测光',
  2: '中央重点平均测光',
  3: '点测光',
  4: '多点测光',
  5: '评价 / 矩阵测光',
  6: '局部测光',
};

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
  out: Record<number, unknown>,
  arraysOut?: Record<number, number[]>
): void {
  const dirStart = tiffStart + ifdOffset;
  if (dirStart < 0 || dirStart + 2 > view.byteLength) return;
  const count = view.getUint16(dirStart, little);
  if (count > 512) return;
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

    if (valueOffset < 0 || valueOffset + totalBytes > view.byteLength) continue;

    if (type === 2) {
      out[tag] = readAscii(view, valueOffset, numValues);
    } else if (type === 1 || type === 7) {
      const first = view.getUint8(valueOffset);
      if (out[tag] === undefined) out[tag] = first;
      if (arraysOut && numValues > 0 && numValues <= 64) {
        const arr: number[] = [];
        for (let k = 0; k < numValues; k++) {
          arr.push(view.getUint8(valueOffset + k));
        }
        arraysOut[tag] = arr;
      }
    } else if (type === 3 && numValues >= 1) {
      out[tag] = view.getUint16(valueOffset, little);
      if (arraysOut && numValues > 1 && numValues <= 32) {
        const arr: number[] = [];
        for (let k = 0; k < numValues; k++) {
          arr.push(view.getUint16(valueOffset + k * 2, little));
        }
        arraysOut[tag] = arr;
      }
    } else if (type === 4 && numValues >= 1) {
      out[tag] = view.getUint32(valueOffset, little);
      if (arraysOut && numValues > 1 && numValues <= 32) {
        const arr: number[] = [];
        for (let k = 0; k < numValues; k++) {
          arr.push(view.getUint32(valueOffset + k * 4, little));
        }
        arraysOut[tag] = arr;
      }
    } else if (type === 5 || type === 10) {
      const signed = type === 10;
      const firstVal = readRational(view, valueOffset, little, signed);
      out[tag] = firstVal;
      if (arraysOut && numValues >= 1 && numValues <= 16) {
        const arr: number[] = [];
        for (let k = 0; k < numValues; k++) {
          const v = readRational(view, valueOffset + k * 8, little, signed);
          if (v !== null && Number.isFinite(v)) arr.push(v);
        }
        arraysOut[tag] = arr;
      }
    }
  }
}

export function formatGpsCoordinateString(latitude: number, longitude: number): string {
  const latDir = latitude >= 0 ? 'N' : 'S';
  const lngDir = longitude >= 0 ? 'E' : 'W';
  return `${Math.abs(latitude).toFixed(4)}° ${latDir}, ${Math.abs(longitude).toFixed(4)}° ${lngDir}`;
}

export interface ParsedExifResult {
  orientation: number;
  exif: Partial<ExifMetadata>;
}

/**
 * Parses Orientation, camera EXIF, GPS IFD, and RAW TIFF/SubIFD tags from a JPEG or TIFF/RAW buffer.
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

  const ifd0Tags: Record<number, unknown> = {};
  const ifd0Arrays: Record<number, number[]> = {};
  parseIfd(view, tiffStart, ifd0Offset, little, ifd0Tags, ifd0Arrays);

  const tags: Record<number, unknown> = { ...ifd0Tags };
  const arrays: Record<number, number[]> = { ...ifd0Arrays };

  // Parse SubIFDs (0x014a) often used by NEF / ARW / DNG for full-res raw sensor metadata
  const subIfdOffsets: number[] = [];
  if (Array.isArray(ifd0Arrays[0x014a])) {
    subIfdOffsets.push(...ifd0Arrays[0x014a]);
  } else if (typeof ifd0Tags[0x014a] === 'number') {
    subIfdOffsets.push(ifd0Tags[0x014a] as number);
  }
  const subTags: Record<number, unknown> = {};
  const subArrays: Record<number, number[]> = {};
  let bestScore = -1;
  for (const subPtr of subIfdOffsets.slice(0, 8)) {
    const tmpTags: Record<number, unknown> = {};
    const tmpArrays: Record<number, number[]> = {};
    parseIfd(view, tiffStart, subPtr, little, tmpTags, tmpArrays);

    const hasCfa = tmpTags[0x828e] !== undefined || Array.isArray(tmpArrays[0x828e]);
    const comp = typeof tmpTags[0x0103] === 'number' ? (tmpTags[0x0103] as number) : 0;
    const isRawComp = comp === 34713 || comp === 32767 || comp === 34892 || comp === 7;
    const newSubfileType = typeof tmpTags[0x00fe] === 'number' ? (tmpTags[0x00fe] as number) : undefined;
    const tmpBitsArr = tmpArrays[0x0102];
    const tmpBits =
      Array.isArray(tmpBitsArr) && tmpBitsArr.length > 0
        ? tmpBitsArr[0]
        : typeof tmpTags[0x0102] === 'number'
          ? (tmpTags[0x0102] as number)
          : 0;
    const w = typeof tmpTags[0x0100] === 'number' ? (tmpTags[0x0100] as number) : 0;
    const h = typeof tmpTags[0x0101] === 'number' ? (tmpTags[0x0101] as number) : 0;
    const areaScore = Math.min(400, (w * h) / 100_000);

    // Strongly prefer full-resolution RAW sensor SubIFD over reduced-resolution 8-bit previews
    const score =
      (hasCfa ? 2000 : 0) +
      (newSubfileType === 0 ? 1000 : newSubfileType === 1 ? -500 : 0) +
      (isRawComp ? 600 : 0) +
      (tmpBits >= 10 ? 400 : 0) +
      areaScore;

    if (score > bestScore && (w > 0 || hasCfa || isRawComp || tmpBits >= 10)) {
      bestScore = score;
      for (const k of Object.keys(subTags)) delete subTags[Number(k)];
      for (const k of Object.keys(subArrays)) delete subArrays[Number(k)];
      Object.assign(subTags, tmpTags);
      Object.assign(subArrays, tmpArrays);
    }
  }

  const exifIfdPtr = ifd0Tags[0x8769];
  if (typeof exifIfdPtr === 'number') {
    parseIfd(view, tiffStart, exifIfdPtr, little, tags, arrays);
  }

  // Parse GPS IFD (0x8825)
  let gps: ExifMetadata['gps'] | undefined;
  const gpsIfdPtr = ifd0Tags[0x8825];
  if (typeof gpsIfdPtr === 'number') {
    const gpsTags: Record<number, unknown> = {};
    const gpsArrays: Record<number, number[]> = {};
    parseIfd(view, tiffStart, gpsIfdPtr, little, gpsTags, gpsArrays);
    const latArr = gpsArrays[0x0002];
    const lngArr = gpsArrays[0x0004];
    if (Array.isArray(latArr) && latArr.length >= 3 && Array.isArray(lngArr) && lngArr.length >= 3) {
      const latSign = gpsTags[0x0001] === 'S' ? -1 : 1;
      const lngSign = gpsTags[0x0003] === 'W' ? -1 : 1;
      const latitude = latSign * (latArr[0] + latArr[1] / 60 + latArr[2] / 3600);
      const longitude = lngSign * (lngArr[0] + lngArr[1] / 60 + lngArr[2] / 3600);
      if (
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180
      ) {
        const altRaw = typeof gpsTags[0x0006] === 'number' ? (gpsTags[0x0006] as number) : undefined;
        const altRef = gpsTags[0x0005] === 1 ? -1 : 1;
        const altitudeMeters =
          altRaw !== undefined && Number.isFinite(altRaw)
            ? Number((altRaw * altRef).toFixed(1))
            : undefined;
        gps = {
          latitude: Number(latitude.toFixed(6)),
          longitude: Number(longitude.toFixed(6)),
          ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
          formatted: formatGpsCoordinateString(latitude, longitude),
        };
      }
    }
  }

  const orientation =
    typeof tags[0x0112] === 'number' && tags[0x0112] >= 1 && tags[0x0112] <= 8
      ? (tags[0x0112] as number)
      : 1;

  // Exposure time (tag 0x829a or APEX 0x9201)
  let expTime = typeof tags[0x829a] === 'number' ? (tags[0x829a] as number) : undefined;
  if ((!expTime || expTime <= 0) && typeof tags[0x9201] === 'number') {
    expTime = Math.pow(2, -(tags[0x9201] as number));
  }
  let shutterSpeed: string | undefined;
  if (typeof expTime === 'number' && expTime > 0 && Number.isFinite(expTime)) {
    shutterSpeed =
      expTime >= 1
        ? `${Number.isInteger(expTime) ? expTime.toFixed(0) : expTime.toFixed(1)}s`
        : `1/${Math.max(1, Math.round(1 / expTime))}s`;
  }

  // F-Number (tag 0x829d or APEX 0x9202)
  let fNum = typeof tags[0x829d] === 'number' ? (tags[0x829d] as number) : undefined;
  if ((!fNum || fNum <= 0) && typeof tags[0x9202] === 'number') {
    fNum = Math.pow(2, (tags[0x9202] as number) / 2);
  }

  const focal = typeof tags[0x920a] === 'number' ? (tags[0x920a] as number) : undefined;
  const focal35 = typeof tags[0xa405] === 'number' ? (tags[0xa405] as number) : undefined;
  const ev = typeof tags[0x9204] === 'number' ? (tags[0x9204] as number) : undefined;

  const lensMake = typeof tags[0xa433] === 'string' ? tags[0xa433] : undefined;
  const rawLensModel = typeof tags[0xa434] === 'string' ? tags[0xa434] : undefined;
  const lensModel =
    rawLensModel && lensMake && !rawLensModel.toLowerCase().includes(lensMake.toLowerCase())
      ? `${lensMake} ${rawLensModel}`
      : rawLensModel;

  // RAW / shooting control parameters
  const cfaArr = subArrays[0x828e] || arrays[0x828e];
  const cfaPattern =
    Array.isArray(cfaArr) && cfaArr.length >= 4
      ? cfaArr.slice(0, 4).map((v) => CFA_COLOR_MAP[v] ?? '?').join('')
      : undefined;

  const subBitsArr = subArrays[0x0102];
  const subBits =
    Array.isArray(subBitsArr) && subBitsArr.length > 0
      ? subBitsArr[0]
      : typeof subTags[0x0102] === 'number'
        ? (subTags[0x0102] as number)
        : undefined;
  const ifd0BitsArr = arrays[0x0102];
  const ifd0Bits =
    Array.isArray(ifd0BitsArr) && ifd0BitsArr.length > 0
      ? ifd0BitsArr[0]
      : typeof tags[0x0102] === 'number'
        ? (tags[0x0102] as number)
        : undefined;
  const hasDngOrCfaRaw =
    Boolean(cfaPattern) ||
    Boolean(arrays[0xc612]) ||
    subTags[0x00fe] === 0 ||
    (typeof tags[0x00fe] === 'number' && tags[0x00fe] === 0);
  // Avoid promoting IFD0 8-bit embedded thumbnail BitsPerSample as RAW sensor bit depth
  const bitsPerSample =
    subBits !== undefined
      ? subBits
      : ifd0Bits !== undefined && (!hasDngOrCfaRaw || ifd0Bits >= 10 || tags[0x00fe] === 0)
        ? ifd0Bits
        : undefined;

  const compCode =
    typeof subTags[0x0103] === 'number'
      ? (subTags[0x0103] as number)
      : typeof tags[0x0103] === 'number'
        ? (tags[0x0103] as number)
        : undefined;

  const dngVerArr = arrays[0xc612];
  const dngVersion =
    Array.isArray(dngVerArr) && dngVerArr.length >= 4
      ? dngVerArr.slice(0, 4).join('.')
      : undefined;

  const asShotArr = arrays[0xc628];
  const asShotNeutral =
    Array.isArray(asShotArr) && asShotArr.length >= 3
      ? asShotArr.slice(0, 3).map((v) => v.toFixed(3)).join(' / ')
      : undefined;

  const blackLevelRaw = subArrays[0xc61a] ?? arrays[0xc61a] ?? subTags[0xc61a] ?? tags[0xc61a];
  const blackLevel = Array.isArray(blackLevelRaw)
    ? blackLevelRaw.slice(0, 4).map((v) => Math.round(v)).join(' / ')
    : typeof blackLevelRaw === 'number'
      ? String(Math.round(blackLevelRaw))
      : undefined;

  const whiteLevelRaw = subTags[0xc61d] ?? tags[0xc61d];
  const whiteLevel = typeof whiteLevelRaw === 'number' ? String(Math.round(whiteLevelRaw)) : undefined;

  const wbTag = tags[0xa403];
  const whiteBalanceMode = wbTag === 0 ? '自动白平衡' : wbTag === 1 ? '手动白平衡' : undefined;
  const expProgTag = typeof tags[0x8822] === 'number' ? (tags[0x8822] as number) : undefined;
  const meteringTag = typeof tags[0x9207] === 'number' ? (tags[0x9207] as number) : undefined;
  const colorSpaceTag =
    typeof subTags[0xa001] === 'number'
      ? (subTags[0xa001] as number)
      : typeof tags[0xa001] === 'number'
        ? (tags[0xa001] as number)
        : undefined;

  const sensorWidth = typeof subTags[0x0100] === 'number' ? (subTags[0x0100] as number) : undefined;
  const sensorHeight = typeof subTags[0x0101] === 'number' ? (subTags[0x0101] as number) : undefined;

  const rawParams: ExifMetadata['rawParams'] = {};
  if (sensorWidth && sensorHeight) {
    rawParams.sensorWidth = sensorWidth;
    rawParams.sensorHeight = sensorHeight;
  }
  if (cfaPattern) rawParams.cfaPattern = cfaPattern;
  if (bitsPerSample && (bitsPerSample >= 10 || !hasDngOrCfaRaw)) {
    rawParams.bitsPerSample = bitsPerSample;
  }
  if (compCode && COMPRESSION_LABELS[compCode]) rawParams.compression = COMPRESSION_LABELS[compCode];
  if (dngVersion) rawParams.dngVersion = dngVersion;
  if (asShotNeutral) rawParams.asShotNeutral = asShotNeutral;
  if (blackLevel) rawParams.blackLevel = blackLevel;
  if (whiteLevel) rawParams.whiteLevel = whiteLevel;
  if (whiteBalanceMode) rawParams.whiteBalanceMode = whiteBalanceMode;
  if (expProgTag && EXPOSURE_PROGRAM_LABELS[expProgTag]) {
    rawParams.exposureProgram = EXPOSURE_PROGRAM_LABELS[expProgTag];
  }
  if (meteringTag && METERING_MODE_LABELS[meteringTag]) {
    rawParams.meteringMode = METERING_MODE_LABELS[meteringTag];
  }
  if (colorSpaceTag === 1) rawParams.colorSpace = 'sRGB IEC61966-2.1';
  else if (colorSpaceTag === 2) rawParams.colorSpace = 'Adobe RGB';
  else if (colorSpaceTag === 0xffff) rawParams.colorSpace = '未校准 (RAW 原生色域)';
  else if (subTags[0x8773] !== undefined || tags[0x8773] !== undefined) {
    rawParams.colorSpace = 'Embedded ICC Profile';
  }

  const hasRawParams = Object.keys(rawParams).length > 0;

  return {
    orientation,
    exif: {
      cameraMake: typeof tags[0x010f] === 'string' ? tags[0x010f] : undefined,
      cameraModel: typeof tags[0x0110] === 'string' ? tags[0x0110] : undefined,
      lensModel,
      dateTimeOriginal:
        typeof tags[0x9003] === 'string'
          ? tags[0x9003]
          : typeof tags[0x0132] === 'string'
            ? tags[0x0132]
            : undefined,
      iso: typeof tags[0x8827] === 'number' ? tags[0x8827] : undefined,
      aperture: typeof fNum === 'number' && fNum > 0 ? `f/${fNum.toFixed(1)}` : undefined,
      shutterSpeed,
      focalLength:
        typeof focal === 'number' && focal > 0
          ? `${Number.isInteger(focal) ? focal : focal.toFixed(1)} mm`
          : undefined,
      focalLengthIn35mm:
        typeof focal35 === 'number' && focal35 > 0 ? `${Math.round(focal35)} mm` : undefined,
      exposureBias:
        typeof ev === 'number' && Number.isFinite(ev)
          ? `${ev >= 0 ? '+' : ''}${ev.toFixed(1)} EV`
          : undefined,
      ...(bitsPerSample && bitsPerSample >= 10 ? { bitDepth: bitsPerSample } : {}),
      ...(rawParams.colorSpace ? { colorProfile: rawParams.colorSpace } : {}),
      ...(gps ? { gps } : {}),
      ...(hasRawParams ? { rawParams } : {}),
    },
  };
}

function inspectJpegStreamAt(
  bytes: Uint8Array,
  start: number
): { start: number; end: number; width: number; height: number } | null {
  let pos = start + 2;
  let width = 0;
  let height = 0;
  let end = -1;

  while (pos < bytes.length - 1) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos++];

    if (marker === 0xd9) {
      end = pos;
      break;
    }
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0xd8
    ) {
      continue;
    }
    if (pos + 2 > bytes.length) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > bytes.length) break;

    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (pos + 7 <= bytes.length) {
        height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      }
    }

    pos += segLen;

    if (marker === 0xda) {
      while (pos < bytes.length - 1) {
        if (bytes[pos] === 0xff) {
          const next = bytes[pos + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            pos += 2;
          } else if (next === 0xff) {
            pos++;
          } else {
            break;
          }
        } else {
          pos++;
        }
      }
    }
  }

  if (end > start && width > 0 && height > 0) {
    return { start, end, width, height };
  }
  return null;
}

/**
 * Finds the absolute largest full-resolution embedded JPEG preview inside a RAW file
 * by properly walking JPEG marker segments (skipping nested APP1 thumbnails).
 */
export function findLargestEmbeddedJpeg(
  buffer: ArrayBuffer
): { blob: Blob; width: number; height: number } | null {
  const bytes = new Uint8Array(buffer);
  let best: { start: number; end: number; width: number; height: number } | null = null;

  for (let i = 0; i < bytes.length - 4; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const parsed = inspectJpegStreamAt(bytes, i);
      if (parsed) {
        if (!best || parsed.width * parsed.height > best.width * best.height) {
          best = parsed;
        }
        i = parsed.end - 1;
      }
    }
  }

  if (best && best.width > 0 && best.height > 0) {
    return {
      blob: new Blob([bytes.slice(best.start, best.end)], { type: 'image/jpeg' }),
      width: best.width,
      height: best.height,
    };
  }
  return null;
}

/**
 * Bounded sliced embedded-JPEG scanner for large RAW files: avoids loading an entire
 * 100–500 MB RAW file into RAM just to locate the embedded preview stream (LC-16).
 */
export async function findLargestEmbeddedJpegInFile(
  file: Blob,
  options?: { maxScanBytes?: number; maxJpegBytes?: number; chunkBytes?: number }
): Promise<{ blob: Blob; width: number; height: number } | null> {
  if (file.size <= 0) return null;
  if (file.size <= 32 * 1024 * 1024) {
    const buf = await file.arrayBuffer();
    return findLargestEmbeddedJpeg(buf);
  }

  const maxScanBytes = Math.min(file.size, options?.maxScanBytes ?? 160 * 1024 * 1024);
  const maxJpegBytes = options?.maxJpegBytes ?? 28 * 1024 * 1024;
  const chunkBytes = options?.chunkBytes ?? 4 * 1024 * 1024;

  let best: { start: number; end: number; width: number; height: number } | null = null;
  let cursor = 0;

  while (cursor < maxScanBytes - 4) {
    const readEnd = Math.min(maxScanBytes, cursor + chunkBytes);
    const chunkBuf = await file.slice(cursor, readEnd).arrayBuffer();
    const bytes = new Uint8Array(chunkBuf);
    let advanced = false;

    for (let i = 0; i < bytes.length - 4; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        const absStart = cursor + i;
        let parsed = inspectJpegStreamAt(bytes, i);
        if (!parsed && absStart + maxJpegBytes > cursor + bytes.length) {
          const spanEnd = Math.min(file.size, absStart + maxJpegBytes);
          const spanBuf = await file.slice(absStart, spanEnd).arrayBuffer();
          const localParsed = inspectJpegStreamAt(new Uint8Array(spanBuf), 0);
          if (localParsed) {
            parsed = {
              start: absStart,
              end: absStart + localParsed.end,
              width: localParsed.width,
              height: localParsed.height,
            };
          }
        } else if (parsed) {
          parsed = {
            start: cursor + parsed.start,
            end: cursor + parsed.end,
            width: parsed.width,
            height: parsed.height,
          };
        }

        if (parsed) {
          if (!best || parsed.width * parsed.height > best.width * best.height) {
            best = parsed;
          }
          if (parsed.end > cursor + bytes.length) {
            cursor = parsed.end;
            advanced = true;
            break;
          }
          i = Math.max(i, parsed.end - cursor - 1);
        }
      }
    }

    if (!advanced) {
      cursor = readEnd >= maxScanBytes ? readEnd : Math.max(cursor + 1, readEnd - 16);
    }
  }

  if (best && best.width > 0 && best.height > 0) {
    return {
      blob: new Blob([file.slice(best.start, best.end)], { type: 'image/jpeg' }),
      width: best.width,
      height: best.height,
    };
  }
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片数据失败'));
    reader.readAsDataURL(blob);
  });
}

export async function resolveDataUrlDimensions(
  dataUrl: string
): Promise<{ width: number; height: number }> {
  if (isRawBitmapUri(dataUrl)) {
    const bm = getRegisteredRawBitmap(dataUrl);
    if (bm) {
      return { width: bm.width, height: bm.height };
    }
    throw new Error('RAW 位图缓存已失效');
  }
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () =>
      resolve({
        width: el.naturalWidth || el.width,
        height: el.naturalHeight || el.height,
      });
    el.onerror = () => reject(new Error('无法解码图片尺寸'));
    el.src = dataUrl;
  });
}

export async function loadFastEmbeddedRawPreview(
  file: File & { path?: string }
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  sensorWidth?: number;
  sensorHeight?: number;
  name: string;
  filePath?: string;
  decodeEngine: 'embedded-preview';
  rawStage: 'embedded-preview';
  exif: ExifMetadata;
} | null> {
  if (!isRawFileName(file.name)) return null;
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_IMAGE_FILE_BYTES) {
    return null;
  }
  const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
  const candidatePath =
    (desktop?.getFilePath && desktop.getFilePath(file)) || file.path || undefined;
  let realPath: string | undefined;

  if (desktop?.authorizeDroppedFile) {
    try {
      const authorized = await desktop.authorizeDroppedFile(file);
      if (authorized) realPath = authorized;
    } catch {
      realPath = undefined;
    }
  } else if (candidatePath) {
    realPath = candidatePath;
  }

  const extUpper = (file.name.split('.').pop() || 'RAW').toUpperCase();
  const headerBuf = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
  const parsedExif = parseExifFromBuffer(headerBuf);
  const sensorW = parsedExif.exif.rawParams?.sensorWidth;
  const sensorH = parsedExif.exif.rawParams?.sensorHeight;

  if (desktop?.extractRawPreview && realPath) {
    try {
      const preview = await desktop.extractRawPreview(realPath);
      if (preview && preview.dataUrl && preview.width > 0 && preview.height > 0) {
        return {
          dataUrl: preview.dataUrl,
          width: preview.width,
          height: preview.height,
          ...(sensorW && sensorH ? { sensorWidth: sensorW, sensorHeight: sensorH } : {}),
          name: file.name,
          filePath: realPath,
          decodeEngine: 'embedded-preview',
          rawStage: 'embedded-preview',
          exif: {
            fileName: file.name,
            fileFormat: `RAW (${extUpper})`,
            fileSizeBytes: file.size,
            width: sensorW || preview.width,
            height: sensorH || preview.height,
            bitDepth: parsedExif.exif.bitDepth ?? 14,
            ...parsedExif.exif,
            colorProfile: parsedExif.exif.colorProfile || parsedExif.exif.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
            rawParams: {
              rawFormat: extUpper,
              decodeEngine: 'embedded-preview',
              rawStage: 'embedded-preview',
              effectiveWidth: preview.width,
              effectiveHeight: preview.height,
              ...(parsedExif.exif.rawParams || {}),
            },
          },
        };
      }
    } catch {
      // Fall through to browser header preview scanner
    }
  }

  // Scan initial 24MB (or full file if smaller) for largest embedded JPEG without running WASM
  const scanSize = Math.min(file.size, 24 * 1024 * 1024);
  const scanBuf =
    scanSize <= headerBuf.byteLength
      ? headerBuf
      : await file.slice(0, scanSize).arrayBuffer();
  const largest = findLargestEmbeddedJpeg(scanBuf);
  if (!largest || largest.width < 320 || largest.height < 240) {
    return null;
  }

  const previewUrl = URL.createObjectURL(largest.blob);
  return {
    dataUrl: previewUrl,
    width: largest.width,
    height: largest.height,
    ...(sensorW && sensorH ? { sensorWidth: sensorW, sensorHeight: sensorH } : {}),
    name: file.name,
    filePath: realPath,
    decodeEngine: 'embedded-preview',
    rawStage: 'embedded-preview',
    exif: {
      fileName: file.name,
      fileFormat: `RAW (${extUpper})`,
      fileSizeBytes: file.size,
      width: sensorW || largest.width,
      height: sensorH || largest.height,
      bitDepth: parsedExif.exif.bitDepth ?? 14,
      ...parsedExif.exif,
      colorProfile: parsedExif.exif.colorProfile || parsedExif.exif.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
      rawParams: {
        rawFormat: extUpper,
        decodeEngine: 'embedded-preview',
        rawStage: 'embedded-preview',
        effectiveWidth: largest.width,
        effectiveHeight: largest.height,
        ...(parsedExif.exif.rawParams || {}),
      },
    },
  };
}

/**
 * Loads JPEG / PNG / WebP / BMP / TIFF / RAW files, extracts EXIF & embedded previews,
 * and auto-corrects EXIF orientation.
 */
export async function loadLocalImageFile(
  file: File & { path?: string },
  options?: {
    rawHalfSize?: boolean | 'auto';
    rawDevelop?: RawDevelopConfig;
    signal?: AbortSignal;
    onProgress?: (progress: BrowserRawDecodeProgress) => void;
  }
): Promise<{
  dataUrl: string;
  imageBitmap?: ImageBitmap;
  width: number;
  height: number;
  name: string;
  filePath?: string;
  decodeEngine?: RawDecodeEngine;
  rawStage?: RawPipelineStage;
  warning?: string;
  exif: ExifMetadata;
}> {
  if (options?.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const lowerName = file.name.toLowerCase();
  const isRaw = RAW_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new RangeError(`文件 "${file.name}" 内容为空或大小无效`);
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    const sizeMb = Math.round(file.size / (1024 * 1024));
    throw new RangeError(
      `文件 "${file.name}" 超出安全大小限制 (${sizeMb} MB > 512 MB)`
    );
  }
  const dev = options?.rawDevelop ?? DEFAULT_RAW_DEVELOP;
  const desktop = typeof window !== 'undefined' ? window.litecanvasDesktop : undefined;
  const candidatePath =
    (desktop?.getFilePath && desktop.getFilePath(file)) || file.path || undefined;
  let realPath: string | undefined;

  if (desktop?.authorizeDroppedFile) {
    try {
      const authorized = await desktop.authorizeDroppedFile(file);
      if (authorized) {
        realPath = authorized;
      }
    } catch {
      realPath = undefined;
    }
  } else if (candidatePath) {
    realPath = candidatePath;
  }

  if (isRaw && desktop?.decodeRaw && realPath) {
    try {
      options?.onProgress?.({
        percent: 18,
        stageLabel: '正在调用桌面端原生多线程 RAW 引擎',
      });
      const decoded = await desktop.decodeRaw(realPath, {
        ...(typeof options?.rawHalfSize === 'boolean' ? { halfSize: options.rawHalfSize } : {}),
        autoBright: !dev.neutralBaseline,
      });
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (decoded) {
        options?.onProgress?.({
          percent: 82,
          stageLabel: `正在生成 GPU 位图缓冲 (${decoded.width}×${decoded.height})`,
        });
        const extUpper = (file.name.split('.').pop() || 'RAW').toUpperCase();
        const formatLabel = `RAW (${extUpper})`;
        const headerSlice = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
        const parsedExif = parseExifFromBuffer(headerSlice);
        const engine: RawDecodeEngine = decoded.decodeEngine ?? 'libraw-native';
        const stage: RawPipelineStage =
          decoded.rawStage ??
          (engine === 'embedded-preview' ? 'embedded-preview' : 'full');
        let finalSrc = decoded.dataUrl || '';
        let imageBitmap: ImageBitmap | undefined;
        if (decoded.rgba && decoded.width > 0 && decoded.height > 0) {
          const registered = await registerRawRgbaAsBitmap(
            decoded.rgba,
            decoded.width,
            decoded.height
          );
          finalSrc = registered.uri;
          imageBitmap = registered.imageBitmap;
        }
        const mergedRawParams = {
          rawFormat: extUpper,
          decodeEngine: engine,
          rawStage: stage,
          ...(decoded.warning ? { decodeWarning: decoded.warning } : {}),
          effectiveWidth: decoded.width,
          effectiveHeight: decoded.height,
          ...(parsedExif.exif.rawParams || {}),
          ...(decoded.exif?.rawParams || {}),
        };
        const resolvedBitDepth = mergedRawParams.bitsPerSample || parsedExif.exif.bitDepth || decoded.exif?.bitDepth || 14;
        return {
          dataUrl: finalSrc,
          ...(imageBitmap ? { imageBitmap } : {}),
          width: decoded.width,
          height: decoded.height,
          name: file.name,
          filePath: realPath,
          decodeEngine: engine,
          rawStage: stage,
          warning: decoded.warning,
          exif: {
            fileName: file.name,
            fileFormat: formatLabel,
            fileSizeBytes: file.size,
            width: decoded.width,
            height: decoded.height,
            ...parsedExif.exif,
            ...(decoded.exif || {}),
            colorProfile:
              decoded.exif?.colorProfile ||
              decoded.exif?.rawParams?.colorSpace ||
              parsedExif.exif.colorProfile ||
              parsedExif.exif.rawParams?.colorSpace ||
              'sRGB IEC61966-2.1',
            bitDepth: resolvedBitDepth,
            rawParams: mergedRawParams,
          },
        };
      }
    } catch (err) {
      if (
        options?.signal?.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      // Fall through to Web LibRaw WASM Worker below
    }
  }

  const extUpper = (file.name.split('.').pop() || 'IMG').toUpperCase();

  // Browser / Web fallback for RAW: run LibRaw 0.22.1 WASM inside dedicated Web Worker
  let librawWasmError: string | undefined;
  if (isRaw) {
    try {
      const workerResult = await decodeRawInBrowserWorker(file, {
        halfSize: options?.rawHalfSize ?? 'auto',
        userQual: mapDemosaicToLibRawQual(dev.demosaic),
        highlightMode:
          dev.highlightRecovery > 0
            ? Math.min(9, Math.max(1, Math.round(dev.highlightRecovery / 12)))
            : 0,
        useCameraWb: dev.wbPreset !== 'auto',
        useAutoWb: dev.wbPreset === 'auto',
        noAutoBright: dev.neutralBaseline,
        signal: options?.signal,
        onProgress: options?.onProgress,
      });
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      options?.onProgress?.({
        percent: 92,
        stageLabel: `正在解析相机 EXIF 元数据 (${workerResult.width}×${workerResult.height})`,
      });
      const headerSlice = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
      const parsedExif = parseExifFromBuffer(headerSlice);
      const mergedRawParams = {
        rawFormat: extUpper,
        decodeEngine: workerResult.decodeEngine,
        rawStage: workerResult.rawStage,
        ...(workerResult.warning ? { decodeWarning: workerResult.warning } : {}),
        effectiveWidth: workerResult.width,
        effectiveHeight: workerResult.height,
        ...(parsedExif.exif.rawParams || {}),
        ...(workerResult.exif.rawParams || {}),
      };
      const resolvedBitDepth = mergedRawParams.bitsPerSample || parsedExif.exif.bitDepth || workerResult.exif.bitDepth || 14;
      return {
        dataUrl: workerResult.blobUrl,
        ...(workerResult.imageBitmap ? { imageBitmap: workerResult.imageBitmap } : {}),
        width: workerResult.width,
        height: workerResult.height,
        name: file.name,
        filePath: realPath,
        decodeEngine: workerResult.decodeEngine,
        rawStage: workerResult.rawStage,
        warning: workerResult.warning,
        exif: {
          fileName: file.name,
          fileFormat: `RAW (${extUpper})`,
          fileSizeBytes: file.size,
          width: workerResult.width,
          height: workerResult.height,
          ...parsedExif.exif,
          ...workerResult.exif,
          colorProfile:
            workerResult.exif?.colorProfile ||
            workerResult.exif?.rawParams?.colorSpace ||
            parsedExif.exif.colorProfile ||
            parsedExif.exif.rawParams?.colorSpace ||
            'sRGB IEC61966-2.1',
          bitDepth: resolvedBitDepth,
          rawParams: mergedRawParams,
        },
      };
    } catch (err) {
      if (
        options?.signal?.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      librawWasmError = err instanceof Error ? err.message : String(err);
    }
  }

  const isTiff = lowerName.endsWith('.tif') || lowerName.endsWith('.tiff');
  const parsedExif = isRaw
    ? parseExifFromBuffer(await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer())
    : parseExifFromBuffer(await file.arrayBuffer());
  let decodeBlob: Blob = file;
  let formatLabel = extUpper;
  let explicitWidth = 0;
  let explicitHeight = 0;
  let fallbackWarning: string | undefined;

  if (isRaw) {
    const largest = await findLargestEmbeddedJpegInFile(file);
    if (!largest) {
      throw new Error(
        `LibRaw WASM 显影失败 (${librawWasmError || 'unknown'})，且该 RAW 文件 (${formatLabel}) 未包含全分辨率内嵌预览图`
      );
    }
    decodeBlob = largest.blob;
    explicitWidth = largest.width;
    explicitHeight = largest.height;
    formatLabel = `RAW (${formatLabel})`;
    fallbackWarning = librawWasmError
      ? `LibRaw WASM 显影受限 (${librawWasmError})，已回退至内嵌 JPEG 预览`
      : undefined;
  } else if (isTiff) {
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

    // Fast path: if no orientation transform is needed and format is browser-native, preserve exact pixels without re-encoding
    if (
      orientation === 1 &&
      (isRaw ||
        file.type === 'image/jpeg' ||
        file.type === 'image/png' ||
        file.type === 'image/webp')
    ) {
      const directUrl = await blobToDataUrl(decodeBlob);
      const mergedRawParams = isRaw
        ? {
            rawFormat: extUpper,
            decodeEngine: 'embedded-preview' as const,
            ...(fallbackWarning ? { decodeWarning: fallbackWarning } : {}),
            effectiveWidth: natW,
            effectiveHeight: natH,
            ...(parsedExif.exif.rawParams || {}),
          }
        : parsedExif.exif.rawParams;
      return {
        dataUrl: directUrl,
        width: natW,
        height: natH,
        name: file.name,
        filePath: realPath,
        decodeEngine: isRaw ? 'embedded-preview' : 'web',
        warning: fallbackWarning,
        exif: {
          fileName: file.name,
          fileFormat: formatLabel,
          fileSizeBytes: file.size,
          width: natW,
          height: natH,
          bitDepth: parsedExif.exif.bitDepth ?? (isRaw ? 14 : 8),
          ...parsedExif.exif,
          colorProfile: parsedExif.exif.colorProfile || parsedExif.exif.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
          ...(mergedRawParams ? { rawParams: mergedRawParams } : {}),
        },
      };
    }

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
      isRaw
        ? 'image/jpeg'
        : file.type === 'image/png'
          ? 'image/png'
          : file.type === 'image/webp'
            ? 'image/webp'
            : 'image/png';
    const dataUrl = canvas.toDataURL(outMime, 0.96);

    const mergedRawParams = isRaw
      ? {
          rawFormat: extUpper,
          decodeEngine: 'embedded-preview' as const,
          ...(fallbackWarning ? { decodeWarning: fallbackWarning } : {}),
          effectiveWidth: canvas.width,
          effectiveHeight: canvas.height,
          ...(parsedExif.exif.rawParams || {}),
        }
      : parsedExif.exif.rawParams;
    return {
      dataUrl,
      width: canvas.width,
      height: canvas.height,
      name: file.name,
      filePath: realPath,
      decodeEngine: isRaw ? 'embedded-preview' : 'web',
      warning: fallbackWarning,
      exif: {
        fileName: file.name,
        fileFormat: formatLabel,
        fileSizeBytes: file.size,
        width: canvas.width,
        height: canvas.height,
        bitDepth: parsedExif.exif.bitDepth ?? (isRaw ? 14 : 8),
        ...parsedExif.exif,
        colorProfile: parsedExif.exif.colorProfile || parsedExif.exif.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
        ...(mergedRawParams ? { rawParams: mergedRawParams } : {}),
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Fast EXIF-only header scan for photography statistics without decoding full pixel buffers.
 */
export async function scanImageFileExifOnly(file: File): Promise<ExifMetadata> {
  const lowerName = file.name.toLowerCase();
  const extUpper = (file.name.split('.').pop() || 'IMG').toUpperCase();
  const isRaw = RAW_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const isTiff = lowerName.endsWith('.tif') || lowerName.endsWith('.tiff');

  const sliceSize = Math.min(file.size, 1024 * 1024);
  const headerBuf = await file.slice(0, sliceSize).arrayBuffer();
  const parsed = parseExifFromBuffer(headerBuf);

  const formatLabel = isRaw ? `RAW (${extUpper})` : isTiff ? 'TIFF' : extUpper;
  const fallbackDate = file.lastModified
    ? new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, ':')
    : undefined;

  const rawParams = isRaw
    ? {
        rawFormat: extUpper,
        decodeEngine: 'embedded-preview' as const,
        ...(parsed.exif.rawParams || {}),
      }
    : parsed.exif.rawParams;

  return {
    fileName: file.name,
    fileFormat: formatLabel,
    fileSizeBytes: file.size,
    width: parsed.exif.rawParams?.sensorWidth || 0,
    height: parsed.exif.rawParams?.sensorHeight || 0,
    bitDepth: parsed.exif.bitDepth ?? (isRaw ? 14 : 8),
    ...parsed.exif,
    colorProfile: parsed.exif.colorProfile || parsed.exif.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
    dateTimeOriginal: parsed.exif.dateTimeOriginal || fallbackDate,
    ...(rawParams ? { rawParams } : {}),
  };
}
