import type { AssetRecord, ProjectState } from '../types/editor';
import type { ParsedLcpBundle } from './adjustments';

export const LCP_ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;
const LCP_ASSET_PREFIX = 'lcp-asset://';

export interface LcpZipEntryInput {
  name: string;
  data: Uint8Array;
}

export interface DecodedLcpPackage {
  rawJson: string;
  assets: Map<string, Uint8Array>;
  isZipContainer: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isZipContainerBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === LCP_ZIP_MAGIC[0] &&
    bytes[1] === LCP_ZIP_MAGIC[1] &&
    bytes[2] === LCP_ZIP_MAGIC[2] &&
    bytes[3] === LCP_ZIP_MAGIC[3]
  );
}

/**
 * Pure TypeScript ZIP Store (method=0) archive writer with CRC32 checksums.
 * Supports arbitrary binary sizes with zero external ZIP dependencies.
 */
export function buildZipStoreArchive(entries: LcpZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localRecords: Array<{
    nameBytes: Uint8Array;
    data: Uint8Array;
    crc32: number;
    offset: number;
  }> = [];

  let offset = 0;
  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = encoder.encode(cleanName);
    const crc32 = computeCrc32(entry.data);
    localRecords.push({
      nameBytes,
      data: entry.data,
      crc32,
      offset,
    });
    offset += 30 + nameBytes.length + entry.data.length;
  }

  let centralDirSize = 0;
  for (const rec of localRecords) {
    centralDirSize += 46 + rec.nameBytes.length;
  }

  const totalSize = offset + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const rec of localRecords) {
    // Local file header signature (0x04034b50)
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true); // version needed
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true); // store (no compression)
    view.setUint16(pos + 10, 0, true); // mod time
    view.setUint16(pos + 12, 0x5421, true); // mod date
    view.setUint32(pos + 14, rec.crc32, true);
    view.setUint32(pos + 18, rec.data.length, true);
    view.setUint32(pos + 22, rec.data.length, true);
    view.setUint16(pos + 26, rec.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // extra length
    out.set(rec.nameBytes, pos + 30);
    pos += 30 + rec.nameBytes.length;
    out.set(rec.data, pos);
    pos += rec.data.length;
  }

  const centralDirOffset = pos;
  for (const rec of localRecords) {
    // Central directory header signature (0x02014b50)
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true); // version made by
    view.setUint16(pos + 6, 20, true); // version needed
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 10, 0, true); // store
    view.setUint16(pos + 12, 0, true);
    view.setUint16(pos + 14, 0x5421, true);
    view.setUint32(pos + 16, rec.crc32, true);
    view.setUint32(pos + 20, rec.data.length, true);
    view.setUint32(pos + 24, rec.data.length, true);
    view.setUint16(pos + 28, rec.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true); // extra length
    view.setUint16(pos + 32, 0, true); // comment length
    view.setUint16(pos + 34, 0, true); // disk start
    view.setUint16(pos + 36, 0, true); // internal attrs
    view.setUint32(pos + 38, 0, true); // external attrs
    view.setUint32(pos + 42, rec.offset, true);
    out.set(rec.nameBytes, pos + 46);
    pos += 46 + rec.nameBytes.length;
  }

  // End of central directory record (0x06054b50)
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, localRecords.length, true);
  view.setUint16(pos + 10, localRecords.length, true);
  view.setUint32(pos + 12, centralDirSize, true);
  view.setUint32(pos + 16, centralDirOffset, true);
  view.setUint16(pos + 20, 0, true);

  return out;
}

export function extractZipStoreArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  if (!isZipContainerBytes(bytes)) {
    throw new Error('无效的 ZIP .lcp 容器文件头');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const files = new Map<string, Uint8Array>();

  // Scan from end for End of Central Directory (EOCD 0x06054b50)
  let eocdPos = -1;
  const minScan = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minScan; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('.lcp ZIP 目录表损坏');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('.lcp ZIP 中央目录条目损坏');
    }
    const method = view.getUint16(pos + 10, true);
    if (method !== 0) {
      throw new Error(`不支持的 .lcp ZIP 压缩方法: ${method}`);
    }
    const expectedCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (
      localOffset + 30 > bytes.length ||
      view.getUint32(localOffset, true) !== 0x04034b50
    ) {
      throw new Error(`.lcp ZIP 本地文件头损坏: ${name}`);
    }
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      throw new Error(`.lcp ZIP 条目越界: ${name}`);
    }
    const data = bytes.slice(dataStart, dataEnd);
    const actualCrc = computeCrc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`.lcp ZIP CRC32 校验失败: ${name}`);
    }
    files.set(name, data);
  }

  return files;
}

export function extFromMimeType(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('tiff')) return 'tif';
  if (lower.includes('bmp')) return 'bmp';
  return 'png';
}

export function mimeTypeFromAssetName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/png';
}

export type BinaryAssetResolver = (
  asset: AssetRecord
) => Promise<{ bytes: Uint8Array; ext: string } | null>;

/**
 * Rewrites non-JSON-safe runtime asset URIs (`blob:`, `litecanvas-bitmap://`) into
 * `lcp-asset://assets/<id>.<ext>` references while collecting binary payloads for
 * ZIP `.lcp` packaging. Leaves small `data:` / bundled sample URLs inline.
 */
export async function externalizeProjectAssetsForZip(
  state: ProjectState,
  resolveBinary: BinaryAssetResolver,
  collected: Map<string, Uint8Array>
): Promise<{ state: ProjectState; unresolvedNames: string[] }> {
  const unresolvedNames: string[] = [];
  let changed = false;
  const nextAssets: Record<string, AssetRecord> = { ...state.assets };

  for (const [id, asset] of Object.entries(state.assets || {})) {
    if (!asset || typeof asset.src !== 'string') continue;
    const src = asset.src;
    if (
      !src.startsWith('blob:') &&
      !src.startsWith('litecanvas-bitmap://')
    ) {
      continue;
    }

    if (src.startsWith(LCP_ASSET_PREFIX)) continue;

    try {
      const resolved = await resolveBinary(asset);
      if (resolved && resolved.bytes.byteLength > 0) {
        const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
        const entryPath = `assets/${safeId}.${resolved.ext || 'png'}`;
        collected.set(entryPath, resolved.bytes);
        nextAssets[id] = {
          ...asset,
          src: `${LCP_ASSET_PREFIX}${entryPath}`,
        };
        changed = true;
      } else {
        unresolvedNames.push(asset.name || id);
      }
    } catch {
      unresolvedNames.push(asset.name || id);
    }
  }

  return {
    state: changed ? { ...state, assets: nextAssets } : state,
    unresolvedNames,
  };
}

export function encodeZipLcpContainer(
  projectJson: string,
  assetEntries: Map<string, Uint8Array>
): Uint8Array {
  const encoder = new TextEncoder();
  const entries: LcpZipEntryInput[] = [
    {
      name: 'manifest.json',
      data: encoder.encode(
        JSON.stringify(
          {
            version: 2,
            format: 'litecanvas-lcp-zip',
            createdAt: Date.now(),
            assetCount: assetEntries.size,
          },
          null,
          2
        )
      ),
    },
    {
      name: 'project.json',
      data: encoder.encode(projectJson),
    },
  ];

  for (const [entryPath, data] of assetEntries.entries()) {
    entries.push({ name: entryPath, data });
  }

  return buildZipStoreArchive(entries);
}

export function decodeLcpPackageBytes(bytes: Uint8Array): DecodedLcpPackage {
  if (isZipContainerBytes(bytes)) {
    const files = extractZipStoreArchive(bytes);
    const projectBytes = files.get('project.json');
    if (!projectBytes) {
      throw new Error('.lcp ZIP 包缺少 project.json');
    }
    const rawJson = new TextDecoder('utf-8').decode(projectBytes);
    const assetMap = new Map<string, Uint8Array>();
    for (const [k, v] of files.entries()) {
      if (k.startsWith('assets/')) {
        assetMap.set(`${LCP_ASSET_PREFIX}${k}`, v);
      }
    }
    return {
      rawJson,
      assets: assetMap,
      isZipContainer: true,
    };
  }

  return {
    rawJson: new TextDecoder('utf-8').decode(bytes),
    assets: new Map(),
    isZipContainer: false,
  };
}

/**
 * Replaces `lcp-asset://assets/...` URIs inside a parsed `.lcp` bundle with live runtime URLs
 * (`blob:` URLs in browser/Electron, or custom converter for tests).
 */
export function rehydrateLcpAssetUris(
  bundle: ParsedLcpBundle,
  assetBytesMap: Map<string, Uint8Array>,
  bytesToUrl: (entryUri: string, data: Uint8Array, mime: string) => string
): ParsedLcpBundle {
  if (assetBytesMap.size === 0) return bundle;
  const urlCache = new Map<string, string>();

  const rewriteAssets = (assets: Record<string, AssetRecord>) => {
    const next: Record<string, AssetRecord> = { ...assets };
    for (const [id, asset] of Object.entries(assets || {})) {
      if (!asset || typeof asset.src !== 'string') continue;
      if (!asset.src.startsWith(LCP_ASSET_PREFIX)) continue;
      let liveUrl = urlCache.get(asset.src);
      if (!liveUrl) {
        const raw = assetBytesMap.get(asset.src);
        if (!raw) continue;
        liveUrl = bytesToUrl(asset.src, raw, mimeTypeFromAssetName(asset.src));
        urlCache.set(asset.src, liveUrl);
      }
      next[id] = { ...asset, src: liveUrl };
    }
    return next;
  };

  if (bundle.kind === 'workspace' && bundle.docs) {
    return {
      ...bundle,
      docs: bundle.docs.map((doc) => ({
        ...doc,
        state: {
          ...doc.state,
          assets: rewriteAssets(doc.state.assets),
        },
      })),
    };
  }

  return {
    ...bundle,
    state: {
      ...bundle.state,
      assets: rewriteAssets(bundle.state.assets),
    },
  };
}
