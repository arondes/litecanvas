# LiteCanvas Electron 本地打包 `.exe` 与桌面化改造指南

**适用对象：** 基于当前仓库（React + TypeScript + Vite + Electron）在 Windows 本地打包生成独立 `.exe` 桌面应用  
**当前状态：** 仓库内已全部完成 Electron 入口脚本、桌面端 IPC 适配、Vite 相对路径与 `package.json` 打包配置，可直接在本地安装打包依赖并构建 `.exe`。

---

## 一、已完成的代码与工程改造清单

1. **`electron/main.cjs`、`electron/preload.cjs` & `electron/rawWorker.cjs`**
   - 启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，隐藏默认系统菜单栏，并提供 GPU 硬件加速状态查询通道（`desktop:getGpuInfo`）。
   - 自动区分开发态（`http://localhost:3000`）与打包态（`dist/index.html`）。
   - 提供安全 IPC 通道：`desktop:pickDirectory`（原生文件夹选择器）、`desktop:writeFile`（批量导出写盘）、`desktop:saveFileDialog`（单图与 `.lcp` 原生保存框）、`desktop:decodeRawFile`（后台线程分级原生 RAW 显影）。
   - 支持单实例锁与 Windows 文件关联双击 `.lcp` 工程直接打开。
2. **`electron/native/` & `electron/bin/`**
   - `electron/native/`（`litecanvas_libraw.cc`、`binding.gyp`、`build-native.mjs`）提供可选原生 C++ Node-API 多线程 LibRaw 插件编译入口；`electron/bin/` 内置 `dcraw` 原生可执行文件，并支持自动探测 `dcraw_emu`（OpenMP + SIMD）。
3. **`vite.config.ts` & `tsconfig.json`**
   - 已配置 `base: './'`，确保打包进 Electron `file://` 后所有 JS/CSS 与 `dist/src/assets/images/` 静态资源正常加载。
   - 已在 `tsconfig.json` 中排除 `release` 与 `electron` 目录，保证类型检查纯净。
4. **`src/utils/storage.ts`**
   - 已将内置示例照片路径统一为相对路径 `./src/assets/images/...`。
5. **`src/types/desktop.d.ts`、`src/components/Modals.tsx`、`src/App.tsx`**
   - 已接入 `window.litecanvasDesktop` 桌面桥接：在 Electron 中自动切换为原生导出目录选择、原生保存文件框与 `.lcp` 文件关联打开；在普通浏览器中自动保持原有下载与 File System Access API 兼容。
6. **`package.json`**
   - 已配置 `"main": "electron/main.cjs"`、`"electron:native"` / `"electron:dev"` / `"electron:pack"` / `"electron:build"` 脚本、`asarUnpack`（`electron/bin/**/*` 与 `electron/native/**/*.node`）以及 `electron-builder` 的 Windows `nsis`（安装包）与 `portable`（绿色单文件 `.exe`）+ `.lcp` 文件关联配置。

---

## 二、Windows 本地打包为 `.exe` 的操作步骤

在 Windows 本地项目根目录打开 **PowerShell / 终端**：

### 1. 确保项目依赖与打包依赖完整
你可以通过内置初始化命令一键安装 Electron 与打包器，或在项目根目录手动执行：

```powershell
npm install
npm run electron:setup
# 如需手动安装：npm install -D electron electron-builder
```

> 若网络下载 Electron 二进制较慢，可在 PowerShell 中先设置国内镜像再安装：
> ```powershell
> $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
> $env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
> ```

### 2. 可选：编译原生 C++ LibRaw Node-API 插件（提升 60MP+ RAW 解码速度）
若构建机已安装 LibRaw C++ 开发包（或设置环境变量 `LIBRAW_ROOT` 指向 SDK 目录），可执行：

```powershell
npm run electron:native
```

若未检测到本机 LibRaw SDK，脚本会自动安全跳过；桌面端运行时仍会按 `litecanvas_libraw.node` → 多线程 `dcraw_emu`（OpenMP + SIMD）→ 内置 `dcraw` → 内嵌全分辨率预览的顺序自动调度加速。

### 3. 本地启动 Electron 桌面窗口联调（可选）
```powershell
npm run electron:dev
```
该命令会自动启动 Vite 3000 端口服务并弹出独立的 LiteCanvas 桌面窗口。

### 4. 一键打包生成 Windows `.exe`
```powershell
npm run electron:build
```
（如果只想快速测试免安装目录版而跳过安装程序压缩，也可运行 `npm run electron:pack`。）

打包完成后，输出产物位于项目根目录下的 **`release/`** 文件夹：
- `LiteCanvas Setup 1.1.4.exe` — Windows 安装程序（支持选择安装路径、创建桌面快捷方式、自动关联 `.lcp` 工程文件）
- `LiteCanvas 1.1.4.exe` — 免安装绿色便携单文件 `.exe`（直接双击即可运行）

---

## 三、后续可选的桌面工程增强方向

1. **本地持久化扩展**：在现有多文档 IndexedDB 自动暂存之外，可在 Electron 主进程接入独立本地工作区索引目录（`%LOCALAPPDATA%\LiteCanvas\`）与更大体量原图文件句柄缓存。
2. **预构建原生 RAW 二进制分发**：在 Windows / macOS CI 中预编译并签名 `litecanvas_libraw.<platform>-<arch>.node` 与多线程 `dcraw_emu`（OpenMP），直接随安装包解包至 `app.asar.unpacked/electron/`。
3. **发布工程规范**：补充多分辨率 `build/icon.ico` 应用图标、Windows Authenticode 代码签名、崩溃报告收集与 `electron-updater` 自动更新通道。
