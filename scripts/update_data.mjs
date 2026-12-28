#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const DASHBOARD_PATH = path.join(DATA_DIR, 'dashboard.json');
const LIVE_STATE_PATH = path.join(DATA_DIR, 'live_state.json');

const OFFLINE_MODE = process.argv.includes('--offline');
const PORTFOLIO_CODES = ['367380', '458730', '411060'];
const BENCHMARK_CODES = ['459580'];
const ALL_CODES = [...PORTFOLIO_CODES, ...BENCHMARK_CODES];

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function formatKstTimestamp(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} KST`;
}

function formatKstDate(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

function unixSecondsToKstDate(ts) {
  return formatKstDate(new Date(ts * 1000));
}

async function readJsonSafe(filePath, fallback = null) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNaverSeries(code) {
  const url = `https://fchart.stock.naver.com/siseJson.naver?symbol=${code}&requestType=0&count=120&timeframe=day`;
  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; PensionTrackerBot/1.0)',
      'Referer': 'https://finance.naver.com/',
    },
  });
  if (!res.ok) {
    throw new Error(`Naver HTTP ${res.status}`);
  }
  const text = await res.text();
  const regex = /['"](\d{8})['"]\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/g;
  const byDate = new Map();
  let match;
  while ((match = regex.exec(text)) !== null) {
    const rawDate = match[1];
    const close = Number(match[5]);
    if (!Number.isFinite(close) || close <= 0) continue;
    const rawOpen = Number(match[2]);
    const open = Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : close;
    const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    byDate.set(date, { open, close });
  }
  const rows = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, ohlc]) => ({ date, open: ohlc.open, close: ohlc.close }));
  if (rows.length < 5) {
    throw new Error(`Naver insufficient rows (${rows.length}) for ${code}`);
  }
  return { source: 'naver', rows };
}

async function fetchYahooSeries(code) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${code}.KS?interval=1d&range=1y`;
  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
    },
  });
  if (!res.ok) {
    throw new Error(`Yahoo HTTP ${res.status}`);
  }
  const data = await res.json();
  const result = data?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const opens = result?.indicators?.quote?.[0]?.open;
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
    throw new Error(`Yahoo malformed response for ${code}`);
  }
  const byDate = new Map();
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    if (close == null || !Number.isFinite(close) || close <= 0) continue;
    const rawOpen = Array.isArray(opens) ? opens[i] : null;
    const open = rawOpen != null && Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : close;
    const date = unixSecondsToKstDate(timestamps[i]);
    byDate.set(date, { open, close });
  }
  const rows = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, ohlc]) => ({ date, open: ohlc.open, close: ohlc.close }));
  if (rows.length < 5) {
    throw new Error(`Yahoo insufficient rows (${rows.length}) for ${code}`);
  }
  return { source: 'yahoo', rows };
}

async function fetchSeriesWithFallback(code) {
  try {
    return await fetchNaverSeries(code);
  } catch (naverErr) {
    console.warn(`[warn] Naver failed for ${code}: ${naverErr.message}`);
    try {
      return await fetchYahooSeries(code);
    } catch (yahooErr) {
      console.warn(`[warn] Yahoo failed for ${code}: ${yahooErr.message}`);
      return null;
    }
  }
}

function generateTradingDays(endDateStr, count = 10) {
  const dates = [];
  const cursor = new Date(`${endDateStr}T12:00:00Z`);
  while (dates.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates.reverse();
}

function buildOfflineSeedSeries(config) {
  const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(config.meta.anchorDate || '')
    ? config.meta.anchorDate
    : '2026-12-24';
  const count = 10;
  const dates = generateTradingDays(anchorDate, count);
  const targets = {
    '367380': config.etfs['367380'].seedPrice,
    '458730': config.etfs['458730'].seedPrice,
    '411060': config.etfs['411060'].seedPrice,
    '459580': config.benchmarks.cdRate.seedPrice,
  };
  const openFactors = {
    '367380': 0.9955,
    '458730': 0.998,
    '411060': 0.9965,
    '459580': 0.9999,
  };
  const dec28Sample = {
    '367380': { open: 28329, close: 28255 },
    '458730': { open: 14785, close: 14820 },
    '411060': { open: 21900, close: 21670 },
    '459580': { open: 1058100, close: 1058200 },
  };
  const stepFactors = [0.991, 0.993, 0.9945, 0.996, 0.9965, 0.997, 0.998, 0.9988, 0.9994, 1.0];

  const seriesMap = {};
  for (const code of ALL_CODES) {
    const target = targets[code];
    const openFactor = openFactors[code] || 1.0;
    const rows = dates.map((date, idx) => {
      const close = idx === count - 1 ? target : round(target * stepFactors[idx], 0);
      const open = idx === count - 1 ? round(target * openFactor, 0) : close;
      return { date, open, close };
    });
    rows.push({
      date: '2026-12-28',
      open: dec28Sample[code].open,
      close: dec28Sample[code].close,
    });
    seriesMap[code] = rows;
  }
  return seriesMap;
}

function alignPriceTable(seriesMap) {
  const dateSet = new Set();
  for (const code of ALL_CODES) {
    for (const row of seriesMap[code] || []) {
      dateSet.add(row.date);
    }
  }
  const allDates = [...dateSet].sort((a, b) => a.localeCompare(b));
  const lookup = {};
  for (const code of ALL_CODES) {
    lookup[code] = new Map((seriesMap[code] || []).map((r) => [r.date, r]));
  }

  const lastKnownClose = {};
  const aligned = [];
  for (const date of allDates) {
    const prices = {};
    const opens = {};
    let complete = true;
    for (const code of ALL_CODES) {
      const item = lookup[code].get(date);
      if (item && Number.isFinite(item.close) && item.close > 0) {
        lastKnownClose[code] = item.close;
        opens[code] = Number.isFinite(item.open) && item.open > 0 ? item.open : item.close;
      } else if (lastKnownClose[code] != null) {
        opens[code] = lastKnownClose[code];
      }
      if (lastKnownClose[code] == null) {
        complete = false;
      } else {
        prices[code] = lastKnownClose[code];
      }
    }
    if (complete) {
      aligned.push({ date, prices, opens });
    }
  }
  return aligned;
}

function snapToTradingDayOnOrBefore(alignedRows, targetDate) {
  let matched = null;
  for (const row of alignedRows) {
    if (row.date <= targetDate) {
      matched = row.date;
    } else {
      break;
    }
  }
  return matched || alignedRows[0].date;
}

function resolveAnchorDate(config, prevState, alignedRows) {
  const latestDate = alignedRows[alignedRows.length - 1].date;
  const configuredDate = config.meta.anchorDate;

  if (configuredDate && /^\d{4}-\d{2}-\d{2}$/.test(configuredDate) && configuredDate <= latestDate) {
    return snapToTradingDayOnOrBefore(alignedRows, configuredDate);
  }

  if (prevState?.dataMode === 'live' && prevState?.anchorDate && prevState.anchorDate <= latestDate) {
    return snapToTradingDayOnOrBefore(alignedRows, prevState.anchorDate);
  }

  const md = /^\d{2}-\d{2}$/.test(config.meta.anchorMonthDay || '') ? config.meta.anchorMonthDay : '12-24';
  const latestYear = Number(latestDate.slice(0, 4));
  let candidate = `${latestYear}-${md}`;
  if (candidate > latestDate) {
    candidate = `${latestYear - 1}-${md}`;
  }
  return snapToTradingDayOnOrBefore(alignedRows, candidate);
}

function cloneHoldings(holdings) {
  const copy = {};
  for (const [code, h] of Object.entries(holdings)) {
    copy[code] = {
      virtualShares: Number(h.virtualShares),
      avgCost: Number(h.avgCost),
    };
  }
  return copy;
}

function initializeHoldingsForAnchor(portfolioCfg, anchorPrices) {
  const principal = Number(portfolioCfg.initialVirtualPrincipal || 10000000);
  if (portfolioCfg.initialWeights && typeof portfolioCfg.initialWeights === 'object') {
    const holdings = {};
    for (const code of PORTFOLIO_CODES) {
      const weight = Number(portfolioCfg.initialWeights[code] || 0);
      const price = anchorPrices[code];
      holdings[code] = {
        virtualShares: price > 0 ? (principal * weight) / price : 0,
        avgCost: price,
      };
    }
    return holdings;
  }
  return cloneHoldings(portfolioCfg.holdings);
}

function computeHoldingsValue(holdings, prices) {
  let total = 0;
  for (const [code, h] of Object.entries(holdings)) {
    total += h.virtualShares * prices[code];
  }
  return total;
}

function computeWeightDrifts(holdings, prices, targetWeights) {
  const totalValue = computeHoldingsValue(holdings, prices);
  const weights = {};
  const drifts = {};
  for (const code of PORTFOLIO_CODES) {
    const value = (holdings[code]?.virtualShares || 0) * prices[code];
    const weightPct = totalValue > 0 ? (value / totalValue) * 100 : 0;
    const targetPct = Number(targetWeights[code] || 0) * 100;
    weights[code] = round(weightPct, 2);
    drifts[code] = round(weightPct - targetPct, 2);
  }
  return { weights, drifts };
}

function buyByAllocation(holdings, amount, allocation, prices) {
  if (!Number.isFinite(amount) || amount <= 0) return;
  for (const [code, weight] of Object.entries(allocation)) {
    const buyAmt = amount * weight;
    const price = prices[code];
    if (!price || price <= 0 || buyAmt <= 0) continue;
    const addShares = buyAmt / price;
    const prev = holdings[code] || { virtualShares: 0, avgCost: 0 };
    const prevCost = prev.virtualShares * prev.avgCost;
    const newShares = prev.virtualShares + addShares;
    const newAvgCost = newShares > 0 ? (prevCost + buyAmt) / newShares : 0;
    holdings[code] = {
      virtualShares: newShares,
      avgCost: newAvgCost,
    };
  }
}

function rebalanceHoldings(holdings, targetWeights, prices) {
  const totalValue = computeHoldingsValue(holdings, prices);
  if (totalValue <= 0) return;
  for (const [code, weight] of Object.entries(targetWeights)) {
    const targetValue = totalValue * weight;
    const price = prices[code];
    if (!price || price <= 0) continue;
    const prev = holdings[code] || { virtualShares: 0, avgCost: price };
    holdings[code] = {
      virtualShares: targetValue / price,
      avgCost: prev.avgCost,
    };
  }
}

function computeRiskMetrics(values, principals, dates, dailyFactors = null) {
  if (!values.length) {
    return {
      finalValue: 0,
      finalPrincipal: 0,
      totalReturnPct: 0,
      twrPct: 0,
      mddPct: null,
      volatilityPct: null,
      startDate: null,
      endDate: null,
    };
  }

  const dailyReturns = [];
  let peakIndex = 1.0;
  let maxDrawdown = 0;
  let twr = 1.0;

  if (Array.isArray(dailyFactors) && dailyFactors.length === values.length - 1) {
    for (let i = 0; i < dailyFactors.length; i++) {
      const factor = dailyFactors[i];
      if (Number.isFinite(factor) && factor > 0) {
        dailyReturns.push(factor - 1);
        twr *= factor;
        if (twr > peakIndex) peakIndex = twr;
        const dd = (twr - peakIndex) / peakIndex;
        if (dd < maxDrawdown) maxDrawdown = dd;
      }
    }
  } else {
    for (let i = 1; i < values.length; i++) {
      const cashFlow = principals[i] - principals[i - 1];
      const prev = values[i - 1];
      if (prev > 0) {
        const r = (values[i] - cashFlow) / prev - 1;
        dailyReturns.push(r);
        twr *= 1 + r;
        if (twr > peakIndex) peakIndex = twr;
        const dd = (twr - peakIndex) / peakIndex;
        if (dd < maxDrawdown) maxDrawdown = dd;
      }
    }
  }

  const mddPct = dailyReturns.length >= 1 ? round(maxDrawdown * 100, 2) : null;
  let volatilityPct = null;
  if (dailyReturns.length >= 2) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance =
      dailyReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (dailyReturns.length - 1);
    volatilityPct = round(Math.sqrt(variance) * Math.sqrt(252) * 100, 2);
  }

  const finalValue = values[values.length - 1];
  const finalPrincipal = principals[principals.length - 1];
  const totalReturnPct = finalPrincipal > 0 ? ((finalValue - finalPrincipal) / finalPrincipal) * 100 : 0;

  return {
    finalValue: round(finalValue, 0),
    finalPrincipal: round(finalPrincipal, 0),
    totalReturnPct: round(totalReturnPct, 2),
    twrPct: round((twr - 1) * 100, 2),
    mddPct,
    volatilityPct,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
  };
}

function simulateLivePortfolio(portfolioCfg, targetWeights, rows, anchorDate, startEventLabel = '연금저축 투자 시작') {
  let startIdx = rows.findIndex((r) => r.date >= anchorDate);
  if (startIdx < 0) startIdx = rows.length - 1;
  const trackingRows = rows.slice(startIdx);

  // Entry baseline uses 12.24 morning open (시가), falling back to close if unavailable
  const entryPrices = {};
  for (const code of ALL_CODES) {
    const openVal = trackingRows[0].opens?.[code];
    entryPrices[code] = Number.isFinite(openVal) && openVal > 0 ? openVal : trackingRows[0].prices[code];
  }

  const holdings = initializeHoldingsForAnchor(portfolioCfg, entryPrices);
  const initialPrincipal = Number(portfolioCfg.initialVirtualPrincipal || 10000000);
  const anchorValue = computeHoldingsValue(holdings, entryPrices);
  const nasdaqPrice0 = entryPrices['367380'];
  const cdPrice0 = entryPrices['459580'];

  let nasdaqShares = anchorValue / nasdaqPrice0;
  let cdShares = anchorValue / cdPrice0;

  let principal = initialPrincipal;
  let twrFactor = 1.0;
  let prevValue = anchorValue;
  let prevNasdaqValue = anchorValue;
  let prevCdValue = anchorValue;
  const portDailyFactors = [];
  const nasdaqDailyFactors = [];
  const cdDailyFactors = [];

  const txByDate = new Map();
  for (const tx of portfolioCfg.transactions || []) {
    if (!tx?.date) continue;
    const list = txByDate.get(tx.date) || [];
    list.push(tx);
    txByDate.set(tx.date, list);
  }

  const initialAlloc = computeWeightDrifts(holdings, entryPrices, targetWeights);
  const appliedEvents = [];
  const series = [
    {
      date: `${trackingRows[0].date} (시가)`,
      isStartPoint: true,
      value: round(initialPrincipal, 0),
      principal: round(initialPrincipal, 0),
      simpleReturnPct: 0,
      twrPct: 0,
      dailyChangePct: 0,
      nasdaqValue: round(initialPrincipal, 0),
      nasdaqReturnPct: 0,
      cdValue: round(initialPrincipal, 0),
      cdReturnPct: 0,
      weights: initialAlloc.weights,
      drifts: initialAlloc.drifts,
      eventType: 'start',
      eventLabel: startEventLabel,
      eventAmount: 0,
    },
  ];

  for (let i = 0; i < trackingRows.length; i++) {
    const row = trackingRows[i];
    let morningCashFlow = 0;
    let eodCashFlow = 0;
    const dayEvents = [];

    const txs = txByDate.get(row.date) || [];
    for (const tx of txs) {
      if (tx.type === 'deposit') {
        const amt = Number(tx.virtualAmount);
        if (Number.isFinite(amt) && amt > 0) {
          const alloc = tx.allocation || targetWeights;
          if (tx.priceBasis === 'open') {
            const txBuyPrices = {};
            for (const code of PORTFOLIO_CODES) {
              const execP = tx.executionPrices?.[code];
              const openP = row.opens?.[code];
              txBuyPrices[code] =
                Number.isFinite(execP) && execP > 0
                  ? execP
                  : Number.isFinite(openP) && openP > 0
                    ? openP
                    : row.prices[code];
            }
            const nasBuyP =
              Number.isFinite(tx.executionPrices?.['367380']) && tx.executionPrices['367380'] > 0
                ? tx.executionPrices['367380']
                : Number.isFinite(row.opens?.['367380']) && row.opens['367380'] > 0
                  ? row.opens['367380']
                  : row.prices['367380'];
            const cdBuyP =
              Number.isFinite(tx.executionPrices?.['459580']) && tx.executionPrices['459580'] > 0
                ? tx.executionPrices['459580']
                : Number.isFinite(row.opens?.['459580']) && row.opens['459580'] > 0
                  ? row.opens['459580']
                  : row.prices['459580'];
            buyByAllocation(holdings, amt, alloc, txBuyPrices);
            nasdaqShares += amt / nasBuyP;
            cdShares += amt / cdBuyP;
            morningCashFlow += amt;
          } else {
            buyByAllocation(holdings, amt, alloc, row.prices);
            nasdaqShares += amt / row.prices['367380'];
            cdShares += amt / row.prices['459580'];
            eodCashFlow += amt;
          }
          principal += amt;
          const ev = {
            date: row.date,
            type: 'deposit',
            virtualAmount: round(amt, 0),
            note: tx.note || '추가 납입',
          };
          appliedEvents.push(ev);
          dayEvents.push(ev);
        }
      } else if (tx.type === 'rebalance') {
        const alloc = tx.allocation || targetWeights;
        rebalanceHoldings(holdings, alloc, row.prices);
        const ev = {
          date: row.date,
          type: 'rebalance',
          virtualAmount: 0,
          note: tx.note || '리밸런싱',
        };
        appliedEvents.push(ev);
        dayEvents.push(ev);
      }
    }

    const value = computeHoldingsValue(holdings, row.prices);
    const nasdaqValue = nasdaqShares * row.prices['367380'];
    const cdValue = cdShares * row.prices['459580'];
    const alloc = computeWeightDrifts(holdings, row.prices, targetWeights);

    const denom = prevValue + morningCashFlow;
    const dailyFactor = denom > 0 ? (value - eodCashFlow) / denom : 1;
    twrFactor *= dailyFactor;
    const dailyChangePct = (dailyFactor - 1) * 100;

    const nasDenom = prevNasdaqValue + morningCashFlow;
    const nasFactor = nasDenom > 0 ? (nasdaqValue - eodCashFlow) / nasDenom : 1;
    const cdDenom = prevCdValue + morningCashFlow;
    const cdFactor = cdDenom > 0 ? (cdValue - eodCashFlow) / cdDenom : 1;

    portDailyFactors.push(dailyFactor);
    nasdaqDailyFactors.push(nasFactor);
    cdDailyFactors.push(cdFactor);

    prevValue = value;
    prevNasdaqValue = nasdaqValue;
    prevCdValue = cdValue;

    const simpleReturnPct = principal > 0 ? ((value - principal) / principal) * 100 : 0;
    const nasdaqReturnPct = principal > 0 ? ((nasdaqValue - principal) / principal) * 100 : 0;
    const cdReturnPct = principal > 0 ? ((cdValue - principal) / principal) * 100 : 0;
    const twrPct = (twrFactor - 1) * 100;

    const hasDeposit = dayEvents.some((ev) => ev.type === 'deposit');
    const eventType = dayEvents.length ? (hasDeposit ? 'deposit' : 'rebalance') : null;
    const eventLabel = dayEvents.length ? dayEvents.map((ev) => ev.note).join(' · ') : null;
    const eventAmount = dayEvents.reduce((sum, ev) => sum + (ev.virtualAmount || 0), 0);

    series.push({
      date: row.date,
      value: round(value, 0),
      principal: round(principal, 0),
      simpleReturnPct: round(simpleReturnPct, 2),
      twrPct: round(twrPct, 2),
      dailyChangePct: round(dailyChangePct, 2),
      nasdaqValue: round(nasdaqValue, 0),
      nasdaqReturnPct: round(nasdaqReturnPct, 2),
      cdValue: round(cdValue, 0),
      cdReturnPct: round(cdReturnPct, 2),
      weights: alloc.weights,
      drifts: alloc.drifts,
      eventType,
      eventLabel,
      eventAmount: round(eventAmount, 0),
    });
  }

  const dates = series.map((s) => s.date);
  const principals = series.map((s) => s.principal);
  const portMetrics = computeRiskMetrics(series.map((s) => s.value), principals, dates, portDailyFactors);
  const nasdaqMetrics = computeRiskMetrics(series.map((s) => s.nasdaqValue), principals, dates, nasdaqDailyFactors);
  const cdMetrics = computeRiskMetrics(series.map((s) => s.cdValue), principals, dates, cdDailyFactors);

  const metrics = {
    portfolio: {
      ...portMetrics,
      alphaVsNasdaqPct: round(portMetrics.totalReturnPct - nasdaqMetrics.totalReturnPct, 2),
      alphaVsCdPct: round(portMetrics.totalReturnPct - cdMetrics.totalReturnPct, 2),
    },
    nasdaq100: {
      ...nasdaqMetrics,
      alphaVsNasdaqPct: 0,
      alphaVsCdPct: round(nasdaqMetrics.totalReturnPct - cdMetrics.totalReturnPct, 2),
    },
    cdRate: {
      ...cdMetrics,
      alphaVsNasdaqPct: round(cdMetrics.totalReturnPct - nasdaqMetrics.totalReturnPct, 2),
      alphaVsCdPct: 0,
    },
  };

  return {
    holdings,
    principal,
    series,
    appliedEvents,
    metrics,
    tradingDayCount: trackingRows.length,
  };
}

function buildHoldingsSnapshot(config, holdings, latestPrices, prevPrices, weightDriftAlertPct = 5.0) {
  const rows = [];
  let totalCost = 0;
  let totalValue = 0;

  for (const code of PORTFOLIO_CODES) {
    const etf = config.etfs[code];
    const h = holdings[code] || { virtualShares: 0, avgCost: 0 };
    const price = latestPrices[code];
    const prevPrice = prevPrices?.[code] || price;
    const cost = h.virtualShares * h.avgCost;
    const value = h.virtualShares * price;
    totalCost += cost;
    totalValue += value;
    rows.push({
      code,
      name: etf.name,
      shortName: etf.shortName,
      color: etf.color,
      price: round(price, 0),
      dailyChangePct: prevPrice > 0 ? round(((price - prevPrice) / prevPrice) * 100, 2) : 0,
      virtualShares: round(h.virtualShares, 4),
      avgCost: round(h.avgCost, 2),
      virtualCost: round(cost, 0),
      virtualValue: round(value, 0),
      returnPct: cost > 0 ? round(((value - cost) / cost) * 100, 2) : 0,
      targetWeightPct: round(etf.targetWeight * 100, 1),
    });
  }

  for (const row of rows) {
    const weightPct = totalValue > 0 ? (row.virtualValue / totalValue) * 100 : 0;
    const driftPct = weightPct - row.targetWeightPct;
    row.weightPct = round(weightPct, 2);
    row.driftPct = round(driftPct, 2);
    row.needsRebalance = Math.abs(driftPct) >= weightDriftAlertPct;
  }

  return {
    totalCost: round(totalCost, 0),
    totalValue: round(totalValue, 0),
    totalProfit: round(totalValue - totalCost, 0),
    totalReturnPct: totalCost > 0 ? round(((totalValue - totalCost) / totalCost) * 100, 2) : 0,
    items: rows,
  };
}

async function main() {
  const config = await readJsonSafe(CONFIG_PATH);
  if (!config) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }

  const portfolioCfg = config.portfolio || config.accounts?.stock1;
  if (!portfolioCfg) {
    throw new Error('Missing portfolio configuration in data/config.json');
  }

  const prevState = await readJsonSafe(LIVE_STATE_PATH, null);
  const targetWeights = Object.fromEntries(
    PORTFOLIO_CODES.map((code) => [code, config.etfs[code].targetWeight])
  );
  const basePrincipal = Number(config.meta.baseVirtualPrincipal || 10000000);
  const weightDriftAlertPct = Number(config.rebalanceRule?.weightDriftAlertPct ?? 5.0);
  const annualRebalanceMonth = Number(config.rebalanceRule?.annualRebalanceMonth ?? 12);

  let dataMode = 'seed_preview';
  let sourceByCode = {};
  let seriesMap = null;

  if (!OFFLINE_MODE) {
    console.log('Fetching KRX ETF prices...');
    const fetched = {};
    let allOk = true;
    for (const code of ALL_CODES) {
      const result = await fetchSeriesWithFallback(code);
      if (!result) {
        allOk = false;
        break;
      }
      fetched[code] = result.rows;
      sourceByCode[code] = result.source;
      console.log(`  - ${code}: ${result.rows.length} rows via ${result.source} (latest ${result.rows[result.rows.length - 1].date})`);
    }
    if (allOk) {
      seriesMap = fetched;
      dataMode = 'live';
    } else {
      console.warn('[warn] Falling back to offline seed preview due to missing live series.');
    }
  } else {
    console.log('Running in --offline mode (seed preview).');
  }

  if (!seriesMap) {
    seriesMap = buildOfflineSeedSeries(config);
    dataMode = 'seed_preview';
    for (const code of ALL_CODES) {
      sourceByCode[code] = 'seed';
    }
  }

  const alignedRows = alignPriceTable(seriesMap);
  if (alignedRows.length < 2) {
    throw new Error('Not enough aligned trading days to build dashboard.');
  }

  const latestRow = alignedRows[alignedRows.length - 1];
  const prevRow = alignedRows[alignedRows.length - 2];
  const anchorDate = resolveAnchorDate(config, prevState, alignedRows);

  if (dataMode === 'live') {
    await fs.writeFile(
      LIVE_STATE_PATH,
      JSON.stringify(
        {
          dataMode: 'live',
          anchorDate,
          lastUpdatedDate: latestRow.date,
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
  }

  const live = simulateLivePortfolio(
    portfolioCfg,
    targetWeights,
    alignedRows,
    anchorDate,
    config.meta.startEventLabel || '연금저축 투자 시작'
  );
  const snapshot = buildHoldingsSnapshot(config, live.holdings, latestRow.prices, prevRow.prices, weightDriftAlertPct);
  const lastPoint = live.series[live.series.length - 1];

  const maxDriftItem = snapshot.items.reduce((max, item) =>
    Math.abs(item.driftPct) > Math.abs(max.driftPct) ? item : max
  );
  const needsRebalance = snapshot.items.some((item) => item.needsRebalance);
  const driftSign = maxDriftItem.driftPct > 0 ? '+' : '';
  const rebalanceStatus = {
    needsRebalance,
    level: needsRebalance ? 'caution' : 'hold',
    badge: needsRebalance ? '리밸런싱 시점 도달' : '유지 (정상 범위)',
    thresholdPct: weightDriftAlertPct,
    annualRebalanceMonth,
    maxDriftCode: maxDriftItem.code,
    maxDriftName: maxDriftItem.shortName,
    maxDriftPct: maxDriftItem.driftPct,
    summary: needsRebalance
      ? `${maxDriftItem.shortName} 비중이 목표 대비 ${driftSign}${maxDriftItem.driftPct.toFixed(1)}%p 벗어나 ±${weightDriftAlertPct}%p 기준을 초과했습니다.`
      : `현재 최대 비중 괴리는 ${maxDriftItem.shortName} ${driftSign}${maxDriftItem.driftPct.toFixed(1)}%p로, 기준(±${weightDriftAlertPct}%p) 이내입니다.`,
  };

  const driftMonitor = {
    thresholdPct: weightDriftAlertPct,
    annualRebalanceMonth,
    status: rebalanceStatus,
    items: snapshot.items.map((item) => ({
      code: item.code,
      name: item.name,
      shortName: item.shortName,
      color: item.color,
      weightPct: item.weightPct,
      targetWeightPct: item.targetWeightPct,
      driftPct: item.driftPct,
      needsRebalance: item.needsRebalance,
    })),
    series: live.series.map((pt) => ({
      date: pt.date,
      drifts: pt.drifts,
      weights: pt.weights,
      eventType: pt.eventType || null,
      eventLabel: pt.eventLabel || null,
      eventAmount: pt.eventAmount || 0,
    })),
  };

  const etfPrices = {};
  for (const code of ALL_CODES) {
    const info = config.etfs[code] || config.benchmarks.cdRate;
    const latestPrice = latestRow.prices[code];
    const prevPrice = prevRow.prices[code];
    etfPrices[code] = {
      code,
      name: info.name,
      shortName: info.shortName,
      price: round(latestPrice, 0),
      prevPrice: round(prevPrice, 0),
      dailyChangePct: prevPrice > 0 ? round(((latestPrice - prevPrice) / prevPrice) * 100, 2) : 0,
      source: sourceByCode[code],
    };
  }

  const dashboard = {
    meta: {
      title: config.meta.title,
      baseVirtualPrincipal: basePrincipal,
      updatedAtKst: formatKstTimestamp(),
      latestTradingDate: latestRow.date,
      anchorDate,
      dataMode,
      livePointCount: live.tradingDayCount,
      sources: sourceByCode,
    },
    etfPrices,
    benchmarks: config.benchmarks,
    portfolio: {
      label: portfolioCfg.label,
      subtitle: portfolioCfg.subtitle,
      virtualPrincipal: round(live.principal, 0),
      virtualValue: snapshot.totalValue,
      virtualProfit: round(snapshot.totalValue - live.principal, 0),
      simpleReturnPct: round(((snapshot.totalValue - live.principal) / live.principal) * 100, 2),
      twrPct: lastPoint.twrPct,
      dailyChangePct: lastPoint.dailyChangePct,
      weightDriftAlertPct,
      rebalanceStatus,
      holdings: snapshot.items,
      appliedEvents: live.appliedEvents.slice(-6).reverse(),
    },
    liveSeries: live.series,
    liveMetrics: live.metrics,
    driftMonitor,
  };

  await fs.writeFile(DASHBOARD_PATH, JSON.stringify(dashboard, null, 2) + '\n', 'utf8');
  console.log(`Generated ${DASHBOARD_PATH}`);
  console.log(`  mode=${dataMode}, latest=${latestRow.date}, anchor=${anchorDate}, days=${live.tradingDayCount}, points=${live.series.length}`);
  console.log(`  portfolio: value=${dashboard.portfolio.virtualValue.toLocaleString()} (${dashboard.portfolio.simpleReturnPct}%)`);
  console.log(`  drift: max=${rebalanceStatus.maxDriftName} ${rebalanceStatus.maxDriftPct}%p, needsRebalance=${rebalanceStatus.needsRebalance}`);
}

main().catch((err) => {
  console.error('[error]', err);
  process.exit(1);
});
