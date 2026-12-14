# Changelog

## 1.1.2 (2026-12-14)

### 功能补全
- **原图临时预览与对比浮层**：支持按住反引号键（`` ` ``）随时查看原图并在松开时恢复、按 `Shift + \` 循环切换对比模式；开启对比时显示顶部悬浮控制条（支持一键切换全图切换 / 双栏并排 / 左右滑动分割线），并自动隐藏图层变换框控制点防遮挡；导出弹窗内置 Before / After 实时小图对比预览。
- **局部画笔蒙版闭环**：支持「添加涂抹 / 擦除减选」双向笔刷模式、「清空笔触」、「复制蒙版」、「重置参数」，以及蒙版列表双击或点击铅笔图标内联重命名。
- **导出预设、快速复导与元数据策略**：内置「社媒发布 JPEG」「全尺寸存档 JPEG」「16-bit 印刷级 TIFF」「轻量网页 WebP」4 套常用导出预设及自定义预设持久化保存；支持长边限制缩放（`限制长边`）、`Ctrl + Shift + E` 按上次参数快速再次导出、元数据与隐私策略摘要预览卡，以及多图层文档下的 EXIF 来源图层选择器。
- **批量导出进度与批量同步调色**：批量导出支持 `{name}` / `{index}` / `{date}` 文件名模板、实时进度条、取消剩余任务与失败项单键重试；胶片栏新增「同步调色」按钮，可将当前照片调色参数批量同步到多选或其余工作区照片。

### 性能增强
- **字节预算 LRU 渲染缓存与 Web Worker 异步管线**：引入带内存预算管控（128 MB / 24 项处理缓存 + 96 MB / 10 项原图缓存）的 `ByteBudgetLruCache`，关闭标签页自动回收对应缓存；核心像素滤镜/调色迁移至 Web Worker（Transferable 零拷贝传递，异常时自动回退同步路径），并支持 `requestAnimationFrame` 合并与 `AbortController` 取消过期渲染。
- **交互分级与增量持久化**：拖拽滑块期间自动启用二分降采样预览并节流直方图重算；多标签页 IndexedDB 自动暂存按文档 `revision` 增量跳过未修改文档，缩略图生成改为并发上限为 `2` 的排队调度。

### 问题修复与工程规范
- **超大本地资源暂存反馈与构建卫生**：补全 `.gitignore` 忽略规则与 `electron/cli.mjs` 直接执行防护；多图层导出时精确解析首选/指定 EXIF 图层来源；当本地 `blob:` 资源超过 20 MB 内联上限而无法跨刷新持久化时，在自动暂存与恢复提示中明确告知受影响文件名。

## 1.1.1 (2026-12-13)

### 修复与改进
- **JPEG 导出 ICC 去重与 EXIF/GPS 完整性**：修复 `injectJpegMetadata` 未清理 Chromium `canvas.toBlob` 默认嵌入 `APP2/ICC_PROFILE` 导致导出产生双 ICC 段的问题，并清理旧 `APP1/Exif` 与重复 `APP0/JFIF` 段；补充 `APP1/Exif` + `stripGps` + 单 ICC 段往返单元测试。
- **`.lcp` 素材 URI 安全校验收紧**：将 `SAFE_RASTER_DATA_URI_RE` 收紧为要求 `;base64,` 及合法 Base64 编码负载，拒绝畸形 `data:image/...` URI 并补齐反向校验测试。
- **单元测试夹具有效性**：将全部引擎测试中的占位 Base64 PNG/JPEG 夹具替换为可真实解码的 2×2 RGBA PNG，并在 `colorScience.test.ts` 中增加 `zlib.inflateSync` 解码断言。
- **Electron CLI 与桌面交互修复**：
  - `electron/cli.mjs` 改为从 `concurrently/package.json`、`wait-on/package.json`、`electron/package.json`、`electron-builder/package.json` 动态解析 CLI 入口（兼容 `concurrently` v9/v10 及含空格路径）。
  - Windows 下执行 `.cmd` 命令自动启用 `shell: true`，避免 Node.js `spawn(..., { shell: false })` 触发 `EINVAL`；新增 `npm run electron:setup` 一键安装桌面开发依赖。
  - 修复 `desktop:pickFilesDialog` 接收并使用弹窗选项参数（`title`、`multiple`、`filterMode`）。
  - 修复桌面拖拽路径授权：未通过 `authorizeDroppedFile` 校验时不保留原始路径，并在画布支持多文件同时拖入打开。
- **多文档自动暂存体积保护与构建卫生**：
  - 为 IndexedDB 多标签页自动暂存增加 `blob:` -> `data:` 缓存、单资源 20 MB 内联上限与 48 MB 总预算裁剪。
  - 构建阶段自动剔除 `dist/assets/aistudio/` 临时附件目录，避免混入发布产物。

## 1.1.0 (2026-12-12)
- 集成 LibRaw 0.22.1（`libraw-wasm-nothread`）Web Worker 与桌面端 Worker 全分辨率 RAW 显影。
- 新增三向色彩分级（Shadows/Midtones/Highlights）、Point Color 点颜色取样、Texture 纹理与 Dehaze 去雾、Bloom 联动。
- 新增联系表（Contact Sheet）、双联画/三联画/作品集排版与多帧堆栈（Stack Studio）。
- 支持多文档工作区 `.lcp` 保存、IndexedDB 分阶段自动暂存及关闭未保存修改确认。
