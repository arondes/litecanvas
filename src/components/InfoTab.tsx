import React from 'react';
import { Camera } from 'lucide-react';
import type { AssetRecord } from '../types/editor';

interface InfoTabProps {
  asset: AssetRecord | null;
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const InfoTab: React.FC<InfoTabProps> = ({ asset }) => {
  if (!asset) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        当前画布为空白项目，导入或打开照片后可查看完整的 EXIF 拍摄信息与文件参数。
      </div>
    );
  }

  const exif = asset.exif;
  const rows: Array<{ label: string; value: string }> = [
    { label: '文件名称', value: exif?.fileName || asset.name },
    { label: '文件格式', value: exif?.fileFormat || 'JPEG / 位图' },
    {
      label: '分辨率',
      value: `${exif?.width ?? asset.naturalWidth} × ${exif?.height ?? asset.naturalHeight} px`,
    },
    { label: '文件大小', value: formatFileSize(exif?.fileSizeBytes) },
    { label: '位深', value: `${exif?.bitDepth ?? 8}-bit` },
    { label: '色彩配置', value: exif?.colorProfile || 'sRGB IEC61966-2.1' },
    {
      label: '相机型号',
      value: [exif?.cameraMake, exif?.cameraModel].filter(Boolean).join(' ') || '未记录',
    },
    { label: '镜头型号', value: exif?.lensModel || '未记录' },
    { label: '拍摄时间', value: exif?.dateTimeOriginal || '未记录' },
    { label: 'ISO', value: exif?.iso ? `ISO ${exif.iso}` : '—' },
    { label: '光圈', value: exif?.aperture || '—' },
    { label: '快门速度', value: exif?.shutterSpeed || '—' },
    { label: '焦距', value: exif?.focalLength || '—' },
    { label: '曝光补偿', value: exif?.exposureBias || '—' },
  ];

  return (
    <div className="flex flex-col h-full">
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center gap-2 shrink-0">
        <Camera className="w-3.5 h-3.5 text-blue-400" />
        <span className="text-xs font-semibold text-[#E4E7EC]">
          照片与 EXIF 参数信息
        </span>
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll px-3.5 py-2 divide-y divide-white/[0.06]">
        {rows.map((row) => (
          <div
            key={row.label}
            className="py-2 flex items-center justify-between gap-3 text-xs"
          >
            <span className="text-[#8E96A4] shrink-0">{row.label}</span>
            <span className="text-[#E4E7EC] font-mono-tabular text-right truncate">
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
