import type {
  EpisodeManifest,
  EpisodeScene,
  StyleLayoutPreset,
  StyleMotionGrammar,
  StylePackDefinition,
  StylePackOverride,
  StyleVisualTokens,
} from './schema';

export interface ResolvedStylePack {
  packKey: string;
  id: string;
  version: number;
  label: string;
  description: string;
  /** True when explicitly configured via episode.stylePack, scene.stylePack, overrides, or runtime preview */
  isExplicit: boolean;
  tokens: StyleVisualTokens;
  motion: StyleMotionGrammar;
  layout: StyleLayoutPreset;
}

export interface StylePackValidationResult {
  ok: boolean;
  errors: string[];
}

export const DEFAULT_FONT_BODY =
  '"Noto Sans SC", "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
export const DEFAULT_FONT_DISPLAY =
  '"Noto Sans SC", "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
export const DEFAULT_FONT_MONO = '"JetBrains Mono", monospace';

export function formatStylePackKey(id: string, version: number): string {
  return `${id}@${version}`;
}

export function parseStylePackRef(ref: string): { id: string; version?: number } {
  const trimmed = ref.trim();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0) {
    return { id: trimmed };
  }
  const id = trimmed.slice(0, atIdx).trim();
  const verNum = Number(trimmed.slice(atIdx + 1));
  if (!Number.isInteger(verNum) || verNum <= 0) {
    return { id: trimmed };
  }
  return { id, version: verNum };
}

export const BUILTIN_STYLE_PACKS: readonly StylePackDefinition[] = [
  {
    id: 'obsidian-terminal',
    version: 1,
    label: '纯黑量化终端',
    description: '高对比黑金暗夜交易终端风格，四边抖音安全留白与锐利红绿涨跌语义。',
    frozen: true,
    tokens: {
      mode: 'dark',
      canvasBg: '#000000',
      canvasBgAlt: '#090D14',
      gridColor: 'rgba(255, 255, 255, 0.028)',
      surfaceCard: 'rgba(15, 20, 30, 0.88)',
      surfaceElevated: 'rgba(24, 31, 46, 0.94)',
      borderSubtle: 'rgba(148, 163, 184, 0.22)',
      borderStrong: 'rgba(250, 204, 21, 0.45)',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accentPrimary: '#FACC15',
      accentSecondary: '#38BDF8',
      accentGold: '#FACC15',
      marketUp: '#F87171',
      marketDown: '#34D399',
      progressBg: 'rgba(255, 255, 255, 0.16)',
      progressFill: '#FACC15',
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 16,
      backdropStyle: 'obsidian_grid',
    },
    motion: {
      enterStyle: 'slide_up',
      transitionStyle: 'light_blade',
      enterDurationFrames: 16,
      paceMultiplier: 1.0,
      emphasisFx: 'glow_pulse',
    },
    layout: {
      safeInset: { top: 58, right: 34, bottom: 112, left: 34 },
      headerStyle: 'terminal_bar',
      density: 'balanced',
    },
  },
  {
    id: 'vox-editorial',
    version: 1,
    label: '暖白财经杂志',
    description: 'Vox 风格暖白方格纸质画布、深墨黑排版与克制朱红金重点强调。',
    frozen: true,
    tokens: {
      mode: 'light',
      canvasBg: '#F6F2E9',
      canvasBgAlt: '#EFE8D8',
      gridColor: 'rgba(120, 108, 90, 0.08)',
      surfaceCard: '#FFFFFF',
      surfaceElevated: '#FBF9F4',
      borderSubtle: '#D6CEC0',
      borderStrong: '#B91C1C',
      textPrimary: '#141518',
      textSecondary: '#374151',
      textMuted: '#6B7280',
      accentPrimary: '#C8342A',
      accentSecondary: '#1D4ED8',
      accentGold: '#B45309',
      marketUp: '#DC2626',
      marketDown: '#059669',
      progressBg: 'rgba(20, 21, 24, 0.12)',
      progressFill: '#C8342A',
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 12,
      backdropStyle: 'paper_grain',
    },
    motion: {
      enterStyle: 'fade_glide',
      transitionStyle: 'wipe_left',
      enterDurationFrames: 18,
      paceMultiplier: 1.05,
      emphasisFx: 'underline_sweep',
    },
    layout: {
      safeInset: { top: 64, right: 40, bottom: 118, left: 40 },
      headerStyle: 'editorial_masthead',
      density: 'spacious',
    },
  },
  {
    id: 'alert-crimson',
    version: 1,
    label: '突发地缘警报',
    description: '高紧迫感暗绯红态势简报风格，适配地缘冲突、能源安全、宏观黑天鹅专题。',
    frozen: true,
    tokens: {
      mode: 'dark',
      canvasBg: '#0D0608',
      canvasBgAlt: '#1A0B0F',
      gridColor: 'rgba(239, 68, 68, 0.08)',
      surfaceCard: 'rgba(28, 12, 16, 0.90)',
      surfaceElevated: 'rgba(42, 16, 22, 0.94)',
      borderSubtle: 'rgba(248, 113, 113, 0.28)',
      borderStrong: 'rgba(239, 68, 68, 0.72)',
      textPrimary: '#FEF2F2',
      textSecondary: '#FECACA',
      textMuted: '#FCA5A5',
      accentPrimary: '#EF4444',
      accentSecondary: '#F59E0B',
      accentGold: '#FBBF24',
      marketUp: '#F87171',
      marketDown: '#34D399',
      progressBg: 'rgba(248, 113, 113, 0.22)',
      progressFill: '#EF4444',
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 10,
      backdropStyle: 'crimson_radar',
    },
    motion: {
      enterStyle: 'snap_cut',
      transitionStyle: 'flash_white',
      enterDurationFrames: 10,
      paceMultiplier: 0.85,
      emphasisFx: 'stamp_slam',
    },
    layout: {
      safeInset: { top: 56, right: 32, bottom: 112, left: 32 },
      headerStyle: 'terminal_bar',
      density: 'compact',
    },
  },
  {
    id: 'clean-white-card',
    version: 1,
    label: '极简白卡研报',
    description: '纯白清爽机构研报风格，低噪点灰阶卡片与清晰蓝红数据对比。',
    frozen: true,
    tokens: {
      mode: 'light',
      canvasBg: '#FFFFFF',
      canvasBgAlt: '#F8FAFC',
      gridColor: 'rgba(15, 23, 42, 0.035)',
      surfaceCard: '#FFFFFF',
      surfaceElevated: '#F1F5F9',
      borderSubtle: '#CBD5E1',
      borderStrong: '#0F172A',
      textPrimary: '#0F172A',
      textSecondary: '#334155',
      textMuted: '#64748B',
      accentPrimary: '#2563EB',
      accentSecondary: '#0EA5E9',
      accentGold: '#D97706',
      marketUp: '#DC2626',
      marketDown: '#059669',
      progressBg: 'rgba(15, 23, 42, 0.10)',
      progressFill: '#2563EB',
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 14,
      backdropStyle: 'clean_flat',
    },
    motion: {
      enterStyle: 'slide_up',
      transitionStyle: 'wipe_left',
      enterDurationFrames: 16,
      paceMultiplier: 1.0,
      emphasisFx: 'underline_sweep',
    },
    layout: {
      safeInset: { top: 60, right: 36, bottom: 114, left: 36 },
      headerStyle: 'minimal_pill',
      density: 'balanced',
    },
  },
];

export class StylePackError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'StylePackError';
    this.code = code;
  }
}

export function validateStylePack(pack: StylePackDefinition): StylePackValidationResult {
  const errors: string[] = [];
  if (!pack.id || !/^[a-z0-9-]+$/.test(pack.id)) {
    errors.push(`Invalid style pack id "${pack.id}": must match /^[a-z0-9-]+$/`);
  }
  if (!Number.isInteger(pack.version) || pack.version <= 0) {
    errors.push(`Invalid style pack version "${pack.version}": must be positive integer`);
  }
  if (!pack.label || !pack.label.trim()) {
    errors.push('Style pack label must be non-empty');
  }
  const t = pack.tokens;
  if (!t || (t.mode !== 'dark' && t.mode !== 'light')) {
    errors.push('tokens.mode must be "dark" or "light"');
  } else {
    const requiredColors: Array<keyof StyleVisualTokens> = [
      'canvasBg',
      'surfaceCard',
      'textPrimary',
      'accentPrimary',
      'marketUp',
      'marketDown',
      'progressFill',
    ];
    for (const key of requiredColors) {
      const val = t[key];
      if (typeof val !== 'string' || !val.trim()) {
        errors.push(`tokens.${key} must be a non-empty color string`);
      }
    }
    if (!Number.isFinite(t.cardRadius) || t.cardRadius < 0 || t.cardRadius > 64) {
      errors.push(`tokens.cardRadius must be within [0, 64], got ${t.cardRadius}`);
    }
  }
  const m = pack.motion;
  if (!m || !Number.isFinite(m.paceMultiplier) || m.paceMultiplier < 0.4 || m.paceMultiplier > 2.5) {
    errors.push(`motion.paceMultiplier must be within [0.4, 2.5], got ${m?.paceMultiplier}`);
  }
  if (!m || !Number.isFinite(m.enterDurationFrames) || m.enterDurationFrames < 1 || m.enterDurationFrames > 60) {
    errors.push(`motion.enterDurationFrames must be within [1, 60], got ${m?.enterDurationFrames}`);
  }
  const inset = pack.layout?.safeInset;
  if (
    !inset ||
    inset.top < 0 ||
    inset.right < 0 ||
    inset.bottom < 0 ||
    inset.left < 0 ||
    inset.left + inset.right > 400 ||
    inset.top + inset.bottom > 600
  ) {
    errors.push('layout.safeInset values are out of safe display bounds');
  }

  return { ok: errors.length === 0, errors };
}

export interface StylePackRegistry {
  register(pack: StylePackDefinition): void;
  get(ref: string): StylePackDefinition | undefined;
  resolveRef(ref: string): StylePackDefinition;
  has(ref: string): boolean;
  list(): StylePackDefinition[];
  getLatestVersion(id: string): number | undefined;
}

export function createStylePackRegistry(
  initialPacks: readonly StylePackDefinition[] = BUILTIN_STYLE_PACKS
): StylePackRegistry {
  const byKey = new Map<string, StylePackDefinition>();

  const register = (pack: StylePackDefinition): void => {
    const check = validateStylePack(pack);
    if (!check.ok) {
      throw new StylePackError(
        'STYLE_PACK_INVALID',
        `Cannot register invalid StylePack "${pack.id}@${pack.version}": ${check.errors.join('; ')}`
      );
    }
    const key = formatStylePackKey(pack.id, pack.version);
    const existing = byKey.get(key);
    if (existing?.frozen) {
      throw new StylePackError(
        'FROZEN_STYLE_PACK_IMMUTABLE',
        `StylePack "${key}" is frozen and cannot be overwritten. Register "${pack.id}@${pack.version + 1}" instead.`
      );
    }
    byKey.set(key, structuredClone(pack));
  };

  for (const pack of initialPacks) {
    register(pack);
  }

  const getLatestVersion = (id: string): number | undefined => {
    let best: number | undefined;
    for (const pack of byKey.values()) {
      if (pack.id === id && (best === undefined || pack.version > best)) {
        best = pack.version;
      }
    }
    return best;
  };

  const get = (ref: string): StylePackDefinition | undefined => {
    const parsed = parseStylePackRef(ref);
    if (parsed.version !== undefined) {
      return byKey.get(formatStylePackKey(parsed.id, parsed.version));
    }
    const latest = getLatestVersion(parsed.id);
    if (latest === undefined) return undefined;
    return byKey.get(formatStylePackKey(parsed.id, latest));
  };

  const resolveRef = (ref: string): StylePackDefinition => {
    const found = get(ref);
    if (!found) {
      throw new StylePackError(
        'STYLE_PACK_NOT_FOUND',
        `StylePack "${ref}" is not registered in StylePackRegistry`
      );
    }
    return found;
  };

  const has = (ref: string): boolean => Boolean(get(ref));

  const list = (): StylePackDefinition[] =>
    Array.from(byKey.values()).sort((a, b) =>
      a.id !== b.id ? a.id.localeCompare(b.id) : b.version - a.version
    );

  return { register, get, resolveRef, has, list, getLatestVersion };
}

export const defaultStylePackRegistry = createStylePackRegistry(BUILTIN_STYLE_PACKS);

function applyStyleOverride(
  base: ResolvedStylePack,
  override?: StylePackOverride
): ResolvedStylePack {
  if (!override) return base;
  return {
    ...base,
    isExplicit: true,
    tokens: {
      ...base.tokens,
      ...(override.tokens ?? {}),
    },
    motion: {
      ...base.motion,
      ...(override.motion ?? {}),
    },
    layout: {
      ...base.layout,
      ...(override.layout?.headerStyle ? { headerStyle: override.layout.headerStyle } : {}),
      ...(override.layout?.density ? { density: override.layout.density } : {}),
      safeInset: {
        ...base.layout.safeInset,
        ...(override.layout?.safeInset ?? {}),
      },
    },
  };
}

function toResolved(pack: StylePackDefinition, isExplicit: boolean): ResolvedStylePack {
  return {
    packKey: formatStylePackKey(pack.id, pack.version),
    id: pack.id,
    version: pack.version,
    label: pack.label,
    description: pack.description,
    isExplicit,
    tokens: { ...pack.tokens },
    motion: { ...pack.motion },
    layout: {
      ...pack.layout,
      safeInset: { ...pack.layout.safeInset },
    },
  };
}

export function getDefaultStylePackRefForEpisode(episode: EpisodeManifest): string {
  if (episode.stylePack) return episode.stylePack;
  return episode.metadata?.theme === 'light' ? 'clean-white-card@1' : 'obsidian-terminal@1';
}

/**
 * Deterministic 4-level style cascade:
 * 1. Inferred engine default (light/dark)
 * 2. Episode-level stylePack + styleOverrides
 * 3. Scene-level stylePack + styleOverrides
 * 4. Optional runtime preview override (non-destructive Studio UI preview)
 */
export function resolveEpisodeStylePack(
  episode: EpisodeManifest,
  scene?: EpisodeScene,
  runtimeOverrideRef?: string,
  registry: StylePackRegistry = defaultStylePackRegistry
): ResolvedStylePack {
  const defaultRef =
    episode.metadata?.theme === 'light' ? 'clean-white-card@1' : 'obsidian-terminal@1';

  // Level 1: Default
  let current = toResolved(registry.resolveRef(defaultRef), false);

  // Level 2: Episode stylePack + overrides
  if (episode.stylePack) {
    current = toResolved(registry.resolveRef(episode.stylePack), true);
  }
  if (episode.styleOverrides) {
    current = applyStyleOverride(current, episode.styleOverrides);
  }

  // Level 3: Scene stylePack + overrides
  if (scene?.stylePack) {
    current = toResolved(registry.resolveRef(scene.stylePack), true);
  }
  if (scene?.styleOverrides) {
    current = applyStyleOverride(current, scene.styleOverrides);
  }

  // Level 4: Runtime Studio UI preview override
  if (runtimeOverrideRef && runtimeOverrideRef.trim()) {
    current = toResolved(registry.resolveRef(runtimeOverrideRef.trim()), true);
  }

  return current;
}
