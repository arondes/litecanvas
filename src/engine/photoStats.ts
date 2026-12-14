import type { CullFlag, ExifMetadata, PhotoRating } from '../types/editor';

export interface PhotoStatRecord {
  id: string;
  title: string;
  sourceType: 'workspace' | 'scanned' | 'recent';
  exif: ExifMetadata;
  rating?: PhotoRating;
  cullFlag?: CullFlag;
}

export interface StatBucket {
  key: string;
  label: string;
  count: number;
  percent: number;
  sortOrder?: number;
}

export interface ShootSessionSummary {
  sessionId: string;
  label: string;
  dateLabel: string;
  timeRange: string;
  photoCount: number;
  cameras: string[];
  lenses: string[];
  gpsCount: number;
  rawCount: number;
  photoIds: string[];
}

export interface PhotographyStatsSummary {
  totalPhotos: number;
  gpsCount: number;
  rawCount: number;
  pickCount: number;
  cameraShares: StatBucket[];
  lensShares: StatBucket[];
  topFocalLength: StatBucket | null;
  focalExactBuckets: StatBucket[];
  focalRangeBuckets: StatBucket[];
  topAperture: StatBucket | null;
  apertureBuckets: StatBucket[];
  topIso: StatBucket | null;
  isoBuckets: StatBucket[];
  isoExactBuckets: StatBucket[];
  topShutter: StatBucket | null;
  shutterBuckets: StatBucket[];
  shutterExactBuckets: StatBucket[];
  exposureBiasBuckets: StatBucket[];
}

export function parseFocalLengthMm(focal?: string): number | null {
  if (!focal) return null;
  const m = focal.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function parseApertureValue(aperture?: string): number | null {
  if (!aperture) return null;
  const m = aperture.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function parseShutterSeconds(shutter?: string): number | null {
  if (!shutter) return null;
  const cleaned = shutter.trim().toLowerCase();
  const frac = cleaned.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (frac) {
    const num = parseFloat(frac[1]);
    const den = parseFloat(frac[2]);
    if (den > 0 && Number.isFinite(num / den)) {
      return num / den;
    }
  }
  const single = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!single) return null;
  const val = parseFloat(single[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function parseExifTimestampMs(dateStr?: string): number | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  // Match "YYYY:MM:DD HH:MM:SS" or "YYYY-MM-DD HH:MM:SS"
  const m = trimmed.match(
    /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const hh = Number(m[4] || 0);
    const mm = Number(m[5] || 0);
    const ss = Number(m[6] || 0);
    const t = Date.UTC(y, mo, d, hh, mm, ss);
    return Number.isFinite(t) ? t : null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDateYmd(dateStr?: string): string {
  if (!dateStr) return '未记录日期';
  const m = dateStr.trim().match(/^(\d{4})[:-](\d{2})[:-](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return '未记录日期';
}

function formatTimeHm(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function classifyFocalRange(mm: number): { key: string; label: string; order: number } {
  if (mm < 24) return { key: 'ultra-wide', label: '超广角 (<24mm)', order: 1 };
  if (mm <= 35) return { key: 'wide', label: '广角 (24–35mm)', order: 2 };
  if (mm <= 70) return { key: 'standard', label: '标准 (36–70mm)', order: 3 };
  if (mm <= 135) return { key: 'portrait-tele', label: '中长焦 (71–135mm)', order: 4 };
  return { key: 'tele', label: '长焦 (>135mm)', order: 5 };
}

function classifyIsoTier(iso: number): { key: string; label: string; order: number } {
  if (iso <= 100) return { key: 'iso-100', label: 'ISO ≤ 100', order: 1 };
  if (iso <= 200) return { key: 'iso-200', label: 'ISO 125–200', order: 2 };
  if (iso <= 400) return { key: 'iso-400', label: 'ISO 250–400', order: 3 };
  if (iso <= 800) return { key: 'iso-800', label: 'ISO 500–800', order: 4 };
  if (iso <= 1600) return { key: 'iso-1600', label: 'ISO 1000–1600', order: 5 };
  if (iso <= 3200) return { key: 'iso-3200', label: 'ISO 2000–3200', order: 6 };
  return { key: 'iso-high', label: 'ISO ≥ 6400', order: 7 };
}

function classifyShutterTier(sec: number): { key: string; label: string; order: number } {
  if (sec <= 1 / 900) return { key: 'ultra-fast', label: '极高速 (≤1/1000s)', order: 1 };
  if (sec <= 1 / 200) return { key: 'fast', label: '高速 (1/500–1/250s)', order: 2 };
  if (sec <= 1 / 50) return { key: 'normal', label: '常规 (1/125–1/60s)', order: 3 };
  if (sec <= 0.4) return { key: 'slow', label: '慢门 (1/30–1/4s)', order: 4 };
  return { key: 'long', label: '长曝光 (≥0.5s)', order: 5 };
}

function buildBuckets(
  counts: Map<string, { label: string; count: number; sortOrder?: number }>,
  denom: number,
  sortMode: 'count-desc' | 'order-asc'
): StatBucket[] {
  const safeDenom = Math.max(1, denom);
  const arr: StatBucket[] = Array.from(counts.entries()).map(([key, item]) => ({
    key,
    label: item.label,
    count: item.count,
    percent: Number(((item.count / safeDenom) * 100).toFixed(1)),
    sortOrder: item.sortOrder,
  }));

  if (sortMode === 'order-asc') {
    arr.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || b.count - a.count);
  } else {
    arr.sort(
      (a, b) =>
        b.count - a.count ||
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.label.localeCompare(b.label)
    );
  }
  return arr;
}

/**
 * Groups photos into distinct shoot sessions ("某次拍摄") by shooting date and time gaps (> 4h starts a new session).
 */
export function groupPhotosIntoShootSessions(
  records: PhotoStatRecord[]
): ShootSessionSummary[] {
  if (records.length === 0) return [];

  const dated: Array<{ rec: PhotoStatRecord; ts: number; ymd: string }> = [];
  const undated: PhotoStatRecord[] = [];

  for (const rec of records) {
    const ts = parseExifTimestampMs(rec.exif.dateTimeOriginal);
    if (ts !== null) {
      dated.push({ rec, ts, ymd: formatDateYmd(rec.exif.dateTimeOriginal) });
    } else {
      undated.push(rec);
    }
  }

  dated.sort((a, b) => a.ts - b.ts);

  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
  const rawSessions: Array<{ ymd: string; items: Array<{ rec: PhotoStatRecord; ts: number }> }> =
    [];

  for (const item of dated) {
    const prev = rawSessions[rawSessions.length - 1];
    if (
      prev &&
      prev.ymd === item.ymd &&
      item.ts - prev.items[prev.items.length - 1].ts <= FOUR_HOURS_MS
    ) {
      prev.items.push({ rec: item.rec, ts: item.ts });
    } else {
      rawSessions.push({ ymd: item.ymd, items: [{ rec: item.rec, ts: item.ts }] });
    }
  }

  // Count how many sessions share each calendar date so we only add sub-session index when > 1
  const dateSessionCounts = new Map<string, number>();
  for (const s of rawSessions) {
    dateSessionCounts.set(s.ymd, (dateSessionCounts.get(s.ymd) || 0) + 1);
  }
  const dateSeenIndex = new Map<string, number>();

  const sessions: ShootSessionSummary[] = rawSessions.map((s) => {
    const idx = (dateSeenIndex.get(s.ymd) || 0) + 1;
    dateSeenIndex.set(s.ymd, idx);
    const totalOnDay = dateSessionCounts.get(s.ymd) || 1;

    const firstTs = s.items[0].ts;
    const lastTs = s.items[s.items.length - 1].ts;
    const t0 = formatTimeHm(firstTs);
    const t1 = formatTimeHm(lastTs);
    const timeRange = t0 === t1 ? t0 : `${t0} – ${t1}`;

    const cameras = Array.from(
      new Set(
        s.items
          .map((x) => [x.rec.exif.cameraMake, x.rec.exif.cameraModel].filter(Boolean).join(' '))
          .filter(Boolean)
      )
    );
    const lenses = Array.from(
      new Set(s.items.map((x) => x.rec.exif.lensModel).filter(Boolean) as string[])
    );

    const daySuffix = totalOnDay > 1 ? ` · 第 ${idx} 场` : '';
    const camHint = cameras.length === 1 ? ` · ${cameras[0]}` : '';
    return {
      sessionId: `shoot_${s.ymd}_${idx}`,
      label: `${s.ymd}${daySuffix}${camHint}`,
      dateLabel: s.ymd,
      timeRange,
      photoCount: s.items.length,
      cameras,
      lenses,
      gpsCount: s.items.filter((x) => Boolean(x.rec.exif.gps)).length,
      rawCount: s.items.filter((x) => x.rec.exif.fileFormat.startsWith('RAW')).length,
      photoIds: s.items.map((x) => x.rec.id),
    };
  });

  // Sort most recent shoot first
  sessions.reverse();

  if (undated.length > 0) {
    const cameras = Array.from(
      new Set(
        undated
          .map((r) => [r.exif.cameraMake, r.exif.cameraModel].filter(Boolean).join(' '))
          .filter(Boolean)
      )
    );
    const lenses = Array.from(
      new Set(undated.map((r) => r.exif.lensModel).filter(Boolean) as string[])
    );
    sessions.push({
      sessionId: 'shoot_undated',
      label: '未记录拍摄时间',
      dateLabel: '未记录日期',
      timeRange: '—',
      photoCount: undated.length,
      cameras,
      lenses,
      gpsCount: undated.filter((r) => Boolean(r.exif.gps)).length,
      rawCount: undated.filter((r) => r.exif.fileFormat.startsWith('RAW')).length,
      photoIds: undated.map((r) => r.id),
    });
  }

  return sessions;
}

/**
 * Computes comprehensive photography statistics across any set of photos or a single shoot session.
 */
export function computePhotographyStats(
  records: PhotoStatRecord[]
): PhotographyStatsSummary {
  const totalPhotos = records.length;
  const cameraMap = new Map<string, { label: string; count: number }>();
  const lensMap = new Map<string, { label: string; count: number }>();
  const focalExactMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const focalRangeMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const apertureMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const isoTierMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const isoExactMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const shutterTierMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const shutterExactMap = new Map<string, { label: string; count: number; sortOrder?: number }>();
  const evMap = new Map<string, { label: string; count: number; sortOrder?: number }>();

  let gpsCount = 0;
  let rawCount = 0;
  let pickCount = 0;

  for (const rec of records) {
    const ex = rec.exif;
    if (ex.gps) gpsCount++;
    if (ex.fileFormat.startsWith('RAW')) rawCount++;
    if (rec.cullFlag === 'pick') pickCount++;

    const camName = [ex.cameraMake, ex.cameraModel].filter(Boolean).join(' ') || '未记录相机';
    const camEntry = cameraMap.get(camName);
    cameraMap.set(camName, { label: camName, count: (camEntry?.count || 0) + 1 });

    const lensName = ex.lensModel?.trim() || '未记录镜头';
    const lensEntry = lensMap.get(lensName);
    lensMap.set(lensName, { label: lensName, count: (lensEntry?.count || 0) + 1 });

    const focalMm = parseFocalLengthMm(ex.focalLength);
    if (focalMm !== null) {
      const normalizedLabel = `${Number.isInteger(focalMm) ? focalMm : focalMm.toFixed(1)} mm`;
      const prevExact = focalExactMap.get(normalizedLabel);
      focalExactMap.set(normalizedLabel, {
        label: normalizedLabel,
        count: (prevExact?.count || 0) + 1,
        sortOrder: focalMm,
      });

      const range = classifyFocalRange(focalMm);
      const prevRange = focalRangeMap.get(range.key);
      focalRangeMap.set(range.key, {
        label: range.label,
        count: (prevRange?.count || 0) + 1,
        sortOrder: range.order,
      });
    }

    const fVal = parseApertureValue(ex.aperture);
    if (fVal !== null) {
      const fLabel = `f/${fVal.toFixed(1)}`;
      const prevAp = apertureMap.get(fLabel);
      apertureMap.set(fLabel, {
        label: fLabel,
        count: (prevAp?.count || 0) + 1,
        sortOrder: fVal,
      });
    }

    if (typeof ex.iso === 'number' && ex.iso > 0) {
      const isoLabel = `ISO ${ex.iso}`;
      const prevIso = isoExactMap.get(isoLabel);
      isoExactMap.set(isoLabel, {
        label: isoLabel,
        count: (prevIso?.count || 0) + 1,
        sortOrder: ex.iso,
      });

      const tier = classifyIsoTier(ex.iso);
      const prevTier = isoTierMap.get(tier.key);
      isoTierMap.set(tier.key, {
        label: tier.label,
        count: (prevTier?.count || 0) + 1,
        sortOrder: tier.order,
      });
    }

    const shutterSec = parseShutterSeconds(ex.shutterSpeed);
    if (shutterSec !== null) {
      const normalizedShutter = (ex.shutterSpeed || '').replace(/\s+/g, '');
      const prevSh = shutterExactMap.get(normalizedShutter);
      shutterExactMap.set(normalizedShutter, {
        label: normalizedShutter,
        count: (prevSh?.count || 0) + 1,
        sortOrder: shutterSec,
      });

      const tier = classifyShutterTier(shutterSec);
      const prevTier = shutterTierMap.get(tier.key);
      shutterTierMap.set(tier.key, {
        label: tier.label,
        count: (prevTier?.count || 0) + 1,
        sortOrder: tier.order,
      });
    }

    if (ex.exposureBias) {
      const m = ex.exposureBias.match(/([+-]?\d+(?:\.\d+)?)/);
      const evNum = m ? parseFloat(m[1]) : 0;
      const evLabel = `${evNum > 0 ? '+' : ''}${evNum.toFixed(1)} EV`;
      const prevEv = evMap.get(evLabel);
      evMap.set(evLabel, {
        label: evLabel,
        count: (prevEv?.count || 0) + 1,
        sortOrder: evNum,
      });
    }
  }

  const cameraShares = buildBuckets(cameraMap, totalPhotos, 'count-desc');
  const lensShares = buildBuckets(lensMap, totalPhotos, 'count-desc');

  const focalExactBuckets = buildBuckets(focalExactMap, totalPhotos, 'count-desc');
  const focalRangeBuckets = buildBuckets(focalRangeMap, totalPhotos, 'order-asc');
  const topFocalLength = focalExactBuckets[0] ?? null;

  const apertureByFreq = buildBuckets(apertureMap, totalPhotos, 'count-desc');
  const apertureBuckets = buildBuckets(apertureMap, totalPhotos, 'order-asc');
  const topAperture = apertureByFreq[0] ?? null;

  const isoBuckets = buildBuckets(isoTierMap, totalPhotos, 'order-asc');
  const isoExactBuckets = buildBuckets(isoExactMap, totalPhotos, 'count-desc');
  const topIso = isoExactBuckets[0] ?? null;

  const shutterBuckets = buildBuckets(shutterTierMap, totalPhotos, 'order-asc');
  const shutterExactBuckets = buildBuckets(shutterExactMap, totalPhotos, 'count-desc');
  const topShutter = shutterExactBuckets[0] ?? null;

  const exposureBiasBuckets = buildBuckets(evMap, totalPhotos, 'order-asc');

  return {
    totalPhotos,
    gpsCount,
    rawCount,
    pickCount,
    cameraShares,
    lensShares,
    topFocalLength,
    focalExactBuckets,
    focalRangeBuckets,
    topAperture,
    apertureBuckets,
    topIso,
    isoBuckets,
    isoExactBuckets,
    topShutter,
    shutterBuckets,
    shutterExactBuckets,
    exposureBiasBuckets,
  };
}
