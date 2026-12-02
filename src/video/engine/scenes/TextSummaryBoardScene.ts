import { clamp, easeOutCubic, lerp } from '../../timeline';
import type { TextSummaryBoardData } from '../schema';
import {
  FONT,
  roundRect,
  wrapLines,
  type SceneRenderContext,
} from './primitives';

interface LayoutLineSegment {
  text: string;
  color: string;
  bold: boolean;
  extraBold?: boolean;
}

interface MeasuredSection {
  title: string;
  titleColor: string;
  items: Array<{
    kind: 'row' | 'bullet' | 'analysis';
    lines: LayoutLineSegment[][];
    yOffset: number;
    height: number;
  }>;
  totalH: number;
}

interface SingleSheetLayout {
  bodyFS: number;
  titleFS: number;
  lineH: number;
  padX: number;
  startY: number;
  headerBlockH: number;
  sectionGap: number;
  sections: Array<MeasuredSection & { y: number }>;
}

/** Cache the pre-rendered static pure-black summary sheet per data object for fast, zero-jitter slide-in */
const sheetCanvasCache = new WeakMap<TextSummaryBoardData, HTMLCanvasElement>();

const KINSOKU_NO_START = new Set([
  '，',
  '。',
  '；',
  '：',
  '、',
  '！',
  '？',
  '）',
  '》',
  '」',
  '】',
  '”',
  '’',
  ',',
  '.',
  ';',
  ':',
  '!',
  '?',
  ')',
]);

/**
 * Chinese typesetting kinsoku wrap: prevents punctuation marks (。，；：！？)
 * from ever starting a new line or appearing alone as an orphan line.
 */
function wrapLinesKinsoku(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const rawLines = wrapLines(ctx, text, maxWidth);
  if (rawLines.length <= 1) return rawLines;
  const out = [...rawLines];
  for (let i = 1; i < out.length; i++) {
    while (out[i].length > 0 && KINSOKU_NO_START.has(out[i][0])) {
      const ch = out[i][0];
      // If appending punctuation to previous line fits within a tiny optical overhang (1.035x), pull it up
      if (ctx.measureText(out[i - 1] + ch).width <= maxWidth * 1.035) {
        out[i - 1] += ch;
        out[i] = out[i].slice(1);
      } else if (out[i - 1].length > 2) {
        // Otherwise pull the last character of the previous line down to accompany the punctuation
        const moved = out[i - 1][out[i - 1].length - 1];
        out[i - 1] = out[i - 1].slice(0, -1);
        out[i] = moved + out[i];
        break;
      } else {
        break;
      }
    }
  }
  return out.filter((l) => l.length > 0);
}

function splitPrefixedWrappedLines(
  wrappedLines: string[],
  prefixLen: number,
  prefixColor: string,
  bodyColor: string,
  bodyBold = false,
  highlightAnomalies = false,
  anomalyThresholdPct = 2.5
): LayoutLineSegment[][] {
  let consumed = 0;
  return wrappedLines.map((line) => {
    const lineLen = line.length;
    const rawSegs: LayoutLineSegment[] = [];
    if (consumed < prefixLen) {
      const prefixRemaining = prefixLen - consumed;
      const takePrefix = Math.min(prefixRemaining, lineLen);
      if (takePrefix > 0) {
        rawSegs.push({
          text: line.slice(0, takePrefix),
          color: prefixColor,
          bold: true,
        });
      }
      if (takePrefix < lineLen) {
        rawSegs.push({
          text: line.slice(takePrefix),
          color: bodyColor,
          bold: bodyBold,
        });
      }
    } else {
      rawSegs.push({
        text: line,
        color: bodyColor,
        bold: bodyBold,
      });
    }
    consumed += lineLen;

    if (!highlightAnomalies) {
      return rawSegs;
    }

    // Highlight & extra-bold any abnormal index percentage move (|pct| >= threshold)
    const out: LayoutLineSegment[] = [];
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
        if (Number.isFinite(numVal) && Math.abs(numVal) >= anomalyThresholdPct) {
          if (m.index > last) {
            out.push({ ...seg, text: seg.text.slice(last, m.index) });
          }
          out.push({
            text: m[1],
            color: numVal >= 0 ? '#F87171' : '#34D399',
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

function measureSingleSheetLayout(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  data: TextSummaryBoardData
): SingleSheetLayout {
  const isMinimalWhiteGold = data.minimalStyle === 'white_gold';
  const padX = data.safeMarginX ?? (isMinimalWhiteGold ? 82 : 34);
  const fullW = width - padX * 2;
  const hasNoteHeader = Boolean(data.noteHeader);
  const headerBlockH = hasNoteHeader
    ? isMinimalWhiteGold
      ? 106
      : data.noteHeader?.subtitle
        ? 162
        : 128
    : 0;
  const safeTop = hasNoteHeader
    ? (isMinimalWhiteGold ? 74 : 46) + headerBlockH
    : isMinimalWhiteGold
      ? 80
      : 58;
  // Utilize generous lower viewport while keeping clean bottom breathing margin
  const safeBottom = height - (isMinimalWhiteGold ? 132 : 112);
  const availableH = safeBottom - safeTop;
  const threshold = data.anomalyThresholdPct ?? 2.5;
  const maxBodyFS = isMinimalWhiteGold ? 48 : 39;
  const minBodyFS = isMinimalWhiteGold ? 28 : 24;

  // Maximize legible font size & generous line spacing
  for (let bodyFS = maxBodyFS; bodyFS >= minBodyFS; bodyFS--) {
    const lineH = Math.round(bodyFS * (isMinimalWhiteGold ? 1.5 : 1.46));
    const titleFS = bodyFS + (isMinimalWhiteGold ? 7 : 6);
    const titleH = titleFS + (isMinimalWhiteGold ? 22 : 16);
    const baseItemGap = isMinimalWhiteGold ? 18 : 13;
    const baseSectionGap = isMinimalWhiteGold ? 40 : 28;

    const measuredRaw: Array<{
      title: string;
      titleColor: string;
      items: Array<{
        kind: 'row' | 'bullet' | 'analysis';
        lines: LayoutLineSegment[][];
        height: number;
      }>;
      gapCount: number;
      extraPad: number;
      baseContentH: number;
    }> = [];

    let minRequiredH = 0;

    data.sections.forEach((sec, secIdx) => {
      const rightReserve = hasNoteHeader || isMinimalWhiteGold || secIdx === 0 ? 0 : 28;
      const maxTextW = fullW - rightReserve;
      let contentOnlyH = titleH;
      let gapCount = 0;
      let extraPad = 0;
      const items: Array<{
        kind: 'row' | 'bullet' | 'analysis';
        lines: LayoutLineSegment[][];
        height: number;
      }> = [];

      if (sec.rows && sec.rows.length > 0) {
        ctx.font = `700 ${bodyFS}px ${FONT}`;
        for (const r of sec.rows) {
          const prefix = `${r.label}：`;
          const fullText = `${prefix}${r.text}`;
          const lines = hasNoteHeader || isMinimalWhiteGold
            ? wrapLinesKinsoku(ctx, fullText, maxTextW)
            : wrapLines(ctx, fullText, maxTextW);
          let prefixCol: string;
          let bodyCol: string;
          let bodyBold: boolean;
          if (isMinimalWhiteGold) {
            // Strictly White + Yellow ONLY (zero blue/red/green noise)
            const isGold = r.tone === 'gold' || r.tone === 'warn';
            prefixCol = '#FACC15';
            bodyCol = isGold ? '#FEF08A' : '#FFFFFF';
            bodyBold = isGold;
          } else if (hasNoteHeader) {
            if (r.tone === 'gold') {
              prefixCol = '#FACC15';
              bodyCol = '#FEF08A';
              bodyBold = true;
            } else if (r.tone === 'warn') {
              prefixCol = '#F87171';
              bodyCol = '#FECACA';
              bodyBold = true;
            } else if (r.tone === 'good') {
              prefixCol = '#34D399';
              bodyCol = '#D1FAE5';
              bodyBold = true;
            } else if (r.tone === 'cyan') {
              prefixCol = '#38BDF8';
              bodyCol = '#FFFFFF';
              bodyBold = false;
            } else {
              prefixCol = '#CBD5E1';
              bodyCol = '#FFFFFF';
              bodyBold = false;
            }
          } else {
            const isFocus = r.tone === 'gold' || r.tone === 'warn';
            prefixCol = isFocus ? '#FDE047' : '#CBD5E1';
            bodyCol = isFocus ? '#FEF9C3' : '#FFFFFF';
            bodyBold = isFocus;
          }
          const segLines = splitPrefixedWrappedLines(
            lines,
            prefix.length,
            prefixCol,
            bodyCol,
            bodyBold,
            isMinimalWhiteGold ? false : Boolean(r.highlightAnomalies),
            threshold
          );
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: 'row', lines: segLines, height: h });
          contentOnlyH += h;
          gapCount++;
        }
      }

      if (sec.bullets && sec.bullets.length > 0) {
        const bulletIndent = isMinimalWhiteGold ? 30 : 26;
        ctx.font = `700 ${bodyFS}px ${FONT}`;
        for (const b of sec.bullets) {
          const lines = hasNoteHeader || isMinimalWhiteGold
            ? wrapLinesKinsoku(ctx, b.text, maxTextW - bulletIndent)
            : wrapLines(ctx, b.text, maxTextW - bulletIndent);
          const bulletCol = isMinimalWhiteGold
            ? b.tone === 'gold'
              ? '#FEF08A'
              : '#FFFFFF'
            : hasNoteHeader
              ? b.tone === 'gold'
                ? '#FEF08A'
                : b.tone === 'warn'
                  ? '#FECACA'
                  : b.tone === 'good'
                    ? '#D1FAE5'
                    : '#FFFFFF'
              : '#FFFFFF';
          const segLines = lines.map((l) => [
            {
              text: l,
              color: bulletCol,
              bold: isMinimalWhiteGold
                ? b.tone === 'gold'
                : hasNoteHeader && (b.tone === 'gold' || b.tone === 'warn' || b.tone === 'good'),
            },
          ]);
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: 'bullet', lines: segLines, height: h });
          contentOnlyH += h;
          gapCount++;
        }
      }

      if (sec.analysis) {
        if (isMinimalWhiteGold) {
          // Clean plain-white multi-paragraph layout: NO yellow box, NO yellow text tint, NO left yellow bar
          const paragraphs = sec.analysis.text
            .split('\n')
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
          ctx.font = `700 ${bodyFS}px ${FONT}`;
          paragraphs.forEach((para, pIdx) => {
            const fullText = pIdx === 0 && sec.analysis?.label ? `${sec.analysis.label}：${para}` : para;
            const lines = wrapLinesKinsoku(ctx, fullText, maxTextW);
            const segLines = lines.map((l) => [
              {
                text: l,
                color: '#FFFFFF',
                bold: false,
              },
            ]);
            const h = Math.max(1, lines.length) * lineH;
            items.push({ kind: 'analysis', lines: segLines, height: h });
            contentOnlyH += h;
            gapCount++;
          });
        } else {
          const prefix = sec.analysis.label ? `${sec.analysis.label}：` : '';
          const fullText = `${prefix}${sec.analysis.text}`;
          ctx.font = `800 ${bodyFS}px ${FONT}`;
          const lines = hasNoteHeader
            ? wrapLinesKinsoku(ctx, fullText, maxTextW - 22)
            : wrapLines(ctx, fullText, maxTextW - 18);
          const segLines = splitPrefixedWrappedLines(
            lines,
            prefix.length,
            '#FACC15',
            '#FEF08A',
            true
          );
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: 'analysis', lines: segLines, height: h });
          contentOnlyH += h;
          extraPad += 6;
          gapCount++;
        }
      }

      const effectiveGaps = Math.max(0, gapCount - 1);
      const secBaseH = contentOnlyH + extraPad + effectiveGaps * baseItemGap;
      measuredRaw.push({
        title: isMinimalWhiteGold ? sec.title : `${sec.title}：`,
        titleColor: isMinimalWhiteGold
          ? '#FACC15'
          : hasNoteHeader && sec.accentColor
            ? sec.accentColor
            : '#FACC15',
        items,
        gapCount: effectiveGaps,
        extraPad,
        baseContentH: secBaseH,
      });
      minRequiredH += secBaseH + (secIdx < data.sections.length - 1 ? baseSectionGap : 0);
    });

    if (minRequiredH <= availableH || bodyFS === minBodyFS) {
      // Generously distribute remaining vertical room across itemGap and sectionGap so bottom space is utilized cleanly
      const spare = Math.max(0, availableH - minRequiredH);
      const totalItemGaps = measuredRaw.reduce((acc, s) => acc + s.gapCount, 0);
      const numSecGaps = Math.max(1, measuredRaw.length - 1);

      const bonusPerItem =
        totalItemGaps > 0 ? Math.min(8, Math.floor((spare * 0.55) / totalItemGaps)) : 0;
      const usedByItems = bonusPerItem * totalItemGaps;
      const remainingForSections = Math.max(0, spare - usedByItems);
      const bonusPerSec = Math.min(34, Math.floor((remainingForSections * 0.72) / numSecGaps));
      const usedBySecs = bonusPerSec * numSecGaps;
      const topOffset = Math.min(36, Math.floor((spare - usedByItems - usedBySecs) * 0.45));

      const finalItemGap = baseItemGap + bonusPerItem;
      const finalSecGap = baseSectionGap + bonusPerSec;

      let cursorY = safeTop + topOffset;
      const positioned: Array<MeasuredSection & { y: number }> = measuredRaw.map((raw) => {
        let itemY = titleH;
        const laidOutItems = raw.items.map((it) => {
          const pad = it.kind === 'analysis' && !isMinimalWhiteGold ? 6 : 0;
          const yOffset = itemY + pad;
          itemY += it.height + pad + finalItemGap;
          return {
            kind: it.kind,
            lines: it.lines,
            yOffset,
            height: it.height,
          };
        });
        const totalH = Math.max(titleH, itemY - finalItemGap);
        const outSec = {
          title: raw.title,
          titleColor: raw.titleColor,
          items: laidOutItems,
          totalH,
          y: cursorY,
        };
        cursorY += totalH + finalSecGap;
        return outSec;
      });

      return {
        bodyFS,
        titleFS,
        lineH,
        padX,
        startY: safeTop + topOffset,
        headerBlockH,
        sectionGap: finalSecGap,
        sections: positioned,
      };
    }
  }

  return {
    bodyFS: 30,
    titleFS: 36,
    lineH: 44,
    padX: 34,
    startY: 58,
    headerBlockH: 0,
    sectionGap: 28,
    sections: [],
  };
}

function drawStaticSummarySheet(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  data: TextSummaryBoardData
): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  const plan = measureSingleSheetLayout(ctx, width, height, data);
  const fullW = width - plan.padX * 2;
  const hasNoteHeader = Boolean(data.noteHeader);
  const isMinimalWhiteGold = data.minimalStyle === 'white_gold';

  // Optional V5 crisp pure-black editorial masthead for split event notes & macro finale
  if (data.noteHeader) {
    const nh = data.noteHeader;
    if (isMinimalWhiteGold) {
      // Ultra-clean monochrome + gold masthead: bold large title + thin gold rule, zero pill clutter
      const topY = 74;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `900 54px ${FONT}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(nh.title, plan.padX, topY, fullW);

      const lineY = topY + 78;
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(plan.padX, lineY, 120, 4);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(plan.padX + 128, lineY + 1.5, Math.max(0, fullW - 128), 1.5);
    } else {
      const accent = nh.accentColor || '#FACC15';
      const topY = 44;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 22px ${FONT}`;
      const tagW = Math.min(fullW, ctx.measureText(nh.tag).width + 32);
      ctx.fillStyle = `${accent}24`;
      roundRect(ctx, plan.padX, topY, tagW, 36, 8);
      ctx.fill();
      ctx.strokeStyle = `${accent}88`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillText(nh.tag, plan.padX + 16, topY + 19);

      ctx.textBaseline = 'top';
      ctx.font = `900 46px ${FONT}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(nh.title, plan.padX, topY + 46, fullW);

      let lineY = topY + 104;
      if (nh.subtitle) {
        ctx.font = `700 25px ${FONT}`;
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(nh.subtitle, plan.padX, topY + 104, fullW);
        lineY = topY + 142;
      }

      const ruleGrad = ctx.createLinearGradient(plan.padX, 0, plan.padX + fullW, 0);
      ruleGrad.addColorStop(0, accent);
      ruleGrad.addColorStop(0.55, `${accent}55`);
      ruleGrad.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
      ctx.fillStyle = ruleGrad;
      ctx.fillRect(plan.padX, lineY, fullW, 2.5);
    }
  }

  plan.sections.forEach((sec, secIdx) => {
    // Minimal crisp section heading: slim indicator + bold title
    ctx.fillStyle = isMinimalWhiteGold ? '#FACC15' : hasNoteHeader ? sec.titleColor : '#FACC15';
    roundRect(ctx, plan.padX, sec.y + 4, 6, plan.titleFS - 2, 3);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `900 ${plan.titleFS}px ${FONT}`;
    ctx.fillStyle = isMinimalWhiteGold ? '#FACC15' : sec.titleColor;
    ctx.fillText(sec.title, plan.padX + 18, sec.y);

    for (const item of sec.items) {
      const itemY = sec.y + item.yOffset;

      if (item.kind === 'bullet') {
        const bulletIndent = isMinimalWhiteGold ? 30 : 26;
        ctx.fillStyle = isMinimalWhiteGold ? '#FACC15' : hasNoteHeader ? sec.titleColor : '#FACC15';
        ctx.beginPath();
        ctx.arc(plan.padX + 10, itemY + plan.lineH * 0.44, isMinimalWhiteGold ? 6 : 5.5, 0, Math.PI * 2);
        ctx.fill();

        item.lines.forEach((segs, lIdx) => {
          let curX = plan.padX + bulletIndent;
          const ly = itemY + lIdx * plan.lineH;
          for (const seg of segs) {
            ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
            ctx.fillStyle = seg.color;
            ctx.fillText(seg.text, curX, ly);
            curX += ctx.measureText(seg.text).width;
          }
        });
      } else if (item.kind === 'analysis') {
        if (isMinimalWhiteGold) {
          // Pure crisp white body directly on black — no yellow box, no yellow text, no left yellow line
          item.lines.forEach((segs, lIdx) => {
            let curX = plan.padX;
            const ly = itemY + lIdx * plan.lineH;
            for (const seg of segs) {
              ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
              ctx.fillStyle = seg.color;
              ctx.fillText(seg.text, curX, ly);
              curX += ctx.measureText(seg.text).width;
            }
          });
        } else {
          ctx.fillStyle = 'rgba(250, 204, 21, 0.09)';
          roundRect(
            ctx,
            plan.padX,
            itemY - 6,
            fullW - (hasNoteHeader || secIdx === 0 ? 0 : 28),
            item.height + 12,
            8
          );
          ctx.fill();
          ctx.fillStyle = '#FACC15';
          roundRect(ctx, plan.padX, itemY - 6, 4, item.height + 12, 2);
          ctx.fill();

          item.lines.forEach((segs, lIdx) => {
            let curX = plan.padX + 16;
            const ly = itemY + lIdx * plan.lineH;
            for (const seg of segs) {
              ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
              ctx.fillStyle = seg.color;
              ctx.fillText(seg.text, curX, ly);
              curX += ctx.measureText(seg.text).width;
            }
          });
        }
      } else {
        item.lines.forEach((segs, lIdx) => {
          let curX = plan.padX;
          const ly = itemY + lIdx * plan.lineH;
          for (const seg of segs) {
            ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
            ctx.fillStyle = seg.color;
            ctx.fillText(seg.text, curX, ly);
            const segW = ctx.measureText(seg.text).width;
            if (seg.extraBold) {
              ctx.fillStyle = seg.color;
              ctx.fillRect(curX, ly + plan.bodyFS + 4, segW, 3);
            }
            curX += segW;
          }
        });
      }
    }

    if (secIdx < plan.sections.length - 1) {
      const divY = sec.y + sec.totalH + Math.floor(plan.sectionGap * 0.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(plan.padX, divY, fullW, 1);
    }
  });
}

function getOrBuildSummarySheet(
  width: number,
  height: number,
  data: TextSummaryBoardData
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = sheetCanvasCache.get(data);
  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const offCtx = off.getContext('2d');
  if (!offCtx) return null;
  drawStaticSummarySheet(offCtx, width, height, data);
  sheetCanvasCache.set(data, off);
  return off;
}

/**
 * Scene: text_summary_board
 * Minimal, pure-black, oversized single-page text summary that slides smoothly
 * into the viewport as ONE complete image (no staggered multi-step reveals).
 */
export function renderTextSummaryBoardScene(
  rc: SceneRenderContext,
  data: TextSummaryBoardData
): void {
  const { ctx, frame, localFrame: localF, shot, timeline } = rc;
  const { width, height, totalFrames } = timeline;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  // Entire summary sheet slides smoothly into screen as ONE single image (frames 0..16)
  const enterT = easeOutCubic(clamp(localF / 16, 0, 1));
  let slideX = Math.round(lerp(width * 0.85, 0, enterT));
  let sheetAlpha = clamp(localF / 7, 0.15, 1);

  if (data.slideOut) {
    const exitFrames = 12;
    const exitStart = Math.max(20, shot.durationFrames - exitFrames);
    if (localF >= exitStart) {
      const p = clamp((localF - exitStart) / exitFrames, 0, 1);
      const exitEased = p * p * p;
      slideX = Math.round(lerp(0, -width * 0.9, exitEased));
      sheetAlpha = clamp(1 - exitEased * 0.85, 0.12, 1);
    }
  }

  const sheet = getOrBuildSummarySheet(width, height, data);

  ctx.save();
  ctx.globalAlpha = sheetAlpha;
  ctx.translate(slideX, 0);
  if (sheet) {
    ctx.drawImage(sheet, 0, 0);
  } else {
    drawStaticSummarySheet(ctx, width, height, data);
  }
  ctx.restore();

  // Consistent razor-thin top progress bar
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
}
