import type { EpisodeAudioMood, EpisodeSceneKind } from './schema';

export interface RecipeSceneBlueprint {
  idPrefix: string;
  kind: EpisodeSceneKind;
  rendererVersion: number;
  durationFrames: number;
  role: string;
  stylePack?: string;
}

export interface PipelineRecipe {
  id: string;
  version: number;
  label: string;
  description: string;
  category: string;
  defaultTags: string[];
  defaultStylePack: string;
  defaultAudioMood: EpisodeAudioMood;
  defaultBpm: number;
  allowNoHook?: boolean;
  scenes: RecipeSceneBlueprint[];
}

export interface RecipeValidationResult {
  ok: boolean;
  errors: string[];
}

export const BUILTIN_PIPELINE_RECIPES: readonly PipelineRecipe[] = [
  {
    id: 'morning-brief-classic',
    version: 1,
    label: '盘前一览 · 经典6幕版',
    description: '2.6s 真人实拍钩子 + 按开盘时序全球看板 + 三大事件模板 + 10:00 量能双情景推演。',
    category: 'morning-brief',
    defaultTags: ['盘前一览', '全球市场', 'A50'],
    defaultStylePack: 'obsidian-terminal@1',
    defaultAudioMood: 'tense_pulse',
    defaultBpm: 112,
    scenes: [
      {
        idPrefix: '01-hook',
        kind: 'hook_live_video',
        rendererVersion: 1,
        durationFrames: 78,
        role: '2.6秒极速开屏钩子',
      },
      {
        idPrefix: '02-market-board',
        kind: 'market_chrono_board',
        rendererVersion: 1,
        durationFrames: 420,
        role: '全球实盘开盘时序看板',
      },
      {
        idPrefix: '03-event-funnel',
        kind: 'event_flow_funnel',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件01 · 宏观/资金传导漏斗',
      },
      {
        idPrefix: '04-event-spotlight',
        kind: 'event_dual_spotlight',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件02 · 景气与风险双焦对照',
      },
      {
        idPrefix: '05-event-timeline',
        kind: 'event_timeline',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件03 · 产业催化时间轴',
      },
      {
        idPrefix: '06-verdict',
        kind: 'verdict_scenario',
        rendererVersion: 1,
        durationFrames: 240,
        role: '客观多空与10:00双情景推演',
      },
    ],
  },
  {
    id: 'morning-brief-v4',
    version: 1,
    label: '盘前一览 · V4精修汇总版',
    description: '2.6s 极速钩子 + 大字号涨跌幅分时看板 + 2幕核心事件 + 末屏整页滑入纯文字全景汇总。',
    category: 'morning-brief',
    defaultTags: ['盘前一览', '纯文字汇总', 'V4精修'],
    defaultStylePack: 'obsidian-terminal@1',
    defaultAudioMood: 'cinema_impact',
    defaultBpm: 122,
    allowNoHook: false,
    scenes: [
      {
        idPrefix: '01-hook',
        kind: 'hook_live_video',
        rendererVersion: 1,
        durationFrames: 78,
        role: '2.6秒极速开屏钩子',
      },
      {
        idPrefix: '02-market-board',
        kind: 'market_chrono_board',
        rendererVersion: 2,
        durationFrames: 420,
        role: '动态风格化全球盘前看板',
      },
      {
        idPrefix: '03-event-funnel',
        kind: 'event_flow_funnel',
        rendererVersion: 1,
        durationFrames: 150,
        role: '核心主线01 · 资金与宏观传导',
      },
      {
        idPrefix: '04-event-spotlight',
        kind: 'event_dual_spotlight',
        rendererVersion: 1,
        durationFrames: 150,
        role: '核心主线02 · 真假景气对照',
      },
      {
        idPrefix: '05-text-summary',
        kind: 'text_summary_board',
        rendererVersion: 2,
        durationFrames: 240,
        role: '末屏一图全景纯文字汇总',
      },
    ],
  },
  {
    id: 'breaking-geopolitics',
    version: 1,
    label: '突发专题 · 地缘与安全简报',
    description: '适用于伊朗局势、能源安全、地缘突发事件，默认搭载暗绯红警报风格包与大宗/传导拆解。',
    category: 'geopolitics',
    defaultTags: ['地缘政治', '安全', '大宗商品', '突发专题'],
    defaultStylePack: 'alert-crimson@1',
    defaultAudioMood: 'cinema_impact',
    defaultBpm: 120,
    allowNoHook: false,
    scenes: [
      {
        idPrefix: '01-alert-hook',
        kind: 'hook_live_video',
        rendererVersion: 1,
        durationFrames: 78,
        role: '2.6秒突发态势开屏',
      },
      {
        idPrefix: '02-global-reaction',
        kind: 'market_chrono_board',
        rendererVersion: 2,
        durationFrames: 420,
        role: '全球股指与原油/黄金避险反应看板',
      },
      {
        idPrefix: '03-impact-chain',
        kind: 'event_flow_funnel',
        rendererVersion: 1,
        durationFrames: 150,
        role: '地缘风险向能源/航运/资产传导链',
      },
      {
        idPrefix: '04-timeline',
        kind: 'event_timeline',
        rendererVersion: 1,
        durationFrames: 150,
        role: '局势演进关键时间节点',
      },
      {
        idPrefix: '05-summary-sheet',
        kind: 'text_summary_board',
        rendererVersion: 2,
        durationFrames: 240,
        role: '核心观察清单与风险应对汇总',
      },
    ],
  },
  {
    id: 'morning-brief-v5',
    version: 1,
    label: '盘前一览 · V5纯净拆解版（未来默认）',
    description:
      '去开屏真人直入实盘盘前一览（精确时分+1:1实盘分时）→ 3组「原图纯净滑入/滑出 + 独立深度分析笔记」→ 宏观底盘与大盘定调终章。',
    category: 'morning-brief',
    defaultTags: ['盘前一览', 'V5架构', '实盘分时', '分事件深度笔记', '宏观定调'],
    defaultStylePack: 'obsidian-terminal@1',
    defaultAudioMood: 'cinema_impact',
    defaultBpm: 122,
    allowNoHook: true,
    scenes: [
      {
        idPrefix: '01-market-board',
        kind: 'market_chrono_board',
        rendererVersion: 1,
        durationFrames: 420,
        role: '直接开屏 · 全球实时盘前一览（精确时分 + 1:1实盘分时）',
      },
      {
        idPrefix: '02-poster-event1',
        kind: 'animated_poster_stage',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件01原图 · 纯净滑入/静停/滑出（无遮挡无画框）',
      },
      {
        idPrefix: '03-note-event1',
        kind: 'text_summary_board',
        rendererVersion: 1,
        durationFrames: 180,
        role: '事件01深度笔记 · 事实/核心定调/异常排雷/机会与入场节奏',
      },
      {
        idPrefix: '04-poster-event2',
        kind: 'animated_poster_stage',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件02原图 · 纯净滑入/静停/滑出',
      },
      {
        idPrefix: '05-note-event2',
        kind: 'text_summary_board',
        rendererVersion: 1,
        durationFrames: 180,
        role: '事件02深度笔记 · 事实/核心定调/异常排雷/机会与入场节奏',
      },
      {
        idPrefix: '06-poster-event3',
        kind: 'animated_poster_stage',
        rendererVersion: 1,
        durationFrames: 150,
        role: '事件03原图 · 纯净滑入/静停/滑出',
      },
      {
        idPrefix: '07-note-event3',
        kind: 'text_summary_board',
        rendererVersion: 1,
        durationFrames: 180,
        role: '事件03深度笔记 · 事实/核心定调/异常排雷/机会与入场节奏',
      },
      {
        idPrefix: '08-macro-finale',
        kind: 'text_summary_board',
        rendererVersion: 1,
        durationFrames: 180,
        role: '终章 · 仅宏观关联与综合大盘定调（不含三事件罗列）',
      },
    ],
  },
];

export function validateRecipe(recipe: PipelineRecipe): RecipeValidationResult {
  const errors: string[] = [];
  if (!recipe.id || !/^[a-z0-9-]+$/.test(recipe.id)) {
    errors.push(`Invalid recipe id "${recipe.id}"`);
  }
  if (!Number.isInteger(recipe.version) || recipe.version <= 0) {
    errors.push(`Invalid recipe version "${recipe.version}"`);
  }
  if (!Array.isArray(recipe.scenes) || recipe.scenes.length < 3) {
    errors.push(`Recipe "${recipe.id}" must declare at least 3 scenes`);
  } else {
    recipe.scenes.forEach((s, idx) => {
      if (!s.idPrefix || !s.kind) {
        errors.push(`Recipe "${recipe.id}" scenes[${idx}] missing idPrefix or kind`);
      }
      if (!Number.isInteger(s.rendererVersion) || s.rendererVersion <= 0) {
        errors.push(`Recipe "${recipe.id}" scenes[${idx}] has invalid rendererVersion`);
      }
      if (!Number.isFinite(s.durationFrames) || s.durationFrames <= 0) {
        errors.push(`Recipe "${recipe.id}" scenes[${idx}] has invalid durationFrames`);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

export function getBuiltinRecipe(recipeId: string): PipelineRecipe | undefined {
  return BUILTIN_PIPELINE_RECIPES.find((r) => r.id === recipeId);
}

export function listBuiltinRecipes(): PipelineRecipe[] {
  return BUILTIN_PIPELINE_RECIPES.map((r) => structuredClone(r));
}
