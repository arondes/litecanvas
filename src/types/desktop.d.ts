export type DesktopRawDecodeEngine =
  | 'libraw-native'
  | 'dcraw-emu'
  | 'libraw'
  | 'dcraw'
  | 'embedded-preview';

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
    callback: (payload: { fileName: string; content: string }) => void
  ) => () => void;
  getFilePath?: (file: unknown) => string | null;
  authorizeDroppedFile?: (file: unknown) => Promise<string | null>;
  pickFilesDialog?: (options?: {
    title?: string;
    multiple?: boolean;
    filterMode?: 'all' | 'raw' | 'image';
  }) => Promise<string[] | null>;
  readImageFileFromPath?: (filePath: string) => Promise<{
    kind?: 'rgba' | 'jpeg';
    rgba?: Uint8Array;
    dataUrl: string;
    width: number;
    height: number;
    name: string;
    decodeEngine?: DesktopRawDecodeEngine;
    warning?: string;
    exif: any;
  } | null>;
  decodeRaw?: (filePath: string) => Promise<{
    kind?: 'rgba' | 'jpeg';
    rgba?: Uint8Array;
    dataUrl: string;
    width: number;
    height: number;
    decodeEngine?: DesktopRawDecodeEngine;
    warning?: string;
    exif: any;
  } | null>;
}

declare global {
  interface Window {
    litecanvasDesktop?: LiteCanvasDesktopBridge;
  }
}

export {};
