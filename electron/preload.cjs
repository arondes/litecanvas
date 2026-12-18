const { contextBridge, ipcRenderer, webUtils } = require('electron');

function bytesToBlobUrl(bytes, mime) {
  if (!bytes) return '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const blob = new Blob([view], { type: mime || 'image/png' });
  return URL.createObjectURL(blob);
}

const IPC_STREAM_THRESHOLD_BYTES = 16 * 1024 * 1024;
const IPC_STREAM_CHUNK_BYTES = 16 * 1024 * 1024;

async function streamChunksAndCommit(streamId, view) {
  try {
    for (let offset = 0; offset < view.byteLength; offset += IPC_STREAM_CHUNK_BYTES) {
      const end = Math.min(view.byteLength, offset + IPC_STREAM_CHUNK_BYTES);
      const slice = view.subarray(offset, end);
      await ipcRenderer.invoke('desktop:writeChunk', { streamId, chunk: slice });
    }
    return await ipcRenderer.invoke('desktop:commitWrite', { streamId });
  } catch (err) {
    await ipcRenderer.invoke('desktop:abortWrite', { streamId }).catch(() => {});
    throw err;
  }
}

function toUint8View(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data || []);
}

contextBridge.exposeInMainWorld('litecanvasDesktop', {
  isElectron: true,
  platform: process.platform,
  getFilePath: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function' && file) {
        return webUtils.getPathForFile(file) || null;
      }
    } catch {
      // Fallback disabled when webUtils rejects invalid objects
    }
    return null;
  },
  authorizeDroppedFile: async (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function' && file) {
        const osPath = webUtils.getPathForFile(file);
        if (osPath) {
          return await ipcRenderer.invoke('desktop:authorizeDroppedFile', osPath);
        }
      }
    } catch {
      return null;
    }
    return null;
  },
  pickDirectory: () => ipcRenderer.invoke('desktop:pickDirectory'),
  pickFilesDialog: (options) =>
    ipcRenderer.invoke('desktop:pickFilesDialog', options),
  extractRawPreview: async (filePath) => {
    const res = await ipcRenderer.invoke('desktop:extractRawPreview', filePath);
    if (!res) return null;
    const dataUrl = res.bytes ? bytesToBlobUrl(res.bytes, res.mime) : res.dataUrl;
    return {
      ...res,
      dataUrl,
      bytes: undefined,
    };
  },
  readImageFileFromPath: async (filePath, options) => {
    const res = await ipcRenderer.invoke('desktop:readImageFileFromPath', filePath, options);
    if (!res) return null;
    if (res.kind === 'rgba' && res.rgba) {
      return {
        ...res,
        rgba: res.rgba instanceof Uint8Array ? res.rgba : new Uint8Array(res.rgba),
        dataUrl: '',
      };
    }
    const dataUrl = res.bytes ? bytesToBlobUrl(res.bytes, res.mime) : res.dataUrl;
    return {
      ...res,
      dataUrl,
      bytes: undefined,
    };
  },
  writeFile: async (dirPath, fileName, data, options) => {
    const view = toUint8View(data);
    if (view.byteLength <= IPC_STREAM_THRESHOLD_BYTES) {
      return ipcRenderer.invoke('desktop:writeFile', {
        dirPath,
        fileName,
        data: view,
        deduplicate: Boolean(options?.deduplicate),
      });
    }
    const { streamId } = await ipcRenderer.invoke('desktop:beginWrite', {
      dirPath,
      fileName,
      deduplicate: Boolean(options?.deduplicate),
      totalBytes: view.byteLength,
    });
    return streamChunksAndCommit(streamId, view);
  },
  saveFileDialog: async (options) => {
    const view = toUint8View(options?.data);
    if (view.byteLength <= IPC_STREAM_THRESHOLD_BYTES) {
      return ipcRenderer.invoke('desktop:saveFileDialog', {
        ...options,
        data: view,
      });
    }
    const started = await ipcRenderer.invoke('desktop:beginSaveDialogWrite', {
      defaultName: options?.defaultName,
      filters: options?.filters,
      totalBytes: view.byteLength,
    });
    if (!started || started.canceled || !started.streamId) {
      return { canceled: true };
    }
    const committed = await streamChunksAndCommit(started.streamId, view);
    return { canceled: false, filePath: committed.filePath };
  },
  onOpenLcpFile: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:openLcpFile', listener);
    return () => ipcRenderer.removeListener('desktop:openLcpFile', listener);
  },
  decodeRaw: async (filePath, options) => {
    const res = await ipcRenderer.invoke('desktop:decodeRaw', filePath, options);
    if (!res) return null;
    if (res.kind === 'rgba' && res.rgba) {
      return {
        ...res,
        rgba: res.rgba instanceof Uint8Array ? res.rgba : new Uint8Array(res.rgba),
        dataUrl: '',
      };
    }
    const dataUrl = res.bytes ? bytesToBlobUrl(res.bytes, res.mime) : res.dataUrl;
    return {
      ...res,
      dataUrl,
      bytes: undefined,
    };
  },
  getGpuInfo: () => ipcRenderer.invoke('desktop:getGpuInfo'),
});

