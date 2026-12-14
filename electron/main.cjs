const { app, BrowserWindow, ipcMain, dialog, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
const { pathToFileURL } = require('url');

const isDev = !app.isPackaged;
let mainWindow = null;
let pendingLcpPath = null;

const MAX_READ_BYTES = 512 * 1024 * 1024; // 512 MB for RAW / image input
const MAX_WRITE_BYTES = 64 * 1024 * 1024; // 64 MB for export / .lcp output

const STANDARD_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
]);

const RAW_EXTENSIONS = new Set([
  '.nef',
  '.arw',
  '.cr2',
  '.cr3',
  '.raf',
  '.dng',
  '.orf',
  '.rw2',
  '.pef',
]);

const PROJECT_EXTENSIONS = new Set(['.lcp']);

// Strict path allowlists populated only by OS dialogs, launch args, or webUtils-verified drops
const authorizedFiles = new Set();
const authorizedDirs = new Set();

const distIndexPath = path.resolve(__dirname, '..', 'dist', 'index.html');
const distIndexUrl = pathToFileURL(distIndexPath).href;

function isTrustedOriginUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const cleanUrl = rawUrl.split('#')[0].split('?')[0];
  if (isDev) {
    return (
      cleanUrl.startsWith('http://localhost:3000/') ||
      cleanUrl === 'http://localhost:3000' ||
      cleanUrl.startsWith('http://127.0.0.1:3000/') ||
      cleanUrl === 'http://127.0.0.1:3000'
    );
  }
  return cleanUrl === distIndexUrl;
}

function assertTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('主窗口尚未就绪');
  }
  if (event.sender !== mainWindow.webContents) {
    throw new Error('未授权的 IPC 调用来源');
  }
  const frameUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isTrustedOriginUrl(frameUrl)) {
    throw new Error('已拦截来自不受信任源页面的桌面 IPC 调用');
  }
}

async function authorizeExistingFilePath(rawPath, allowedExtensions) {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) return null;
  const resolved = path.resolve(rawPath);
  const ext = path.extname(resolved).toLowerCase();
  if (!allowedExtensions.has(ext)) return null;

  const real = await fs.realpath(resolved);
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
  authorizedFiles.add(real);
  return real;
}

async function resolveAuthorizedFilePath(rawPath, allowedExtensions) {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) {
    throw new Error('文件路径无效');
  }
  const resolved = path.resolve(rawPath);
  const real = await fs.realpath(resolved);
  if (!authorizedFiles.has(real)) {
    throw new Error('拒绝访问未经用户授权的文件路径');
  }
  const ext = path.extname(real).toLowerCase();
  if (!allowedExtensions.has(ext)) {
    throw new Error(`不支持的文件扩展名: ${ext || 'unknown'}`);
  }
  const stat = await fs.stat(real);
  if (!stat.isFile()) {
    throw new Error('目标路径不是有效文件');
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`文件超出 512 MB 安全读取限制 (${Math.round(stat.size / 1024 / 1024)} MB)`);
  }
  return { realPath: real, stat };
}

/* ---------- Persistent Off-Thread RAW Worker ---------- */
let rawWorker = null;
let rawWorkerReqId = 1;
const rawWorkerPending = new Map();

function getRawWorker() {
  if (!rawWorker) {
    const workerPath = path.join(__dirname, 'rawWorker.cjs');
    rawWorker = new Worker(workerPath);
    rawWorker.on('message', (msg) => {
      const job = rawWorkerPending.get(msg.id);
      if (!job) return;
      rawWorkerPending.delete(msg.id);
      clearTimeout(job.timer);
      if (msg.ok) {
        job.resolve(msg);
      } else {
        job.reject(new Error(msg.error || 'RAW Worker 执行失败'));
      }
    });
    rawWorker.on('error', (err) => {
      for (const [id, job] of rawWorkerPending.entries()) {
        clearTimeout(job.timer);
        job.reject(err);
        rawWorkerPending.delete(id);
      }
      rawWorker = null;
    });
    rawWorker.on('exit', () => {
      rawWorker = null;
    });
  }
  return rawWorker;
}

function runRawWorkerTask(payload, transferList = [], timeoutMs = 90_000) {
  const worker = getRawWorker();
  const id = rawWorkerReqId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (rawWorkerPending.has(id)) {
        rawWorkerPending.delete(id);
        reject(new Error('桌面 RAW 解码任务超时'));
      }
    }, timeoutMs);
    rawWorkerPending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, ...payload }, transferList);
  });
}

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
    const real = await authorizeExistingFilePath(filePath, PROJECT_EXTENSIONS);
    if (!real) return;
    const stat = await fs.stat(real);
    if (stat.size > MAX_WRITE_BYTES) return;
    const content = await fs.readFile(real, 'utf-8');
    const fileName = path.basename(real);
    mainWindow.webContents.send('desktop:openLcpFile', { fileName, content });
  } catch {
    // Ignore unreadable file argument
  }
}

function installSecurityPolicies() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isTrustedOriginUrl(details.url)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const csp = isDev
      ? "default-src 'self' http://localhost:3000; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' http://localhost:3000; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob: http://localhost:3000 ws://localhost:3000; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
      : "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

    const headers = { ...(details.responseHeaders || {}) };
    headers['Content-Security-Policy'] = [csp];
    callback({ responseHeaders: headers });
  });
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
      webSecurity: true,
    },
  });

  // Hide default OS menu bar; the app renders its own studio menu bar
  Menu.setApplicationMenu(null);

  // Lock navigation & external window creation
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedOriginUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(distIndexPath);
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

  ipcMain.handle('desktop:pickDirectory', async (event) => {
    assertTrustedSender(event);
    const res = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: '选择导出目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const realDir = await fs.realpath(path.resolve(res.filePaths[0]));
    authorizedDirs.add(realDir);
    return realDir;
  });

  ipcMain.handle('desktop:authorizeDroppedFile', async (event, filePath) => {
    assertTrustedSender(event);
    if (typeof filePath !== 'string' || !filePath) return null;
    const allAllowed = new Set([
      ...STANDARD_IMAGE_EXTENSIONS,
      ...RAW_EXTENSIONS,
      ...PROJECT_EXTENSIONS,
    ]);
    return authorizeExistingFilePath(filePath, allAllowed);
  });

  async function resolveUniqueOutputPath(dirPath, safeName) {
    const parsed = path.parse(safeName);
    const stem = parsed.name || 'export';
    const ext = parsed.ext || '.jpg';
    let candidate = path.join(dirPath, `${stem}${ext}`);
    let index = 2;
    while (index < 10_000) {
      try {
        await fs.access(candidate);
        candidate = path.join(dirPath, `${stem} (${index})${ext}`);
        index += 1;
      } catch {
        return candidate;
      }
    }
    return path.join(dirPath, `${stem}_${Date.now()}${ext}`);
  }

  ipcMain.handle('desktop:writeFile', async (event, payload) => {
    assertTrustedSender(event);
    const rawDir = String(payload?.dirPath ?? '');
    if (!rawDir || rawDir.includes('\0')) {
      throw new Error('所选输出目录无效');
    }
    const realDir = await fs.realpath(path.resolve(rawDir));
    if (!authorizedDirs.has(realDir)) {
      throw new Error('拒绝写入未经用户授权的目录');
    }
    const stat = await fs.stat(realDir);
    if (!stat.isDirectory()) {
      throw new Error('所选输出目录无效或不存在');
    }

    const buf = Buffer.from(payload?.data || []);
    if (buf.byteLength === 0 || buf.byteLength > MAX_WRITE_BYTES) {
      throw new Error('导出文件体积超出允许范围 (max 64 MB)');
    }

    const rawName = String(payload?.fileName ?? 'export.jpg');
    const safeName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_') || 'export.jpg';
    const fullPath = payload?.deduplicate
      ? await resolveUniqueOutputPath(realDir, safeName)
      : path.join(realDir, safeName);

    if (!fullPath.startsWith(realDir + path.sep)) {
      throw new Error('输出路径越界校验失败');
    }

    await fs.writeFile(fullPath, buf);
    return { filePath: fullPath };
  });

  ipcMain.handle('desktop:saveFileDialog', async (event, payload) => {
    assertTrustedSender(event);
    const buf = Buffer.from(payload?.data || []);
    if (buf.byteLength === 0 || buf.byteLength > MAX_WRITE_BYTES) {
      throw new Error('保存文件体积超出允许范围 (max 64 MB)');
    }
    const defaultName = path.basename(String(payload?.defaultName ?? 'LiteCanvas_导出'));
    const filters = Array.isArray(payload?.filters) ? payload.filters : undefined;
    const res = await dialog.showSaveDialog(mainWindow ?? undefined, {
      title: '保存文件',
      defaultPath: defaultName,
      filters,
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true };
    }
    await fs.writeFile(res.filePath, buf);
    return { canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('desktop:pickFilesDialog', async (event, options = {}) => {
    assertTrustedSender(event);
    const opts = options && typeof options === 'object' ? options : {};
    const title =
      typeof opts.title === 'string' && opts.title.trim()
        ? opts.title.trim()
        : '打开照片或 RAW 文件';
    const allowMultiple = opts.multiple !== false;
    const filterMode =
      opts.filterMode === 'raw' || opts.filterMode === 'image' ? opts.filterMode : 'all';

    const rawFilter = {
      name: '相机 RAW 照片',
      extensions: ['nef', 'arw', 'cr2', 'cr3', 'raf', 'dng', 'orf', 'rw2', 'pef'],
    };
    const imageFilter = {
      name: '通用图片格式',
      extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'],
    };
    const allFilter = {
      name: '所有支持格式',
      extensions: [...imageFilter.extensions, ...rawFilter.extensions],
    };

    const filters =
      filterMode === 'raw'
        ? [rawFilter, allFilter]
        : filterMode === 'image'
          ? [imageFilter, allFilter]
          : [allFilter, rawFilter, imageFilter];

    const res = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title,
      filters,
      properties: allowMultiple ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;

    const allAllowed = new Set([...STANDARD_IMAGE_EXTENSIONS, ...RAW_EXTENSIONS]);
    const validPaths = [];
    for (const p of res.filePaths) {
      try {
        const real = await authorizeExistingFilePath(p, allAllowed);
        if (real) validPaths.push(real);
      } catch {
        // Skip invalid entry
      }
    }
    return validPaths.length > 0 ? validPaths : null;
  });

  function findDcrawExecutable() {
    const isWin = process.platform === 'win32';
    const binName = isWin ? 'dcraw.exe' : 'dcraw';
    const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
    const candidates = [
      path.join(unpackedDir, 'bin', binName),
      path.join(__dirname, 'bin', binName),
      path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron', 'bin', binName),
      path.join(process.resourcesPath || '', 'bin', binName),
      path.join(process.resourcesPath || '', 'electron', 'bin', binName),
      path.join(__dirname, binName),
      path.join(process.cwd(), 'electron', 'bin', binName),
    ];
    for (const p of candidates) {
      if (p && fsSync.existsSync(p)) {
        return p;
      }
    }
    return null;
  }

  function getRawMetadataViaDcraw(dcrawBin, filePath) {
    if (!dcrawBin) return Promise.resolve({});
    return new Promise((resolve) => {
      const proc = spawn(dcrawBin, ['-i', '-v', filePath], { windowsHide: true });
      let out = '';
      proc.stdout.on('data', (d) => (out += d.toString()));
      proc.stderr.on('data', (d) => (out += d.toString()));
      proc.on('close', () => {
        const exif = {};
        const rawParams = {};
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
            if (key === 'dng version') rawParams.dngVersion = val;
            if (key === 'embedded icc profile' && val.toLowerCase() === 'yes') {
              exif.colorProfile = 'Embedded ICC Profile';
            }
            if (key === 'filter pattern') {
              rawParams.cfaPattern = val.replace(/[^a-zA-Z]/g, '').toUpperCase() || val;
            }
            if (key === 'full size') {
              const m = val.match(/(\d+)\s*x\s*(\d+)/i);
              if (m) {
                rawParams.sensorWidth = parseInt(m[1], 10);
                rawParams.sensorHeight = parseInt(m[2], 10);
              }
            }
            if (key === 'image size' || key === 'output size') {
              const m = val.match(/(\d+)\s*x\s*(\d+)/i);
              if (m) {
                rawParams.effectiveWidth = parseInt(m[1], 10);
                rawParams.effectiveHeight = parseInt(m[2], 10);
              }
            }
            if (key === 'daylight multipliers') rawParams.daylightMultipliers = val;
            if (key === 'camera multipliers') rawParams.cameraMultipliers = val;
          }
        }
        if (Object.keys(rawParams).length > 0) {
          exif.rawParams = rawParams;
        }
        resolve(exif);
      });
      proc.on('error', () => resolve({}));
    });
  }

  function decodeRawSensorWithDcraw(dcrawBin, filePath) {
    if (!dcrawBin) {
      return Promise.reject(new Error('未找到本地 dcraw 备用程序'));
    }
    return new Promise((resolve, reject) => {
      const proc = spawn(dcrawBin, ['-c', '-w', '-q', '3', filePath], { windowsHide: true });
      const chunks = [];
      let stderr = '';
      proc.stdout.on('data', (chunk) => chunks.push(chunk));
      proc.stderr.on('data', (chunk) => (stderr += chunk.toString()));
      proc.on('close', async (code) => {
        if (code !== 0 || chunks.length === 0) {
          return reject(new Error(stderr || `dcraw 显影失败 (code ${code})`));
        }
        const buffer = Buffer.concat(chunks);
        const ppmArrayBuf = buffer.buffer.slice(
          buffer.byteOffset,
          buffer.byteOffset + buffer.byteLength
        );
        try {
          const encoded = await runRawWorkerTask(
            { task: 'encode-ppm', ppmBuffer: ppmArrayBuf },
            [ppmArrayBuf]
          );
          resolve({
            bytes: encoded.bytes,
            mime: 'image/png',
            width: encoded.width,
            height: encoded.height,
          });
        } catch (err) {
          reject(err);
        }
      });
      proc.on('error', (err) => reject(err));
    });
  }

  async function decodeRawFileAuthorized(realPath) {
    // 1. Primary Engine: LibRaw 0.22.1 inside worker_threads + async zlib PNG
    let librawError = '';
    try {
      const res = await runRawWorkerTask({ task: 'decode-libraw', filePath: realPath });
      return {
        bytes: res.bytes,
        mime: res.mime || 'image/png',
        width: res.width,
        height: res.height,
        exif: res.exif || {},
        decodeEngine: 'libraw',
        warning: res.warning,
      };
    } catch (err) {
      librawError = err instanceof Error ? err.message : String(err);
    }

    // 2. Emergency fallback: bundled dcraw
    const dcrawBin = findDcrawExecutable();
    let dcrawError = '';
    if (dcrawBin) {
      try {
        const [meta, decoded] = await Promise.all([
          getRawMetadataViaDcraw(dcrawBin, realPath),
          decodeRawSensorWithDcraw(dcrawBin, realPath),
        ]);
        return {
          bytes: decoded.bytes,
          mime: decoded.mime,
          width: decoded.width,
          height: decoded.height,
          exif: meta,
          decodeEngine: 'dcraw',
          warning: `LibRaw 显影未完成 (${librawError})，已通过备用 dcraw 引擎完成显影`,
        };
      } catch (err) {
        dcrawError = err instanceof Error ? err.message : String(err);
      }
    }

    // 3. Final fallback: scan largest full-resolution embedded JPEG in RAW worker
    const meta = await getRawMetadataViaDcraw(dcrawBin, realPath);
    try {
      const thumb = await runRawWorkerTask({
        task: 'scan-embedded-jpeg',
        filePath: realPath,
      });
      return {
        bytes: thumb.bytes,
        mime: thumb.mime || 'image/jpeg',
        width: thumb.width,
        height: thumb.height,
        exif: meta,
        decodeEngine: 'embedded-preview',
        warning: `RAW 原生显影失败 (${librawError || dcrawError})，已回退至内嵌 JPEG 预览`,
      };
    } catch {
      throw new Error(
        `LibRaw (${librawError || 'unknown'}) 与备用 dcraw (${dcrawError || 'unavailable'}) 均无法显影该 RAW 文件，且未包含内嵌全分辨率预览图。`
      );
    }
  }

  ipcMain.handle('desktop:decodeRaw', async (event, filePath) => {
    assertTrustedSender(event);
    const { realPath } = await resolveAuthorizedFilePath(filePath, RAW_EXTENSIONS);
    return decodeRawFileAuthorized(realPath);
  });

  ipcMain.handle('desktop:readImageFileFromPath', async (event, filePath) => {
    assertTrustedSender(event);
    const allAllowed = new Set([...STANDARD_IMAGE_EXTENSIONS, ...RAW_EXTENSIONS]);
    const { realPath, stat } = await resolveAuthorizedFilePath(filePath, allAllowed);
    const ext = path.extname(realPath).toLowerCase();
    const isRaw = RAW_EXTENSIONS.has(ext);

    if (isRaw) {
      const decoded = await decodeRawFileAuthorized(realPath);
      const extUpper = ext.replace('.', '').toUpperCase();
      return {
        bytes: decoded.bytes,
        mime: decoded.mime,
        width: decoded.width,
        height: decoded.height,
        name: path.basename(realPath),
        decodeEngine: decoded.decodeEngine,
        warning: decoded.warning,
        exif: {
          fileName: path.basename(realPath),
          fileFormat: `RAW (${extUpper})`,
          fileSizeBytes: stat.size,
          width: decoded.width,
          height: decoded.height,
          bitDepth: decoded.exif?.rawParams?.bitsPerSample || 14,
          colorProfile: 'sRGB IEC61966-2.1',
          ...decoded.exif,
        },
      };
    }

    const buf = await fs.readFile(realPath);
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.bmp'
            ? 'image/bmp'
            : ext === '.tif' || ext === '.tiff'
              ? 'image/tiff'
              : 'image/jpeg';

    return {
      bytes: new Uint8Array(buf),
      mime,
      width: 0,
      height: 0,
      name: path.basename(realPath),
      exif: {
        fileName: path.basename(realPath),
        fileFormat: ext.replace('.', '').toUpperCase(),
        fileSizeBytes: stat.size,
      },
    };
  });

  app.whenReady().then(() => {
    installSecurityPolicies();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (rawWorker) {
      rawWorker.terminate().catch(() => {});
      rawWorker = null;
    }
    if (process.platform !== 'darwin') app.quit();
  });
}
