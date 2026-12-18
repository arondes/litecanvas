import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture,
  BarChart3,
  Calendar,
  Camera,
  Check,
  Clock,
  FolderOpen,
  Gauge,
  MapPin,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  computePhotographyStats,
  groupPhotosIntoShootSessions,
  PhotoStatRecord,
  StatBucket,
} from '../engine/photoStats';
import { scanImageFileExifOnly } from '../utils/exif';
import type { PhotoCatalogEntry } from '../types/editor';

interface PhotoStatsModalProps {
  workspaceRecords: PhotoStatRecord[];
  catalogEntries: PhotoCatalogEntry[];
  onClose: () => void;
  onSelectWorkspaceDoc: (docId: string) => void;
  onAddScannedEntries: (entries: PhotoCatalogEntry[]) => void;
  onClearCatalog: () => void;
}

const LENS_COLORS = [
  '#3B82F6', // blue
  '#F59E0B', // amber
  '#10B981', // emerald
  '#8B5CF6', // violet
  '#EC4899', // pink
  '#64748B', // slate
];

const SAMPLE_SHOOT_CATALOG: PhotoCatalogEntry[] = [
  // Shoot 1: Sunset Architecture ARW Bracket (3 RAW ARW frames with GPS)
  {
    id: 'sample_shoot_hdr_1',
    title: 'Arch_Bracket_-1.8EV.arw',
    sourceType: 'scanned',
    scannedAt: 1794763691000,
    exif: {
      fileName: 'Arch_Bracket_-1.8EV.arw',
      fileFormat: 'RAW (ARW)',
      fileSizeBytes: 51_420_000,
      width: 7008,
      height: 4672,
      bitDepth: 14,
      colorProfile: '未校准 (RAW 原生色域)',
      cameraMake: 'Sony',
      cameraModel: 'ILCE-7M4',
      lensModel: 'FE 24-70mm F2.8 GM II',
      dateTimeOriginal: '2026:11:15 17:28:11',
      focalLength: '24 mm',
      aperture: 'f/8.0',
      shutterSpeed: '1/1000s',
      iso: 100,
      exposureBias: '-1.8 EV',
      gps: {
        latitude: 31.2304,
        longitude: 121.4737,
        altitudeMeters: 16,
        formatted: '31.2304° N, 121.4737° E',
      },
      rawParams: {
        rawFormat: 'ARW',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Sony ARW 压缩',
        exposureProgram: '手动曝光 (M)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '手动白平衡',
      },
    },
  },
  {
    id: 'sample_shoot_hdr_2',
    title: 'Arch_Bracket_0EV.arw',
    sourceType: 'scanned',
    scannedAt: 1794763693000,
    exif: {
      fileName: 'Arch_Bracket_0EV.arw',
      fileFormat: 'RAW (ARW)',
      fileSizeBytes: 51_880_000,
      width: 7008,
      height: 4672,
      bitDepth: 14,
      colorProfile: '未校准 (RAW 原生色域)',
      cameraMake: 'Sony',
      cameraModel: 'ILCE-7M4',
      lensModel: 'FE 24-70mm F2.8 GM II',
      dateTimeOriginal: '2026:11:15 17:28:13',
      focalLength: '24 mm',
      aperture: 'f/8.0',
      shutterSpeed: '1/250s',
      iso: 100,
      exposureBias: '0.0 EV',
      gps: {
        latitude: 31.2304,
        longitude: 121.4737,
        altitudeMeters: 16,
        formatted: '31.2304° N, 121.4737° E',
      },
      rawParams: {
        rawFormat: 'ARW',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Sony ARW 压缩',
        exposureProgram: '手动曝光 (M)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '手动白平衡',
      },
    },
  },
  {
    id: 'sample_shoot_hdr_3',
    title: 'Arch_Bracket_+1.8EV.arw',
    sourceType: 'scanned',
    scannedAt: 1794763695000,
    exif: {
      fileName: 'Arch_Bracket_+1.8EV.arw',
      fileFormat: 'RAW (ARW)',
      fileSizeBytes: 52_110_000,
      width: 7008,
      height: 4672,
      bitDepth: 14,
      colorProfile: '未校准 (RAW 原生色域)',
      cameraMake: 'Sony',
      cameraModel: 'ILCE-7M4',
      lensModel: 'FE 24-70mm F2.8 GM II',
      dateTimeOriginal: '2026:11:15 17:28:15',
      focalLength: '24 mm',
      aperture: 'f/8.0',
      shutterSpeed: '1/60s',
      iso: 100,
      exposureBias: '+1.8 EV',
      gps: {
        latitude: 31.2304,
        longitude: 121.4737,
        altitudeMeters: 16,
        formatted: '31.2304° N, 121.4737° E',
      },
      rawParams: {
        rawFormat: 'ARW',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Sony ARW 压缩',
        exposureProgram: '手动曝光 (M)',
        meteringMode: '评价 / 矩阵测光',
        whiteBalanceMode: '手动白平衡',
      },
    },
  },
  // Shoot 2: Night Street Session (4 frames, mixed lenses/ISO/shutter)
  {
    id: 'sample_shoot_night_1',
    title: 'Night_Street_01.nef',
    sourceType: 'scanned',
    scannedAt: 1795381690000,
    exif: {
      fileName: 'Night_Street_01.nef',
      fileFormat: 'RAW (NEF)',
      fileSizeBytes: 44_300_000,
      width: 8256,
      height: 5504,
      bitDepth: 14,
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: 'NIKKOR Z 35mm f/1.8 S',
      dateTimeOriginal: '2026:11:22 21:08:10',
      focalLength: '35 mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/60s',
      iso: 1600,
      exposureBias: '-0.3 EV',
      rawParams: {
        rawFormat: 'NEF',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Nikon NEF 压缩',
      },
    },
  },
  {
    id: 'sample_shoot_night_2',
    title: 'Night_Street_02.nef',
    sourceType: 'scanned',
    scannedAt: 1795381698000,
    exif: {
      fileName: 'Night_Street_02.nef',
      fileFormat: 'RAW (NEF)',
      fileSizeBytes: 45_100_000,
      width: 8256,
      height: 5504,
      bitDepth: 14,
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: 'NIKKOR Z 35mm f/1.8 S',
      dateTimeOriginal: '2026:11:22 21:08:18',
      focalLength: '35 mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/15s',
      iso: 6400,
      exposureBias: '-0.7 EV',
      rawParams: {
        rawFormat: 'NEF',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Nikon NEF 压缩',
      },
    },
  },
  {
    id: 'sample_shoot_night_3',
    title: 'Night_Street_03.nef',
    sourceType: 'scanned',
    scannedAt: 1795381725000,
    exif: {
      fileName: 'Night_Street_03.nef',
      fileFormat: 'RAW (NEF)',
      fileSizeBytes: 44_920_000,
      width: 8256,
      height: 5504,
      bitDepth: 14,
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
      dateTimeOriginal: '2026:11:22 21:14:40',
      focalLength: '50 mm',
      aperture: 'f/2.8',
      shutterSpeed: '1/30s',
      iso: 3200,
      exposureBias: '0.0 EV',
      rawParams: {
        rawFormat: 'NEF',
        cfaPattern: 'RGGB',
        bitsPerSample: 14,
        compression: 'Nikon NEF 压缩',
      },
    },
  },
  {
    id: 'sample_shoot_night_4',
    title: 'Night_Street_04.jpg',
    sourceType: 'scanned',
    scannedAt: 1795381790000,
    exif: {
      fileName: 'Night_Street_04.jpg',
      fileFormat: 'JPEG',
      fileSizeBytes: 9_420_000,
      width: 8256,
      height: 5504,
      bitDepth: 8,
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: 'NIKKOR Z 24-70mm f/2.8 S',
      dateTimeOriginal: '2026:11:22 21:20:05',
      focalLength: '70 mm',
      aperture: 'f/2.8',
      shutterSpeed: '1/125s',
      iso: 3200,
      exposureBias: '-0.3 EV',
    },
  },
];

const DistributionBarList: React.FC<{
  buckets: StatBucket[];
  emptyText: string;
  accentTop?: boolean;
  barColorClass?: string;
}> = ({
  buckets,
  emptyText,
  accentTop = true,
  barColorClass = 'bg-blue-500/80',
}) => {
  if (buckets.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-[#7D8594]">{emptyText}</div>
    );
  }
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="space-y-2.5">
      {buckets.map((bucket, idx) => {
        const isTop = accentTop && idx === 0 && bucket.count === maxCount;
        const widthPct = Math.max(4, Math.round((bucket.count / maxCount) * 100));
        return (
          <div key={bucket.key} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className={`truncate font-mono-tabular ${
                  isTop ? 'text-white font-semibold' : 'text-[#C8CDD6]'
                }`}
                title={bucket.label}
              >
                {bucket.label}
              </span>
              <span className="font-mono-tabular text-[11px] text-[#9BA3B0] shrink-0">
                <strong className={isTop ? 'text-amber-300' : 'text-[#E4E7EC]'}>
                  {bucket.count}
                </strong>{' '}
                张 · {bucket.percent}%
              </span>
            </div>
            <div className="h-2 w-full rounded-xs bg-[#1E222B] overflow-hidden">
              <div
                className={`h-full rounded-xs transition-all duration-200 ${
                  isTop ? 'bg-amber-400' : barColorClass
                }`}
                style={{ width: `${widthPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const PhotoStatsModal: React.FC<PhotoStatsModalProps> = ({
  workspaceRecords,
  catalogEntries,
  onClose,
  onSelectWorkspaceDoc,
  onAddScannedEntries,
  onClearCatalog,
}) => {
  const [scope, setScope] = useState<'workspace' | 'all'>(
    catalogEntries.length > 0 ? 'all' : 'workspace'
  );
  const [selectedSessionId, setSelectedSessionId] = useState<string>('all');
  const [picksOnly, setPicksOnly] = useState(false);
  const [focalViewMode, setFocalViewMode] = useState<'exact' | 'range'>('exact');
  const [isoViewMode, setIsoViewMode] = useState<'tier' | 'exact'>('tier');
  const [shutterViewMode, setShutterViewMode] = useState<'tier' | 'exact'>('tier');
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);

  const combinedRecords = useMemo<PhotoStatRecord[]>(() => {
    const seen = new Set<string>();
    const list: PhotoStatRecord[] = [];
    const pushIfNew = (rec: PhotoStatRecord) => {
      const dedupeKey = `${rec.exif.fileName}|${rec.exif.dateTimeOriginal || ''}|${
        rec.exif.fileSizeBytes || rec.exif.width
      }`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      list.push(rec);
    };
    for (const w of workspaceRecords) pushIfNew(w);
    if (scope === 'all') {
      for (const c of catalogEntries) {
        pushIfNew({
          id: c.id,
          title: c.title,
          sourceType: c.sourceType,
          exif: c.exif,
        });
      }
    }
    return list;
  }, [workspaceRecords, catalogEntries, scope]);

  const afterPickRecords = useMemo(() => {
    if (!picksOnly) return combinedRecords;
    return combinedRecords.filter((r) => r.cullFlag === 'pick');
  }, [combinedRecords, picksOnly]);

  const shootSessions = useMemo(
    () => groupPhotosIntoShootSessions(afterPickRecords),
    [afterPickRecords]
  );

  const activeSession = useMemo(
    () => shootSessions.find((s) => s.sessionId === selectedSessionId) ?? null,
    [shootSessions, selectedSessionId]
  );

  const displayedRecords = useMemo(() => {
    if (!activeSession) return afterPickRecords;
    const idSet = new Set(activeSession.photoIds);
    return afterPickRecords.filter((r) => idSet.has(r.id));
  }, [afterPickRecords, activeSession]);

  const stats = useMemo(
    () => computePhotographyStats(displayedRecords),
    [displayedRecords]
  );

  const pickAvailableCount = useMemo(
    () => combinedRecords.filter((r) => r.cullFlag === 'pick').length,
    [combinedRecords]
  );

  const handleScanFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setScanStatus(`正在解析 ${files.length} 个文件的 EXIF / RAW 头信息...`);
    const scanned: PhotoCatalogEntry[] = [];
    for (const file of files) {
      try {
        const exif = await scanImageFileExifOnly(file);
        scanned.push({
          id: `scan_${file.name}_${file.size}_${file.lastModified}`,
          title: file.name,
          sourceType: 'scanned',
          scannedAt: Date.now(),
          exif,
        });
      } catch {
        // Ignore unreadable file
      }
    }
    if (scanned.length > 0) {
      onAddScannedEntries(scanned);
      setScope('all');
      setSelectedSessionId('all');
      setScanStatus(`已添加 ${scanned.length} 张照片的 EXIF 参数到统计目录`);
    } else {
      setScanStatus('未能从所选文件中解析到有效的图片 EXIF 信息');
    }
  };

  const handleLoadSampleShoot = () => {
    onAddScannedEntries(SAMPLE_SHOOT_CATALOG);
    setScope('all');
    setSelectedSessionId('all');
    setScanStatus('已载入示例外拍连拍序列（含 ARW/NEF RAW 与 GPS 场次）');
  };

  // Find max count across aperture buckets for highlighting top aperture
  const maxApertureCount = Math.max(
    0,
    ...stats.apertureBuckets.map((b) => b.count)
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="摄影统计与拍摄参数分布"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <input
        ref={scanInputRef}
        type="file"
        multiple
        accept="image/*,.nef,.arw,.cr2,.cr3,.raf,.dng,.orf,.rw2,.pef,.tif,.tiff"
        className="hidden"
        onChange={handleScanFilesPicked}
      />

      <div className="w-full max-w-6xl h-[90vh] bg-[#14161B] border border-white/[0.12] rounded-xl shadow-2xl flex flex-col overflow-hidden text-[#F1F3F5]">
        {/* Header Bar */}
        <header className="px-5 py-3.5 bg-[#17191E] border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <BarChart3 className="w-4 h-4 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                摄影统计与拍摄参数分布
              </h2>
              <p className="text-[11px] text-[#8E96A4] truncate">
                基于本地 EXIF / GPS / RAW 头信息统计分析焦段、光圈、ISO、快门、镜头占比与单次拍摄分布
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Scope Segmented Switch */}
            <div className="flex items-center bg-[#111318] p-0.5 rounded-lg border border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setScope('workspace');
                  setSelectedSessionId('all');
                }}
                aria-pressed={scope === 'workspace'}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap font-mono-tabular ${
                  scope === 'workspace'
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-[#9BA3B0] hover:text-white'
                }`}
              >
                当前工作区 ({workspaceRecords.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('all');
                  setSelectedSessionId('all');
                }}
                aria-pressed={scope === 'all'}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap font-mono-tabular ${
                  scope === 'all'
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-[#9BA3B0] hover:text-white'
                }`}
              >
                工作区 + 图库 ({workspaceRecords.length + catalogEntries.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => scanInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.1] text-xs font-medium text-[#E4E7EC] flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title="快速扫描本地 JPEG / TIFF / RAW 文件 EXIF 头信息加入统计（不占用画布内存）"
            >
              <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
              <span>扫描照片 / RAW</span>
            </button>

            <button
              type="button"
              onClick={handleLoadSampleShoot}
              className="px-2.5 py-1.5 rounded-lg bg-[#20242D] hover:bg-[#2A2F3A] border border-white/[0.1] text-xs text-[#C8CDD6] flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title="载入两场多张拍摄序列（建筑 ARW 包围曝光与夜景连拍），体验按场次统计"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden lg:inline">载入示例场次</span>
            </button>

            {catalogEntries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearCatalog();
                  setSelectedSessionId('all');
                  setScanStatus('已清空本地扫描图库记录');
                }}
                aria-label="清空扫描图库记录"
                title="清空已扫描/载入的图库目录记录"
                className="p-1.5 rounded-lg bg-[#20242D] hover:bg-rose-600/20 border border-white/[0.08] text-[#9BA3B0] hover:text-rose-300 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭摄影统计窗口"
              className="p-1.5 rounded-lg text-[#9BA3B0] hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Per-Shoot Session Filter Strip ("某次拍摄中各参数的分布") */}
        <div className="px-5 py-2.5 bg-[#121419] border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center flex-wrap gap-1.5 min-w-0 flex-1">
            <span className="text-[11px] font-medium text-[#8E96A4] flex items-center gap-1 shrink-0 mr-1">
              <Calendar className="w-3.5 h-3.5 text-blue-400" />
              <span>按拍摄场次查看:</span>
            </span>

            <button
              type="button"
              onClick={() => setSelectedSessionId('all')}
              aria-pressed={selectedSessionId === 'all'}
              className={`px-2.5 py-1 rounded text-xs whitespace-nowrap shrink-0 transition-colors font-mono-tabular ${
                selectedSessionId === 'all'
                  ? 'bg-amber-500 text-black font-semibold'
                  : 'bg-[#1D2028] text-[#C8CDD6] hover:bg-[#262B35]'
              }`}
            >
              全部场次 ({afterPickRecords.length})
            </button>

            {shootSessions.map((session) => {
              const active = selectedSessionId === session.sessionId;
              return (
                <button
                  key={session.sessionId}
                  type="button"
                  onClick={() => setSelectedSessionId(session.sessionId)}
                  aria-pressed={active}
                  title={`拍摄时段: ${session.timeRange} · 机身: ${
                    session.cameras.join(', ') || '未知'
                  }`}
                  className={`px-2.5 py-1 rounded text-xs whitespace-nowrap shrink-0 transition-colors font-mono-tabular ${
                    active
                      ? 'bg-amber-500 text-black font-semibold'
                      : 'bg-[#1D2028] text-[#C8CDD6] hover:bg-[#262B35]'
                  }`}
                >
                  {session.label} ({session.photoCount}张)
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {pickAvailableCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPicksOnly((v) => !v);
                  setSelectedSessionId('all');
                }}
                aria-pressed={picksOnly}
                className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 whitespace-nowrap transition-colors ${
                  picksOnly
                    ? 'bg-emerald-600/25 border border-emerald-500/50 text-emerald-200'
                    : 'bg-[#1D2028] text-[#9BA3B0] hover:text-white'
                }`}
              >
                <Check className="w-3 h-3" />
                <span>仅看精选 ({pickAvailableCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Active Session Metadata Notice or Scan Status */}
        {(activeSession || scanStatus) && (
          <div className="px-5 py-1.5 bg-[#161922] border-b border-white/[0.06] flex items-center justify-between gap-4 text-[11px] text-[#9BA3B0] shrink-0">
            <div className="flex items-center gap-3 truncate">
              {activeSession ? (
                <>
                  <span className="text-amber-300 font-medium">
                    当前场次: {activeSession.label}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    时段 {activeSession.timeRange}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    镜头 {activeSession.lenses.length} 支 / RAW {activeSession.rawCount} 张 / GPS{' '}
                    {activeSession.gpsCount} 张
                  </span>
                </>
              ) : (
                <span>{scanStatus}</span>
              )}
            </div>
            {scanStatus && activeSession && (
              <span className="text-blue-300 shrink-0">{scanStatus}</span>
            )}
          </div>
        )}

        {/* Main Scrollable Analytics Body */}
        <div className="flex-1 overflow-y-auto studio-scroll p-5 space-y-5">
          {displayedRecords.length === 0 ? (
            <div className="py-16 text-center space-y-3 border border-white/[0.08] rounded-xl bg-[#171A21]">
              <Camera className="w-8 h-8 text-[#687082] mx-auto" />
              <div className="text-sm font-medium text-[#E4E7EC]">
                当前筛选范围内暂无可统计的照片 EXIF 数据
              </div>
              <p className="text-xs text-[#8E96A4] max-w-md mx-auto">
                可打开照片、切换回“全部场次”，或点击右上角“扫描照片 / RAW”批量解析本地相册 EXIF 参数。
              </p>
              <div className="pt-2 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => scanInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
                >
                  扫描本地照片 / RAW
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPicksOnly(false);
                    setSelectedSessionId('all');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#232730] hover:bg-[#2C313C] text-xs text-[#D0D5DD]"
                >
                  重置筛选
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 5-Column Unboxed KPI Summary Strip */}
              <section
                aria-label="摄影核心统计概览"
                data-testid="photo-stats-kpi-strip"
                className="grid grid-cols-2 sm:grid-cols-5 border border-white/[0.08] rounded-xl bg-[#171A21] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]"
              >
                <div className="p-3.5">
                  <div className="text-[11px] text-[#8E96A4]">统计样本</div>
                  <div className="mt-1 text-xl font-semibold font-mono-tabular text-white">
                    {stats.totalPhotos}{' '}
                    <span className="text-xs font-normal text-[#9BA3B0]">张</span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#7D8594] font-mono-tabular">
                    RAW {stats.rawCount} · GPS {stats.gpsCount}
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11px] text-[#8E96A4]">最常使用焦段</div>
                  <div className="mt-1 text-xl font-semibold font-mono-tabular text-amber-300 truncate">
                    {stats.topFocalLength?.label || '—'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#7D8594] font-mono-tabular">
                    {stats.topFocalLength
                      ? `${stats.topFocalLength.count} 张 · ${stats.topFocalLength.percent}%`
                      : '暂无焦距记录'}
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11px] text-[#8E96A4]">最常使用光圈</div>
                  <div className="mt-1 text-xl font-semibold font-mono-tabular text-blue-300 truncate">
                    {stats.topAperture?.label || '—'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#7D8594] font-mono-tabular">
                    {stats.topAperture
                      ? `${stats.topAperture.count} 张 · ${stats.topAperture.percent}%`
                      : '暂无光圈记录'}
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11px] text-[#8E96A4]">最常用 ISO</div>
                  <div className="mt-1 text-xl font-semibold font-mono-tabular text-white truncate">
                    {stats.topIso?.label || '—'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#7D8594] font-mono-tabular">
                    {stats.topIso
                      ? `${stats.topIso.count} 张 · ${stats.topIso.percent}%`
                      : '暂无 ISO 记录'}
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11px] text-[#8E96A4]">主力镜头</div>
                  <div
                    className="mt-1 text-sm font-semibold text-white truncate"
                    title={stats.lensShares[0]?.label}
                  >
                    {stats.lensShares[0]?.label || '—'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#7D8594] font-mono-tabular">
                    {stats.lensShares[0]
                      ? `${stats.lensShares[0].count} 张 · 占比 ${stats.lensShares[0].percent}%`
                      : '暂无镜头记录'}
                  </div>
                </div>
              </section>

              {/* 2-Column Parameter Distributions Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* 1. Focal Length Distribution */}
                <section
                  aria-label="最常使用的焦段"
                  className="p-4 rounded-xl bg-[#171A21] border border-white/[0.08] flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <Camera className="w-3.5 h-3.5 text-amber-400" />
                      <h3 className="text-xs font-semibold text-white">
                        最常使用的焦段分布
                      </h3>
                    </div>
                    <div className="flex items-center bg-[#111318] rounded p-0.5 border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setFocalViewMode('exact')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          focalViewMode === 'exact'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        精确焦距
                      </button>
                      <button
                        type="button"
                        onClick={() => setFocalViewMode('range')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          focalViewMode === 'range'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        焦段区间
                      </button>
                    </div>
                  </div>
                  <DistributionBarList
                    buckets={
                      focalViewMode === 'exact'
                        ? stats.focalExactBuckets
                        : stats.focalRangeBuckets
                    }
                    emptyText="当前照片暂无焦距 EXIF 记录"
                    accentTop={focalViewMode === 'exact'}
                  />
                </section>

                {/* 2. Aperture Distribution */}
                <section
                  aria-label="最常使用的光圈"
                  className="p-4 rounded-xl bg-[#171A21] border border-white/[0.08] flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <Aperture className="w-3.5 h-3.5 text-blue-400" />
                      <h3 className="text-xs font-semibold text-white">
                        光圈档位使用分布
                      </h3>
                    </div>
                    <span className="text-[11px] text-[#8E96A4] font-mono-tabular">
                      由大光圈到小光圈排列
                    </span>
                  </div>

                  {stats.apertureBuckets.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#7D8594]">
                      当前照片暂无光圈 EXIF 记录
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {stats.apertureBuckets.map((bucket) => {
                        const isTop =
                          maxApertureCount > 0 &&
                          bucket.count === maxApertureCount &&
                          (maxApertureCount > 1 ||
                            bucket.key === stats.topAperture?.key);
                        const widthPct = Math.max(
                          4,
                          Math.round((bucket.count / Math.max(1, maxApertureCount)) * 100)
                        );
                        return (
                          <div key={bucket.key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span
                                className={`font-mono-tabular ${
                                  isTop
                                    ? 'text-amber-300 font-semibold'
                                    : 'text-[#C8CDD6]'
                                }`}
                              >
                                {bucket.label}
                                {isTop ? ' · 最常用' : ''}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-[#9BA3B0]">
                                <strong className="text-[#E4E7EC]">
                                  {bucket.count}
                                </strong>{' '}
                                张 · {bucket.percent}%
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-xs bg-[#1E222B] overflow-hidden">
                              <div
                                className={`h-full rounded-xs transition-all duration-200 ${
                                  isTop ? 'bg-amber-400' : 'bg-blue-500/80'
                                }`}
                                style={{ width: `${widthPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* 3. ISO Distribution */}
                <section
                  aria-label="ISO 分布"
                  className="p-4 rounded-xl bg-[#171A21] border border-white/[0.08] flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <Gauge className="w-3.5 h-3.5 text-emerald-400" />
                      <h3 className="text-xs font-semibold text-white">ISO 感光度分布</h3>
                    </div>
                    <div className="flex items-center bg-[#111318] rounded p-0.5 border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setIsoViewMode('tier')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          isoViewMode === 'tier'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        分段统计
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsoViewMode('exact')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          isoViewMode === 'exact'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        精确数值
                      </button>
                    </div>
                  </div>
                  <DistributionBarList
                    buckets={
                      isoViewMode === 'tier'
                        ? stats.isoBuckets
                        : stats.isoExactBuckets
                    }
                    emptyText="当前照片暂无 ISO EXIF 记录"
                    accentTop={false}
                    barColorClass="bg-emerald-500/80"
                  />
                </section>

                {/* 4. Shutter Speed Distribution */}
                <section
                  aria-label="快门速度分布"
                  className="p-4 rounded-xl bg-[#171A21] border border-white/[0.08] flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-violet-400" />
                      <h3 className="text-xs font-semibold text-white">
                        快门速度分布
                      </h3>
                    </div>
                    <div className="flex items-center bg-[#111318] rounded p-0.5 border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setShutterViewMode('tier')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          shutterViewMode === 'tier'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        速度区间
                      </button>
                      <button
                        type="button"
                        onClick={() => setShutterViewMode('exact')}
                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                          shutterViewMode === 'exact'
                            ? 'bg-[#262B36] text-white font-medium'
                            : 'text-[#8E96A4] hover:text-white'
                        }`}
                      >
                        精确快门
                      </button>
                    </div>
                  </div>
                  <DistributionBarList
                    buckets={
                      shutterViewMode === 'tier'
                        ? stats.shutterBuckets
                        : stats.shutterExactBuckets
                    }
                    emptyText="当前照片暂无快门速度 EXIF 记录"
                    accentTop={false}
                    barColorClass="bg-violet-500/80"
                  />
                </section>
              </div>

              {/* 5. Lens Usage Share Panel */}
              <section
                aria-label="不同镜头的使用比例"
                className="p-4 rounded-xl bg-[#171A21] border border-white/[0.08] space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                  <h3 className="text-xs font-semibold text-white">
                    不同镜头的使用比例
                  </h3>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">
                    共 {stats.lensShares.length} 款镜头 · {stats.cameraShares.length} 台机身
                  </span>
                </div>

                {stats.lensShares.length > 0 && (
                  <>
                    {/* Stacked Proportional Bar */}
                    <div
                      className="h-3.5 w-full rounded-sm overflow-hidden flex bg-[#111318]"
                      role="img"
                      aria-label="镜头使用比例条形图"
                    >
                      {stats.lensShares.map((lens, idx) => (
                        <div
                          key={lens.key}
                          title={`${lens.label}: ${lens.count} 张 (${lens.percent}%)`}
                          style={{
                            width: `${Math.max(2, lens.percent)}%`,
                            backgroundColor: LENS_COLORS[idx % LENS_COLORS.length],
                          }}
                          className="h-full border-r border-[#14161B] last:border-r-0 transition-all duration-200"
                        />
                      ))}
                    </div>

                    {/* Clean 2-column Lens Breakdown */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 pt-1">
                      {stats.lensShares.map((lens, idx) => (
                        <div
                          key={lens.key}
                          className="py-1.5 border-b border-white/[0.05] flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{
                                backgroundColor:
                                  LENS_COLORS[idx % LENS_COLORS.length],
                              }}
                            />
                            <span
                              className="text-[#E4E7EC] truncate"
                              title={lens.label}
                            >
                              {lens.label}
                            </span>
                          </div>
                          <span className="font-mono-tabular text-[#9BA3B0] shrink-0">
                            <strong className="text-white">{lens.count}</strong> 张 ·{' '}
                            {lens.percent}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>

              {/* 6. Per-Photo Parameter Table for Current Scope / Selected Shoot */}
              <section
                aria-label="单次拍摄参数明细表"
                className="rounded-xl bg-[#171A21] border border-white/[0.08] overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-white">
                    {activeSession
                      ? `${activeSession.label} · 逐张参数分布明细`
                      : '当前样本逐张拍摄参数明细'}
                  </h3>
                  <span className="text-[11px] text-[#8E96A4] font-mono-tabular">
                    共 {displayedRecords.length} 条记录
                  </span>
                </div>

                <div className="overflow-x-auto studio-scroll">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] bg-[#121419] text-[11px] text-[#8E96A4]">
                        <th className="py-2 px-3 font-medium">照片 / 格式</th>
                        <th className="py-2 px-3 font-medium">相机与镜头</th>
                        <th className="py-2 px-3 font-medium text-right">焦距</th>
                        <th className="py-2 px-3 font-medium text-right">光圈</th>
                        <th className="py-2 px-3 font-medium text-right">快门</th>
                        <th className="py-2 px-3 font-medium text-right">ISO</th>
                        <th className="py-2 px-3 font-medium text-right">曝光补偿</th>
                        <th className="py-2 px-3 font-medium">拍摄时间与 GPS / RAW</th>
                        <th className="py-2 px-3 font-medium text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {displayedRecords.map((rec) => {
                        const ex = rec.exif;
                        const cam =
                          [ex.cameraMake, ex.cameraModel].filter(Boolean).join(' ') ||
                          '—';
                        const isWs = rec.sourceType === 'workspace';
                        return (
                          <tr
                            key={rec.id}
                            className="hover:bg-white/[0.03] transition-colors"
                          >
                            <td className="py-2 px-3">
                              <div className="font-medium text-[#E4E7EC] truncate max-w-[170px]">
                                {rec.title}
                              </div>
                              <div className="text-[10px] text-[#7D8594] font-mono-tabular">
                                {ex.fileFormat} · {ex.bitDepth}-bit
                                {ex.rawParams?.cfaPattern
                                  ? ` · ${ex.rawParams.cfaPattern}`
                                  : ''}
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              <div className="text-[#D0D5DD] truncate max-w-[170px]">
                                {cam}
                              </div>
                              <div className="text-[10px] text-[#7D8594] truncate max-w-[170px]">
                                {ex.lensModel || '未记录镜头'}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono-tabular text-[#E4E7EC] whitespace-nowrap">
                              {ex.focalLength || '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-tabular text-[#E4E7EC] whitespace-nowrap">
                              {ex.aperture || '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-tabular text-[#E4E7EC] whitespace-nowrap">
                              {ex.shutterSpeed || '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-tabular text-[#E4E7EC] whitespace-nowrap">
                              {ex.iso ? `${ex.iso}` : '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-tabular text-[#C8CDD6] whitespace-nowrap">
                              {ex.exposureBias || '—'}
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-mono-tabular text-[11px] text-[#C8CDD6] whitespace-nowrap">
                                {ex.dateTimeOriginal || '未记录'}
                              </div>
                              {ex.gps && (
                                <div className="text-[10px] text-emerald-300 font-mono-tabular flex items-center gap-1 whitespace-nowrap">
                                  <MapPin className="w-2.5 h-2.5 shrink-0" />
                                  <span>{ex.gps.formatted}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {isWs ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectWorkspaceDoc(rec.id);
                                    onClose();
                                  }}
                                  className="px-2 py-1 rounded bg-[#232731] hover:bg-blue-600 text-[11px] text-[#E4E7EC] hover:text-white whitespace-nowrap transition-colors"
                                >
                                  查看编辑
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#687082]">
                                  目录扫描
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
