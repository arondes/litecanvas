import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePhotographyStats,
  groupPhotosIntoShootSessions,
  parseApertureValue,
  parseExifTimestampMs,
  parseFocalLengthMm,
  parseShutterSeconds,
  PhotoStatRecord,
} from './photoStats';
import { parseExifFromBuffer } from '../utils/exif';

function buildMinimalTiffWithGpsAndRaw(): ArrayBuffer {
  // Construct a valid little-endian TIFF header ("II", 42) containing:
  // IFD0: Make, Model, SubIFDs ptr, ExifIFD ptr, GPSIFD ptr
  // SubIFD: ImageWidth=6048, ImageHeight=4024, BitsPerSample=14, Compression=34713, CFAPattern=[0,1,1,2]
  // ExifIFD: DateTimeOriginal, ISO=400, FNumber=28/10, ExposureTime=1/250, FocalLength=35/1, ExposureBias=-3/10, LensModel
  // GPSIFD: LatRef='N', Lat=[62,6,6.48], LngRef='E', Lng=[7,6,51.12], AltRef=0, Alt=42/1
  const buf = new ArrayBuffer(1024);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) bytes[off + i] = str.charCodeAt(i);
    bytes[off + str.length] = 0;
  };
  const writeRational = (off: number, num: number, den: number, signed = false) => {
    if (signed) {
      view.setInt32(off, num, true);
      view.setInt32(off + 4, den, true);
    } else {
      view.setUint32(off, num, true);
      view.setUint32(off + 4, den, true);
    }
  };
  const writeEntry = (
    off: number,
    tag: number,
    type: number,
    count: number,
    valueOrOffset: number
  ) => {
    view.setUint16(off, tag, true);
    view.setUint16(off + 2, type, true);
    view.setUint32(off + 4, count, true);
    view.setUint32(off + 8, valueOrOffset, true);
  };

  // Header
  view.setUint16(0, 0x4949, false); // II
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true); // IFD0 at 8

  const subIfdOff = 120;
  const exifIfdOff = 240;
  const gpsIfdOff = 380;
  let dataCursor = 520;

  const allocAscii = (s: string) => {
    const p = dataCursor;
    writeAscii(p, s);
    dataCursor += s.length + 1;
    return p;
  };
  const allocRationals = (pairs: Array<[number, number]>, signed = false) => {
    const p = dataCursor;
    pairs.forEach(([n, d], idx) => writeRational(p + idx * 8, n, d, signed));
    dataCursor += pairs.length * 8;
    return p;
  };

  // IFD0 (5 entries) at offset 8
  view.setUint16(8, 5, true);
  writeEntry(10, 0x010f, 2, 6, allocAscii('Nikon'));
  writeEntry(22, 0x0110, 2, 5, allocAscii('Z8\0\0'));
  writeEntry(34, 0x014a, 4, 1, subIfdOff);
  writeEntry(46, 0x8769, 4, 1, exifIfdOff);
  writeEntry(58, 0x8825, 4, 1, gpsIfdOff);

  // SubIFD (5 entries) at offset 120
  view.setUint16(subIfdOff, 5, true);
  writeEntry(subIfdOff + 2, 0x0100, 4, 1, 6048);
  writeEntry(subIfdOff + 14, 0x0101, 4, 1, 4024);
  writeEntry(subIfdOff + 26, 0x0102, 3, 1, 14);
  writeEntry(subIfdOff + 38, 0x0103, 3, 1, 34713);
  // CFA pattern [0, 1, 1, 2] fits in 4 bytes inline
  view.setUint16(subIfdOff + 50, 0x828e, true);
  view.setUint16(subIfdOff + 52, 1, true);
  view.setUint32(subIfdOff + 54, 4, true);
  bytes[subIfdOff + 58] = 0;
  bytes[subIfdOff + 59] = 1;
  bytes[subIfdOff + 60] = 1;
  bytes[subIfdOff + 61] = 2;

  // ExifIFD (8 entries) at offset 240
  view.setUint16(exifIfdOff, 8, true);
  writeEntry(exifIfdOff + 2, 0x9003, 2, 20, allocAscii('2026:12:01 16:45:00'));
  writeEntry(exifIfdOff + 14, 0x8827, 3, 1, 400);
  writeEntry(exifIfdOff + 26, 0x829d, 5, 1, allocRationals([[28, 10]]));
  writeEntry(exifIfdOff + 38, 0x829a, 5, 1, allocRationals([[1, 250]]));
  writeEntry(exifIfdOff + 50, 0x920a, 5, 1, allocRationals([[35, 1]]));
  writeEntry(exifIfdOff + 62, 0x9204, 10, 1, allocRationals([[-3, 10]], true));
  writeEntry(exifIfdOff + 74, 0xa434, 2, 19, allocAscii('NIKKOR Z 35mm f/1.8'));
  writeEntry(exifIfdOff + 86, 0xa001, 3, 1, 2);

  // GPSIFD (6 entries) at offset 380
  view.setUint16(gpsIfdOff, 6, true);
  view.setUint16(gpsIfdOff + 2, 0x0001, true);
  view.setUint16(gpsIfdOff + 4, 2, true);
  view.setUint32(gpsIfdOff + 6, 2, true);
  bytes[gpsIfdOff + 10] = 'N'.charCodeAt(0);
  bytes[gpsIfdOff + 11] = 0;

  writeEntry(
    gpsIfdOff + 14,
    0x0002,
    5,
    3,
    allocRationals([
      [62, 1],
      [6, 1],
      [648, 100],
    ])
  );

  view.setUint16(gpsIfdOff + 26, 0x0003, true);
  view.setUint16(gpsIfdOff + 28, 2, true);
  view.setUint32(gpsIfdOff + 30, 2, true);
  bytes[gpsIfdOff + 34] = 'E'.charCodeAt(0);
  bytes[gpsIfdOff + 35] = 0;

  writeEntry(
    gpsIfdOff + 38,
    0x0004,
    5,
    3,
    allocRationals([
      [7, 1],
      [6, 1],
      [5112, 100],
    ])
  );

  writeEntry(gpsIfdOff + 50, 0x0005, 1, 1, 0);
  writeEntry(gpsIfdOff + 62, 0x0006, 5, 1, allocRationals([[42, 1]]));

  return buf;
}

test('parseExifFromBuffer extracts camera, lens, exposure, GPS, and RAW SubIFD parameters', () => {
  const buf = buildMinimalTiffWithGpsAndRaw();
  const res = parseExifFromBuffer(buf);

  assert.equal(res.exif.cameraMake, 'Nikon');
  assert.equal(res.exif.cameraModel, 'Z8');
  assert.equal(res.exif.lensModel, 'NIKKOR Z 35mm f/1.8');
  assert.equal(res.exif.iso, 400);
  assert.equal(res.exif.aperture, 'f/2.8');
  assert.equal(res.exif.shutterSpeed, '1/250s');
  assert.equal(res.exif.focalLength, '35 mm');
  assert.equal(res.exif.exposureBias, '-0.3 EV');
  assert.equal(res.exif.dateTimeOriginal, '2026:12:01 16:45:00');

  assert.ok(res.exif.gps, 'Expected GPS metadata');
  assert.ok(Math.abs(res.exif.gps!.latitude - 62.1018) < 0.001);
  assert.ok(Math.abs(res.exif.gps!.longitude - 7.1142) < 0.001);
  assert.equal(res.exif.gps!.altitudeMeters, 42);

  assert.ok(res.exif.rawParams, 'Expected RAW sensor metadata');
  assert.equal(res.exif.rawParams!.sensorWidth, 6048);
  assert.equal(res.exif.rawParams!.sensorHeight, 4024);
  assert.equal(res.exif.rawParams!.bitsPerSample, 14);
  assert.equal(res.exif.rawParams!.cfaPattern, 'RGGB');
  assert.equal(res.exif.rawParams!.compression, 'Nikon NEF 压缩');
  assert.equal(res.exif.colorProfile, 'Adobe RGB');
  assert.equal(res.exif.rawParams!.colorSpace, 'Adobe RGB');
});

test('numeric EXIF parsers parse focal length, aperture, shutter speed, and timestamps accurately', () => {
  assert.equal(parseFocalLengthMm('90 mm Macro'), 90);
  assert.equal(parseFocalLengthMm('24.5 mm'), 24.5);
  assert.equal(parseApertureValue('f/1.8'), 1.8);
  assert.equal(parseShutterSeconds('1/250 s'), 0.004);
  assert.equal(parseShutterSeconds('2.5s'), 2.5);
  assert.ok(parseExifTimestampMs('2026:10:14 17:42:09') !== null);
});

test('computePhotographyStats computes top focal, aperture, ISO, shutter, and lens usage share', () => {
  const sampleRecords: PhotoStatRecord[] = [
    {
      id: '1',
      title: 'A',
      sourceType: 'workspace',
      cullFlag: 'pick',
      exif: {
        fileName: '1.nef',
        fileFormat: 'RAW (NEF)',
        width: 6000,
        height: 4000,
        bitDepth: 14,
        cameraMake: 'Nikon',
        cameraModel: 'Z7 II',
        lensModel: 'NIKKOR Z 50mm f/1.8 S',
        focalLength: '50 mm',
        aperture: 'f/1.8',
        shutterSpeed: '1/500s',
        iso: 100,
        exposureBias: '0.0 EV',
        dateTimeOriginal: '2026:11:10 09:10:00',
        gps: { latitude: 35.6, longitude: 139.7, formatted: '35.6000° N, 139.7000° E' },
      },
    },
    {
      id: '2',
      title: 'B',
      sourceType: 'workspace',
      exif: {
        fileName: '2.nef',
        fileFormat: 'RAW (NEF)',
        width: 6000,
        height: 4000,
        bitDepth: 14,
        cameraMake: 'Nikon',
        cameraModel: 'Z7 II',
        lensModel: 'NIKKOR Z 50mm f/1.8 S',
        focalLength: '50 mm',
        aperture: 'f/1.8',
        shutterSpeed: '1/320s',
        iso: 200,
        exposureBias: '+0.3 EV',
        dateTimeOriginal: '2026:11:10 09:20:00',
      },
    },
    {
      id: '3',
      title: 'C',
      sourceType: 'scanned',
      exif: {
        fileName: '3.jpg',
        fileFormat: 'JPEG',
        width: 4000,
        height: 3000,
        bitDepth: 8,
        cameraMake: 'Nikon',
        cameraModel: 'Z7 II',
        lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
        focalLength: '24 mm',
        aperture: 'f/8.0',
        shutterSpeed: '1/125s',
        iso: 800,
        exposureBias: '-0.3 EV',
        dateTimeOriginal: '2026:11:12 18:05:00',
      },
    },
    {
      id: '4',
      title: 'D',
      sourceType: 'scanned',
      exif: {
        fileName: '4.jpg',
        fileFormat: 'JPEG',
        width: 4000,
        height: 3000,
        bitDepth: 8,
        cameraMake: 'Nikon',
        cameraModel: 'Z7 II',
        lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
        focalLength: '50 mm',
        aperture: 'f/4.0',
        shutterSpeed: '1/1000s',
        iso: 100,
        dateTimeOriginal: '2026:11:12 18:20:00',
      },
    },
  ];

  const stats = computePhotographyStats(sampleRecords);
  assert.equal(stats.totalPhotos, 4);
  assert.equal(stats.rawCount, 2);
  assert.equal(stats.gpsCount, 1);
  assert.equal(stats.pickCount, 1);
  assert.equal(stats.topFocalLength?.label, '50 mm');
  assert.equal(stats.topFocalLength?.count, 3);
  assert.equal(stats.topAperture?.label, 'f/1.8');
  assert.equal(stats.topAperture?.count, 2);
  assert.equal(stats.topIso?.label, 'ISO 100');
  assert.equal(stats.lensShares.length, 2);
  assert.equal(stats.lensShares[0].percent, 50);

  const sessions = groupPhotosIntoShootSessions(sampleRecords);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].dateLabel, '2026-11-12');
  assert.equal(sessions[0].photoCount, 2);
  assert.equal(sessions[1].dateLabel, '2026-11-10');
  assert.equal(sessions[1].photoCount, 2);
});
