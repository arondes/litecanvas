import React, { useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Dices,
  Download,
  Eye,
  Film,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  type CachedImageSource,
  isImageSourceReady,
} from '../engine/canvasRenderer';
import {
  BUILTIN_FILM_PRESETS,
  BUILTIN_FILM_RECIPES,
  cloneFilmLabConfig,
  createDefaultFilmEffects,
  createDefaultFilmLabConfig,
  FILM_ERA_ORDER,
  isFilmEffectsActive,
  normalizeFilmLabConfig,
  renderFilmPresetThumbnail,
} from '../engine/filmEngine';
import type {
  CompareMode,
  FilmCategoryFilter,
  FilmFrameStyle,
  FilmGrainSize,
  FilmLabConfig,
  FilmLightLeakColorPreset,
  FilmRecipe,
  FilmScratchOrientation,
  HistoryActionType,
  ImageLayer,
} from '../types/editor';

export type FilmCanvasHandleMode = 'vignette' | 'lightLeak' | null;

interface FilmLabTabProps {
  imageLayer: ImageLayer | null;
  sourceImage: CachedImageSource | null;
  customRecipes: FilmRecipe[];
  compareMode: CompareMode;
  hasCopiedParams: boolean;
  activeFilmHandleMode: FilmCanvasHandleMode;
  onToggleFilmHandleMode: (mode: FilmCanvasHandleMode) => void;
  onToggleCompareOriginal: () => void;
  onBeginTransaction: (actionType: HistoryActionType, description: string) => void;
  onCommitTransaction: (description?: string, actionType?: HistoryActionType) => void;
  onUpdateFilmLab: (
    next: FilmLabConfig,
    commitLabel?: string,
    actionType?: HistoryActionType
  ) => void;
  onSaveFilmRecipe: (name: string, description: string, config: FilmLabConfig) => void;
  onDeleteFilmRecipe: (id: string) => void;
  onImportFilmRecipe: (recipe: FilmRecipe) => void;
  onCopyParams: () => void;
  onPasteParams: () => void;
}

type EffectAccordionKey =
  | 'vignette'
  | 'lightLeak'
  | 'grain'
  | 'scratches'
  | 'dust'
  | 'fade'
  | 'halation'
  | 'bloom'
  | 'frame';

const CATEGORY_TABS: Array<{ id: FilmCategoryFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'color', label: '彩色' },
  { id: 'bw', label: '黑白' },
  { id: 'vintage', label: '复古' },
  { id: 'recipes', label: '配方' },
];

const GRAIN_SIZES: Array<{ id: FilmGrainSize; label: string }> = [
  { id: 'fine', label: '细腻' },
  { id: 'medium', label: '中等' },
  { id: 'coarse', label: '粗糙' },
];

const LEAK_COLORS: Array<{
  id: FilmLightLeakColorPreset;
  label: string;
  swatch: string;
}> = [
  { id: 'red', label: '红', swatch: '#FF3E26' },
  { id: 'orange', label: '橙', swatch: '#FF862A' },
  { id: 'yellow', label: '黄', swatch: '#FFD648' },
  { id: 'custom', label: '自定义', swatch: '#EC4899' },
];

const SCRATCH_ORIENTATIONS: Array<{
  id: FilmScratchOrientation;
  label: string;
}> = [
  { id: 'vertical', label: '垂直' },
  { id: 'horizontal', label: '水平' },
  { id: 'diagonal', label: '对角线' },
];

const FRAME_STYLES: Array<{
  id: FilmFrameStyle;
  label: string;
}> = [
  { id: 'none', label: '无边框' },
  { id: 'instant_white', label: '拍立得白框' },
  { id: 'instant_black', label: '拍立得黑框' },
  { id: 'film_sprocket_135', label: '135胶卷齿孔' },
  { id: 'vintage_worn', label: '复古撕边磨损' },
  { id: 'cinema_wide', label: '2.39:1电影遮幅' },
  { id: 'clean_minimal', label: '画廊极简白边' },
  { id: 'rounded_warm', label: '复古圆角发黄' },
];

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  title?: string;
  onDragStart: () => void;
  onChange: (val: number) => void;
  onDragEnd: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  title,
  onDragStart,
  onChange,
  onDragEnd,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <label htmlFor={id} title={title} className="text-[#B5BBC6] truncate">
        {label}
      </label>
      <span className="font-mono-tabular text-[#E4E7EC] shrink-0">
        {value}
        {unit}
      </span>
    </div>
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onPointerDown={onDragStart}
      onChange={(e) => {
        onDragStart();
        onChange(Number(e.target.value));
      }}
      onPointerUp={onDragEnd}
      onBlur={onDragEnd}
      className="studio-slider w-full"
    />
  </div>
);

export const FilmLabTab: React.FC<FilmLabTabProps> = ({
  imageLayer,
  sourceImage,
  customRecipes,
  compareMode,
  hasCopiedParams,
  activeFilmHandleMode,
  onToggleFilmHandleMode,
  onToggleCompareOriginal,
  onBeginTransaction,
  onCommitTransaction,
  onUpdateFilmLab,
  onSaveFilmRecipe,
  onDeleteFilmRecipe,
  onImportFilmRecipe,
  onCopyParams,
  onPasteParams,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<FilmCategoryFilter>('all');
  const [openEffect, setOpenEffect] = useState<EffectAccordionKey | null>('grain');
  const [recipeName, setRecipeName] = useState('');
  const [recipeDesc, setRecipeDesc] = useState('');
  const importRecipeInputRef = useRef<HTMLInputElement>(null);

  const config = useMemo(
    () => normalizeFilmLabConfig(imageLayer?.filmLab),
    [imageLayer?.filmLab]
  );

  const activePreset = useMemo(
    () => BUILTIN_FILM_PRESETS.find((p) => p.id === config.presetId) ?? null,
    [config.presetId]
  );

  const allRecipes = useMemo(
    () => [...customRecipes, ...BUILTIN_FILM_RECIPES],
    [customRecipes]
  );

  // Live thumbnail previews rendered directly from the active image
  const presetThumbnails = useMemo(() => {
    const map: Record<string, string> = {};
    if (!isImageSourceReady(sourceImage)) {
      return map;
    }
    for (const preset of BUILTIN_FILM_PRESETS) {
      map[preset.id] = renderFilmPresetThumbnail(
        sourceImage,
        {
          enabled: true,
          presetId: preset.id,
          presetIntensity: 100,
          seed: config.seed,
          effects: createDefaultFilmEffects(),
        },
        88
      );
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceImage]);

  const recipeThumbnails = useMemo(() => {
    const map: Record<string, string> = {};
    if (!isImageSourceReady(sourceImage)) {
      return map;
    }
    for (const recipe of allRecipes) {
      map[recipe.id] = renderFilmPresetThumbnail(sourceImage, recipe.config, 88);
    }
    return map;
  }, [sourceImage, allRecipes]);

  const groupedPresets = useMemo(() => {
    if (categoryFilter === 'recipes') return [];
    const filtered =
      categoryFilter === 'all'
        ? BUILTIN_FILM_PRESETS
        : BUILTIN_FILM_PRESETS.filter((p) => p.category === categoryFilter);

    return FILM_ERA_ORDER.map((era) => ({
      eraId: era.id,
      eraLabel: era.label,
      presets: filtered.filter((p) => p.eraId === era.id),
    })).filter((g) => g.presets.length > 0);
  }, [categoryFilter]);

  if (!imageLayer) {
    return (
      <div className="p-4 text-xs text-[#8E96A4] leading-relaxed">
        请先选择一个图片图层以使用 Film Lab 胶片实验室。
      </div>
    );
  }

  const effectsActive = isFilmEffectsActive(config.effects);

  const updateEffects = (
    updater: (prev: FilmLabConfig['effects']) => FilmLabConfig['effects'],
    commitLabel?: string
  ) => {
    const next: FilmLabConfig = {
      ...cloneFilmLabConfig(config),
      enabled: true,
      effects: updater(cloneFilmLabConfig(config).effects),
    };
    onUpdateFilmLab(next, commitLabel, 'film_effect');
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = BUILTIN_FILM_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    // Switching simulation preset preserves ALL existing manual Film Effects!
    const next: FilmLabConfig = {
      ...cloneFilmLabConfig(config),
      enabled: true,
      presetId,
      presetIntensity: config.presetId === presetId ? config.presetIntensity : 100,
    };
    onUpdateFilmLab(next, `胶片模拟: ${preset.name}`, 'film_preset');
  };

  const handleClearPresetOnly = () => {
    const next: FilmLabConfig = {
      ...cloneFilmLabConfig(config),
      presetId: null,
      presetIntensity: 100,
    };
    onUpdateFilmLab(next, '取消胶片色彩预设（保留质感）', 'film_preset');
  };

  const handleResetEffectsOnly = () => {
    const next: FilmLabConfig = {
      ...cloneFilmLabConfig(config),
      effects: createDefaultFilmEffects(),
    };
    onToggleFilmHandleMode(null);
    onUpdateFilmLab(next, '重置胶片质感参数', 'film_reset');
  };

  const handleResetAllFilmLab = () => {
    onToggleFilmHandleMode(null);
    onUpdateFilmLab(
      createDefaultFilmLabConfig(config.seed),
      '清空全部胶片实验室参数',
      'film_reset'
    );
  };

  const handleRegenerateSeed = () => {
    const nextSeed = Math.floor(10000 + Math.random() * 89999);
    const next: FilmLabConfig = {
      ...cloneFilmLabConfig(config),
      seed: nextSeed,
    };
    onUpdateFilmLab(next, `重新生成纹理 (#${nextSeed})`, 'film_effect');
  };

  const handleRandomizeFrame = () => {
    const activeStyles = FRAME_STYLES.filter((s) => s.id !== 'none');
    const chosen = activeStyles[Math.floor(Math.random() * activeStyles.length)];
    const nextSeed = Math.floor(1000 + Math.random() * 89999);
    const nextWidth = Math.floor(20 + Math.random() * 38);
    const nextAging = Math.floor(15 + Math.random() * 72);
    updateEffects(
      (ef) => ({
        ...ef,
        frame: {
          enabled: true,
          style: chosen.id,
          width: nextWidth,
          opacity: 100,
          aging: nextAging,
          color: undefined,
          seed: nextSeed,
        },
      }),
      `随机相框: ${chosen.label}`
    );
  };

  const handleRandomizeScratchesAndAging = () => {
    const orientations: FilmScratchOrientation[] = ['vertical', 'horizontal', 'diagonal'];
    const orientation = orientations[Math.floor(Math.random() * orientations.length)];
    const nextSeed = Math.floor(10000 + Math.random() * 89999);
    const next = cloneFilmLabConfig(config);
    next.enabled = true;
    next.seed = nextSeed;
    next.effects.scratches = {
      enabled: true,
      orientation,
      density: Math.floor(20 + Math.random() * 55),
      length: Math.floor(30 + Math.random() * 55),
      width: Math.floor(15 + Math.random() * 45),
      opacity: Math.floor(35 + Math.random() * 45),
      agingTraces: true,
      agingIntensity: Math.floor(28 + Math.random() * 58),
    };
    onUpdateFilmLab(next, '随机划痕与做旧痕迹', 'film_effect');
  };

  const handleRandomizeFilmLook = () => {
    const preset =
      BUILTIN_FILM_PRESETS[Math.floor(Math.random() * BUILTIN_FILM_PRESETS.length)];
    const activeStyles = FRAME_STYLES.filter((s) => s.id !== 'none');
    const chosenFrame = activeStyles[Math.floor(Math.random() * activeStyles.length)];
    const orientations: FilmScratchOrientation[] = ['vertical', 'horizontal', 'diagonal'];
    const orientation = orientations[Math.floor(Math.random() * orientations.length)];
    const nextSeed = Math.floor(10000 + Math.random() * 89999);
    const nextFrameSeed = Math.floor(1000 + Math.random() * 89999);

    const next = createDefaultFilmLabConfig(nextSeed);
    next.enabled = true;
    next.presetId = preset.id;
    next.presetIntensity = Math.floor(75 + Math.random() * 25);

    // Grain
    next.effects.grain = {
      ...next.effects.grain,
      enabled: true,
      intensity: Math.floor(20 + Math.random() * 35),
      size: Math.random() > 0.5 ? 'medium' : 'fine',
    };

    // Random vignette or light leak
    if (Math.random() > 0.35) {
      next.effects.vignette = {
        ...next.effects.vignette,
        enabled: true,
        intensity: Math.floor(18 + Math.random() * 30),
      };
    }
    if (Math.random() > 0.55) {
      const leakColors: FilmLightLeakColorPreset[] = ['red', 'orange', 'yellow'];
      next.effects.lightLeak = {
        ...next.effects.lightLeak,
        enabled: true,
        intensity: Math.floor(18 + Math.random() * 30),
        colorPreset: leakColors[Math.floor(Math.random() * leakColors.length)],
        x: Math.random() > 0.5 ? 0.08 : 0.92,
        y: Math.random() > 0.5 ? 0.12 : 0.88,
      };
    }

    // Random scratches & aging traces
    const enableScratches = Math.random() > 0.25;
    next.effects.scratches = {
      enabled: enableScratches,
      orientation,
      density: Math.floor(18 + Math.random() * 45),
      length: Math.floor(28 + Math.random() * 52),
      width: Math.floor(15 + Math.random() * 35),
      opacity: Math.floor(30 + Math.random() * 40),
      agingTraces: true,
      agingIntensity: Math.floor(25 + Math.random() * 55),
    };

    // Random dust
    if (Math.random() > 0.35) {
      next.effects.dust = {
        ...next.effects.dust,
        enabled: true,
        count: Math.floor(15 + Math.random() * 40),
        opacity: Math.floor(25 + Math.random() * 40),
      };
    }

    // Random frame
    next.effects.frame = {
      enabled: true,
      style: chosenFrame.id,
      width: Math.floor(20 + Math.random() * 34),
      opacity: 100,
      aging: Math.floor(20 + Math.random() * 68),
      seed: nextFrameSeed,
    };

    onUpdateFilmLab(
      next,
      `随机胶片灵感: ${preset.name} + ${chosenFrame.label}`,
      'film_recipe'
    );
  };

  const handleApplyRecipe = (recipe: FilmRecipe) => {
    onUpdateFilmLab(
      cloneFilmLabConfig(recipe.config),
      `应用胶片配方: ${recipe.name}`,
      'film_recipe'
    );
  };

  const handleExportCurrentRecipeJson = (targetConfig: FilmLabConfig, name: string) => {
    const payload: FilmRecipe = {
      id: `recipe_${Date.now()}`,
      name: name.trim() || '自定义胶片配方',
      description: activePreset
        ? `${activePreset.eraLabel} · ${activePreset.name}`
        : '自定义胶片质感组合',
      createdAt: Date.now(),
      config: cloneFilmLabConfig(targetConfig),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${payload.name.replace(/[\\/:*?"<>|]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportRecipeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<FilmRecipe> & Partial<FilmLabConfig>;
      const rawCfg = parsed.config ? parsed.config : parsed;
      const imported: FilmRecipe = {
        id: `recipe_${Date.now().toString(36)}`,
        name:
          (typeof parsed.name === 'string' && parsed.name.trim()) ||
          file.name.replace(/\.json$/i, ''),
        description: typeof parsed.description === 'string' ? parsed.description : '导入的胶片配方',
        createdAt: Date.now(),
        config: normalizeFilmLabConfig(rawCfg),
      };
      onImportFilmRecipe(imported);
    } catch {
      // Ignore malformed JSON silently or rely on caller toast
    }
  };

  const toggleAccordion = (key: EffectAccordionKey) => {
    setOpenEffect((prev) => (prev === key ? null : key));
  };

  const effectSummaries: Array<{
    key: EffectAccordionKey;
    title: string;
    subtitle: string;
    enabled: boolean;
    summary: string;
    onToggle: (checked: boolean) => void;
  }> = [
    {
      key: 'grain',
      title: '胶片颗粒',
      subtitle: '空间相关银盐与彩噪颗粒',
      enabled: config.effects.grain.enabled,
      summary: config.effects.grain.enabled ? `${config.effects.grain.intensity}%` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, grain: { ...ef.grain, enabled } }),
          enabled ? '开启胶片颗粒' : '关闭胶片颗粒'
        ),
    },
    {
      key: 'vignette',
      title: '暗角',
      subtitle: '光学边缘衰减与中心定位',
      enabled: config.effects.vignette.enabled,
      summary: config.effects.vignette.enabled ? `${config.effects.vignette.intensity}%` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, vignette: { ...ef.vignette, enabled } }),
          enabled ? '开启胶片暗角' : '关闭胶片暗角'
        ),
    },
    {
      key: 'lightLeak',
      title: '漏光',
      subtitle: '可调方向、颜色与边缘光斑',
      enabled: config.effects.lightLeak.enabled,
      summary: config.effects.lightLeak.enabled ? `${config.effects.lightLeak.intensity}%` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, lightLeak: { ...ef.lightLeak, enabled } }),
          enabled ? '开启胶片漏光' : '关闭胶片漏光'
        ),
    },
    {
      key: 'halation',
      title: '光晕 (Halation)',
      subtitle: '高亮红橙胶片乳剂散射',
      enabled: config.effects.halation.enabled,
      summary: config.effects.halation.enabled ? `${config.effects.halation.intensity}%` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, halation: { ...ef.halation, enabled } }),
          enabled ? '开启高光光晕' : '关闭高光光晕'
        ),
    },
    {
      key: 'bloom',
      title: '柔化与朦胧 (Bloom)',
      subtitle: '光学弥散柔焦镜质感',
      enabled: config.effects.bloom.enabled,
      summary: config.effects.bloom.enabled ? `${config.effects.bloom.intensity}%` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, bloom: { ...ef.bloom, enabled } }),
          enabled ? '开启柔化朦胧' : '关闭柔化朦胧'
        ),
    },
    {
      key: 'fade',
      title: '褪色 (Fade)',
      subtitle: '黑场抬升与暗部/高光偏色',
      enabled: config.effects.fade.enabled,
      summary: config.effects.fade.enabled ? `黑场 +${config.effects.fade.blackLift}` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, fade: { ...ef.fade, enabled } }),
          enabled ? '开启胶片褪色' : '关闭胶片褪色'
        ),
    },
    {
      key: 'scratches',
      title: '划痕',
      subtitle: '片基刮痕与方向控制',
      enabled: config.effects.scratches.enabled,
      summary: config.effects.scratches.enabled ? `密度 ${config.effects.scratches.density}` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, scratches: { ...ef.scratches, enabled } }),
          enabled ? '开启胶片划痕' : '关闭胶片划痕'
        ),
    },
    {
      key: 'dust',
      title: '灰尘',
      subtitle: '随机分布细屑与纤维斑点',
      enabled: config.effects.dust.enabled,
      summary: config.effects.dust.enabled ? `数量 ${config.effects.dust.count}` : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => ({ ...ef, dust: { ...ef.dust, enabled } }),
          enabled ? '开启胶片灰尘' : '关闭胶片灰尘'
        ),
    },
    {
      key: 'frame',
      title: '相框与齿孔边框',
      subtitle: '拍立得、135齿孔、做旧撕边与宽银幕遮幅',
      enabled: Boolean(
        config.effects.frame?.enabled && config.effects.frame.style !== 'none'
      ),
      summary:
        config.effects.frame?.enabled && config.effects.frame.style !== 'none'
          ? FRAME_STYLES.find((s) => s.id === config.effects.frame?.style)?.label ?? '开'
          : '关',
      onToggle: (enabled) =>
        updateEffects(
          (ef) => {
            const current = ef.frame ?? {
              enabled: false,
              style: 'instant_white' as FilmFrameStyle,
              width: 30,
              opacity: 100,
              aging: 35,
            };
            return {
              ...ef,
              frame: {
                ...current,
                enabled,
                style:
                  enabled && current.style === 'none'
                    ? 'instant_white'
                    : current.style,
              },
            };
          },
          enabled ? '开启胶片相框' : '关闭胶片相框'
        ),
    },
  ];

  return (
    <div className="flex flex-col h-full">
      <input
        ref={importRecipeInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportRecipeFile}
      />

      {/* Top Studio Header Bar */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] space-y-2 shrink-0 bg-[#17191E]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-white truncate">
              Film Lab · 胶片实验室
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-pressed={compareMode !== 'off'}
              onClick={onToggleCompareOriginal}
              title="切换原图与胶片效果对比"
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 whitespace-nowrap ${
                compareMode !== 'off'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-[#23262F] hover:bg-[#2E323D] text-[#C8CDD6]'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>对比</span>
            </button>

            <label className="flex items-center gap-1 text-[10px] text-[#C8CDD6] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                aria-label="启用胶片实验室"
                checked={config.enabled}
                onChange={(e) =>
                  onUpdateFilmLab(
                    { ...cloneFilmLabConfig(config), enabled: e.target.checked },
                    e.target.checked ? '开启胶片实验室总开关' : '暂时关闭胶片实验室',
                    'film_effect'
                  )
                }
                className="accent-amber-500"
              />
              <span>总开关</span>
            </label>
          </div>
        </div>

        {/* Seed + Copy/Paste + Reset Actions */}
        <div className="flex items-center justify-between gap-1.5 text-[10px]">
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[#8E96A4] font-mono-tabular whitespace-nowrap">
              种子 #{config.seed}
            </span>
            <button
              type="button"
              onClick={handleRegenerateSeed}
              title="更新随机种子以重新生成颗粒、漏光角度与灰尘划痕纹理"
              className="px-1.5 py-0.5 rounded bg-[#23262F] hover:bg-[#2E323D] text-[#D0D5DD] flex items-center gap-1 whitespace-nowrap"
            >
              <Shuffle className="w-2.5 h-2.5" />
              <span>换纹理</span>
            </button>
            <button
              type="button"
              onClick={handleRandomizeFilmLook}
              title="一键随机组合胶片模拟预设、相框边框、做旧痕迹与划痕颗粒"
              className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 flex items-center gap-1 whitespace-nowrap"
            >
              <Dices className="w-2.5 h-2.5" />
              <span>随机胶片</span>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onCopyParams}
              title="复制当前照片参数（含胶片实验室配置）"
              className="p-1 rounded bg-[#23262F] hover:bg-[#2E323D] text-[#C8CDD6]"
              aria-label="复制参数"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={!hasCopiedParams}
              onClick={onPasteParams}
              title="粘贴已复制的调色与胶片参数"
              className="px-1.5 py-0.5 rounded bg-[#23262F] hover:bg-[#2E323D] disabled:opacity-35 text-[#C8CDD6] whitespace-nowrap"
            >
              粘贴
            </button>
            {(config.presetId || effectsActive) && (
              <button
                type="button"
                onClick={handleResetAllFilmLab}
                title="清空胶片模拟预设并重置全部 9 项质感参数"
                className="px-1.5 py-0.5 rounded bg-[#23262F] hover:bg-red-500/20 text-[#C8CDD6] hover:text-red-200 flex items-center gap-0.5 whitespace-nowrap"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>重置</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div
        role="tablist"
        aria-label="胶片分类筛选"
        className="px-3 py-2 border-b border-white/[0.06] grid grid-cols-5 gap-1 shrink-0 bg-[#15171C]"
      >
        {CATEGORY_TABS.map((tab) => {
          const active = categoryFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setCategoryFilter(tab.id)}
              className={`py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                active
                  ? 'bg-amber-500 text-black font-semibold'
                  : 'bg-[#20232B] text-[#9BA3B0] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto studio-scroll">
        {categoryFilter === 'recipes' ? (
          /* ---------------- FILM RECIPES VIEW ---------------- */
          <div className="p-3 space-y-3">
            <div className="rounded-lg border border-white/[0.08] bg-[#1B1E25] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-white">
                  保存当前组合为胶片配方
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => importRecipeInputRef.current?.click()}
                    title="从本地 JSON 文件导入胶片配方"
                    className="px-1.5 py-0.5 rounded bg-[#252934] hover:bg-[#313644] text-[10px] text-[#D0D5DD] flex items-center gap-1"
                  >
                    <Upload className="w-2.5 h-2.5" />
                    <span>导入</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleExportCurrentRecipeJson(
                        config,
                        recipeName || activePreset?.name || 'LiteCanvas配方'
                      )
                    }
                    title="将当前 Film Lab 配置导出为 JSON 配方文件"
                    className="px-1.5 py-0.5 rounded bg-[#252934] hover:bg-[#313644] text-[10px] text-[#D0D5DD] flex items-center gap-1"
                  >
                    <Download className="w-2.5 h-2.5" />
                    <span>导出</span>
                  </button>
                </div>
              </div>

              <input
                type="text"
                aria-label="胶片配方名称"
                value={recipeName}
                onChange={(e) => setRecipeName(e.target.value)}
                placeholder="配方名称（如：Autumn Memories）"
                className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-xs text-white placeholder:text-[#667080] focus:outline-none focus:border-amber-500/60"
              />
              <input
                type="text"
                aria-label="胶片配方备注"
                value={recipeDesc}
                onChange={(e) => setRecipeDesc(e.target.value)}
                placeholder="可选备注（年代风格 / 适用场景）"
                className="w-full bg-[#121418] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#D0D5DD] placeholder:text-[#667080] focus:outline-none focus:border-amber-500/60"
              />
              <button
                type="button"
                onClick={() => {
                  const trimmed = recipeName.trim() || `胶片配方 ${customRecipes.length + 1}`;
                  onSaveFilmRecipe(
                    trimmed,
                    recipeDesc.trim() ||
                      (activePreset
                        ? `${activePreset.eraLabel} · ${activePreset.name}`
                        : '纯质感组合配方'),
                    cloneFilmLabConfig(config)
                  );
                  setRecipeName('');
                  setRecipeDesc('');
                }}
                className="w-full py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>保存当前配方</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#8E96A4]">
                <span>可用配方（{allRecipes.length}）</span>
                <span>点击即可整组套用</span>
              </div>

              {allRecipes.map((recipe) => {
                const thumb = recipeThumbnails[recipe.id];
                const presetMeta = BUILTIN_FILM_PRESETS.find(
                  (p) => p.id === recipe.config.presetId
                );
                return (
                  <div
                    key={recipe.id}
                    className="group rounded-lg border border-white/[0.08] bg-[#1B1E25] hover:border-amber-500/45 overflow-hidden transition-colors"
                  >
                    <div className="flex items-stretch">
                      <button
                        type="button"
                        onClick={() => handleApplyRecipe(recipe)}
                        className="flex-1 flex items-center gap-2.5 p-2 text-left min-w-0"
                      >
                        <div className="w-14 h-12 rounded bg-[#121418] overflow-hidden shrink-0 border border-white/[0.06]">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={recipe.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-[#667080]">
                              配方
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-medium text-white truncate">
                              {recipe.name}
                            </span>
                            <span className="text-[10px] text-[#7D8594] shrink-0">
                              {recipe.isBuiltin ? '精选' : '我的'}
                            </span>
                          </div>
                          <p className="text-[10px] text-[#9BA3B0] line-clamp-1">
                            {recipe.description ||
                              (presetMeta ? `${presetMeta.eraLabel} · ${presetMeta.name}` : '质感组合')}
                          </p>
                          <p className="text-[10px] text-[#6E7684] font-mono-tabular">
                            {presetMeta
                              ? `${presetMeta.name} ${recipe.config.presetIntensity}%`
                              : '无色彩预设'}{' '}
                            · 种子 #{recipe.config.seed}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-col justify-center gap-1 pr-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleExportCurrentRecipeJson(recipe.config, recipe.name)
                          }
                          aria-label={`导出配方 ${recipe.name}`}
                          title="导出 JSON 配方"
                          className="p-1 rounded hover:bg-[#2A2E39] text-[#8E96A4] hover:text-white"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        {!recipe.isBuiltin && (
                          <button
                            type="button"
                            onClick={() => onDeleteFilmRecipe(recipe.id)}
                            aria-label={`删除配方 ${recipe.name}`}
                            title="删除配方"
                            className="p-1 rounded hover:bg-red-500/20 text-[#8E96A4] hover:text-red-300"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* ---------------- SIMULATION + 8 MANUAL EFFECTS ---------------- */
          <div className="divide-y divide-white/[0.06]">
            {/* Section A: Film Simulation */}
            <section className="p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-white">
                    胶片风格模拟
                  </h3>
                  <p className="text-[10px] text-[#8E96A4]">
                    仅模拟胶片色彩与影调曲线，切换不覆盖手动质感
                  </p>
                </div>
                {activePreset && (
                  <button
                    type="button"
                    onClick={handleClearPresetOnly}
                    className="px-1.5 py-0.5 rounded bg-[#23262F] hover:bg-[#2E323D] text-[10px] text-[#D0D5DD] shrink-0"
                  >
                    取消预设
                  </button>
                )}
              </div>

              {/* Simulation Intensity Control */}
              <div className="rounded-lg bg-[#1B1E25] border border-white/[0.06] px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label htmlFor="film-sim-intensity" className="text-[#E4E7EC] font-medium">
                    风格强度
                  </label>
                  <span className="font-mono-tabular text-amber-300">
                    {activePreset
                      ? `${config.presetIntensity}%`
                      : '未选择（可单独调质感）'}
                  </span>
                </div>
                <input
                  id="film-sim-intensity"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  disabled={!activePreset}
                  value={config.presetIntensity}
                  onPointerDown={() =>
                    activePreset &&
                    onBeginTransaction('film_preset', '调整胶片风格强度')
                  }
                  onChange={(e) => {
                    if (!activePreset) return;
                    onBeginTransaction('film_preset', '调整胶片风格强度');
                    onUpdateFilmLab({
                      ...cloneFilmLabConfig(config),
                      enabled: true,
                      presetIntensity: Number(e.target.value),
                    });
                  }}
                  onPointerUp={() =>
                    activePreset &&
                    onCommitTransaction('调整胶片风格强度', 'film_preset')
                  }
                  onBlur={() =>
                    activePreset &&
                    onCommitTransaction('调整胶片风格强度', 'film_preset')
                  }
                  className="studio-slider w-full disabled:opacity-40"
                />
                {activePreset && (
                  <p className="text-[10px] text-[#8E96A4] leading-snug">
                    {activePreset.eraLabel} · {activePreset.name}：{activePreset.description}
                  </p>
                )}
              </div>

              {/* Era-grouped Two-Level Preset Grid */}
              <div className="space-y-3">
                {groupedPresets.map((group) => (
                  <div key={group.eraId} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[#8E96A4] tracking-wide">
                      <span>{group.eraLabel}</span>
                      <span className="font-mono-tabular text-[#6E7684]">
                        {group.presets.length} 款
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {group.presets.map((preset) => {
                        const selected = config.presetId === preset.id;
                        const thumb = presetThumbnails[preset.id];
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleSelectPreset(preset.id)}
                            title={preset.description}
                            className={`rounded-lg overflow-hidden border text-left transition-colors ${
                              selected
                                ? 'border-amber-500 ring-1 ring-amber-500/40'
                                : 'border-white/[0.08] hover:border-white/25'
                            }`}
                          >
                            <div className="aspect-[4/3] bg-[#121418] overflow-hidden relative">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={preset.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] text-[#6E7684]">
                                  {preset.name}
                                </div>
                              )}
                            </div>
                            <div className="px-2 py-1.5 bg-[#1D2027]">
                              <div className="text-[11px] font-medium text-[#E4E7EC] truncate">
                                {preset.name}
                              </div>
                              <div className="text-[10px] text-[#7D8594] truncate">
                                {preset.eraLabel} · {preset.badgeLabel}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Section B: 8 Independent Manual Film Effects */}
            <section className="p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#9BA3B0]" />
                  <div>
                    <h3 className="text-xs font-semibold text-white">
                      胶片质感控制
                    </h3>
                    <p className="text-[10px] text-[#8E96A4]">
                      9 项独立质感效果，可单独启用并自由组合
                    </p>
                  </div>
                </div>
                {effectsActive && (
                  <button
                    type="button"
                    onClick={handleResetEffectsOnly}
                    className="px-1.5 py-0.5 rounded bg-[#23262F] hover:bg-[#2E323D] text-[10px] text-[#D0D5DD] shrink-0"
                  >
                    仅重置质感
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {effectSummaries.map((item) => {
                  const isOpen = openEffect === item.key;
                  return (
                    <div
                      key={item.key}
                      className={`rounded-lg border transition-colors ${
                        item.enabled
                          ? 'border-amber-500/35 bg-[#1B1E26]'
                          : 'border-white/[0.07] bg-[#16181E]'
                      }`}
                    >
                      {/* Accordion Header */}
                      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleAccordion(item.key)}
                          className="flex items-center gap-1.5 text-left min-w-0 flex-1"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-[#E4E7EC] truncate">
                              {item.title}
                            </div>
                            <div className="text-[9.5px] text-[#7D8594] truncate">
                              {item.subtitle}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[10px] font-mono-tabular ${
                              item.enabled ? 'text-amber-300' : 'text-[#6E7684]'
                            }`}
                          >
                            {item.summary}
                          </span>
                          <input
                            type="checkbox"
                            aria-label={`启用${item.title}`}
                            checked={item.enabled}
                            onChange={(e) => item.onToggle(e.target.checked)}
                            className="accent-amber-500 cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Accordion Controls */}
                      {isOpen && (
                        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-white/[0.06] space-y-2.5">
                          {item.key === 'grain' && (
                            <>
                              <SliderRow
                                id="film-grain-intensity"
                                label="颗粒强度"
                                unit="%"
                                value={config.effects.grain.intensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整胶片颗粒')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    grain: { ...ef.grain, enabled: true, intensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整胶片颗粒', 'film_effect')
                                }
                              />
                              <div className="space-y-1">
                                <span className="text-[11px] text-[#B5BBC6]">
                                  颗粒尺寸
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                  {GRAIN_SIZES.map((gs) => (
                                    <button
                                      key={gs.id}
                                      type="button"
                                      onClick={() =>
                                        updateEffects(
                                          (ef) => ({
                                            ...ef,
                                            grain: {
                                              ...ef.grain,
                                              enabled: true,
                                              size: gs.id,
                                            },
                                          }),
                                          `切换颗粒尺寸: ${gs.label}`
                                        )
                                      }
                                      className={`py-1 rounded text-[11px] ${
                                        config.effects.grain.size === gs.id
                                          ? 'bg-amber-500 text-black font-semibold'
                                          : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                                      }`}
                                    >
                                      {gs.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <SliderRow
                                id="film-grain-roughness"
                                label="粗糙度"
                                unit="%"
                                value={config.effects.grain.roughness}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整颗粒粗糙度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    grain: { ...ef.grain, enabled: true, roughness: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整颗粒粗糙度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-grain-color"
                                label="彩色颗粒比例"
                                unit="%"
                                value={config.effects.grain.colorAmount}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整彩色颗粒')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    grain: { ...ef.grain, enabled: true, colorAmount: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整彩色颗粒', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-grain-weight"
                                label="暗部 ↔ 高光分布"
                                unit="%"
                                value={config.effects.grain.highlightWeight}
                                min={0}
                                max={100}
                                title="较小值让颗粒偏重暗部，较大值偏重高光"
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整颗粒明暗分布')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    grain: {
                                      ...ef.grain,
                                      enabled: true,
                                      highlightWeight: v,
                                    },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整颗粒明暗分布', 'film_effect')
                                }
                              />
                            </>
                          )}

                          {item.key === 'vignette' && (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  aria-pressed={activeFilmHandleMode === 'vignette'}
                                  onClick={() =>
                                    onToggleFilmHandleMode(
                                      activeFilmHandleMode === 'vignette' ? null : 'vignette'
                                    )
                                  }
                                  className={`px-2 py-1 rounded text-[10px] font-medium flex items-center gap-1 whitespace-nowrap ${
                                    activeFilmHandleMode === 'vignette'
                                      ? 'bg-amber-500 text-black'
                                      : 'bg-[#252934] hover:bg-[#313644] text-[#E4E7EC]'
                                  }`}
                                >
                                  <Crosshair className="w-3 h-3 shrink-0" />
                                  <span>
                                    {activeFilmHandleMode === 'vignette'
                                      ? '拖动中：在画布拖暗角中心'
                                      : '在画布拖动暗角中心'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateEffects(
                                      (ef) => ({
                                        ...ef,
                                        vignette: { ...ef.vignette, cx: 0.5, cy: 0.5 },
                                      }),
                                      '暗角中心归中'
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#23262F] text-[10px] text-[#9BA3B0] hover:text-white whitespace-nowrap shrink-0"
                                >
                                  归中
                                </button>
                              </div>
                              <SliderRow
                                id="film-vig-intensity"
                                label="暗角强度"
                                unit="%"
                                value={config.effects.vignette.intensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整暗角强度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    vignette: { ...ef.vignette, enabled: true, intensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整暗角强度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-vig-range"
                                label="作用范围"
                                unit="%"
                                value={config.effects.vignette.range}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整暗角范围')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    vignette: { ...ef.vignette, enabled: true, range: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整暗角范围', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-vig-feather"
                                label="过渡羽化"
                                unit="%"
                                value={config.effects.vignette.feather}
                                min={5}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整暗角羽化')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    vignette: { ...ef.vignette, enabled: true, feather: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整暗角羽化', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-vig-roundness"
                                label="圆度（椭圆 ↔ 正圆）"
                                value={config.effects.vignette.roundness}
                                min={-100}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整暗角圆度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    vignette: { ...ef.vignette, enabled: true, roundness: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整暗角圆度', 'film_effect')
                                }
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <SliderRow
                                  id="film-vig-cx"
                                  label="中心 X"
                                  unit="%"
                                  value={Math.round(config.effects.vignette.cx * 100)}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整暗角中心')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      vignette: { ...ef.vignette, enabled: true, cx: v / 100 },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整暗角中心', 'film_effect')
                                  }
                                />
                                <SliderRow
                                  id="film-vig-cy"
                                  label="中心 Y"
                                  unit="%"
                                  value={Math.round(config.effects.vignette.cy * 100)}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整暗角中心')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      vignette: { ...ef.vignette, enabled: true, cy: v / 100 },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整暗角中心', 'film_effect')
                                  }
                                />
                              </div>
                            </>
                          )}

                          {item.key === 'lightLeak' && (
                            <>
                              <div className="space-y-2">
                                <button
                                  type="button"
                                  aria-pressed={activeFilmHandleMode === 'lightLeak'}
                                  onClick={() =>
                                    onToggleFilmHandleMode(
                                      activeFilmHandleMode === 'lightLeak' ? null : 'lightLeak'
                                    )
                                  }
                                  className={`w-full px-2.5 py-1.5 rounded text-[10px] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap ${
                                    activeFilmHandleMode === 'lightLeak'
                                      ? 'bg-amber-500 text-black'
                                      : 'bg-[#252934] hover:bg-[#313644] text-[#E4E7EC]'
                                  }`}
                                >
                                  <Crosshair className="w-3 h-3 shrink-0" />
                                  <span>
                                    {activeFilmHandleMode === 'lightLeak'
                                      ? '拖动中：在画布拖漏光点'
                                      : '在画布拖动漏光位置'}
                                  </span>
                                </button>
                                <div className="grid grid-cols-4 gap-1">
                                  {LEAK_COLORS.map((lc) => (
                                    <button
                                      key={lc.id}
                                      type="button"
                                      onClick={() =>
                                        updateEffects(
                                          (ef) => ({
                                            ...ef,
                                            lightLeak: {
                                              ...ef.lightLeak,
                                              enabled: true,
                                              colorPreset: lc.id,
                                            },
                                          }),
                                          `漏光颜色: ${lc.label}`
                                        )
                                      }
                                      title={lc.label}
                                      className={`px-1.5 py-1 rounded text-[10px] flex items-center justify-center gap-1 whitespace-nowrap ${
                                        config.effects.lightLeak.colorPreset === lc.id
                                          ? 'bg-amber-500 text-black font-semibold'
                                          : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                                      }`}
                                    >
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{ backgroundColor: lc.swatch }}
                                      />
                                      <span>{lc.label}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                              {config.effects.lightLeak.colorPreset === 'custom' && (
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-[#B5BBC6]">自定义漏光色</span>
                                  <input
                                    type="color"
                                    aria-label="自定义漏光颜色"
                                    value={config.effects.lightLeak.customColor}
                                    onChange={(e) =>
                                      updateEffects(
                                        (ef) => ({
                                          ...ef,
                                          lightLeak: {
                                            ...ef.lightLeak,
                                            enabled: true,
                                            customColor: e.target.value,
                                          },
                                        }),
                                        '修改自定义漏光颜色'
                                      )
                                    }
                                    className="w-8 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                                  />
                                </div>
                              )}
                              <SliderRow
                                id="film-leak-intensity"
                                label="漏光强度"
                                unit="%"
                                value={config.effects.lightLeak.intensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整漏光强度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    lightLeak: { ...ef.lightLeak, enabled: true, intensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整漏光强度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-leak-size"
                                label="范围大小"
                                unit="%"
                                value={config.effects.lightLeak.size}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整漏光范围')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    lightLeak: { ...ef.lightLeak, enabled: true, size: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整漏光范围', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-leak-angle"
                                label="角度旋转"
                                unit="°"
                                value={config.effects.lightLeak.angle}
                                min={-180}
                                max={180}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整漏光角度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    lightLeak: { ...ef.lightLeak, enabled: true, angle: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整漏光角度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-leak-feather"
                                label="边缘柔和度"
                                unit="%"
                                value={config.effects.lightLeak.feather}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整漏光柔和度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    lightLeak: { ...ef.lightLeak, enabled: true, feather: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整漏光柔和度', 'film_effect')
                                }
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <SliderRow
                                  id="film-leak-x"
                                  label="位置 X"
                                  unit="%"
                                  value={Math.round(config.effects.lightLeak.x * 100)}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整漏光位置')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      lightLeak: { ...ef.lightLeak, enabled: true, x: v / 100 },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整漏光位置', 'film_effect')
                                  }
                                />
                                <SliderRow
                                  id="film-leak-y"
                                  label="位置 Y"
                                  unit="%"
                                  value={Math.round(config.effects.lightLeak.y * 100)}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整漏光位置')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      lightLeak: { ...ef.lightLeak, enabled: true, y: v / 100 },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整漏光位置', 'film_effect')
                                  }
                                />
                              </div>
                            </>
                          )}

                          {item.key === 'halation' && (
                            <>
                              <SliderRow
                                id="film-hal-intensity"
                                label="光晕强度"
                                unit="%"
                                value={config.effects.halation.intensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整高光光晕')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    halation: { ...ef.halation, enabled: true, intensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整高光光晕', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-hal-radius"
                                label="扩散半径"
                                unit="%"
                                value={config.effects.halation.radius}
                                min={5}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整光晕半径')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    halation: { ...ef.halation, enabled: true, radius: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整光晕半径', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-hal-thresh"
                                label="触发高光阈值"
                                unit="%"
                                value={config.effects.halation.threshold}
                                min={40}
                                max={98}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整光晕阈值')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    halation: { ...ef.halation, enabled: true, threshold: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整光晕阈值', 'film_effect')
                                }
                              />
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[#B5BBC6]">散射色调</span>
                                <input
                                  type="color"
                                  aria-label="光晕散射颜色"
                                  value={config.effects.halation.color}
                                  onChange={(e) =>
                                    updateEffects(
                                      (ef) => ({
                                        ...ef,
                                        halation: {
                                          ...ef.halation,
                                          enabled: true,
                                          color: e.target.value,
                                        },
                                      }),
                                      '修改光晕色调'
                                    )
                                  }
                                  className="w-8 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                                />
                              </div>
                            </>
                          )}

                          {item.key === 'bloom' && (
                            <>
                              <SliderRow
                                id="film-bloom-intensity"
                                label="柔化强度"
                                unit="%"
                                value={config.effects.bloom.intensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整柔化强度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    bloom: { ...ef.bloom, enabled: true, intensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整柔化强度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-bloom-radius"
                                label="扩散范围"
                                unit="%"
                                value={config.effects.bloom.radius}
                                min={5}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整柔化范围')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    bloom: { ...ef.bloom, enabled: true, radius: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整柔化范围', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-bloom-hi"
                                label="高光柔化占比"
                                unit="%"
                                value={config.effects.bloom.highlightRatio}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整高光柔化比例')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    bloom: {
                                      ...ef.bloom,
                                      enabled: true,
                                      highlightRatio: v,
                                    },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整高光柔化比例', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-bloom-detail"
                                label="细节保留度"
                                unit="%"
                                value={config.effects.bloom.detailRetention}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整柔化细节保留')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    bloom: {
                                      ...ef.bloom,
                                      enabled: true,
                                      detailRetention: v,
                                    },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整柔化细节保留', 'film_effect')
                                }
                              />
                            </>
                          )}

                          {item.key === 'fade' && (
                            <>
                              <SliderRow
                                id="film-fade-black"
                                label="黑场抬升"
                                unit="%"
                                value={config.effects.fade.blackLift}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整黑场抬升')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    fade: { ...ef.fade, enabled: true, blackLift: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整黑场抬升', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-fade-hi"
                                label="高光压暗衰减"
                                unit="%"
                                value={config.effects.fade.highlightRollOff}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整高光衰减')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    fade: {
                                      ...ef.fade,
                                      enabled: true,
                                      highlightRollOff: v,
                                    },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整高光衰减', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-fade-sat"
                                label="整体饱和度衰减"
                                unit="%"
                                value={config.effects.fade.saturationAttenuation}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整褪色饱和度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    fade: {
                                      ...ef.fade,
                                      enabled: true,
                                      saturationAttenuation: v,
                                    },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整褪色饱和度', 'film_effect')
                                }
                              />
                              <div className="grid grid-cols-2 gap-2 items-end">
                                <SliderRow
                                  id="film-fade-sh-str"
                                  label="暗部偏色强度"
                                  unit="%"
                                  value={config.effects.fade.shadowTintStrength}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整褪色暗部偏色')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      fade: {
                                        ...ef.fade,
                                        enabled: true,
                                        shadowTintStrength: v,
                                      },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整褪色暗部偏色', 'film_effect')
                                  }
                                />
                                <div className="flex items-center justify-between text-[10px]">
                                  <span className="text-[#9BA3B0]">暗部色</span>
                                  <input
                                    type="color"
                                    aria-label="暗部偏色颜色"
                                    value={config.effects.fade.shadowTintColor}
                                    onChange={(e) =>
                                      updateEffects(
                                        (ef) => ({
                                          ...ef,
                                          fade: {
                                            ...ef.fade,
                                            enabled: true,
                                            shadowTintColor: e.target.value,
                                          },
                                        }),
                                        '修改褪色暗部色'
                                      )
                                    }
                                    className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                                  />
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-2 items-end">
                                <SliderRow
                                  id="film-fade-hi-str"
                                  label="高光偏色强度"
                                  unit="%"
                                  value={config.effects.fade.highlightTintStrength}
                                  min={0}
                                  max={100}
                                  onDragStart={() =>
                                    onBeginTransaction('film_effect', '调整褪色高光偏色')
                                  }
                                  onChange={(v) =>
                                    updateEffects((ef) => ({
                                      ...ef,
                                      fade: {
                                        ...ef.fade,
                                        enabled: true,
                                        highlightTintStrength: v,
                                      },
                                    }))
                                  }
                                  onDragEnd={() =>
                                    onCommitTransaction('调整褪色高光偏色', 'film_effect')
                                  }
                                />
                                <div className="flex items-center justify-between text-[10px]">
                                  <span className="text-[#9BA3B0]">高光色</span>
                                  <input
                                    type="color"
                                    aria-label="高光偏色颜色"
                                    value={config.effects.fade.highlightTintColor}
                                    onChange={(e) =>
                                      updateEffects(
                                        (ef) => ({
                                          ...ef,
                                          fade: {
                                            ...ef.fade,
                                            enabled: true,
                                            highlightTintColor: e.target.value,
                                          },
                                        }),
                                        '修改褪色高光色'
                                      )
                                    }
                                    className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                                  />
                                </div>
                              </div>
                            </>
                          )}

                          {item.key === 'scratches' && (
                            <>
                              <div className="flex items-center justify-between gap-2 pb-1">
                                <span className="text-[11px] text-[#B5BBC6]">
                                  划痕方向
                                </span>
                                <button
                                  type="button"
                                  onClick={handleRandomizeScratchesAndAging}
                                  className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] flex items-center gap-1"
                                  title="随机生成划痕方向、密度以及化学水渍与做旧折痕"
                                >
                                  <Dices className="w-3 h-3" />
                                  <span>随机划痕与做旧</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-3 gap-1">
                                {SCRATCH_ORIENTATIONS.map((so) => (
                                  <button
                                    key={so.id}
                                    type="button"
                                    onClick={() =>
                                      updateEffects(
                                        (ef) => ({
                                          ...ef,
                                          scratches: {
                                            ...ef.scratches,
                                            enabled: true,
                                            orientation: so.id,
                                          },
                                        }),
                                        `切换划痕方向: ${so.label}`
                                      )
                                    }
                                    className={`py-1 rounded text-[11px] ${
                                      config.effects.scratches.orientation === so.id
                                        ? 'bg-amber-500 text-black font-semibold'
                                        : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                                    }`}
                                  >
                                    {so.label}
                                  </button>
                                ))}
                              </div>
                              <SliderRow
                                id="film-scratch-density"
                                label="划痕密度"
                                value={config.effects.scratches.density}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整划痕密度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    scratches: { ...ef.scratches, enabled: true, density: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整划痕密度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-scratch-length"
                                label="划痕长度"
                                unit="%"
                                value={config.effects.scratches.length}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整划痕长度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    scratches: { ...ef.scratches, enabled: true, length: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整划痕长度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-scratch-width"
                                label="划痕宽度"
                                unit="%"
                                value={config.effects.scratches.width}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整划痕宽度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    scratches: { ...ef.scratches, enabled: true, width: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整划痕宽度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-scratch-opacity"
                                label="划痕不透明度"
                                unit="%"
                                value={config.effects.scratches.opacity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整划痕不透明度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    scratches: { ...ef.scratches, enabled: true, opacity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整划痕不透明度', 'film_effect')
                                }
                              />
                              <div className="pt-1.5 border-t border-white/[0.06] space-y-2">
                                <label className="flex items-center justify-between gap-2 text-[11px] text-[#D0D5DD] cursor-pointer">
                                  <span>做旧水渍、折痕与磨损痕迹</span>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(config.effects.scratches.agingTraces)}
                                    onChange={(e) =>
                                      updateEffects(
                                        (ef) => ({
                                          ...ef,
                                          scratches: {
                                            ...ef.scratches,
                                            enabled: true,
                                            agingTraces: e.target.checked,
                                            agingIntensity:
                                              ef.scratches.agingIntensity ?? 45,
                                          },
                                        }),
                                        e.target.checked ? '开启随机做旧痕迹' : '关闭随机做旧痕迹'
                                      )
                                    }
                                    className="accent-amber-500 cursor-pointer"
                                  />
                                </label>
                                {config.effects.scratches.agingTraces && (
                                  <SliderRow
                                    id="film-scratch-aging-intensity"
                                    label="做旧痕迹强度"
                                    unit="%"
                                    value={config.effects.scratches.agingIntensity ?? 45}
                                    min={5}
                                    max={100}
                                    onDragStart={() =>
                                      onBeginTransaction('film_effect', '调整做旧痕迹强度')
                                    }
                                    onChange={(v) =>
                                      updateEffects((ef) => ({
                                        ...ef,
                                        scratches: {
                                          ...ef.scratches,
                                          enabled: true,
                                          agingTraces: true,
                                          agingIntensity: v,
                                        },
                                      }))
                                    }
                                    onDragEnd={() =>
                                      onCommitTransaction('调整做旧痕迹强度', 'film_effect')
                                    }
                                  />
                                )}
                              </div>
                            </>
                          )}

                          {item.key === 'dust' && (
                            <>
                              <SliderRow
                                id="film-dust-count"
                                label="灰尘数量"
                                value={config.effects.dust.count}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整灰尘数量')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    dust: { ...ef.dust, enabled: true, count: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整灰尘数量', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-dust-size"
                                label="灰尘颗粒大小"
                                unit="%"
                                value={config.effects.dust.size}
                                min={10}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整灰尘大小')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    dust: { ...ef.dust, enabled: true, size: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整灰尘大小', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-dust-opacity"
                                label="灰尘不透明度"
                                unit="%"
                                value={config.effects.dust.opacity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整灰尘不透明度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    dust: { ...ef.dust, enabled: true, opacity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整灰尘不透明度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-dust-cluster"
                                label="分布聚集度"
                                unit="%"
                                value={config.effects.dust.clusterDensity}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整灰尘分布密度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => ({
                                    ...ef,
                                    dust: { ...ef.dust, enabled: true, clusterDensity: v },
                                  }))
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整灰尘分布密度', 'film_effect')
                                }
                              />
                            </>
                          )}

                          {item.key === 'frame' && (
                            <>
                              <div className="flex items-center justify-between gap-2 pb-1">
                                <span className="text-[11px] text-[#B5BBC6]">
                                  边框样式
                                </span>
                                <button
                                  type="button"
                                  onClick={handleRandomizeFrame}
                                  className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] flex items-center gap-1"
                                  title="随机选取相框风格、边框宽度、发黄老化程度与撕边纹理"
                                >
                                  <Dices className="w-3 h-3" />
                                  <span>随机相框</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-1">
                                {FRAME_STYLES.map((fs) => {
                                  const isSelected =
                                    (config.effects.frame?.style ?? 'none') === fs.id;
                                  return (
                                    <button
                                      key={fs.id}
                                      type="button"
                                      onClick={() =>
                                        updateEffects(
                                          (ef) => {
                                            const prev = ef.frame ?? {
                                              enabled: false,
                                              style: 'none' as FilmFrameStyle,
                                              width: 30,
                                              opacity: 100,
                                              aging: 35,
                                            };
                                            return {
                                              ...ef,
                                              frame: {
                                                ...prev,
                                                enabled: fs.id !== 'none',
                                                style: fs.id,
                                              },
                                            };
                                          },
                                          `切换相框样式: ${fs.label}`
                                        )
                                      }
                                      className={`py-1.5 px-2 rounded text-[11px] text-left truncate ${
                                        isSelected
                                          ? 'bg-amber-500 text-black font-semibold'
                                          : 'bg-[#252934] text-[#B5BBC6] hover:text-white'
                                      }`}
                                    >
                                      {fs.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <SliderRow
                                id="film-frame-width"
                                label="边框宽度"
                                unit="%"
                                value={config.effects.frame?.width ?? 30}
                                min={5}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整相框宽度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => {
                                    const prev = ef.frame ?? {
                                      enabled: true,
                                      style: 'instant_white' as FilmFrameStyle,
                                      width: 30,
                                      opacity: 100,
                                      aging: 35,
                                    };
                                    return {
                                      ...ef,
                                      frame: {
                                        ...prev,
                                        enabled: prev.style !== 'none',
                                        style:
                                          prev.style === 'none'
                                            ? 'instant_white'
                                            : prev.style,
                                        width: v,
                                      },
                                    };
                                  })
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整相框宽度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-frame-aging"
                                label="相框做旧发黄"
                                unit="%"
                                value={config.effects.frame?.aging ?? 35}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整相框做旧程度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => {
                                    const prev = ef.frame ?? {
                                      enabled: true,
                                      style: 'instant_white' as FilmFrameStyle,
                                      width: 30,
                                      opacity: 100,
                                      aging: 35,
                                    };
                                    return {
                                      ...ef,
                                      frame: {
                                        ...prev,
                                        enabled: prev.style !== 'none',
                                        style:
                                          prev.style === 'none'
                                            ? 'instant_white'
                                            : prev.style,
                                        aging: v,
                                      },
                                    };
                                  })
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整相框做旧程度', 'film_effect')
                                }
                              />
                              <SliderRow
                                id="film-frame-opacity"
                                label="相框不透明度"
                                unit="%"
                                value={config.effects.frame?.opacity ?? 100}
                                min={0}
                                max={100}
                                onDragStart={() =>
                                  onBeginTransaction('film_effect', '调整相框不透明度')
                                }
                                onChange={(v) =>
                                  updateEffects((ef) => {
                                    const prev = ef.frame ?? {
                                      enabled: true,
                                      style: 'instant_white' as FilmFrameStyle,
                                      width: 30,
                                      opacity: 100,
                                      aging: 35,
                                    };
                                    return {
                                      ...ef,
                                      frame: {
                                        ...prev,
                                        enabled: prev.style !== 'none',
                                        style:
                                          prev.style === 'none'
                                            ? 'instant_white'
                                            : prev.style,
                                        opacity: v,
                                      },
                                    };
                                  })
                                }
                                onDragEnd={() =>
                                  onCommitTransaction('调整相框不透明度', 'film_effect')
                                }
                              />
                              <div className="flex items-center justify-between gap-2 text-[11px] pt-0.5">
                                <span className="text-[#B5BBC6]">自定义底色</span>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="color"
                                    aria-label="自定义相框底色"
                                    value={config.effects.frame?.color || '#F7F5EE'}
                                    onChange={(e) =>
                                      updateEffects(
                                        (ef) => {
                                          const prev = ef.frame ?? {
                                            enabled: true,
                                            style: 'instant_white' as FilmFrameStyle,
                                            width: 30,
                                            opacity: 100,
                                            aging: 35,
                                          };
                                          return {
                                            ...ef,
                                            frame: {
                                              ...prev,
                                              enabled: prev.style !== 'none',
                                              color: e.target.value,
                                            },
                                          };
                                        },
                                        '调整相框颜色'
                                      )
                                    }
                                    className="w-6 h-5 rounded cursor-pointer bg-transparent border border-white/20"
                                  />
                                  {config.effects.frame?.color && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEffects(
                                          (ef) => ({
                                            ...ef,
                                            frame: ef.frame
                                              ? { ...ef.frame, color: undefined }
                                              : undefined,
                                          }),
                                          '恢复相框默认底色'
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-[#252934] hover:bg-[#2F3442] text-[10px] text-[#B5BBC6]"
                                    >
                                      默认
                                    </button>
                                  )}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
