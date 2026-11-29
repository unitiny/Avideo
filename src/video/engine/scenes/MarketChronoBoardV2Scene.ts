import { clamp } from '../../timeline';
import type { MarketBoardSceneData } from '../schema';
import { renderMarketChronoBoardScene } from './MarketChronoBoardScene';
import { drawStyleBackdrop, roundRect, type SceneRenderContext } from './primitives';

/**
 * Scene: market_chrono_board@2 (Dynamic StylePack-aware renderer)
 * Preserves the proven market board layout and timing while adapting canvas mode,
 * styled backdrop, themed frame accents, and progress chrome dynamically from rc.style.
 * Historical episodes pinned to @1 remain completely untouched.
 */
export function renderMarketChronoBoardV2Scene(
  rc: SceneRenderContext,
  data: MarketBoardSceneData
): void {
  const { ctx, frame, timeline, style } = rc;
  const { width, height, totalFrames } = timeline;
  const { tokens, layout } = style;

  // Adapt light/dark mode dynamically from StylePack without mutating the source episode data
  const styledData: MarketBoardSceneData = {
    ...data,
    theme: tokens.mode,
    safeInset: data.safeInset ?? layout.safeInset.left >= 30,
  };

  // Delegate core market data cards & charts to the proven renderer
  renderMarketChronoBoardScene(rc, styledData);

  // Overlay subtle non-destructive StylePack tinting & brand frame accents when non-default backdrop is active
  ctx.save();
  if (tokens.backdropStyle === 'paper_grain') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = tokens.canvasBg;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  } else if (tokens.backdropStyle === 'crimson_radar') {
    // Crimson alert atmospheric edge vignette + radar scan accent
    const edgeGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * 0.25,
      width * 0.5,
      height * 0.5,
      height * 0.62
    );
    edgeGrad.addColorStop(0, 'rgba(239, 68, 68, 0)');
    edgeGrad.addColorStop(1, 'rgba(127, 29, 29, 0.26)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, width, height);
  } else if (tokens.backdropStyle === 'radial_glow') {
    drawStyleBackdrop(ctx, 0, 0, style); // no-op safety reference
  }

  // StylePack accent frame hairline & top progress bar
  const padL = Math.max(12, Math.round(layout.safeInset.left * 0.45));
  const padT = Math.max(18, Math.round(layout.safeInset.top * 0.45));
  ctx.strokeStyle = tokens.borderStrong;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.42;
  roundRect(ctx, padL, padT, width - padL * 2, height - padT * 2 - 20, tokens.cardRadius);
  ctx.stroke();

  // Dynamic progress bar aligned to StylePack progress tokens
  ctx.globalAlpha = 1;
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = tokens.progressBg;
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = tokens.progressFill;
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
  ctx.restore();
}
