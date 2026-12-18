export type DesktopRawDecodeEngine =
  | 'libraw-native'
  | 'dcraw-emu'
  | 'libraw'
  | 'dcraw'
  | 'embedded-preview';

export type DesktopRawStage = 'embedded-preview' | 'working-proxy' | 'full';

export interface DesktopGpuInfoSnapshot {
  hardwareAcceleration: boolean;
  featureStatus: Record<string, string>;
  gpuDevices: Array<{
    vendorId?: number;
    deviceId?: number;
    active?: boolean;
    driverVendor?: string;
    driverVersion?: string;
  }>;
  updatedAt: number;
}

export interface LiteCanvasDesktopBridge {
  isElectron: boolean;
  platform?: string;
  pickDirectory: () => Promise<string | null>;
  writeFile: (
    dirPath: string,
    fileName: string,
    data: Uint8Array,
    options?: { deduplicate?: boolean }
  ) => Promise<{ filePath: string }>;
  saveFileDialog: (options: {
    defaultName: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    data: Uint8Array;
  }) => Promise<{ canceled: boolean; filePath?: string }>;
  onOpenLcpFile?: (
    callback: (payload: { fileName: string; content: string; bytes?: Uint8Array }) => void
  ) => () => void;
  onOpenMediaFile?: (callback: (payload: { filePath: string }) => void) => () => void;
  onOpenUnsupportedFile?: (callback: (payload: { fileName: string }) => void) => () => void;
  onRequestCloseConfirm?: (callback: () => void) => () => void;
  confirmCloseWindow?: () => Promise<boolean>;
  cancelCloseWindow?: () => Promise<boolean>;
  setWindowTitle?: (title: string) => Promise<boolean>;
  toggleFullscreen?: () => Promise<boolean>;
  getFilePath?: (file: unknown) => string | null;
  authorizeDroppedFile?: (file: unknown) => Promise<string | null>;
  pickFilesDialog?: (options?: {
    title?: string;
    multiple?: boolean;
    filterMode?: 'all' | 'raw' | 'image';
  }) => Promise<string[] | null>;
  extractRawPreview?: (filePath: string) => Promise<{
    dataUrl: string;
    width: number;
    height: number;
    rawStage?: DesktopRawStage;
    exif?: any;
    warning?: string;
  } | null>;
  readImageFileFromPath?: (
    filePath: string,
    options?: { halfSize?: boolean; autoBright?: boolean }
  ) => Promise<{
    kind?: 'rgba' | 'jpeg';
    rgba?: Uint8Array;
    dataUrl: string;
    width: number;
    height: number;
    name: string;
    decodeEngine?: DesktopRawDecodeEngine;
    rawStage?: DesktopRawStage;
    warning?: string;
    exif: any;
  } | null>;
  decodeRaw?: (
    filePath: string,
    options?: { halfSize?: boolean; autoBright?: boolean }
  ) => Promise<{
    kind?: 'rgba' | 'jpeg';
    rgba?: Uint8Array;
    dataUrl: string;
    width: number;
    height: number;
    decodeEngine?: DesktopRawDecodeEngine;
    rawStage?: DesktopRawStage;
    warning?: string;
    exif: any;
  } | null>;
  getGpuInfo?: () => Promise<DesktopGpuInfoSnapshot | null>;
}

declare global {
  interface Window {
    litecanvasDesktop?: LiteCanvasDesktopBridge;
  }
}

export {};

