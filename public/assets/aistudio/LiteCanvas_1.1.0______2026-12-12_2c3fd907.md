# LiteCanvas 1.1.0 新版本分析（2026-12-12）

## 结论

`Downloads\litecanvas.zip` 不是小修补丁，而是 1.1.0：加入了 LibRaw WASM 全分辨率 RAW 显影、多文档工作区保存/自动暂存、关闭前确认、导出不清 dirty、批量导出同名去重等一批修复。

对本轮已经查清的问题：

- 已修复并能动态验证：P1-2、P1-3、P1-4、P1-5、P1-6、P2-13、P2-14。
- 部分修复：P1-1（桌面依赖/脚本仍有问题）、P2-1（代码增强但未实际启动 Electron GUI 验证）、P2-8（批量同名去重已加，但单次/跨批覆盖仍在）。
- 未修复/未变：P2-12 渐变蒙版点击即生成默认蒙版，`projectOps.ts` 未改，沿用旧行为。
- 新发现问题：`electron:dev`、`electron:pack` 两个 npm 脚本在 Windows 下都不能用；干净 zip 的 `npm test` 因测试夹具 `data:,` 变成 72/73（不是产品逻辑失败，换成有效 1×1 PNG 后 73/73）。

建议：不要把 1.1.0 直接当作“全部修复发布”。先修桌面脚本、导出覆盖语义和工作区 `.lcp` 打开时的 dirty 处理；P2-12 需要产品确认是设计还是缺陷。

> 补充：2026-12-11 / 2026-12-12 两份报告评审的是旧代码（App 尚无 1.1 的关闭确认/多文档自动暂存/历史 revision 修复；12-12 报告当时 package 也还缺 Electron 依赖）。1.1 zip 修掉了其中大多数 App 问题，但 16-bit 精度、导出元数据/ICC 部分、覆盖、P2-12、LCP 资产体积、E2E/可访问性/迁移仍未全修。合并后的统一总表见第 12 节；当前工作区与 zip 还有差异，也在第 12.6 节说明。

## 版本与测试环境

- 压缩包：`C:\Users\arondes\Downloads\litecanvas.zip`
- 大小：21,065,400 字节
- SHA-256：`9f209574e54ff30f962465868634d2d9b47db8757126d1a24322ffa5069e8a60`
- 版本：`1.1.0`
- 解压到测试目录：`C:\Users\arondes\AppData\Local\hermes\cache\scratch\litecanvas-new`
- 依赖安装：`npm install`（223 packages）；另手动 `npm install -D electron electron-builder` 才测桌面打包。
- 类型检查：`npm run lint` 通过。
- 构建：`npm run build` 通过（1710 modules，index JS 344.55 kB，含 libraw wasm 1.38 MB）。
- 测试：干净 zip `npm test` 为 72 通过 / 1 失败；把 `colorScience.test.ts` 里 `src: 'data:,'` 换成有效 1×1 PNG 后为 73/73 通过。
- 没有修改 `C:\Users\arondes\Desktop\pic`，也没有把新版本写回当前源码仓库；所有动态测试都在临时副本和测试浏览器会话中进行。

## 已修复并验证

| 问题 | 状态 | 证据 |
|---|---|---|
| P1-2 选片/评分不进入 dirty/history | 修复（代码 + 单元测试） | `App.tsx` 的 `handleSetRating`/`handleSetCullFlag` 都会 `historyManager.commit` 并把 `isDirty` 置 true；`npm test` 中 “HistoryManager records rating, cullFlag, and colorLabel transitions cleanly” 通过。本次未用 UI 点击评分按钮复测。 |
| P1-3 导出后清 dirty | 修复 + 动态验证 | 新 `handleExport` 只写文件，不再 `isDirty=false`。在“北欧峡湾日落”加文字图层后标签含“未保存修改”，执行单图导出并下载到 `lc-downloads2\北欧峡湾日落.jpg`，导出后标签仍含“未保存修改”。 |
| P1-4 关闭 dirty 无确认 | 修复 + 动态验证 | 新 `DirtyCloseConfirmModal` 与 `handleRequestCloseDocTab`：关闭带脏标签会弹出“关闭前是否保存项目更改？”，提供“保存 .lcp 并关闭 / 不保存直接关闭 / 取消”。另有 `beforeunload` 保护。 |
| P1-5 自动暂存只存活动文档 | 修复 + 动态验证 | `saveAutosaveWorkspace` 保存全部 `docs[]`、`activeDocIndex`、每文档 history/snapshots；`handleSaveWorkspaceLcp` 也保存整个工作区。动态测试中两文档都加文字图层、等 10 秒重载，恢复提示为“项目：窗边自然人像 等 2 个未保存标签页”，恢复后两个文档历史均为 `(2/2)` 且均有“添加文字图层”。 |
| P1-6 自动暂存/恢复丢图层与历史 | 修复 + 动态验证 | 同上：恢复后的“北欧峡湾日落”和“窗边自然人像”均为 `(2/2)`，历史含“打开示例”和“添加文字图层”，不再只恢复活动文档或丢图层。 |
| P2-13 DNG 位深/显影 | 修复 + 动态验证 | 新 Web 端用 `libraw-wasm-nothread` Worker 显影。加载 `Mlenny.com-Leica-Q3-RAW-sample.DNG` 后为 9536×6344（旧为 9520×6336 内嵌预览），信息面板显示“LibRaw 0.22.1 WASM 原生显影”“传感器位深 14-bit”“传感器原始尺寸 9536×6344”，文件 74.07 MB。 |
| P2-14 历史面板不刷新 | 修复 + 动态验证 | 新 `App` 用 `historyRevision` 参与 `historyView` memo；给 DNG 加文字图层、再调曝光 +0.20 后打开历史，显示 `(3/3)`，含“添加文字图层”和“调整曝光 (EV)”。 |
| P2-1 IPC 授权（代码层面） | 部分/代码增强，未动态启动 GUI | 新 `electron/main.cjs` 增加 `assertTrustedSender`、可信 origin、authorizedFiles/Dirs 白名单、512 MB 读取/64 MB 写入上限、realpath 与路径越界检查；RAW 主引擎为 worker_threads 内 LibRaw 0.22.1，dcraw 仅备用。未实际启动 Electron GUI 做 IPC 攻击/授权回归。 |
| P2-8 批量同名覆盖 | 部分修复 | 批量导出在单次 `handleExport` 内部用 `usedNames` 给同名文件加 `(2)` 后缀；Electron 主进程对 `deduplicate=true` 调用 `resolveUniqueOutputPath`。但单图导出、跨多次批量导出到同一目录仍可能覆盖；Web 目录句柄仍是 `getFileHandle(name,{create:true})` 直写，未做存在性冲突确认。 |

## 工作区 `.lcp` 保存验证

用“文件 → 保存整个工作区 (.lcp)”生成 `LiteCanvas_工作区.lcp`（约 106 KB），结构检查：

- `kind=workspace`，`docs.length=3`，`activeDocIndex=0`。
- 文档 0 “北欧峡湾日落”：2 层（image + text）、history 2 条、currentIndex 1。
- 文档 1 “窗边自然人像”：1 层、history 1 条。
- 文档 2 “石材静物手冲”：1 层、history 1 条。

这证明新版本的工作区保存不再只保存活动文档。注意：浏览器 harness 里用 `DOM.setFileInputFiles` 把这个文件注入 `.lcp` input 时，`input.files` 读出来是 0，故“保存后重新打开”这一步未完成动态验证；`serializeWorkspaceToLcp`/`parseProjectBundleFromLcp` 的多标签往返单元测试通过，`openLcpContent` 也支持 workspace 分支。不能把它写成“已实测重开”。

## 未修复、部分修复或新问题

### 1. `electron:dev` 缺 concurrently 入口（新的打包缺陷）

`electron/cli.mjs:39-53` 硬编码：

```js
path.join(path.dirname(require.resolve('concurrently/package.json')), 'dist/bin/concurrently.js')
```

但安装的 concurrently 10.1.0 的 bin 是 `dist/bin/index.js`，没有 `dist/bin/concurrently.js`。结果：

```text
npm run electron:dev
→ Error: Cannot find module '.../node_modules/concurrently/dist/bin/concurrently.js'
```

即使用户按 README 手动装了 electron/electron-builder，开发桌面模式仍失败。建议改用 `require.resolve('concurrently/package.json')` 对应的 bin，或直接调用 `node_modules/.bin/concurrently`。

### 2. `electron:pack` 因 `spawn EINVAL` 失败（新的打包缺陷）

`electron/cli.mjs:19-27` 用 `spawn(cmd, args, { shell: false })` 启动 `npm.cmd`。Windows 下 `.cmd` 批处理文件通常需要 `shell: true`（或改用 `npm`/PowerShell 可执行方式）。结果：

```text
npm run electron:pack
→ Error: spawn EINVAL at cli.mjs:21
```

绕过脚本直接执行 `npm run build && npx electron-builder --win --dir` 成功，生成 `release/win-unpacked`（约 492 MB，含 app.asar / app.asar.unpacked）。所以打包引擎本身可用，问题在 CLI 包装脚本。

### 3. `electron`/`electron-builder` 仍不在 package.json

zip 的 package.json 只声明 `concurrently`、`wait-on`，没有 `electron`、`electron-builder`。README 要求手动 `npm install -D electron electron-builder`。干净 `npm install` 后跑 `npm run electron:pack` 会先被 cli 提示缺依赖；装上后又遇到上面的脚本缺陷。要做到“克隆/解压 → npm install → npm run electron:pack”一条线，需要把这两个加 devDependencies（或提供可执行的一键安装脚本），并修复 cli。

### 4. 干净测试红：`colorScience.test.ts` 的 `data:,` 夹具

新 `isSafeProjectAssetSrc` 严格拒绝空/非法 data URI，`validateProjectStateSchema` 因此在 `.lcp` 往返测试中抛 “项目包含不受支持的外部或非安全素材路径”。测试里 `createProjectFromImage({ src: 'data:,' })` 只是占位素材，不是真实图片。

- 干净 zip：72 pass / 1 fail。
- 把夹具换成有效 1×1 PNG data URI：73/73 pass。
- 结论：这是测试夹具/CI 维护问题，不是产品功能回归；但发布前必须更新测试，否则 CI 恒红。

### 5. P2-8 只部分修复：单图/跨批仍可能覆盖

- 批量导出在同一调用内部去重，同名文档会变 `name (2).jpg`。
- 单图导出不检查同名已存在文件；`writeBlobToOutput` 的 Web 路径直接 `getFileHandle(filename,{create:true})` 覆盖；Electron 单图走 `deduplicate=false`，也直接 `fs.writeFile`。
- 连续两次批量导出到同一目录、文档名相同时，第二次仍可能覆盖第一次。
- 建议：所有写入统一走“存在则提示/自动加后缀”，或至少在导出前扫描目标目录并冲突确认；Electron 批量与单图走同一 dedupe 逻辑。

### 6. 打开工作区 `.lcp` 时若当前有 dirty 文档会追加，而不是替换

`openLcpContent` 逻辑：当前所有文档都不 dirty 才 `canReplaceWorkspace`；否则 `[...docs, ...loadedDocs]` 追加。用户从脏状态打开工作区文件，可能得到重复标签/混杂工作区，且没有 dirty 确认。单 `.lcp` 也总是 `openStateAsNewTab` 新建标签，不是“替换当前文档”。这需要产品确认打开语义（替换/追加/询问），至少要对 dirty 当前文档先确认。

### 7. P2-12 渐变蒙版行为未变

`src/engine/projectOps.ts` 未出现在本次 diff，`createLinearMask` 默认值仍是旧逻辑。新版本没有改“选工具即生成默认蒙版/应用 -0.40”的行为；这是否产品设计需确认，若手册仍写“拖动创建”，则冲突仍在。

### 8. 64 MB 写入上限与大 RAW 导出未测

`electron/main.cjs` 写导出/` .lcp` 上限 64 MB；Web 侧未见同等显式上限。9536×6344 的 16-bit TIFF/PNG 可能接近或超过 64 MB，尚未测试大 DNG 导出。建议确认 60MP 16-bit 输出是否会被拒绝，或改分块/流式/raise 限制并提示。

### 9. Electron GUI/IPC 动态未做

打包目录能生成，但本次没有成功启动 Electron GUI 做 IPC 授权、RAW 显影、文件对话框回归。`electron:dev/pack` 脚本缺陷也使自动化桌面测试更麻烦。建议修脚本后，用打包目录或 `electron .` 启动一次，验证：打开 DNG 是否 14-bit/全分辨率、导出不清 dirty、关闭 dirty 确认、工作区 `.lcp` 打开/替换、批量同名去重。

## 建议补救顺序

1. 修 `electron/cli.mjs`：concurrently 用正确 bin；`npm.cmd` 启动设 `shell: true`（或改用 `npm exec`），并给 `electron:pack` 增加清理/重试。
2. 把 `electron`、`electron-builder` 放 devDependencies（或文档明确为必装一步），确保 CI 干净安装可打包。
3. 更新 `colorScience.test.ts` 夹具为有效 data URI，恢复 73/73 绿色。
4. 统一导出写入冲突策略（单图、批量、跨批、Web/Electron），至少批量与单图共用 dedupe/确认。
5. 明确 `.lcp` 打开语义：工作区 dirty 时询问“替换/追加/取消”，单 `.lcp` 是否替换当前标签。
6. 产品确认 P2-12 默认蒙版是设计还是缺陷；如需拖动创建，改 `projectOps`/canvas pointer 逻辑并补手册。
7. 补 E2E：dirty 导出后仍 dirty、双文档自动暂存/恢复含图层和历史、工作区 `.lcp` 保存/重开、DNG 14-bit/全分辨率、历史面板在调参后刷新、Windows 桌面脚本启动与打包。

## 一句话结论

1.1.0 真正修掉了本轮最痛的“多文档自动暂存/恢复丢图层与历史”“导出清 dirty”“关闭不确认”“DNG 8-bit 假位深”“历史面板不刷新”等问题，但桌面 npm 脚本和导出覆盖/工作区打开语义还有新旧漏洞，不能宣称全部解决。

## 12. 汇总：2026-12-11 / 2026-12-12 两份报告与 1.1.0 状态

### 12.1 版本指向与口径（先澄清，避免混用）

- `LiteCanvas_全面测试与评审报告_2026-12-11.md`：旧基线，56 项引擎测试通过，主包 878.16 kB，Electron 依赖缺失，DNG 仍为 9520×6336 内嵌预览；缺陷为 P1-1..P1-6、P2-1..P2-14、P3-1..P3-2。
- `LiteCanvas_全面测试与评审报告_2026-12-12.md`：仍是旧代码/App，但增加了 Playwright 浏览器走查、Electron+dcraw RAW 矩阵、真实照片库 4 样本、LCP 16 MB 内嵌资产等实测；缺陷重排为 P0-1/P0-2、P1-1..P1-12、P2-1..P2-10、P3-1..P3-8。P0-1 对应 12-11 的 P1-2，P0-2 对应 P1-5/P1-6/P2-10，P1-10..P1-12 是 RAW 解码新增项。
- `Downloads\litecanvas.zip`（本次分析的 1.1.0）：App 已有关闭确认/多文档自动暂存/历史 revision/LibRaw WASM 等修复，但 package 仍缺 electron/electron-builder，`electron/cli.mjs` 有 concurrently 路径和 `npm.cmd` spawn 问题。
- 当前工作区 `C:\Users\arondes\Desktop\litecanvas` 的 package.json 已是 1.1.0 并带 electron/electron-builder/concurrently/wait-on、直接 scripts；但 `src/App.tsx` 仍是旧版（无 DirtyCloseConfirmModal/saveAutosaveWorkspace/serializeWorkspaceToLcp/historyRevision），electron main 用 dcraw_emu 且 exportBinary 已有元数据选项。所以“当前工作区”和“zip”不是同一完整状态：当前树修了打包依赖，zip 修了 App/RAW；不能把一个树的修复直接套到另一个树。

### 12.2 统一缺陷/风险总表（1.1 zip 视角）

| 报告 ID | 问题 | 1.1 zip 状态 | 证据/备注 |
|---|---|---|---|
| 12-11 P1-1 / 12-12 P1-1 | Electron 开发/打包依赖与脚本不可用 | 部分/未通过 | zip package 缺 electron/electron-builder；`electron:dev` 找不到 concurrently 的 `dist/bin/concurrently.js`（10.1.0 实际是 `dist/bin/index.js`）；`electron:pack` 执行 `spawn('npm.cmd', shell:false)` 报 EINVAL。直接 `npx electron-builder --win --dir` 可成功，生成约 492 MB win-unpacked。当前工作区已补依赖/直接 scripts，但 App 仍旧。 |
| 12-11 P1-2 / 12-12 P0-1 | 评分/精选/淘汰/色标不进入 dirty/history，`.lcp` 根状态与历史分叉 | 修复（代码 + 单元测试） | `handleSetRating`/`handleSetCullFlag` 都 commit 并置 dirty；`HistoryManager records rating, cullFlag...` 通过。本次未用 UI 点击评分按钮。 |
| 12-11 P1-3 / 12-12 P1-2 | 导出图片清除工程 dirty | 修复 + 动态验证 | 导出后标签仍含“未保存修改”，并下载到 `北欧峡湾日落.jpg`。 |
| 12-11 P1-4 / 12-12 P1-3 | 关闭 dirty 标签无确认 | 修复 + 动态验证 | `DirtyCloseConfirmModal`：保存 .lcp 并关闭 / 不保存直接关闭 / 取消；另有 beforeunload。 |
| 12-11 P1-5 / 12-12 P0-2 | 保存/自动暂存只存活动文档 | 修复 + 动态验证 | `saveAutosaveWorkspace`/workspace `.lcp` 含 3 文档；恢复提示“等 2 个未保存标签页”，两文档均 `(2/2)` 并保留文字图层。 |
| 12-11 P1-6 | 自动暂存/恢复丢图层与历史 | 修复 + 动态验证 | 恢复后北欧/窗边均 `(2/2)`，历史含“添加文字图层”，不再只恢复活动文档。 |
| 12-11 P2-1 / 12-12 P1-8 | Electron IPC 任意路径/未校验调用方 | 代码增强，GUI 未动态验证 | `assertTrustedSender`、origin 白名单、authorizedFiles/Dirs、512 MB 读/64 MB 写、realpath/越界检查；RAW 主引擎 LibRaw worker，dcraw 备用。未启动 Electron GUI 做越权回归。 |
| 12-11 P2-2 / 12-12 P1-4 | “保留 EXIF”未接入导出 | 部分修复 | zip App 把 `preserveExif` 传给 `exportProjectToBlob`；exportBinary 对 PNG/JPEG 写 EXIF/GPS（stripGps 可用），单元测试 “exportBinary embeds real ICC v2, EXIF/GPS...” 通过；但 canvasRenderer 的 TIFF 分支只写 DPI/bitDepth，未带 EXIF/GPS。需导出后文件级校验。 |
| 12-11 P2-3 / 12-12 P1-5 | ICC/色彩空间与输出不一致 | 部分修复 | PNG 路径会写 iCCP；exportBinary 有 ICC 构建；但 canvasRenderer 的 JPEG 调用未传 embedIcc/stripGps，TIFF 也未写元数据；Adobe RGB 到文件的转换仍缺，只有 canvas 色彩空间区分。 |
| 12-11 P2-4 / 12-12 P1-6 | 16-bit TIFF 实际是 8-bit 扩展 | 未修复 | exportBinary 仍是 `v16 = rgba[i] * 257`，有效精度仍 256 级；只改容器位深。 |
| 12-11 P2-5 / 12-12 P2-4 | 多页/全分辨率堆栈内存峰值 | 部分修复 | 新增/保留 stack memory budget guard 与“拒绝超额分配”单元测试；但分块/Tiled/Worker/预览降级未完成，大图压力未测。 |
| 12-11 P2-6 / 12-12 P1-7 | Film Lab Bloom/Halation 双向同缓冲读写 | 修复 | filmEngine 改为 tmp/out ping-pong：水平写 tmp、垂直读 tmp 写 out，下轮再交换；代码 diff 明确消除边读边写别名。 |
| 12-11 P2-7 | 统计/评分保存后被历史覆盖 | 与 P1-2 一并修复 | 同一事务/历史当前快照策略；单元测试覆盖 rating/cull/colorLabel。 |
| 12-11 P2-8 / 12-12 P2-1 | 批量导出同名静默覆盖 | 部分修复 | 同次批量内部 `usedNames` 加 `(2)`；Electron 批量 `deduplicate=true` 走 `resolveUniqueOutputPath`。单图、跨多次批量、Web 目录句柄仍可覆盖；无统一冲突确认。 |
| 12-11 P2-9 / 12-12 P2-3 | 恢复会话标记在用户选择前被清 | 修复 | App 以 `pendingRecovery`/`autosaveHydrated` 门控 dirty/自动存，只有恢复/明确放弃后才清理；未做“启动后立即关闭”E2E。 |
| 12-11 P2-10 / 12-12 P0-2（staging 部分） | staging 提升失败后最新包不可恢复 | 修复 | `saveAutosaveWorkspace` 先写 staging 再原子替换 active 并删 staging；`loadAutosaveBundle` 读 active+staging，按 savedAt 择优。 |
| 12-11 P2-11 / 12-12 P2-7 | 模态框期间全局快捷键仍作用底层 | 修复 | App 计算 `isAnyOverlayOpen`（modal/pendingRecovery/pendingCloseConfirm/stack/compare），非 Escape 直接 return；仅 Esc 关闭对应覆盖层。 |
| 12-11 P2-12 | 点击渐变蒙版工具即生成默认蒙版/应用 -0.40 | 未修复/未变 | `projectOps.ts` 未在 1.1 diff 中；默认值/交互沿用旧行为。需产品确认设计与手册。 |
| 12-11 P2-13 | DNG 信息面板 8-bit vs 14-bit | 修复 + 动态验证 | Web 用 libraw-wasm；DNG 9536×6344、14-bit、LibRaw WASM 原生显影；信息面板双处一致。 |
| 12-11 P2-14 | 历史面板调参后不刷新 | 修复 + 动态验证 | `historyRevision` 参与 memo；文字图层+曝光 +0.20 后历史 `(3/3)`，含“调整曝光 (EV)”。 |
| 12-11 P3-1 / 12-12 P2-10（部分） | `.lcp`/导入外部素材 URL 与资源上限 | 修复/部分 | `isSafeProjectAssetSrc` 拒绝外部/非法路径，测试覆盖；MAX_LCP/尺寸/图层/512 MB 读/64 MB 写上限已加；但 64 MB 写限制、大 RAW 导出/多帧压力未测。 |
| 12-12 P1-10 | 打包 dcraw 缺 libjasper/libjpeg，CR3/RAF 只能内嵌预览 | 修复（LibRaw WASM，动态验证） | zip `electron/rawWorker.cjs` 用 `libraw-wasm-nothread` 主引擎。直接运行 rawWorker：CR3 6742×4498、73.7 MB PNG、5.15 s；RAF 6246×4170、64.1 MB PNG、19.77 s；均 engine=libraw。 |
| 12-12 P1-11 | RAW 全解码后 PNG/IPC 主进程阻塞/内存峰值 | 部分修复 | 解码/编码移到 worker_threads，返回二进制 Buffer（不再 191 MB base64 dataURL）；但 DNG 仍生成 143.6 MB PNG、9.90 s；RAF 64.1 MB、19.77 s；内存/时间风险未消除，RAF 偏慢。 |
| 12-12 P1-12 | Web RAW 走内嵌预览，能力边界不透明 | 修复 + 动态验证 | Web libraw-wasm 全分辨率解码；DNG 9536×6344/14-bit/LibRaw WASM；信息面板显示引擎/位深/传感器尺寸。 |
| 12-12 P2-2 | 最近打开非 sample 仅存缩略图，重开非原文件 | 部分修复 | 桌面端 recent 记录 `filePath` 并经授权路径重开；Web 仍只有缩略图/记录，需明确提示。 |
| 12-12 P2-5 | 构建主包 878 kB 单 chunk | 修复 | 新 build 1710 modules，index JS 344.55 kB，Stack/Compare/Contact/Layout/Stats/Studio 懒加载为独立 chunk。 |
| 12-12 P2-6 | Vite `__dirname` 警告 | 修复 | 新 build 输出无该警告（配置/兼容已处理）。 |
| 12-12 P2-8 | 测试脚本未纳入 npm scripts | 修复 | zip/current package.json 已有 `test` 脚本（`tsx --test src/engine/*.test.ts`）。 |
| 12-12 P2-9 | README/产品元信息过期 | 修复 | zip README 重写为 LiteCanvas 实际功能/运行/打包/隐私说明。 |
| 12-12 P3-1 | 缺 UI/E2E/视觉回归 | 未修复 | 仍只有引擎单元测试 + 手动/Playwright 走查；zip 无可持续 Playwright 套件。 |
| 12-12 P3-2 | 缺导出文件级校验 | 部分 | exportBinary 单元测试覆盖 ICC/EXIF/GPS/TIFF 头/WebP 等；但未做全部格式/实际文件解析矩阵（尤其 TIFF 元数据、JPEG ICC、16-bit 精度）。 |
| 12-12 P3-3 | 可访问性基线不足 | 未修复/未验证 | 无人工/自动 a11y 审计；ARIA/焦点/对比度仍需补。 |
| 12-12 P3-4 | i18n/编码一致性风险 | 未验证 | 统一 UTF-8/乱码清理未做自动检查。 |
| 12-12 P3-5 | 性能监测缺失 | 未修复 | 无导出/渲染/堆栈耗时与内存峰值基准；RAW 仅有本次离线实测。 |
| 12-12 P3-6 | RAW 解码可观测性不足 | 部分 | InfoTab 显示 LibRaw/dcraw/位深/传感器尺寸/警告；失败回退有 warning，但统一诊断页/能力矩阵未做。 |
| 12-12 P3-7 | 错误边界与崩溃上报缺失 | 未修复 | 无 React Error Boundary/本地诊断包/崩溃收集。 |
| 12-12 P3-8 | 预设/配方/工程版本迁移不完整 | 部分 | 有 schema/version/安全校验和 `.lcp` 往返测试；缺旧 schema/预设/配方迁移矩阵与回滚。 |
| 12-12 补充 | DNG 74 MB 保存 `.lcp` 变 16 MB（base64 内嵌 JPEG/预览） | 未修复/未测 | 1.1 仍用 `ensureProjectAssetsSerializable` 把 blob 转 data URL 内嵌；DNG 全分辨率解码后 `.lcp` 可能更大，未实测。需资产外部化/引用/压缩/体积提示。 |
| 12-11/12 补充 | 打开工作区 `.lcp` 时 dirty 当前文档会追加而非替换 | 未修复/产品语义 | `openLcpContent` 仅在全文档不 dirty 才 replace；否则 append；单 `.lcp` 也新建标签。需明确替换/追加/询问。 |
| 12-11/12 补充 | 64 MB 写入上限与大 RAW/16-bit 导出 | 未测 | 64 MB 写限制可能拦截大 TIFF/PNG；9536×6344 16-bit 输出未测。 |

### 12.3 1.1 仍未解决/优先处理

1. **P1-1 打包脚本/依赖（zip）**：`electron:dev` concurrently 路径错误，`electron:pack` `npm.cmd` EINVAL；package 缺 electron/electron-builder。当前工作区已补依赖/直接 scripts，但 App 仍旧，不能视为整树修复。
2. **P2-4 16-bit TIFF 假精度**：仍是 8-bit×257，容器 16-bit 但有效精度 8-bit；要么改文案/禁用，要么真 16-bit 管线。
3. **P2-2/P2-3 导出元数据/ICC 部分接入**：PNG EXIF/ICC 可做，JPEG ICC/stripGps、TIFF EXIF/ICC 缺失；Adobe RGB 转换仍缺。需要逐格式文件级校验。
4. **P2-8 覆盖**：单图/跨批/Web 目录句柄仍可静默覆盖；应统一 dedupe/冲突策略。
5. **P2-12 默认渐变蒙版**：未改，需产品确认设计或改为拖动创建。
6. **LCP 资产内嵌体积**：DNG 全分辨率/大图 `.lcp` 可能极大（74 MB DNG 旧实测 16 MB，1.1 可能更大）；需外部资产/引用/压缩/体积预警。
7. **P1-11 RAW 内存/时间**：worker+binary 已改善，但 DNG 143.6 MB PNG/9.9 s、RAF 64.1 MB/19.8 s；大 RAW/多帧仍需分块、预览优先、内存预算。
8. **P3-1/P3-3/P3-5/P3-7/P3-8**：E2E/视觉回归、可访问性、性能监测、错误边界/崩溃、预设/工程迁移仍未完成。
9. **工作区 `.lcp` 打开语义**：dirty 当前文档会追加而非替换；单 `.lcp` 也新建标签，需产品确认并加确认。
10. **64 MB 写限制/大导出**：确认 60MP 16-bit TIFF/PNG 是否被拒绝，必要时分块/流式/raise 并提示。

### 12.4 1.1 已修复（合并后）

- P1-2 评分/精选/淘汰/色标进入 dirty/history（代码 + 单元测试）。
- P1-3 导出不清 dirty（动态验证：导出后标签仍 dirty）。
- P1-4 关闭 dirty 确认（动态验证：保存/放弃/取消弹窗）。
- P1-5 工作区/自动暂存多文档（动态：2 文档恢复均 2/2；workspace `.lcp` 3 文档）。
- P1-6 恢复保留图层/历史（动态：两文档 2/2，含“添加文字图层”）。
- P2-6 / 12-12 P1-7 Film Lab blur 双缓冲修复（代码 diff）。
- P2-9 恢复标记生命周期（代码：pendingRecovery 门控）。
- P2-10 staging 失败恢复（代码：staging→active，读取 active+staging）。
- P2-11 / 12-12 P2-7 模态框快捷键隔离（代码：isAnyOverlayOpen）。
- P2-13 DNG 14-bit/全分辨率（动态：9536×6344、LibRaw WASM）。
- P2-14 历史面板刷新（动态：3/3）。
- P1-10 / 12-12 P1-10 CR3/RAF 全解码（LibRaw WASM；rawWorker 实测）。
- P1-12 / 12-12 P1-12 Web RAW 全分辨率（libraw-wasm；动态 DNG）。
- 12-12 P2-5 包体积/懒加载、P2-6 Vite 警告、P2-8 test 脚本、P2-9 README（构建/包证据）。
- P3-1 外部 URL 安全校验、P3-2 部分资源上限（代码/测试；大导出未测）。

### 12.5 RAW 实测补充（1.1 zip `electron/rawWorker.cjs` + libraw-wasm）

| 文件 | 引擎 | 输出尺寸 | PNG 大小 | 耗时 |
|---|---|---|---|---|
| Canon EOS R CR3 | libraw | 6742×4498 | 73,739,425 B | 5.15 s |
| Fujifilm X-T4 RAF | libraw | 6246×4170 | 64,062,857 B | 19.77 s |
| Nikon Z6 NEF | libraw | 6064×4040 | 53,446,525 B | 4.47 s |
| Leica Q3 DNG | libraw | 9536×6344 | 143,641,773 B | 9.90 s |

结论：

- 12-12 报告的“CR3/RAF 因 dcraw 缺 libjasper/libjpeg 只能内嵌预览”在 1.1 zip 中已由 LibRaw WASM 主引擎解决；CR3/RAF 均能全解码。
- 但 P1-11 的内存/时间问题没有彻底消除：DNG 仍产生 143.6 MB PNG、9.9 s；RAF 19.8 s 且 64 MB PNG。worker_threads + 二进制 Buffer 避免了主进程同步 deflate/base64，但大 PNG/IPC/渲染端内存仍是风险。
- Web 端 DNG 已实测 9536×6344、14-bit、LibRaw WASM，P1-12 修复。
- 12-12 的真实照片库测试（667 文件，4 样本，导出/LCP 到 temp）是旧代码只读流程结论；1.1 没有改变导入/资产内嵌策略，`pic` 仍只读，相关约束应保留。

### 12.6 当前工作区 vs zip（重要）

- 当前工作区 `package.json` 已是 1.1.0，devDependencies 含 electron/electron-builder/concurrently 9.2.5/wait-on 8.0.5，scripts 直接用 `concurrently`/`wait-on`/`electron-builder`，没有 zip 的 cli.mjs 包装缺陷。因此 12-12 报告的“依赖缺失”在当前树已过时。
- 但当前 `src/App.tsx` 仍是旧版：无 `DirtyCloseConfirmModal`、`saveAutosaveWorkspace`、`serializeWorkspaceToLcp`、`historyRevision`，即 P1-4/P1-5/P1-6/P2-14 的 App 修复未并入。当前 electron main 用 dcraw_emu（LibRaw 兼容），不是 zip 的 libraw-wasm worker；exportBinary 已有 preserveExif/embedIcc/stripGps 选项，但 canvasRenderer 的 TIFF/JPEG 接入仍有限。
- 所以：如果目标是“当前工作区”，要先把 zip 的 App/存储/RAW 修复并入，再补打包脚本/测试；如果目标是“zip 1.1.0”，要先修 cli/依赖/测试夹具/导出覆盖，不能假设 App 修复已在当前树。建议以一个明确基线（zip 或当前树）合并，避免两套修复互覆盖。