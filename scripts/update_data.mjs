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
  const url = `https://fchart.stock.naver.com/siseJson.naver?symbol=${code}&requestType=0&count=450&timeframe=day`;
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
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${code}.KS?interval=1d&range=2y`;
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

function generateTradingDays(endDateStr, count = 450) {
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
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(config.meta.anchorDate || '')
    ? config.meta.anchorDate
    : '2026-12-24';
  const count = 450;
  const dates = generateTradingDays(endDate, count);
  const profiles = {
    '367380': { target: config.etfs['367380'].seedPrice, annualDrift: 0.16, vol: 0.011, phase: 0.4, openFactor: 0.9955 },
    '458730': { target: config.etfs['458730'].seedPrice, annualDrift: 0.075, vol: 0.0065, phase: 1.7, openFactor: 0.998 },
    '411060': { target: config.etfs['411060'].seedPrice, annualDrift: 0.13, vol: 0.008, phase: 2.9, openFactor: 0.9965 },
    '459580': { target: config.benchmarks.cdRate.seedPrice, annualDrift: 0.031, vol: 0.0001, phase: 0.1, openFactor: 0.9999 },
  };

  const seriesMap = {};
  for (const code of ALL_CODES) {
    const p = profiles[code];
    const raw = new Array(count);
    raw[0] = 100;
    const dailyDrift = p.annualDrift / 252;

    for (let i = 1; i < count; i++) {
      let shock = 0;
      if (code !== '459580') {
        const w1 = Math.sin(i * 0.065 + p.phase) * 0.55;
        const w2 = Math.cos(i * 0.19 + p.phase * 1.4) * 0.35;
        const w3 = Math.sin(i * 0.47 + p.phase * 0.8) * 0.32;
        const dip = code === '367380' && i > 260 && i < 292 ? -0.45 : 0;
        shock = (w1 + w2 + w3 + dip) * p.vol;
      }
      raw[i] = raw[i - 1] * (1 + dailyDrift + shock);
    }

    const scale = p.target / raw[count - 1];
    seriesMap[code] = dates.map((date, idx) => {
      const close = idx === count - 1 ? p.target : round(raw[idx] * scale, 0);
      const open = idx === count - 1 ? round(p.target * p.openFactor, 0) : close;
      return { date, open, close };
    });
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

function computeRiskMetrics(values, principals, dates) {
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

function simulateLivePortfolio(portfolioCfg, targetWeights, rows, anchorDate) {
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

  const txByDate = new Map();
  for (const tx of portfolioCfg.transactions || []) {
    if (!tx?.date) continue;
    const list = txByDate.get(tx.date) || [];
    list.push(tx);
    txByDate.set(tx.date, list);
  }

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
    },
  ];

  for (let i = 0; i < trackingRows.length; i++) {
    const row = trackingRows[i];
    let cashFlow = 0;

    const txs = txByDate.get(row.date) || [];
    for (const tx of txs) {
      if (tx.type === 'deposit') {
        const amt = Number(tx.virtualAmount);
        if (Number.isFinite(amt) && amt > 0) {
          const alloc = tx.allocation || targetWeights;
          buyByAllocation(holdings, amt, alloc, row.prices);
          nasdaqShares += amt / row.prices['367380'];
          cdShares += amt / row.prices['459580'];
          principal += amt;
          cashFlow += amt;
          appliedEvents.push({
            date: row.date,
            type: 'deposit',
            virtualAmount: round(amt, 0),
            note: tx.note || '추가 납입',
          });
        }
      } else if (tx.type === 'rebalance') {
        const alloc = tx.allocation || targetWeights;
        rebalanceHoldings(holdings, alloc, row.prices);
        appliedEvents.push({
          date: row.date,
          type: 'rebalance',
          virtualAmount: 0,
          note: tx.note || '리밸런싱',
        });
      }
    }

    const value = computeHoldingsValue(holdings, row.prices);
    const nasdaqValue = nasdaqShares * row.prices['367380'];
    const cdValue = cdShares * row.prices['459580'];

    let dailyChangePct = 0;
    if (prevValue > 0) {
      const dailyFactor = (value - cashFlow) / prevValue;
      twrFactor *= dailyFactor;
      dailyChangePct = (dailyFactor - 1) * 100;
    }
    prevValue = value;

    const simpleReturnPct = principal > 0 ? ((value - principal) / principal) * 100 : 0;
    const nasdaqReturnPct = principal > 0 ? ((nasdaqValue - principal) / principal) * 100 : 0;
    const cdReturnPct = principal > 0 ? ((cdValue - principal) / principal) * 100 : 0;
    const twrPct = (twrFactor - 1) * 100;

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
    });
  }

  const dates = series.map((s) => s.date);
  const principals = series.map((s) => s.principal);
  const portMetrics = computeRiskMetrics(series.map((s) => s.value), principals, dates);
  const nasdaqMetrics = computeRiskMetrics(series.map((s) => s.nasdaqValue), principals, dates);
  const cdMetrics = computeRiskMetrics(series.map((s) => s.cdValue), principals, dates);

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

function computeMa200Monitor(config, alignedRows) {
  const rule = config.rebalanceRule || {};
  const refCode = rule.referenceCode || '367380';
  const refInfo = config.etfs[refCode] || config.benchmarks.nasdaq100;
  const maPeriod = Number(rule.maPeriod || 200);
  const confirmDays = Number(rule.confirmDays || 3);
  const cautionBandPct = Number(rule.cautionBandPct ?? 2.0);
  const weightDriftAlertPct = Number(rule.weightDriftAlertPct ?? 5.0);
  const annualRebalanceMonth = Number(rule.annualRebalanceMonth ?? 12);

  const closes = alignedRows.map((r) => r.prices[refCode]);
  const fullMaSeries = [];
  let rollingSum = 0;

  for (let i = 0; i < alignedRows.length; i++) {
    rollingSum += closes[i];
    if (i >= maPeriod) {
      rollingSum -= closes[i - maPeriod];
    }
    if (i >= maPeriod - 1) {
      const ma = rollingSum / maPeriod;
      const close = closes[i];
      const disparityPct = ma > 0 ? ((close - ma) / ma) * 100 : 0;
      fullMaSeries.push({
        date: alignedRows[i].date,
        close: round(close, 0),
        ma200: round(ma, 0),
        disparityPct: round(disparityPct, 2),
      });
    }
  }

  if (!fullMaSeries.length) {
    return null;
  }

  const latest = fullMaSeries[fullMaSeries.length - 1];
  const isAbove = latest.close >= latest.ma200;

  let consecutiveDays = 0;
  for (let i = fullMaSeries.length - 1; i >= 0; i--) {
    const ptAbove = fullMaSeries[i].close >= fullMaSeries[i].ma200;
    if (ptAbove === isAbove) {
      consecutiveDays++;
    } else {
      break;
    }
  }

  let lastCross = null;
  for (let i = fullMaSeries.length - 1; i >= 1; i--) {
    const currAbove = fullMaSeries[i].close >= fullMaSeries[i].ma200;
    const prevAbove = fullMaSeries[i - 1].close >= fullMaSeries[i - 1].ma200;
    if (currAbove !== prevAbove) {
      lastCross = {
        date: fullMaSeries[i].date,
        type: currAbove ? 'golden' : 'dead',
      };
      break;
    }
  }

  let signal;
  if (!isAbove && consecutiveDays >= confirmDays) {
    signal = {
      level: 'defensive',
      badge: `하락 추세 구간 (${maPeriod}일선 하회)`,
      action: `나스닥100 주가가 ${maPeriod}일선 아래(${consecutiveDays}거래일 연속)에 있습니다. 실제 리밸런싱은 왼쪽 비중이 ±${weightDriftAlertPct}%p 이상 벌어지거나 매년 ${annualRebalanceMonth}월에 실행합니다.`,
    };
  } else if (!isAbove) {
    signal = {
      level: 'caution',
      badge: `${maPeriod}일선 이탈 관찰`,
      action: `나스닥100 주가가 ${maPeriod}일선 아래로 이탈(${consecutiveDays}일차)했습니다. 왼쪽 포트폴리오 비중 괴리(±${weightDriftAlertPct}%p)를 함께 확인하세요.`,
    };
  } else if (latest.disparityPct <= cautionBandPct) {
    signal = {
      level: 'caution',
      badge: `${maPeriod}일선 근접 관찰`,
      action: `나스닥100 주가가 ${maPeriod}일선 근처(+${cautionBandPct}% 이내)입니다. 기본 70:20:10 비중을 유지합니다.`,
    };
  } else {
    signal = {
      level: 'hold',
      badge: `상승 추세 구간 (${maPeriod}일선 상회)`,
      action: `나스닥100 주가가 ${maPeriod}일선 위(${consecutiveDays}거래일 연속)입니다. 기본 70:20:10 비중을 유지합니다.`,
    };
  }

  return {
    code: refCode,
    name: refInfo.name,
    shortName: refInfo.shortName,
    strategy: rule.strategy || 'trend_200ma',
    strategyLabel: rule.strategyLabel || `${maPeriod}일선 추세 참고`,
    maPeriod,
    confirmDays,
    cautionBandPct,
    weightDriftAlertPct,
    annualRebalanceMonth,
    currentPrice: latest.close,
    ma200: latest.ma200,
    disparityPct: latest.disparityPct,
    isAbove,
    consecutiveDays,
    lastCross,
    signal,
    series: fullMaSeries.slice(-250),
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

  const live = simulateLivePortfolio(portfolioCfg, targetWeights, alignedRows, anchorDate);
  const snapshot = buildHoldingsSnapshot(config, live.holdings, latestRow.prices, prevRow.prices, weightDriftAlertPct);
  const lastPoint = live.series[live.series.length - 1];
  const ma200Monitor = computeMa200Monitor(config, alignedRows);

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
    ma200Monitor,
  };

  await fs.writeFile(DASHBOARD_PATH, JSON.stringify(dashboard, null, 2) + '\n', 'utf8');
  console.log(`Generated ${DASHBOARD_PATH}`);
  console.log(`  mode=${dataMode}, latest=${latestRow.date}, anchor=${anchorDate}, days=${live.tradingDayCount}, points=${live.series.length}`);
  console.log(`  portfolio: value=${dashboard.portfolio.virtualValue.toLocaleString()} (${dashboard.portfolio.simpleReturnPct}%)`);
  if (ma200Monitor) {
    console.log(
      `  ma200: close=${ma200Monitor.currentPrice.toLocaleString()}, ma=${ma200Monitor.ma200.toLocaleString()}, disp=${ma200Monitor.disparityPct}%, days=${ma200Monitor.consecutiveDays}, signal=${ma200Monitor.signal.level}`
    );
  }
}

main().catch((err) => {
  console.error('[error]', err);
  process.exit(1);
});
