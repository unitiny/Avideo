import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Music, X } from 'lucide-react';
import { INTEL_V2_ASSETS, INTEL_V2_VIDEO_SAMPLE, VIDEO_SPEC } from '../video/theme';
import { PROJECT_TEMPLATES } from '../video/data/fundFlowData';
import { renderVideoFrame, type LoadedVideoImages } from '../video/renderer/renderFrame';
import { INTEL_VIDEO_SPEC } from '../video/intel/intelData';
import { renderIntelVideoFrame, type LoadedIntelImages } from '../video/intel/renderIntelFrame';
import { INTEL_V2_SPEC } from '../video/intelV2/intelV2Data';
import { renderIntelV2VideoFrame } from '../video/intelV2/renderIntelV2Frame';
import { loadRealVideoFrameCache } from '../video/intelV2/videoFrameCache';
import type { EpisodeManifest, LoadedEpisodeAssets } from '../video/engine/schema';
import { collectEpisodeAssetSources, compileEpisodeTimeline } from '../video/engine/timeline';
import { renderEpisodeFrame } from '../video/engine/scenes';
import {
  buildTrackWavBlob,
  exportClientMp4,
  getExportFileName,
  isFastWebCodecsSupported,
  parseJsonResponseSafe,
  type ExportTrackKey,
} from '../video/export/clientMp4Export';
import type { StudioProjectMode } from './VideoPlayerWorkspace';

const EMPTY_EPISODE_ASSETS: LoadedEpisodeAssets = {
  imagesBySrc: {},
  videoFramesBySrc: {},
  videosBySrc: {},
};

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectMode: StudioProjectMode;
  images: LoadedVideoImages;
  intelImages: LoadedIntelImages;
  activeEpisode?: EpisodeManifest | null;
  episodeAssets?: LoadedEpisodeAssets;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  projectMode,
  images,
  intelImages,
  activeEpisode = null,
  episodeAssets = EMPTY_EPISODE_ASSETS,
}) => {
  const [resolutionMode, setResolutionMode] = useState<'full' | 'fast'>('full');
  const [status, setStatus] = useState<'idle' | 'rendering' | 'muxing' | 'done' | 'error'>('idle');
  const [renderedCount, setRenderedCount] = useState(0);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState<string>('output.mp4');
  const [engineBadge, setEngineBadge] = useState<string>('');
  const [phaseLabel, setPhaseLabel] = useState<string>('');
  const [fileSizeMb, setFileSizeMb] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const blobUrlRef = useRef<string | null>(null);

  const revokeBlobUrl = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      revokeBlobUrl();
    };
  }, []);

  useEffect(() => {
    revokeBlobUrl();
    setStatus('idle');
    setRenderedCount(0);
    setDownloadUrl(null);
    setEngineBadge('');
    setPhaseLabel('');
    setFileSizeMb('');
    setErrorMsg('');
  }, [projectMode, activeEpisode?.id]);

  if (!isOpen) return null;

  const isEpisode = projectMode === 'episode' && Boolean(activeEpisode);
  const isV2 = projectMode === '1120_v2';
  const isV1Intel = projectMode === '1120_intel';
  const compiledTimeline =
    isEpisode && activeEpisode ? compileEpisodeTimeline(activeEpisode) : null;
  const spec = compiledTimeline
    ? {
        width: compiledTimeline.width,
        height: compiledTimeline.height,
        fps: compiledTimeline.fps,
        totalFrames: compiledTimeline.totalFrames,
        durationSec: compiledTimeline.durationSec,
        bpm: compiledTimeline.bpm,
      }
    : isV2 || projectMode === 'episode'
      ? INTEL_V2_SPEC
      : isV1Intel
        ? INTEL_VIDEO_SPEC
        : VIDEO_SPEC;
  const targetW = resolutionMode === 'full' ? spec.width : Math.round(spec.width / 2);
  const targetH = resolutionMode === 'full' ? spec.height : Math.round(spec.height / 2);
  const trackKey: ExportTrackKey = isEpisode || isV2 ? '1120_v2' : isV1Intel ? '1120' : '1117';
  const episodeId = isEpisode && activeEpisode ? activeEpisode.id : undefined;
  const projectLabel =
    isEpisode && activeEpisode
      ? `${activeEpisode.date} · ${activeEpisode.title}`
      : isV2
        ? '11.20 盘前风向（v2 精修爆款版）'
        : isV1Intel
          ? '11.20 盘前风向（v1 存档版）'
          : PROJECT_TEMPLATES[projectMode === 'morning_brief' ? 'morning_brief' : '1117_close'].name;

  const handleDownloadWav = async () => {
    if (isEpisode && activeEpisode) {
      try {
        const res = await fetch(
          `/api/audio/bgm.wav?episodeId=${encodeURIComponent(activeEpisode.id)}&t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${activeEpisode.id}_editorial_mix.wav`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          return;
        }
      } catch {
        // Fallback to local synthesis below
      }
    }
    const { blob, filename } = buildTrackWavBlob(
      trackKey,
      isEpisode && activeEpisode ? activeEpisode : undefined
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const handleStartExport = async () => {
    if (projectMode === 'episode' && !activeEpisode) {
      setErrorMsg('尚未加载可导出的动态剧集，请先刷新剧集列表或切换至旧版模式。');
      setStatus('error');
      return;
    }

    revokeBlobUrl();
    setStatus('rendering');
    setRenderedCount(0);
    setDownloadUrl(null);
    setEngineBadge('');
    setPhaseLabel(`正在检测导出通道并准备 ${spec.totalFrames} 帧...`);
    setErrorMsg('');

    let exportIntelImages = intelImages;
    if (isV2 && (!exportIntelImages.realKeyDayFrames || exportIntelImages.realKeyDayFrames.length === 0)) {
      const videoCache = await loadRealVideoFrameCache(
        INTEL_V2_ASSETS.realKeyDayVideo,
        INTEL_V2_VIDEO_SAMPLE.sampleCount,
        INTEL_V2_VIDEO_SAMPLE.maxSec,
        INTEL_V2_VIDEO_SAMPLE.outW,
        INTEL_V2_VIDEO_SAMPLE.outH,
        undefined,
        INTEL_V2_VIDEO_SAMPLE.minSec,
        INTEL_V2_VIDEO_SAMPLE.cropCenterRatio
      );
      exportIntelImages = {
        ...exportIntelImages,
        realKeyDayVideo: videoCache.video,
        realKeyDayFrames: videoCache.frames,
      };
    }

    let exportEpisodeAssets: LoadedEpisodeAssets = episodeAssets;
    if (isEpisode && activeEpisode) {
      const { hookVideos } = collectEpisodeAssetSources(activeEpisode);
      const missingHooks = hookVideos.filter(
        (hv) =>
          !exportEpisodeAssets.videoFramesBySrc[hv.videoSrc] ||
          exportEpisodeAssets.videoFramesBySrc[hv.videoSrc].length === 0
      );
      if (missingHooks.length > 0) {
        const nextVideoFrames = { ...exportEpisodeAssets.videoFramesBySrc };
        const nextVideos = { ...exportEpisodeAssets.videosBySrc };
        await Promise.all(
          missingHooks.map(async (hv) => {
            const cache = await loadRealVideoFrameCache(
              hv.videoSrc,
              hv.sample.sampleCount,
              hv.sample.maxSec,
              hv.sample.outW,
              hv.sample.outH,
              undefined,
              hv.sample.minSec,
              hv.sample.cropCenterRatio
            );
            nextVideoFrames[hv.videoSrc] = cache.frames;
            nextVideos[hv.videoSrc] = cache.video;
          })
        );
        exportEpisodeAssets = {
          ...exportEpisodeAssets,
          videoFramesBySrc: nextVideoFrames,
          videosBySrc: nextVideos,
        };
      }
    }

    const renderDirectToContext = (targetCtx: CanvasRenderingContext2D, frameIndex: number) => {
      const legacyId = projectMode === 'morning_brief' ? 'morning_brief' : '1117_close';
      if (isEpisode && activeEpisode) {
        renderEpisodeFrame(targetCtx, frameIndex, activeEpisode, exportEpisodeAssets);
      } else if (isV2) {
        renderIntelV2VideoFrame(targetCtx, frameIndex, exportIntelImages);
      } else if (isV1Intel) {
        renderIntelVideoFrame(targetCtx, frameIndex, exportIntelImages);
      } else {
        renderVideoFrame(targetCtx, frameIndex, PROJECT_TEMPLATES[legacyId], images);
      }
    };

    try {
      // 1) PRIMARY ULTRA-FAST HD PATH: Direct GPU WebCodecs (H.264 High Profile 10Mbps VBR)
      // Eliminates double-lossy JPEG re-encoding, eliminates CPU `willReadFrequently` readbacks,
      // eliminates redundant masterCanvas->outCanvas copy at 1080p, and runs 3x-8x faster!
      const canUseWebCodecs = await isFastWebCodecsSupported(targetW, targetH, spec.fps);
      if (canUseWebCodecs) {
        try {
          let scaleCanvas: HTMLCanvasElement | null = null;
          let scaleCtx: CanvasRenderingContext2D | null = null;
          if (resolutionMode !== 'full') {
            scaleCanvas = document.createElement('canvas');
            scaleCanvas.width = spec.width;
            scaleCanvas.height = spec.height;
            scaleCtx = scaleCanvas.getContext('2d', { alpha: false });
          }

          const voiceoverUrl =
            isEpisode && activeEpisode?.audio?.voiceoverSrc
              ? activeEpisode.audio.voiceoverSrc
              : undefined;

          const clientRes = await exportClientMp4({
            totalFrames: spec.totalFrames,
            fps: spec.fps,
            width: targetW,
            height: targetH,
            trackKey,
            episode: isEpisode && activeEpisode ? activeEpisode : undefined,
            requireAacOnly: true,
            voiceoverUrl,
            renderFrame: (f, _outCanvas, outCtx) => {
              if (resolutionMode === 'full' || !scaleCanvas || !scaleCtx) {
                // Zero-copy direct GPU Canvas2D render at native 1080x1920!
                renderDirectToContext(outCtx, f);
              } else {
                renderDirectToContext(scaleCtx, f);
                outCtx.imageSmoothingEnabled = true;
                outCtx.imageSmoothingQuality = 'high';
                outCtx.drawImage(scaleCanvas, 0, 0, targetW, targetH);
              }
            },
            onProgress: (count) => setRenderedCount(count),
            onPhaseChange: (label) => setPhaseLabel(label),
          });

          let finalBlob = clientRes.blob;
          let finalEngineLabel = clientRes.engineLabel;

          // If browser lacked native AAC AudioEncoder (e.g. Linux Chromium), perform ~0.3s zero-reencode AAC mux on server
          if (!clientRes.hasAudio) {
            setStatus('muxing');
            setPhaseLabel('正在极速无损混流 192kbps AAC 立体声音轨（视频零重编码）...');
            const muxQuery = new URLSearchParams({ track: trackKey });
            if (episodeId) muxQuery.set('episodeId', episodeId);
            const muxRes = await fetch(`/api/export/mux-audio?${muxQuery.toString()}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: clientRes.blob,
            });
            if (muxRes.ok && muxRes.headers.get('content-type')?.includes('video/mp4')) {
              finalBlob = await muxRes.blob();
              finalEngineLabel = 'GPU WebCodecs 高清直出 (H.264 High + 192k AAC 零重编混流)';
            }
          }

          const blobUrl = URL.createObjectURL(finalBlob);
          blobUrlRef.current = blobUrl;
          setDownloadUrl(blobUrl);
          setDownloadName(clientRes.filename);
          setFileSizeMb((finalBlob.size / (1024 * 1024)).toFixed(2));
          setEngineBadge(finalEngineLabel);
          setStatus('done');
          return;
        } catch {
          // Fall through cleanly to upgraded parallel server FFmpeg fallback
          setRenderedCount(0);
          setStatus('rendering');
        }
      }

      // 2) FALLBACK: Server FFmpeg (High Profile CRF 16) with 4-way concurrent JPEG 0.96 batch upload
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetW;
      outCanvas.height = targetH;
      const outCtx = outCanvas.getContext('2d', { alpha: false });
      if (!outCtx) throw new Error('输出画布上下文不可用');
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';

      let scaleCanvas: HTMLCanvasElement | null = null;
      let scaleCtx: CanvasRenderingContext2D | null = null;
      if (resolutionMode !== 'full') {
        scaleCanvas = document.createElement('canvas');
        scaleCanvas.width = spec.width;
        scaleCanvas.height = spec.height;
        scaleCtx = scaleCanvas.getContext('2d', { alpha: false });
      }

      let serverSessionId: string | null = null;
      try {
        const initRes = await fetch('/api/export/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            totalFrames: spec.totalFrames,
            width: targetW,
            height: targetH,
            fps: spec.fps,
            track: trackKey,
            ...(episodeId ? { episodeId } : {}),
          }),
        });
        if (initRes.ok) {
          const initJson = await parseJsonResponseSafe<{ sessionId?: string }>(initRes);
          if (initJson?.sessionId) serverSessionId = initJson.sessionId;
        }
      } catch {
        serverSessionId = null;
      }

      if (serverSessionId) {
        setPhaseLabel(`正在并发渲染并上传 ${spec.totalFrames} 帧高清序列...`);
        const batchSize = 12;
        const maxConcurrent = 4;
        let batch: Array<{ index: number; dataUrl: string }> = [];
        const inFlight = new Set<Promise<void>>();

        const flushBatch = (payload: Array<{ index: number; dataUrl: string }>, uptoFrame: number) => {
          const p = fetch(`/api/export/${serverSessionId}/frames`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ frames: payload }),
          })
            .then(async (uploadRes) => {
              const uploadJson = await parseJsonResponseSafe<{ receivedFrames?: number; error?: string }>(
                uploadRes
              );
              if (!uploadRes.ok || !uploadJson || typeof uploadJson.receivedFrames !== 'number') {
                throw new Error(uploadJson?.error || 'SERVER_UNAVAILABLE');
              }
              setRenderedCount((prev) => Math.max(prev, uptoFrame));
            })
            .finally(() => {
              inFlight.delete(p);
            });
          inFlight.add(p);
        };

        for (let f = 0; f < spec.totalFrames; f++) {
          if (resolutionMode === 'full' || !scaleCanvas || !scaleCtx) {
            renderDirectToContext(outCtx, f);
          } else {
            renderDirectToContext(scaleCtx, f);
            outCtx.drawImage(scaleCanvas, 0, 0, targetW, targetH);
          }
          batch.push({ index: f, dataUrl: outCanvas.toDataURL('image/jpeg', 0.96) });

          if (batch.length === batchSize || f === spec.totalFrames - 1) {
            if (inFlight.size >= maxConcurrent) {
              await Promise.race(inFlight);
            }
            flushBatch(batch, f + 1);
            batch = [];
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        await Promise.all(inFlight);

        setStatus('muxing');
        setPhaseLabel('正在运行服务端 FFmpeg 高清混流 (H.264 High CRF16 + AAC)...');
        const finRes = await fetch(`/api/export/${serverSessionId}/finalize`, { method: 'POST' });
        const finJson = await parseJsonResponseSafe<{
          ok?: boolean;
          sizeBytes?: number;
          downloadUrl?: string;
          error?: string;
        }>(finRes);
        if (!finRes.ok || !finJson?.downloadUrl) {
          throw new Error(finJson?.error || 'SERVER_UNAVAILABLE');
        }

        setDownloadUrl(finJson.downloadUrl);
        setDownloadName(getExportFileName(trackKey, 'mp4', episodeId));
        setFileSizeMb(((finJson.sizeBytes ?? 0) / (1024 * 1024)).toFixed(2));
        setEngineBadge('服务端 FFmpeg 高清引擎 (H.264 High CRF16 + AAC)');
        setStatus('done');
        return;
      }

      // 3) Last-resort MediaRecorder fallback
      const fallbackRes = await exportClientMp4({
        totalFrames: spec.totalFrames,
        fps: spec.fps,
        width: targetW,
        height: targetH,
        trackKey,
        episode: isEpisode && activeEpisode ? activeEpisode : undefined,
        renderFrame: (f, _c, ctx2) => renderDirectToContext(ctx2, f),
        onProgress: (count) => setRenderedCount(count),
        onPhaseChange: (label) => setPhaseLabel(label),
      });
      const blobUrl = URL.createObjectURL(fallbackRes.blob);
      blobUrlRef.current = blobUrl;
      setDownloadUrl(blobUrl);
      setDownloadName(fallbackRes.filename);
      setFileSizeMb((fallbackRes.sizeBytes / (1024 * 1024)).toFixed(2));
      setEngineBadge(fallbackRes.engineLabel);
      setStatus('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导出异常');
      setStatus('error');
    }
  };

  const progressPct = Math.round((renderedCount / Math.max(1, spec.totalFrames)) * 100);

  return (
    <div
      className="fixed inset-0 z-50 bg-neutral-950/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
    >
      <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 space-y-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="export-dialog-title" className="text-lg font-bold text-neutral-900">
              导出成品 MP4（H.264 立体声成片）
            </h2>
            <p className="text-xs text-neutral-500 mt-1">
              当前成片：{projectLabel} · {spec.totalFrames} 帧 · {spec.fps} fps · {spec.bpm} BPM 立体声
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导出窗口"
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-neutral-700">输出规格</div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={status === 'rendering' || status === 'muxing'}
              onClick={() => setResolutionMode('full')}
              className={`p-3 rounded-lg border text-left transition-colors ${
                resolutionMode === 'full'
                  ? 'border-[#C8342A] bg-red-50/40'
                  : 'border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <div className="text-sm font-bold text-neutral-900 font-mono-num">
                {spec.width} × {spec.height}
              </div>
              <div className="text-xs text-neutral-500 mt-0.5">原片全高清规格 (H.264 High 10Mbps)</div>
            </button>
            <button
              type="button"
              disabled={status === 'rendering' || status === 'muxing'}
              onClick={() => setResolutionMode('fast')}
              className={`p-3 rounded-lg border text-left transition-colors ${
                resolutionMode === 'fast'
                  ? 'border-[#C8342A] bg-red-50/40'
                  : 'border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <div className="text-sm font-bold text-neutral-900 font-mono-num">
                {Math.round(spec.width / 2)} × {Math.round(spec.height / 2)}
              </div>
              <div className="text-xs text-neutral-500 mt-0.5">极速预览校验输出</div>
            </button>
          </div>
        </div>

        {status !== 'idle' && (
          <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
              <span className="font-medium text-neutral-800 truncate">
                {status === 'rendering' && (phaseLabel || `正在逐帧渲染 ${spec.totalFrames} 帧图像序列...`)}
                {status === 'muxing' && (phaseLabel || '正在进行音画混流 (H.264 + 立体声)...')}
                {status === 'done' && `成品导出完成（${fileSizeMb} MB）`}
                {status === 'error' && '导出失败'}
              </span>
              <span className="text-neutral-600 shrink-0">{progressPct}%</span>
            </div>
            <div className="w-full h-2 bg-neutral-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#C8342A] transition-all duration-150"
                style={{ width: `${status === 'muxing' || status === 'done' ? 100 : progressPct}%` }}
              />
            </div>
            {engineBadge && status === 'done' && (
              <p className="text-[11px] text-neutral-500">编码引擎：{engineBadge}</p>
            )}
            {errorMsg && <p className="text-xs text-[#C8342A]">{errorMsg}</p>}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-100">
          <button
            type="button"
            onClick={handleDownloadWav}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900 underline-offset-4 hover:underline"
          >
            <Music className="w-3.5 h-3.5" />
            <span>单独下载 {spec.bpm} BPM 音轨 (.wav)</span>
          </button>

          <div className="flex items-center gap-2">
            {downloadUrl ? (
              <a
                href={downloadUrl}
                download={downloadName}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2E8B64] hover:bg-[#257352] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>下载成片文件</span>
              </a>
            ) : (
              <button
                type="button"
                disabled={status === 'rendering' || status === 'muxing'}
                onClick={handleStartExport}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#C8342A] hover:bg-[#b02a21] disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Film className="w-4 h-4" />
                <span>
                  {status === 'rendering' || status === 'muxing' ? '正在合成 MP4...' : '开始逐帧合成 MP4'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

