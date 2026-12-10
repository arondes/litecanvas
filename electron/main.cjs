const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const { spawn } = require('child_process');

const isDev = !app.isPackaged;
let mainWindow = null;
let pendingLcpPath = null;

function extractLcpArg(argv) {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().endsWith('.lcp')) {
      return arg;
    }
  }
  return null;
}

async function dispatchLcpFileToRenderer(filePath) {
  if (!filePath || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    const fileName = path.basename(filePath);
    mainWindow.webContents.send('desktop:openLcpFile', { fileName, content });
  } catch {
    // Ignore unreadable file argument
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 700,
    backgroundColor: '#111215',
    title: 'LiteCanvas — 轻量级摄影后期工具',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Hide default OS menu bar; the app renders its own studio menu bar
  Menu.setApplicationMenu(null);

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingLcpPath) {
      const target = pendingLcpPath;
      pendingLcpPath = null;
      void dispatchLcpFileToRenderer(target);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Single-instance lock for Windows .lcp file association double-clicks
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  pendingLcpPath = extractLcpArg(process.argv.slice(1));

  app.on('second-instance', (_event, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const lcpArg = extractLcpArg(commandLine.slice(1));
      if (lcpArg) {
        void dispatchLcpFileToRenderer(lcpArg);
      }
    }
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (filePath.toLowerCase().endsWith('.lcp')) {
      if (mainWindow && !mainWindow.webContents.isLoading()) {
        void dispatchLcpFileToRenderer(filePath);
      } else {
        pendingLcpPath = filePath;
      }
    }
  });

  ipcMain.handle('desktop:pickDirectory', async () => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: '选择导出目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('desktop:writeFile', async (_event, payload) => {
    const dirPath = String(payload?.dirPath ?? '');
    const rawName = String(payload?.fileName ?? 'export.jpg');
    const safeName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_') || 'export.jpg';
    const stat = await fs.stat(dirPath);
    if (!stat.isDirectory()) {
      throw new Error('所选输出目录无效或不存在');
    }
    const fullPath = path.join(dirPath, safeName);
    await fs.writeFile(fullPath, Buffer.from(payload.data));
    return { filePath: fullPath };
  });

  ipcMain.handle('desktop:saveFileDialog', async (_event, payload) => {
    const defaultName = String(payload?.defaultName ?? 'LiteCanvas_导出');
    const filters = Array.isArray(payload?.filters) ? payload.filters : undefined;
    const res = await dialog.showSaveDialog(mainWindow ?? undefined, {
      title: '保存文件',
      defaultPath: defaultName,
      filters,
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true };
    }
    await fs.writeFile(res.filePath, Buffer.from(payload.data));
    return { canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('desktop:pickFilesDialog', async (_event, options) => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: '打开照片或 RAW 文件',
      filters: [
        {
          name: '所有支持格式',
          extensions: [
            'jpg',
            'jpeg',
            'png',
            'webp',
            'bmp',
            'tif',
            'tiff',
            'nef',
            'arw',
            'cr2',
            'cr3',
            'raf',
            'dng',
            'orf',
            'rw2',
            'pef',
          ],
        },
        {
          name: '相机 RAW 照片',
          extensions: [
            'nef',
            'arw',
            'cr2',
            'cr3',
            'raf',
            'dng',
            'orf',
            'rw2',
            'pef',
          ],
        },
        {
          name: '通用图片格式',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
    return res.filePaths;
  });

  function findDcrawExecutable() {
    const isWin = process.platform === 'win32';
    const binName = isWin ? 'dcraw.exe' : 'dcraw';
    const candidates = [
      path.join(__dirname, 'bin', binName),
      path.join(__dirname, binName),
      path.join(process.resourcesPath || '', 'bin', binName),
      path.join(process.resourcesPath || '', 'electron', 'bin', binName),
      path.join(process.cwd(), 'electron', 'bin', binName),
    ];
    for (const p of candidates) {
      if (fsSync.existsSync(p)) {
        return p;
      }
    }
    return binName;
  }

  function parsePpmAndConvertToBmp(buffer) {
    let offset = 0;
    if (buffer[0] !== 0x50 || buffer[1] !== 0x36) {
      throw new Error('未识别到有效的 PPM P6 图像流');
    }
    offset = 2;

    function nextToken() {
      while (offset < buffer.length) {
        const b = buffer[offset];
        if (b === 0x23) {
          while (offset < buffer.length && buffer[offset] !== 0x0a) offset++;
        } else if (b <= 32) {
          offset++;
        } else {
          break;
        }
      }
      const start = offset;
      while (offset < buffer.length && buffer[offset] > 32 && buffer[offset] !== 0x23) {
        offset++;
      }
      return buffer.toString('ascii', start, offset);
    }

    const width = parseInt(nextToken(), 10);
    const height = parseInt(nextToken(), 10);
    const maxval = parseInt(nextToken(), 10);

    if (buffer[offset] === 0x0d && buffer[offset + 1] === 0x0a) offset += 2;
    else if (buffer[offset] <= 32) offset += 1;

    if (!width || !height || width <= 0 || height <= 0) {
      throw new Error('PPM 图像尺寸无效');
    }

    const rowSize = (width * 3 + 3) & ~3;
    const padding = rowSize - width * 3;
    const fileSize = 54 + rowSize * height;
    const bmp = Buffer.alloc(fileSize);

    // BITMAPFILEHEADER
    bmp.write('BM', 0);
    bmp.writeUInt32LE(fileSize, 2);
    bmp.writeUInt32LE(54, 10);

    // BITMAPINFOHEADER
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(width, 18);
    bmp.writeInt32LE(-height, 22); // top-down
    bmp.writeUInt16LE(1, 26);
    bmp.writeUInt16LE(24, 28);
    bmp.writeUInt32LE(0, 30);
    bmp.writeUInt32LE(rowSize * height, 34);
    bmp.writeInt32LE(2835, 38);
    bmp.writeInt32LE(2835, 42);

    const is16Bit = maxval > 255;
    let srcPos = offset;
    let dstPos = 54;

    if (is16Bit) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const r = buffer[srcPos];
          const g = buffer[srcPos + 2];
          const b = buffer[srcPos + 4];
          srcPos += 6;
          bmp[dstPos++] = b;
          bmp[dstPos++] = g;
          bmp[dstPos++] = r;
        }
        for (let p = 0; p < padding; p++) bmp[dstPos++] = 0;
      }
    } else {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const r = buffer[srcPos++];
          const g = buffer[srcPos++];
          const b = buffer[srcPos++];
          bmp[dstPos++] = b;
          bmp[dstPos++] = g;
          bmp[dstPos++] = r;
        }
        for (let p = 0; p < padding; p++) bmp[dstPos++] = 0;
      }
    }

    return {
      width,
      height,
      dataUrl: `data:image/bmp;base64,${bmp.toString('base64')}`,
    };
  }

  function getRawMetadataViaDcraw(dcrawBin, filePath) {
    return new Promise((resolve) => {
      const proc = spawn(dcrawBin, ['-i', '-v', filePath]);
      let out = '';
      proc.stdout.on('data', (d) => (out += d.toString()));
      proc.stderr.on('data', (d) => (out += d.toString()));
      proc.on('close', () => {
        const exif = {};
        const lines = out.split(/\r?\n/);
        for (const line of lines) {
          const parts = line.split(':');
          if (parts.length >= 2) {
            const key = parts[0].trim().toLowerCase();
            const val = parts.slice(1).join(':').trim();
            if (key === 'camera') exif.cameraModel = val;
            if (key === 'iso speed') exif.iso = parseInt(val, 10) || undefined;
            if (key === 'shutter') exif.shutterSpeed = val;
            if (key === 'aperture') exif.aperture = val;
            if (key === 'focal length') exif.focalLength = val;
            if (key === 'timestamp') exif.dateTimeOriginal = val;
          }
        }
        resolve(exif);
      });
      proc.on('error', () => resolve({}));
    });
  }

  function decodeRawSensorWithDcraw(dcrawBin, filePath) {
    return new Promise((resolve, reject) => {
      // -c: write to stdout, -w: camera white balance, -q 3: AHD high-quality demosaic
      const proc = spawn(dcrawBin, ['-c', '-w', '-q', '3', filePath]);
      const chunks = [];
      let stderr = '';

      proc.stdout.on('data', (chunk) => chunks.push(chunk));
      proc.stderr.on('data', (chunk) => (stderr += chunk.toString()));

      proc.on('close', (code) => {
        if (chunks.length === 0) {
          return reject(new Error(stderr || `dcraw 显影失败 (code ${code})`));
        }
        const buffer = Buffer.concat(chunks);
        try {
          const parsed = parsePpmAndConvertToBmp(buffer);
          resolve(parsed);
        } catch (err) {
          reject(err);
        }
      });

      proc.on('error', (err) => reject(err));
    });
  }

  ipcMain.handle('desktop:decodeRaw', async (_event, filePath) => {
    if (!filePath) throw new Error('文件路径无效');

    const dcrawBin = findDcrawExecutable();
    try {
      const [meta, decoded] = await Promise.all([
        getRawMetadataViaDcraw(dcrawBin, filePath),
        decodeRawSensorWithDcraw(dcrawBin, filePath),
      ]);
      return {
        dataUrl: decoded.dataUrl,
        width: decoded.width,
        height: decoded.height,
        exif: meta,
      };
    } catch {
      // If dcraw execution fails or binary missing, fall back to largest embedded preview
      const fileBuf = await fs.readFile(filePath);
      const bytes = new Uint8Array(fileBuf);

      let maxWidth = 0;
      let maxHeight = 0;
      let bestDataUrl = '';

      for (let i = 0; i < bytes.length - 4; i++) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
          for (let j = i + 256; j < Math.min(bytes.length - 1, i + 80 * 1024 * 1024); j++) {
            if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
              const end = j + 2;
              let pos = i + 2;
              let w = 0;
              let h = 0;
              while (pos < end - 8) {
                if (bytes[pos] === 0xff) {
                  const marker = bytes[pos + 1];
                  if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
                    h = (bytes[pos + 5] << 8) | bytes[pos + 6];
                    w = (bytes[pos + 7] << 8) | bytes[pos + 8];
                    break;
                  }
                  const len = (bytes[pos + 2] << 8) | bytes[pos + 3];
                  if (len < 2) break;
                  pos += 2 + len;
                } else {
                  pos++;
                }
              }

              if (w > 0 && h > 0 && w * h > maxWidth * maxHeight) {
                maxWidth = w;
                maxHeight = h;
                const sub = bytes.subarray(i, end);
                const b64 = Buffer.from(sub).toString('base64');
                bestDataUrl = `data:image/jpeg;base64,${b64}`;
              }
              i = j + 1;
              break;
            }
          }
        }
      }

      if (maxWidth > 0 && maxHeight > 0) {
        return {
          dataUrl: bestDataUrl,
          width: maxWidth,
          height: maxHeight,
          exif: {},
        };
      }

      throw new Error(
        '未检测到本地 dcraw 原生显影引擎，且该 RAW 文件内未包含全分辨率内嵌预览图。'
      );
    }
  });

  ipcMain.handle('desktop:readImageFileFromPath', async (_event, filePath) => {
    if (!filePath) throw new Error('文件路径无效');
    const lower = filePath.toLowerCase();
    const isRaw = ['.nef', '.arw', '.cr2', '.cr3', '.raf', '.dng', '.orf', '.rw2', '.pef'].some(
      (ext) => lower.endsWith(ext)
    );

    if (isRaw) {
      const decoded = await ipcMain.handlers.get('desktop:decodeRaw')(_event, filePath);
      const ext = path.extname(filePath).replace('.', '').toUpperCase();
      return {
        dataUrl: decoded.dataUrl,
        width: decoded.width,
        height: decoded.height,
        name: path.basename(filePath),
        exif: {
          fileName: path.basename(filePath),
          fileFormat: `RAW (${ext})`,
          fileSizeBytes: (await fs.stat(filePath)).size,
          width: decoded.width,
          height: decoded.height,
          bitDepth: 14,
          colorProfile: 'sRGB IEC61966-2.1',
          ...decoded.exif,
        },
      };
    }

    const buf = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.bmp'
            ? 'image/bmp'
            : 'image/jpeg';
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    const stat = await fs.stat(filePath);
    return {
      dataUrl,
      width: 0,
      height: 0,
      name: path.basename(filePath),
      exif: {
        fileName: path.basename(filePath),
        fileFormat: ext.replace('.', '').toUpperCase(),
        fileSizeBytes: stat.size,
      },
    };
  });

  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
