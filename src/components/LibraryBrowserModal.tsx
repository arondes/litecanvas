import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderOpen,
  FolderSearch,
  Search,
  Star,
  X,
} from 'lucide-react';
import { COLOR_LABEL_META } from '../engine/contactSheet';
import {
  findLargestEmbeddedJpegInFile,
  isRawFileName,
  scanImageFileExifOnly,
} from '../utils/exif';
import { createSmallThumbnailDataUrl } from '../utils/storage';
import type {
  ColorLabel,
  CullFlag,
  PhotoCatalogEntry,
  PhotoRating,
} from '../types/editor';

interface LibraryBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  catalogEntries: PhotoCatalogEntry[];
  onOpenPhoto: (entry: PhotoCatalogEntry, sourceFile?: File) => void;
  onUpdatePhotoMetadata?: (
    id: string,
    updates: {
      rating?: PhotoRating;
      cullFlag?: CullFlag;
      colorLabel?: ColorLabel;
    }
  ) => void;
  onAddScannedEntries?: (entries: PhotoCatalogEntry[]) => void;
}

type SmartCollection =
  | 'all'
  | 'raw'
  | 'picks'
  | 'five_star'
  | 'high_iso'
  | 'unrated';
type SortKey = 'recent' | 'name' | 'rating' | 'iso';

const COLOR_ORDER: ColorLabel[] = [
  'red',
  'yellow',
  'green',
  'blue',
  'purple',
  'none',
];

const SUPPORTED_EXT_RE =
  /\.(jpe?g|png|webp|bmp|tiff?|gif|nef|arw|cr2|cr3|raf|dng|orf|rw2|pef)$/i;

function isRawEntry(entry: PhotoCatalogEntry): boolean {
  const fmt = (entry.exif.fileFormat || '').toLowerCase();
  const title = (entry.title || entry.exif.fileName || '').toLowerCase();
  return (
    fmt.includes('raw') ||
    fmt.includes('nef') ||
    fmt.includes('arw') ||
    fmt.includes('dng') ||
    fmt.includes('cr2') ||
    fmt.includes('cr3') ||
    fmt.includes('raf') ||
    isRawFileName(title)
  );
}

function getEntryFolder(entry: PhotoCatalogEntry): string {
  if (entry.folderPath && entry.folderPath.trim()) {
    return entry.folderPath.trim();
  }
  if (entry.sourceType === 'workspace') {
    return '当前工作区';
  }
  return entry.exif.fileFormat || '本地照片库';
}

export const LibraryBrowserModal: React.FC<LibraryBrowserModalProps> = ({
  isOpen,
  onClose,
  catalogEntries,
  onOpenPhoto,
  onUpdatePhotoMetadata,
  onAddScannedEntries,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [collection, setCollection] = useState<SmartCollection>('all');
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [minRatingFilter, setMinRatingFilter] = useState<0 | 3 | 4 | 5>(0);
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanSummary, setScanSummary] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const scannedFilesRef = useRef<Map<string, File>>(new Map());

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const collectionCounts = useMemo(() => {
    return {
      all: catalogEntries.length,
      raw: catalogEntries.filter(isRawEntry).length,
      picks: catalogEntries.filter((e) => e.cullFlag === 'pick').length,
      five_star: catalogEntries.filter((e) => (e.rating ?? 0) === 5).length,
      high_iso: catalogEntries.filter((e) => (e.exif.iso ?? 0) > 1600).length,
      unrated: catalogEntries.filter((e) => (e.rating ?? 0) === 0).length,
    };
  }, [catalogEntries]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of catalogEntries) {
      const folder = getEntryFolder(entry);
      map.set(folder, (map.get(folder) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([folder, count]) => ({
      folder,
      count,
    }));
  }, [catalogEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = catalogEntries.filter((entry) => {
      const exif = entry.exif;
      const title = (entry.title || exif.fileName || '').toLowerCase();
      const folder = getEntryFolder(entry);

      if (
        q &&
        !title.includes(q) &&
        !(exif.cameraModel || '').toLowerCase().includes(q) &&
        !(exif.lensModel || '').toLowerCase().includes(q) &&
        !folder.toLowerCase().includes(q)
      ) {
        return false;
      }

      if (selectedFolder !== 'all' && folder !== selectedFolder) {
        return false;
      }

      if ((entry.rating ?? 0) < minRatingFilter) {
        return false;
      }

      if (colorFilter !== 'all' && (entry.colorLabel ?? 'none') !== colorFilter) {
        return false;
      }

      if (collection === 'raw' && !isRawEntry(entry)) return false;
      if (collection === 'picks' && entry.cullFlag !== 'pick') return false;
      if (collection === 'five_star' && (entry.rating ?? 0) !== 5) return false;
      if (collection === 'high_iso' && (exif.iso ?? 0) <= 1600) return false;
      if (collection === 'unrated' && (entry.rating ?? 0) > 0) return false;

      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name') {
        return (a.title || '').localeCompare(b.title || '', 'zh-CN');
      }
      if (sortBy === 'rating') {
        return (b.rating ?? 0) - (a.rating ?? 0) || b.scannedAt - a.scannedAt;
      }
      if (sortBy === 'iso') {
        return (b.exif.iso ?? 0) - (a.exif.iso ?? 0) || b.scannedAt - a.scannedAt;
      }
      return b.scannedAt - a.scannedAt;
    });
  }, [
    catalogEntries,
    searchQuery,
    selectedFolder,
    minRatingFilter,
    colorFilter,
    collection,
    sortBy,
  ]);

  const selectedEntry = useMemo(
    () =>
      filteredEntries.find((e) => e.id === selectedPhotoId) ??
      catalogEntries.find((e) => e.id === selectedPhotoId) ??
      filteredEntries[0] ??
      null,
    [filteredEntries, catalogEntries, selectedPhotoId]
  );

  const handleScanFolderPicked = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = Array.from(e.target.files ?? []).filter((f) =>
      SUPPORTED_EXT_RE.test(f.name)
    );
    e.target.value = '';
    if (fileList.length === 0) return;

    setIsScanning(true);
    setScanSummary(`正在扫描 ${fileList.length} 个文件 EXIF 与缩略图...`);
    try {
      const scannedEntries: PhotoCatalogEntry[] = [];
      for (const file of fileList.slice(0, 120)) {
        const rel = (file as File & { webkitRelativePath?: string })
          .webkitRelativePath;
        const folderPath =
          rel && rel.includes('/')
            ? rel.split('/').slice(0, -1).join('/')
            : '本地扫描目录';
        const id = `scan_${folderPath}_${file.name}_${file.size}`;
        scannedFilesRef.current.set(id, file);

        const exif = await scanImageFileExifOnly(file);
        let thumb = '';
        try {
          if (isRawFileName(file.name)) {
            const embedded = await findLargestEmbeddedJpegInFile(file, {
              maxScanBytes: 16 * 1024 * 1024,
            });
            if (embedded) {
              const objUrl = URL.createObjectURL(embedded.blob);
              try {
                thumb = await createSmallThumbnailDataUrl(objUrl, 220);
                if (!exif.width) exif.width = embedded.width;
                if (!exif.height) exif.height = embedded.height;
              } finally {
                URL.revokeObjectURL(objUrl);
              }
            }
          } else if (file.size <= 36 * 1024 * 1024) {
            const objUrl = URL.createObjectURL(file);
            try {
              thumb = await createSmallThumbnailDataUrl(objUrl, 220);
            } finally {
              URL.revokeObjectURL(objUrl);
            }
          }
        } catch {
          thumb = '';
        }

        scannedEntries.push({
          id,
          title: file.name,
          sourceType: 'scanned',
          scannedAt: Date.now(),
          folderPath,
          exif,
          ...(thumb ? { thumbnailSrc: thumb } : {}),
        });
      }

      if (scannedEntries.length > 0 && onAddScannedEntries) {
        onAddScannedEntries(scannedEntries);
        setSelectedFolder(getEntryFolder(scannedEntries[0]));
        setCollection('all');
        setScanSummary(`已索引 ${scannedEntries.length} 张照片到写真目录`);
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleOpenEntry = (entry: PhotoCatalogEntry) => {
    const file = scannedFilesRef.current.get(entry.id);
    onOpenPhoto(entry, file);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="DAM Lite 照片库与智能收藏夹"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        accept="image/*,.nef,.arw,.cr2,.cr3,.raf,.dng,.orf,.rw2,.pef"
        className="hidden"
        onChange={handleScanFolderPicked}
      />

      <div className="flex flex-col w-full max-w-6xl h-[86vh] bg-[#16181D] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden text-neutral-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#121419] border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-sm font-semibold text-white">
              DAM Lite · 照片库与智能收藏夹
            </span>
            <span className="px-2 py-0.5 bg-[#20242D] text-[#A0A8B5] text-[11px] font-mono-tabular rounded">
              显示 {filteredEntries.length} / {catalogEntries.length} 张
            </span>
            {scanSummary && (
              <span className="text-[11px] text-emerald-300 truncate">
                {scanSummary}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onAddScannedEntries && (
              <button
                type="button"
                disabled={isScanning}
                onClick={() => folderInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-xs font-medium text-blue-200 flex items-center gap-1.5 disabled:opacity-50"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>{isScanning ? '扫描中...' : '扫描本地文件夹'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭照片库"
              className="px-3 py-1.5 bg-[#23262F] hover:bg-[#2E323D] text-neutral-200 rounded-lg text-xs transition flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              <span>关闭 (Esc)</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left Sidebar: Collections & Folders */}
          <div className="w-60 bg-[#121418] border-r border-white/[0.08] p-3.5 flex flex-col gap-5 overflow-y-auto studio-scroll shrink-0">
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-[#7E8796] uppercase tracking-wider mb-1.5 px-2">
                智能收藏夹
              </div>
              {(
                [
                  { id: 'all', label: '全部照片', count: collectionCounts.all },
                  { id: 'raw', label: 'RAW 传感器底片', count: collectionCounts.raw },
                  { id: 'picks', label: '★ 旗标精选 (Pick)', count: collectionCounts.picks },
                  { id: 'five_star', label: '★★★★★ 五星大片', count: collectionCounts.five_star },
                  { id: 'high_iso', label: '高感光度 (ISO > 1600)', count: collectionCounts.high_iso },
                  { id: 'unrated', label: '待处理 / 未评分', count: collectionCounts.unrated },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCollection(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition text-left ${
                    collection === item.id
                      ? 'bg-blue-600 text-white font-medium'
                      : 'hover:bg-white/[0.06] text-[#C8CDD6]'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  <span
                    className={`text-[10px] font-mono-tabular shrink-0 ${
                      collection === item.id ? 'text-blue-100' : 'text-[#7E8796]'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-[#7E8796] uppercase tracking-wider mb-1.5 px-2">
                物理文件夹 / 来源
              </div>
              <button
                type="button"
                onClick={() => setSelectedFolder('all')}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition ${
                  selectedFolder === 'all'
                    ? 'bg-[#252934] text-white font-medium'
                    : 'hover:bg-white/[0.05] text-[#A0A8B5]'
                }`}
              >
                <span>全部目录</span>
                <span className="text-[10px] font-mono-tabular text-[#7E8796]">
                  {catalogEntries.length}
                </span>
              </button>
              {folderCounts.map(({ folder, count }) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(folder)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition ${
                    selectedFolder === folder
                      ? 'bg-[#252934] text-white font-medium'
                      : 'hover:bg-white/[0.05] text-[#A0A8B5]'
                  }`}
                >
                  <span className="truncate flex items-center gap-1.5">
                    <FolderOpen className="w-3 h-3 shrink-0 text-amber-300/80" />
                    <span className="truncate">{folder}</span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-[#7E8796] shrink-0">
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Main Grid + Bottom Inspector Strip */}
          <div className="flex-1 flex flex-col bg-[#16181D] min-w-0 overflow-hidden">
            {/* Search & Filter Toolbar */}
            <div className="flex flex-wrap items-center justify-between px-4 py-2.5 bg-[#191C22] border-b border-white/[0.08] gap-2.5 shrink-0">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#7E8796] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  aria-label="搜索照片文件名或相机参数"
                  placeholder="搜索文件名、相机、镜头、目录..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-[#111317] border border-white/[0.1] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <select
                  aria-label="照片库按星级过滤"
                  value={minRatingFilter}
                  onChange={(e) =>
                    setMinRatingFilter(Number(e.target.value) as 0 | 3 | 4 | 5)
                  }
                  className="bg-[#111317] border border-white/[0.1] rounded-lg px-2 py-1 text-xs text-[#D0D5DD]"
                >
                  <option value={0}>全部星级</option>
                  <option value={3}>3★ 及以上</option>
                  <option value={4}>4★ 及以上</option>
                  <option value={5}>仅 5★</option>
                </select>

                <select
                  aria-label="照片库按颜色标签过滤"
                  value={colorFilter}
                  onChange={(e) =>
                    setColorFilter(e.target.value as ColorLabel | 'all')
                  }
                  className="bg-[#111317] border border-white/[0.1] rounded-lg px-2 py-1 text-xs text-[#D0D5DD]"
                >
                  <option value="all">全部色标</option>
                  <option value="red">红标</option>
                  <option value="yellow">黄标</option>
                  <option value="green">绿标</option>
                  <option value="blue">蓝标</option>
                  <option value="purple">紫标</option>
                </select>

                <select
                  aria-label="照片库排序方式"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="bg-[#111317] border border-white/[0.1] rounded-lg px-2 py-1 text-xs text-[#D0D5DD]"
                >
                  <option value="recent">按时间倒序</option>
                  <option value="name">按文件名</option>
                  <option value="rating">按星级高低</option>
                  <option value="iso">按 ISO 高低</option>
                </select>
              </div>
            </div>

            {/* Photo Grid */}
            <div className="flex-1 p-4 overflow-y-auto studio-scroll grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 content-start">
              {filteredEntries.length === 0 ? (
                <div className="col-span-full py-20 text-center text-xs text-[#7E8796]">
                  当前筛选条件下暂无匹配照片，可点击右上角「扫描本地文件夹」导入目录。
                </div>
              ) : (
                filteredEntries.map((entry) => {
                  const isSelected = selectedEntry?.id === entry.id;
                  const exif = entry.exif;
                  const thumbSrc = entry.thumbnailSrc || entry.dataUrl || '';
                  const colorLabel = entry.colorLabel ?? 'none';
                  const colorHex = COLOR_LABEL_META[colorLabel].hex;

                  return (
                    <div
                      key={entry.id}
                      data-testid="dam-photo-card"
                      className={`group flex flex-col bg-[#121418] border rounded-xl overflow-hidden transition ${
                        isSelected
                          ? 'border-blue-500 ring-2 ring-blue-500/30'
                          : 'border-white/[0.08] hover:border-white/20'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedPhotoId(entry.id)}
                        onDoubleClick={() => handleOpenEntry(entry)}
                        aria-pressed={isSelected}
                        aria-label={`选择照片 ${entry.title}`}
                        className="aspect-[4/3] bg-[#0B0C0F] relative overflow-hidden flex items-center justify-center w-full text-left"
                      >
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={entry.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                          />
                        ) : (
                          <div className="text-[11px] font-mono-tabular text-[#687082]">
                            {exif.fileFormat || 'IMG'}
                          </div>
                        )}

                        {entry.cullFlag === 'pick' && (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 bg-emerald-600/90 text-white text-[10px] font-semibold rounded shadow">
                            ★ 精选
                          </span>
                        )}
                        {entry.cullFlag === 'reject' && (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 bg-rose-600/90 text-white text-[10px] font-semibold rounded shadow">
                            × 拒绝
                          </span>
                        )}

                        {colorLabel !== 'none' && (
                          <span
                            title={COLOR_LABEL_META[colorLabel].label}
                            className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full border border-white/80 shadow"
                            style={{ backgroundColor: colorHex }}
                          />
                        )}
                      </button>

                      <div className="p-2.5 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-xs font-medium text-white truncate"
                            title={entry.title}
                          >
                            {entry.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenEntry(entry)}
                            className="px-1.5 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600 text-[10px] text-blue-200 hover:text-white shrink-0 transition-colors"
                          >
                            打开
                          </button>
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-[#8E96A4]">
                          <span className="truncate">
                            {exif.cameraModel || exif.fileFormat || 'RAW'}
                          </span>
                          <span className="font-mono-tabular shrink-0">
                            {exif.width && exif.height
                              ? `${exif.width}×${exif.height}`
                              : ''}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-[#7E8796] pt-1 border-t border-white/[0.06]">
                          <span className="font-mono-tabular truncate">
                            {exif.iso ? `ISO ${exif.iso}` : exif.fileFormat || '-'}
                            {exif.aperture ? ` · ${exif.aperture}` : ''}
                          </span>
                          <div
                            className="flex items-center shrink-0"
                            role="group"
                            aria-label={`${entry.title} 快捷评分`}
                          >
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                disabled={!onUpdatePhotoMetadata}
                                onClick={() =>
                                  onUpdatePhotoMetadata?.(entry.id, {
                                    rating: (entry.rating === star
                                      ? 0
                                      : star) as PhotoRating,
                                  })
                                }
                                aria-label={`为 ${entry.title} 评 ${star} 星`}
                                className="p-0.5 hover:scale-110 transition-transform"
                              >
                                <Star
                                  className={`w-2.5 h-2.5 ${
                                    star <= (entry.rating ?? 0)
                                      ? 'fill-amber-400 text-amber-400'
                                      : 'text-[#525866] hover:text-[#9BA3B0]'
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Selected Photo Action Strip */}
            {selectedEntry && (
              <div className="px-4 py-2.5 bg-[#121419] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xs font-medium text-white truncate max-w-[220px]">
                    {selectedEntry.title}
                  </span>
                  <span className="text-[11px] font-mono-tabular text-[#8E96A4] truncate">
                    {selectedEntry.exif.cameraModel || selectedEntry.exif.fileFormat}
                    {selectedEntry.exif.focalLength
                      ? ` · ${selectedEntry.exif.focalLength}`
                      : ''}
                    {selectedEntry.exif.shutterSpeed
                      ? ` · ${selectedEntry.exif.shutterSpeed}`
                      : ''}
                  </span>
                </div>

                {onUpdatePhotoMetadata && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <div
                      className="flex items-center gap-0.5 bg-[#1B1E25] border border-white/[0.08] rounded-lg px-2 py-1"
                      role="group"
                      aria-label="当前选中照片星级"
                    >
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() =>
                            onUpdatePhotoMetadata(selectedEntry.id, {
                              rating: (selectedEntry.rating === star
                                ? 0
                                : star) as PhotoRating,
                            })
                          }
                          aria-label={`设置当前照片为 ${star} 星`}
                          className="p-0.5"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              star <= (selectedEntry.rating ?? 0)
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-[#5D6475] hover:text-amber-300'
                            }`}
                          />
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePhotoMetadata(selectedEntry.id, {
                          cullFlag:
                            selectedEntry.cullFlag === 'pick'
                              ? 'unflagged'
                              : 'pick',
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border flex items-center gap-1 ${
                        selectedEntry.cullFlag === 'pick'
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-[#1B1E25] border-white/[0.08] text-[#D0D5DD] hover:border-white/25'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>精选</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePhotoMetadata(selectedEntry.id, {
                          cullFlag:
                            selectedEntry.cullFlag === 'reject'
                              ? 'unflagged'
                              : 'reject',
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border flex items-center gap-1 ${
                        selectedEntry.cullFlag === 'reject'
                          ? 'bg-rose-600 border-rose-500 text-white'
                          : 'bg-[#1B1E25] border-white/[0.08] text-[#D0D5DD] hover:border-white/25'
                      }`}
                    >
                      <X className="w-3 h-3" />
                      <span>拒绝</span>
                    </button>

                    <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1B1E25] border border-white/[0.08]">
                      {COLOR_ORDER.map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() =>
                            onUpdatePhotoMetadata(selectedEntry.id, {
                              colorLabel: col,
                            })
                          }
                          aria-label={`标记色标 ${COLOR_LABEL_META[col].label}`}
                          title={COLOR_LABEL_META[col].label}
                          className={`w-3.5 h-3.5 rounded-full border ${
                            (selectedEntry.colorLabel ?? 'none') === col
                              ? 'ring-2 ring-white scale-110'
                              : 'border-white/35'
                          }`}
                          style={
                            col !== 'none'
                              ? { backgroundColor: COLOR_LABEL_META[col].hex }
                              : undefined
                          }
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenEntry(selectedEntry)}
                      className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
                    >
                      载入编辑器
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
