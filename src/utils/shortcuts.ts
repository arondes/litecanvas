export type ShortcutGroupId = 'global' | 'view' | 'workspace' | 'tools' | 'compare';

export interface ShortcutEntry {
  id: string;
  pattern: string;
  desc: string;
  group: ShortcutGroupId;
}

export interface ShortcutGroup {
  id: ShortcutGroupId;
  title: string;
  items: ShortcutEntry[];
}

export const MAX_CANVAS_PIXELS = 100_000_000;
export const MAX_CANVAS_EDGE = 16384;

export function isMacPlatform(nav?: { platform?: string; userAgent?: string }): boolean {
  const source =
    nav ??
    (typeof navigator !== 'undefined'
      ? { platform: navigator.platform, userAgent: navigator.userAgent }
      : undefined);
  const label = `${source?.platform ?? ''} ${source?.userAgent ?? ''}`.toLowerCase();
  return /mac|darwin|iphone|ipad|ipod/.test(label);
}

export function formatShortcut(pattern: string, isMac = isMacPlatform()): string {
  if (!pattern) return '';
  return pattern
    .split(' / ')
    .map((part) =>
      part
        .trim()
        .replace(/\bMod\+/g, isMac ? '⌘' : 'Ctrl+')
        .replace(/\bAlt\+/g, isMac ? '⌥' : 'Alt+')
        .replace(/\bShift\+/g, isMac ? '⇧' : 'Shift+')
        .replace(/\bDel\b/g, isMac ? '⌫' : 'Del')
        .replace(/\bDelete\b/g, isMac ? '⌫' : 'Delete')
    )
    .join(' / ');
}

export const SHORTCUT_IDS = {
  newCanvas: 'Mod+N',
  openModal: 'Mod+O',
  saveProject: 'Mod+S',
  saveWorkspace: 'Mod+Shift+S',
  exportImage: 'Mod+E',
  quickReExport: 'Mod+Shift+E',
  undo: 'Mod+Z',
  redo: 'Mod+Y / Mod+Shift+Z',
  zoomIn: 'Mod++',
  zoomOut: 'Mod+-',
  zoomFit: 'Mod+0',
  zoom100: 'Mod+1',
  zoom200: 'Mod+2',
  zoom400: 'Mod+3',
  prevPhoto: 'Alt+←',
  nextPhoto: 'Alt+→',
  compareModal: 'Shift+C',
  contactSheet: 'Shift+G',
  layoutStudio: 'Shift+L',
  photoStats: 'Shift+I',
  libraryBrowser: 'Shift+D',
  deleteLayer: 'Delete',
  help: 'F1 / ?',
} as const;

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'global',
    title: '文件、编辑与系统',
    items: [
      { id: 'new', pattern: 'Mod+N', desc: '新建空白画布', group: 'global' },
      { id: 'open', pattern: 'Mod+O', desc: '打开图片 / RAW 或示例图库', group: 'global' },
      { id: 'save', pattern: 'Mod+S', desc: '保存当前项目 (.lcp)', group: 'global' },
      { id: 'save-ws', pattern: 'Mod+Shift+S', desc: '保存整个工作区 (.lcp)', group: 'global' },
      { id: 'export', pattern: 'Mod+E', desc: '导出当前图片', group: 'global' },
      { id: 'quick-export', pattern: 'Mod+Shift+E', desc: '使用上次参数快速再次导出', group: 'global' },
      { id: 'undo-redo', pattern: 'Mod+Z / Mod+Y', desc: '撤销 / 重做操作', group: 'global' },
      { id: 'delete', pattern: 'Delete', desc: '删除当前选中图层', group: 'global' },
      { id: 'help', pattern: 'F1 / ?', desc: '打开快捷键与操作指南', group: 'global' },
      { id: 'esc', pattern: 'Esc', desc: '关闭弹窗 / 退出裁剪或透视工具', group: 'global' },
    ],
  },
  {
    id: 'view',
    title: '视图、缩放与原图对比',
    items: [
      { id: 'zoom-io', pattern: 'Mod++ / Mod+-', desc: '放大 / 缩小画布', group: 'view' },
      { id: 'zoom-fit-100', pattern: 'Mod+0 / Mod+1', desc: '适应窗口 / 100% 原始比例', group: 'view' },
      { id: 'zoom-200-400', pattern: 'Mod+2 / Mod+3', desc: '200% / 400% 细节放大', group: 'view' },
      { id: 'prev-next', pattern: 'Alt+← / Alt+→', desc: '切换到上一张 / 下一张照片', group: 'view' },
      { id: 'pan', pattern: 'Space + 拖动', desc: '平移查看画布不同区域', group: 'view' },
      { id: 'peek', pattern: '` (按住)', desc: '临时预览原图，松开按键恢复', group: 'view' },
      { id: 'compare-cycle', pattern: '\\ / Shift+\\', desc: '切换原图对比 / 循环对比模式', group: 'view' },
    ],
  },
  {
    id: 'workspace',
    title: '工作区模块与多图协同',
    items: [
      { id: 'dam', pattern: 'Shift+D', desc: '打开 DAM Lite 照片库与智能收藏夹', group: 'workspace' },
      { id: 'compare', pattern: 'Shift+C', desc: '打开多图比较与选片模式', group: 'workspace' },
      { id: 'contact', pattern: 'Shift+G', desc: '打开联系表（Contact Sheet）与照片索引', group: 'workspace' },
      { id: 'layout', pattern: 'Shift+L', desc: '打开摄影拼图与作品排版工坊', group: 'workspace' },
      { id: 'stats', pattern: 'Shift+I', desc: '打开摄影统计与拍摄参数分布', group: 'workspace' },
      { id: 'multi-select', pattern: 'Mod+点击缩略图', desc: '多选胶片栏照片（堆栈 / 比较 / 同步）', group: 'workspace' },
    ],
  },
  {
    id: 'tools',
    title: '画布编辑工具',
    items: [
      { id: 'core-tools', pattern: 'V / C / R', desc: '移动变换 / 裁剪校正 / 透视几何', group: 'tools' },
      { id: 'retouch-tools', pattern: 'W / I / K / S', desc: '白平衡吸管 / 取色器 / 修复画笔 / 仿制图章', group: 'tools' },
      { id: 'detail-brush', pattern: 'Shift+B / Shift+R', desc: '局部模糊画笔 / 局部锐化画笔', group: 'tools' },
      { id: 'mask-paint', pattern: 'G / J / B / E', desc: '线性渐变 / 径向渐变 / 画笔 / 橡皮擦', group: 'tools' },
      { id: 'overlay-tools', pattern: 'T / U / H', desc: '文字 / 形状 / 抓手平移', group: 'tools' },
    ],
  },
  {
    id: 'compare',
    title: '选片与比较窗口内快捷键',
    items: [
      { id: 'cull-flag', pattern: 'P / X / U', desc: '在比较/选片视图中标记 精选 / 淘汰 / 取消标记', group: 'compare' },
      { id: 'cull-star', pattern: '1–5 / Space', desc: '设 1–5 星级评分 / 闪烁模式切换 A·B', group: 'compare' },
    ],
  },
];

export interface TargetInputInspection {
  tagName?: string | null;
  type?: string | null;
  isContentEditable?: boolean;
}

const TEXT_ENTRY_INPUT_TYPES = new Set([
  'text',
  'number',
  'search',
  'password',
  'email',
  'url',
  'tel',
  'date',
  'datetime-local',
  'time',
  'month',
  'week',
]);

export function classifyKeyboardTarget(target: TargetInputInspection | null): {
  isTextEntry: boolean;
  isSelect: boolean;
  isInteractiveFormControl: boolean;
} {
  if (!target) {
    return { isTextEntry: false, isSelect: false, isInteractiveFormControl: false };
  }
  const tag = (target.tagName ?? '').toUpperCase();
  if (target.isContentEditable || tag === 'TEXTAREA') {
    return { isTextEntry: true, isSelect: false, isInteractiveFormControl: true };
  }
  if (tag === 'SELECT') {
    return { isTextEntry: false, isSelect: true, isInteractiveFormControl: true };
  }
  if (tag === 'INPUT') {
    const inputType = (target.type ?? 'text').toLowerCase();
    const isText = TEXT_ENTRY_INPUT_TYPES.has(inputType);
    return {
      isTextEntry: isText,
      isSelect: false,
      isInteractiveFormControl: true,
    };
  }
  return { isTextEntry: false, isSelect: false, isInteractiveFormControl: false };
}

export function shouldIgnoreGlobalShortcut(params: {
  target: TargetInputInspection | null;
  mod: boolean;
  alt: boolean;
  key: string;
}): boolean {
  const { target, mod, key } = params;
  const { isTextEntry, isSelect, isInteractiveFormControl } =
    classifyKeyboardTarget(target);

  if (isTextEntry || isSelect) {
    // Allow Escape cleanly out of text/select controls if handled explicitly, block tool/edit/delete
    if (key === 'Escape') return false;
    return true;
  }

  // Range / checkbox / radio buttons should not delete layers on Backspace/Delete
  if (isInteractiveFormControl && (key === 'Delete' || key === 'Backspace')) {
    return true;
  }

  // Keep space/enter on focused buttons working natively instead of falling through
  const tag = (target?.tagName ?? '').toUpperCase();
  if (tag === 'BUTTON' && !mod && (key === ' ' || key === 'Enter')) {
    return true;
  }

  return false;
}

export function validateCanvasDimensions(
  width: number,
  height: number,
  dpi: number
): { valid: boolean; message?: string; cleanWidth: number; cleanHeight: number; cleanDpi: number } {
  const cleanWidth = Number.isFinite(width) ? Math.round(width) : 0;
  const cleanHeight = Number.isFinite(height) ? Math.round(height) : 0;
  const cleanDpi = Number.isFinite(dpi) ? Math.round(dpi) : 72;

  if (cleanWidth < 16 || cleanHeight < 16) {
    return {
      valid: false,
      message: '画布宽度和高度均不能小于 16 px',
      cleanWidth,
      cleanHeight,
      cleanDpi,
    };
  }
  if (cleanWidth > MAX_CANVAS_EDGE || cleanHeight > MAX_CANVAS_EDGE) {
    return {
      valid: false,
      message: `单边尺寸不能超过 ${MAX_CANVAS_EDGE} px`,
      cleanWidth,
      cleanHeight,
      cleanDpi,
    };
  }
  if (cleanWidth * cleanHeight > MAX_CANVAS_PIXELS) {
    return {
      valid: false,
      message: `总像素数 (${((cleanWidth * cleanHeight) / 1_000_000).toFixed(1)} MP) 超出安全上限 (100 MP)，请适当缩小尺寸`,
      cleanWidth,
      cleanHeight,
      cleanDpi,
    };
  }
  if (cleanDpi < 1 || cleanDpi > 2400) {
    return {
      valid: false,
      message: '分辨率 DPI 需在 1–2400 之间',
      cleanWidth,
      cleanHeight,
      cleanDpi,
    };
  }
  return { valid: true, cleanWidth, cleanHeight, cleanDpi };
}
