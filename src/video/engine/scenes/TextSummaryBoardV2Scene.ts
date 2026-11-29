import { clamp, lerp } from '../../timeline';
import type { TextSummaryBoardData } from '../schema';
import {
  computeStyleMotionProgress,
  drawStyleBackdrop,
  roundRect,
  wrapLines,
  type SceneRenderContext,
} from './primitives';

interface StyledSegment {
  text: string;
  color: string;
  bold: boolean;
  extraBold?: boolean;
}

function splitAnomalySegments(
  wrappedLines: string[],
  prefixLen: number,
  prefixColor: string,
  bodyColor: string,
  upColor: string,
  downColor: string,
  bodyBold: boolean,
  highlightAnomalies: boolean,
  thresholdPct: number
): StyledSegment[][] {
  let consumed = 0;
  return wrappedLines.map((line) => {
    const lineLen = line.length;
    const rawSegs: StyledSegment[] = [];
    if (consumed < prefixLen) {
      const takePrefix = Math.min(prefixLen - consumed, lineLen);
      if (takePrefix > 0) {
        rawSegs.push({ text: line.slice(0, takePrefix), color: prefixColor, bold: true });
      }
      if (takePrefix < lineLen) {
        rawSegs.push({ text: line.slice(takePrefix), color: bodyColor, bold: bodyBold });
      }
    } else {
      rawSegs.push({ text: line, color: bodyColor, bold: bodyBold });
    }
    consumed += lineLen;

    if (!highlightAnomalies) return rawSegs;

    const out: StyledSegment[] = [];
    const pctRe = /([+-]?\d+(?:\.\d+)?%)/g;
    for (const seg of rawSegs) {
      if (seg.color === prefixColor && seg.bold && seg.text.endsWith('：')) {
        out.push(seg);
        continue;
      }
      let last = 0;
      let m: RegExpExecArray | null;
      pctRe.lastIndex = 0;
      while ((m = pctRe.exec(seg.text)) !== null) {
        const numVal = parseFloat(m[1].replace('%', ''));
        if (Number.isFinite(numVal) && Math.abs(numVal) >= thresholdPct) {
          if (m.index > last) {
            out.push({ ...seg, text: seg.text.slice(last, m.index) });
          }
          out.push({
            text: m[1],
            color: numVal >= 0 ? upColor : downColor,
            bold: true,
            extraBold: true,
          });
          last = m.index + m[1].length;
        }
      }
      if (last < seg.text.length) {
        out.push({ ...seg, text: seg.text.slice(last) });
      }
    }
    return out;
  });
}

/**
 * Scene: text_summary_board@2 (Dynamic StylePack-driven renderer)
 * Consumes rc.style.tokens, rc.style.motion, and rc.style.layout directly so any StylePack
 * (obsidian-terminal / vox-editorial / alert-crimson / clean-white-card / custom) works seamlessly
 * without modifying @1 historical archives.
 */
export function renderTextSummaryBoardV2Scene(
  rc: SceneRenderContext,
  data: TextSummaryBoardData
): void {
  const { ctx, frame, localFrame: localF, timeline, style } = rc;
  const { width, height, totalFrames } = timeline;
  const { tokens, layout } = style;

  // 1) Dynamic styled backdrop
  drawStyleBackdrop(ctx, width, height, style);

  // 2) Motion-grammar driven slide/fade entrance
  const motion = computeStyleMotionProgress(localF, 0, style);
  const slideX =
    style.motion.enterStyle === 'snap_cut'
      ? Math.round(lerp(width * 0.25, 0, motion.eased))
      : Math.round(lerp(width * 0.65, 0, motion.eased));

  const padX = Math.max(24, layout.safeInset.left);
  const padRight = Math.max(24, layout.safeInset.right);
  const fullW = width - padX - padRight;
  const topY = Math.max(44, layout.safeInset.top);
  const bottomY = height - Math.max(80, layout.safeInset.bottom);
  const availableH = Math.max(400, bottomY - topY);
  const threshold = data.anomalyThresholdPct ?? 2.5;

  ctx.save();
  ctx.globalAlpha = clamp(motion.alpha, 0.12, 1);
  ctx.translate(slideX, Math.round(motion.offsetY * 0.35));

  // Optional header masthead strip driven by StylePack layout preset
  let cursorY = topY;
  if (data.title && layout.headerStyle !== 'none') {
    ctx.fillStyle = tokens.surfaceCard;
    roundRect(ctx, padX, cursorY, fullW, 88, tokens.cardRadius);
    ctx.fill();
    ctx.strokeStyle = tokens.borderSubtle;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = tokens.accentPrimary;
    roundRect(ctx, padX, cursorY + 14, 7, 60, 4);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `900 36px ${tokens.fontDisplay}`;
    ctx.fillStyle = tokens.textPrimary;
    ctx.fillText(data.title, padX + 24, cursorY + 36, fullW - 44);

    if (data.subtitleCue || style.label) {
      ctx.font = `700 20px ${tokens.fontMono}, ${tokens.fontBody}`;
      ctx.fillStyle = tokens.accentSecondary;
      ctx.fillText(
        data.subtitleCue ?? `${style.label} · ${style.packKey}`,
        padX + 24,
        cursorY + 68,
        fullW - 44
      );
    }
    cursorY += 108;
  }

  // Render each summary section inside styled elevated cards
  const sections = data.sections ?? [];
  const sectionCount = Math.max(1, sections.length);
  const remainingH = Math.max(300, bottomY - cursorY);
  const densityScale = layout.density === 'compact' ? 0.92 : layout.density === 'spacious' ? 1.06 : 1.0;
  const bodyFS = Math.max(22, Math.min(34, Math.round((remainingH / (sectionCount * 7.8)) * densityScale)));
  const lineH = Math.round(bodyFS * 1.42);
  const titleFS = bodyFS + 5;
  const sectionGap = layout.density === 'compact' ? 16 : 22;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    const secTop = cursorY;
    const innerPad = 22;
    const contentW = fullW - innerPad * 2;
    const accent = tokens.mode === 'light' ? tokens.accentPrimary : sec.accentColor || tokens.accentPrimary;

    // Pre-measure section lines so we can draw the styled card container cleanly
    const renderedBlocks: Array<{ kind: 'row' | 'bullet' | 'analysis'; lines: StyledSegment[][] }> = [];
    for (const row of sec.rows ?? []) {
      const prefix = `${row.label}：`;
      ctx.font = `700 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, `${prefix}${row.text}`, contentW);
      renderedBlocks.push({
        kind: 'row',
        lines: splitAnomalySegments(
          wrapped,
          prefix.length,
          tokens.accentGold,
          tokens.textPrimary,
          tokens.marketUp,
          tokens.marketDown,
          false,
          Boolean(row.highlightAnomalies),
          threshold
        ),
      });
    }
    for (const b of sec.bullets ?? []) {
      ctx.font = `700 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, b.text, contentW - 26);
      renderedBlocks.push({
        kind: 'bullet',
        lines: splitAnomalySegments(
          wrapped,
          0,
          tokens.accentGold,
          tokens.textPrimary,
          tokens.marketUp,
          tokens.marketDown,
          false,
          false,
          threshold
        ),
      });
    }
    if (sec.analysis) {
      const prefix = `${sec.analysis.label}：`;
      ctx.font = `800 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, `${prefix}${sec.analysis.text}`, contentW - 22);
      renderedBlocks.push({
        kind: 'analysis',
        lines: splitAnomalySegments(
          wrapped,
          prefix.length,
          tokens.accentPrimary,
          tokens.textSecondary,
          tokens.marketUp,
          tokens.marketDown,
          true,
          false,
          threshold
        ),
      });
    }

    const totalLines = renderedBlocks.reduce((acc, blk) => acc + blk.lines.length, 0);
    const blockH = Math.min(
      Math.max(120, 56 + totalLines * lineH + renderedBlocks.length * 10 + 18),
      Math.max(140, availableH / sectionCount)
    );

    // Card surface + border from StylePack
    ctx.fillStyle = tokens.surfaceCard;
    roundRect(ctx, padX, secTop, fullW, blockH, tokens.cardRadius);
    ctx.fill();
    ctx.strokeStyle = tokens.borderSubtle;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Accent strip
    ctx.fillStyle = accent;
    roundRect(ctx, padX, secTop + 16, 6, Math.max(24, blockH - 32), 3);
    ctx.fill();

    // Section title
    ctx.font = `900 ${titleFS}px ${tokens.fontDisplay}`;
    ctx.fillStyle = accent;
    ctx.fillText(sec.title, padX + innerPad, secTop + 16, contentW);

    let itemY = secTop + 16 + titleFS + 12;
    for (const blk of renderedBlocks) {
      if (itemY + lineH > secTop + blockH - 8) break;
      if (blk.kind === 'bullet') {
        ctx.fillStyle = tokens.accentPrimary;
        ctx.beginPath();
        ctx.arc(padX + innerPad + 8, itemY + lineH * 0.42, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (blk.kind === 'analysis') {
        ctx.fillStyle = tokens.surfaceElevated;
        roundRect(ctx, padX + innerPad, itemY - 4, contentW, blk.lines.length * lineH + 8, 8);
        ctx.fill();
      }

      for (const segs of blk.lines) {
        if (itemY + lineH > secTop + blockH - 6) break;
        let curX = padX + innerPad + (blk.kind === 'bullet' ? 22 : blk.kind === 'analysis' ? 12 : 0);
        for (const seg of segs) {
          ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${bodyFS}px ${tokens.fontBody}`;
          ctx.fillStyle = seg.color;
          ctx.fillText(seg.text, curX, itemY);
          const segW = ctx.measureText(seg.text).width;
          if (seg.extraBold) {
            ctx.fillStyle = seg.color;
            ctx.fillRect(curX, itemY + bodyFS + 3, segW, 3);
          }
          curX += segW;
        }
        itemY += lineH;
      }
      itemY += 8;
    }

    cursorY = secTop + blockH + sectionGap;
    if (cursorY >= bottomY) break;
  }

  ctx.restore();

  // Dynamic progress bar driven by StylePack tokens
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = tokens.progressBg;
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = tokens.progressFill;
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
}
