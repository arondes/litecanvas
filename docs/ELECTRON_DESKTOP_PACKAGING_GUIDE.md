# LiteCanvas Electron 本地打包 `.exe` 与桌面化改造指南

**适用对象：** 基于当前仓库（React + TypeScript + Vite + Electron）在 Windows 本地打包生成独立 `.exe` 桌面应用  
**当前状态：** 仓库内已全部完成 Electron 入口脚本、桌面端 IPC 适配、Vite 相对路径与 `package.json` 打包配置，可直接在本地安装打包依赖并构建 `.exe`。

---

## 一、已完成的代码与工程改造清单

1. **`electron/main.cjs` & `electron/preload.cjs`**
   - 启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，隐藏默认系统菜单栏。
   - 自动区分开发态（`http://localhost:3000`）与打包态（`dist/index.html`）。
   - 提供安全 IPC 通道：`desktop:pickDirectory`（原生文件夹选择器）、`desktop:writeFile`（批量导出写盘）、`desktop:saveFileDialog`（单图与 `.lcp` 原生保存框）。
   - 支持单实例锁与 Windows 文件关联双击 `.lcp` 工程直接打开。
2. **`vite.config.ts` & `tsconfig.json`**
   - 已配置 `base: './'`，确保打包进 Electron `file://` 后所有 JS/CSS 与 `dist/src/assets/images/` 静态资源正常加载。
   - 已在 `tsconfig.json` 中排除 `release` 与 `electron` 目录，保证类型检查纯净。
3. **`src/utils/storage.ts`**
   - 已将内置示例照片路径统一为相对路径 `./src/assets/images/...`。
4. **`src/types/desktop.d.ts`、`src/components/Modals.tsx`、`src/App.tsx`**
   - 已接入 `window.litecanvasDesktop` 桌面桥接：在 Electron 中自动切换为原生导出目录选择、原生保存文件框与 `.lcp` 文件关联打开；在普通浏览器中自动保持原有下载与 File System Access API 兼容。
5. **`package.json`**
   - 已配置 `"main": "electron/main.cjs"`、`"electron:dev"` / `"electron:pack"` / `"electron:build"` 脚本以及 `electron-builder` 的 Windows `nsis`（安装包）与 `portable`（绿色单文件 `.exe`）+ `.lcp` 文件关联配置。

---

## 二、Windows 本地打包为 `.exe` 的操作步骤

在 Windows 本地项目根目录打开 **PowerShell / 终端**：

### 1. 确保项目依赖与打包依赖完整
你已经在本地安装过 Electron；为确保 `electron-builder` 能正常读取版本并执行打包，请在项目根目录执行：

```powershell
npm install
npm install -D electron electron-builder concurrently wait-on
```

> 若网络下载 Electron 二进制较慢，可在 PowerShell 中先设置国内镜像再安装：
> ```powershell
> $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
> $env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
> ```

### 2. 本地启动 Electron 桌面窗口联调（可选）
```powershell
npm run electron:dev
```
该命令会自动启动 Vite 3000 端口服务并弹出独立的 LiteCanvas 桌面窗口。

### 3. 一键打包生成 Windows `.exe`
```powershell
npm run electron:build
```
（如果只想快速测试免安装目录版而跳过安装程序压缩，也可运行 `npm run electron:pack`。）

打包完成后，输出产物位于项目根目录下的 **`release/`** 文件夹：
- `LiteCanvas Setup 1.1.0.exe` — Windows 安装程序（支持选择安装路径、创建桌面快捷方式、自动关联 `.lcp` 工程文件）
- `LiteCanvas 1.1.0.exe` — 免安装绿色便携单文件 `.exe`（直接双击即可运行）

---

## 三、后续建议补充的 Electron 专项文档规划

当前代码已完成 **阶段 A（纯前端 Vite + Electron 桌面化打包）**。若后续进入长期迭代，建议按需继续补充以下 3 份专项文档：

1. **《Electron 桌面端 IPC 安全与本地持久化规范》**：使用 Electron 主进程本地目录 + SQLite WAL（`%LOCALAPPDATA%\LiteCanvas\`）替换现有浏览器 IndexedDB 自动暂存，增加批量导出覆盖确认与失败重试报告。
2. **《Electron + C++20 N-API 原生图像引擎桥接规范》**：将《核心数据模型与图像处理引擎技术设计说明书（V1.2）》中**零 Qt 依赖**的纯 C++20 `core/` + `image/` + `modules/` 封装为 Node-API（`.node`）插件或后台 Worker 进程接入 Electron，解决 45MP RAW（LibRaw）、LittleCMS2 色彩管理与 OpenCV 堆栈高性能计算。
3. **《Electron 发布工程规范》**：覆盖 `build/icon.ico` 多分辨率图标、Windows 代码签名、崩溃报告（CrashReporter）与 `electron-updater` 自动更新流程。
