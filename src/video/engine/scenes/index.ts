import { clamp } from '../../timeline';
import type { EpisodeManifest, LoadedEpisodeAssets } from '../schema';
import {
  createSceneRegistry,
  type SceneRegistry,
} from '../sceneRegistry';
import {
  defaultStylePackRegistry,
  resolveEpisodeStylePack,
  type StylePackRegistry,
} from '../styles';
import {
  compileEpisodeTimeline,
  getCompiledShotAtFrame,
  type CompiledEpisodeTimeline,
} from '../timeline';
import { renderAnimatedPosterStageScene } from './AnimatedPosterStageScene';
import { renderEventDualSpotlightScene } from './EventDualSpotlightScene';
import { renderEventFlowFunnelScene } from './EventFlowFunnelScene';
import { renderEventTimelineScene } from './EventTimelineScene';
import { renderHookLiveVideoScene } from './HookLiveVideoScene';
import { renderMarketChronoBoardScene } from './MarketChronoBoardScene';
import { renderMarketChronoBoardV2Scene } from './MarketChronoBoardV2Scene';
import { renderTextSummaryBoardScene } from './TextSummaryBoardScene';
import { renderTextSummaryBoardV2Scene } from './TextSummaryBoardV2Scene';
import { renderV3AShareAnchorScene } from './V3AShareAnchorScene';
import { renderV3ActionCheatsheetScene } from './V3ActionCheatsheetScene';
import { renderV3ConflictHookScene } from './V3ConflictHookScene';
import { renderV3EditorialStoryScene } from './V3EditorialStoryScene';
import { renderV3MarketPulseScene } from './V3MarketPulseScene';
import { renderVerdictScenarioScene } from './VerdictScenarioScene';
import type { SceneRenderContext } from './primitives';

export * from './primitives';
export * from './v3BrandChrome';
export { renderAnimatedPosterStageScene } from './AnimatedPosterStageScene';
export { renderHookLiveVideoScene } from './HookLiveVideoScene';
export { renderMarketChronoBoardScene } from './MarketChronoBoardScene';
export { renderMarketChronoBoardV2Scene } from './MarketChronoBoardV2Scene';
export { renderTextSummaryBoardScene } from './TextSummaryBoardScene';
export { renderTextSummaryBoardV2Scene } from './TextSummaryBoardV2Scene';
export { renderEventFlowFunnelScene } from './EventFlowFunnelScene';
export { renderEventDualSpotlightScene } from './EventDualSpotlightScene';
export { renderEventTimelineScene } from './EventTimelineScene';
export { renderVerdictScenarioScene } from './VerdictScenarioScene';
export { renderV3ConflictHookScene } from './V3ConflictHookScene';
export { renderV3MarketPulseScene } from './V3MarketPulseScene';
export { renderV3AShareAnchorScene } from './V3AShareAnchorScene';
export { renderV3EditorialStoryScene } from './V3EditorialStoryScene';
export { renderV3ActionCheatsheetScene } from './V3ActionCheatsheetScene';

/**
 * Built-in versioned SceneRegistry.
 * All @1 renderers are frozen for historical pixel/command fidelity; new iterations
 * are registered as @2+ without touching existing versions.
 */
export function buildDefaultSceneRegistry(): SceneRegistry {
  const reg = createSceneRegistry();

  reg.register({
    kind: 'hook_live_video',
    version: 1,
    label: '真人实拍极速开屏钩子 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderHookLiveVideoScene,
  });
  reg.register({
    kind: 'market_chrono_board',
    version: 1,
    label: '全球实盘开盘时序看板 v1（历史锁定）',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderMarketChronoBoardScene,
  });
  reg.register({
    kind: 'market_chrono_board',
    version: 2,
    label: '全球实盘开盘时序看板 v2（动态风格驱动）',
    frozen: false,
    supportsDynamicStyle: true,
    render: renderMarketChronoBoardV2Scene,
  });
  reg.register({
    kind: 'event_flow_funnel',
    version: 1,
    label: 'Vox 暖白资金传导漏斗 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventFlowFunnelScene,
  });
  reg.register({
    kind: 'event_dual_spotlight',
    version: 1,
    label: '工程蓝图双焦聚光切分 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventDualSpotlightScene,
  });
  reg.register({
    kind: 'event_timeline',
    version: 1,
    label: '产业催化时间轴 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventTimelineScene,
  });
  reg.register({
    kind: 'verdict_scenario',
    version: 1,
    label: '客观多空与10:00双情景推演 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderVerdictScenarioScene,
  });
  reg.register({
    kind: 'animated_poster_stage',
    version: 1,
    label: '海报原生切片聚光动效舞台 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderAnimatedPosterStageScene,
  });
  reg.register({
    kind: 'v3_conflict_hook',
    version: 1,
    label: 'V3 冲突数据钩子 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3ConflictHookScene,
  });
  reg.register({
    kind: 'v3_market_pulse',
    version: 1,
    label: 'V3 全球市场脉冲看板 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3MarketPulseScene,
  });
  reg.register({
    kind: 'v3_ashare_anchor',
    version: 1,
    label: 'V3 A50与风向标锚点 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3AShareAnchorScene,
  });
  reg.register({
    kind: 'v3_editorial_story',
    version: 1,
    label: 'V3 财经编辑部深度事件卡 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3EditorialStoryScene,
  });
  reg.register({
    kind: 'v3_action_cheatsheet',
    version: 1,
    label: 'V3 实操核对清单 v1',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3ActionCheatsheetScene,
  });
  reg.register({
    kind: 'text_summary_board',
    version: 1,
    label: '末屏纯黑纯文字一图全景汇总 v1（历史锁定）',
    frozen: true,
    supportsDynamicStyle: false,
    render: renderTextSummaryBoardScene,
  });
  reg.register({
    kind: 'text_summary_board',
    version: 2,
    label: '末屏纯文字一图全景汇总 v2（动态风格驱动）',
    frozen: false,
    supportsDynamicStyle: true,
    render: renderTextSummaryBoardV2Scene,
  });

  return reg;
}

export const defaultSceneRegistry = buildDefaultSceneRegistry();

export interface RenderEpisodeFrameOptions {
  /** Non-destructive runtime StylePack preview override (e.g. "vox-editorial@1") */
  stylePackOverride?: string;
  /** Optional custom SceneRegistry (for isolated testing or plugin extensions) */
  sceneRegistry?: SceneRegistry;
  /** Optional custom StylePackRegistry */
  styleRegistry?: StylePackRegistry;
}

interface CachedTimelineEntry {
  signature: string;
  timeline: CompiledEpisodeTimeline;
}

const timelineCache = new WeakMap<EpisodeManifest, CachedTimelineEntry>();

function buildEpisodeSignature(episode: EpisodeManifest): string {
  const durations = episode.scenes
    .map((s) => `${s.id}:${s.kind}@${s.rendererVersion ?? 1}:${s.durationFrames}`)
    .join('|');
  return `${episode.id}#${episode.spec.width}x${episode.spec.height}@${episode.spec.fps}/${episode.spec.bpm}#${durations}`;
}

function getOrCompileTimeline(episode: EpisodeManifest): CompiledEpisodeTimeline {
  const signature = buildEpisodeSignature(episode);
  const cached = timelineCache.get(episode);
  if (cached && cached.signature === signature) {
    return cached.timeline;
  }
  const timeline = compileEpisodeTimeline(episode);
  timelineCache.set(episode, { signature, timeline });
  return timeline;
}

/**
 * Pure data-driven episode frame renderer.
 * Dispatches any EpisodeManifest frame via the version-pinned SceneRegistry
 * with deterministic 4-level dynamic StylePack resolution.
 */
export function renderEpisodeFrame(
  ctx: CanvasRenderingContext2D,
  frame: number,
  episode: EpisodeManifest,
  assets: LoadedEpisodeAssets,
  options?: RenderEpisodeFrameOptions
): void {
  if (!episode.scenes || episode.scenes.length === 0) {
    ctx.fillStyle = '#090D14';
    ctx.fillRect(0, 0, episode.spec.width || 1080, episode.spec.height || 1920);
    return;
  }

  const sceneReg = options?.sceneRegistry ?? defaultSceneRegistry;
  const styleReg = options?.styleRegistry ?? defaultStylePackRegistry;
  const timeline = getOrCompileTimeline(episode);
  const clampedFrame = clamp(Math.floor(frame), 0, timeline.totalFrames - 1);
  const shot = getCompiledShotAtFrame(timeline, clampedFrame);
  const localFrame = clampedFrame - shot.startFrame;
  const scene = shot.scene;

  const style = resolveEpisodeStylePack(episode, scene, options?.stylePackOverride, styleReg);

  const rc: SceneRenderContext = {
    ctx,
    frame: clampedFrame,
    localFrame,
    shot,
    timeline,
    episode,
    assets,
    style,
  };

  // Pin exact rendererVersion; only auto-preview style-aware latest version when user explicitly
  // activates a live runtime stylePackOverride in Studio preview mode.
  let targetVersion = scene.rendererVersion ?? 1;
  if (options?.stylePackOverride) {
    const latestVer = sceneReg.getLatestVersion(scene.kind);
    if (latestVer && latestVer > targetVersion) {
      const latestDesc = sceneReg.resolve(scene.kind, latestVer);
      if (latestDesc.supportsDynamicStyle) {
        targetVersion = latestVer;
      }
    }
  }

  const descriptor = sceneReg.resolve(scene.kind, targetVersion);
  descriptor.render(rc, scene.data);
}
