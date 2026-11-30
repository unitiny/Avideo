/// <reference types="node" />

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type {
  CleanIndexChartItem,
  DailyCandle,
  DanmakuItem,
  EpisodeManifest,
  HookLibraryEntry,
  HookLibraryManifest,
  MarketBoardSceneData,
  MarketCommodityWatchItem,
} from '../src/video/engine/schema.ts';
import { DEFAULT_MARKET_BOARD_TIMING } from '../src/video/engine/timeline.ts';
import { getBuiltinRecipe, listBuiltinRecipes } from '../src/video/engine/recipes.ts';
import { defaultStylePackRegistry, formatStylePackKey } from '../src/video/engine/styles.ts';
import { isEpisodeFrozen } from '../src/video/engine/freeze.ts';
import type { VerifiedMarketBundle } from './fetch-market-data.ts';
import { validateEpisodeManifest } from './validate-episode.ts';

export interface CreateEpisodeInput {
  date: string;
  id?: string;
  hook: HookLibraryEntry;
  market?: VerifiedMarketBundle;
  recipeId?: string;
  stylePack?: string;
  category?: string;
  tags?: string[];
  title?: string;
}

function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shortDateLabel(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  return `${Number(match[2])}.${Number(match[3])}`;
}

function fmtPct(pct: number): string {
  const rounded = Math.round(pct * 100) / 100;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(2)}%`;
}

function makeSafePlaceholderChart(
  id: string,
  name: string,
  basePrice: number,
  changePct: number,
  color: string
): CleanIndexChartItem {
  const decimals = basePrice < 20 ? 3 : basePrice < 200 ? 2 : 1;
  const round = (v: number) => {
    const f = 10 ** decimals;
    return Math.round(v * f) / f;
  };

  const dailyCandles: DailyCandle[] = [];
  let cursor = basePrice;
  for (let i = 0; i < 4; i++) {
    const open = round(cursor);
    const close = round(cursor * (1 + (i % 2 === 0 ? -0.004 : 0.003)));
    const high = round(Math.max(open, close) * 1.006);
    const low = round(Math.min(open, close) * 0.994);
    dailyCandles.push({ open, high, low, close });
    cursor = close;
  }

  const lastOpen = round(cursor * (1 + (changePct * 0.35) / 100));
  const lastClose = round(cursor * (1 + changePct / 100));
  const lastHigh = round(Math.max(lastOpen, lastClose) * 1.005);
  const lastLow = round(Math.min(lastOpen, lastClose) * 0.995);
  dailyCandles.push({ open: lastOpen, high: lastHigh, low: lastLow, close: lastClose });

  const points: number[] = Array.from({ length: 48 }, (_, idx) => {
    const t = idx / 47;
    const wave = Math.sin(t * Math.PI * 2.5) * 0.12 * (1 - t);
    const val = changePct * (0.35 + 0.65 * t) + wave;
    return Math.round(val * 100) / 100;
  });
  points[47] = Math.round(changePct * 100) / 100;

  const volumes: number[] = Array.from({ length: 48 }, (_, idx) => {
    const u = idx / 47;
    const uCurve = 0.25 + 0.65 * Math.pow(2 * u - 1, 2);
    return Math.round(Math.max(0.12, Math.min(1.0, uCurve)) * 100) / 100;
  });

  return {
    id,
    name,
    changePct: Math.round(changePct * 100) / 100,
    color,
    dailyCandles,
    points,
    volumes,
  };
}

function buildPlaceholderMarketBoard(dateLabel: string): MarketBoardSceneData {
  const nasdaq = makeSafePlaceholderChart('nasdaq', '纳斯达克 IXIC', 22600, -1.25, '#38BDF8');
  const sox = makeSafePlaceholderChart('sox', '费城半导体 SOX', 8400, -1.85, '#2DD4BF');
  const kospi = makeSafePlaceholderChart('kospi', '韩国 KOSPI', 4870, -0.95, '#34D399');
  const nikkei = makeSafePlaceholderChart('nikkei', '日经 225', 56400, -1.1, '#A78BFA');
  const gold = makeSafePlaceholderChart('gold', 'COMEX 黄金 GOLD', 3520, -2.85, '#34D399');
  const crude: MarketCommodityWatchItem = {
    id: 'crude-oil',
    name: 'WTI 原油',
    code: '$83.00/bbl',
    priceText: '$83.00',
    changePct: 0.32,
    note: '平盘无异动（占位示例，待替换实盘）',
  };
  const a50Base = makeSafePlaceholderChart('a50', '富时中国 A50', 12520, -0.68, '#FBBF24');

  return {
    headerTag: 'MARKETS · 全天分时与日K',
    sectionLabel: `GLOBAL MARKETS · ${dateLabel} 实盘待灌入占位模板`,
    usHeadline: '隔夜美股科技与半导体走弱（待填充实盘归因）',
    usReason: '【待填充】请运行 fetch-market-data.ts 后依据隔夜消息面补齐客观归因。',
    usIndices: [nasdaq, sox],
    asiaHeadline: '亚太主要股指早盘联动消化（待填充实盘归因）',
    asiaReason: '【待填充】请根据日韩权重与汇率变化补充客观传导说明。',
    asiaIndices: [kospi, nikkei],
    commodityHeadline: '大宗商品异动筛选（WTI原油平盘已过滤 · 占位）',
    commodityReason: '【待填充】请依据 market_audit.md 核验后的异动大宗品种填写客观驱动。',
    anomalyThresholdPct: 2.5,
    commodityWatchlist: [
      {
        id: 'gold',
        name: 'COMEX 黄金',
        code: '$3,520/oz',
        priceText: '$3,520',
        changePct: -2.85,
        note: '占位示例 · 请替换为实盘核验数据',
      },
      crude,
    ],
    commodityCharts: {
      gold,
    },
    a50Hero: {
      ...a50Base,
      intradayShapeNote: '分时状态：占位示例曲线，请运行 fetch-market-data.ts 注入实盘 A50 分时',
    },
    timing: { ...DEFAULT_MARKET_BOARD_TIMING },
  };
}

function buildMarketBoardFromVerified(
  dateLabel: string,
  market: VerifiedMarketBundle
): MarketBoardSceneData {
  const [nasdaq, sox] = market.usIndices;
  const [kospi, nikkei] = market.asiaIndices;

  const usDirection =
    nasdaq.changePct <= -1.5 || sox.changePct <= -2.0
      ? '承压走低'
      : nasdaq.changePct >= 1.5 || sox.changePct >= 2.0
        ? '共振走强'
        : '震荡分化';

  const asiaDirection =
    kospi.changePct <= -1.0 && nikkei.changePct <= -1.0
      ? '同步低开承压'
      : kospi.changePct >= 1.0 && nikkei.changePct >= 1.0
        ? '携手温和走高'
        : '盘面结构分化';

  const filteredNames = market.filteredOut.map((f) => f.name).slice(0, 2).join('/');
  const commodityHeadline =
    market.anomalies.length > 0
      ? filteredNames
        ? `大宗商品显著异动（${filteredNames}平盘已过滤）`
        : '大宗商品盘面波动放大'
      : '大宗商品整体平盘震荡（无超阈值异动）';

  const commoditySummary =
    market.anomalies.length > 0
      ? market.anomalies
          .slice(0, 2)
          .map((item) => `${item.name} ${fmtPct(item.changePct)}`)
          .join('，') + '，【待补充】请结合隔夜宏观与库存消息完善客观归因。'
      : '【待补充】主流大宗均未触发异动阈值，可简要交代美元与避险情绪变化。';

  return {
    headerTag: 'MARKETS · 全天分时与日K',
    sectionLabel: `GLOBAL MARKETS · ${dateLabel} 实盘日K与全天真实分时核对`,
    usHeadline: `隔夜纳斯达克与费半${usDirection}`,
    usReason: `纳指 ${fmtPct(nasdaq.changePct)}、费半 ${fmtPct(sox.changePct)}，【待补充】请结合隔夜财报/宏观预期完善客观归因。`,
    usIndices: market.usIndices,
    asiaHeadline: `亚太科技权重早盘${asiaDirection}`,
    asiaReason: `韩国 KOSPI ${fmtPct(kospi.changePct)}、日经225 ${fmtPct(nikkei.changePct)}，【待补充】请补充日韩权重传导细节。`,
    asiaIndices: market.asiaIndices,
    commodityHeadline,
    commodityReason: commoditySummary,
    anomalyThresholdPct: market.thresholdPct,
    commodityWatchlist: market.commodityWatchlist,
    commodityCharts: market.commodityCharts,
    a50Hero: market.a50Hero,
    timing: { ...DEFAULT_MARKET_BOARD_TIMING },
  };
}

function buildHookDanmakuItems(
  hook: HookLibraryEntry,
  dateLabel: string,
  market?: VerifiedMarketBundle
): DanmakuItem[] {
  const slots = hook.danmakuSlots.slice(0, 5);

  let texts: string[];
  if (market) {
    const [nasdaq, sox] = market.usIndices;
    const [kospi, nikkei] = market.asiaIndices;
    const topAnomalies = market.anomalies.slice(0, 2);
    const commodityLine =
      topAnomalies.length >= 2
        ? `💥 ${topAnomalies[0].name.replace(/COMEX |纽约/, '')} ${fmtPct(topAnomalies[0].changePct)} · ${topAnomalies[1].name.replace(/COMEX |纽约/, '')} ${fmtPct(topAnomalies[1].changePct)}`
        : topAnomalies.length === 1
          ? `💥 ${topAnomalies[0].name} ${fmtPct(topAnomalies[0].changePct)}`
          : '💥 大宗商品平盘窄幅震荡';

    texts = [
      `${dateLabel} 盘前第一信号 · 重点观察`,
      `⚠️ 纳指 ${fmtPct(nasdaq.changePct)} · 费半 ${fmtPct(sox.changePct)}`,
      commodityLine,
      `🌏 日经 ${fmtPct(nikkei.changePct)} · 韩股 ${fmtPct(kospi.changePct)}`,
      `📊 A50 最新 ${fmtPct(market.a50Hero.changePct)} · 看早盘承接`,
    ];
  } else {
    texts = [
      `${dateLabel} 盘前第一信号 · 待填实盘`,
      '⚠️ 纳指 / 费半隔夜行情待更新',
      '💥 大宗异动品种核验后填入',
      '🌏 日经 / 韩股早盘动向待更新',
      '📊 A50 盘前锚点 · 观察开盘量能',
    ];
  }

  return slots.map((slot, idx) => ({
    text: texts[idx] ?? `${dateLabel} 核心风向信号`,
    color: slot.defaultColor,
    y: slot.y,
    fontSize: Math.max(48, slot.fontSize),
    speed: slot.speed,
    offset: slot.offset,
    delay: idx === 0 ? 0 : idx + 1,
  }));
}

export function buildEpisodeManifest(input: CreateEpisodeInput): EpisodeManifest {
  const { date, hook, market } = input;
  const recipe = getBuiltinRecipe(input.recipeId ?? 'morning-brief-classic');
  if (!recipe) {
    const validIds = listBuiltinRecipes()
      .map((r) => r.id)
      .join(', ');
    throw new Error(`未找到配方 recipeId="${input.recipeId}"，可用配方：[${validIds}]`);
  }

  const requestedStyleRef = input.stylePack ?? recipe.defaultStylePack;
  const resolvedStyleDef = defaultStylePackRegistry.resolveRef(requestedStyleRef);
  const pinnedStylePack = formatStylePackKey(resolvedStyleDef.id, resolvedStyleDef.version);

  const episodeId = input.id?.trim() || date;
  const dateLabel = shortDateLabel(date);
  const marketBoard = market
    ? buildMarketBoardFromVerified(dateLabel, market)
    : buildPlaceholderMarketBoard(dateLabel);
  const danmakuItems = buildHookDanmakuItems(hook, dateLabel, market);

  const a50Open = market ? Math.round(market.a50Hero.changePct * 100) / 100 : -0.68;
  const pivotVal = Math.round((a50Open - 0.35) * 100) / 100;
  const steadyPath = [
    pivotVal,
    Math.round((pivotVal + 0.55) * 100) / 100,
    Math.round((pivotVal + 0.72) * 100) / 100,
    Math.round((pivotVal + 0.85) * 100) / 100,
  ];
  const weakPath = [
    pivotVal,
    Math.round((pivotVal - 0.3) * 100) / 100,
    Math.round((pivotVal - 0.48) * 100) / 100,
    Math.round((pivotVal - 0.42) * 100) / 100,
  ];

  const nowIso = new Date().toISOString();
  const isGeopolitics = recipe.category === 'geopolitics';

  const scenes: EpisodeManifest['scenes'] = recipe.scenes.map((bp, idx) => {
    const sceneId = `${recipe.id}-${bp.idPrefix}-${idx + 1}`;
    const baseMeta = {
      id: sceneId,
      rendererVersion: bp.rendererVersion,
      durationFrames: bp.durationFrames,
      ...(bp.stylePack ? { stylePack: bp.stylePack } : {}),
    };

    if (bp.kind === 'hook_live_video') {
      return {
        ...baseMeta,
        kind: 'hook_live_video',
        title: isGeopolitics
          ? '2.6秒突发态势开屏：核心信号弹幕 → 光刃切入'
          : '2.6秒极速开屏：波普动效 + 精炼大字弹幕 → 光刃清屏',
        subtitle: `${hook.label} + ${danmakuItems.length}道大字核心弹幕 + 极速清屏转场`,
        editorialCraft: '零废话极速进场 + 弹幕避让禁区停泊 + 立体波普标题扫光 + 光刃闭幕转场',
        focusGoal: '2.6 秒内完成强紧迫感吸睛、核心行情速览与干净清屏转场，不耗费观众耐心',
        data: {
          hookId: hook.id,
          videoSrc: hook.videoSrc,
          posterSrc: hook.posterSrc,
          sample: { ...hook.sample },
          memeTitle: isGeopolitics ? '突发态势速览' : '今天很关键',
          wordmark: {
            badgeText: `● ${dateLabel} ${isGeopolitics ? '突发地缘简报' : '盘前第一信号'}`,
            leftText: isGeopolitics ? '突发' : '今天',
            stampText: isGeopolitics ? '紧' : '很',
            heroText: isGeopolitics ? '聚焦' : '关键',
            exclaimText: '!!',
          },
          forbiddenZones: hook.forbiddenZones.map((z) => ({ ...z })),
          danmakuItems,
        },
      };
    }

    if (bp.kind === 'market_chrono_board') {
      return {
        ...baseMeta,
        kind: 'market_chrono_board',
        title: isGeopolitics
          ? '全球股指与能源/避险大宗联动反应看板'
          : '按开盘时序拆解全球实盘日 K 与全天真实分时（+1秒停顿版）',
        subtitle: '美股→1秒停顿→亚太→异动大宗（过滤平盘）→富时A50收尾多停1秒',
        editorialCraft: '多源交叉核验日K与5m分时曲线 + 逐字消息面归因打字机 + A50 展毕充足停留窗',
        focusGoal: '100% 对齐交易所真实日K与分时走向，客观呈现外盘传导与 A50 盘前定位',
        data: {
          ...marketBoard,
          theme: resolvedStyleDef.tokens.mode,
          safeInset: bp.rendererVersion >= 2 || recipe.id === 'morning-brief-v5',
          polished: bp.rendererVersion >= 2 || recipe.id === 'morning-brief-v5',
          ...(recipe.id === 'morning-brief-v5' ? { showAxisBounds: true } : {}),
        },
      };
    }

    if (bp.kind === 'animated_poster_stage') {
      return {
        ...baseMeta,
        kind: 'animated_poster_stage',
        title: `${dateLabel} ${bp.role}`,
        subtitle: 'V5 原图纯净滑入/静停/滑出展示（无遮挡无画框）',
        editorialCraft: '原图完整呈现 + 平滑整图出入场动效',
        focusGoal: '让观众完整阅读信息海报原图，不添加干扰性框选与遮挡',
        data: {
          theme: 'dark',
          themeFx: 'cyber_compute',
          presentationStyle: 'v5_clean_slide',
          headerTag: bp.idPrefix.toUpperCase(),
          kicker: bp.role,
          headline: `${dateLabel} 事件海报原图`,
          imageSrc: hook.posterSrc,
          accentColor: resolvedStyleDef.tokens.accentPrimary,
          bottomTicker: '',
          beats: [],
        },
      };
    }

    if (bp.kind === 'event_flow_funnel') {
      return {
        ...baseMeta,
        kind: 'event_flow_funnel',
        title: isGeopolitics
          ? '地缘风险传导链：【待填充能源/航运/资产影响】'
          : '事件 01 资金流向图：【待填充核心宏观/流动性主线】',
        subtitle: '无交叉多路箭头指向核心资金变量 × 客观承接观察窗提示',
        editorialCraft: '分道不交叉贝塞尔箭头 + 荧光笔重点提示',
        focusGoal: '清晰呈现资金流向与情绪传导路径，保持客观审慎',
        data: {
          headerTag: isGeopolitics ? 'IMPACT · 风险传导链' : 'EVENT 01 · 资金图谱',
          kicker: isGeopolitics ? '01 · 突发事件如何向全球市场传导？' : '01 · 今日盘面核心资金变量是什么？',
          bigHeadline: isGeopolitics ? '【待填】核心地缘与安全冲击标题' : '【待填】核心流动性事件标题',
          subTag: '【待填】隔夜资金动向 × 市场成交额背景',
          flows: [
            { from: '外围科技/权重', pct: fmtPct(marketBoard.usIndices[0].changePct) },
            { from: '亚太/大宗联动', pct: fmtPct(marketBoard.asiaIndices[0].changePct) },
            { from: 'A 股场内量能', pct: '待填昨日成交额' },
          ],
          funnelLabel: isGeopolitics ? '核心风险聚焦\n【待填充】' : '核心资金焦点\n【待填充】',
          bigStatText: '待填关键指标',
          bigStatColor: '#059669',
          ashareContext: '【待填充】结合昨日涨跌停家数与成交额变化客观交代情绪背景',
          highlightLine1: '先观察开盘前 30 分钟资金承接力度',
          highlightLine2: '量能未确认前宜偏谨慎观察，忌盲目抄底',
          bottomCaption: '【待填充】一句客观纪律总结（不含主观涨跌断言）',
          actionRule: '开盘前 30 分钟先观察量能与承接变化 · 控制节奏、忌盲目追高',
        },
      };
    }

    if (bp.kind === 'event_dual_spotlight') {
      return {
        ...baseMeta,
        kind: 'event_dual_spotlight',
        title: '事件 02 双焦聚光切分：【待填景气逻辑 vs 风险对照】',
        subtitle: '先聚焦左侧中期景气线索 → 再切右侧兑现风险提示',
        editorialCraft: 'Focus-and-Dim 局部压暗切分 + 物理审慎印章',
        focusGoal: '客观区分基本面景气主线与短期情绪炒作风险，守住审慎边界',
        data: {
          headerTag: 'EVENT 02 · 聚光切分',
          kicker: '02 · 热门板块如何客观区分？',
          headline: '中期景气线索 vs 短期兑现风险',
          switchFrame: 70,
          stampFrame: 90,
          leftFocus: {
            bigNumber: '【待填指标】',
            title: '【待填】左侧景气支撑逻辑',
            bullets: [
              '【待填】产业供需或订单客观事实 1',
              '【待填】相关细分环节观察线索 2',
            ],
          },
          rightFocus: {
            target: '【待填】风险对照标的/题材',
            warning: '【待填】公告澄清或业绩尚未兑现\n短期波动存在较大不确定性',
            stamp: '需审慎核验',
          },
          footerLine1: '规律总结：具备景气支撑的方向可保持跟踪',
          footerLine2: '但情绪承压阶段不宜盲目追高',
          objectiveTakeaway: '规律总结：景气逻辑可跟踪观察，但在市场承压环境下不宜盲目追高',
        },
      };
    }

    if (bp.kind === 'event_timeline') {
      return {
        ...baseMeta,
        kind: 'event_timeline',
        title: isGeopolitics
          ? '局势演进时间轴：【待填充关键安全与外交通报节点】'
          : '事件 03 产业催化时间轴：【待填充近期关键节点】',
        subtitle: '按时间顺序列出核心演进节点 × 提示情绪波动与分歧风险',
        editorialCraft: '去框化悬浮时间条 + 保守节奏提示横幅',
        focusGoal: '理清事件先后顺序，提示一致预期下的分歧风险',
        data: {
          headerTag: isGeopolitics ? 'TIMELINE · 局势脉络' : 'EVENT 03 · 催化节奏',
          kicker: isGeopolitics ? '03 · 关键事件节点梳理' : '03 · 产业催化时间轴梳理',
          headline: isGeopolitics ? '关键节点密集，密切跟踪后续落地' : '催化节点明确，缩量期忌追一致',
          milestones: [
            { num: '节点 1', desc: '【待填】第一阶段关键事件或表态' },
            { num: '节点 2', desc: '【待填】核心重点观察窗口', highlight: true },
            { num: '节点 3', desc: '【待填】后续市场验证与风险出清期' },
          ],
          bannerHeadline: '关键节点可跟踪 · 缩量忌追情绪一致',
          bannerSubline: '【待填】核心观察指标（注意波动与分歧风险）',
          tacticalWord: '关键催化与风险节点密集，操作宜偏保守观察、以量能承接为锚',
        },
      };
    }

    if (bp.kind === 'text_summary_board') {
      return {
        ...baseMeta,
        kind: 'text_summary_board',
        title: `${dateLabel} 一图全景纯文字汇总`,
        subtitle: '整页滑入 + 动态风格令牌排版 + 异动涨跌幅自动高亮',
        editorialCraft: '动态 StylePack 驱动的极简大字号全景汇总卡片',
        focusGoal: '3 秒截图收藏当日全盘要点，强化完播与复看价值',
        data: {
          theme: 'dark',
          safeInset: true,
          headerTag: `${dateLabel} · 全景汇总`,
          title: `${dateLabel} ${isGeopolitics ? '专题核心汇总' : '盘前全景汇总'}`,
          subtitleCue: `${recipe.label} · 截图留存观察清单`,
          anomalyThresholdPct: 2.5,
          sections: [
            {
              id: 'sec-macro',
              indexLabel: '01',
              title: '外盘与大宗核心脉络',
              accentColor: resolvedStyleDef.tokens.accentPrimary,
              enterFrame: 0,
              rows: [
                {
                  label: '隔夜美股',
                  text: `纳指 ${fmtPct(marketBoard.usIndices[0].changePct)}，费半 ${fmtPct(marketBoard.usIndices[1].changePct)}`,
                  highlightAnomalies: true,
                },
                {
                  label: '早盘亚太',
                  text: `韩国 KOSPI ${fmtPct(marketBoard.asiaIndices[0].changePct)}，日经225 ${fmtPct(marketBoard.asiaIndices[1].changePct)}`,
                  highlightAnomalies: true,
                },
                {
                  label: '富时 A50',
                  text: `当前 ${fmtPct(marketBoard.a50Hero.changePct)}，重点盯 10:00 前 30 分钟量能承接`,
                  highlightAnomalies: true,
                },
              ],
            },
            {
              id: 'sec-focus',
              indexLabel: '02',
              title: isGeopolitics ? '局势与安全主线观察' : '当日主线与风险对照',
              accentColor: resolvedStyleDef.tokens.accentSecondary,
              enterFrame: 0,
              bullets: [
                { text: '【待填】核心正面催化 / 景气观察主线 1' },
                { text: '【待填】核心风险 / 公告澄清 / 外部扰动 2' },
              ],
              analysis: {
                label: '客观纪律',
                text: '以开盘前 30 分钟量能承接为观察锚点，不作主观涨跌断言，仅供信息参考。',
              },
            },
          ],
          footerNote: '客观市场规律梳理 · 仅供信息参考，不构成投资建议',
        },
      };
    }

    // Default: verdict_scenario
    return {
      ...baseMeta,
      kind: 'verdict_scenario',
      title: '客观规律总览 × 10:00 分化双情景推演',
      subtitle: '支撑线索与承压风险客观对照 × 强承接/弱震荡双情景分支（不作主观涨跌断言）',
      editorialCraft: '10:00 量能观察窗双路径分叉图 + 零遮挡标注',
      focusGoal: '客观总结市场多空因素与两种演化情景，守住审慎保守的研判边界',
      data: {
        headerTag: 'SUMMARY · 客观规律',
        title: `${dateLabel} 盘前客观规律梳理`,
        bullsHeading: '▲ 客观支撑线索',
        bearsHeading: '▼ 客观承压风险',
        bulls: [
          '【待填】核心产业景气度与中期逻辑线索',
          '【待填】近期密集催化节点与资金关注点',
          `A50 盘前定位 ${fmtPct(marketBoard.a50Hero.changePct)}，观察早盘承接强度`,
        ],
        bears: [
          `隔夜美股：纳指 ${fmtPct(marketBoard.usIndices[0].changePct)} / 费半 ${fmtPct(marketBoard.usIndices[1].changePct)}`,
          `亚太联动：日经 ${fmtPct(marketBoard.asiaIndices[1].changePct)} / 韩股 ${fmtPct(marketBoard.asiaIndices[0].changePct)}`,
          '【待填】场内缩量/跌停余震/公告澄清等风险因素',
        ],
        scenarioHeading: `${dateLabel} 早盘双情景演化对照（10:00 前30分钟量能为分水岭）`,
        openingLabel: '开盘消化外盘波动',
        pivotLabel: '10:00 量能观察窗',
        steadyBranchLabel: '情景 A：放量承接稳住 → 局部结构轮动',
        weakBranchLabel: '情景 B：缩量延续 → 偏防守弱震荡',
        scenarioTimeLabels: ['09:30', '10:00', '11:30', '14:00', '15:00'],
        scenarioBase: [a50Open, pivotVal],
        scenarioSteady: steadyPath,
        scenarioWeak: weakPath,
        verdictHeadline: '多空信号交织 · 盘前宜偏谨慎观察',
        verdictAction: '以 10:00 量能承接为锚点，景气主线可跟踪但不宜盲目追高',
        disclaimer: '客观市场规律梳理 · 仅供信息参考，不构成任何投资建议',
      },
    };
  });

  const resolvedTitle =
    input.title?.trim() ||
    (isGeopolitics
      ? `${dateLabel} 突发地缘与安全专题`
      : `${dateLabel} 盘前一览（${resolvedStyleDef.label}）`);

  const tags =
    input.tags && input.tags.length > 0
      ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
      : [...recipe.defaultTags];

  return {
    schemaVersion: 2,
    id: episodeId,
    date,
    title: resolvedTitle,
    seriesTitle: `${dateLabel} ${isGeopolitics ? '专题简报' : '盘前一览'}`,
    description: `${dateLabel} 基于配方「${recipe.label}」与风格包「${resolvedStyleDef.label} (${pinnedStylePack})」生成的版本隔离剧集。`,
    spec: {
      width: 1080,
      height: 1920,
      fps: 30,
      bpm: recipe.defaultBpm,
    },
    audio: {
      mood: recipe.defaultAudioMood,
      audioLogo: true,
    },
    stylePack: pinnedStylePack,
    metadata: {
      status: 'draft',
      category: input.category?.trim() || recipe.category,
      tags,
      recipeId: recipe.id,
      ...(recipe.allowNoHook ? { allowNoHook: true } : {}),
      theme: resolvedStyleDef.tokens.mode,
      versionTag: resolvedStyleDef.label,
      sourceSummary: market
        ? `${market.dataSources.join(' + ')} 交叉核验 ${date} 全球实盘日K与48点全天分时`
        : `${date} 初始脚手架（尚未注入实盘核验数据，请先运行 fetch-market-data.ts）`,
      createdAt: nowIso,
      verifiedAt: market?.fetchedAt,
      dataSources: market ? market.dataSources : ['待采集（Yahoo Finance + 新浪财经）'],
    },
    scenes,
  };
}

export function assertTargetNotFrozen(
  targetEpisodeJsonPath: string,
  allowUnfreezeOverwrite = false
): void {
  if (!fs.existsSync(targetEpisodeJsonPath)) return;
  try {
    const existing = JSON.parse(fs.readFileSync(targetEpisodeJsonPath, 'utf-8')) as EpisodeManifest;
    if (isEpisodeFrozen(existing) && !allowUnfreezeOverwrite) {
      throw new Error(
        `写入被拦截：目标剧集 "${existing.id}" 已处于冻结归档状态（status=frozen），禁止覆写历史归档！请使用新 --id 创建新剧集，或使用 freeze-episode.ts --fork 派生新草稿。`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('写入被拦截')) {
      throw err;
    }
  }
}

interface CreateCliArgs {
  date: string;
  id?: string;
  marketPath?: string;
  hookId?: string;
  recipeId?: string;
  stylePack?: string;
  category?: string;
  tags?: string[];
  title?: string;
  outPath?: string;
  force: boolean;
  unfreezeOverwrite: boolean;
}

function parseCliArgs(argv: string[]): CreateCliArgs {
  let date = formatLocalDate();
  let id: string | undefined;
  let marketPath: string | undefined;
  let hookId: string | undefined;
  let recipeId: string | undefined;
  let stylePack: string | undefined;
  let category: string | undefined;
  let tags: string[] | undefined;
  let title: string | undefined;
  let outPath: string | undefined;
  let force = false;
  let unfreezeOverwrite = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--date' && argv[i + 1]) {
      date = argv[++i];
    } else if (arg === '--id' && argv[i + 1]) {
      id = argv[++i];
    } else if (arg === '--market' && argv[i + 1]) {
      marketPath = argv[++i];
    } else if (arg === '--hook' && argv[i + 1]) {
      hookId = argv[++i];
    } else if (arg === '--recipe' && argv[i + 1]) {
      recipeId = argv[++i];
    } else if (arg === '--style' && argv[i + 1]) {
      stylePack = argv[++i];
    } else if (arg === '--category' && argv[i + 1]) {
      category = argv[++i];
    } else if (arg === '--tags' && argv[i + 1]) {
      tags = argv[++i]
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    } else if (arg === '--title' && argv[i + 1]) {
      title = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--unfreeze-overwrite') {
      unfreezeOverwrite = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          '用法: npm run episode:new -- --date YYYY-MM-DD [选项]',
          '',
          '选项:',
          '  --date YYYY-MM-DD       节目日期（默认今天）',
          '  --id <episodeId>        自定义剧集目录 ID（如 2026-11-29-iran-alert，默认等于 date）',
          '  --recipe <recipeId>     节目配方（morning-brief-classic | morning-brief-v4 | breaking-geopolitics）',
          '  --style <stylePack>     动态风格包（obsidian-terminal@1 | vox-editorial@1 | alert-crimson@1 | clean-white-card@1）',
          '  --category <name>       剧集分类（morning-brief | geopolitics | deep-dive）',
          '  --tags <a,b,c>          逗号分隔题材标签（如 伊朗,原油,安全）',
          '  --title <text>          自定义剧集标题',
          '  --market <path>         已核验的 market_verified.json 路径',
          '  --hook <hookId>         首屏钩子 ID（来自 assets/hooks/manifest.json）',
          '  --out <path>            输出路径（默认 episodes/<id>/episode.json）',
          '  --force                 若草稿已存在则允许覆盖（仍自动保护 frozen 冻结剧集）',
        ].join('\n')
      );
      process.exit(0);
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`--date 必须为 YYYY-MM-DD 格式，收到: "${date}"`);
  }

  return {
    date,
    id,
    marketPath,
    hookId,
    recipeId,
    stylePack,
    category,
    tags,
    title,
    outPath,
    force,
    unfreezeOverwrite,
  };
}

function runCli(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(scriptDir, '..');

  // 1. Load hook manifest
  const hookManifestPath = path.join(projectRoot, 'assets', 'hooks', 'manifest.json');
  if (!fs.existsSync(hookManifestPath)) {
    throw new Error(`找不到钩子清单文件：${hookManifestPath}`);
  }
  const hookManifest = JSON.parse(
    fs.readFileSync(hookManifestPath, 'utf-8')
  ) as HookLibraryManifest;

  const selectedHookId = args.hookId ?? hookManifest.defaultHookId;
  const selectedHook = hookManifest.hooks.find((h) => h.id === selectedHookId);
  if (!selectedHook) {
    const available = hookManifest.hooks.map((h) => h.id).join(', ');
    throw new Error(`未找到 hookId="${selectedHookId}"，可用钩子：[${available}]`);
  }

  // 2. Optionally load market_verified.json
  let verifiedMarket: VerifiedMarketBundle | undefined;
  if (args.marketPath) {
    const marketAbs = path.resolve(process.cwd(), args.marketPath);
    if (!fs.existsSync(marketAbs)) {
      throw new Error(`指定的市场数据文件不存在：${marketAbs}`);
    }
    verifiedMarket = JSON.parse(fs.readFileSync(marketAbs, 'utf-8')) as VerifiedMarketBundle;
  }

  // 3. Check output target & frozen archive write protection
  const folderId = args.id?.trim() || args.date;
  const outRel = args.outPath ?? path.join('episodes', folderId, 'episode.json');
  const outAbs = path.resolve(process.cwd(), outRel);
  assertTargetNotFrozen(outAbs, args.unfreezeOverwrite);
  if (fs.existsSync(outAbs) && !args.force) {
    throw new Error(`目标文件已存在：${outAbs}（如需覆盖草稿请显式添加 --force）`);
  }

  // 4. Build manifest & write
  const episode = buildEpisodeManifest({
    date: args.date,
    id: folderId,
    hook: selectedHook,
    market: verifiedMarket,
    recipeId: args.recipeId,
    stylePack: args.stylePack,
    category: args.category,
    tags: args.tags,
    title: args.title,
  });

  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.mkdirSync(path.join(path.dirname(outAbs), 'assets'), { recursive: true });
  fs.writeFileSync(outAbs, `${JSON.stringify(episode, null, 2)}\n`, 'utf-8');

  // 5. Self-validate immediately
  const report = validateEpisodeManifest(episode, {
    strictAssetCheck: true,
    projectRoot,
  });

  console.log('============================================================');
  console.log(`✅ 已生成版本隔离节目脚手架: ${outAbs}`);
  console.log(`   - 节目配方: ${episode.metadata?.recipeId} | 动态风格: ${episode.stylePack}`);
  console.log(`   - 分类标签: ${episode.metadata?.category} · [${(episode.metadata?.tags ?? []).join(', ')}]`);
  console.log(`   - 首屏钩子: ${selectedHook.id} (${selectedHook.label})`);
  console.log(
    `   - 初始质检: ${report.ok ? '✅ 通过（0 Error）' : `❌ 发现 ${report.errors.length} 项错误`} | 警告: ${report.warnings.length}`
  );
  console.log('------------------------------------------------------------');
  console.log(`定稿后冻结归档: npm run episode:freeze -- ${outRel}`);
  console.log('============================================================');
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    runCli();
  } catch (err) {
    console.error('[create-episode] 执行失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
