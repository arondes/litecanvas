# LiteCanvas 核心数据模型与图像处理引擎技术设计说明书

**文档版本：** Architecture Spec V1.2（依据 V1.1 评审报告全面修订，完成 P0 项 `N01–N08` 与 P1 项 `A11–A22`）  
**目标平台：** Windows 11 x64（保持纯 C++20 核心层跨平台可编译，预留 macOS 扩展能力）  
**技术栈：** C++20 + Qt 6.12 LTS Widgets（评估 `6.12.0 LTS`；色彩接口最低要求 `>= 6.8`）+ CMake + MSVC + GoogleTest  
**文档状态：** POC-01 / POC-02 / POC-03 验证启动版（待三项 POC 与专项测试通过后正式冻结为最终 M0 不可变基线）  

> **专项规范拆分规划**：本说明书冻结全局架构、核心数据语义、管线作用域与模块边界；实施过程中同步拆分出四份子规范：`① 图像处理算法规范`、`② 非破坏性编辑与历史系统规范`、`③ Stack Studio 算法规范`、`④ 图像质量与性能测试规范`。

---

## 一、总体架构与核心冻结条款

### 1.1 架构分层与纯 C++20 核心隔离

工程严格划分五层，依赖方向**只能由上向下**：

```text
app/ (Qt 6 Widgets UI 层：界面渲染、交互控制器、Qt 信号槽线程桥接)
  ├── 依赖 ──> modules/ (独立算法业务引擎：auto_adjust, film_lab, stack_studio, retouch, batch)
  ├── 依赖 ──> core/    (纯 C++20 领域层：严禁 Qt 类型、Win32 API、HWND 或 Direct3D)
  └── 依赖 ──> platform/ (平台服务层：IPlatformDisplayService, 原子文件替换, MiniDump)
                   ▲
core/ & modules/ ──┴── 依赖 ──> image/ (纯 C++20 高性能像素算子、IO、LibRaw、LittleCMS2、缓存)
```

**并发与平台约束：**
1. **`core/`、`image/`、`modules/` 零 Qt / 零 Win32 依赖**：只使用 C++20 标准库（`std::string`、`std::vector`、`std::variant`、`std::span`、`std::filesystem`）及声明的跨平台 C/C++ 库；平台能力统一经由 `platform/include/` 纯虚接口注入。
2. **统一并行控制（解决 P1-10）**：由 `TaskManager` 独占管理 C++20 工作线程池；默认关闭 OpenCV 内部隐式多线程扩展（`cv::setNumThreads(1)` 或受控专用池），防止 `TaskManager × OpenCV` 嵌套线程爆炸。
3. **跨平台编译守卫**：CI 定期在非 Windows 环境（Linux/Clang）对 `core/`、`image/`、`modules/` 执行无 UI 编译与单元测试。

### 1.2 核心架构冻结条款（`ARCH-01` 至 `ARCH-14`）

- **`ARCH-01` 单一真相源**：UI、历史、快照、`.lcp` 工程、预览与导出均以 `EditState` 为唯一数据源。
- **`ARCH-02` 预览与导出同源管线**：共享同一 `PipelinePlan` 定义与算子数学实现，仅分辨率与重采样核按目标切换。
- **`ARCH-03` 原始素材只读**：原始图像与 RAW 数据不可变；一切编辑以非破坏性参数或稀疏增量数据存储。
- **`ARCH-04` 传统算法边界**：首发全部自动调整、修图、胶片与堆栈均基于确定性传统算法，不依赖 AI 模型。
- **`ARCH-11` `EditState` 身份与 `Revision` 分离**：`EditState::stateId`（UUID）表征内容身份，用于判断 `isDirty()`；`ImageDocument::stateRevision_` 单调递增，用于并发控制与缓存版本判定。
- **`ARCH-12` 渲染通道隔离**：`CanvasPreview`、`Thumbnail`、`Histogram`、`FullExport`、`StackPreview` 各自拥有独立请求序列通道；后台主动导出使用发起时捕获的不可变状态，不因后续 UI 调参而被误取消。
- **`ARCH-13` 色彩处理语义完整**：每个 `ProcessingNode` 必须显式声明输入/输出色彩空间、Alpha 预乘约定、HDR 数值范围及输出变换责任，**严禁重复隐式色彩转换**。
- **`ARCH-14` 素材与缓存生命周期隔离**：源素材（永不自动删除）、派生素材（可按参数重算）、临时 Tile 缓存与用户可见合成结果各自独立生命周期；清理缓存不得破坏工程可恢复性。

### 1.3 统一错误返回与任务取消模型（解决 P1-09）

由于 **C++20 尚不包含 `std::expected`（C++23 引入）**，统一在 `core/common/result.hpp` 提供自研轻量 `Result<T, EngineError>` 与 `CancelToken`：

```cpp
struct EngineError {
    int32_t code = 0;
    std::string category;   // "io" | "raw" | "color" | "pipeline" | "stack" | "project" | "memory"
    std::string message;
    bool recoverable = true;
};

template <typename T>
using EngineResult = Result<T, EngineError>;
```

所有跨模块接口必须统一支持：**输入参数校验、进度回调（0.0–1.0）、`CancelToken` 中断检测、`EngineError` 结构化返回**。

---

## 二、核心数据模型与资产生命周期

### 2.1 Workspace、DocumentSession 与 AssetManager

```text
Workspace（多标签运行态容器）
  ├── AssetManager（全局素材注册表与生命周期管理器）
  │     ├── ImageAssetDescriptor（不可变源素材描述、路径、SHA-256、EXIF、相机支持分级）
  │     ├── DerivedAsset（堆栈派生结果资产：记录 sourceAssetIds 与 definitionHash）
  │     ├── DecodeCache（可淘汰/可重算的整图解码缓冲，由 MemoryManager 统一管辖）
  │     └── 引用计数表（追踪 EditState / HistoryManager / SnapshotManager / StackDocument 引用）
  │
  └── DocumentSession[]（单标签会话）
        ├── ImageDocument（编辑文档根，绑定唯一 .lcp 工程文件）
        │     ├── std::shared_ptr<const EditState> currentState_
        │     ├── UUID savedStateId_
        │     ├── uint64_t stateRevision_
        │     ├── HistoryManager
        │     └── SnapshotManager
        └── DocumentViewState（非历史视图态：选中图层、激活工具、缩放、平移、对比模式、剪切警告模式）
```

**垃圾回收安全边界（解决 A21 / P1-12）**：严格区分 `SourceAsset GC` 与 `DerivedCache GC`。
- **首发仅自动执行 `DerivedCache GC`**：仅清理零引用或可重建的派生/中间缓存文件；
- **硬性禁删规则**：用户原始磁盘文件**永远禁止自动删除**；凡被当前 `EditState`、`HistoryEntry`、`Snapshot` 或 `StackDocument` 引用的源素材及派生定义均禁止清理。

### 2.2 `EditState` 与 `ImageDocument::isDirty()` 修正（解决 N01 / A01）

```cpp
struct SchemaVersion {
    uint16_t major = 2;
    uint16_t minor = 0;
    uint16_t patch = 0;
};

struct EditState {
    UUID stateId;                                        // 唯一内容身份标识，每次实际编辑产生新 UUID
    SchemaVersion stateSchemaVersion{2, 0, 0};           // EditState 数据结构版本（区别于包格式版本）
    CanvasSpec canvas;                                   // 画布宽高、DPI、背景、有效裁剪框
    std::vector<std::shared_ptr<const Layer>> layers;    // Copy-on-Write 不可变共享图层列表
    std::shared_ptr<const StackDocument> stackDocument;  // 可选：堆栈工程定义
    std::optional<FilmEffectsConfig> documentFilmEffects;// 文档级胶片质感（颗粒/漏光/暗角/光晕等）
};

class ImageDocument {
public:
    // 正确语义：Save(S3) -> Edit(S4) -> Undo(S3) 后 stateId 回归 savedStateId_，isDirty() == false
    bool isDirty() const {
        return currentState_->stateId != savedStateId_;
    }

    // 异步保存回调：仅当后台保存成功落盘后更新为"当时捕获的 stateId"，不覆盖后续新编辑
    void markStateSaved(UUID capturedSavedStateId) {
        savedStateId_ = capturedSavedStateId;
    }

private:
    std::shared_ptr<const EditState> currentState_;
    UUID savedStateId_;
    uint64_t stateRevision_ = 0;                         // 每次变化递增，仅服务于 RDG 与异步预览防陈旧
};
```

> **必测回归场景**：`保存(S3) → 修改(S4) → 撤销回(S3) → 校验 isDirty() == false`；以及 `后台发起保存(S3) → 用户继续编辑至(S4) → 保存(S3)完成 → 校验 isDirty() == true`。

### 2.3 `Layer` 与 `WhiteBalanceParams` 统一（解决 N02 / P1-05）

```cpp
enum class WhiteBalanceMode { AsShot, Auto, Custom, Daylight, Cloudy, Tungsten, Fluorescent };

struct WhiteBalanceParams {
    WhiteBalanceMode mode = WhiteBalanceMode::AsShot;
    float temperatureKelvin = 5500.0f;                   // 绝对或相对偏移依据输入类型解释
    float tint = 0.0f;                                   // [-100, +100]
    std::optional<std::array<float, 4>> customMultipliers;// RAW 显影 4 通道增益乘数 (R, G1, B, G2)
};

struct ImageLayerData {
    UUID assetId;
    std::optional<RawDevelopParams> rawDevelop;          // RAW 显影参数（黑/白电平、去马赛克算法、高光重建）
    WhiteBalanceParams whiteBalance;                     // 唯一白平衡参数源！RAW 与 JPEG 共用结构、分路执行
    GeometryConfig geometry;                             // 镜头畸变、暗角、色差、透视、拉直
    ToneAdjustments adjustments;                         // 曝光、对比、高光、阴影、黑白场、亮度、清晰度、降噪、锐化
    ToneCurves curves;                                   // RGB + R/G/B 样条点及曲线工作空间标记
    HslAdjustments hsl;                                  // 8 色域 Hue/Sat/Lum
    std::vector<MaskGroup> maskGroups;                   // 有序蒙版调整组（替代散落 Mask 列表）
    std::shared_ptr<const RetouchData> retouchData;      // 非破坏性修图数据
    FilterConfig genericFilter;                          // 常规参数预设（含参数快照 + 版本锁）
    FilmProfileConfig filmProfile;                       // 胶片色彩科学预设（含参数快照 + 版本锁）
    std::optional<FilmEffectsConfig> layerFilmEffects;   // 可选图层级质感
};

struct Layer {
    LayerCommon common;
    std::variant<ImageLayerData, TextLayerData, ShapeLayerData, PaintLayerData> payload;
};
```

**预设版本锁定（解决 A16 / P1-06）**：`FilterConfig`、`FilmProfileConfig` 与 `FilmRecipe` 不仅存储 `presetId`，必须同时存储 **`presetVersion`（`SchemaVersion`）与当时生效的完整参数快照**。软件升级内置预设算法或曲线后，旧工程打开保持历史一致视觉效果，仅在用户主动点击「迁移至新版预设」时升级参数。

### 2.4 `MaskGroup` 重构与羽化映射规范（解决 N05 / A05）

彻底拆分**组内布尔组合**与**组间执行顺序**，防止同组蒙版调整参数被重复乘算：

```cpp
enum class MaskOperation { Add, Subtract, Intersect };     // 单个 Mask 对组内累积选区的贡献方式
enum class MaskGroupMode { Union, Intersect };           // 组内基础默认组合模式

struct Mask {
    UUID id;
    std::string name;
    MaskShapeType type;                                  // Brush | LinearGradient | RadialGradient
    MaskOperation operation = MaskOperation::Add;
    bool visible = true;
    bool inverted = false;
    float featherPct = 50.0f;                            // UI 直观展示百分比 [0..100]
    float featherPx = 0.0f;                              // 内部冻结计算值：全分辨率像素半径
    MaskGeometry geometry;                               // Brush strokes / Linear(x1,y1,x2,y2) / Radial(cx,cy,rx,ry)
};

struct MaskGroup {
    UUID id;
    std::string name;
    MaskGroupMode combinationMode = MaskGroupMode::Union;
    std::vector<Mask> masks;                             // 先按 masks 顺序与 MaskOperation 合成唯一 Alpha(x,y)
    LocalAdjustmentParams adjustments;                   // 对组内最终 Alpha 仅执行一次局部调整
    float opacity = 1.0f;                                // 整组总不透明度 [0..1]
    bool visible = true;
};
```

**UI 羽化百分比 → 全分辨率 `featherPx` 转换公式**：
- **画笔蒙版**：`featherPx = (featherPct / 100.0f) * (brushDiameterFullResPx * 0.5f)`
- **线性渐变**：`featherPx = (featherPct / 100.0f) * gradientTransitionLengthFullResPx`
- **径向渐变**：`featherPx = (featherPct / 100.0f) * std::min(rxFullResPx, ryFullResPx)`
- 在 Mipmap 级别 `L` 预览渲染时，统一缩放：`effectiveFeather = featherPx / pow(2, L)`。

### 2.5 `RetouchData` 与 `StackDocument` 补充
- **`RetouchData`**：严格分离为四类记录：`HealStroke`（污点/邻域修复路径 + 稀疏增量块引用，首发实现高效邻域污点修复）、`CloneStroke`（`SourcePixel` 精确源坐标 + 偏移轨迹）、`LocalFilterStroke`（局部模糊/锐化半径与强度）、`RetouchEraseMask`（非破坏性擦除既定修图笔触的遮罩）。
- **`StackDocument`**：增加 `enum class HdrOutputMode { ExposureFusionLDR, RadianceHDR };`（解决 A18 / P1-08，首发默认 `ExposureFusionLDR`，预留高精度 EXR/HDR 扩展）；拆分为 `StackSource`、`StackDefinition`（`SchemaVersion` 独立版本化）、`StackDerivedResult`、`StackCache`。

---

## 三、五大标准坐标系与图像像素格式（解决 N08 / A08）

### 3.1 内部图像像素格式（冻结）
- **格式定义**：`PixelFormat::Rgba32fPremul` —— **Linear ProPhoto RGB + 32-bit Float + Premultiplied Alpha**（16 bytes/pixel：`[R*A, G*A, B*A, A]`）。
- **HDR 余量规则**：所有中间处理阶段保留 `< 0.0`（广色域外溢负值）与 `> 1.0`（高光未裁切余量），严禁中途 Clamp。
- **Alpha 算子铁律（解决管线评审补充项）**：**凡涉及非线性颜色运算（色调曲线、HSL、自然饱和度、局部曝光映射等）的节点，若像素 `A ∈ (0, 1)`，必须先执行 Unpremultiply（`rgb = premulRgb / max(A, 1e-6)`），运算完毕后再 Re-premultiply（`rgb * A`）**，防止半透明与羽化边缘出现黑晕或过亮伪影。

### 3.2 五大标准坐标系与矩阵乘法约定（解决 N08）

将原 Viewport 严格拆分为逻辑交互坐标与物理显示缓冲坐标：

| 坐标系 | 定义与单位 | 适用模块 |
| :--- | :--- | :--- |
| **`SourcePixel`** | 源图原始像素，左上角 `(0, 0)`，像素中心 `(x + 0.5, y + 0.5)`，范围 `[0, W_src] × [0, H_src]` | RAW 解码、镜头畸变、仿制源采样、Stack 对齐 |
| **`LayerLocal`** | 图层几何矫正与裁剪后的局部逻辑像素坐标 | `MaskGroup` 蒙版、图层矢量文字与形状 |
| **`Document`** | 当前画布逻辑坐标，范围 `[0, W_doc] × [0, H_doc]` | 多图层合成、画布裁剪、**文档级 Film Lab 全局纹理场** |
| **`ViewportDIP`** | Qt 逻辑交互坐标（设备无关像素，Windows 150% 缩放下为 UI 坐标） | Qt 鼠标事件拾取、工具手柄拖拽 |
| **`DevicePixel`** | 物理显示像素缓冲坐标（`DevicePixel = ViewportDIP * devicePixelRatio`） | 屏幕高清渲染缓冲与 Qt `QImage` 绘制 |

**矩阵存储与乘法约定（全工程唯一标准）**：
- 存储形式：**双精度 `double[9]`（`Matrix3x3`），行主序（Row-Major）**；
- 向量与乘法：**列向量 `p = [x, y, 1]^T`，矩阵左乘**：
  - `p_B = M_{B<-A} * p_A`
  - `M_{A<-B} = inv(M_{B<-A})`
- `StackDocument` 每帧显式保存：`M_{Ref<-Src}`（正向）、`M_{Src<-Ref}`（逆向）、`referenceFrameSize`、`sourceFrameSize`、`outputCanvasSize`、矩阵坐标约定及重采样核类型（交互预览 `Bilinear`，最终融合与导出 `Lanczos3`）。

---

## 四、非破坏性编辑与混合历史系统

- **混合历史条目**：`HistoryEntry` 持有 `commandId`、`CommandInfo`、`std::shared_ptr<const EditState> beforeState`、`std::shared_ptr<const EditState> afterState`、`ChangeSet`。未变更的图层、蒙版组与修图数据通过 `shared_ptr<const ...>` 零拷贝共享。
- **线性状态指针**：状态序列 `[S_0 .. S_N]`，`currentIndex` 始终指向当前状态 `S_i`（`0 <= i <= N`）。回溯至 `S_k (k < N)` 后发起新编辑，截断 `S_{k+1} .. S_N`；跳转历史**永不重新解码原始照片**。
- **`SnapshotManager`**：保存完整 `std::shared_ptr<const EditState>`（含 `stateId` 与全部图层/蒙版/Film Lab/堆栈定义）。

---

## 五、14 阶三作用域图像处理管线与计算空间规范

### 5.1 各算子指定计算空间与管线顺序（解决 N02 / A11 / A12 / A17）

| 作用域 | 阶段 | 处理节点 | 指定计算空间 & 核心约束 |
| :--- | :---: | :--- | :--- |
| **图层级** | **01** | **图像解码 / RAW 显影** | **RAW**：`Sensor -> Black/White Level -> Camera Initial WB -> User WB Multipliers -> Demosaic -> Camera Color Characterization (Matrix/DCP) -> Linear ProPhoto RGB`<br>**JPEG/TIFF/PNG**：`Decode -> Input ICC (缺省按 sRGB) -> Linear ProPhoto RGB` |
| **图层级** | **02** | **EXIF 方向及镜头校正** | **Linear ProPhoto**：方向归正、径向畸变、暗角补偿、R/B 色差校正 |
| **图层级** | **03** | **几何变换与画布裁剪** | **Linear ProPhoto**：水平拉直、透视变换、有效裁剪（逆矩阵 ROI 映射） |
| **图层级** | **04** | **曝光与（非 RAW）白平衡** | **Linear ProPhoto**：线性曝光 `pixel *= 2^EV`；**仅非 RAW 图层在此执行用户白平衡矩阵模拟**（RAW 白平衡已在 Stage 01 显影完成，此处严格跳过避免重复！） |
| **图层级** | **05** | **基础光影与色调** | **Linear + 感知映射**：高光恢复、阴影提亮、白/黑场锚点、感知中间调亮度、对比度 |
| **图层级** | **06** | **色彩、色调曲线与 Clarity** | **指定编码/感知空间（先 Unpremultiply）**：RGB/R/G/B 曲线（明确定义输入输出曲线编码空间）；HSL 与自然饱和度转换至感知色彩空间（OkLab / 感知 LCH）运算后再转回 Linear ProPhoto |
| **图层级** | **07** | **基础降噪与 Clarity（局部对比）** | **Linear / 感知亮度分离**：先执行亮度/色彩基础降噪，再执行 **`Clarity`（局部微反差增强）** 与编辑级细节锐化，防止放大传感器底噪 |
| **图层级** | **08** | **非破坏性内容修复** | **Linear ProPhoto**：合成 `RetouchData`（污点修复、仿制图章、局部模糊/锐化、擦除遮罩），独立于全局锐化 |
| **图层级** | **09** | **局部调整（`MaskGroup`）** | 按 `EditState` 中 `maskGroups` 顺序执行：组内先合成唯一 Alpha，再在对应计算空间执行局部调整并单次混合 |
| **图层级** | **10** | **风格预设序列** | 严格串联：`Generic Filter（参数预设） -> Film Profile（胶片色彩响应/LUT）`，按 `presetIntensity` 混合，互不清除手动特效 |
| **文档级** | **11** | **多图层合成** | **Linear ProPhoto + Premultiplied Alpha**：自底向上按 `BlendMode` 合成 Image/Text/Shape/Paint 图层 |
| **文档级** | **12** | **文档级胶片效果** | 统一 **Document 坐标系**下顺序施加：`Fade -> Bloom(Linear高光) -> Halation(Linear扩散) -> 暗角 -> 漏光 -> 颗粒 -> 划痕 -> 灰尘`（详见 5.3） |
| **输出级** | **13** | **输出重采样与最终锐化** | 对目标显示或导出尺寸执行 `Lanczos3`（导出）/ `Bilinear`（交互）缩放，随后施加输出锐化（Output USM） |
| **输出级** | **14** | **输出分级流水线** | **严格分离步骤**：`Working Linear RGB -> Output Tone Mapping (HDR->SDR 动态压缩) -> Gamut Mapping (色域压缩) -> ICC Conversion -> OETF Transfer Function -> Quantization -> File/Display Encoding` |

> **输出范围声明**：V1.x 首发版本的输出渲染与文件导出目标统一为 **SDR（Standard Dynamic Range）**；Stage 14 的 Tone Mapping 与 Gamut Mapping 为架构级必经分离节点。

### 5.2 自动调整引擎数学规格（补全公开数值基准）

所有自动算法返回 `AutoAdjustResult { bool success; float confidence; AdjustmentParameters parameters; std::string reason; }`：
1. **自动曝光（`AutoExposure` — 线性光域）**：
   - 在 Stage 01 输出的线性亮度 `L_lin = 0.2126*R + 0.7152*G + 0.0722*B`（ProPhoto 亮度系数：`0.2880*R + 0.7119*G + 0.0001*B`）上计算对数几何平均亮度：`L_geo = exp(mean(ln(max(L_lin, 1e-4))))`。
   - 基准目标：18% 中灰 `L_target = 0.18`；阻尼系数：`d_raw = 0.72`，`d_raster = 0.55`。
   - 高光保护上限：计算 `P_995`（99.5% 分位线性亮度），`EV_headroom = log2(0.95 / max(P_995, 0.05))`。
   - 最终补偿：`dEV = clamp(d * log2(0.18 / L_geo), -2.0, max(0.0, EV_headroom))`。
2. **自动亮度（`AutoBrightness` — 感知非线性域）**：
   - 锁定黑场 `0.0` 与白场 `1.0` 不变，在感知亮度空间计算中位数 `M_50` 对目标 `0.48`（约 122/255 感知灰）的偏差，通过平滑幂律 `pow(L_perc, gammaBias)` 调节中间调响度，`gammaBias` 限制在 `[0.75, 1.35]`，确保不产生新截断。
3. **自动白平衡（`AutoWhiteBalance`）**：
   - 显式区分返回类型：`RawWbSuggestion`（建议微调相机白平衡乘数）与 `RasterWbSuggestion`（建议矩阵色温/色调补偿）；当场景高饱和单色覆盖率 `> 45%` 时降低 `confidence`（最低降至 `0.25`）并等比例衰减修正强度。
4. **自动锐化（`AutoSharpen`）**：独立可选功能，**不纳入「一键自动优化」强制执行链**。

### 5.3 Film Lab 全局连续纹理场规范（解决 A13 / P1-03）

- **独立随机流与全局坐标驱动**：彻底弃用与 Mipmap Tile 强绑定的局部坐标随机化，将随机数输入定义在**统一归一化 `Document` 空间 `[0, 1] × [0, 1]`** 上：
  - 主种子派生四条互不干扰的子流：`GrainStream`、`ScratchStream`、`DustStream`、`LeakStream`；
  - 任一点纹理值由 `(Seed, EffectID, CanonicalDocPos(x/W_doc, y/H_doc))` 与 **文档逻辑长边基准 `refLongEdge = 2000.0`** 决定；
  - `1/4` 预览、`1/2` 预览、`100%` 视图与全分辨率导出均对同一个连续纹理场进行对应频率带宽采样（Mipmap 降采样时执行抗混叠带限滤波），保证颗粒位置与划痕密度在所有缩放倍率下**宏观位置一致、视觉颗粒尺度一致**。

---

## 六、色彩管理、显示服务与 RAW 显影（解决 N04 / P1-01 / P1-02）

### 6.1 显示色彩唯一转换链（解决 N04）

```text
[platform/] IPlatformDisplayService::getProfileForWindow(NativeWindowHandle) -> DisplayProfileInfo (ICC Bytes)
                                  ↓
[core/]     ColorTransformService::createTransform(LinearProPhotoRGB, DisplayICC, RenderingIntent)
                                  ↓
[app/]      Qt QImage / QPainter 直接呈色（禁止再次调用 QImage::convertToColorSpace！）
```

- **唯一责任方**：`ColorTransformService`（基于 LittleCMS2）负责将图像从 `Linear ProPhoto RGB` 转换至目标显示器 ICC 空间并交付 Qt 显示缓冲；Qt 层仅做像素呈现，不执行第二次色彩变换，避免双重 ICC 转换导致色偏。
- **双模式剪切警告（解决 P1-02）**：UI 直方图面板与画布溢出标记明确区分：**`原始素材剪切`**（Stage 01 源传感器/位图自身截断）与 **`当前输出剪切`**（Stage 14 目标空间溢出截断）。

### 6.2 RAW `Camera Color Characterization`
- `LibRaw` 承担读取、黑/白电平提取、去马赛克与基础数据解码；色彩转换由 litecanvas 自己的显影链路执行（`Camera Initial WB -> User WB Multipliers -> Demosaic -> Camera Color Matrix / Camera ICC -> Linear ProPhoto RGB`）。
- 继续在 `image/raw/CameraSupportMatrix.json` 维护 `Tier 1（黄金验证）/ Tier 2（基础兼容）/ Unsupported（明确拦截）` 相机分级清单。

---

## 七、RDG、Single-Flight 缓存、`MemoryManager` 与并发通道（解决 N06 / A14 / A15）

### 7.1 `MemoryManager` 进程级总预算（解决 P1-05）

由唯一 `MemoryManager` 统一管理全进程图像相关内存上限（默认物理内存的 **35%–45%** 可配置总池，设硬上限保护防止多图 OOM）：
- 统一记账池：`DecodeCache` + `ImageCache (Tiles)` + `StackCache` + `RetouchBuffers` + `DemosaicScratch` + `Mipmaps`。
- `StackEngine` 在处理 10× 45MP 堆栈时强制采用 **Tile 分块读取与流式融合**，禁止将全部源图 720MB `Rgba32fPremul` 全量常驻内存。

### 7.2 `ImageCache` 与 Single-Flight 机制（解决 P1-04）
- **`NodeCacheKey`**：包含 `nodeId, assetId, inputRevision (RDG归约哈希), paramsHash, mipLevel, roi, colorSpace, outputFormat, algorithmVersion, randomSeed`。
- **Single-Flight 去重**：同一个 `NodeCacheKey` 同一时刻只允许一个计算任务（In-Flight Table 注册 `shared_future`），后续并发请求挂起等待同一结果，杜绝重复算力浪费。
- **Pin/Lease 保护与细粒度锁**：正在被渲染或合成引用的 Tile 持有 `TileLease`，LRU 淘汰绝对跳过已 Pin 块；生产失败自动回滚 In-Flight 条目。

### 7.3 渲染通道隔离与任务上下文（解决 N06 / A06）

```cpp
enum class RenderPurpose {
    CanvasPreview,      // 严格匹配最新 (stateRevision, requestId)
    Histogram,          // 严格匹配最新 (stateRevision, requestId)
    Thumbnail,          // 严格匹配最新 (stateRevision, requestId)
    FullExport,         // 使用发起时捕获的 capturedStateId，不受后续编辑打断！
    StackPreview,       // 使用对应 StackDefinition 快照独立运行
    BackgroundProcess   // 批量或离线预计算任务
};

struct RenderTaskContext {
    UUID documentId;
    UUID capturedStateId;
    uint64_t stateRevision;
    uint64_t requestId;         // 按 (documentId, purpose) 独立单调递增！
    RenderPurpose purpose;
    CancelToken cancelToken;
};
```

---

## 八、15 项核心模块接口契约与平台服务

在纯 C++20 核心层（15 项）与平台层（1 项）冻结如下边界接口：

| 接口 | 所属目录 | 核心方法与并发/错误规范 |
| :--- | :--- | :--- |
| **`IPlatformDisplayService`** | `platform/include/` | `getProfileForWindow(NativeWindowHandle) -> EngineResult<DisplayProfileInfo>` |
| **`ColorTransformService`** | `core/color/` | `createTransform(srcIccBytes, dstIccBytes, intent)`、`convertTile(...)` |
| **`AssetManager`** | `core/asset/` | `registerSource(path)`、`createDerived(...)`、`pinAsset/unpinAsset`、`gcDerivedCacheOnly()` |
| **`ImageDocument`** | `core/document/` | `stateRevision()`、`isDirty()`、`applyEdit(mutator, cmd)`、`markStateSaved(stateId)` |
| **`HistoryManager`** | `core/history/` | `commit(entry)`、`undo()`、`redo()`、`jumpTo(stateIdx)`、`truncateFuture()` |
| **`SnapshotManager`** | `core/document/` | `create(name, statePtr)`、`restore(id) -> shared_ptr<const EditState>` |
| **`MemoryManager`** | `image/cache/` | `allocatePoolBudget(...)`、`requestMemory(pool, bytes)`、`trimUnderPressure()` |
| **`ImageCache`** | `image/cache/` | `acquireTileSingleFlight(key, producer) -> TileLease`、`invalidateByChangeSet(...)` |
| **`ImagePipeline`** | `core/pipeline/` | `buildPlan(state, scope)`、`renderPreview(doc, req, ctx)`、`renderFull(statePtr, spec, ctx)` |
| **`TaskManager`** | `core/pipeline/` | `submit(ctx, job)`、`cancelPurpose(docId, purpose)`、`cancelJob(reqId)` |
| **`ProjectManager`** | `core/project/` | `saveLcp(statePtr, path)`、`loadLcp(path)`、`openRecoveryDb(...)`、`recoverUnclean()` |
| **`MaskEngine`** | `core/mask/` | `composeMaskGroupAlpha(group, size, roi)`、`applyGroupAdjust(tile, alpha, params)` |
| **`RetouchEngine`** | `modules/retouch/` | `applyHeal(...)`、`applyClone(...)`、`applyLocalFilter(...)`、`applyErase(...)` |
| **`AutoAdjustEngine`** | `modules/auto_adjust/` | `analyzeGlobalStats(...)` + 7 项独立求解（均返回 `EngineResult<AutoAdjustResult>`） |
| **`FilmEngine`** | `modules/film_lab/` | `applyProfile(...)`、`applyDocumentEffects(tile, cfg, docSize, roi, seed)`、`exportRecipeJson()` |
| **`StackEngine`** | `modules/stack_studio/` | `analyzeSequence(...)`、`alignFrames(frames, profile, ctx)`、`fuse(aligned, def, ctx)` |
| **`ExportEngine`** | `modules/batch/` | `exportSingle(capturedState, spec, policy, ctx)`、`runBatch(...) -> BatchExportReport` |

---

## 九、`.lcp` 工程安全、SQLite WAL 持久化等级与损坏防护（解决 N03）

### 9.1 SQLite WAL 持久性分级契约
明确 SQLite3 Recovery DB（`%LOCALAPPDATA%\LiteCanvas\recovery\session_<uuid>.db`，开启 `PRAGMA journal_mode = WAL;`）的持久性语义，不做夸大承诺：

| 运行/故障场景 | `synchronous` 策略 | 保障能力与降级规则 |
| :--- | :---: | :--- |
| **正常退出 / 手动保存 `.lcp`** | `FULL` + `wal_checkpoint(TRUNCATE)` | 100% 已保存状态完整落盘，并经 `platform::atomicReplaceFile`（`MoveFileExW`）原子替换 `.lcp` |
| **应用进程崩溃（普通自动恢复）** | `NORMAL` | 恢复至最近一次成功提交的 Checkpoint 与有效日志状态，兼顾高频调参流畅性 |
| **关键检查点提交** | `FULL` | 每 10 步或用户主动保存节点执行强同步刷盘，保障突发掉电后不回退过久 |
| **OS 崩溃 / 突发断电** | `NORMAL` 下可能丢最近微秒未刷盘提交 | 启动时逐条校验恢复；未落盘的最新微调通过提示明确告知用户 |
| **磁盘空间不足 / DB 损坏** | 只读降级保护 | 停止写入新日志并弹出预警，安全回退至最近有效 `checkpoint` 或重新只读打开原图 |

**`journal_ops` 与参数级序列化增量结构**：
```sql
CREATE TABLE journal_ops (
    operation_id     TEXT PRIMARY KEY,
    seq              INTEGER NOT NULL,
    doc_id           TEXT NOT NULL,
    command_type     TEXT NOT NULL,
    command_version  INTEGER NOT NULL,
    base_state_id    TEXT NOT NULL,
    target_state_id  TEXT NOT NULL,
    payload_json     TEXT NOT NULL,    -- 优先存轻量参数快照 / ChangeSet，避免脆弱图像算子重放
    payload_checksum TEXT NOT NULL
);
```
恢复校验逻辑：**校验 `current.stateId == base_state_id` → 应用增量/状态 → 校验结果 `stateId == target_state_id` 及 `payload_checksum`**；任一校验失败或命令版本不兼容立即中止向后重放，安全回退至上一个已验证 `checkpoint`。

### 9.2 `.lcp` 外部输入安全校验（响应工程健壮性测试）
将 `.lcp` ZIP 包视为不可信外部输入：解压前强制校验路径规范化（拦截 `../` 目录穿越与绝对路径）、单条目解压大小上限、总解压体积上限、文件数量上限、图像最大声明宽高（防内存炸弹）、重复路径拒收及源图 SHA-256 校验。

---

## 十、Stack Studio 分模式配准与多因子质量门控

- **按模式配置 `AlignmentProfile`**：`HDR`（曝光鲁棒特征 + 解耦 Ghost Mask）、`Focus`（仿射/缩放补偿 + 受限微调应对焦点呼吸）、`Denoise`（刚体平移/相似变换为主）、`Blend`（允许用户关闭自动对齐保护星轨）。
- **六因子质量门控**：综合**模型最低有效内点数**（`Translation>=6, Similarity>=8, Affine>=10, Homography>=16`）、**4×4 空间网格覆盖度**、**分辨率归一化重投影误差**、**矩阵奇异值/行列式/四角凹凸性**、**有效重叠占比**与**对齐后 NCC 局部残差**，统计并压低 **False Accept Rate (FAR)**（宁可明确拒绝对齐并提示原因，绝不盲目输出畸变合成图）。

---

## 十一、M0/M1 必过专项验证与 POC-01/02/03 验收标准（解决 A22 / 第八章）

### 11.1 三项小型专项验证（嵌入 M0 / M1 里程碑）

| 专项验证 | 所属阶段 | 测试内容与通过红线 |
| :--- | :---: | :--- |
| **1. Tile Rendering 一致性测试** | **M0 必须** | 对整图 vs `256×256` Tile vs Mipmap 执行曲线、HSL、Blur、USM、Bloom、Halation、Grain、镜头畸变对比：无 Tile 接缝、半透明 Alpha 边缘无黑边、颗粒跨尺度位置/密度一致、同后端数值误差 `< 1e-4`。 |
| **2. 异步并发与任务取消测试** | **M0 必须** | 模拟快速连拖曝光 + 同步刷直方图 + 生成缩略图 + 后台启动导出 + 途中关闭文档与主动取消：最终画布绝不被陈旧结果覆盖；已启动导出按捕获状态正常完成；关闭文档零悬空指针访问。 |
| **3. 工程文件健壮性测试** | **M1 必须** | 覆盖 `.lcp` 截断损坏、ZIP 路径穿越、非法 JSON、超大声明宽高、素材丢失、SHA-256 不匹配、未来高版本 `.lcp`、磁盘满、SQLite DB 损坏：全部优雅报错或安全降级，零崩溃。 |

### 11.2 三项前置 POC 定量验收标准（收紧版）

1. **POC-01（非破坏性编辑 + 混合历史 + WAL）**：
   - 流程：24MP 图 30 步混合编辑 → 跳回第 12 步修改曲线分支 → 快照 A/B 切换 → 保存（验证 `isDirty` 恢复逻辑）→ 关闭重开 → 模拟强杀进程验证 SQLite WAL 恢复。
   - **图像验收**：同版本同后端开启强一致性校验（无 NaN/Inf，独立校验 Alpha 通道与 Unpremul/Premul 往返误差）；不同线程数/SIMD 后端允许有界浮点误差（`RMSE < 1e-5` 且最大绝对误差 `< 1e-4`）；导出验证必须解码像素对比（不用压缩文件 MD5）。
2. **POC-02（RAW 显影与全链路色彩管理）**：
   - **性能基线**：固定 8C16T / 32GB / NVMe 设备、已预解码入 `DecodeCache`、`2560×1440` 视口、适应屏幕 Mipmap 下，45MP 预览滑块拖动 **P95 ≤ 60 ms**。
   - **独立两套色差指标（以 24 色标准 ColorChecker、D50/D65 光源及 Relative Colorimetric + BPC 测定）**：
     - **纯 ICC 转换链路验收（合成标准线性参考图 → LittleCMS2 → `sRGB / Display P3 / Adobe RGB` 16-bit TIFF）**：`ΔE_00 平均 < 0.5`，`ΔE_00 最大 < 1.5`；
     - **相机 RAW 显影还原验收（Tier 1 代表性相机参考样片 → `LibRaw` + 相机色彩特征化 → 线性工作空间 → 导出校验）**：以 POC-02 实际测定的相机参考配置文件标定为准，初步设定验收红线为 **`ΔE_00 平均 < 2.5`，`ΔE_00 最大 < 5.0`**（防止将相机自身色彩风格偏差与 ICC 转换误差混为一谈）。
3. **POC-03（图像配准引擎与 FAR/FRR 指标）**：
   - 覆盖平移、旋转缩放、仿射、轻透视、焦点呼吸、低纹理微距、移动人物 HDR、大视差、刻意错拍等固定黄金序列与负样本序列；
   - 量化统计：**False Accept Rate (FAR) = 0%**（固定负样本集零误融合），**False Reject Rate (FRR) ≤ 5%**（正常可对齐黄金集稳定通过），且 45MP 三帧融合取消响应 `< 200 ms`。

---

## 十二、版本迁移与第三方依赖合规清单（解决 N07 / A07 / A09 / A10）

### 12.1 工程升级迁移
`.lcp` 区分容器包版本与各子结构 `SchemaVersion`，支持将 Web 原型 `"1.1"` 工程（含旧单层 `masks` 自动迁移为 `MaskGroup`、`selectedLayerId` 剥离至 `DocumentViewState`）无损升至 `"2.0.0"`。

### 12.2 `ThirdPartyManifest`（2026-12-10 基线评估与法务锁定清单）

| 依赖库 | 锁定 / 评估基线版本 | 许可证 | 链接策略 | M0 强制行动项与风险说明 |
| :--- | :--- | :--- | :--- | :--- |
| **Qt Widgets / Gui / Core** | **评估 `Qt 6.12.0 LTS`**（最低特性基线 `>= 6.8`） | LGPLv3 或 商业许可 | 动态链接（DLL） | **M0 锁定许可模式**：若选 LGPLv3，必须满足源码提供义务、允许用户重链接与完整声明（不可仅放 DLL） |
| **OpenCV**（`core, imgproc, features2d, calib3d, photo`） | **POC 基线 `4.14.x`**（另建 `5.1.0` 兼容性分支） | Apache-2.0 | 静态或受控动态 | **已补入清单**：关闭内部无控并行以免与 `TaskManager` 嵌套抢占；随包附带 `NOTICE` |
| **LibRaw** | **评估 `0.22.2`** | LGPL-2.1 / CDDL | 动态链接（DLL） | 仅作 RAW 读取/基础解码，由 LiteCanvas 掌控白平衡与相机色彩特征化显影链 |
| **Little CMS (lcms2)** | **`2.19.1`** | MIT | 静态链接 | 保留 MIT 版权声明 |
| **Exiv2** | **`0.28.9`** | **GPLv2+** | **M0 法务阻塞审查项** | **高风险警示**：闭源商业发布时静态/动态链接 GPLv2+ 均无法免责！M0 必须在「获取商业授权 / 替换为 MIT/BSD 元数据方案（如轻量自研 EXIF + XMP 解析写回） / 遵守 GPL 分发」间作出正式决策 |
| **SQLite3** | **评估锁定 `3.55.0`**（经崩溃恢复回归后锁定具体补丁号） | Public Domain | 静态嵌入源码 | 编译开启 `SQLITE_THREADSAFE=1` |
| **libjpeg-turbo** | **`3.2.1`** | IJG / BSD-3 / Zlib | 静态链接 | 保留声明 |
| **libpng / zlib** | **`>= 1.6.56`（安全下限） / `1.3.x`** | libpng / Zlib | 静态链接 | 保留声明 |
| **libtiff** | **`4.6.x / 4.7.x`** | LibTIFF (BSD-like) | 静态链接 | 保留声明 |
| **libwebp** | **`1.4.x+`** | BSD-3-Clause | 静态链接 | 保留声明 |
| **libzip / minizip-ng** | **`1.10+ / 4.0+`** | BSD-3-Clause / Zlib | 静态链接 | 配合 9.2 节 ZIP 解压安全防穿越封装 |
| **xxHash** | **`0.8.x`** | BSD-2-Clause | 静态/Header-only | 保留声明 |
| **GoogleTest** | **`1.14+ / 1.15+`** | BSD-3-Clause | 仅测试目标链接 | 不随用户安装包分发 |
