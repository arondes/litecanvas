# LiteCanvas `v1.1.4`

轻量级、非破坏性、纯本地运行的摄影后期与图像编辑工作台（Web + Electron 桌面端）。

## 核心特性

- **WebGL2 GPU 加速管线与 60MP+ 高性能交互**：
  - 覆盖基础光影、RGB/分通道曲线、8 色域 HSL、点颜色（Point Color）取样、三向色彩分级（Color Grading）、纹理/清晰度/去雾（Dehaze）、局部蒙版（线性/径向/画笔添加与擦除）、局部修图与透视几何校正。
  - `WebGL2ColorEngine` 承担核心逐像素调色、多 Pass 锐化/清晰度及 Film Lab 胶片 Shader 计算（含 Stage 1C RAW 显影控制）；放大到 `100% / 200% / 400%` 检查细节时启用可视视口 **ROI 局部裁剪计算**，配合 Web Worker、字节预算 LRU 缓存、交互降采样预览与增量自动暂存保持高像素流畅体验。
- **多级 16-bit RAW 显影引擎与专业显影参数面板**：
  - 支持 `NEF / ARW / CR2 / CR3 / RAF / DNG / ORF / RW2 / PEF`。Web 端在独立 Web Worker 运行 **LibRaw 0.22.1**（默认 `outputBps: 16` 保留 16-bit 传感器中间缓冲）；Electron 桌面端优先调用原生 C++ Node-API（`litecanvas_libraw.node`）与多线程 `dcraw_emu`（OpenMP + SIMD），依次回退内置 `dcraw` 与内嵌全分辨率预览。
  - 右侧「调色」面板在 RAW 图层下提供 **「RAW 显影参数 (16-bit 线性)」** 折叠区（高光恢复、黑点/白点、白平衡预设、去马赛克算法 `AHD / DCB / DHT / Linear`、中性基线开关及传感器重解码）；单图层 16-bit RAW 导出 TIFF 时直通 `applyProfileToPixels16` 真 16-bit 管线。
  - RAW 解码产出的 RGBA 直接通过 `createImageBitmap`（`litecanvas-bitmap://`）注册并上传 GPU 纹理，跳过中间 PNG 编解码开销，并在「信息」面板标注解码引擎、显影阶段与 GPU 渲染状态。
- **DAM Lite 照片库与智能收藏夹（`Shift + D`）**：
  - 支持工作区已打开照片与本地文件夹批量扫描合并浏览，内置持久缩略图缓存、6 组实时计数智能收藏夹（全部照片、RAW 原片、精选、五星大片、高感光度 ISO ≥ 800、未评定）、关键词/星级/色标筛选与多维度排序，以及直接评星、标旗（精选/拒绝）、设置 5 色标签并一键载入主编辑器。
- **Film Lab 胶片实验室**：30+ 年代胶片响应仿真，支持颗粒、Halation、Bloom（与基础调色联动）、褪色、漏光、暗角、划痕灰尘与自定义配方导出（主流组合由 WebGL2 GPU 实时加速）。
- **Stack Studio 多帧堆栈**：传统计算机视觉对齐融合（景深合成、HDR 去重影曝光融合、多帧中值/Sigma Clip 降噪、星轨最大值/滤色叠加，支持代理配准+全尺寸对齐输出）。
- **选片、对比、批量同步与专业导出**：
  - 支持按住 `` ` `` 临时看原图、顶部悬浮对比 HUD、多图对比选片（并排/A-B/闪烁/细节网格）、联系表网格与 PDF 导出、双联画/三联画/白边作品集排版、EXIF 摄影统计与胶片栏一键批量同步调色。
  - 支持导出预设与自定义预设、`Ctrl + Shift + E` 快速复导、Before/After 导出对比预览、多图层 EXIF 来源选择、元数据隐私策略预览、批量命名模板（进度/取消/重试），以及带 DPI、ICC（sRGB / Display P3 / Adobe RGB）和 EXIF 的 JPEG/PNG/WebP/TIFF（含真 16-bit RAW 管线 / 16-bit 容器模式标识）与 `.lcp` 非破坏工程文件。

## 本地运行与测试

```bash
# 安装依赖
npm install

# 启动 Web 开发服务器（默认端口 3000）
npm run dev

# 类型检查
npm run lint

# 运行引擎单元测试
npm test

# 构建生产包
npm run build
```

## Electron 桌面端开发与打包

首次使用桌面模式或 Windows 打包可执行一键桌面依赖初始化（详见 `docs/ELECTRON_DESKTOP_PACKAGING_GUIDE.md`）：

```bash
npm run electron:setup
npm run electron:native   # 可选：若本机已安装 LibRaw C++ SDK，编译原生多线程 Node-API 插件
npm run electron:dev
npm run electron:pack
npm run electron:build
```

## 隐私与安全说明

- **100% 本地处理**：所有像素运算、RAW 显影、EXIF 解析与工作区自动暂存均在本地执行，不会上传照片或元数据到外部服务器。
- **IPC 路径授权边界**：桌面端主进程仅读写用户经系统对话框或拖拽授权的文件/目录路径，并强制校验文件扩展名与体积上限。
