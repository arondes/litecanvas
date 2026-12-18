import type { ExifMetadata, RawExifParameters } from '../types/editor';
import { formatGpsCoordinateString } from './exif';

export interface LibRawLikeMetadata {
  width?: number;
  height?: number;
  raw_width?: number;
  raw_height?: number;
  camera_make?: string;
  camera_model?: string;
  iso_speed?: number;
  shutter?: number;
  aperture?: number;
  focal_len?: number;
  timestamp?: number | Date;
  dng_version?: number;
  cdesc?: string;
  filters?: number;
  gps_data?: {
    latitude?: number[];
    longitude?: number[];
    altitude?: number;
    latref?: string | null;
    longref?: string | null;
    altref?: number;
    gpsparsed?: boolean;
  };
  color_data?: {
    black?: number;
    maximum?: number;
    raw_bps?: number;
    cam_mul?: number[];
    pre_mul?: number[];
    ExifColorSpace?: number;
    profile_length?: number;
    dng_levels?: {
      asshotneutral?: number[];
    };
  };
  lens?: {
    Lens?: string;
    LensMake?: string;
    FocalLengthIn35mmFormat?: number;
    makernotes?: {
      Lens?: string;
      FocalLengthIn35mmFormat?: number;
    };
  };
  shootinginfo?: {
    MeteringMode?: number;
    ExposureProgram?: number;
  };
}

const EXPOSURE_PROGRAMS: Record<number, string> = {
  1: '手动曝光 (M)',
  2: '程序自动 (P)',
  3: '光圈优先 (A/Av)',
  4: '快门优先 (S/Tv)',
  5: '创意程序 (景深优先)',
  6: '运动程序 (高速)',
  7: '人像模式',
  8: '风景模式',
};

const METERING_MODES: Record<number, string> = {
  1: '平均测光',
  2: '中央重点平均测光',
  3: '点测光',
  4: '多点测光',
  5: '评价 / 矩阵测光',
  6: '局部测光',
};

function formatDngVersionNumber(ver?: number): string | undefined {
  if (!ver || ver <= 0) return undefined;
  const b0 = (ver >>> 24) & 0xff;
  const b1 = (ver >>> 16) & 0xff;
  const b2 = (ver >>> 8) & 0xff;
  const b3 = ver & 0xff;
  if (b0 === 0 && b1 === 0) return undefined;
  return `${b0}.${b1}.${b2}.${b3}`;
}

function formatIsoTimestamp(ts?: number | Date): string | undefined {
  if (ts === undefined || ts === null) return undefined;
  const date = ts instanceof Date ? ts : typeof ts === 'number' && ts > 0 ? new Date(ts * 1000) : null;
  if (!date || Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1980) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function mapLibRawMetadataToExif(meta?: LibRawLikeMetadata | null): Partial<ExifMetadata> {
  if (!meta) return {};

  let shutterSpeed: string | undefined;
  if (typeof meta.shutter === 'number' && meta.shutter > 0 && Number.isFinite(meta.shutter)) {
    shutterSpeed =
      meta.shutter >= 1
        ? `${Number.isInteger(meta.shutter) ? meta.shutter.toFixed(0) : meta.shutter.toFixed(1)}s`
        : `1/${Math.max(1, Math.round(1 / meta.shutter))}s`;
  }

  const aperture =
    typeof meta.aperture === 'number' && meta.aperture > 0 && Number.isFinite(meta.aperture)
      ? `f/${meta.aperture.toFixed(1)}`
      : undefined;

  const focalLength =
    typeof meta.focal_len === 'number' && meta.focal_len > 0 && Number.isFinite(meta.focal_len)
      ? `${Number.isInteger(meta.focal_len) ? meta.focal_len : meta.focal_len.toFixed(1)} mm`
      : undefined;

  const focal35 =
    meta.lens?.FocalLengthIn35mmFormat || meta.lens?.makernotes?.FocalLengthIn35mmFormat;
  const focalLengthIn35mm =
    typeof focal35 === 'number' && focal35 > 0 && Number.isFinite(focal35)
      ? `${Math.round(focal35)} mm`
      : undefined;

  const rawLens = (meta.lens?.Lens || meta.lens?.makernotes?.Lens || '').trim();
  const lensMake = (meta.lens?.LensMake || '').trim();
  const lensModel =
    rawLens && lensMake && !rawLens.toLowerCase().includes(lensMake.toLowerCase())
      ? `${lensMake} ${rawLens}`
      : rawLens || undefined;

  let gps: ExifMetadata['gps'];
  const g = meta.gps_data;
  if (
    g?.gpsparsed &&
    Array.isArray(g.latitude) &&
    g.latitude.length >= 3 &&
    Array.isArray(g.longitude) &&
    g.longitude.length >= 3
  ) {
    const latSign = g.latref === 'S' ? -1 : 1;
    const lngSign = g.longref === 'W' ? -1 : 1;
    const latitude = latSign * (g.latitude[0] + g.latitude[1] / 60 + g.latitude[2] / 3600);
    const longitude = lngSign * (g.longitude[0] + g.longitude[1] / 60 + g.longitude[2] / 3600);
    if (
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    ) {
      const altitudeMeters =
        typeof g.altitude === 'number' && Number.isFinite(g.altitude) && g.altitude !== 0
          ? Number((g.altitude * (g.altref === 1 ? -1 : 1)).toFixed(1))
          : undefined;
      gps = {
        latitude: Number(latitude.toFixed(6)),
        longitude: Number(longitude.toFixed(6)),
        ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
        formatted: formatGpsCoordinateString(latitude, longitude),
      };
    }
  }

  const rawParams: RawExifParameters = {};
  if (meta.raw_width && meta.raw_height) {
    rawParams.sensorWidth = meta.raw_width;
    rawParams.sensorHeight = meta.raw_height;
  }
  if (meta.width && meta.height) {
    rawParams.effectiveWidth = meta.width;
    rawParams.effectiveHeight = meta.height;
  }
  if (meta.cdesc && meta.cdesc.trim()) {
    rawParams.cfaPattern = meta.cdesc.trim().slice(0, 4);
  }
  const bps = meta.color_data?.raw_bps;
  if (typeof bps === 'number' && bps >= 8 && bps <= 32) {
    rawParams.bitsPerSample = bps;
  }
  const dngVer = formatDngVersionNumber(meta.dng_version);
  if (dngVer) rawParams.dngVersion = dngVer;

  const camMul = meta.color_data?.cam_mul;
  if (Array.isArray(camMul) && camMul.length >= 3 && camMul.some((v) => v > 0)) {
    rawParams.cameraMultipliers = camMul
      .slice(0, 4)
      .map((v) => Number(v || 0).toFixed(3))
      .join(' ');
  }
  const preMul = meta.color_data?.pre_mul;
  if (Array.isArray(preMul) && preMul.length >= 3 && preMul.some((v) => v > 0)) {
    rawParams.daylightMultipliers = preMul
      .slice(0, 4)
      .map((v) => Number(v || 0).toFixed(3))
      .join(' ');
  }
  const asShot = meta.color_data?.dng_levels?.asshotneutral;
  if (Array.isArray(asShot) && asShot.length >= 3 && asShot.some((v) => v > 0)) {
    rawParams.asShotNeutral = asShot
      .slice(0, 3)
      .map((v) => Number(v || 0).toFixed(3))
      .join(' / ');
  }
  if (typeof meta.color_data?.black === 'number' && meta.color_data.black > 0) {
    rawParams.blackLevel = String(Math.round(meta.color_data.black));
  }
  if (typeof meta.color_data?.maximum === 'number' && meta.color_data.maximum > 0) {
    rawParams.whiteLevel = String(Math.round(meta.color_data.maximum));
  }
  if (meta.shootinginfo?.ExposureProgram && EXPOSURE_PROGRAMS[meta.shootinginfo.ExposureProgram]) {
    rawParams.exposureProgram = EXPOSURE_PROGRAMS[meta.shootinginfo.ExposureProgram];
  }
  if (meta.shootinginfo?.MeteringMode && METERING_MODES[meta.shootinginfo.MeteringMode]) {
    rawParams.meteringMode = METERING_MODES[meta.shootinginfo.MeteringMode];
  }

  const exifColorSpace = meta.color_data?.ExifColorSpace || (meta as any).rawParams?.exifColorSpace;
  if (exifColorSpace === 1) rawParams.colorSpace = 'sRGB IEC61966-2.1';
  else if (exifColorSpace === 2) rawParams.colorSpace = 'Adobe RGB';
  else if (exifColorSpace === 65535) rawParams.colorSpace = '未校准 (RAW 原生色域)';
  else if (
    (meta.color_data?.profile_length && meta.color_data.profile_length > 0) ||
    (meta as any).rawParams?.colorSpace === 'Embedded ICC Profile'
  ) {
    rawParams.colorSpace = 'Embedded ICC Profile';
  }

  return {
    ...(meta.camera_make?.trim() ? { cameraMake: meta.camera_make.trim() } : {}),
    ...(meta.camera_model?.trim() ? { cameraModel: meta.camera_model.trim() } : {}),
    ...(lensModel ? { lensModel } : {}),
    ...(formatIsoTimestamp(meta.timestamp)
      ? { dateTimeOriginal: formatIsoTimestamp(meta.timestamp) }
      : {}),
    ...(typeof meta.iso_speed === 'number' && meta.iso_speed > 0
      ? { iso: Math.round(meta.iso_speed) }
      : {}),
    ...(aperture ? { aperture } : {}),
    ...(shutterSpeed ? { shutterSpeed } : {}),
    ...(focalLength ? { focalLength } : {}),
    ...(focalLengthIn35mm ? { focalLengthIn35mm } : {}),
    ...(typeof bps === 'number' && bps >= 10 ? { bitDepth: bps } : {}),
    ...(rawParams.colorSpace ? { colorProfile: rawParams.colorSpace } : {}),
    ...(gps ? { gps } : {}),
    ...(Object.keys(rawParams).length > 0 ? { rawParams } : {}),
  };
}
