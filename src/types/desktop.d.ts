export interface LiteCanvasDesktopBridge {
  isElectron: boolean;
  platform?: string;
  pickDirectory: () => Promise<string | null>;
  writeFile: (
    dirPath: string,
    fileName: string,
    data: Uint8Array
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
  pickFilesDialog?: (options?: unknown) => Promise<string[] | null>;
  readImageFileFromPath?: (filePath: string) => Promise<{
    dataUrl: string;
    width: number;
    height: number;
    name: string;
    exif: any;
  } | null>;
  decodeRaw?: (filePath: string) => Promise<{
    dataUrl: string;
    width: number;
    height: number;
    exif: any;
  } | null>;
}

declare global {
  interface Window {
    litecanvasDesktop?: LiteCanvasDesktopBridge;
  }
}

export {};
