import { clamp, easeOutCubic, lerp } from '../../timeline';
import type { CleanIndexChartItem, MarketBoardSceneData } from '../schema';
import {
  getCardEnterProgress,
  resolveMarketBoardTiming,
  selectAnomalousCommodities,
} from '../timeline';
import {
  FONT,
  MONO,
  drawCleanIndexCard,
  drawHeaderProgress,
  drawTypewriterSummaryStrip,
  drawWrappedText,
  easeOutBack,
  roundRect,
  type SceneRenderContext,
} from './primitives';

/**
 * Fallback calm-market banner card when 0 commodities breach the anomaly threshold.
 */
function drawCalmCommoditiesCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  data: MarketBoardSceneData,
  thresholdPct: number,
  localF: number,
  enterFrame: number,
  light = false,
  minimal = false
): void {
  if (localF < enterFrame) return;

  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(36, 0, e));

  if (light) {
    ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#FFFFFF';
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  }
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = light ? '#CBD5E1' : 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = light ? '#64748B' : '#64748B';
  roundRect(ctx, x, y + 18, 6, h - 36, 3);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `900 34px ${FONT}`;
  ctx.fillStyle = light ? '#0F172A' : '#E2E8F0';
  ctx.fillText('大宗商品平稳运行 · 无显著异动', x + 28, minimal ? y + 64 : y + 66);

  if (!minimal) {
    ctx.font = `700 22px ${MONO}, ${FONT}`;
    ctx.fillStyle = light ? '#475569' : '#94A3B8';
    ctx.fillText(
      `全监测池涨跌幅均处于 ±${thresholdPct.toFixed(1)}% 阈值以内`,
      x + 28,
      y + 114
    );
  }

  // Render compact horizontal summary pills of watchlist items (up to 4)
  const previewItems = data.commodityWatchlist.slice(0, 4);
  if (previewItems.length > 0) {
    const pillGap = 14;
    const pillW = Math.floor((w - 56 - pillGap * (previewItems.length - 1)) / previewItems.length);
    const pillY = minimal ? y + 118 : y + 154;
    const pillH = minimal ? 88 : 66;

    previewItems.forEach((item, idx) => {
      const px = x + 28 + idx * (pillW + pillGap);
      ctx.fillStyle = light ? '#F8FAFC' : 'rgba(7, 11, 18, 0.78)';
      roundRect(ctx, px, pillY, pillW, pillH, 10);
      ctx.fill();
      ctx.strokeStyle = light ? '#E2E8F0' : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (minimal) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = `700 19px ${FONT}`;
        ctx.fillStyle = light ? '#334155' : '#CBD5E1';
        ctx.fillText(item.name, px + pillW / 2, pillY + 15, pillW - 14);

        const sign = item.changePct >= 0 ? '+' : '';
        ctx.font = `900 26px ${MONO}`;
        ctx.fillStyle = light
          ? item.changePct >= 0
            ? '#DC2626'
            : '#059669'
          : item.changePct >= 0
            ? '#F87171'
            : '#34D399';
        ctx.fillText(`${sign}${item.changePct.toFixed(2)}%`, px + pillW / 2, pillY + 46, pillW - 14);
      } else {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `700 21px ${FONT}`;
        ctx.fillStyle = light ? '#1E293B' : '#CBD5E1';
        ctx.fillText(item.name, px + 14, pillY + pillH / 2);

        const sign = item.changePct >= 0 ? '+' : '';
        ctx.textAlign = 'right';
        ctx.font = `800 22px ${MONO}`;
        ctx.fillStyle = light
          ? item.changePct >= 0
            ? '#DC2626'
            : '#059669'
          : item.changePct >= 0
            ? '#F87171'
            : '#34D399';
        ctx.fillText(`${sign}${item.changePct.toFixed(2)}%`, px + pillW - 14, pillY + pillH / 2);
      }
    });
  }

  ctx.restore();
}

const BRUSH_FONT =
  '"Ma Shan Zheng", "ZCOOL QingKe HuangYou", "Noto Sans SC", "PingFang SC", sans-serif';

function drawCompactPolishedCommodityCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  data: MarketBoardSceneData,
  thresholdPct: number,
  localF: number,
  enterFrame: number,
  activeGlow: boolean
): void {
  if (localF < enterFrame) return;

  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(30, 0, e));

  if (activeGlow) {
    ctx.shadowColor = 'rgba(245, 158, 11, 0.25)';
    ctx.shadowBlur = 22;
  }
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, activeGlow ? '#12192A' : '#0B111E');
  bg.addColorStop(1, '#050810');
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = activeGlow ? '#F59E0B' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = activeGlow ? 2 : 1.2;
  ctx.stroke();

  // Top specular rim
  const rim = ctx.createLinearGradient(x + 18, y, x + w - 18, y);
  rim.addColorStop(0, 'rgba(255,255,255,0)');
  rim.addColorStop(0.5, activeGlow ? 'rgba(251, 191, 36, 0.38)' : 'rgba(255,255,255,0.16)');
  rim.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rim;
  ctx.fillRect(x + 18, y + 1, w - 36, 1.5);

  // Header row (enlarged headline + clear threshold tag)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `900 38px ${FONT}`;
  ctx.fillStyle = '#FBBF24';
  ctx.fillText(data.commodityHeadline, x + 22, y + 30, w - 236);

  ctx.textAlign = 'right';
  ctx.font = `700 22px ${MONO}, ${FONT}`;
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(`±${thresholdPct.toFixed(1)}% 平稳过滤`, x + w - 20, y + 30);

  // 2x2 Big Horizontal Commodity Cards (wider tiles, bold 33px names + prominent 40px % badges)
  const previewItems = data.commodityWatchlist.slice(0, 4);
  if (previewItems.length > 0) {
    const gapX = 16;
    const gapY = 12;
    const tileW = Math.floor((w - 44 - gapX) / 2);
    const tileH = 86;
    const gridTop = y + 60;

    previewItems.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const tx = x + 22 + col * (tileW + gapX);
      const ty = gridTop + row * (tileH + gapY);
      const isUp = item.changePct >= 0;
      const accentRgb = isUp ? '239, 68, 68' : '16, 185, 129';
      const numCol = isUp ? '#F87171' : '#34D399';

      const tileBg = ctx.createLinearGradient(tx, ty, tx + tileW, ty);
      tileBg.addColorStop(0, 'rgba(8, 13, 24, 0.96)');
      tileBg.addColorStop(1, `rgba(${accentRgb}, 0.11)`);
      ctx.fillStyle = tileBg;
      roundRect(ctx, tx, ty, tileW, tileH, 11);
      ctx.fill();

      ctx.strokeStyle = `rgba(${accentRgb}, 0.34)`;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Left directional color indicator bar
      ctx.fillStyle = isUp ? '#EF4444' : '#10B981';
      roundRect(ctx, tx + 2, ty + 14, 5, tileH - 28, 2.5);
      ctx.fill();

      // Right highlighted percentage badge
      const pctBadgeW = 168;
      const pctBadgeH = 56;
      const pctBadgeX = tx + tileW - pctBadgeW - 14;
      const pctBadgeY = ty + (tileH - pctBadgeH) / 2;

      ctx.fillStyle = `rgba(${accentRgb}, 0.16)`;
      roundRect(ctx, pctBadgeX, pctBadgeY, pctBadgeW, pctBadgeH, 9);
      ctx.fill();
      ctx.strokeStyle = `rgba(${accentRgb}, 0.42)`;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const sign = isUp ? '+' : '';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 40px ${MONO}`;
      ctx.fillStyle = numCol;
      ctx.fillText(
        `${sign}${item.changePct.toFixed(2)}%`,
        pctBadgeX + pctBadgeW / 2,
        pctBadgeY + pctBadgeH / 2 + 1,
        pctBadgeW - 14
      );

      // Left oversized commodity name
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `900 33px ${FONT}`;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(item.name, tx + 20, ty + tileH / 2 + 1, pctBadgeX - tx - 32);
    });
  }

  // Bottom complete 2-line explanation sliding in smoothly together with the card (no typewriter)
  const textReveal = easeOutCubic(clamp((localF - enterFrame - 2) / 14, 0, 1));
  if (textReveal > 0) {
    ctx.save();
    ctx.globalAlpha *= textReveal;
    ctx.translate(0, lerp(16, 0, textReveal));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 35px ${FONT}`;
    ctx.fillStyle = '#F1F5F9';
    drawWrappedText(ctx, data.commodityReason, x + 22, y + 258, w - 44, 50);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * V5 Commodity Board:
 * - Always displays core baseline commodities (COMEX 黄金 + WTI 原油) even when flat.
 * - Conditionally displays other monitored assets (e.g. 天然气 / 比特币 / 铜) ONLY when
 *   |changePct| >= thresholdPct, highlighted with an explicit 「异动」 badge and clean sparkline.
 */
function drawBaselinePlusAnomaliesCommodityCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  data: MarketBoardSceneData,
  thresholdPct: number,
  localF: number,
  enterFrame: number,
  activeGlow: boolean
): void {
  if (localF < enterFrame) return;

  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(30, 0, e));

  if (activeGlow) {
    ctx.shadowColor = 'rgba(245, 158, 11, 0.25)';
    ctx.shadowBlur = 22;
  }
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, activeGlow ? '#12192A' : '#0B111E');
  bg.addColorStop(1, '#050810');
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = activeGlow ? '#F59E0B' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = activeGlow ? 2 : 1.2;
  ctx.stroke();

  // Top specular rim
  const rim = ctx.createLinearGradient(x + 18, y, x + w - 18, y);
  rim.addColorStop(0, 'rgba(255,255,255,0)');
  rim.addColorStop(0.5, activeGlow ? 'rgba(251, 191, 36, 0.38)' : 'rgba(255,255,255,0.16)');
  rim.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rim;
  ctx.fillRect(x + 18, y + 1, w - 36, 1.5);

  // Header row
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `900 35px ${FONT}`;
  ctx.fillStyle = '#FBBF24';
  ctx.fillText(data.commodityHeadline, x + 22, y + 29, w - 300);

  ctx.textAlign = 'right';
  ctx.font = `700 20px ${MONO}, ${FONT}`;
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(`金油常驻 · 其他≥${thresholdPct.toFixed(1)}%显异动`, x + w - 20, y + 29);

  // Split watchlist into always-shown baseline (gold + crude oil) and conditional extra anomalies
  const baselineIds = new Set(data.baselineCommodityIds ?? ['gold', 'crude-oil']);
  const baselineItems = data.commodityWatchlist.filter((item) => baselineIds.has(item.id)).slice(0, 2);
  const extraAnomalies = data.commodityWatchlist
    .filter((item) => !baselineIds.has(item.id) && Math.abs(item.changePct) >= thresholdPct)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 2);

  const drawCommodityTile = (
    tx: number,
    ty: number,
    tw: number,
    th: number,
    item: MarketBoardSceneData['commodityWatchlist'][number],
    isAnomalyBadge: boolean,
    sparkPoints?: number[]
  ) => {
    const isUp = item.changePct >= 0;
    const accentRgb = isUp ? '239, 68, 68' : '16, 185, 129';
    const numCol = isUp ? '#F87171' : '#34D399';

    const tileBg = ctx.createLinearGradient(tx, ty, tx + tw, ty);
    tileBg.addColorStop(0, isAnomalyBadge ? 'rgba(22, 18, 12, 0.96)' : 'rgba(8, 13, 24, 0.96)');
    tileBg.addColorStop(1, `rgba(${accentRgb}, ${isAnomalyBadge ? 0.16 : 0.1})`);
    ctx.fillStyle = tileBg;
    roundRect(ctx, tx, ty, tw, th, 11);
    ctx.fill();

    ctx.strokeStyle = isAnomalyBadge
      ? 'rgba(250, 204, 21, 0.62)'
      : `rgba(${accentRgb}, 0.32)`;
    ctx.lineWidth = isAnomalyBadge ? 1.8 : 1.3;
    ctx.stroke();

    // Left directional accent bar
    ctx.fillStyle = isAnomalyBadge ? '#FACC15' : isUp ? '#EF4444' : '#10B981';
    roundRect(ctx, tx + 2, ty + 14, 5, th - 28, 2.5);
    ctx.fill();

    // Right percentage badge
    const pctBadgeW = isAnomalyBadge && sparkPoints ? 164 : 152;
    const pctBadgeH = 54;
    const pctBadgeX = tx + tw - pctBadgeW - 14;
    const pctBadgeY = ty + (th - pctBadgeH) / 2;

    ctx.fillStyle = `rgba(${accentRgb}, 0.16)`;
    roundRect(ctx, pctBadgeX, pctBadgeY, pctBadgeW, pctBadgeH, 9);
    ctx.fill();
    ctx.strokeStyle = `rgba(${accentRgb}, 0.44)`;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const sign = isUp ? '+' : '';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 36px ${MONO}`;
    ctx.fillStyle = numCol;
    ctx.fillText(
      `${sign}${item.changePct.toFixed(2)}%`,
      pctBadgeX + pctBadgeW / 2,
      pctBadgeY + pctBadgeH / 2 + 1,
      pctBadgeW - 12
    );

    // Optional compact real intraday sparkline (NO moving average line) for full-width single anomaly
    let textMaxRight = pctBadgeX - 16;
    if (isAnomalyBadge && sparkPoints && sparkPoints.length >= 2 && tw > 620) {
      const sparkW = 240;
      const sparkH = th - 22;
      const sparkX = pctBadgeX - sparkW - 18;
      const sparkY = ty + 11;
      textMaxRight = sparkX - 18;

      ctx.fillStyle = 'rgba(5, 8, 16, 0.78)';
      roundRect(ctx, sparkX, sparkY, sparkW, sparkH, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();

      let minV = 0;
      let maxV = 0;
      for (const v of sparkPoints) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const span = Math.max(0.8, maxV - minV);
      const padMin = minV - span * 0.16;
      const padMax = maxV + span * 0.16;
      const sx0 = sparkX + 10;
      const sw0 = sparkW - 20;
      const syTop = sparkY + 8;
      const syBot = sparkY + sparkH - 8;
      const mapSY = (v: number) => lerp(syBot, syTop, clamp((v - padMin) / (padMax - padMin), 0, 1));

      // 0% dashed baseline
      const zeroY = mapSY(0);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx0, zeroY);
      ctx.lineTo(sx0 + sw0, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Pure price curve (zero moving average overlap)
      const drawProg = clamp((localF - enterFrame - 4) / 26, 0, 1);
      const endIdx = Math.max(1, Math.floor(drawProg * (sparkPoints.length - 1)));
      ctx.strokeStyle = numCol;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= endIdx; i++) {
        const px = sx0 + (i / (sparkPoints.length - 1)) * sw0;
        const py = mapSY(sparkPoints[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Left title + optional 「异动」 badge + compact price subline
    let nameX = tx + 18;
    if (isAnomalyBadge) {
      const badgeW = 66;
      const badgeH = 30;
      const badgeY = ty + (th - badgeH) / 2;
      ctx.fillStyle = '#FACC15';
      roundRect(ctx, nameX, badgeY, badgeW, badgeH, 6);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 20px ${FONT}`;
      ctx.fillStyle = '#090D16';
      ctx.fillText('异动', nameX + badgeW / 2, badgeY + badgeH / 2 + 1);
      nameX += badgeW + 12;
    }

    const availNameW = Math.max(80, textMaxRight - nameX);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (item.priceText) {
      ctx.font = `900 29px ${FONT}`;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(item.name, nameX, ty + th * 0.36, availNameW);
      ctx.font = `700 21px ${MONO}, ${FONT}`;
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(item.priceText, nameX, ty + th * 0.72, availNameW);
    } else {
      ctx.font = `900 31px ${FONT}`;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(item.name, nameX, ty + th / 2 + 1, availNameW);
    }
  };

  const innerW = w - 44;
  const gapX = 14;
  const row1Y = y + 58;
  const row1H = 86;
  const halfW = Math.floor((innerW - gapX) / 2);

  // Row 1: Baseline always-shown Gold + Crude Oil
  baselineItems.forEach((item, idx) => {
    const isAlsoAnomaly = Math.abs(item.changePct) >= thresholdPct;
    drawCommodityTile(x + 22 + idx * (halfW + gapX), row1Y, halfW, row1H, item, isAlsoAnomaly);
  });

  // Row 2: Conditional extra anomalies (1 full-width highlighted card w/ sparkline, or 2 side-by-side cards, or calm note)
  const row2Y = row1Y + row1H + 12;
  const row2H = 90;
  if (extraAnomalies.length === 1) {
    const item = extraAnomalies[0];
    const chart = data.commodityCharts[item.id];
    drawCommodityTile(x + 22, row2Y, innerW, row2H, item, true, chart?.points);
  } else if (extraAnomalies.length >= 2) {
    extraAnomalies.forEach((item, idx) => {
      drawCommodityTile(x + 22 + idx * (halfW + gapX), row2Y, halfW, row2H, item, true);
    });
  } else {
    ctx.fillStyle = 'rgba(8, 13, 24, 0.85)';
    roundRect(ctx, x + 22, row2Y, innerW, row2H, 11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 26px ${FONT}`;
    ctx.fillStyle = '#94A3B8';
    ctx.fillText(
      `其余大宗 / 加密品种（天然气 / 铜 / 比特币）均在 ±${thresholdPct.toFixed(1)}% 内平稳运行`,
      x + 22 + innerW / 2,
      row2Y + row2H / 2,
      innerW - 24
    );
  }

  // Bottom 2-line crisp summary
  const textReveal = easeOutCubic(clamp((localF - enterFrame - 2) / 14, 0, 1));
  if (textReveal > 0) {
    ctx.save();
    ctx.globalAlpha *= textReveal;
    ctx.translate(0, lerp(14, 0, textReveal));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = '#F1F5F9';
    drawWrappedText(ctx, data.commodityReason, x + 22, y + 260, w - 44, 44);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Animated brush-calligraphy two-tone hero title styled after the poster headlines:
 * jagged black/crimson paint splash ribbon + slanted white/gold extruded characters +
 * sweeping metallic sheen + rising golden embers.
 */
function drawAnimatedBrushHeroTitle(
  ctx: CanvasRenderingContext2D,
  width: number,
  heroTitle: string,
  localF: number,
  light: boolean,
  customCenterY = 82,
  customFontSize = 92,
  customRibbonW = 910
): void {
  const enterT = clamp(localF / 18, 0, 1);
  const slamScale = lerp(1.26, 1.0, easeOutBack(enterT));
  const breatheScale = 1 + 0.012 * Math.sin(localF * 0.075);
  const scale = slamScale * breatheScale;
  const ribbonT = easeOutCubic(clamp(localF / 12, 0, 1));

  // Split title cleanly like the poster lockups ("11月26号" + "盘前一览")
  const match = heroTitle.match(/^(\d+月\d+[号日]?)(.+)$/);
  const leftPart = match ? match[1] : heroTitle;
  const rightPart = match ? match[2] : '';

  const centerX = width / 2;
  const centerY = customCenterY;

  ctx.save();
  ctx.translate(centerX, centerY);

  // 1) Crimson & black jagged brush-splash backing ribbon (slashes in left->right)
  const ribbonW = customRibbonW * ribbonT;
  const ribbonHalfW = ribbonW / 2;
  ctx.save();
  ctx.globalAlpha = clamp(localF / 8, 0, 1);
  ctx.transform(1, -0.024, -0.14, 1, 0, 0);

  // Crimson under-splash offset
  ctx.fillStyle = light ? '#DC2626' : '#B91C1C';
  ctx.beginPath();
  ctx.moveTo(-ribbonHalfW - 24, -44);
  ctx.lineTo(ribbonHalfW + 16, -50);
  ctx.lineTo(ribbonHalfW + 32, -16);
  ctx.lineTo(ribbonHalfW + 10, 14);
  ctx.lineTo(ribbonHalfW + 26, 50);
  ctx.lineTo(-ribbonHalfW + 10, 52);
  ctx.lineTo(-ribbonHalfW - 34, 18);
  ctx.lineTo(-ribbonHalfW - 14, -12);
  ctx.closePath();
  ctx.fill();

  // Jagged pure ink brush splash inside
  ctx.fillStyle = light ? '#0F172A' : '#090D16';
  ctx.beginPath();
  ctx.moveTo(-ribbonHalfW - 10, -48);
  ctx.lineTo(ribbonHalfW + 22, -44);
  ctx.lineTo(ribbonHalfW + 10, -4);
  ctx.lineTo(ribbonHalfW + 24, 38);
  ctx.lineTo(-ribbonHalfW - 18, 42);
  ctx.lineTo(-ribbonHalfW - 4, 2);
  ctx.closePath();
  ctx.fill();

  // Paint splatter dots at ribbon tips
  if (ribbonT > 0.6) {
    const splatAlpha = clamp((ribbonT - 0.6) / 0.4, 0, 1);
    ctx.globalAlpha *= splatAlpha;
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(-ribbonHalfW - 38, -28, 5, 0, Math.PI * 2);
    ctx.arc(ribbonHalfW + 40, 26, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(ribbonHalfW + 34, -36, 4, 0, Math.PI * 2);
    ctx.arc(-ribbonHalfW - 28, 36, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sharp neon/crimson bottom highlight underline stroke
  const lineGrad = ctx.createLinearGradient(-ribbonHalfW, 0, ribbonHalfW, 0);
  lineGrad.addColorStop(0, 'rgba(239, 68, 68, 0)');
  lineGrad.addColorStop(0.2, '#EF4444');
  lineGrad.addColorStop(0.55, '#FACC15');
  lineGrad.addColorStop(0.85, '#EF4444');
  lineGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = lineGrad;
  ctx.fillRect(-ribbonHalfW, 42, ribbonW, 5);
  ctx.restore();

  // 2) Subtle orbiting spark particles around the brush title
  if (!light) {
    for (let i = 0; i < 14; i++) {
      const pPhase = (localF * 0.028 + i * 0.071) % 1;
      const px = lerp(-420, 420, ((i * 73) % 100) / 100) + Math.sin(localF * 0.1 + i) * 14;
      const py = lerp(38, -50, pPhase);
      const pAlpha = Math.sin(pPhase * Math.PI) * 0.88;
      ctx.fillStyle =
        i % 3 === 0
          ? `rgba(250, 204, 21, ${pAlpha})`
          : i % 3 === 1
            ? `rgba(248, 113, 113, ${pAlpha})`
            : `rgba(255, 255, 255, ${pAlpha * 0.72})`;
      ctx.beginPath();
      ctx.arc(px, py, lerp(4.4, 1.5, pPhase), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3) Slanted oversized brush typography (white metallic left + fiery gold right)
  ctx.scale(scale, scale);
  ctx.transform(1, -0.02, -0.14, 1, 0, 0);
  ctx.globalAlpha = clamp(localF / 7, 0, 1);

  const fontSize = customFontSize;
  ctx.font = `900 ${fontSize}px ${BRUSH_FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const gapW = rightPart ? 14 : 0;
  const leftW = ctx.measureText(leftPart).width;
  const rightW = rightPart ? ctx.measureText(rightPart).width : 0;
  const totalW = leftW + gapW + rightW;
  const startX = -totalW / 2;

  const drawStyledBrushText = (
    txt: string,
    tx: number,
    topCol: string,
    midCol: string,
    botCol: string,
    glowCol: string
  ) => {
    // 3D hard extrusion shadow
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 13;
    ctx.strokeText(txt, tx + 4, 6);
    ctx.fillText(txt, tx + 4, 6);

    // Outer glow + thick dark crisp border
    ctx.shadowColor = glowCol;
    ctx.shadowBlur = 22;
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#05070B';
    ctx.strokeText(txt, tx, 0);
    ctx.shadowBlur = 0;

    // Rich vertical gradient fill
    const grad = ctx.createLinearGradient(0, -fontSize * 0.48, 0, fontSize * 0.48);
    grad.addColorStop(0, topCol);
    grad.addColorStop(0.52, midCol);
    grad.addColorStop(1, botCol);
    ctx.fillStyle = grad;
    ctx.fillText(txt, tx, 0);

    // Sweeping metallic light sheen highlight across characters
    const sweepCycle = (localF % 84) / 84;
    if (sweepCycle < 0.45) {
      const sheenX = lerp(-totalW * 0.65, totalW * 0.65, sweepCycle / 0.45);
      const sheenGrad = ctx.createLinearGradient(sheenX - 42, -35, sheenX + 42, 35);
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      sheenGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.72)');
      sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sheenGrad;
      ctx.fillText(txt, tx, 0);
    }
  };

  drawStyledBrushText(
    leftPart,
    startX,
    '#FFFFFF',
    '#F8FAFC',
    '#CBD5E1',
    'rgba(255, 255, 255, 0.35)'
  );
  if (rightPart) {
    drawStyledBrushText(
      rightPart,
      startX + leftW + gapW,
      '#FEF9C3',
      '#FACC15',
      '#EA580C',
      'rgba(250, 204, 21, 0.48)'
    );
  }

  // Impact flash on slam peak
  if (localF >= 6 && localF < 16) {
    ctx.globalAlpha = lerp(0.42, 0, (localF - 6) / 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(leftPart, startX, 0);
    if (rightPart) ctx.fillText(rightPart, startX + leftW + gapW, 0);
  }

  ctx.restore();
}

/**
 * V5.1 Centered Compact Percentage-Only Market Board:
 * - Zero intraday charts, zero concrete index points / dollar prices, zero verbose explanation strips.
 * - Contracts cleanly toward the vertical & horizontal center of the 1080x1920 frame with generous
 *   4-side Douyin-safe breathing margins (left/right ~92px, top ~340px, bottom ~400px).
 * - Shows ONLY asset names + large crisp tabular % changes across 4 rhythmic groups:
 *   1) 美股隔夜  2) 亚太早盘  3) 大宗商品 (金油常驻 + 仅当≥阈值时增显异动品种)  4) 富时中国 A50
 */
function renderCenteredCompactPctBoard(
  rc: SceneRenderContext,
  data: MarketBoardSceneData
): void {
  const { ctx, frame, localFrame: localF, timeline, episode } = rc;
  const { width, height, totalFrames } = timeline;
  const timing = resolveMarketBoardTiming(data.timing);

  // Pure obsidian canvas + ultra-subtle architectural grid
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.022)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 60) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 60) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Top hairline video progress bar
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(0, 8, width, 4);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(0, 8, Math.max(12, width * progress), 4);

  const activeStage =
    localF >= timing.a50Start
      ? 3
      : localF >= timing.commodityStart
        ? 2
        : localF >= timing.asiaStart
          ? 1
          : 0;

  // Generous 4-side safe margins: content contracted cleanly toward the center
  const padX = Math.max(84, data.safeMarginX ?? 92);
  const fullW = width - padX * 2;
  const colGap = 20;
  const colW = Math.floor((fullW - colGap) / 2);
  const xLeft = padX;
  const xRight = padX + colW + colGap;

  // Split commodities: always keep baseline (gold + crude oil), conditionally add extra anomalies >= threshold
  const thresholdPct = data.anomalyThresholdPct ?? 2.5;
  const baselineIds = new Set(data.baselineCommodityIds ?? ['gold', 'crude-oil']);
  const baselineCommodities = data.commodityWatchlist
    .filter((item) => baselineIds.has(item.id))
    .slice(0, 2);
  const extraAnomalies = data.commodityWatchlist
    .filter((item) => !baselineIds.has(item.id) && Math.abs(item.changePct) >= thresholdPct)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 2);

  // Measure vertical geometry dynamically so the whole block stays optically centered
  const mastheadH = data.heroTimestamp ? 168 : 124;
  const labelH = 38;
  const idxCardH = 166;
  const comCardH = 152;
  const anomalyRowH = extraAnomalies.length > 0 ? 114 : 0;
  const anomalyGap = extraAnomalies.length > 0 ? 14 : 0;
  const a50CardH = 162;
  const groupGap = 32;

  const totalBlockH =
    mastheadH +
    40 +
    (labelH + idxCardH) +
    groupGap +
    (labelH + idxCardH) +
    groupGap +
    (labelH + comCardH + anomalyGap + anomalyRowH) +
    groupGap +
    (labelH + a50CardH);

  // Slight optical lift (-34px) clears Douyin bottom caption/avatar chrome cleanly
  const startY = Math.max(190, Math.round((height - totalBlockH) / 2) - 34);

  const usY = startY + mastheadH + 40;
  const asiaY = usY + labelH + idxCardH + groupGap;
  const comY = asiaY + labelH + idxCardH + groupGap;
  const a50Y = comY + labelH + comCardH + anomalyGap + anomalyRowH + groupGap;

  // Soft radial spotlight following the active market group
  const spotYs = [
    usY + labelH + idxCardH / 2,
    asiaY + labelH + idxCardH / 2,
    comY + labelH + comCardH / 2,
    a50Y + labelH + a50CardH / 2,
  ];
  const spotColors = [
    'rgba(250, 204, 21, 0.08)',
    'rgba(250, 204, 21, 0.08)',
    'rgba(250, 204, 21, 0.08)',
    'rgba(250, 204, 21, 0.12)',
  ];
  const aura = ctx.createRadialGradient(
    width / 2,
    spotYs[activeStage],
    40,
    width / 2,
    spotYs[activeStage],
    520
  );
  aura.addColorStop(0, spotColors[activeStage]);
  aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, width, height);

  // 1) Centered Masthead: Animated brush title + clean minimal timestamp line
  const heroTitle = data.centeredHeroTitle ?? episode.title;
  drawAnimatedBrushHeroTitle(
    ctx,
    width,
    heroTitle,
    localF,
    false,
    startY + 56,
    72,
    Math.min(780, fullW - 12)
  );

  if (data.heroTimestamp) {
    const tsAlpha = easeOutCubic(clamp((localF - 4) / 10, 0, 1));
    ctx.save();
    ctx.globalAlpha = tsAlpha;
    const tsY = startY + 138;
    ctx.font = `700 24px ${MONO}, ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tsText = data.heroTimestamp;
    const textW = ctx.measureText(tsText).width;
    const tickW = 36;
    const tickGap = 18;
    ctx.fillStyle = 'rgba(250, 204, 21, 0.52)';
    ctx.fillRect(width / 2 - textW / 2 - tickGap - tickW, tsY - 1, tickW, 2);
    ctx.fillRect(width / 2 + textW / 2 + tickGap, tsY - 1, tickW, 2);

    ctx.fillStyle = '#FEF08A';
    ctx.fillText(tsText, width / 2, tsY);
    ctx.restore();
  }

  // Helper: minimal section label with hairline horizontal rule
  const drawGroupHeader = (
    gy: number,
    title: string,
    enterFrame: number,
    isActive: boolean,
    rightHint?: string
  ) => {
    if (localF < enterFrame) return;
    const p = easeOutCubic(clamp((localF - enterFrame) / 12, 0, 1));
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, lerp(12, 0, p));

    // Tiny gold marker dot + crisp title
    ctx.fillStyle = isActive ? '#FACC15' : 'rgba(250, 204, 21, 0.65)';
    roundRect(ctx, xLeft, gy + 11, 8, 16, 4);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 26px ${FONT}`;
    ctx.fillStyle = isActive ? '#FEF08A' : '#CBD5E1';
    ctx.fillText(title, xLeft + 18, gy + 19);

    const titleW = ctx.measureText(title).width;
    const ruleStart = xLeft + 18 + titleW + 18;

    let ruleEnd = xLeft + fullW;
    if (rightHint) {
      ctx.font = `600 20px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(rightHint, xLeft + fullW, gy + 19);
      ruleEnd = xLeft + fullW - ctx.measureText(rightHint).width - 16;
    }

    if (ruleEnd > ruleStart + 16) {
      ctx.fillStyle = isActive ? 'rgba(250, 204, 21, 0.34)' : 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(ruleStart, gy + 18, ruleEnd - ruleStart, 1.5);
    }
    ctx.restore();
  };

  // Helper: sleek percentage-only stat card (NO chart, NO price, crisp large tabular %)
  const drawPctTile = (opts: {
    tx: number;
    ty: number;
    tw: number;
    th: number;
    name: string;
    changePct: number;
    pendingLabel?: string;
    enterFrame: number;
    slideFrom: 'left' | 'right' | 'up';
    activeGlow: boolean;
    anomalyBadge?: boolean;
    horizontalCompact?: boolean;
  }) => {
    const {
      tx,
      ty,
      tw,
      th,
      name,
      changePct,
      pendingLabel,
      enterFrame,
      slideFrom,
      activeGlow,
      anomalyBadge = false,
      horizontalCompact = false,
    } = opts;
    if (localF < enterFrame) return;

    const p = getCardEnterProgress(localF, enterFrame, 15);
    const e = easeOutCubic(p);

    ctx.save();
    ctx.globalAlpha = clamp(p * 1.5, 0, 1);
    const dx = slideFrom === 'left' ? lerp(-24, 0, e) : slideFrom === 'right' ? lerp(24, 0, e) : 0;
    const dy = slideFrom === 'up' ? lerp(22, 0, e) : 0;
    ctx.translate(dx, dy);

    const isPending = Boolean(pendingLabel && pendingLabel.trim().length > 0);
    const isUp = changePct >= 0;
    const isBigMove = !isPending && Math.abs(changePct) >= thresholdPct;
    const accentRgb = isPending
      ? '148, 163, 184'
      : isUp
        ? '239, 68, 68'
        : '16, 185, 129';
    const pctColor = isPending ? '#94A3B8' : isUp ? '#F87171' : '#34D399';

    if (activeGlow || anomalyBadge) {
      ctx.shadowColor = anomalyBadge
        ? 'rgba(250, 204, 21, 0.24)'
        : isBigMove
          ? `rgba(${accentRgb}, 0.22)`
          : 'rgba(255, 255, 255, 0.08)';
      ctx.shadowBlur = 22;
    }

    const bg = ctx.createLinearGradient(tx, ty, tx, ty + th);
    bg.addColorStop(0, activeGlow ? '#111622' : '#0B0F19');
    bg.addColorStop(1, '#06080F');
    ctx.fillStyle = bg;
    roundRect(ctx, tx, ty, tw, th, 16);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Subtle directional tint wash on bottom-right
    if (!isPending) {
      const wash = ctx.createLinearGradient(tx, ty, tx + tw, ty + th);
      wash.addColorStop(0, 'rgba(0, 0, 0, 0)');
      wash.addColorStop(1, `rgba(${accentRgb}, ${isBigMove ? 0.16 : 0.08})`);
      ctx.fillStyle = wash;
      roundRect(ctx, tx, ty, tw, th, 16);
      ctx.fill();
    }

    ctx.strokeStyle = anomalyBadge
      ? 'rgba(250, 204, 21, 0.68)'
      : activeGlow
        ? `rgba(${accentRgb}, 0.48)`
        : 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = anomalyBadge || activeGlow ? 1.8 : 1.2;
    ctx.stroke();

    // Left vertical indicator bar
    ctx.fillStyle = anomalyBadge
      ? '#FACC15'
      : isPending
        ? '#475569'
        : isUp
          ? '#EF4444'
          : '#10B981';
    roundRect(ctx, tx + 3, ty + 20, 5, th - 40, 2.5);
    ctx.fill();

    // Top subtle specular edge
    const rim = ctx.createLinearGradient(tx + 20, ty, tx + tw - 20, ty);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(0.5, anomalyBadge ? 'rgba(250, 204, 21, 0.45)' : 'rgba(255,255,255,0.18)');
    rim.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rim;
    ctx.fillRect(tx + 20, ty + 1, tw - 40, 1.5);

    const sign = isUp ? '+' : '';
    const pctText = isPending ? pendingLabel! : `${sign}${changePct.toFixed(2)}%`;

    if (horizontalCompact) {
      // Single-row wide layout (for full-width single extra anomaly)
      let cursorX = tx + 26;
      if (anomalyBadge) {
        const bw = 66;
        const bh = 32;
        const by = ty + (th - bh) / 2;
        ctx.fillStyle = '#FACC15';
        roundRect(ctx, cursorX, by, bw, bh, 7);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 20px ${FONT}`;
        ctx.fillStyle = '#090D16';
        ctx.fillText('异动', cursorX + bw / 2, by + bh / 2 + 1);
        cursorX += bw + 16;
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 34px ${FONT}`;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(name, cursorX, ty + th / 2 + 1, tw * 0.46);

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = `900 54px ${MONO}`;
      ctx.fillStyle = pctColor;
      ctx.fillText(pctText, tx + tw - 102, ty + th / 2 + 2);

      if (!isPending) {
        drawAnimatedTrendArrow(
          ctx,
          tx + tw - 54,
          ty + th / 2,
          isUp,
          localF,
          enterFrame * 0.03 + 0.17,
          62
        );
      }
    } else {
      // Two-tier stacked card: clean Asset Name + big % on left, animated directional arrow on right
      let titleX = tx + 26;
      const titleY = ty + 40;
      if (anomalyBadge) {
        const bw = 58;
        const bh = 28;
        ctx.fillStyle = '#FACC15';
        roundRect(ctx, titleX, titleY - bh / 2, bw, bh, 6);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 18px ${FONT}`;
        ctx.fillStyle = '#090D16';
        ctx.fillText('异动', titleX + bw / 2, titleY + 1);
        titleX += bw + 10;
      }

      const rightArrowReserve = isPending ? 24 : 112;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 30px ${FONT}`;
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(name, titleX, titleY, tw - (titleX - tx) - rightArrowReserve);

      // Oversized crisp tabular percentage
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = isPending ? `800 44px ${FONT}` : `900 58px ${MONO}`;
      ctx.fillStyle = pctColor;
      ctx.fillText(pctText, tx + 26, ty + th * 0.68, tw - 26 - rightArrowReserve);

      // Dynamic animated red-up / green-down arrow on right side of card
      if (!isPending) {
        drawAnimatedTrendArrow(
          ctx,
          tx + tw - 58,
          ty + th * 0.52,
          isUp,
          localF,
          (tx * 0.0017 + ty * 0.0011) % 1,
          74
        );
      }
    }

    ctx.restore();
  };

  // Dynamic kinetic trend arrow: red upward arrow (↑) for gains, green downward arrow (↓) for declines
  const drawAnimatedTrendArrow = (
    c: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    isUp: boolean,
    f: number,
    phaseSeed: number,
    boxSize: number
  ) => {
    const dir = isUp ? -1 : 1; // -1 = up, +1 = down
    const half = boxSize / 2;
    const rgb = isUp ? '239, 68, 68' : '16, 185, 129';
    const brightColor = isUp ? '#FF5A5F' : '#34D399';
    const coreColor = isUp ? '#FCA5A5' : '#A7F3D0';
    const pulse = 0.5 + 0.5 * Math.sin(f * 0.22 + phaseSeed * Math.PI * 2);

    c.save();

    // Sleek rounded directional housing with rhythmic border pulse
    const boxBg = c.createLinearGradient(cx, cy - half, cx, cy + half);
    if (isUp) {
      boxBg.addColorStop(0, `rgba(${rgb}, ${0.22 + pulse * 0.1})`);
      boxBg.addColorStop(1, `rgba(${rgb}, 0.06)`);
    } else {
      boxBg.addColorStop(0, `rgba(${rgb}, 0.06)`);
      boxBg.addColorStop(1, `rgba(${rgb}, ${0.22 + pulse * 0.1})`);
    }
    c.fillStyle = boxBg;
    roundRect(c, cx - half, cy - half, boxSize, boxSize, Math.round(boxSize * 0.24));
    c.fill();

    c.strokeStyle = `rgba(${rgb}, ${0.34 + pulse * 0.26})`;
    c.lineWidth = 1.6;
    c.stroke();

    // Clip interior for smooth continuous velocity chevrons + hero arrow glide
    c.save();
    roundRect(c, cx - half + 2, cy - half + 2, boxSize - 4, boxSize - 4, Math.round(boxSize * 0.22));
    c.clip();

    // 1) Two continuous scrolling translucent velocity chevrons moving in trend direction
    for (let k = 0; k < 2; k++) {
      const flow = (f * 0.042 + phaseSeed + k * 0.5) % 1;
      const travelY = lerp(-dir * (half + 12), dir * (half + 12), flow);
      const chevronAlpha = Math.sin(flow * Math.PI) * 0.42;
      const cw = boxSize * 0.25;
      const ch = boxSize * 0.13;

      c.strokeStyle = `rgba(${rgb}, ${chevronAlpha})`;
      c.lineWidth = 3.2;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(cx - cw, cy + travelY - dir * ch);
      c.lineTo(cx, cy + travelY + dir * ch);
      c.lineTo(cx + cw, cy + travelY - dir * ch);
      c.stroke();
    }

    // 2) Hero crisp vector arrow surging smoothly in trend direction
    const surgeWave = Math.sin(f * 0.22 + phaseSeed * Math.PI * 2);
    const arrowOffsetY = dir * surgeWave * (boxSize * 0.1);
    const ay = cy + arrowOffsetY;
    const stemHalf = boxSize * 0.22;
    const headW = boxSize * 0.24;
    const headH = boxSize * 0.2;

    c.shadowColor = `rgba(${rgb}, ${0.55 + pulse * 0.35})`;
    c.shadowBlur = 14;

    // Arrow shaft with smooth gradient fade toward tail
    const shaftGrad = c.createLinearGradient(
      cx,
      ay - dir * stemHalf,
      cx,
      ay + dir * stemHalf
    );
    shaftGrad.addColorStop(0, `rgba(${rgb}, 0.28)`);
    shaftGrad.addColorStop(0.55, brightColor);
    shaftGrad.addColorStop(1, coreColor);

    c.strokeStyle = shaftGrad;
    c.lineWidth = Math.max(4.5, boxSize * 0.082);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx, ay - dir * stemHalf);
    c.lineTo(cx, ay + dir * (stemHalf - 3));
    c.stroke();

    // Crisp V-arrowhead pointing strictly UP (red) or DOWN (green)
    c.strokeStyle = brightColor;
    c.lineWidth = Math.max(5.2, boxSize * 0.09);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx - headW, ay + dir * (stemHalf - headH));
    c.lineTo(cx, ay + dir * (stemHalf + 2));
    c.lineTo(cx + headW, ay + dir * (stemHalf - headH));
    c.stroke();

    // Bright specular apex highlight on arrowhead tip
    c.shadowBlur = 0;
    c.strokeStyle = coreColor;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx - headW * 0.55, ay + dir * (stemHalf - headH * 0.55));
    c.lineTo(cx, ay + dir * (stemHalf + 1));
    c.lineTo(cx + headW * 0.55, ay + dir * (stemHalf - headH * 0.55));
    c.stroke();

    c.restore();
    c.restore();
  };

  // GROUP 1: 美股隔夜
  drawGroupHeader(usY, '美股隔夜', timing.usStart, activeStage === 0);
  drawPctTile({
    tx: xLeft,
    ty: usY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.usIndices[0].name,
    changePct: data.usIndices[0].changePct,
    pendingLabel: data.usIndices[0].pendingLabel,
    enterFrame: timing.usStart,
    slideFrom: 'left',
    activeGlow: activeStage === 0,
  });
  drawPctTile({
    tx: xRight,
    ty: usY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.usIndices[1].name,
    changePct: data.usIndices[1].changePct,
    pendingLabel: data.usIndices[1].pendingLabel,
    enterFrame: timing.usStart + 4,
    slideFrom: 'right',
    activeGlow: activeStage === 0,
  });

  // GROUP 2: 亚太早盘
  drawGroupHeader(asiaY, '亚太早盘', timing.asiaStart, activeStage === 1);
  drawPctTile({
    tx: xLeft,
    ty: asiaY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.asiaIndices[0].name,
    changePct: data.asiaIndices[0].changePct,
    pendingLabel: data.asiaIndices[0].pendingLabel,
    enterFrame: timing.asiaStart,
    slideFrom: 'left',
    activeGlow: activeStage === 1,
  });
  drawPctTile({
    tx: xRight,
    ty: asiaY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.asiaIndices[1].name,
    changePct: data.asiaIndices[1].changePct,
    pendingLabel: data.asiaIndices[1].pendingLabel,
    enterFrame: timing.asiaStart + 4,
    slideFrom: 'right',
    activeGlow: activeStage === 1,
  });

  // GROUP 3: 大宗商品 (金油常驻 + 仅当其他品种异动≥阈值时显示，无任何废话提示)
  drawGroupHeader(
    comY,
    '大宗商品',
    timing.commodityStart,
    activeStage === 2,
    extraAnomalies.length > 0 ? '含异动品种' : undefined
  );
  baselineCommodities.forEach((item, idx) => {
    const isAlsoAnomaly = Math.abs(item.changePct) >= thresholdPct;
    drawPctTile({
      tx: idx === 0 ? xLeft : xRight,
      ty: comY + labelH,
      tw: colW,
      th: comCardH,
      name: item.name,
      changePct: item.changePct,
      enterFrame: timing.commodityStart + idx * 4,
      slideFrom: idx === 0 ? 'left' : 'right',
      activeGlow: activeStage === 2,
      anomalyBadge: isAlsoAnomaly,
    });
  });

  if (extraAnomalies.length === 1) {
    drawPctTile({
      tx: xLeft,
      ty: comY + labelH + comCardH + anomalyGap,
      tw: fullW,
      th: anomalyRowH,
      name: extraAnomalies[0].name,
      changePct: extraAnomalies[0].changePct,
      enterFrame: timing.commodityStart + 8,
      slideFrom: 'up',
      activeGlow: activeStage === 2,
      anomalyBadge: true,
      horizontalCompact: true,
    });
  } else if (extraAnomalies.length >= 2) {
    extraAnomalies.forEach((item, idx) => {
      drawPctTile({
        tx: idx === 0 ? xLeft : xRight,
        ty: comY + labelH + comCardH + anomalyGap,
        tw: colW,
        th: anomalyRowH,
        name: item.name,
        changePct: item.changePct,
        enterFrame: timing.commodityStart + 8 + idx * 4,
        slideFrom: idx === 0 ? 'left' : 'right',
        activeGlow: activeStage === 2,
        anomalyBadge: true,
      });
    });
  }

  // GROUP 4: 富时中国 A50 (Full-Width Clean Hero Stat Card, NO chart, NO price)
  drawGroupHeader(a50Y, 'A股风向标', timing.a50Start, activeStage === 3);
  if (localF >= timing.a50Start) {
    const p = getCardEnterProgress(localF, timing.a50Start, 16);
    const e = easeOutCubic(p);
    const tx = xLeft;
    const ty = a50Y + labelH;
    const tw = fullW;
    const th = a50CardH;
    const a50Pct = data.a50Hero.changePct;
    const isUp = a50Pct >= 0;
    const pctColor = a50Pct === 0 ? '#FACC15' : isUp ? '#F87171' : '#34D399';
    const sign = isUp ? '+' : '';

    ctx.save();
    ctx.globalAlpha = clamp(p * 1.5, 0, 1);
    ctx.translate(0, lerp(28, 0, e));

    if (activeStage === 3) {
      ctx.shadowColor = 'rgba(250, 204, 21, 0.24)';
      ctx.shadowBlur = 26;
    }
    const heroBg = ctx.createLinearGradient(tx, ty, tx + tw, ty + th);
    heroBg.addColorStop(0, '#131620');
    heroBg.addColorStop(1, '#080A10');
    ctx.fillStyle = heroBg;
    roundRect(ctx, tx, ty, tw, th, 18);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = activeStage === 3 ? '#FACC15' : 'rgba(250, 204, 21, 0.42)';
    ctx.lineWidth = activeStage === 3 ? 2.2 : 1.5;
    ctx.stroke();

    // Gold top rim sheen
    const topRim = ctx.createLinearGradient(tx + 24, ty, tx + tw - 24, ty);
    topRim.addColorStop(0, 'rgba(250, 204, 21, 0)');
    topRim.addColorStop(0.5, 'rgba(250, 204, 21, 0.65)');
    topRim.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = topRim;
    ctx.fillRect(tx + 24, ty + 1, tw - 48, 2);

    // Left gold bar
    ctx.fillStyle = '#FACC15';
    roundRect(ctx, tx + 3, ty + 22, 6, th - 44, 3);
    ctx.fill();

    // Left label block
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `900 38px ${FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(data.a50Hero.name, tx + 32, ty + th * 0.39);

    ctx.font = `600 22px ${MONO}, ${FONT}`;
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('SGX 富时A50期指 · 实时涨跌幅', tx + 32, ty + th * 0.71);

    // Right oversized tabular percentage + dynamic animated trend arrow
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `900 68px ${MONO}`;
    ctx.fillStyle = pctColor;
    ctx.fillText(`${sign}${a50Pct.toFixed(2)}%`, tx + tw - 120, ty + th * 0.52);

    drawAnimatedTrendArrow(
      ctx,
      tx + tw - 62,
      ty + th * 0.5,
      isUp,
      localF,
      0.42,
      80
    );

    ctx.restore();
  }
}

/**
 * Scene: market_chrono_board
 * Ordered Progressive Global Market Board:
 * - Supports V5.1 `centered_compact_pct` (zero charts, zero concrete prices, zero verbose text)
 * - Preserves classic & V5 intraday chart modes 100% intact for all historical episodes.
 */
export function renderMarketChronoBoardScene(
  rc: SceneRenderContext,
  data: MarketBoardSceneData
): void {
  if (data.boardLayout === 'centered_compact_pct' || data.hideIntradayCharts) {
    renderCenteredCompactPctBoard(rc, data);
    return;
  }

  const { ctx, frame, localFrame: localF, timeline, episode } = rc;
  const { width, height, totalFrames } = timeline;
  const timing = resolveMarketBoardTiming(data.timing);
  const isLight = data.theme === 'light';
  const minimalHeader = Boolean(data.minimalHeader || data.centeredHeroTitle);

  const safeInset = Boolean(data.safeInset);
  const polished = Boolean(data.polished || safeInset);

  ctx.fillStyle = isLight ? '#FFFFFF' : minimalHeader || safeInset ? '#000000' : '#090D14';
  ctx.fillRect(0, 0, width, height);

  // Subtle grid background
  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.035)' : 'rgba(255, 255, 255, 0.026)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 60) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 60) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Dedicated 4-side Douyin-safe & polished obsidian layout branch
  if (safeInset) {
    const activeStage =
      localF >= timing.a50Start
        ? 3
        : localF >= timing.commodityStart
          ? 2
          : localF >= timing.asiaStart
            ? 1
            : 0;

    // Soft visual-guidance ambient spotlight following active row
    const spotYTargets = [367, 750, 1073, 1455];
    const spotColors = [
      'rgba(56, 189, 248, 0.12)',
      'rgba(52, 211, 153, 0.12)',
      'rgba(245, 158, 11, 0.12)',
      'rgba(251, 191, 36, 0.16)',
    ];
    const spotY = spotYTargets[activeStage];
    const aura = ctx.createRadialGradient(width / 2, spotY, 40, width / 2, spotY, 560);
    aura.addColorStop(0, spotColors[activeStage]);
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);

    // Full-bleed top hairline progress + symmetrical safe-margin card grid
    const padX = data.safeMarginX ?? 36;
    const fullW = width - padX * 2;
    const gap = 16;
    const colW = (fullW - gap) / 2;
    const xLeft = padX;
    const xRight = padX + colW + gap;

    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, 8, width, 5);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(0, 8, Math.max(12, width * progress), 5);

    // Refined Brush Hero Title inside safe top lane (+ optional exact HH:MM timestamp line below)
    const heroTitle = data.centeredHeroTitle ?? episode.title;
    const ribbonW = Math.min(890, fullW - 20);
    if (data.heroTimestamp) {
      drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, false, 70, 66, ribbonW);

      const tsAlpha = easeOutCubic(clamp((localF - 4) / 10, 0, 1));
      ctx.save();
      ctx.globalAlpha = tsAlpha;
      ctx.font = `800 23px ${MONO}, ${FONT}`;
      const tsText = data.heroTimestamp;
      const textW = ctx.measureText(tsText).width;
      const pillW = Math.min(fullW - 24, textW + 52);
      const pillH = 36;
      const pillX = (width - pillW) * 0.5;
      const pillY = 114;

      ctx.fillStyle = 'rgba(7, 10, 18, 0.94)';
      roundRect(ctx, pillX, pillY, pillW, pillH, 18);
      ctx.fill();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.52)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Crisp live gold-amber indicator dot on left
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(pillX + 20, pillY + pillH * 0.5, 4.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FEF08A';
      ctx.fillText(tsText, pillX + 34, pillY + pillH * 0.5 + 1);
      ctx.restore();
    } else {
      drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, false, 104, 76, ribbonW);
    }

    const showAxisBounds = Boolean(data.showAxisBounds);
    const hideAvgLine = Boolean(data.hideAvgLine);

    // PART 1: US Markets (y = 158..340, summary y = 350..536)
    const usActive = activeStage === 0;
    drawCleanIndexCard(ctx, xLeft, 158, colW, 182, data.usIndices[0], localF, timing.usStart, 'left', {
      light: false,
      polished: true,
      activeGlow: usActive,
      showAxisBounds,
      hideAvgLine,
    });
    drawCleanIndexCard(ctx, xRight, 158, colW, 182, data.usIndices[1], localF, timing.usStart + 4, 'right', {
      light: false,
      polished: true,
      activeGlow: usActive,
      showAxisBounds,
      hideAvgLine,
    });
    drawTypewriterSummaryStrip(
      ctx,
      xLeft,
      350,
      fullW,
      186,
      '#FBBF24',
      data.usHeadline,
      data.usReason,
      localF,
      timing.usStart + 4,
      timing.usStart + 4,
      timing.usStart + 4,
      40,
      35,
      undefined,
      false,
      true,
      usActive,
      true,
      50
    );

    // PART 2: Asia Open (y = 550..732, summary y = 742..928)
    const asiaActive = activeStage === 1;
    drawCleanIndexCard(ctx, xLeft, 550, colW, 182, data.asiaIndices[0], localF, timing.asiaStart, 'left', {
      light: false,
      polished: true,
      activeGlow: asiaActive,
      showAxisBounds,
      hideAvgLine,
    });
    drawCleanIndexCard(ctx, xRight, 550, colW, 182, data.asiaIndices[1], localF, timing.asiaStart + 4, 'right', {
      light: false,
      polished: true,
      activeGlow: asiaActive,
      showAxisBounds,
      hideAvgLine,
    });
    drawTypewriterSummaryStrip(
      ctx,
      xLeft,
      742,
      fullW,
      186,
      '#34D399',
      data.asiaHeadline,
      data.asiaReason,
      localF,
      timing.asiaStart + 4,
      timing.asiaStart + 4,
      timing.asiaStart + 4,
      40,
      35,
      undefined,
      false,
      true,
      asiaActive,
      true,
      50
    );

    // PART 3: Commodities (y = 942..1304, height = 362)
    const comActive = activeStage === 2;
    const thresholdPct = data.anomalyThresholdPct ?? 2.5;
    if (data.commodityDisplayMode === 'baseline_plus_anomalies') {
      drawBaselinePlusAnomaliesCommodityCard(
        ctx,
        xLeft,
        942,
        fullW,
        362,
        data,
        thresholdPct,
        localF,
        timing.commodityStart,
        comActive
      );
    } else {
      const anomalies = selectAnomalousCommodities(data.commodityWatchlist, thresholdPct);
      const anomCharts = anomalies
        .map((a) => data.commodityCharts[a.id])
        .filter((c): c is CleanIndexChartItem => Boolean(c));

      if (anomCharts.length >= 2) {
        drawCleanIndexCard(ctx, xLeft, 942, colW, 362, anomCharts[0], localF, timing.commodityStart, 'left', {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine,
        });
        drawCleanIndexCard(ctx, xRight, 942, colW, 362, anomCharts[1], localF, timing.commodityStart + 4, 'right', {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine,
        });
      } else if (anomCharts.length === 1) {
        drawCleanIndexCard(ctx, xLeft, 942, fullW, 362, anomCharts[0], localF, timing.commodityStart, 'up', {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine,
        });
      } else {
        drawCompactPolishedCommodityCard(
          ctx,
          xLeft,
          942,
          fullW,
          362,
          data,
          thresholdPct,
          localF,
          timing.commodityStart,
          comActive
        );
      }
    }

    // PART 4: A50 Oversized Hero Card (y = 1318..1786, height = 468, leaving 134px bottom safe space)
    drawCleanIndexCard(ctx, xLeft, 1318, fullW, 468, data.a50Hero, localF, timing.a50Start, 'bottom', {
      accentColorOverride: '#FBBF24',
      heroShapeNote: data.a50Hero.intradayShapeNote,
      heroInstantReveal: true,
      light: false,
      polished: true,
      activeGlow: activeStage === 3,
      showAxisBounds,
      hideAvgLine,
    });
    return;
  }

  if (minimalHeader) {
    // Slim hairline progress at very top + ONLY the large animated brush hero title
    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(56, 18, width - 112, 4);
    ctx.fillStyle = isLight ? '#C8342A' : '#FACC15';
    ctx.fillRect(56, 18, Math.max(12, (width - 112) * progress), 4);

    const heroTitle = data.centeredHeroTitle ?? episode.title;
    drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, isLight);
  } else {
    drawHeaderProgress(ctx, {
      frame,
      totalFrames,
      width,
      seriesTitle: episode.seriesTitle,
      tag: data.headerTag ?? 'MARKETS · 涨跌幅与全天分时',
      dark: !isLight,
    });

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 24px ${MONO}, ${FONT}`;
    ctx.fillStyle = isLight ? '#475569' : '#94A3B8';
    ctx.fillText(data.sectionLabel, 40, 112);
  }

  const colW = 488;
  const gap = 24;
  const xLeft = 40;
  const xRight = 40 + colW + gap;
  const fullW = width - 80;
  const yShift = minimalHeader ? 12 : 0;

  // High-contrast strip accent colors
  const usStripAccent = isLight ? '#B45309' : '#FBBF24';
  const asiaStripAccent = isLight ? '#047857' : '#34D399';
  const comStripAccent = isLight ? '#C2410C' : '#F59E0B';
  const a50Accent = isLight ? '#B45309' : '#FBBF24';

  // PART 1: US Markets (Row 1) + Highlighted Typewriter Summary
  drawCleanIndexCard(
    ctx,
    xLeft,
    148 + yShift,
    colW,
    260 - (minimalHeader ? 6 : 0),
    data.usIndices[0],
    localF,
    timing.usStart,
    'left',
    { light: isLight, polished }
  );
  drawCleanIndexCard(
    ctx,
    xRight,
    148 + yShift,
    colW,
    260 - (minimalHeader ? 6 : 0),
    data.usIndices[1],
    localF,
    timing.usStart + 4,
    'right',
    { light: isLight, polished }
  );

  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    418 + (minimalHeader ? 6 : 0),
    fullW,
    minimalHeader ? 162 : 168,
    usStripAccent,
    data.usHeadline,
    data.usReason,
    localF,
    timing.usHeadlineFrame,
    timing.usTypeStart,
    timing.usTypeEnd,
    41,
    33,
    timing.asiaStart,
    isLight,
    polished
  );

  // PART 2: Asia Open (Row 2, y=598..846) + Typewriter Summary (y=856..1002)
  drawCleanIndexCard(
    ctx,
    xLeft,
    598,
    colW,
    248,
    data.asiaIndices[0],
    localF,
    timing.asiaStart,
    'left',
    { light: isLight, polished }
  );
  drawCleanIndexCard(
    ctx,
    xRight,
    598,
    colW,
    248,
    data.asiaIndices[1],
    localF,
    timing.asiaStart + 4,
    'right',
    { light: isLight, polished }
  );

  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    856,
    fullW,
    148,
    asiaStripAccent,
    data.asiaHeadline,
    data.asiaReason,
    localF,
    timing.asiaStart + 10,
    timing.asiaTypeStart,
    timing.asiaTypeEnd,
    39,
    32,
    undefined,
    isLight,
    polished
  );

  // PART 3: Anomalous Commodities Only (Row 3, y=1014..1254)
  const thresholdPct = data.anomalyThresholdPct ?? 2.5;
  const anomalies = selectAnomalousCommodities(data.commodityWatchlist, thresholdPct);
  const anomCharts = anomalies
    .map((a) => data.commodityCharts[a.id])
    .filter((c): c is CleanIndexChartItem => Boolean(c));

  if (anomCharts.length >= 2) {
    drawCleanIndexCard(
      ctx,
      xLeft,
      1014,
      colW,
      240,
      anomCharts[0],
      localF,
      timing.commodityStart,
      'left',
      { light: isLight, polished }
    );
    drawCleanIndexCard(
      ctx,
      xRight,
      1014,
      colW,
      240,
      anomCharts[1],
      localF,
      timing.commodityStart + 4,
      'right',
      { light: isLight, polished }
    );
  } else if (anomCharts.length === 1) {
    drawCleanIndexCard(
      ctx,
      xLeft,
      1014,
      fullW,
      240,
      anomCharts[0],
      localF,
      timing.commodityStart,
      'up',
      { light: isLight, polished }
    );
  } else {
    drawCalmCommoditiesCard(
      ctx,
      xLeft,
      1014,
      fullW,
      240,
      data,
      thresholdPct,
      localF,
      timing.commodityStart,
      isLight,
      minimalHeader
    );
  }

  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    1264,
    fullW,
    148,
    comStripAccent,
    data.commodityHeadline,
    data.commodityReason,
    localF,
    timing.commodityStart + 10,
    timing.commodityTypeStart,
    timing.commodityTypeEnd,
    39,
    32,
    undefined,
    isLight,
    polished
  );

  // PART 4: A50 Full-Width Oversized Hero Row (y=1420..1882, height=462)
  drawCleanIndexCard(ctx, xLeft, 1420, fullW, 462, data.a50Hero, localF, timing.a50Start, 'bottom', {
    accentColorOverride: a50Accent,
    heroShapeNote: data.a50Hero.intradayShapeNote,
    heroNoteStartFrame: timing.a50NoteStart,
    heroNoteEndFrame: timing.a50NoteEnd,
    light: isLight,
    polished,
  });
}
