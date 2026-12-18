const { app, BrowserWindow, ipcMain, dialog, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { pathToFileURL } = require('url');

const isDev = !app.isPackaged;
let mainWindow = null;
let pendingLcpPath = null;

const MAX_READ_BYTES = 512 * 1024 * 1024; // 512 MB for RAW / .lcp input
const MAX_WRITE_BYTES = 1024 * 1024 * 1024; // 1 GB max streaming export / .lcp output
const MAX_SINGLE_IPC_WRITE_BYTES = 64 * 1024 * 1024; // Single-shot cap; larger payloads stream via chunks
const MAX_IPC_CHUNK_BYTES = 32 * 1024 * 1024;
const activeWriteStreams = new Map();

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
let latestGpuInfo = null;

async function collectGpuInfoSnapshot() {
  let gpuBasic = {};
  try {
    gpuBasic = await app.getGPUInfo('basic');
  } catch {
    gpuBasic = {};
  }
  const snapshot = {
    hardwareAcceleration:
      typeof app.isHardwareAccelerationEnabled === 'function'
        ? app.isHardwareAccelerationEnabled()
        : true,
    featureStatus:
      typeof app.getGPUFeatureStatus === 'function' ? app.getGPUFeatureStatus() : {},
    gpuDevices: Array.isArray(gpuBasic?.gpuDevice) ? gpuBasic.gpuDevice : [],
    updatedAt: Date.now(),
  };
  latestGpuInfo = snapshot;
  return snapshot;
}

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
    rawWorker.on('exit', (code) => {
      for (const [id, job] of rawWorkerPending.entries()) {
        clearTimeout(job.timer);
        job.reject(new Error(`桌面 RAW 解码进程异常退出 (exit ${code ?? 'unknown'})`));
        rawWorkerPending.delete(id);
      }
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
        const stuckWorker = rawWorker;
        rawWorker = null;
        if (stuckWorker) {
          stuckWorker.terminate().catch(() => {});
        }
        reject(new Error('桌面 RAW 解码任务超时，已终止并重建后台工作进程'));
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
    if (stat.size > MAX_READ_BYTES) return;
    const buf = await fs.readFile(real);
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
    const fileName = path.basename(real);
    mainWindow.webContents.send('desktop:openLcpFile', {
      fileName,
      content: isZip ? '' : buf.toString('utf-8'),
      bytes: new Uint8Array(buf),
    });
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

  // On macOS keep standard Edit accelerators so Cmd+C/V/X/Z/A work; hide bar on Windows/Linux
  if (process.platform === 'darwin') {
    const macMenu = Menu.buildFromTemplate([
      {
        label: app.name || 'LiteCanvas',
        submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ]);
    Menu.setApplicationMenu(macMenu);
  } else {
    Menu.setApplicationMenu(null);
  }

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

  async function reserveUniqueOutputPath(dirPath, safeName) {
    const parsed = path.parse(safeName);
    const stem = parsed.name || 'export';
    const ext = parsed.ext || '.jpg';
    for (let index = 1; index < 10_000; index++) {
      const candidate =
        index === 1
          ? path.join(dirPath, `${stem}${ext}`)
          : path.join(dirPath, `${stem} (${index})${ext}`);
      try {
        const handle = await fs.open(candidate, 'wx');
        await handle.close();
        return { filePath: candidate, reservedPlaceholder: candidate };
      } catch (err) {
        if (err && err.code === 'EEXIST') {
          continue;
        }
        throw err;
      }
    }
    const fallbackPath = path.join(dirPath, `${stem}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}${ext}`);
    const handle = await fs.open(fallbackPath, 'wx');
    await handle.close();
    return { filePath: fallbackPath, reservedPlaceholder: fallbackPath };
  }

  function makeTempPathInDir(targetFilePath) {
    const dir = path.dirname(targetFilePath);
    const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    return path.join(dir, `.litecanvas-tmp-${token}`);
  }

  async function atomicWriteBuffer(targetPath, buf) {
    const tmpPath = makeTempPathInDir(targetPath);
    const handle = await fs.open(tmpPath, 'wx');
    try {
      await handle.writeFile(buf);
      await handle.close();
      await fs.rename(tmpPath, targetPath);
    } catch (err) {
      await handle.close().catch(() => {});
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async function validateAuthorizedWriteTarget(dirPath, fileName, deduplicate) {
    const rawDir = String(dirPath ?? '');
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
    const rawName = String(fileName ?? 'export.jpg');
    const safeName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_') || 'export.jpg';
    const reservation = deduplicate
      ? await reserveUniqueOutputPath(realDir, safeName)
      : { filePath: path.join(realDir, safeName), reservedPlaceholder: null };

    if (!reservation.filePath.startsWith(realDir + path.sep)) {
      if (reservation.reservedPlaceholder) {
        await fs.unlink(reservation.reservedPlaceholder).catch(() => {});
      }
      throw new Error('输出路径越界校验失败');
    }
    return reservation;
  }

  async function cleanupWriteStreamEntry(streamId, deleteFinalPlaceholder = true) {
    const entry = activeWriteStreams.get(streamId);
    if (!entry) return;
    activeWriteStreams.delete(streamId);
    if (entry.handle) {
      await entry.handle.close().catch(() => {});
      entry.handle = null;
    }
    if (entry.tmpPath) {
      await fs.unlink(entry.tmpPath).catch(() => {});
    }
    if (deleteFinalPlaceholder && entry.reservedPlaceholder) {
      await fs.unlink(entry.reservedPlaceholder).catch(() => {});
    }
  }

  ipcMain.handle('desktop:beginWrite', async (event, payload) => {
    assertTrustedSender(event);
    const expectedBytes = Number(payload?.totalBytes ?? 0);
    if (expectedBytes > MAX_WRITE_BYTES) {
      throw new Error('导出文件体积超出 1 GB 允许上限');
    }
    const reservation = await validateAuthorizedWriteTarget(
      payload?.dirPath,
      payload?.fileName,
      Boolean(payload?.deduplicate)
    );
    const tmpPath = makeTempPathInDir(reservation.filePath);
    try {
      const handle = await fs.open(tmpPath, 'wx');
      const streamId = crypto.randomUUID();
      activeWriteStreams.set(streamId, {
        handle,
        tmpPath,
        finalPath: reservation.filePath,
        reservedPlaceholder: reservation.reservedPlaceholder,
        bytesWritten: 0,
      });
      return { streamId, filePath: reservation.filePath };
    } catch (err) {
      if (reservation.reservedPlaceholder) {
        await fs.unlink(reservation.reservedPlaceholder).catch(() => {});
      }
      throw err;
    }
  });

  ipcMain.handle('desktop:beginSaveDialogWrite', async (event, payload) => {
    assertTrustedSender(event);
    const expectedBytes = Number(payload?.totalBytes ?? 0);
    if (expectedBytes > MAX_WRITE_BYTES) {
      throw new Error('保存文件体积超出 1 GB 允许上限');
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
    const tmpPath = makeTempPathInDir(res.filePath);
    const handle = await fs.open(tmpPath, 'wx');
    const streamId = crypto.randomUUID();
    activeWriteStreams.set(streamId, {
      handle,
      tmpPath,
      finalPath: res.filePath,
      reservedPlaceholder: null,
      bytesWritten: 0,
    });
    return { canceled: false, streamId, filePath: res.filePath };
  });

  ipcMain.handle('desktop:writeChunk', async (event, payload) => {
    assertTrustedSender(event);
    const streamId = String(payload?.streamId ?? '');
    const entry = activeWriteStreams.get(streamId);
    if (!entry || !entry.handle) {
      throw new Error('写入流不存在或已关闭');
    }
    const chunkBuf = Buffer.from(payload?.chunk || []);
    if (chunkBuf.byteLength > MAX_IPC_CHUNK_BYTES) {
      await cleanupWriteStreamEntry(streamId, true);
      throw new Error('单次写入分块超出允许上限');
    }
    if (entry.bytesWritten + chunkBuf.byteLength > MAX_WRITE_BYTES) {
      await cleanupWriteStreamEntry(streamId, true);
      throw new Error('写入总体积超出 1 GB 允许上限');
    }
    if (chunkBuf.byteLength > 0) {
      await entry.handle.write(chunkBuf, 0, chunkBuf.byteLength, null);
      entry.bytesWritten += chunkBuf.byteLength;
    }
    return { bytesWritten: entry.bytesWritten };
  });

  ipcMain.handle('desktop:commitWrite', async (event, payload) => {
    assertTrustedSender(event);
    const streamId = String(payload?.streamId ?? '');
    const entry = activeWriteStreams.get(streamId);
    if (!entry || !entry.handle) {
      throw new Error('写入流不存在或已关闭');
    }
    activeWriteStreams.delete(streamId);
    try {
      await entry.handle.close();
      entry.handle = null;
      await fs.rename(entry.tmpPath, entry.finalPath);
      return { filePath: entry.finalPath };
    } catch (err) {
      await fs.unlink(entry.tmpPath).catch(() => {});
      if (entry.reservedPlaceholder) {
        await fs.unlink(entry.reservedPlaceholder).catch(() => {});
      }
      throw err;
    }
  });

  ipcMain.handle('desktop:abortWrite', async (event, payload) => {
    assertTrustedSender(event);
    const streamId = String(payload?.streamId ?? '');
    await cleanupWriteStreamEntry(streamId, true);
    return { aborted: true };
  });

  ipcMain.handle('desktop:writeFile', async (event, payload) => {
    assertTrustedSender(event);
    const buf = Buffer.from(payload?.data || []);
    if (buf.byteLength === 0 || buf.byteLength > MAX_SINGLE_IPC_WRITE_BYTES) {
      throw new Error('单次写入体积超出允许范围，请使用流式分块写入通道');
    }
    const reservation = await validateAuthorizedWriteTarget(
      payload?.dirPath,
      payload?.fileName,
      Boolean(payload?.deduplicate)
    );
    try {
      await atomicWriteBuffer(reservation.filePath, buf);
      return { filePath: reservation.filePath };
    } catch (err) {
      if (reservation.reservedPlaceholder) {
        await fs.unlink(reservation.reservedPlaceholder).catch(() => {});
      }
      throw err;
    }
  });

  ipcMain.handle('desktop:saveFileDialog', async (event, payload) => {
    assertTrustedSender(event);
    const buf = Buffer.from(payload?.data || []);
    if (buf.byteLength === 0 || buf.byteLength > MAX_SINGLE_IPC_WRITE_BYTES) {
      throw new Error('单次保存体积超出允许范围，请使用流式分块写入通道');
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
    await atomicWriteBuffer(res.filePath, buf);
    return { canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('desktop:pickFilesDialog', async (event, options = {}) => {
    assertTrustedSender(event);
    const opts = /** @type {Record<string, any>} */ (
      options && typeof options === 'object' ? options : {}
    );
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

  async function decodeRawFileAuthorized(realPath, options = {}) {
    const res = await runRawWorkerTask({
      task: 'decode-raw',
      filePath: realPath,
      halfSize: Boolean(options && options.halfSize),
      autoBright: options && options.autoBright !== undefined ? Boolean(options.autoBright) : true,
    });
    if (res.kind === 'rgba' && res.rgba) {
      return {
        kind: 'rgba',
        rgba: res.rgba,
        width: res.width,
        height: res.height,
        exif: res.exif || {},
        decodeEngine: res.decodeEngine || 'libraw-native',
        rawStage: res.rawStage || (options && options.halfSize ? 'working-proxy' : 'full'),
        warning: res.warning,
      };
    }
    return {
      kind: 'jpeg',
      bytes: res.jpegBytes || res.bytes,
      mime: res.mime || 'image/jpeg',
      width: res.width,
      height: res.height,
      exif: res.exif || {},
      decodeEngine: res.decodeEngine || 'embedded-preview',
      rawStage: res.rawStage || 'embedded-preview',
      warning: res.warning,
    };
  }

  ipcMain.handle('desktop:extractRawPreview', async (event, filePath) => {
    assertTrustedSender(event);
    const { realPath } = await resolveAuthorizedFilePath(filePath, RAW_EXTENSIONS);
    try {
      const res = await runRawWorkerTask({
        task: 'scan-embedded-jpeg',
        filePath: realPath,
      });
      return {
        kind: 'jpeg',
        bytes: res.jpegBytes || res.bytes,
        mime: res.mime || 'image/jpeg',
        width: res.width,
        height: res.height,
        rawStage: 'embedded-preview',
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('desktop:getGpuInfo', async (event) => {
    assertTrustedSender(event);
    return latestGpuInfo || (await collectGpuInfoSnapshot());
  });

  ipcMain.handle('desktop:decodeRaw', async (event, filePath, options) => {
    assertTrustedSender(event);
    const { realPath } = await resolveAuthorizedFilePath(filePath, RAW_EXTENSIONS);
    return decodeRawFileAuthorized(realPath, options);
  });

  ipcMain.handle('desktop:readImageFileFromPath', async (event, filePath, options) => {
    assertTrustedSender(event);
    const allAllowed = new Set([...STANDARD_IMAGE_EXTENSIONS, ...RAW_EXTENSIONS]);
    const { realPath, stat } = await resolveAuthorizedFilePath(filePath, allAllowed);
    const ext = path.extname(realPath).toLowerCase();
    const isRaw = RAW_EXTENSIONS.has(ext);

    if (isRaw) {
      const decoded = await decodeRawFileAuthorized(realPath, options);
      const extUpper = ext.replace('.', '').toUpperCase();
      return {
        kind: decoded.kind,
        ...(decoded.kind === 'rgba' ? { rgba: decoded.rgba } : { bytes: decoded.bytes, mime: decoded.mime }),
        width: decoded.width,
        height: decoded.height,
        name: path.basename(realPath),
        decodeEngine: decoded.decodeEngine,
        rawStage: decoded.rawStage,
        warning: decoded.warning,
        exif: {
          fileName: path.basename(realPath),
          fileFormat: `RAW (${extUpper})`,
          fileSizeBytes: stat.size,
          width: decoded.width,
          height: decoded.height,
          bitDepth: decoded.exif?.rawParams?.bitsPerSample || 14,
          colorProfile: decoded.exif?.colorProfile || decoded.exif?.rawParams?.colorSpace || 'sRGB IEC61966-2.1',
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

  app.on('gpu-info-update', () => {
    void collectGpuInfoSnapshot().then((info) => {
      const glStatus = info.featureStatus?.webgl2 || info.featureStatus?.webgl || 'unknown';
      console.info(
        `[LiteCanvas GPU] hwAccel=${info.hardwareAcceleration} webgl=${glStatus} devices=${info.gpuDevices.length}`
      );
    });
  });

  app.whenReady().then(() => {
    installSecurityPolicies();
    void collectGpuInfoSnapshot();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    for (const streamId of Array.from(activeWriteStreams.keys())) {
      void cleanupWriteStreamEntry(streamId, true);
    }
    if (rawWorker) {
      rawWorker.terminate().catch(() => {});
      rawWorker = null;
    }
    if (process.platform !== 'darwin') app.quit();
  });
}
