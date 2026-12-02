import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Lock,
  Mic,
  Palette,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VIDEO_SPEC } from '../video/theme';
import { HARD_CUT_FRAMES } from '../video/timeline';
import { PROJECT_TEMPLATES } from '../video/data/fundFlowData';
import { renderVideoFrame, type LoadedVideoImages } from '../video/renderer/renderFrame';
import { synthesizeTrackPcm } from '../video/audio/synthAudio';
import { INTEL_VIDEO_SPEC } from '../video/intel/intelData';
import { INTEL_CUT_FRAMES } from '../video/intel/intelTimeline';
import {
  renderIntelVideoFrame,
  type LoadedIntelImages,
} from '../video/intel/renderIntelFrame';
import { synthesizeIntelTrackPcm } from '../video/intel/synthIntelAudio';
import { INTEL_V2_SPEC } from '../video/intelV2/intelV2Data';
import { INTEL_V2_CUT_FRAMES } from '../video/intelV2/intelV2Timeline';
import { renderIntelV2VideoFrame } from '../video/intelV2/renderIntelV2Frame';
import { synthesizeIntelV2TrackPcm } from '../video/intelV2/synthIntelV2Audio';
import type {
  EpisodeListItem,
  EpisodeManifest,
  LoadedEpisodeAssets,
} from '../video/engine/schema';
import {
  compileEpisodeTimeline,
  getCompiledShotAtFrame,
} from '../video/engine/timeline';
import { synthesizeEpisodeAudioPcm } from '../video/engine/audioSynth';
import { drawPlatformSafeZoneOverlay, renderEpisodeFrame } from '../video/engine/scenes';
import {
  defaultStylePackRegistry,
  formatStylePackKey,
} from '../video/engine/styles';
import { parseJsonResponseSafe } from '../video/export/clientMp4Export';
import {
  MobileQrPreviewCard,
  type UnifiedVideoTabItem,
} from './MobileQrPreviewModal';
import { MediaPublishCopyCard } from './MediaPublishCopyCard';

export type StudioProjectMode =
  | 'episode'
  | '1120_v2'
  | '1120_intel'
  | '1117_close'
  | 'morning_brief';

const EMPTY_EPISODE_ASSETS: LoadedEpisodeAssets = {
  imagesBySrc: {},
  videoFramesBySrc: {},
  videosBySrc: {},
};

interface VideoPlayerWorkspaceProps {
  projectMode: StudioProjectMode;
  onProjectModeChange: (mode: StudioProjectMode) => void;
  currentFrame: number;
  onFrameChange: (frame: number) => void;
  images: LoadedVideoImages;
  intelImages: LoadedIntelImages;
  episodes?: EpisodeListItem[];
  episodesLoading?: boolean;
  selectedEpisodeId?: string;
  onSelectEpisode?: (episodeId: string) => void;
  onRefreshEpisodes?: () => void;
  activeEpisode?: EpisodeManifest | null;
  episodeAssets?: LoadedEpisodeAssets;
  unifiedTabs?: UnifiedVideoTabItem[];
  activeUnifiedTab?: UnifiedVideoTabItem;
  onSelectUnifiedTab?: (tab: UnifiedVideoTabItem) => void;
  onOpenExport?: () => void;
}

export const VideoPlayerWorkspace: React.FC<VideoPlayerWorkspaceProps> = ({
  projectMode,
  onProjectModeChange,
  currentFrame,
  onFrameChange,
  images,
  intelImages,
  episodes = [],
  episodesLoading = false,
  selectedEpisodeId = '',
  onSelectEpisode,
  onRefreshEpisodes,
  activeEpisode = null,
  episodeAssets = EMPTY_EPISODE_ASSETS,
  unifiedTabs = [],
  activeUnifiedTab,
  onSelectUnifiedTab,
  onOpenExport,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [stylePreviewOverride, setStylePreviewOverride] = useState<string>('');
  const [voiceName, setVoiceName] = useState<'Charon' | 'Kore'>('Charon');
  const [isGeneratingVoice, setIsGeneratingVoice] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string>('');
  const [voiceReadyNonce, setVoiceReadyNonce] = useState<number>(0);
  const availableStylePacks = useMemo(() => defaultStylePackRegistry.list(), []);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioBufferCacheRef = useRef<Record<string, AudioBuffer>>({});
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  const frameRef = useRef(currentFrame);
  frameRef.current = currentFrame;

  const compiledTimeline = useMemo(
    () => (activeEpisode ? compileEpisodeTimeline(activeEpisode) : null),
    [activeEpisode]
  );

  const isEpisodeMode = projectMode === 'episode' && Boolean(activeEpisode && compiledTimeline);
  const activeEpisodeMeta = useMemo(
    () => (activeEpisode ? episodes.find((e) => e.id === activeEpisode.id) ?? null : null),
    [activeEpisode, episodes]
  );
  const hasNarrationScripts = useMemo(
    () =>
      Boolean(
        activeEpisode?.scenes.some(
          (s) => typeof s.narration === 'string' && s.narration.trim().length > 0
        )
      ),
    [activeEpisode]
  );
  const isV2Mode = projectMode === '1120_v2';
  const isV1IntelMode = projectMode === '1120_intel';
  const isPortrait916 = projectMode === 'episode' || isV2Mode || isV1IntelMode;

  const spec =
    isEpisodeMode && compiledTimeline
      ? {
          width: compiledTimeline.width,
          height: compiledTimeline.height,
          fps: compiledTimeline.fps,
          totalFrames: compiledTimeline.totalFrames,
          durationSec: compiledTimeline.durationSec,
          bpm: compiledTimeline.bpm,
        }
      : projectMode === 'episode' || isV2Mode
        ? INTEL_V2_SPEC
        : isV1IntelMode
          ? INTEL_VIDEO_SPEC
          : VIDEO_SPEC;

  const totalFrames = spec.totalFrames;
  const durationSec = spec.durationSec;
  const bpm = spec.bpm;

  const safeFrame = Math.max(0, Math.min(totalFrames - 1, currentFrame));
  const currentTimeSec = (safeFrame / spec.fps).toFixed(2);
  const isBreathPause =
    !isPortrait916 && Number(currentTimeSec) >= 2.0 && Number(currentTimeSec) <= 3.0;

  const cutMarkers =
    isEpisodeMode && compiledTimeline
      ? compiledTimeline.cutFrames
      : isV2Mode
        ? INTEL_V2_CUT_FRAMES
        : isV1IntelMode
          ? INTEL_CUT_FRAMES
          : HARD_CUT_FRAMES;

  const activeCompiledShot =
    isEpisodeMode && compiledTimeline ? getCompiledShotAtFrame(compiledTimeline, safeFrame) : null;
  const resolvedActiveTab = activeUnifiedTab ?? unifiedTabs[0] ?? null;

  // Clear cached dynamic episode audio whenever the activeEpisode manifest object updates
  useEffect(() => {
    for (const key of Object.keys(audioBufferCacheRef.current)) {
      if (key.startsWith('episode:')) {
        delete audioBufferCacheRef.current[key];
      }
    }
    setIsPlaying(false);
  }, [activeEpisode]);

  // Render deterministic Canvas2D frame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (isEpisodeMode && activeEpisode) {
      renderEpisodeFrame(
        ctx,
        safeFrame,
        activeEpisode,
        episodeAssets,
        stylePreviewOverride ? { stylePackOverride: stylePreviewOverride } : undefined
      );
    } else if (projectMode === 'episode') {
      ctx.fillStyle = '#101216';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#9CA3AF';
      ctx.font = '600 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        episodesLoading ? '正在加载每日剧集...' : '暂无可用动态剧集',
        canvas.width / 2,
        canvas.height / 2
      );
    } else if (isV2Mode) {
      renderIntelV2VideoFrame(ctx, safeFrame, intelImages);
    } else if (isV1IntelMode) {
      renderIntelVideoFrame(ctx, safeFrame, intelImages);
    } else {
      const legacyId = projectMode === 'morning_brief' ? 'morning_brief' : '1117_close';
      renderVideoFrame(ctx, safeFrame, PROJECT_TEMPLATES[legacyId], images);
    }

    if (showSafeZone && isPortrait916) {
      drawPlatformSafeZoneOverlay(ctx, canvas.width, canvas.height);
    }
  }, [
    safeFrame,
    projectMode,
    isEpisodeMode,
    activeEpisode,
    episodeAssets,
    episodesLoading,
    isV2Mode,
    isV1IntelMode,
    isPortrait916,
    showSafeZone,
    stylePreviewOverride,
    images,
    intelImages,
  ]);

  const handleGenerateVoiceover = async () => {
    if (!activeEpisode || isGeneratingVoice) return;
    setIsPlaying(false);
    setIsGeneratingVoice(true);
    setVoiceError('');
    setVoiceMessage('正在使用 Gemini TTS 逐幕合成中文主播配音并对齐时间轴...');
    try {
      const res = await fetch(
        `/api/episodes/${encodeURIComponent(activeEpisode.id)}/voiceover`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voiceName }),
        }
      );
      const json = await parseJsonResponseSafe<{
        ok?: boolean;
        clipCount?: number;
        error?: string;
      }>(res);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'AI 配音合成失败');
      }
      for (const key of Object.keys(audioBufferCacheRef.current)) {
        if (key.startsWith(`episode:${activeEpisode.id}:`)) {
          delete audioBufferCacheRef.current[key];
        }
      }
      setVoiceReadyNonce((n) => n + 1);
      setVoiceMessage(`已完成 ${json.clipCount ?? ''} 幕中文主播配音并自动启用背景音乐闪避（-13dB）`);
      onRefreshEpisodes?.();
    } catch (err) {
      setVoiceMessage('');
      setVoiceError(err instanceof Error ? err.message : 'AI 配音合成异常');
    } finally {
      setIsGeneratingVoice(false);
    }
  };

  const ensureAudioBuffer = async (): Promise<{ ctx: AudioContext; buf: AudioBuffer } | null> => {
    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const hasServerVoice = Boolean(activeEpisodeMeta?.hasVoiceover || voiceReadyNonce > 0);
      const cacheKey =
        isEpisodeMode && activeEpisode && compiledTimeline
          ? `episode:${activeEpisode.id}:${compiledTimeline.totalFrames}:v${hasServerVoice ? voiceReadyNonce + 1 : 0}`
          : isV2Mode
            ? '1120_v2'
            : isV1IntelMode
              ? '1120_intel'
              : '1117_legacy';
      if (!audioBufferCacheRef.current[cacheKey]) {
        if (isEpisodeMode && activeEpisode && hasServerVoice) {
          try {
            const wavRes = await fetch(
              `/api/audio/bgm.wav?episodeId=${encodeURIComponent(activeEpisode.id)}&t=${Date.now()}`,
              { cache: 'no-store' }
            );
            if (wavRes.ok) {
              const arrayBuf = await wavRes.arrayBuffer();
              audioBufferCacheRef.current[cacheKey] = await ctx.decodeAudioData(arrayBuf);
            }
          } catch {
            // Fall through to client synthesis below
          }
        }
        if (!audioBufferCacheRef.current[cacheKey]) {
          const pcm =
            isEpisodeMode && activeEpisode
              ? synthesizeEpisodeAudioPcm(activeEpisode, ctx.sampleRate)
              : isV2Mode
                ? synthesizeIntelV2TrackPcm(ctx.sampleRate, INTEL_V2_SPEC.durationSec)
                : isV1IntelMode
                  ? synthesizeIntelTrackPcm(ctx.sampleRate, INTEL_VIDEO_SPEC.durationSec)
                  : synthesizeTrackPcm(ctx.sampleRate, VIDEO_SPEC.durationSec);
          const buf = ctx.createBuffer(2, pcm.left.length, ctx.sampleRate);
          buf.getChannelData(0).set(pcm.left);
          buf.getChannelData(1).set(pcm.right);
          audioBufferCacheRef.current[cacheKey] = buf;
        }
      }
      return { ctx, buf: audioBufferCacheRef.current[cacheKey] };
    } catch {
      return null;
    }
  };

  const stopAudio = () => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
        audioSourceRef.current.disconnect();
      } catch {
        // Ignore stopped node
      }
      audioSourceRef.current = null;
    }
  };

  const startAudioAtFrame = async (startFrame: number) => {
    stopAudio();
    if (isMuted) return;
    const loaded = await ensureAudioBuffer();
    if (!loaded) return;

    const gain = loaded.ctx.createGain();
    gain.gain.value = isMuted ? 0 : 0.72;
    gain.connect(loaded.ctx.destination);
    gainNodeRef.current = gain;

    const source = loaded.ctx.createBufferSource();
    source.buffer = loaded.buf;
    source.connect(gain);
    source.start(0, Math.max(0, startFrame / spec.fps));
    audioSourceRef.current = source;
  };

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = isMuted ? 0 : 0.72;
    }
    if (!isMuted && isPlaying && !audioSourceRef.current) {
      void startAudioAtFrame(frameRef.current);
    }
  }, [isMuted]);

  useEffect(() => {
    if (!isPlaying) {
      stopAudio();
      return;
    }

    const startFrame = frameRef.current >= totalFrames - 1 ? 0 : frameRef.current;
    if (startFrame !== frameRef.current) {
      onFrameChange(0);
    }
    void startAudioAtFrame(startFrame);

    const startWall = performance.now();
    let rafId = 0;

    const tick = () => {
      const elapsedSec = (performance.now() - startWall) / 1000;
      const nextFrame = Math.min(totalFrames - 1, Math.floor(startFrame + elapsedSec * spec.fps));
      onFrameChange(nextFrame);
      if (nextFrame >= totalFrames - 1) {
        setIsPlaying(false);
        stopAudio();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      stopAudio();
    };
  }, [isPlaying, totalFrames, spec.fps]);

  const handleTogglePlay = () => {
    if (!isPlaying && safeFrame >= totalFrames - 1) {
      onFrameChange(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handleSeek = (targetFrame: number) => {
    const clamped = Math.max(0, Math.min(totalFrames - 1, Math.round(targetFrame)));
    setIsPlaying(false);
    onFrameChange(clamped);
  };

  const handleSelectTab = (tab: UnifiedVideoTabItem) => {
    setIsPlaying(false);
    if (onSelectUnifiedTab) {
      onSelectUnifiedTab(tab);
    } else if (tab.projectMode === 'episode' && tab.episodeId) {
      onSelectEpisode?.(tab.episodeId);
    } else {
      onProjectModeChange(tab.projectMode);
    }
  };

  const phoneStageStyle = {
    '--phone-stage-w': `calc((100dvh - 62px) * ${spec.width} / ${spec.height} + 38px)`,
    '--phone-bezel-w': `min(100%, calc((100dvh - 62px) * ${spec.width} / ${spec.height} + 14px))`,
  } as React.CSSProperties;

  return (
    <div
      style={phoneStageStyle}
      className="flex flex-col lg:flex-row gap-4 flex-1 min-h-0 items-stretch"
    >
      {/* Left Stage: Full-Viewport Proportional Phone Preview (Zero Scroll, Snug Frame, Max Size) */}
      <section className="bg-white border border-neutral-200 rounded-2xl p-2.5 flex items-center justify-center lg:h-full lg:w-[var(--phone-stage-w)] lg:shrink-0 shadow-xs">
        <div
          className={`relative rounded-[26px] p-1.5 shadow-lg border ${
            isEpisodeMode && activeEpisode?.metadata?.theme === 'light'
              ? 'bg-neutral-100 border-neutral-300'
              : 'bg-neutral-950 border-neutral-800'
          }`}
          style={{ width: 'var(--phone-bezel-w)' }}
        >
          <div
            className={`relative w-full overflow-hidden rounded-[20px] ${
              isEpisodeMode && activeEpisode?.metadata?.theme === 'light'
                ? 'bg-white'
                : 'bg-black'
            }`}
            style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
          >
            <canvas
              ref={canvasRef}
              data-testid="video-canvas"
              width={spec.width}
              height={spec.height}
              className="w-full h-full block"
            />
          </div>
        </div>
      </section>

      {/* Right Column: Version Switcher + Playback Controls + Auto-Loading QR & Export Card */}
      <aside className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto flex flex-col gap-3 pr-0.5">
        {/* Card 1: Episode & Version Switcher + Style / Voiceover Controls */}
        <section className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-sm font-bold text-neutral-900">
              <Layers className="w-4 h-4 text-[#C8342A]" />
              <span>剧集与版本切换</span>
            </div>
            <div className="flex items-center gap-2 text-xs text-neutral-500 font-mono-num">
              <span>
                {spec.width} × {spec.height}
              </span>
              <span aria-hidden="true">·</span>
              <span>{spec.fps} fps</span>
              <span aria-hidden="true">·</span>
              <span>{durationSec.toFixed(1)}s</span>
              <span aria-hidden="true">·</span>
              <span>共 {unifiedTabs.length} 个版本</span>
            </div>
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label="选择视频剧集版本"
          >
            {unifiedTabs.map((tab) => {
              const isSelected = activeUnifiedTab
                ? tab.key === activeUnifiedTab.key
                : tab.projectMode === projectMode &&
                  (tab.projectMode !== 'episode' || tab.episodeId === selectedEpisodeId);
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSelectTab(tab)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100 hover:text-neutral-900'
                  }`}
                >
                  {tab.shortLabel}
                </button>
              );
            })}
          </div>

          {isEpisodeMode && activeEpisode && (
            <div className="pt-2.5 border-t border-neutral-100 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-700">
                    <Palette className="w-3.5 h-3.5 text-[#C8342A]" />
                    <span>动态风格预览</span>
                  </span>
                  <select
                    aria-label="切换动态风格包预览"
                    value={stylePreviewOverride}
                    onChange={(e) => setStylePreviewOverride(e.target.value)}
                    className="px-2 py-1 text-xs text-neutral-800 bg-neutral-50 border border-neutral-200 rounded-md"
                  >
                    <option value="">
                      跟随剧集锁定 ({activeEpisode.stylePack ?? (activeEpisode.metadata?.theme === 'light' ? 'clean-white-card@1' : 'obsidian-terminal@1')})
                    </option>
                    {availableStylePacks.map((pack) => {
                      const key = formatStylePackKey(pack.id, pack.version);
                      return (
                        <option key={key} value={key}>
                          {pack.label} ({key})
                        </option>
                      );
                    })}
                  </select>
                  {stylePreviewOverride && (
                    <button
                      type="button"
                      onClick={() => setStylePreviewOverride('')}
                      className="text-[11px] text-neutral-500 hover:text-neutral-900 underline cursor-pointer"
                    >
                      还原默认
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] text-neutral-500 font-mono-num">
                  {(activeEpisode.metadata?.status === 'frozen' || activeEpisode.freezeLock) ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-sans font-semibold">
                      <Lock className="w-3 h-3" />
                      已冻结归档
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-600 font-sans">
                      草稿可编辑
                    </span>
                  )}
                  {activeCompiledShot && (
                    <span>
                      {activeCompiledShot.scene.kind}@v{activeCompiledShot.scene.rendererVersion ?? 1}
                    </span>
                  )}
                </div>
              </div>

              {hasNarrationScripts && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-700">
                      <Mic className="w-3.5 h-3.5 text-[#C8342A]" />
                      <span>AI 主播配音</span>
                    </span>
                    <select
                      aria-label="选择AI主播音色"
                      value={voiceName}
                      disabled={isGeneratingVoice}
                      onChange={(e) => setVoiceName(e.target.value as 'Charon' | 'Kore')}
                      className="px-2 py-1 text-xs text-neutral-800 bg-neutral-50 border border-neutral-200 rounded-md"
                    >
                      <option value="Charon">沉稳男声主播 (Charon)</option>
                      <option value="Kore">干练女声主播 (Kore)</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleGenerateVoiceover}
                      disabled={isGeneratingVoice}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-900 hover:bg-neutral-800 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>
                        {isGeneratingVoice
                          ? '合成中...'
                          : activeEpisodeMeta?.hasVoiceover
                            ? '重新合成配音'
                            : '一键合成 AI 配音'}
                      </span>
                    </button>
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    {activeEpisodeMeta?.hasVoiceover
                      ? '已就绪 · 播放与导出自动混流闪避'
                      : '支持 Gemini TTS 分镜口播对齐'}
                  </div>
                  {voiceMessage && (
                    <div className="w-full text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
                      {voiceMessage}
                    </div>
                  )}
                  {voiceError && (
                    <div className="w-full text-[11px] text-[#C8342A] bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
                      {voiceError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Card 2: Video Transport & Frame Scrubber Controls */}
        <section className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5 shrink-0">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-neutral-600 font-mono-num">
              <span>
                第 <strong className="text-neutral-900">{safeFrame}</strong> / {totalFrames - 1} 帧
              </span>
              <span>
                {currentTimeSec}s / {durationSec.toFixed(2)}s
                {isBreathPause ? ' · 2.0-3.0s 音轨气口' : ''}
              </span>
            </div>

            <div className="relative pt-1">
              <input
                type="range"
                aria-label="帧时间轴滑块"
                min={0}
                max={totalFrames - 1}
                value={safeFrame}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="studio-scrubber w-full bg-neutral-200 h-1.5 rounded-full"
              />
              <div className="relative h-4 mt-0.5">
                {cutMarkers.map((cutFrame) => {
                  const pct = (cutFrame / Math.max(1, totalFrames - 1)) * 100;
                  return (
                    <button
                      key={cutFrame}
                      type="button"
                      title={`切换点：第 ${cutFrame} 帧`}
                      aria-label={`跳至第 ${cutFrame} 帧`}
                      onClick={() => handleSeek(cutFrame)}
                      style={{ left: `${pct}%` }}
                      className="absolute -translate-x-1/2 top-0 text-[10px] font-mono-num text-neutral-400 hover:text-[#C8342A] transition-colors px-0.5 cursor-pointer"
                    >
                      {cutFrame}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={projectMode === 'episode' && !isEpisodeMode}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C8342A] hover:bg-[#b02a21] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {isPlaying
                    ? '暂停播放'
                    : isEpisodeMode
                      ? '播放当前剧集'
                      : isV2Mode
                        ? '播放 v2 精修版'
                        : isV1IntelMode
                          ? '播放 v1 存档版'
                          : '播放复刻成品'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSeek(safeFrame - 1)}
                aria-label="上一帧"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-neutral-700 hover:bg-neutral-50 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>-1帧</span>
              </button>

              <button
                type="button"
                onClick={() => handleSeek(safeFrame + 1)}
                aria-label="下一帧"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-neutral-700 hover:bg-neutral-50 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>+1帧</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleSeek(0)}
                aria-label="回到第0帧"
                className="p-1.5 rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isPortrait916 && (
                <button
                  type="button"
                  onClick={() => setShowSafeZone((s) => !s)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    showSafeZone
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{showSafeZone ? '隐藏安全区' : '安全区参考'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? '取消静音' : '静音'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-neutral-700 hover:bg-neutral-50 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5 text-neutral-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[#C8342A]" />
                )}
                <span>
                  {isMuted
                    ? '已静音'
                    : isEpisodeMode
                      ? activeEpisodeMeta?.hasVoiceover
                        ? `${bpm} BPM + AI配音`
                        : `${bpm} BPM 动态音效`
                      : isV2Mode
                        ? '112 BPM 动感音效'
                        : isV1IntelMode
                          ? '108 BPM 动感剪辑'
                          : '129.2 BPM 音轨'}
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Card 3: Platform Publishing Copy (Title / Description / Tags) with 1-click copy */}
        <MediaPublishCopyCard
          activeEpisode={isEpisodeMode ? activeEpisode : null}
          activeTab={resolvedActiveTab}
        />

        {/* Card 4: Inline Auto-Loading Mobile QR Preview Card + Export MP4 Button */}
        {resolvedActiveTab && (
          <MobileQrPreviewCard
            activeTab={resolvedActiveTab}
            allTabs={unifiedTabs}
            onSelectTab={handleSelectTab}
            onOpenExport={onOpenExport}
            activeEpisode={activeEpisode}
            episodeAssets={episodeAssets}
            images={images}
            intelImages={intelImages}
            episodes={episodes}
          />
        )}
      </aside>
    </div>
  );
};
