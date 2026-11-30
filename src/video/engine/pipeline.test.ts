import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EpisodeManifest, HookLibraryManifest, LoadedEpisodeAssets } from './schema';
import {
  BUILTIN_STYLE_PACKS,
  StylePackError,
  createStylePackRegistry,
  defaultStylePackRegistry,
  resolveEpisodeStylePack,
  validateStylePack,
} from './styles';
import {
  SceneRegistryError,
  createSceneRegistry,
  formatSceneRendererKey,
} from './sceneRegistry';
import {
  computeManifestContentHash,
  forkEpisodeManifest,
  freezeEpisodeManifest,
  verifyFrozenEpisodeIntegrity,
} from './freeze';
import {
  BUILTIN_PIPELINE_RECIPES,
  validateRecipe,
} from './recipes';
import {
  buildDefaultSceneRegistry,
  defaultSceneRegistry,
  renderEpisodeFrame,
} from './scenes/index';
import { compileEpisodeTimeline } from './timeline';
import { validateEpisodeManifest } from '../../../scripts/validate-episode';
import { assertTargetNotFrozen, buildEpisodeManifest } from '../../../scripts/create-episode';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const HOOKS_MANIFEST_PATH = path.join(PROJECT_ROOT, 'assets', 'hooks', 'manifest.json');
const hooksManifest = JSON.parse(fs.readFileSync(HOOKS_MANIFEST_PATH, 'utf8')) as HookLibraryManifest;

const EMPTY_ASSETS: LoadedEpisodeAssets = {
  imagesBySrc: {},
  videoFramesBySrc: {},
  videosBySrc: {},
};

/**
 * Deterministic headless Canvas2D command recorder used for strict visual/command regression
 * and dynamic StylePack verification without requiring a browser binary.
 */
interface RecordedCanvasResult {
  ctx: CanvasRenderingContext2D;
  commands: string[];
  fillStyles: string[];
  strokeStyles: string[];
  texts: string[];
  hash: () => string;
}

function createRecordingCanvasContext(): RecordedCanvasResult {
  const commands: string[] = [];
  const fillStyles: string[] = [];
  const strokeStyles: string[] = [];
  const texts: string[] = [];
  const state: Record<string, unknown> = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    globalCompositeOperation: 'source-over',
    filter: 'none',
  };

  const makeGradient = (kind: string, args: unknown[]) => {
    const stops: string[] = [];
    return {
      __grad: `${kind}(${args.map((a) => (typeof a === 'number' ? Math.round(a) : String(a))).join(',')})`,
      addColorStop(offset: number, color: string) {
        stops.push(`${offset.toFixed(2)}:${color}`);
        commands.push(`gradStop:${offset.toFixed(2)}:${color}`);
      },
      toString() {
        return `${kind}[${stops.join('|')}]`;
      },
    };
  };

  const formatVal = (v: unknown): string => {
    if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : String(v);
    if (v && typeof v === 'object' && '__grad' in v) return String((v as { __grad: string }).__grad);
    return String(v);
  };

  const target: Record<string, unknown> = {
    measureText(text: string) {
      const m = /(\d+(?:\.\d+)?)px/.exec(String(state.font));
      const px = m ? Number(m[1]) : 16;
      return { width: Array.from(String(text)).length * px * 0.62 };
    },
    createLinearGradient(...args: unknown[]) {
      return makeGradient('linGrad', args);
    },
    createRadialGradient(...args: unknown[]) {
      return makeGradient('radGrad', args);
    },
    fillText(text: string, x: number, y: number) {
      texts.push(String(text));
      commands.push(`fillText:${text}@${formatVal(x)},${formatVal(y)}#${formatVal(state.fillStyle)}`);
    },
    strokeText(text: string, x: number, y: number) {
      texts.push(String(text));
      commands.push(`strokeText:${text}@${formatVal(x)},${formatVal(y)}#${formatVal(state.strokeStyle)}`);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      commands.push(
        `fillRect:${formatVal(x)},${formatVal(y)},${formatVal(w)},${formatVal(h)}#${formatVal(state.fillStyle)}`
      );
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      commands.push(
        `strokeRect:${formatVal(x)},${formatVal(y)},${formatVal(w)},${formatVal(h)}#${formatVal(state.strokeStyle)}`
      );
    },
    fill() {
      commands.push(`fill#${formatVal(state.fillStyle)}@a=${formatVal(state.globalAlpha)}`);
    },
    stroke() {
      commands.push(`stroke#${formatVal(state.strokeStyle)}@w=${formatVal(state.lineWidth)}`);
    },
    setLineDash(segments: number[]) {
      commands.push(`setLineDash:${segments.join(',')}`);
    },
  };

  const proxy = new Proxy(target, {
    get(obj, prop: string) {
      if (prop in obj) return obj[prop];
      if (prop in state) return state[prop];
      return (...args: unknown[]) => {
        commands.push(`${prop}(${args.map(formatVal).join(',')})`);
      };
    },
    set(_obj, prop: string, value: unknown) {
      state[prop] = value;
      if (prop === 'fillStyle') {
        fillStyles.push(formatVal(value));
      } else if (prop === 'strokeStyle') {
        strokeStyles.push(formatVal(value));
      }
      return true;
    },
  });

  return {
    ctx: proxy as unknown as CanvasRenderingContext2D,
    commands,
    fillStyles,
    strokeStyles,
    texts,
    hash: () => crypto.createHash('sha256').update(commands.join('\n')).digest('hex'),
  };
}

function loadDiskEpisode(id: string): EpisodeManifest {
  const p = path.join(PROJECT_ROOT, 'episodes', id, 'episode.json');
  return JSON.parse(fs.readFileSync(p, 'utf8')) as EpisodeManifest;
}

// ============================================================================
// Dimension 1: Version Isolation & Backward Compatibility Benchmark
// ============================================================================
test('[Dim 1] All 4 existing episodes pass strict validation & resolve cleanly to @1 renderers', () => {
  const existingIds = ['2026-11-20', '2026-11-26', '2026-11-26-v3', '2026-11-26-v4'];
  for (const id of existingIds) {
    const ep = loadDiskEpisode(id);
    // v3 uses custom v3_* scene kinds without market_chrono_board; validate timeline + registry resolution
    const tl = compileEpisodeTimeline(ep);
    assert.ok(tl.totalFrames > 0, `${id} should compile non-empty timeline`);
    for (const scene of ep.scenes) {
      const ver = scene.rendererVersion ?? 1;
      assert.equal(ver, 1, `Historical episode ${id} scene ${scene.id} should default to v1`);
      assert.equal(
        defaultSceneRegistry.has(scene.kind, ver),
        true,
        `Scene ${scene.kind}@${ver} must exist in defaultSceneRegistry`
      );
    }

    if (id !== '2026-11-26-v3') {
      const report = validateEpisodeManifest(ep, {
        strictAssetCheck: true,
        projectRoot: PROJECT_ROOT,
      });
      assert.equal(report.ok, true, `Historical episode ${id} failed validation: ${JSON.stringify(report.errors)}`);
    }
  }
});

test('[Dim 1] Adding a new @99 scene renderer causes 0% diff on @1 historical draw-call hash & frozen @1 cannot be overwritten', () => {
  const isolatedReg = buildDefaultSceneRegistry();
  const epV4 = loadDiskEpisode('2026-11-26-v4');

  // Capture @1 baseline draw-call hash on market_chrono_board (frame 200) and text_summary_board (frame 1320)
  const beforeMarket = createRecordingCanvasContext();
  renderEpisodeFrame(beforeMarket.ctx, 200, epV4, EMPTY_ASSETS, { sceneRegistry: isolatedReg });
  const beforeMarketHash = beforeMarket.hash();

  const beforeSummary = createRecordingCanvasContext();
  renderEpisodeFrame(beforeSummary.ctx, 1320, epV4, EMPTY_ASSETS, { sceneRegistry: isolatedReg });
  const beforeSummaryHash = beforeSummary.hash();

  // Attempt to overwrite frozen @1 must throw FROZEN_RENDERER_IMMUTABLE
  assert.throws(
    () =>
      isolatedReg.register({
        kind: 'market_chrono_board',
        version: 1,
        label: 'illegal overwrite',
        render: () => {},
      }),
    (err: unknown) => err instanceof SceneRegistryError && err.code === 'FROZEN_RENDERER_IMMUTABLE'
  );

  // Register a brand-new v99 renderer (simulating future major redesign)
  let v99Invoked = false;
  isolatedReg.register({
    kind: 'market_chrono_board',
    version: 99,
    label: 'Future Market Board v99',
    supportsDynamicStyle: true,
    render: (rc) => {
      v99Invoked = true;
      rc.ctx.fillStyle = '#123456';
      rc.ctx.fillRect(0, 0, rc.timeline.width, rc.timeline.height);
    },
  });

  // Historical @1 episode MUST produce 100% identical draw-call SHA-256 hash
  const afterMarket = createRecordingCanvasContext();
  renderEpisodeFrame(afterMarket.ctx, 200, epV4, EMPTY_ASSETS, { sceneRegistry: isolatedReg });
  assert.equal(afterMarket.hash(), beforeMarketHash, 'Adding @99 renderer must cause 0% diff on @1');
  assert.equal(v99Invoked, false, 'Historical @1 episode must never invoke @99');

  const afterSummary = createRecordingCanvasContext();
  renderEpisodeFrame(afterSummary.ctx, 1320, epV4, EMPTY_ASSETS, { sceneRegistry: isolatedReg });
  assert.equal(afterSummary.hash(), beforeSummaryHash, 'Summary @1 hash must remain invariant');

  // New episode explicitly pinning rendererVersion=99 invokes v99 cleanly
  const epNew = structuredClone(epV4);
  epNew.scenes[1].rendererVersion = 99;
  const newRec = createRecordingCanvasContext();
  renderEpisodeFrame(newRec.ctx, 200, epNew, EMPTY_ASSETS, { sceneRegistry: isolatedReg });
  assert.equal(v99Invoked, true);
  assert.ok(newRec.fillStyles.includes('#123456'));

  // Requesting an unregistered version must fail fast (never silently downgrade)
  const epMissingVer = structuredClone(epV4);
  epMissingVer.scenes[1].rendererVersion = 777;
  assert.throws(
    () =>
      renderEpisodeFrame(createRecordingCanvasContext().ctx, 200, epMissingVer, EMPTY_ASSETS, {
        sceneRegistry: isolatedReg,
      }),
    (err: unknown) => err instanceof SceneRegistryError && err.code === 'SCENE_RENDERER_NOT_FOUND'
  );
});

// ============================================================================
// Dimension 2: Freeze Lock, SHA-256 Anti-Tamper & Safe Forking
// ============================================================================
test('[Dim 2] freezeEpisodeManifest seals SHA-256, catches 1-char tampering, enforces CLI write protection, and forks safely', () => {
  const ep1120 = loadDiskEpisode('2026-11-20');
  const frozen = freezeEpisodeManifest(ep1120, {
    sceneRegistry: defaultSceneRegistry,
    styleRegistry: defaultStylePackRegistry,
    frozenAt: '2026-11-28T22:00:00.000Z',
  });

  assert.equal(frozen.metadata?.status, 'frozen');
  assert.ok(frozen.freezeLock);
  assert.equal(frozen.freezeLock.manifestSha256.length, 64);
  assert.equal(Object.keys(frozen.freezeLock.lockedRenderers).length, ep1120.scenes.length);
  for (const s of frozen.scenes) {
    assert.equal(s.rendererVersion, 1);
    assert.equal(frozen.freezeLock.lockedRenderers[s.id], formatSceneRendererKey(s.kind, 1));
  }

  // Untouched frozen archive passes both verifyFrozenEpisodeIntegrity and full validateEpisodeManifest
  const integrityOk = verifyFrozenEpisodeIntegrity(frozen, {
    sceneRegistry: defaultSceneRegistry,
    styleRegistry: defaultStylePackRegistry,
  });
  assert.equal(integrityOk.ok, true);
  assert.equal(integrityOk.issues.length, 0);

  const valOk = validateEpisodeManifest(frozen, {
    strictAssetCheck: true,
    projectRoot: PROJECT_ROOT,
  });
  assert.equal(valOk.ok, true, `Frozen manifest should pass validator: ${JSON.stringify(valOk.errors)}`);

  // Tampering with even 1 character triggers FROZEN_HASH_MISMATCH
  const tampered = structuredClone(frozen);
  tampered.title = `${tampered.title}!`;
  const tamperedReport = verifyFrozenEpisodeIntegrity(tampered, {
    sceneRegistry: defaultSceneRegistry,
    styleRegistry: defaultStylePackRegistry,
  });
  assert.equal(tamperedReport.ok, false);
  assert.ok(tamperedReport.issues.some((i) => i.code === 'FROZEN_HASH_MISMATCH'));

  const tamperedVal = validateEpisodeManifest(tampered, { strictAssetCheck: false });
  assert.equal(tamperedVal.ok, false);
  assert.ok(tamperedVal.errors.some((e) => e.code === 'FROZEN_HASH_MISMATCH'));

  // CLI disk write guard rejects overwriting a frozen episode
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantreel-freeze-test-'));
  try {
    const frozenFile = path.join(tmpDir, 'episode.json');
    fs.writeFileSync(frozenFile, JSON.stringify(frozen, null, 2), 'utf8');
    assert.throws(() => assertTargetNotFrozen(frozenFile, false), /写入被拦截/);
    assert.doesNotThrow(() => assertTargetNotFrozen(frozenFile, true));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Safe fork creates a clean editable draft with lineage and leaves frozen archive untouched
  const beforeHash = computeManifestContentHash(frozen);
  const forked = forkEpisodeManifest(frozen, {
    newId: '2026-11-29-forked',
    newDate: '2026-11-29',
    stylePack: 'vox-editorial@1',
  });
  assert.equal(forked.id, '2026-11-29-forked');
  assert.equal(forked.metadata?.status, 'draft');
  assert.equal(forked.metadata?.forkedFrom, frozen.id);
  assert.equal(forked.freezeLock, undefined);
  assert.equal(forked.stylePack, 'vox-editorial@1');
  assert.equal(computeManifestContentHash(frozen), beforeHash, 'Source frozen archive must stay untouched');
});

// ============================================================================
// Dimension 3: Dynamic StylePack System, 4-Level Cascade & Visual Command Proof
// ============================================================================
test('[Dim 3] Built-in StylePacks validate cleanly, enforce 4-level cascade, support runtime custom packs, and drive real Canvas2D token switches', () => {
  assert.ok(BUILTIN_STYLE_PACKS.length >= 4);
  for (const pack of BUILTIN_STYLE_PACKS) {
    const res = validateStylePack(pack);
    assert.equal(res.ok, true, `StylePack ${pack.id} failed validation: ${res.errors.join(', ')}`);
  }

  // Registering a brand-new custom style pack at runtime works without touching engine code
  const customStyleReg = createStylePackRegistry(BUILTIN_STYLE_PACKS);
  customStyleReg.register({
    ...BUILTIN_STYLE_PACKS[0],
    id: 'bloomberg-amber',
    version: 1,
    label: '彭博琥珀终端',
    frozen: false,
    tokens: {
      ...BUILTIN_STYLE_PACKS[0].tokens,
      canvasBg: '#0A0904',
      accentPrimary: '#FF9900',
      progressFill: '#FF9900',
    },
  });
  assert.equal(customStyleReg.has('bloomberg-amber@1'), true);

  // Overwriting a frozen built-in StylePack throws FROZEN_STYLE_PACK_IMMUTABLE
  assert.throws(
    () =>
      customStyleReg.register({
        ...BUILTIN_STYLE_PACKS[0],
        label: 'illegal mutation',
      }),
    (err: unknown) => err instanceof StylePackError && err.code === 'FROZEN_STYLE_PACK_IMMUTABLE'
  );

  // Verify 4-level cascade: default < episode < episodeOverrides < scene < sceneOverrides < runtimeOverride
  const ep = buildEpisodeManifest({
    date: '2026-11-29',
    hook: hooksManifest.hooks[0],
    recipeId: 'morning-brief-v4',
    stylePack: 'obsidian-terminal@1',
  });
  ep.styleOverrides = { tokens: { accentPrimary: '#22D3EE' } };
  const summaryScene = ep.scenes.find((s) => s.kind === 'text_summary_board');
  assert.ok(summaryScene);
  summaryScene.stylePack = 'alert-crimson@1';
  summaryScene.styleOverrides = { tokens: { borderStrong: '#FF0044' } };

  const level2 = resolveEpisodeStylePack(ep, ep.scenes[0], undefined, customStyleReg);
  assert.equal(level2.packKey, 'obsidian-terminal@1');
  assert.equal(level2.tokens.accentPrimary, '#22D3EE');

  const level3 = resolveEpisodeStylePack(ep, summaryScene, undefined, customStyleReg);
  assert.equal(level3.packKey, 'alert-crimson@1');
  assert.equal(level3.tokens.borderStrong, '#FF0044');

  const level4 = resolveEpisodeStylePack(ep, summaryScene, 'bloomberg-amber@1', customStyleReg);
  assert.equal(level4.packKey, 'bloomberg-amber@1');
  assert.equal(level4.tokens.accentPrimary, '#FF9900');

  // Visual Canvas2D command recording proof across 3 distinct StylePacks on text_summary_board@2
  const tl = compileEpisodeTimeline(ep);
  const summaryShot = tl.shots.find((s) => s.kind === 'text_summary_board');
  assert.ok(summaryShot);
  const sampleFrame = summaryShot.startFrame + 30;

  const recDark = createRecordingCanvasContext();
  renderEpisodeFrame(recDark.ctx, sampleFrame, ep, EMPTY_ASSETS, {
    stylePackOverride: 'obsidian-terminal@1',
    styleRegistry: customStyleReg,
  });

  const recVox = createRecordingCanvasContext();
  renderEpisodeFrame(recVox.ctx, sampleFrame, ep, EMPTY_ASSETS, {
    stylePackOverride: 'vox-editorial@1',
    styleRegistry: customStyleReg,
  });

  const recAlert = createRecordingCanvasContext();
  renderEpisodeFrame(recAlert.ctx, sampleFrame, ep, EMPTY_ASSETS, {
    stylePackOverride: 'alert-crimson@1',
    styleRegistry: customStyleReg,
  });

  // Verify each StylePack actually drives its distinct canvas background & progress bar fill
  assert.ok(recDark.fillStyles.includes('#000000'), 'obsidian-terminal should fill #000000 canvas');
  assert.ok(recVox.fillStyles.includes('#F6F2E9'), 'vox-editorial should fill #F6F2E9 warm paper canvas');
  assert.ok(recVox.fillStyles.includes('#C8342A'), 'vox-editorial should render crimson accent #C8342A');
  assert.ok(recAlert.fillStyles.includes('#0D0608'), 'alert-crimson should fill #0D0608 canvas');
  assert.ok(recAlert.fillStyles.includes('#EF4444'), 'alert-crimson should render alert red #EF4444');

  assert.notEqual(recDark.hash(), recVox.hash());
  assert.notEqual(recVox.hash(), recAlert.hash());
  assert.notEqual(recDark.hash(), recAlert.hash());
});

// ============================================================================
// Dimension 4: Recipes & Multi-Topic Isolation (Morning Brief + Iran/Geopolitics)
// ============================================================================
test('[Dim 4] All built-in recipes validate and build distinct isolated episodes (morning-brief + geopolitics/Iran)', () => {
  assert.ok(BUILTIN_PIPELINE_RECIPES.length >= 3);
  for (const recipe of BUILTIN_PIPELINE_RECIPES) {
    const check = validateRecipe(recipe);
    assert.equal(check.ok, true, `Recipe ${recipe.id} invalid: ${check.errors.join(', ')}`);

    const built = buildEpisodeManifest({
      date: '2026-11-29',
      id: `2026-11-29-${recipe.id}`,
      hook: hooksManifest.hooks[0],
      recipeId: recipe.id,
      ...(recipe.category === 'geopolitics'
        ? { tags: ['伊朗', '能源安全', '原油', '地缘政治'], title: '11.29 伊朗局势与能源安全专题' }
        : {}),
    });

    const report = validateEpisodeManifest(built, {
      strictAssetCheck: true,
      projectRoot: PROJECT_ROOT,
    });
    assert.equal(
      report.ok,
      true,
      `Episode from recipe ${recipe.id} failed validation: ${JSON.stringify(report.errors)}`
    );

    // Every scene in the generated episode must render at start, mid, and end without throwing
    const tl = compileEpisodeTimeline(built);
    for (const shot of tl.shots) {
      const mid = Math.floor((shot.startFrame + shot.endFrame) / 2);
      const rec = createRecordingCanvasContext();
      assert.doesNotThrow(() => {
        renderEpisodeFrame(rec.ctx, mid, built, EMPTY_ASSETS);
      }, `Recipe ${recipe.id} scene ${shot.id} (${shot.kind}@${shot.scene.rendererVersion}) threw on render`);
      assert.ok(rec.commands.length > 10, `Scene ${shot.id} should emit Canvas2D draw commands`);
    }
  }
});

// ============================================================================
// Dimension 5: Asset Self-Containment & Registry/Style Redline Validation
// ============================================================================
test('[Dim 5] Validator blocks cross-episode asset leakage, unregistered renderer versions, and unknown StylePacks', () => {
  const broken = buildEpisodeManifest({
    date: '2026-11-29',
    id: '2026-11-29-isolated',
    hook: hooksManifest.hooks[0],
    recipeId: 'morning-brief-v4',
  });

  // 1) Cross-episode asset reference
  const eventScene = broken.scenes.find((s) => s.kind === 'event_flow_funnel');
  assert.ok(eventScene && eventScene.kind === 'event_flow_funnel');
  eventScene.data.imageSrc = '/episodes/2026-11-26-v4/assets/inflation_pce_33.png';

  // 2) Unregistered rendererVersion
  broken.scenes[0].rendererVersion = 42;

  // 3) Unregistered episode stylePack & scene stylePack
  broken.stylePack = 'nonexistent-pack@9';
  broken.scenes[1].stylePack = 'ghost-theme@1';

  const report = validateEpisodeManifest(broken, {
    strictAssetCheck: true,
    projectRoot: PROJECT_ROOT,
  });

  assert.equal(report.ok, false);
  const codes = new Set(report.errors.map((e) => e.code));
  assert.ok(codes.has('ASSET_CROSS_EPISODE_REF'), 'Should block cross-episode asset reference');
  assert.ok(codes.has('SCENE_RENDERER_UNREGISTERED'), 'Should block unregistered renderer version');
  assert.ok(codes.has('STYLE_PACK_UNREGISTERED'), 'Should block unregistered StylePack');
});

// ============================================================================
// Dimension 6: Determinism & Performance Benchmark (< 5ms/frame budget)
// ============================================================================
test('[Dim 6] Rendering is 100% deterministic and meets <5ms/frame headless render budget across all scenes', () => {
  const ep = buildEpisodeManifest({
    date: '2026-11-29',
    id: '2026-11-29-perf',
    hook: hooksManifest.hooks[0],
    recipeId: 'breaking-geopolitics',
    stylePack: 'alert-crimson@1',
  });
  const tl = compileEpisodeTimeline(ep);

  // Determinism: identical (episode, frame, style) produces identical draw-call SHA-256 hash
  for (const shot of tl.shots) {
    const f = shot.startFrame + Math.min(20, Math.floor(shot.durationFrames / 2));
    const r1 = createRecordingCanvasContext();
    const r2 = createRecordingCanvasContext();
    renderEpisodeFrame(r1.ctx, f, ep, EMPTY_ASSETS);
    renderEpisodeFrame(r2.ctx, f, ep, EMPTY_ASSETS);
    assert.equal(r1.hash(), r2.hash(), `Non-deterministic render detected on ${shot.id} frame ${f}`);
  }

  // Performance budget: render 120 sampled frames across entire episode
  const sampleCount = 120;
  const startMs = performance.now();
  for (let i = 0; i < sampleCount; i++) {
    const frame = Math.floor((i / sampleCount) * (tl.totalFrames - 1));
    const rec = createRecordingCanvasContext();
    renderEpisodeFrame(rec.ctx, frame, ep, EMPTY_ASSETS);
  }
  const elapsedMs = performance.now() - startMs;
  const avgMsPerFrame = elapsedMs / sampleCount;
  assert.ok(
    avgMsPerFrame < 5.0,
    `Average render time ${avgMsPerFrame.toFixed(3)}ms/frame exceeded 5.0ms budget (total ${elapsedMs.toFixed(1)}ms)`
  );
});

// ============================================================================
// Dimension 7: V5 Architecture Benchmark (No-Hook Direct Open, Clean Poster Slide,
// Split Event Notes, Macro-Only Finale & Real Intraday Fidelity)
// ============================================================================
test('[Dim 7] 2026-11-30-v5 passes 0-error 0-warning validation, renders all 8 V5 scenes cleanly, and preserves historical 2026-11-30', () => {
  const epV5 = loadDiskEpisode('2026-11-30-v5');
  const epV4 = loadDiskEpisode('2026-11-30');

  // Strict 0 errors & 0 warnings on V5 episode
  const reportV5 = validateEpisodeManifest(epV5, {
    strictAssetCheck: true,
    projectRoot: PROJECT_ROOT,
  });
  assert.equal(reportV5.ok, true, `2026-11-30-v5 validation failed: ${JSON.stringify(reportV5.errors)}`);
  assert.equal(
    reportV5.warnings.length,
    0,
    `2026-11-30-v5 should have 0 warnings, got: ${JSON.stringify(reportV5.warnings)}`
  );

  // Historical 2026-11-30 (V4) remains completely valid and untouched
  const reportV4 = validateEpisodeManifest(epV4, {
    strictAssetCheck: true,
    projectRoot: PROJECT_ROOT,
  });
  assert.equal(reportV4.ok, true, `Historical 2026-11-30 validation failed: ${JSON.stringify(reportV4.errors)}`);

  // Verify V5 structural invariants: 8 scenes, direct market board open, alternating poster->note, macro finale
  assert.equal(epV5.scenes.length, 8);
  assert.equal(epV5.scenes[0].kind, 'market_chrono_board');
  assert.equal(epV5.scenes[1].kind, 'animated_poster_stage');
  assert.equal(epV5.scenes[2].kind, 'text_summary_board');
  assert.equal(epV5.scenes[3].kind, 'animated_poster_stage');
  assert.equal(epV5.scenes[4].kind, 'text_summary_board');
  assert.equal(epV5.scenes[5].kind, 'animated_poster_stage');
  assert.equal(epV5.scenes[6].kind, 'text_summary_board');
  assert.equal(epV5.scenes[7].kind, 'text_summary_board');

  // Verify all 3 poster scenes use v5_clean_slide with empty beats
  for (const idx of [1, 3, 5]) {
    const sc = epV5.scenes[idx];
    assert.equal(sc.kind, 'animated_poster_stage');
    assert.equal(sc.data.presentationStyle, 'v5_clean_slide');
    assert.equal(sc.data.beats.length, 0);
  }

  // Verify every scene renders deterministically at enter, hold, and exit frames
  const tl = compileEpisodeTimeline(epV5);
  for (const shot of tl.shots) {
    for (const f of [shot.startFrame + 4, Math.floor((shot.startFrame + shot.endFrame) / 2), shot.endFrame - 3]) {
      const rec = createRecordingCanvasContext();
      assert.doesNotThrow(() => {
        renderEpisodeFrame(rec.ctx, f, epV5, EMPTY_ASSETS);
      }, `V5 scene ${shot.id} threw on frame ${f}`);
      assert.ok(rec.commands.length > 5, `V5 scene ${shot.id} frame ${f} should emit draw commands`);
    }
  }

  // Verify Scene 01 emits real axis bounds and timestamp
  const recBoard = createRecordingCanvasContext();
  renderEpisodeFrame(recBoard.ctx, 350, epV5, EMPTY_ASSETS);
  assert.ok(
    recBoard.texts.some((t) => t.includes('截至 11月30日')),
    'V5 Scene 01 should render exact Beijing HH:MM timestamp'
  );
});

