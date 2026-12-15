import { buildCurveLut, clamp, clampByte, smoothstep } from './adjustments';
import type { CachedImageSource } from './webglPipeline';
import type {
  CurvePoint,
  FilmColorChannelResponse,
  FilmEffectsConfig,
  FilmEraId,
  FilmLabConfig,
  FilmRecipe,
  FilmSimulationPreset,
} from '../types/editor';

export const DEFAULT_FILM_SEED = 42817;

export function createDefaultFilmEffects(): FilmEffectsConfig {
  return {
    vignette: {
      enabled: false,
      intensity: 38,
      range: 58,
      feather: 62,
      roundness: 0,
      cx: 0.5,
      cy: 0.5,
    },
    lightLeak: {
      enabled: false,
      intensity: 45,
      colorPreset: 'orange',
      customColor: '#FF6B2C',
      x: 0.88,
      y: 0.16,
      size: 56,
      angle: -32,
      feather: 72,
    },
    grain: {
      enabled: false,
      intensity: 34,
      size: 'medium',
      roughness: 48,
      colorAmount: 18,
      highlightWeight: 40,
    },
    scratches: {
      enabled: false,
      density: 24,
      length: 55,
      width: 28,
      opacity: 42,
      orientation: 'vertical',
    },
    dust: {
      enabled: false,
      count: 28,
      size: 36,
      opacity: 45,
      clusterDensity: 45,
    },
    fade: {
      enabled: false,
      blackLift: 36,
      highlightRollOff: 28,
      saturationAttenuation: 18,
      shadowTintColor: '#2B3A4A',
      shadowTintStrength: 24,
      highlightTintColor: '#F3DFC1',
      highlightTintStrength: 20,
    },
    halation: {
      enabled: false,
      intensity: 42,
      radius: 46,
      threshold: 76,
      color: '#FF3B1F',
    },
    bloom: {
      enabled: false,
      intensity: 38,
      radius: 52,
      highlightRatio: 64,
      detailRetention: 68,
    },
  };
}

export function createDefaultFilmLabConfig(seed = DEFAULT_FILM_SEED): FilmLabConfig {
  return {
    enabled: true,
    presetId: null,
    presetIntensity: 100,
    seed,
    effects: createDefaultFilmEffects(),
  };
}

export const DEFAULT_FILM_LAB_CONFIG: FilmLabConfig = createDefaultFilmLabConfig();

export function normalizeFilmLabConfig(raw?: Partial<FilmLabConfig> | null): FilmLabConfig {
  const base = createDefaultFilmLabConfig(
    typeof raw?.seed === 'number' && Number.isFinite(raw.seed)
      ? Math.max(1, Math.round(raw.seed))
      : DEFAULT_FILM_SEED
  );
  if (!raw) return base;
  const e = raw.effects;
  return {
    enabled: raw.enabled ?? true,
    presetId: raw.presetId ?? null,
    presetIntensity: clamp(raw.presetIntensity ?? 100, 0, 100),
    seed:
      typeof raw.seed === 'number' && Number.isFinite(raw.seed)
        ? Math.max(1, Math.round(raw.seed))
        : DEFAULT_FILM_SEED,
    effects: {
      vignette: { ...base.effects.vignette, ...(e?.vignette ?? {}) },
      lightLeak: { ...base.effects.lightLeak, ...(e?.lightLeak ?? {}) },
      grain: { ...base.effects.grain, ...(e?.grain ?? {}) },
      scratches: { ...base.effects.scratches, ...(e?.scratches ?? {}) },
      dust: { ...base.effects.dust, ...(e?.dust ?? {}) },
      fade: { ...base.effects.fade, ...(e?.fade ?? {}) },
      halation: { ...base.effects.halation, ...(e?.halation ?? {}) },
      bloom: { ...base.effects.bloom, ...(e?.bloom ?? {}) },
    },
  };
}

export function cloneFilmLabConfig(cfg?: FilmLabConfig | null): FilmLabConfig {
  return normalizeFilmLabConfig(cfg ? (JSON.parse(JSON.stringify(cfg)) as FilmLabConfig) : null);
}

const IDENTITY_CURVE: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 255, y: 255 },
];

export const FILM_ERA_ORDER: Array<{ id: FilmEraId; label: string }> = [
  { id: '1930-40', label: '1930–40年代' },
  { id: '1950-60', label: '1950–60年代' },
  { id: '1960', label: '1960年代' },
  { id: '1970', label: '1970年代' },
  { id: '1980', label: '1980年代' },
  { id: '1990', label: '1990年代' },
  { id: '2000', label: '2000年代' },
  { id: 'timeless', label: '不限年代' },
];

export const BUILTIN_FILM_PRESETS: FilmSimulationPreset[] = [
  {
    id: 'film_1930_silver_bw',
    name: '经典银盐黑白',
    eraId: '1930-40',
    eraLabel: '1930–40年代',
    category: 'bw',
    badgeLabel: '黑白',
    description: '高反差银盐质感、中灰层次扎实、暗部深沉凝练',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 4 },
          { x: 56, y: 38 },
          { x: 132, y: 136 },
          { x: 204, y: 218 },
          { x: 255, y: 252 },
        ],
        r: [...IDENTITY_CURVE],
        g: [...IDENTITY_CURVE],
        b: [...IDENTITY_CURVE],
      },
      colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturation: -1,
      warmth: 0,
      tint: 0,
      shadowTint: [0, 0, 0],
      highlightTint: [3, 2, 0],
      contrastBoost: 0.24,
      blackLift: 4,
      isMonochrome: true,
      monoWeights: [0.34, 0.52, 0.14],
    },
  },
  {
    id: 'film_1930_soft_bw',
    name: '柔和复古黑白',
    eraId: '1930-40',
    eraLabel: '1930–40年代',
    category: 'bw',
    badgeLabel: '黑白',
    description: '柔和反差、温润象牙白高光与舒缓影调过渡',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 14 },
          { x: 64, y: 74 },
          { x: 128, y: 134 },
          { x: 196, y: 194 },
          { x: 255, y: 242 },
        ],
        r: [...IDENTITY_CURVE],
        g: [...IDENTITY_CURVE],
        b: [...IDENTITY_CURVE],
      },
      colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturation: -1,
      warmth: 0.08,
      tint: 0,
      shadowTint: [4, 2, 0],
      highlightTint: [6, 4, -2],
      contrastBoost: -0.1,
      blackLift: 12,
      isMonochrome: true,
      monoWeights: [0.28, 0.58, 0.14],
    },
  },
  {
    id: 'film_1950_slide',
    name: '经典彩色反转片',
    eraId: '1950-60',
    eraLabel: '1950–60年代',
    category: 'color',
    badgeLabel: '反转片',
    description: '浓郁明快的幻灯反转片发色，红蓝饱和饱满、明暗利落',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 0 },
          { x: 52, y: 36 },
          { x: 128, y: 130 },
          { x: 202, y: 218 },
          { x: 255, y: 255 },
        ],
        r: [
          { x: 0, y: 0 },
          { x: 128, y: 133 },
          { x: 255, y: 255 },
        ],
        g: [
          { x: 0, y: 0 },
          { x: 128, y: 126 },
          { x: 255, y: 254 },
        ],
        b: [
          { x: 0, y: 2 },
          { x: 128, y: 127 },
          { x: 255, y: 252 },
        ],
      },
      colorMatrix: [
        1.14, -0.09, -0.05,
        -0.04, 1.08, -0.04,
        -0.05, -0.06, 1.11,
      ],
      saturation: 0.24,
      warmth: 0.08,
      tint: 0.04,
      shadowTint: [-2, 0, 5],
      highlightTint: [6, 3, -4],
      contrastBoost: 0.22,
      blackLift: 0,
      isMonochrome: false,
    },
  },
  {
    id: 'film_1960_warm_neg',
    name: '复古暖色负片',
    eraId: '1960',
    eraLabel: '1960年代',
    category: 'vintage',
    badgeLabel: '负片',
    description: '温暖琥珀中间调、微带青调的深影与柔和耐看的高光滚落',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 10 },
          { x: 64, y: 68 },
          { x: 134, y: 140 },
          { x: 202, y: 204 },
          { x: 255, y: 246 },
        ],
        r: [
          { x: 0, y: 8 },
          { x: 128, y: 138 },
          { x: 255, y: 252 },
        ],
        g: [
          { x: 0, y: 10 },
          { x: 128, y: 130 },
          { x: 255, y: 244 },
        ],
        b: [
          { x: 0, y: 16 },
          { x: 128, y: 118 },
          { x: 255, y: 230 },
        ],
      },
      colorMatrix: [
        1.08, 0.04, -0.08,
        0.02, 1.0, -0.02,
        -0.06, 0.04, 0.92,
      ],
      saturation: -0.08,
      warmth: 0.28,
      tint: 0.06,
      shadowTint: [-4, 6, 8],
      highlightTint: [14, 8, -10],
      contrastBoost: 0.04,
      blackLift: 8,
      isMonochrome: false,
    },
  },
  {
    id: 'film_1970_faded',
    name: '怀旧褪色胶片',
    eraId: '1970',
    eraLabel: '1970年代',
    category: 'vintage',
    badgeLabel: '怀旧',
    description: '温和泛黄的年代感暗部抬升、低反差柔和色域与暖调记忆感',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 20 },
          { x: 62, y: 74 },
          { x: 132, y: 136 },
          { x: 204, y: 198 },
          { x: 255, y: 238 },
        ],
        r: [
          { x: 0, y: 16 },
          { x: 128, y: 136 },
          { x: 255, y: 246 },
        ],
        g: [
          { x: 0, y: 18 },
          { x: 128, y: 132 },
          { x: 255, y: 240 },
        ],
        b: [
          { x: 0, y: 22 },
          { x: 128, y: 118 },
          { x: 255, y: 224 },
        ],
      },
      colorMatrix: [
        1.04, 0.05, -0.05,
        0.02, 0.98, 0.01,
        -0.04, 0.05, 0.88,
      ],
      saturation: -0.22,
      warmth: 0.22,
      tint: 0.1,
      shadowTint: [8, 4, 12],
      highlightTint: [14, 10, -8],
      contrastBoost: -0.14,
      blackLift: 16,
      isMonochrome: false,
    },
  },
  {
    id: 'film_1980_consumer',
    name: '高饱和消费级彩色片',
    eraId: '1980',
    eraLabel: '1980年代',
    category: 'color',
    badgeLabel: '消费彩色',
    description: '明快浓烈的红绿色彩、鲜明冲印反差与阳光街头活力',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 2 },
          { x: 54, y: 46 },
          { x: 128, y: 132 },
          { x: 200, y: 214 },
          { x: 255, y: 254 },
        ],
        r: [
          { x: 0, y: 0 },
          { x: 128, y: 134 },
          { x: 255, y: 255 },
        ],
        g: [
          { x: 0, y: 2 },
          { x: 128, y: 130 },
          { x: 255, y: 253 },
        ],
        b: [
          { x: 0, y: 4 },
          { x: 128, y: 124 },
          { x: 255, y: 248 },
        ],
      },
      colorMatrix: [
        1.16, -0.06, -0.06,
        -0.03, 1.1, -0.05,
        -0.04, -0.02, 1.06,
      ],
      saturation: 0.3,
      warmth: 0.12,
      tint: -0.04,
      shadowTint: [-3, 3, 2],
      highlightTint: [8, 4, -4],
      contrastBoost: 0.16,
      blackLift: 2,
      isMonochrome: false,
    },
  },
  {
    id: 'film_1990_fresh',
    name: '日系清新胶片',
    eraId: '1990',
    eraLabel: '1990年代',
    category: 'color',
    badgeLabel: '清新',
    description: '清透明亮的高光空气感、青蓝清澈天空与温和通透肤色',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 12 },
          { x: 64, y: 78 },
          { x: 128, y: 142 },
          { x: 196, y: 208 },
          { x: 255, y: 252 },
        ],
        r: [
          { x: 0, y: 10 },
          { x: 128, y: 130 },
          { x: 255, y: 250 },
        ],
        g: [
          { x: 0, y: 12 },
          { x: 128, y: 134 },
          { x: 255, y: 253 },
        ],
        b: [
          { x: 0, y: 16 },
          { x: 128, y: 138 },
          { x: 255, y: 255 },
        ],
      },
      colorMatrix: [
        0.96, 0.02, 0.02,
        -0.02, 1.04, 0.03,
        -0.02, 0.06, 1.04,
      ],
      saturation: -0.06,
      warmth: -0.14,
      tint: -0.08,
      shadowTint: [-4, 6, 10],
      highlightTint: [-2, 4, 8],
      contrastBoost: -0.08,
      blackLift: 10,
      isMonochrome: false,
    },
  },
  {
    id: 'film_1990_portrait',
    name: '经典人像负片',
    eraId: '1990',
    eraLabel: '1990年代',
    category: 'color',
    badgeLabel: '人像负片',
    description: '温润自然肤色还原、舒展宽容的暗部与克制优雅饱和度',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 8 },
          { x: 58, y: 66 },
          { x: 128, y: 134 },
          { x: 200, y: 204 },
          { x: 255, y: 248 },
        ],
        r: [
          { x: 0, y: 6 },
          { x: 128, y: 134 },
          { x: 255, y: 250 },
        ],
        g: [
          { x: 0, y: 8 },
          { x: 128, y: 129 },
          { x: 255, y: 247 },
        ],
        b: [
          { x: 0, y: 10 },
          { x: 128, y: 123 },
          { x: 255, y: 242 },
        ],
      },
      colorMatrix: [
        1.05, 0.03, -0.04,
        0.01, 1.0, -0.01,
        -0.04, 0.02, 0.98,
      ],
      saturation: -0.1,
      warmth: 0.14,
      tint: 0.05,
      shadowTint: [2, 2, 4],
      highlightTint: [10, 5, -3],
      contrastBoost: -0.04,
      blackLift: 6,
      isMonochrome: false,
    },
  },
  {
    id: 'film_2000_disposable',
    name: '一次性相机风格',
    eraId: '2000',
    eraLabel: '2000年代',
    category: 'vintage',
    badgeLabel: '便携机',
    description: '暗部微泛青绿胶印感、中调直闪般明快锐利与高光微暖',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 10 },
          { x: 56, y: 52 },
          { x: 128, y: 135 },
          { x: 202, y: 214 },
          { x: 255, y: 250 },
        ],
        r: [
          { x: 0, y: 6 },
          { x: 128, y: 128 },
          { x: 255, y: 250 },
        ],
        g: [
          { x: 0, y: 14 },
          { x: 128, y: 134 },
          { x: 255, y: 252 },
        ],
        b: [
          { x: 0, y: 14 },
          { x: 128, y: 126 },
          { x: 255, y: 238 },
        ],
      },
      colorMatrix: [
        1.06, -0.02, -0.04,
        0.02, 1.06, -0.03,
        -0.04, 0.05, 0.96,
      ],
      saturation: 0.12,
      warmth: 0.06,
      tint: -0.14,
      shadowTint: [-6, 11, 7],
      highlightTint: [10, 6, -6],
      contrastBoost: 0.14,
      blackLift: 8,
      isMonochrome: false,
    },
  },
  {
    id: 'film_any_sepia',
    name: '经典棕褐色',
    eraId: 'timeless',
    eraLabel: '不限年代',
    category: 'bw',
    badgeLabel: '棕褐',
    description: '典雅存档级棕褐调色、温润褐调中间阶与柔和奶油高光',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 8 },
          { x: 64, y: 62 },
          { x: 128, y: 132 },
          { x: 196, y: 200 },
          { x: 255, y: 246 },
        ],
        r: [...IDENTITY_CURVE],
        g: [...IDENTITY_CURVE],
        b: [...IDENTITY_CURVE],
      },
      colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturation: -1,
      warmth: 0.42,
      tint: 0.06,
      shadowTint: [14, 4, -10],
      highlightTint: [18, 8, -16],
      contrastBoost: 0.08,
      blackLift: 6,
      isMonochrome: true,
      monoWeights: [0.33, 0.52, 0.15],
    },
  },
  {
    id: 'film_any_cold_bw',
    name: '经典冷调黑白',
    eraId: 'timeless',
    eraLabel: '不限年代',
    category: 'bw',
    badgeLabel: '冷调黑白',
    description: '硒调冷灰阶银盐黑白，冷冽暗部与通透冷白高光',
    response: {
      curves: {
        rgb: [
          { x: 0, y: 4 },
          { x: 56, y: 46 },
          { x: 128, y: 130 },
          { x: 204, y: 214 },
          { x: 255, y: 255 },
        ],
        r: [...IDENTITY_CURVE],
        g: [...IDENTITY_CURVE],
        b: [...IDENTITY_CURVE],
      },
      colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturation: -1,
      warmth: -0.24,
      tint: -0.04,
      shadowTint: [-6, 0, 14],
      highlightTint: [-4, 2, 10],
      contrastBoost: 0.16,
      blackLift: 3,
      isMonochrome: true,
      monoWeights: [0.24, 0.56, 0.2],
    },
  },
];

export const BUILTIN_FILM_RECIPES: FilmRecipe[] = [
  {
    id: 'recipe_autumn_memories',
    name: 'Autumn Memories',
    description: '60s 暖调负片 + 右上角琥珀漏光 + 微光晕 + 细腻颗粒',
    createdAt: 1700000000000,
    isBuiltin: true,
    config: {
      enabled: true,
      presetId: 'film_1960_warm_neg',
      presetIntensity: 84,
      seed: 19684,
      effects: {
        ...createDefaultFilmEffects(),
        vignette: {
          enabled: true,
          intensity: 34,
          range: 60,
          feather: 70,
          roundness: 10,
          cx: 0.5,
          cy: 0.5,
        },
        lightLeak: {
          enabled: true,
          intensity: 38,
          colorPreset: 'orange',
          customColor: '#FF6B2C',
          x: 0.9,
          y: 0.14,
          size: 54,
          angle: -35,
          feather: 75,
        },
        grain: {
          enabled: true,
          intensity: 28,
          size: 'medium',
          roughness: 45,
          colorAmount: 16,
          highlightWeight: 38,
        },
        fade: {
          ...createDefaultFilmEffects().fade,
          enabled: true,
          blackLift: 24,
          highlightRollOff: 22,
          saturationAttenuation: 12,
          shadowTintStrength: 18,
          highlightTintStrength: 18,
        },
        halation: {
          enabled: true,
          intensity: 28,
          radius: 44,
          threshold: 78,
          color: '#FF3B1F',
        },
      },
    },
  },
  {
    id: 'recipe_tokyo_daylight',
    name: '东京日光日记',
    description: '90s 日系清新色彩 + 柔化朦胧镜 + 细微颗粒',
    createdAt: 1700000001000,
    isBuiltin: true,
    config: {
      enabled: true,
      presetId: 'film_1990_fresh',
      presetIntensity: 88,
      seed: 90412,
      effects: {
        ...createDefaultFilmEffects(),
        grain: {
          enabled: true,
          intensity: 20,
          size: 'fine',
          roughness: 32,
          colorAmount: 10,
          highlightWeight: 35,
        },
        bloom: {
          enabled: true,
          intensity: 34,
          radius: 54,
          highlightRatio: 72,
          detailRetention: 70,
        },
      },
    },
  },
  {
    id: 'recipe_silver_archive',
    name: '银盐典藏手稿',
    description: '30s 银盐黑白 + 粗糙银盐颗粒 + 轻微灰尘划痕与暗角',
    createdAt: 1700000002000,
    isBuiltin: true,
    config: {
      enabled: true,
      presetId: 'film_1930_silver_bw',
      presetIntensity: 92,
      seed: 39104,
      effects: {
        ...createDefaultFilmEffects(),
        vignette: {
          enabled: true,
          intensity: 44,
          range: 54,
          feather: 64,
          roundness: 0,
          cx: 0.5,
          cy: 0.5,
        },
        grain: {
          enabled: true,
          intensity: 46,
          size: 'coarse',
          roughness: 64,
          colorAmount: 0,
          highlightWeight: 42,
        },
        scratches: {
          enabled: true,
          density: 18,
          length: 52,
          width: 24,
          opacity: 34,
          orientation: 'vertical',
        },
        dust: {
          enabled: true,
          count: 24,
          size: 30,
          opacity: 38,
          clusterDensity: 40,
        },
      },
    },
  },
];

export function isFilmEffectsActive(effects?: FilmEffectsConfig): boolean {
  if (!effects) return false;
  return Boolean(
    (effects.vignette.enabled && effects.vignette.intensity > 0) ||
      (effects.lightLeak.enabled && effects.lightLeak.intensity > 0) ||
      (effects.grain.enabled && effects.grain.intensity > 0) ||
      (effects.scratches.enabled && effects.scratches.density > 0 && effects.scratches.opacity > 0) ||
      (effects.dust.enabled && effects.dust.count > 0 && effects.dust.opacity > 0) ||
      (effects.fade.enabled &&
        (effects.fade.blackLift > 0 ||
          effects.fade.highlightRollOff > 0 ||
          effects.fade.saturationAttenuation > 0 ||
          effects.fade.shadowTintStrength > 0 ||
          effects.fade.highlightTintStrength > 0)) ||
      (effects.halation.enabled && effects.halation.intensity > 0) ||
      (effects.bloom.enabled && effects.bloom.intensity > 0)
  );
}

export function isFilmLabNeutral(config?: FilmLabConfig | null): boolean {
  if (!config || !config.enabled) return true;
  const presetActive = Boolean(config.presetId && config.presetIntensity > 0);
  return !presetActive && !isFilmEffectsActive(config.effects);
}

export function hashFilmLabConfig(config?: FilmLabConfig | null): string {
  if (!config || isFilmLabNeutral(config)) return 'film-neutral';
  return JSON.stringify(config);
}

export interface InterpolatedFilmSimulation {
  active: boolean;
  rLut: Uint8Array;
  gLut: Uint8Array;
  bLut: Uint8Array;
  rgbLut: Uint8Array;
  matrix: [number, number, number, number, number, number, number, number, number];
  saturation: number;
  warmth: number;
  tint: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  contrastBoost: number;
  blackLift: number;
  monoMix: number;
  monoWeights: [number, number, number];
}

function interpolateCurveToIdentity(points: CurvePoint[], t: number): CurvePoint[] {
  if (t <= 0) return [...IDENTITY_CURVE];
  if (t >= 1) return points;
  return points.map((pt) => ({
    x: pt.x,
    y: clamp(pt.x + (pt.y - pt.x) * t, 0, 255),
  }));
}

export function interpolateFilmSimulation(
  preset: FilmSimulationPreset | undefined,
  intensity: number
): InterpolatedFilmSimulation {
  const t = clamp(intensity, 0, 100) / 100;
  if (!preset || t <= 0) {
    const idLut = buildCurveLut(IDENTITY_CURVE);
    return {
      active: false,
      rLut: idLut,
      gLut: idLut,
      bLut: idLut,
      rgbLut: idLut,
      matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturation: 0,
      warmth: 0,
      tint: 0,
      shadowTint: [0, 0, 0],
      highlightTint: [0, 0, 0],
      contrastBoost: 0,
      blackLift: 0,
      monoMix: 0,
      monoWeights: [0.299, 0.587, 0.114],
    };
  }

  const resp: FilmColorChannelResponse = preset.response;
  const idM: [number, number, number, number, number, number, number, number, number] = [
    1, 0, 0, 0, 1, 0, 0, 0, 1,
  ];
  const matrix: [number, number, number, number, number, number, number, number, number] = [
    idM[0] + (resp.colorMatrix[0] - idM[0]) * t,
    idM[1] + (resp.colorMatrix[1] - idM[1]) * t,
    idM[2] + (resp.colorMatrix[2] - idM[2]) * t,
    idM[3] + (resp.colorMatrix[3] - idM[3]) * t,
    idM[4] + (resp.colorMatrix[4] - idM[4]) * t,
    idM[5] + (resp.colorMatrix[5] - idM[5]) * t,
    idM[6] + (resp.colorMatrix[6] - idM[6]) * t,
    idM[7] + (resp.colorMatrix[7] - idM[7]) * t,
    idM[8] + (resp.colorMatrix[8] - idM[8]) * t,
  ];

  return {
    active: true,
    rgbLut: buildCurveLut(interpolateCurveToIdentity(resp.curves.rgb, t)),
    rLut: buildCurveLut(interpolateCurveToIdentity(resp.curves.r, t)),
    gLut: buildCurveLut(interpolateCurveToIdentity(resp.curves.g, t)),
    bLut: buildCurveLut(interpolateCurveToIdentity(resp.curves.b, t)),
    matrix,
    saturation: resp.saturation * t,
    warmth: resp.warmth * t,
    tint: resp.tint * t,
    shadowTint: [
      resp.shadowTint[0] * t,
      resp.shadowTint[1] * t,
      resp.shadowTint[2] * t,
    ],
    highlightTint: [
      resp.highlightTint[0] * t,
      resp.highlightTint[1] * t,
      resp.highlightTint[2] * t,
    ],
    contrastBoost: resp.contrastBoost * t,
    blackLift: resp.blackLift * t,
    monoMix: resp.isMonochrome ? t : 0,
    monoWeights: resp.monoWeights ?? [0.299, 0.587, 0.114],
  };
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [255, 120, 40];
}

// Deterministic Mulberry32 PRNG
function createSeededRng(seed: number): () => number {
  let a = (seed | 0) + 0x6d2b79f5;
  return () => {
    a = Math.imul(a ^ (a >>> 15), a | 1);
    a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
    return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
  };
}

// Linear / Gamma 2.2 LUTs for fast linear-space Halation & Bloom
const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SRGB_TO_LIN[i] = Math.pow(i / 255, 2.2);
}

function linearToSrgbByte(lin: number): number {
  if (lin <= 0) return 0;
  if (lin >= 1) return 255;
  return clampByte(Math.pow(lin, 1 / 2.2) * 255);
}

/**
 * Fast separable 2-pass box blur over 3-channel interleaved Float32Array (approx Gaussian).
 */
function boxBlurRgbFloat(
  buf: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(buf.length);
  const out = new Float32Array(buf.length);

  // 2 iterations of separable box blur give a smooth quasi-Gaussian falloff
  let src = buf;
  for (let pass = 0; pass < 2; pass++) {
    // Horizontal pass reads from `src` and always writes into scratch buffer `tmp`
    const horz = tmp;
    const inv = 1 / (r * 2 + 1);
    for (let y = 0; y < h; y++) {
      const rowBase = y * w * 3;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let kx = -r; kx <= r; kx++) {
        const cx = clamp(kx, 0, w - 1);
        const idx = rowBase + cx * 3;
        sumR += src[idx];
        sumG += src[idx + 1];
        sumB += src[idx + 2];
      }
      for (let x = 0; x < w; x++) {
        const outIdx = rowBase + x * 3;
        horz[outIdx] = sumR * inv;
        horz[outIdx + 1] = sumG * inv;
        horz[outIdx + 2] = sumB * inv;

        const addX = clamp(x + r + 1, 0, w - 1);
        const subX = clamp(x - r, 0, w - 1);
        const addIdx = rowBase + addX * 3;
        const subIdx = rowBase + subX * 3;
        sumR += src[addIdx] - src[subIdx];
        sumG += src[addIdx + 1] - src[subIdx + 1];
        sumB += src[addIdx + 2] - src[subIdx + 2];
      }
    }

    // Vertical pass reads from `tmp` and writes into `out` (zero read/write aliasing)
    const dst = out;
    for (let x = 0; x < w; x++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let ky = -r; ky <= r; ky++) {
        const cy = clamp(ky, 0, h - 1);
        const idx = (cy * w + x) * 3;
        sumR += horz[idx];
        sumG += horz[idx + 1];
        sumB += horz[idx + 2];
      }
      for (let y = 0; y < h; y++) {
        const outIdx = (y * w + x) * 3;
        dst[outIdx] = sumR * inv;
        dst[outIdx + 1] = sumG * inv;
        dst[outIdx + 2] = sumB * inv;

        const addY = clamp(y + r + 1, 0, h - 1);
        const subY = clamp(y - r, 0, h - 1);
        const addIdx = (addY * w + x) * 3;
        const subIdx = (subY * w + x) * 3;
        sumR += horz[addIdx] - horz[subIdx];
        sumG += horz[addIdx + 1] - horz[subIdx + 1];
        sumB += horz[addIdx + 2] - horz[subIdx + 2];
      }
    }
    src = dst;
  }
  return out;
}

// LRU Cache for deterministic Grain fields so non-grain slider tweaks stay instant
interface GrainBufferEntry {
  luma: Float32Array;
  chromaR: Float32Array | null;
  chromaB: Float32Array | null;
}
const grainBufferCache = new Map<string, GrainBufferEntry>();

function getOrBuildGrainBuffer(
  width: number,
  height: number,
  seed: number,
  size: FilmLabConfig['effects']['grain']['size'],
  roughness: number,
  colorAmount: number
): GrainBufferEntry {
  const key = `${width}x${height}::${seed}::${size}::${roughness}::${colorAmount}`;
  const cached = grainBufferCache.get(key);
  if (cached) return cached;

  if (grainBufferCache.size >= 6) {
    const oldest = grainBufferCache.keys().next().value;
    if (oldest) grainBufferCache.delete(oldest);
  }

  const len = width * height;
  const rng = createSeededRng(seed ^ 0x51a7b3);

  // Resolution-aware grain cell scaling so 4K export matches ~1000px preview physically
  const resScale = Math.max(0.65, Math.max(width, height) / 1000);
  const baseCell =
    size === 'fine' ? 1.15 * resScale : size === 'medium' ? 2.1 * resScale : 3.5 * resScale;
  const step = Math.max(1, baseCell);
  const gw = Math.max(4, Math.ceil(width / step) + 2);
  const gh = Math.max(4, Math.ceil(height / step) + 2);

  const coarseGrid = new Float32Array(gw * gh);
  for (let i = 0; i < coarseGrid.length; i++) {
    // Quasi-Gaussian sum of 2 uniform samples for organic silver clump distribution
    coarseGrid[i] = rng() + rng() - 1;
  }

  const luma = new Float32Array(len);
  const roughAmt = clamp(roughness / 100, 0, 1);
  const microWeight = 0.16 + roughAmt * 0.44;
  const coarseWeight = 1 - microWeight * 0.5;

  for (let y = 0; y < height; y++) {
    const gy = y / step;
    const y0 = Math.min(gh - 2, gy | 0);
    const fy = gy - y0;
    const row0 = y0 * gw;
    const row1 = (y0 + 1) * gw;
    for (let x = 0; x < width; x++) {
      const gx = x / step;
      const x0 = Math.min(gw - 2, gx | 0);
      const fx = gx - x0;
      const n00 = coarseGrid[row0 + x0];
      const n10 = coarseGrid[row0 + x0 + 1];
      const n01 = coarseGrid[row1 + x0];
      const n11 = coarseGrid[row1 + x0 + 1];
      const interp =
        (n00 * (1 - fx) + n10 * fx) * (1 - fy) +
        (n01 * (1 - fx) + n11 * fx) * fy;
      const micro = rng() - 0.5;
      luma[y * width + x] = interp * coarseWeight + micro * microWeight;
    }
  }

  let chromaR: Float32Array | null = null;
  let chromaB: Float32Array | null = null;
  if (colorAmount > 0) {
    chromaR = new Float32Array(len);
    chromaB = new Float32Array(len);
    const cgStep = Math.max(2, step * 1.45);
    const cgw = Math.max(4, Math.ceil(width / cgStep) + 2);
    const cgh = Math.max(4, Math.ceil(height / cgStep) + 2);
    const gridR = new Float32Array(cgw * cgh);
    const gridB = new Float32Array(cgw * cgh);
    for (let i = 0; i < gridR.length; i++) {
      gridR[i] = rng() - 0.5;
      gridB[i] = rng() - 0.5;
    }
    for (let y = 0; y < height; y++) {
      const gy = y / cgStep;
      const y0 = Math.min(cgh - 2, gy | 0);
      const fy = gy - y0;
      const row0 = y0 * cgw;
      const row1 = (y0 + 1) * cgw;
      for (let x = 0; x < width; x++) {
        const gx = x / cgStep;
        const x0 = Math.min(cgw - 2, gx | 0);
        const fx = gx - x0;
        const idx = y * width + x;
        chromaR[idx] =
          (gridR[row0 + x0] * (1 - fx) + gridR[row0 + x0 + 1] * fx) * (1 - fy) +
          (gridR[row1 + x0] * (1 - fx) + gridR[row1 + x0 + 1] * fx) * fy;
        chromaB[idx] =
          (gridB[row0 + x0] * (1 - fx) + gridB[row0 + x0 + 1] * fx) * (1 - fy) +
          (gridB[row1 + x0] * (1 - fx) + gridB[row1 + x0 + 1] * fx) * fy;
      }
    }
  }

  const entry = { luma, chromaR, chromaB };
  grainBufferCache.set(key, entry);
  return entry;
}

// Signed overlay cache for deterministic Scratches & Dust (negative = dark dust, positive = light scratch)
const artifactCache = new Map<string, Float32Array>();

function drawAntialiasedSegment(
  mask: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfWidth: number,
  val: number
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - halfWidth - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + halfWidth + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - halfWidth - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + halfWidth + 1));
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy || 1e-5;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = clamp(((x - x0) * dx + (y - y0) * dy) / lenSq, 0, 1);
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const d = Math.hypot(x - px, y - py);
      if (d <= halfWidth + 0.8) {
        const alpha = 1 - smoothstep(Math.max(0, halfWidth - 0.5), halfWidth + 0.8, d);
        const idx = y * w + x;
        const signed = val * alpha;
        if (Math.abs(signed) > Math.abs(mask[idx])) {
          mask[idx] = signed;
        }
      }
    }
  }
}

function getOrBuildArtifactsMask(
  width: number,
  height: number,
  seed: number,
  scratches: FilmEffectsConfig['scratches'],
  dust: FilmEffectsConfig['dust']
): Float32Array {
  const key = `${width}x${height}::${seed}::${JSON.stringify({
    s: scratches.enabled ? [scratches.density, scratches.length, scratches.width, scratches.orientation] : null,
    d: dust.enabled ? [dust.count, dust.size, dust.clusterDensity] : null,
  })}`;
  const cached = artifactCache.get(key);
  if (cached) return cached;
  if (artifactCache.size >= 6) {
    const oldest = artifactCache.keys().next().value;
    if (oldest) artifactCache.delete(oldest);
  }

  const mask = new Float32Array(width * height);
  const resScale = Math.max(0.5, Math.max(width, height) / 1000);

  if (scratches.enabled && scratches.density > 0 && scratches.opacity > 0) {
    const rng = createSeededRng(seed ^ 0x9e3779b9);
    const count = Math.max(1, Math.round((scratches.density / 100) * 28));
    const maxLen = Math.max(width, height) * (0.14 + (scratches.length / 100) * 0.72);
    const baseHalfW = (0.35 + (scratches.width / 100) * 1.45) * resScale;

    for (let i = 0; i < count; i++) {
      const cx = rng() * width;
      const cy = rng() * height;
      const len = maxLen * (0.35 + rng() * 0.65);
      let angleRad = Math.PI / 2;
      if (scratches.orientation === 'vertical') {
        angleRad = Math.PI / 2 + (rng() - 0.5) * 0.14;
      } else if (scratches.orientation === 'horizontal') {
        angleRad = (rng() - 0.5) * 0.14;
      } else {
        angleRad = (rng() > 0.5 ? Math.PI / 4 : -Math.PI / 4) + (rng() - 0.5) * 0.35;
      }
      const x0 = cx - Math.cos(angleRad) * len * 0.5;
      const y0 = cy - Math.sin(angleRad) * len * 0.5;
      const x1 = cx + Math.cos(angleRad) * len * 0.5;
      const y1 = cy + Math.sin(angleRad) * len * 0.5;
      const midX = (x0 + x1) * 0.5 + (rng() - 0.5) * 6 * resScale;
      const midY = (y0 + y1) * 0.5 + (rng() - 0.5) * 6 * resScale;
      const polarity = rng() > 0.25 ? 1 : -0.8; // film emulsion scratches are mostly bright white, some dark
      const strength = polarity * (0.45 + rng() * 0.55);
      drawAntialiasedSegment(mask, width, height, x0, y0, midX, midY, baseHalfW, strength);
      drawAntialiasedSegment(mask, width, height, midX, midY, x1, y1, baseHalfW, strength);
    }
  }

  if (dust.enabled && dust.count > 0 && dust.opacity > 0) {
    const rng = createSeededRng(seed ^ 0x7f4a7c15);
    const speckCount = Math.max(2, Math.round((dust.count / 100) * 95));
    const clusterNorm = clamp(dust.clusterDensity / 100, 0, 1);
    const clusterCount = Math.max(2, Math.round(6 - clusterNorm * 4));
    const clusters: Array<{ x: number; y: number }> = [];
    for (let c = 0; c < clusterCount; c++) {
      clusters.push({ x: rng() * width, y: rng() * height });
    }
    const baseRadius = (0.7 + (dust.size / 100) * 3.1) * resScale;

    for (let i = 0; i < speckCount; i++) {
      let cx: number;
      let cy: number;
      if (rng() < clusterNorm * 0.85) {
        const cl = clusters[Math.floor(rng() * clusters.length)];
        const spread = Math.max(width, height) * (0.38 - clusterNorm * 0.26);
        cx = clamp(cl.x + (rng() + rng() - 1) * spread, 0, width - 1);
        cy = clamp(cl.y + (rng() + rng() - 1) * spread, 0, height - 1);
      } else {
        cx = rng() * width;
        cy = rng() * height;
      }

      const r = baseRadius * (0.45 + rng() * 0.85);
      const isHair = rng() < 0.24;
      const polarity = rng() > 0.3 ? 1 : -1;
      const strength = polarity * (0.45 + rng() * 0.55);

      if (isHair) {
        const ang = rng() * Math.PI * 2;
        const hairLen = r * (3.5 + rng() * 5.5);
        drawAntialiasedSegment(
          mask,
          width,
          height,
          cx,
          cy,
          cx + Math.cos(ang) * hairLen,
          cy + Math.sin(ang) * hairLen,
          Math.max(0.5, r * 0.35),
          strength
        );
      } else {
        const rot = rng() * Math.PI;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const rx = Math.max(0.7, r * (0.7 + rng() * 0.6));
        const ry = Math.max(0.7, r * (0.55 + rng() * 0.6));
        const maxR = Math.ceil(Math.max(rx, ry) + 1);
        const minX = Math.max(0, Math.floor(cx - maxR));
        const maxX = Math.min(width - 1, Math.ceil(cx + maxR));
        const minY = Math.max(0, Math.floor(cy - maxR));
        const maxY = Math.min(height - 1, Math.ceil(cy + maxR));

        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const dx = x - cx;
            const dy = y - cy;
            const lx = (dx * cosR + dy * sinR) / rx;
            const ly = (-dx * sinR + dy * cosR) / ry;
            const dist = Math.hypot(lx, ly);
            if (dist <= 1.2) {
              const alpha = 1 - smoothstep(0.45, 1.2, dist);
              const idx = y * width + x;
              const signed = strength * alpha;
              if (Math.abs(signed) > Math.abs(mask[idx])) {
                mask[idx] = signed;
              }
            }
          }
        }
      }
    }
  }

  artifactCache.set(key, mask);
  return mask;
}

export interface FilmLabGpuUniforms {
  active: boolean;
  simActive: boolean;
  curveLutRgba: Uint8Array; // 256x1 RGBA: R=rLut, G=gLut, B=bLut, A=rgbLut
  matrix: [number, number, number, number, number, number, number, number, number];
  warmthShift: number;
  tintShift: number;
  contrastFactor: number;
  satFactor: number;
  monoMix: number;
  monoWeights: [number, number, number];
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  blackLift: number;
  // Vignette
  vigEnabled: boolean;
  vigParams: [number, number, number, number]; // intensity, range, feather, roundness
  vigCenter: [number, number]; // cx, cy
  // Light leak
  leakEnabled: boolean;
  leakParams: [number, number, number, number]; // x, y, sizeNorm, feather
  leakAngleAndInt: [number, number, number]; // cos(-ang), sin(-ang), intensity
  leakColor: [number, number, number]; // 0..255
  // Halation & Bloom
  halEnabled: boolean;
  halParams: [number, number, number]; // intensity, radius, threshold
  halColor: [number, number, number]; // linear multiplier
  bloomEnabled: boolean;
  bloomParams: [number, number, number, number]; // intensity, radius, hiBias, detailRetain
  // Fade
  fadeEnabled: boolean;
  fadeParams: [number, number, number]; // blackLiftPx, spanScale, satMult
  fadeShadowTint: [number, number, number, number]; // r, g, b, str
  fadeHighlightTint: [number, number, number, number]; // r, g, b, str
  // Grain
  grainEnabled: boolean;
  grainParams: [number, number, number, number]; // intensityAmp, stepScale, roughAmt, colorRatio
  grainHiBiasAndSeed: [number, number]; // hiBias, normalizedSeed
}

/**
 * Returns true when Film Lab can execute 100% on the WebGL2 GPU pipeline
 * without CPU getImageData/putImageData roundtrips (Film Stocks, Vignette,
 * Light Leak, Halation, Bloom, Fade, and Grain). Procedural Scratches & Dust
 * fall back cleanly to the CPU pass when enabled.
 */
export function canRunFilmLabOnGpu(rawConfig?: FilmLabConfig | null): boolean {
  if (!rawConfig || isFilmLabNeutral(rawConfig)) return true;
  const cfg = normalizeFilmLabConfig(rawConfig);
  const { scratches, dust } = cfg.effects;
  const doScratches = scratches.enabled && scratches.density > 0 && scratches.opacity > 0;
  const doDust = dust.enabled && dust.count > 0 && dust.opacity > 0;
  return !doScratches && !doDust;
}

export function prepareFilmLabGpuUniforms(rawConfig?: FilmLabConfig | null): FilmLabGpuUniforms {
  const config = normalizeFilmLabConfig(rawConfig);
  const effects = config.effects;
  const neutral = isFilmLabNeutral(config);

  const preset =
    !neutral && config.presetId
      ? BUILTIN_FILM_PRESETS.find((p) => p.id === config.presetId)
      : undefined;
  const sim = interpolateFilmSimulation(preset, neutral ? 0 : config.presetIntensity);

  const curveLutRgba = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const idx = i * 4;
    curveLutRgba[idx] = sim.rLut[i];
    curveLutRgba[idx + 1] = sim.gLut[i];
    curveLutRgba[idx + 2] = sim.bLut[i];
    curveLutRgba[idx + 3] = sim.rgbLut[i];
  }

  const contrastFactor =
    sim.contrastBoost >= 0
      ? 1 + sim.contrastBoost * 1.1
      : 1 / (1 - sim.contrastBoost * 1.1);
  const satFactor = clamp(1 + sim.saturation, 0, 2);

  const vigEnabled = !neutral && effects.vignette.enabled && effects.vignette.intensity > 0;
  const leakEnabled = !neutral && effects.lightLeak.enabled && effects.lightLeak.intensity > 0;
  const leakRgb: [number, number, number] =
    effects.lightLeak.colorPreset === 'red'
      ? [255, 62, 38]
      : effects.lightLeak.colorPreset === 'orange'
        ? [255, 134, 42]
        : effects.lightLeak.colorPreset === 'yellow'
          ? [255, 214, 72]
          : parseHexRgb(effects.lightLeak.customColor);
  const leakAngRad = (effects.lightLeak.angle * Math.PI) / 180;

  const halEnabled = !neutral && effects.halation.enabled && effects.halation.intensity > 0;
  const halColorRaw = parseHexRgb(effects.halation.color);
  const bloomEnabled = !neutral && effects.bloom.enabled && effects.bloom.intensity > 0;

  const fadeEnabled =
    !neutral &&
    effects.fade.enabled &&
    (effects.fade.blackLift > 0 ||
      effects.fade.highlightRollOff > 0 ||
      effects.fade.saturationAttenuation > 0 ||
      effects.fade.shadowTintStrength > 0 ||
      effects.fade.highlightTintStrength > 0);
  const blackLiftPx = (effects.fade.blackLift / 100) * 52;
  const whiteCeilPx = 255 - (effects.fade.highlightRollOff / 100) * 48;
  const spanScale = Math.max(0.25, (whiteCeilPx - blackLiftPx) / 255);
  const fadeSatMult = 1 - clamp(effects.fade.saturationAttenuation / 100, 0, 0.85);
  const fShRgb = parseHexRgb(effects.fade.shadowTintColor);
  const fHiRgb = parseHexRgb(effects.fade.highlightTintColor);

  const grainEnabled = !neutral && effects.grain.enabled && effects.grain.intensity > 0;
  const grainSizeMult =
    effects.grain.size === 'fine' ? 1.15 : effects.grain.size === 'medium' ? 2.1 : 3.5;

  return {
    active: !neutral,
    simActive: sim.active,
    curveLutRgba,
    matrix: sim.matrix,
    warmthShift: sim.warmth * 26,
    tintShift: sim.tint * 20,
    contrastFactor,
    satFactor,
    monoMix: sim.monoMix,
    monoWeights: sim.monoWeights,
    shadowTint: sim.shadowTint,
    highlightTint: sim.highlightTint,
    blackLift: sim.blackLift,
    vigEnabled,
    vigParams: [
      clamp(effects.vignette.intensity / 100, 0, 1),
      clamp(effects.vignette.range / 100, 0.1, 1),
      clamp(effects.vignette.feather / 100, 0.05, 1),
      clamp(effects.vignette.roundness / 100, -1, 1),
    ],
    vigCenter: [effects.vignette.cx, effects.vignette.cy],
    leakEnabled,
    leakParams: [
      effects.lightLeak.x,
      effects.lightLeak.y,
      0.15 + (effects.lightLeak.size / 100) * 0.95,
      clamp(effects.lightLeak.feather / 100, 0.1, 1),
    ],
    leakAngleAndInt: [
      Math.cos(-leakAngRad),
      Math.sin(-leakAngRad),
      clamp(effects.lightLeak.intensity / 100, 0, 1) * 0.92,
    ],
    leakColor: leakRgb,
    halEnabled,
    halParams: [
      clamp(effects.halation.intensity / 100, 0, 1) * 0.95,
      clamp(effects.halation.radius / 100, 0, 1),
      Math.pow(clamp(effects.halation.threshold / 100, 0.3, 0.98), 2.2),
    ],
    halColor: [
      (halColorRaw[0] / 255) * 1.15,
      (halColorRaw[1] / 255) * 0.55,
      (halColorRaw[2] / 255) * 0.25,
    ],
    bloomEnabled,
    bloomParams: [
      clamp(effects.bloom.intensity / 100, 0, 1) * 0.62,
      clamp(effects.bloom.radius / 100, 0, 1),
      clamp(effects.bloom.highlightRatio / 100, 0, 1),
      clamp(effects.bloom.detailRetention / 100, 0, 1),
    ],
    fadeEnabled,
    fadeParams: [blackLiftPx, spanScale, fadeSatMult],
    fadeShadowTint: [
      fShRgb[0],
      fShRgb[1],
      fShRgb[2],
      clamp(effects.fade.shadowTintStrength / 100, 0, 1) * 0.45,
    ],
    fadeHighlightTint: [
      fHiRgb[0],
      fHiRgb[1],
      fHiRgb[2],
      clamp(effects.fade.highlightTintStrength / 100, 0, 1) * 0.45,
    ],
    grainEnabled,
    grainParams: [
      (effects.grain.intensity / 100) * 34,
      grainSizeMult,
      clamp(effects.grain.roughness / 100, 0, 1),
      clamp(effects.grain.colorAmount / 100, 0, 1) * 0.75,
    ],
    grainHiBiasAndSeed: [
      clamp(effects.grain.highlightWeight / 100, 0, 1),
      ((config.seed % 9997) + 1) / 9997,
    ],
  };
}

/**
 * Applies the complete non-destructive Film Lab pipeline onto `rgba` (in-place)
 * in strict order:
 *   1. Film Simulation (Curves + 3x3 Color Matrix + Saturation/Warmth/Split-Tone)
 *   2. Vignette & Light Leak
 *   3. Linear-space Halation & Optical Bloom / Diffusion
 *   4. Fade (Black lift + Highlight rolloff + Saturation decay + Shadow/Highlight tint)
 *   5. Film Grain (multi-scale spatially-correlated organic silver/color grain)
 *   6. Scratches & Dust (seeded procedural film artifacts)
 */
export function applyFilmLabToPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rawConfig?: FilmLabConfig | null
): void {
  if (!rawConfig || isFilmLabNeutral(rawConfig) || width <= 0 || height <= 0) return;
  const config = normalizeFilmLabConfig(rawConfig);
  const effects = config.effects;
  const len = width * height;

  // Stage 1: Film Simulation Color Science
  const preset = config.presetId
    ? BUILTIN_FILM_PRESETS.find((p) => p.id === config.presetId)
    : undefined;
  const sim = interpolateFilmSimulation(preset, config.presetIntensity);

  if (sim.active) {
    const m = sim.matrix;
    const warmShift = sim.warmth * 26;
    const tintShift = sim.tint * 20;
    const contrastFactor =
      sim.contrastBoost >= 0
        ? 1 + sim.contrastBoost * 1.1
        : 1 / (1 - sim.contrastBoost * 1.1);
    const satFactor = clamp(1 + sim.saturation, 0, 2);

    for (let i = 0; i < len; i++) {
      const idx = i * 4;
      if (rgba[idx + 3] === 0) continue;

      let r = rgba[idx];
      let g = rgba[idx + 1];
      let b = rgba[idx + 2];

      // 3x3 color matrix
      const mr = m[0] * r + m[1] * g + m[2] * b;
      const mg = m[3] * r + m[4] * g + m[5] * b;
      const mb = m[6] * r + m[7] * g + m[8] * b;
      r = mr;
      g = mg;
      b = mb;

      // Warmth & tint
      r += warmShift + tintShift * 0.3;
      g -= tintShift * 0.55;
      b += -warmShift + tintShift * 0.3;

      // Saturation & Monochrome spectral mix
      if (sim.monoMix > 0) {
        const gray =
          sim.monoWeights[0] * r +
          sim.monoWeights[1] * g +
          sim.monoWeights[2] * b;
        r = r + (gray - r) * sim.monoMix;
        g = g + (gray - g) * sim.monoMix;
        b = b + (gray - b) * sim.monoMix;
      } else if (Math.abs(satFactor - 1) > 0.002) {
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = luma + (r - luma) * satFactor;
        g = luma + (g - luma) * satFactor;
        b = luma + (b - luma) * satFactor;
      }

      // Per-channel + Master tonal curves
      r = sim.rgbLut[sim.rLut[clampByte(r)]];
      g = sim.rgbLut[sim.gLut[clampByte(g)]];
      b = sim.rgbLut[sim.bLut[clampByte(b)]];

      // Shadow/Highlight split toning + contrast + emulsion black lift
      const lumNorm = clamp((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, 0, 1);
      const shW = (1 - lumNorm) * (1 - lumNorm);
      const hiW = lumNorm * lumNorm;

      r = (r - 128) * contrastFactor + 128 + sim.shadowTint[0] * shW + sim.highlightTint[0] * hiW;
      g = (g - 128) * contrastFactor + 128 + sim.shadowTint[1] * shW + sim.highlightTint[1] * hiW;
      b = (b - 128) * contrastFactor + 128 + sim.shadowTint[2] * shW + sim.highlightTint[2] * hiW;

      if (sim.blackLift > 0) {
        const liftFactor = sim.blackLift / 255;
        r = sim.blackLift + r * (1 - liftFactor);
        g = sim.blackLift + g * (1 - liftFactor);
        b = sim.blackLift + b * (1 - liftFactor);
      }

      rgba[idx] = clampByte(r);
      rgba[idx + 1] = clampByte(g);
      rgba[idx + 2] = clampByte(b);
    }
  }

  // Stage 2: Vignette & Light Leak
  const doVignette = effects.vignette.enabled && effects.vignette.intensity > 0;
  const doLeak = effects.lightLeak.enabled && effects.lightLeak.intensity > 0;

  if (doVignette || doLeak) {
    const vigInt = clamp(effects.vignette.intensity / 100, 0, 1);
    const vigRange = clamp(effects.vignette.range / 100, 0.1, 1);
    const vigFeather = clamp(effects.vignette.feather / 100, 0.05, 1);
    const vigRound = clamp(effects.vignette.roundness / 100, -1, 1);
    const aspect = width / Math.max(1, height);
    const vigCx = effects.vignette.cx * width;
    const vigCy = effects.vignette.cy * height;
    const halfMax = Math.max(width, height) * 0.5;
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    const leakInt = clamp(effects.lightLeak.intensity / 100, 0, 1);
    const leakRgb: [number, number, number] =
      effects.lightLeak.colorPreset === 'red'
        ? [255, 62, 38]
        : effects.lightLeak.colorPreset === 'orange'
          ? [255, 134, 42]
          : effects.lightLeak.colorPreset === 'yellow'
            ? [255, 214, 72]
            : parseHexRgb(effects.lightLeak.customColor);
    const leakCx = effects.lightLeak.x * width;
    const leakCy = effects.lightLeak.y * height;
    const leakRad = Math.max(16, Math.max(width, height) * (0.15 + (effects.lightLeak.size / 100) * 0.95));
    const leakFeather = clamp(effects.lightLeak.feather / 100, 0.1, 1);
    const leakAngRad = (effects.lightLeak.angle * Math.PI) / 180;
    const cosL = Math.cos(-leakAngRad);
    const sinL = Math.sin(-leakAngRad);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] === 0) continue;
        let r = rgba[idx];
        let g = rgba[idx + 1];
        let b = rgba[idx + 2];

        if (doVignette) {
          const dxNormEllip = (x - vigCx) / Math.max(1, halfW);
          const dyNormEllip = (y - vigCy) / Math.max(1, halfH);
          const ellipDist = Math.hypot(dxNormEllip, dyNormEllip);
          const circDist = Math.hypot((x - vigCx) / Math.max(1, halfMax), (y - vigCy) / Math.max(1, halfMax)) * (aspect >= 1 ? 1.1 : 1.1);
          // roundness > 0 leans circular, roundness < 0 squares out corners slightly
          const roundW = (vigRound + 1) * 0.5;
          const boxDist = Math.max(Math.abs(dxNormEllip), Math.abs(dyNormEllip));
          const dist =
            vigRound >= 0
              ? ellipDist * (1 - vigRound) + circDist * vigRound
              : ellipDist * roundW * 2 + boxDist * (1 - roundW * 2);

          const startR = 0.25 + (1 - vigRange) * 0.85;
          const endR = startR + 0.18 + vigFeather * 0.85;
          const fall = smoothstep(startR, endR, dist);
          const mult = 1 - fall * vigInt * 0.88;
          r *= mult;
          g *= mult;
          b *= mult;
        }

        if (doLeak) {
          const dx = x - leakCx;
          const dy = y - leakCy;
          // Oriented anisotropic light leak streak + warm core
          const lx = dx * cosL - dy * sinL;
          const ly = dx * sinL + dy * cosL;
          const anisoDist = Math.hypot(lx / (leakRad * 1.45), ly / (leakRad * 0.72));
          const inner = Math.max(0, 0.35 - leakFeather * 0.3);
          const falloff = 1 - smoothstep(inner, 1.05 + leakFeather * 0.45, anisoDist);
          if (falloff > 0.002) {
            const strength = falloff * leakInt * 0.92;
            const lr = leakRgb[0] * strength;
            const lg = leakRgb[1] * strength;
            const lb = leakRgb[2] * strength;
            // Screen-inspired photographic light bleed
            r = 255 - ((255 - r) * (255 - lr)) / 255;
            g = 255 - ((255 - g) * (255 - lg)) / 255;
            b = 255 - ((255 - b) * (255 - lb)) / 255;
          }
        }

        rgba[idx] = clampByte(r);
        rgba[idx + 1] = clampByte(g);
        rgba[idx + 2] = clampByte(b);
      }
    }
  }

  // Stage 3: Linear-space Halation & Optical Bloom / Diffusion
  const doHalation = effects.halation.enabled && effects.halation.intensity > 0 && width > 4 && height > 4;
  const doBloom = effects.bloom.enabled && effects.bloom.intensity > 0 && width > 4 && height > 4;

  if (doHalation || doBloom) {
    // Downsample to <= 420px max dim for crisp, blazingly fast separable Gaussian-like halos
    const maxDim = Math.max(width, height);
    const dsScale = Math.min(1, 360 / maxDim);
    const dw = Math.max(8, Math.round(width * dsScale));
    const dh = Math.max(8, Math.round(height * dsScale));

    let blurredHalation: Float32Array | null = null;
    if (doHalation) {
      const threshLin = Math.pow(clamp(effects.halation.threshold / 100, 0.3, 0.98), 2.2);
      const halBuf = new Float32Array(dw * dh * 3);
      const halColor = parseHexRgb(effects.halation.color);
      const hcR = (halColor[0] / 255) * 1.15;
      const hcG = (halColor[1] / 255) * 0.55;
      const hcB = (halColor[2] / 255) * 0.25;

      for (let y = 0; y < dh; y++) {
        const sy = Math.min(height - 1, Math.round((y / Math.max(1, dh - 1)) * (height - 1)));
        for (let x = 0; x < dw; x++) {
          const sx = Math.min(width - 1, Math.round((x / Math.max(1, dw - 1)) * (width - 1)));
          const sIdx = (sy * width + sx) * 4;
          if (rgba[sIdx + 3] === 0) continue;
          const lr = SRGB_TO_LIN[rgba[sIdx]];
          const lg = SRGB_TO_LIN[rgba[sIdx + 1]];
          const lb = SRGB_TO_LIN[rgba[sIdx + 2]];
          const luma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
          if (luma > threshLin) {
            const excess = (luma - threshLin) / Math.max(0.05, 1 - threshLin);
            const dIdx = (y * dw + x) * 3;
            halBuf[dIdx] = excess * hcR;
            halBuf[dIdx + 1] = excess * hcG;
            halBuf[dIdx + 2] = excess * hcB;
          }
        }
      }
      const blurRad = Math.max(2, Math.round(((effects.halation.radius / 100) * 18 + 2) * (dw / 360)));
      blurredHalation = boxBlurRgbFloat(halBuf, dw, dh, blurRad);
    }

    let blurredBloom: Float32Array | null = null;
    if (doBloom) {
      const hiBias = clamp(effects.bloom.highlightRatio / 100, 0, 1);
      const bloomBuf = new Float32Array(dw * dh * 3);
      for (let y = 0; y < dh; y++) {
        const sy = Math.min(height - 1, Math.round((y / Math.max(1, dh - 1)) * (height - 1)));
        for (let x = 0; x < dw; x++) {
          const sx = Math.min(width - 1, Math.round((x / Math.max(1, dw - 1)) * (width - 1)));
          const sIdx = (sy * width + sx) * 4;
          if (rgba[sIdx + 3] === 0) continue;
          const lr = SRGB_TO_LIN[rgba[sIdx]];
          const lg = SRGB_TO_LIN[rgba[sIdx + 1]];
          const lb = SRGB_TO_LIN[rgba[sIdx + 2]];
          const luma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
          const weight = (1 - hiBias) + hiBias * smoothstep(0.18, 0.85, luma);
          const dIdx = (y * dw + x) * 3;
          bloomBuf[dIdx] = lr * weight;
          bloomBuf[dIdx + 1] = lg * weight;
          bloomBuf[dIdx + 2] = lb * weight;
        }
      }
      const blurRad = Math.max(2, Math.round(((effects.bloom.radius / 100) * 20 + 2) * (dw / 360)));
      blurredBloom = boxBlurRgbFloat(bloomBuf, dw, dh, blurRad);
    }

    const halInt = clamp(effects.halation.intensity / 100, 0, 1) * 0.95;
    const bloomInt = clamp(effects.bloom.intensity / 100, 0, 1) * 0.62;
    const detailRetain = clamp(effects.bloom.detailRetention / 100, 0, 1);
    const invW = (dw - 1) / Math.max(1, width - 1);
    const invH = (dh - 1) / Math.max(1, height - 1);

    for (let y = 0; y < height; y++) {
      const fy = y * invH;
      const y0 = Math.min(dh - 2, fy | 0);
      const wy = fy - y0;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] === 0) continue;
        const fx = x * invW;
        const x0 = Math.min(dw - 2, fx | 0);
        const wx = fx - x0;

        const i00 = (y0 * dw + x0) * 3;
        const i10 = i00 + 3;
        const i01 = i00 + dw * 3;
        const i11 = i01 + 3;
        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;

        let lr = SRGB_TO_LIN[rgba[idx]];
        let lg = SRGB_TO_LIN[rgba[idx + 1]];
        let lb = SRGB_TO_LIN[rgba[idx + 2]];

        if (blurredBloom) {
          const br =
            blurredBloom[i00] * w00 +
            blurredBloom[i10] * w10 +
            blurredBloom[i01] * w01 +
            blurredBloom[i11] * w11;
          const bg =
            blurredBloom[i00 + 1] * w00 +
            blurredBloom[i10 + 1] * w10 +
            blurredBloom[i01 + 1] * w01 +
            blurredBloom[i11 + 1] * w11;
          const bb =
            blurredBloom[i00 + 2] * w00 +
            blurredBloom[i10 + 2] * w10 +
            blurredBloom[i01 + 2] * w01 +
            blurredBloom[i11 + 2] * w11;

          // Mist blend while preserving crisp local edge detail via detailRetention
          const softR = 1 - (1 - lr) * (1 - br * bloomInt);
          const softG = 1 - (1 - lg) * (1 - bg * bloomInt);
          const softB = 1 - (1 - lb) * (1 - bb * bloomInt);
          const hazeMix = bloomInt * (0.45 - detailRetain * 0.35);
          lr = softR * (1 - hazeMix) + br * hazeMix;
          lg = softG * (1 - hazeMix) + bg * hazeMix;
          lb = softB * (1 - hazeMix) + bb * hazeMix;
        }

        if (blurredHalation) {
          const hr =
            (blurredHalation[i00] * w00 +
              blurredHalation[i10] * w10 +
              blurredHalation[i01] * w01 +
              blurredHalation[i11] * w11) *
            halInt;
          const hg =
            (blurredHalation[i00 + 1] * w00 +
              blurredHalation[i10 + 1] * w10 +
              blurredHalation[i01 + 1] * w01 +
              blurredHalation[i11 + 1] * w11) *
            halInt;
          const hb =
            (blurredHalation[i00 + 2] * w00 +
              blurredHalation[i10 + 2] * w10 +
              blurredHalation[i01 + 2] * w01 +
              blurredHalation[i11 + 2] * w11) *
            halInt;

          lr = 1 - (1 - lr) * (1 - clamp(hr, 0, 1));
          lg = 1 - (1 - lg) * (1 - clamp(hg, 0, 1));
          lb = 1 - (1 - lb) * (1 - clamp(hb, 0, 1));
        }

        rgba[idx] = linearToSrgbByte(lr);
        rgba[idx + 1] = linearToSrgbByte(lg);
        rgba[idx + 2] = linearToSrgbByte(lb);
      }
    }
  }

  // Stage 4: Fade (Black lift + Highlight rolloff + Sat decay + Split tints)
  if (
    effects.fade.enabled &&
    (effects.fade.blackLift > 0 ||
      effects.fade.highlightRollOff > 0 ||
      effects.fade.saturationAttenuation > 0 ||
      effects.fade.shadowTintStrength > 0 ||
      effects.fade.highlightTintStrength > 0)
  ) {
    const blackLiftPx = (effects.fade.blackLift / 100) * 52;
    const whiteCeilPx = 255 - (effects.fade.highlightRollOff / 100) * 48;
    const spanScale = Math.max(0.25, (whiteCeilPx - blackLiftPx) / 255);
    const satMult = 1 - clamp(effects.fade.saturationAttenuation / 100, 0, 0.85);
    const shRgb = parseHexRgb(effects.fade.shadowTintColor);
    const hiRgb = parseHexRgb(effects.fade.highlightTintColor);
    const shStr = clamp(effects.fade.shadowTintStrength / 100, 0, 1) * 0.45;
    const hiStr = clamp(effects.fade.highlightTintStrength / 100, 0, 1) * 0.45;

    for (let i = 0; i < len; i++) {
      const idx = i * 4;
      if (rgba[idx + 3] === 0) continue;

      let r = rgba[idx];
      let g = rgba[idx + 1];
      let b = rgba[idx + 2];

      if (satMult < 0.999) {
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = gray + (r - gray) * satMult;
        g = gray + (g - gray) * satMult;
        b = gray + (b - gray) * satMult;
      }

      // Lift shadows & compress highlights
      r = blackLiftPx + r * spanScale;
      g = blackLiftPx + g * spanScale;
      b = blackLiftPx + b * spanScale;

      const lumaN = clamp((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, 0, 1);
      const shW = (1 - lumaN) * (1 - lumaN) * shStr;
      const hiW = lumaN * lumaN * hiStr;

      if (shW > 0.001) {
        r = r * (1 - shW) + shRgb[0] * shW;
        g = g * (1 - shW) + shRgb[1] * shW;
        b = b * (1 - shW) + shRgb[2] * shW;
      }
      if (hiW > 0.001) {
        r = r * (1 - hiW) + hiRgb[0] * hiW;
        g = g * (1 - hiW) + hiRgb[1] * hiW;
        b = b * (1 - hiW) + hiRgb[2] * hiW;
      }

      rgba[idx] = clampByte(r);
      rgba[idx + 1] = clampByte(g);
      rgba[idx + 2] = clampByte(b);
    }
  }

  // Stage 5: Organic Film Grain (spatially correlated + luminance-weighted + deterministic seed)
  if (effects.grain.enabled && effects.grain.intensity > 0) {
    const grainBuf = getOrBuildGrainBuffer(
      width,
      height,
      config.seed,
      effects.grain.size,
      effects.grain.roughness,
      effects.grain.colorAmount
    );
    const amp = (effects.grain.intensity / 100) * 34;
    const chromaRatio = clamp(effects.grain.colorAmount / 100, 0, 1) * 0.75;
    const hiBias = clamp(effects.grain.highlightWeight / 100, 0, 1);

    for (let i = 0; i < len; i++) {
      const idx = i * 4;
      if (rgba[idx + 3] === 0) continue;

      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const lumN = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

      // Bell envelope tapering cleanly near pure clip while honoring highlight/shadow balance
      const midEnv = 0.45 + 0.55 * Math.sin(clamp(lumN, 0, 1) * Math.PI);
      const biasEnv = (1 - hiBias) * (1.15 - lumN * 0.65) + hiBias * (0.45 + lumN * 0.75);
      const weight = midEnv * biasEnv * amp;

      const lumaN = grainBuf.luma[i] * weight;
      const cR = grainBuf.chromaR ? grainBuf.chromaR[i] * weight * chromaRatio : 0;
      const cB = grainBuf.chromaB ? grainBuf.chromaB[i] * weight * chromaRatio : 0;

      rgba[idx] = clampByte(r + lumaN + cR);
      rgba[idx + 1] = clampByte(g + lumaN - (cR + cB) * 0.35);
      rgba[idx + 2] = clampByte(b + lumaN + cB);
    }
  }

  // Stage 6: Scratches & Dust (seeded procedural film artifacts)
  const doScratches =
    effects.scratches.enabled &&
    effects.scratches.density > 0 &&
    effects.scratches.opacity > 0;
  const doDust =
    effects.dust.enabled && effects.dust.count > 0 && effects.dust.opacity > 0;

  if (doScratches || doDust) {
    const mask = getOrBuildArtifactsMask(
      width,
      height,
      config.seed,
      effects.scratches,
      effects.dust
    );
    const maxOp = Math.max(
      doScratches ? effects.scratches.opacity / 100 : 0,
      doDust ? effects.dust.opacity / 100 : 0
    );
    for (let i = 0; i < len; i++) {
      const m = mask[i];
      if (Math.abs(m) <= 0.004) continue;
      const idx = i * 4;
      if (rgba[idx + 3] === 0) continue;
      const alpha = clamp(Math.abs(m) * maxOp * 0.85, 0, 0.92);
      const target = m > 0 ? 248 : 14;
      rgba[idx] = clampByte(rgba[idx] * (1 - alpha) + target * alpha);
      rgba[idx + 1] = clampByte(rgba[idx + 1] * (1 - alpha) + target * alpha);
      rgba[idx + 2] = clampByte(rgba[idx + 2] * (1 - alpha) + target * alpha);
    }
  }
}

export function renderFilmPresetThumbnail(
  img: CachedImageSource,
  config: FilmLabConfig,
  thumbSize = 96
): string {
  const natW =
    typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement
      ? img.naturalWidth || img.width || 100
      : img.width || 100;
  const natH =
    typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement
      ? img.naturalHeight || img.height || 100
      : img.height || 100;
  const scale = Math.min(1, thumbSize / Math.max(natW, natH));
  const w = Math.max(16, Math.round(natW * scale));
  const h = Math.max(16, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  applyFilmLabToPixels(imgData.data, w, h, config);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.82);
}
