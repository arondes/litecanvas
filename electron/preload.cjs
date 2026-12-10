const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('litecanvasDesktop', {
  isElectron: true,
  platform: process.platform,
  getFilePath: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch {
      // Fallback
    }
    return file?.path || null;
  },
  pickDirectory: () => ipcRenderer.invoke('desktop:pickDirectory'),
  pickFilesDialog: (options) =>
    ipcRenderer.invoke('desktop:pickFilesDialog', options),
  readImageFileFromPath: (filePath) =>
    ipcRenderer.invoke('desktop:readImageFileFromPath', filePath),
  writeFile: (dirPath, fileName, data) =>
    ipcRenderer.invoke('desktop:writeFile', {
      dirPath,
      fileName,
      data,
    }),
  saveFileDialog: (options) =>
    ipcRenderer.invoke('desktop:saveFileDialog', options),
  onOpenLcpFile: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:openLcpFile', listener);
    return () => ipcRenderer.removeListener('desktop:openLcpFile', listener);
  },
  decodeRaw: (filePath) => ipcRenderer.invoke('desktop:decodeRaw', filePath),
});
