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
  const url = `https://fchart.stock.naver.com/siseJson.naver?symbol=${code}&requestType=0&count=300&timeframe=day`;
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
    const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    byDate.set(date, close);
  }
  const rows = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, close]) => ({ date, close }));
  if (rows.length < 10) {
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
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
    throw new Error(`Yahoo malformed response for ${code}`);
  }
  const byDate = new Map();
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    if (close == null || !Number.isFinite(close) || close <= 0) continue;
    const date = unixSecondsToKstDate(timestamps[i]);
    byDate.set(date, close);
  }
  const rows = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, close]) => ({ date, close }));
  if (rows.length < 10) {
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

function generateTradingDays(endDateStr, count = 260) {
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
  const endDate = '2026-12-24';
  const dates = generateTradingDays(endDate, 260);
  const profiles = {
    '367380': { target: config.etfs['367380'].seedPrice, annualDrift: 0.19, vol: 0.0115, phase: 0.4 },
    '458730': { target: config.etfs['458730'].seedPrice, annualDrift: 0.075, vol: 0.0068, phase: 1.7 },
    '411060': { target: config.etfs['411060'].seedPrice, annualDrift: 0.145, vol: 0.0082, phase: 2.9 },
    '459580': { target: config.benchmarks.cdRate.seedPrice, annualDrift: 0.031, vol: 0.0001, phase: 0.1 },
  };

  const seriesMap = {};
  for (const code of ALL_CODES) {
    const p = profiles[code];
    const n = dates.length;
    const rawValues = new Array(n);
    rawValues[0] = 100;
    const dailyDrift = p.annualDrift / 252;

    for (let i = 1; i < n; i++) {
      let shock = 0;
      if (code === '459580') {
        shock = 0;
      } else {
        const wave1 = Math.sin(i * 0.11 + p.phase) * 0.55;
        const wave2 = Math.cos(i * 0.27 + p.phase * 1.9) * 0.35;
        const wave3 = Math.sin(i * 0.63 + p.phase * 0.7) * 0.42;
        const dip = (i > 68 && i < 86 && code === '367380') ? -0.45 : (i > 165 && i < 180 && code === '367380') ? -0.35 : 0;
        const goldOffset = (i > 68 && i < 86 && code === '411060') ? 0.32 : 0;
        shock = (wave1 + wave2 + wave3 + dip + goldOffset) * p.vol;
      }
      rawValues[i] = rawValues[i - 1] * (1 + dailyDrift + shock);
    }

    const scale = p.target / rawValues[n - 1];
    seriesMap[code] = dates.map((date, idx) => ({
      date,
      close: idx === n - 1 ? p.target : round(rawValues[idx] * scale, 0),
    }));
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
    lookup[code] = new Map((seriesMap[code] || []).map((r) => [r.date, r.close]));
  }

  const lastKnown = {};
  const aligned = [];
  for (const date of allDates) {
    const prices = {};
    let complete = true;
    for (const code of ALL_CODES) {
      const val = lookup[code].get(date);
      if (val != null && Number.isFinite(val) && val > 0) {
        lastKnown[code] = val;
      }
      if (lastKnown[code] == null) {
        complete = false;
      } else {
        prices[code] = lastKnown[code];
      }
    }
    if (complete) {
      aligned.push({ date, prices });
    }
  }
  return aligned;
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

function buildDcaScheduleMap(rows, startIndex, dayOfMonth, monthlyDefaultAmount, overrides = {}, skipStartMonth = true) {
  const schedule = new Map();
  const startMonth = rows[startIndex]?.date.slice(0, 7);
  const triggeredMonths = new Set();

  for (let i = startIndex; i < rows.length; i++) {
    const date = rows[i].date;
    const month = date.slice(0, 7);
    const day = Number(date.slice(8, 10));
    if (skipStartMonth && month === startMonth) continue;
    if (triggeredMonths.has(month)) continue;
    if (day >= dayOfMonth) {
      const override = overrides[month];
      const amount = override?.virtualAmount != null ? Number(override.virtualAmount) : Number(monthlyDefaultAmount);
      if (Number.isFinite(amount) && amount > 0) {
        schedule.set(date, {
          month,
          amount,
          note: override?.note || '정기 적립',
          isOverride: override?.virtualAmount != null,
        });
      }
      triggeredMonths.add(month);
    }
  }
  return schedule;
}

function simulateLiveAccount(accountCfg, targetWeights, rows, anchorDate) {
  let startIdx = rows.findIndex((r) => r.date >= anchorDate);
  if (startIdx < 0) startIdx = rows.length - 1;
  const trackingRows = rows.slice(startIdx);

  const holdings = cloneHoldings(accountCfg.holdings);
  const nasdaqPrice0 = trackingRows[0].prices['367380'];
  const cdPrice0 = trackingRows[0].prices['459580'];

  // Fair benchmark sizing: start benchmarks with the same initial virtual value as the account on anchorDate
  const anchorPortfolioValue = computeHoldingsValue(holdings, trackingRows[0].prices);
  let nasdaqShares = anchorPortfolioValue / nasdaqPrice0;
  let cdShares = anchorPortfolioValue / cdPrice0;

  let principal = Number(accountCfg.initialVirtualPrincipal);
  let benchPrincipal = anchorPortfolioValue;
  let twrFactor = 1.0;
  let prevValue = anchorPortfolioValue;

  const dcaSchedule = accountCfg.dca?.enabled
    ? buildDcaScheduleMap(
        trackingRows,
        0,
        accountCfg.dca.dayOfMonth || 25,
        accountCfg.dca.monthlyVirtualAmount || 0,
        accountCfg.monthlyOverrides || {},
        true
      )
    : new Map();

  const txByDate = new Map();
  for (const tx of accountCfg.transactions || []) {
    if (!tx?.date) continue;
    const list = txByDate.get(tx.date) || [];
    list.push(tx);
    txByDate.set(tx.date, list);
  }

  const appliedEvents = [];
  const series = [];

  for (let i = 0; i < trackingRows.length; i++) {
    const row = trackingRows[i];
    let cashFlow = 0;

    // Monthly DCA execution
    const dcaEvent = dcaSchedule.get(row.date);
    if (dcaEvent) {
      const alloc = accountCfg.dca.allocation || targetWeights;
      buyByAllocation(holdings, dcaEvent.amount, alloc, row.prices);
      nasdaqShares += dcaEvent.amount / row.prices['367380'];
      cdShares += dcaEvent.amount / row.prices['459580'];
      principal += dcaEvent.amount;
      benchPrincipal += dcaEvent.amount;
      cashFlow += dcaEvent.amount;
      appliedEvents.push({
        date: row.date,
        type: 'dca',
        virtualAmount: round(dcaEvent.amount, 0),
        note: dcaEvent.note,
      });
    }

    // Explicit transactions on or before latest date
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
          benchPrincipal += amt;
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
    if (i > 0 && prevValue > 0) {
      const dailyFactor = (value - cashFlow) / prevValue;
      twrFactor *= dailyFactor;
      dailyChangePct = (dailyFactor - 1) * 100;
    }
    prevValue = value;

    const simpleReturnPct = principal > 0 ? ((value - principal) / principal) * 100 : 0;
    const twrPct = (twrFactor - 1) * 100;
    const nasdaqIndex = anchorPortfolioValue > 0 ? (nasdaqValue / benchPrincipal) * 100 : 100;
    const cdIndex = anchorPortfolioValue > 0 ? (cdValue / benchPrincipal) * 100 : 100;
    const portfolioBenchIndex = benchPrincipal > 0 ? (value / benchPrincipal) * 100 : 100;

    // For clean comparison on the live chart, normalize benchmarks to the account's starting basis
    series.push({
      date: row.date,
      value: round(value, 0),
      principal: round(principal, 0),
      simpleReturnPct: round(simpleReturnPct, 2),
      twrPct: round(twrPct, 2),
      dailyChangePct: round(dailyChangePct, 2),
      nasdaqValue: round(nasdaqValue, 0),
      cdValue: round(cdValue, 0),
      portfolioIndex: round(portfolioBenchIndex, 2),
      nasdaqIndex: round(nasdaqIndex, 2),
      cdIndex: round(cdIndex, 2),
    });
  }

  return { holdings, principal, series, appliedEvents };
}

function buildHoldingsSnapshot(config, holdings, latestPrices, prevPrices) {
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
    row.needsRebalance = Math.abs(driftPct) >= 3.0;
  }

  return {
    totalCost: round(totalCost, 0),
    totalValue: round(totalValue, 0),
    totalProfit: round(totalValue - totalCost, 0),
    totalReturnPct: totalCost > 0 ? round(((totalValue - totalCost) / totalCost) * 100, 2) : 0,
    items: rows,
  };
}

function computeRiskMetrics(values, principals, dates) {
  if (!values.length) {
    return {
      finalValue: 0,
      finalPrincipal: 0,
      totalReturnPct: 0,
      mddPct: 0,
      volatilityPct: 0,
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

  let vol = 0;
  if (dailyReturns.length > 1) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance =
      dailyReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (dailyReturns.length - 1);
    vol = Math.sqrt(variance) * Math.sqrt(252) * 100;
  }

  const finalValue = values[values.length - 1];
  const finalPrincipal = principals[principals.length - 1];
  const totalReturnPct = finalPrincipal > 0 ? ((finalValue - finalPrincipal) / finalPrincipal) * 100 : 0;

  return {
    finalValue: round(finalValue, 0),
    finalPrincipal: round(finalPrincipal, 0),
    totalReturnPct: round(totalReturnPct, 2),
    twrPct: round((twr - 1) * 100, 2),
    mddPct: round(maxDrawdown * 100, 2),
    volatilityPct: round(vol, 2),
    startDate: dates[0],
    endDate: dates[dates.length - 1],
  };
}

function simulateBacktest(rows, basePrincipal, targetWeights, dcaCfg = null) {
  if (rows.length < 2) return null;
  const p0 = rows[0].prices;

  const portHoldings = {};
  for (const [code, w] of Object.entries(targetWeights)) {
    portHoldings[code] = { virtualShares: (basePrincipal * w) / p0[code], avgCost: p0[code] };
  }
  let nasdaqShares = basePrincipal / p0['367380'];
  let cdShares = basePrincipal / p0['459580'];
  let principal = basePrincipal;

  const dcaSchedule = dcaCfg?.enabled
    ? buildDcaScheduleMap(rows, 0, dcaCfg.dayOfMonth || 25, dcaCfg.monthlyVirtualAmount || 0, {}, true)
    : new Map();

  const series = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const dcaEvent = dcaSchedule.get(row.date);
    if (dcaEvent) {
      buyByAllocation(portHoldings, dcaEvent.amount, targetWeights, row.prices);
      nasdaqShares += dcaEvent.amount / row.prices['367380'];
      cdShares += dcaEvent.amount / row.prices['459580'];
      principal += dcaEvent.amount;
    }

    const pVal = computeHoldingsValue(portHoldings, row.prices);
    const nVal = nasdaqShares * row.prices['367380'];
    const cVal = cdShares * row.prices['459580'];

    series.push({
      date: row.date,
      principal: round(principal, 0),
      portfolio: round(pVal, 0),
      nasdaq100: round(nVal, 0),
      cdRate: round(cVal, 0),
      portfolioReturnPct: round(((pVal - principal) / principal) * 100, 2),
      nasdaqReturnPct: round(((nVal - principal) / principal) * 100, 2),
      cdReturnPct: round(((cVal - principal) / principal) * 100, 2),
      portfolioIndex: round((pVal / principal) * 100, 2),
      nasdaqIndex: round((nVal / principal) * 100, 2),
      cdIndex: round((cVal / principal) * 100, 2),
    });
  }

  const dates = series.map((s) => s.date);
  const principals = series.map((s) => s.principal);
  const portMetrics = computeRiskMetrics(series.map((s) => s.portfolio), principals, dates);
  const nasdaqMetrics = computeRiskMetrics(series.map((s) => s.nasdaq100), principals, dates);
  const cdMetrics = computeRiskMetrics(series.map((s) => s.cdRate), principals, dates);

  return {
    series,
    metrics: {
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
    },
  };
}

function sliceRowsByMonths(rows, months) {
  if (!rows.length) return [];
  const latestDate = rows[rows.length - 1].date;
  const d = new Date(`${latestDate}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  const cutoff = d.toISOString().slice(0, 10);
  const sliced = rows.filter((r) => r.date >= cutoff);
  return sliced.length >= 2 ? sliced : rows;
}

async function main() {
  const config = await readJsonSafe(CONFIG_PATH);
  if (!config) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }

  const prevState = await readJsonSafe(LIVE_STATE_PATH, null);
  const targetWeights = Object.fromEntries(
    PORTFOLIO_CODES.map((code) => [code, config.etfs[code].targetWeight])
  );
  const basePrincipal = Number(config.meta.baseVirtualPrincipal || 10000000);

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

  // Determine live anchorDate
  let anchorDate = config.meta.anchorDate;
  if (!anchorDate || anchorDate === 'auto') {
    if (dataMode === 'live') {
      anchorDate = prevState?.dataMode === 'live' && prevState?.anchorDate
        ? prevState.anchorDate
        : latestRow.date;
    } else {
      anchorDate = latestRow.date;
    }
  }

  // Persist live anchor date only when running live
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

  const stock1Live = simulateLiveAccount(config.accounts.stock1, targetWeights, alignedRows, anchorDate);
  const stock2Live = simulateLiveAccount(config.accounts.stock2, targetWeights, alignedRows, anchorDate);

  const stock1Snapshot = buildHoldingsSnapshot(config, stock1Live.holdings, latestRow.prices, prevRow.prices);
  const stock2Snapshot = buildHoldingsSnapshot(config, stock2Live.holdings, latestRow.prices, prevRow.prices);

  const stock1Last = stock1Live.series[stock1Live.series.length - 1];
  const stock2Last = stock2Live.series[stock2Live.series.length - 1];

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

  // Backtest periods: 3M, 6M, 1Y for both Lump Sum (stock1) and DCA (stock2)
  const backtest = {
    lumpSum: {
      '3m': simulateBacktest(sliceRowsByMonths(alignedRows, 3), basePrincipal, targetWeights, null),
      '6m': simulateBacktest(sliceRowsByMonths(alignedRows, 6), basePrincipal, targetWeights, null),
      '1y': simulateBacktest(sliceRowsByMonths(alignedRows, 12), basePrincipal, targetWeights, null),
    },
    dca: {
      '3m': simulateBacktest(sliceRowsByMonths(alignedRows, 3), basePrincipal, targetWeights, config.accounts.stock2.dca),
      '6m': simulateBacktest(sliceRowsByMonths(alignedRows, 6), basePrincipal, targetWeights, config.accounts.stock2.dca),
      '1y': simulateBacktest(sliceRowsByMonths(alignedRows, 12), basePrincipal, targetWeights, config.accounts.stock2.dca),
    },
  };

  // Keep dailyChangePct on account level accurately aligned with holdings daily moves
  const stock1PrevEval = computeHoldingsValue(stock1Live.holdings, prevRow.prices);
  const stock2PrevEval = computeHoldingsValue(stock2Live.holdings, prevRow.prices);

  const dashboard = {
    meta: {
      title: config.meta.title,
      baseVirtualPrincipal: basePrincipal,
      updatedAtKst: formatKstTimestamp(),
      latestTradingDate: latestRow.date,
      anchorDate,
      dataMode,
      livePointCount: stock1Live.series.length,
      sources: sourceByCode,
    },
    etfPrices,
    benchmarks: config.benchmarks,
    accounts: {
      stock1: {
        id: 'stock1',
        label: config.accounts.stock1.label,
        subtitle: config.accounts.stock1.subtitle,
        type: config.accounts.stock1.type,
        virtualPrincipal: round(stock1Live.principal, 0),
        virtualValue: stock1Snapshot.totalValue,
        virtualProfit: round(stock1Snapshot.totalValue - stock1Live.principal, 0),
        simpleReturnPct: round(((stock1Snapshot.totalValue - stock1Live.principal) / stock1Live.principal) * 100, 2),
        twrPct: stock1Last.twrPct,
        dailyChangePct: stock1PrevEval > 0 ? round(((stock1Snapshot.totalValue - stock1PrevEval) / stock1PrevEval) * 100, 2) : 0,
        dca: { enabled: false },
        holdings: stock1Snapshot.items,
        appliedEvents: stock1Live.appliedEvents.slice(-6).reverse(),
      },
      stock2: {
        id: 'stock2',
        label: config.accounts.stock2.label,
        subtitle: config.accounts.stock2.subtitle,
        type: config.accounts.stock2.type,
        virtualPrincipal: round(stock2Live.principal, 0),
        virtualValue: stock2Snapshot.totalValue,
        virtualProfit: round(stock2Snapshot.totalValue - stock2Live.principal, 0),
        simpleReturnPct: round(((stock2Snapshot.totalValue - stock2Live.principal) / stock2Live.principal) * 100, 2),
        twrPct: stock2Last.twrPct,
        dailyChangePct: stock2PrevEval > 0 ? round(((stock2Snapshot.totalValue - stock2PrevEval) / stock2PrevEval) * 100, 2) : 0,
        dca: {
          enabled: true,
          dayOfMonth: config.accounts.stock2.dca.dayOfMonth,
          monthlyVirtualAmount: config.accounts.stock2.dca.monthlyVirtualAmount,
          allocation: config.accounts.stock2.dca.allocation,
        },
        holdings: stock2Snapshot.items,
        appliedEvents: stock2Live.appliedEvents.slice(-6).reverse(),
        overridesCount: Object.keys(config.accounts.stock2.monthlyOverrides || {}).length,
      },
    },
    liveSeries: {
      stock1: stock1Live.series,
      stock2: stock2Live.series,
    },
    backtest,
  };

  await fs.writeFile(DASHBOARD_PATH, JSON.stringify(dashboard, null, 2) + '\n', 'utf8');
  console.log(`Generated ${DASHBOARD_PATH}`);
  console.log(`  mode=${dataMode}, latest=${latestRow.date}, anchor=${anchorDate}`);
  console.log(
    `  stock1: value=${dashboard.accounts.stock1.virtualValue.toLocaleString()} (${dashboard.accounts.stock1.simpleReturnPct}%)`
  );
  console.log(
    `  stock2: value=${dashboard.accounts.stock2.virtualValue.toLocaleString()} (${dashboard.accounts.stock2.simpleReturnPct}%)`
  );
}

main().catch((err) => {
  console.error('[error]', err);
  process.exit(1);
});
