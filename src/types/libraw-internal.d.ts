declare module 'libraw-wasm-nothread/dist/libraw.js' {
  import type {
    LibRawMetadata,
    LibRawSettings,
    RawImageData,
    RawSensorData,
    ThumbnailImageData,
  } from 'libraw-wasm-nothread';

  export interface LibRawWasmInstance {
    open(bytes: Uint8Array, settings?: LibRawSettings): boolean | void;
    metadata(fullOutput?: boolean): LibRawMetadata;
    imageData(): RawImageData;
    rawImageData(): RawSensorData;
    thumbnailData(): ThumbnailImageData;
    delete(): void;
  }

  export interface LibRawWasmModule {
    LibRaw: new () => LibRawWasmInstance;
  }

  export interface InitLibRawOptions {
    locateFile?: (path: string, prefix: string) => string;
    instantiateWasm?: (
      imports: WebAssembly.Imports,
      receiveInstance: (instance: WebAssembly.Instance) => void
    ) => WebAssembly.Exports;
  }

  export default function initLibRaw(options?: InitLibRawOptions): Promise<LibRawWasmModule>;
}

declare module 'libraw-wasm-nothread/dist/libraw.wasm?url' {
  const wasmUrl: string;
  export default wasmUrl;
}
