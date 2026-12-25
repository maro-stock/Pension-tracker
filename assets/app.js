(() => {
  'use strict';

  const BASE_PRINCIPAL = 10000000;
  const state = {
    data: null,
    mode: 'stock1', // 'stock1' | 'stock2' | 'all'
    theme: localStorage.getItem('pt-theme') || 'dark',
    perfChart: null,
    doughnuts: {},
  };

  function el(id) {
    return document.getElementById(id);
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('pt-theme', theme);
    const icon = el('themeIcon');
    if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  function colorClass(val) {
    if (val > 0.004) return 'pos';
    if (val < -0.004) return 'neg';
    return 'flat';
  }

  function signPrefix(val) {
    return val > 0.004 ? '+' : '';
  }

  function fmtPct(val, digits = 2) {
    if (val == null || !Number.isFinite(val)) return '-';
    return `${signPrefix(val)}${val.toFixed(digits)}%`;
  }

  function fmtDiffPt(val, digits = 2) {
    if (val == null || !Number.isFinite(val)) return '-';
    return `${signPrefix(val)}${val.toFixed(digits)}%p`;
  }

  function fmtKrw(val) {
    if (val == null || !Number.isFinite(val)) return '-';
    const abs = Math.round(Math.abs(val));
    const sign = val < 0 ? '-' : '';
    if (abs >= 100000000) {
      return `${sign}${(abs / 100000000).toFixed(2)}억 원`;
    }
    return `${sign}${abs.toLocaleString('ko-KR')}원`;
  }

  function fmtKrwMan(val) {
    if (val == null || !Number.isFinite(val)) return '-';
    const man = Math.round(val / 10000);
    return `${man.toLocaleString('ko-KR')}만 원`;
  }

  function setSignedText(node, text, numericVal) {
    if (!node) return;
    node.textContent = text;
    node.classList.remove('pos', 'neg', 'flat');
    node.classList.add(colorClass(numericVal));
  }

  function renderHeader(data) {
    const badge = el('statusBadge');
    const isLive = data.meta.dataMode === 'live';
    badge.textContent = isLive ? '실시간 자동갱신' : '초기 시드 미리보기';
    badge.classList.toggle('live', isLive);
    el('updatedAtText').textContent = `갱신: ${data.meta.updatedAtKst}`;
    el('latestDateText').textContent = `추적 시작: ${data.meta.anchorDate} · 시세 기준일: ${data.meta.latestTradingDate}`;
    el('liveCountBadge').textContent = `${data.meta.livePointCount}거래일`;
  }

  function renderKpis(data) {
    const s1 = data.accounts.stock1;
    const s2 = data.accounts.stock2;
    const m1 = data.liveMetrics.stock1;

    const isFirstDay = data.meta.livePointCount === 1;
    const dailyLabelPrefix = isFirstDay ? '당일(시가→종가)' : '전일대비';

    // Stock 1
    el('kpiStock1Value').textContent = fmtKrw(s1.virtualValue);
    setSignedText(el('kpiStock1Return'), fmtPct(s1.simpleReturnPct), s1.simpleReturnPct);
    const s1Daily = el('kpiStock1Daily');
    s1Daily.textContent = `${dailyLabelPrefix} ${fmtPct(s1.dailyChangePct)}`;
    s1Daily.className = `kpi-daily ${colorClass(s1.dailyChangePct)}`;
    el('kpiStock1Foot').textContent =
      `가상 원금 ${fmtKrwMan(s1.virtualPrincipal)} · 손익 ${signPrefix(s1.virtualProfit)}${fmtKrw(s1.virtualProfit)}`;

    // Stock 2
    el('kpiStock2Value').textContent = fmtKrw(s2.virtualValue);
    setSignedText(el('kpiStock2Return'), fmtPct(s2.simpleReturnPct), s2.simpleReturnPct);
    const s2Twr = el('kpiStock2Twr');
    s2Twr.textContent = `${dailyLabelPrefix} ${fmtPct(s2.dailyChangePct)} · TWR ${fmtPct(s2.twrPct)}`;
    s2Twr.className = 'kpi-daily';
    el('kpiStock2Foot').textContent = `누적 가상원금 ${fmtKrw(s2.virtualPrincipal)}`;

    // Benchmark 1: Nasdaq 100 (12.24 onward)
    const nas = m1.nasdaq100;
    const port1 = m1.portfolio;
    el('kpiNasdaqValue').textContent = fmtKrw(nas.finalValue);
    setSignedText(el('kpiNasdaqReturn'), fmtPct(nas.totalReturnPct), nas.totalReturnPct);
    const nasDiff = el('kpiNasdaqDiff');
    nasDiff.textContent = `계좌1 대비 ${fmtDiffPt(nas.totalReturnPct - port1.totalReturnPct)}`;
    nasDiff.className = 'kpi-daily';
    el('kpiNasdaqFoot').textContent = `ACE 미국나스닥100 · ${data.meta.anchorDate} 이후 누적`;

    // Benchmark 2: CD Rate (12.24 onward)
    const cd = m1.cdRate;
    el('kpiCdValue').textContent = fmtKrw(cd.finalValue);
    setSignedText(el('kpiCdReturn'), fmtPct(cd.totalReturnPct), cd.totalReturnPct);
    const cdDiff = el('kpiCdDiff');
    cdDiff.textContent = `계좌1 초과수익 ${fmtDiffPt(port1.totalReturnPct - cd.totalReturnPct)}`;
    cdDiff.className = 'kpi-daily';
    el('kpiCdFoot').textContent = `KODEX CD금리액티브 · ${data.meta.anchorDate} 이후 누적`;
  }

  function getActiveChartColors() {
    const isDark = state.theme === 'dark';
    return {
      grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.08)',
      tick: isDark ? '#94a3b8' : '#475569',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipText: isDark ? '#f1f5f9' : '#0f172a',
      tooltipBorder: isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.15)',
      stock1: '#3b82f6',
      stock2: '#10b981',
      nasdaq: '#a855f7',
      cd: isDark ? '#94a3b8' : '#64748b',
    };
  }

  function renderMainChart(data) {
    const canvas = el('performanceChart');
    if (!canvas) return;
    const liveNotice = el('liveInfoNotice');
    const colors = getActiveChartColors();

    const s1Series = data.liveSeries.stock1 || [];
    const s2Series = data.liveSeries.stock2 || [];
    const m1 = data.liveMetrics.stock1;
    const m2 = data.liveMetrics.stock2;
    const anchor = data.meta.anchorDate;

    if (data.meta.livePointCount < 2) {
      liveNotice.classList.remove('hidden');
      liveNotice.innerHTML =
        `<strong>${anchor}</strong> 오전 매수(시가, 가상 1,000만 원) 기준으로 <strong>${anchor}</strong> 당일 변동까지 반영되었습니다. ` +
        `다음 거래일부터 평일 장중(09:05~15:35 KST) 30분 간격 및 장 마감(16:05 KST)마다 자동 누적됩니다.`;
    } else {
      liveNotice.classList.add('hidden');
    }

    const labels = s1Series.map((r) => r.date);
    const showPoints = labels.length <= 15;
    let datasets = [];
    let metricsRows = [];

    if (state.mode === 'stock1') {
      el('chartSubtitle').textContent = `계좌 1 (거치식) vs 나스닥100 100% vs CD금리 안전자산 · ${anchor} 가상 1,000만 원 출발`;
      datasets = [
        {
          label: '계좌 1 · 거치식 (70:20:10)',
          data: s1Series.map((r) => r.value),
          borderColor: colors.stock1,
          borderWidth: 2.6,
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4.5 : 0,
          pointHoverRadius: 6,
          metaReturns: s1Series.map((r) => r.simpleReturnPct),
        },
        {
          label: 'ACE 미국나스닥100 (100%)',
          data: s1Series.map((r) => r.nasdaqValue),
          borderColor: colors.nasdaq,
          borderWidth: 2.1,
          borderDash: [4, 3],
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s1Series.map((r) => r.nasdaqReturnPct),
        },
        {
          label: 'KODEX CD금리액티브 (안전자산)',
          data: s1Series.map((r) => r.cdValue),
          borderColor: colors.cd,
          borderWidth: 2.0,
          fill: false,
          tension: 0.1,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s1Series.map((r) => r.cdReturnPct),
        },
      ];
      metricsRows = [
        { name: '계좌 1 · 거치식 (70:20:10)', color: colors.stock1, m: m1.portfolio },
        { name: 'ACE 미국나스닥100 (100%)', color: colors.nasdaq, m: m1.nasdaq100 },
        { name: 'KODEX CD금리액티브 (안전자산)', color: colors.cd, m: m1.cdRate },
      ];
    } else if (state.mode === 'stock2') {
      el('chartSubtitle').textContent = `계좌 2 (매월 적립식) vs 동일 적립 조건 비교군 · ${anchor} 가상 1,000만 원 출발`;
      datasets = [
        {
          label: '계좌 2 · 적립식 (70:20:10)',
          data: s2Series.map((r) => r.value),
          borderColor: colors.stock2,
          borderWidth: 2.6,
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4.5 : 0,
          pointHoverRadius: 6,
          metaReturns: s2Series.map((r) => r.simpleReturnPct),
        },
        {
          label: 'ACE 미국나스닥100 (100% · 동일 적립)',
          data: s2Series.map((r) => r.nasdaqValue),
          borderColor: colors.nasdaq,
          borderWidth: 2.1,
          borderDash: [4, 3],
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s2Series.map((r) => r.nasdaqReturnPct),
        },
        {
          label: 'KODEX CD금리액티브 (안전자산 · 동일 적립)',
          data: s2Series.map((r) => r.cdValue),
          borderColor: colors.cd,
          borderWidth: 2.0,
          fill: false,
          tension: 0.1,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s2Series.map((r) => r.cdReturnPct),
        },
      ];
      metricsRows = [
        { name: '계좌 2 · 적립식 (70:20:10)', color: colors.stock2, m: m2.portfolio },
        { name: 'ACE 미국나스닥100 (동일 적립)', color: colors.nasdaq, m: m2.nasdaq100 },
        { name: 'KODEX CD금리액티브 (동일 적립)', color: colors.cd, m: m2.cdRate },
      ];
    } else {
      el('chartSubtitle').textContent = `계좌 1 · 계좌 2 · 거치식 비교군 2종 전체 비교 · ${anchor} 가상 1,000만 원 출발`;
      datasets = [
        {
          label: '계좌 1 · 거치식 (70:20:10)',
          data: s1Series.map((r) => r.value),
          borderColor: colors.stock1,
          borderWidth: 2.5,
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4.5 : 0,
          pointHoverRadius: 6,
          metaReturns: s1Series.map((r) => r.simpleReturnPct),
        },
        {
          label: '계좌 2 · 적립식 (70:20:10)',
          data: s2Series.map((r) => r.value),
          borderColor: colors.stock2,
          borderWidth: 2.5,
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4.5 : 0,
          pointHoverRadius: 6,
          metaReturns: s2Series.map((r) => r.simpleReturnPct),
        },
        {
          label: 'ACE 미국나스닥100 (100% 거치식)',
          data: s1Series.map((r) => r.nasdaqValue),
          borderColor: colors.nasdaq,
          borderWidth: 2.0,
          borderDash: [4, 3],
          fill: false,
          tension: 0.2,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s1Series.map((r) => r.nasdaqReturnPct),
        },
        {
          label: 'KODEX CD금리액티브 (안전자산 거치식)',
          data: s1Series.map((r) => r.cdValue),
          borderColor: colors.cd,
          borderWidth: 1.9,
          fill: false,
          tension: 0.1,
          pointRadius: showPoints ? 4 : 0,
          pointHoverRadius: 5,
          metaReturns: s1Series.map((r) => r.cdReturnPct),
        },
      ];
      metricsRows = [
        { name: '계좌 1 · 거치식 (70:20:10)', color: colors.stock1, m: m1.portfolio },
        { name: '계좌 2 · 적립식 (70:20:10)', color: colors.stock2, m: m2.portfolio },
        { name: 'ACE 미국나스닥100 (거치식)', color: colors.nasdaq, m: m1.nasdaq100 },
        { name: 'KODEX CD금리액티브 (거치식)', color: colors.cd, m: m1.cdRate },
      ];
    }

    const allValues = datasets.flatMap((d) => d.data);
    const minVal = Math.min(...allValues, BASE_PRINCIPAL);
    const maxVal = Math.max(...allValues, BASE_PRINCIPAL);
    const spread = maxVal - minVal;
    let yAxisExtra = {};
    if (spread < 200000) {
      const pad = Math.max(50000, Math.round(spread * 0.5));
      yAxisExtra = {
        suggestedMin: Math.floor((minVal - pad) / 50000) * 50000,
        suggestedMax: Math.ceil((maxVal + pad) / 50000) * 50000,
      };
    }

    if (state.perfChart) {
      state.perfChart.destroy();
    }

    state.perfChart = new Chart(canvas, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: colors.tick,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              padding: 16,
              font: { family: 'Pretendard', size: 12, weight: '600' },
            },
          },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            padding: 12,
            titleFont: { family: 'Pretendard', size: 12, weight: '700' },
            bodyFont: { family: 'Pretendard', size: 12 },
            callbacks: {
              label(ctx) {
                const val = ctx.parsed.y;
                const ret = ctx.dataset.metaReturns?.[ctx.dataIndex];
                const retStr = ret != null ? ` (${fmtPct(ret)})` : '';
                return ` ${ctx.dataset.label}: ${Math.round(val).toLocaleString('ko-KR')}원${retStr}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: colors.tick,
              maxTicksLimit: 8,
              font: { family: 'Pretendard', size: 11 },
            },
          },
          y: {
            ...yAxisExtra,
            grid: { color: colors.grid },
            ticks: {
              color: colors.tick,
              font: { family: 'Pretendard', size: 11 },
              callback(value) {
                return `${Math.round(Number(value) / 10000).toLocaleString('ko-KR')}만`;
              },
            },
          },
        },
      },
    });

    el('metricsTableBody').innerHTML = metricsRows
      .map(({ name, color, m }) => `
        <tr>
          <td><span class="legend-dot" style="background:${color}"></span><strong>${name}</strong></td>
          <td class="right">${fmtKrw(m.finalValue)}</td>
          <td class="right flat">${fmtKrw(m.finalPrincipal)}</td>
          <td class="right ${colorClass(m.totalReturnPct)}"><strong>${fmtPct(m.totalReturnPct)}</strong></td>
          <td class="right ${m.mddPct != null ? 'neg' : 'flat'}">${m.mddPct != null ? `${m.mddPct.toFixed(2)}%` : '누적중'}</td>
          <td class="right ${colorClass(m.alphaVsCdPct)}">${fmtDiffPt(m.alphaVsCdPct)}</td>
        </tr>
      `)
      .join('');
  }

  function renderAccountDetail(acc, ids) {
    el(ids.summaryVal).textContent = fmtKrw(acc.virtualValue);
    setSignedText(el(ids.summaryRet), fmtPct(acc.simpleReturnPct), acc.simpleReturnPct);

    if (ids.dcaPrincipal) {
      el(ids.dcaPrincipal).textContent = `누적 가상원금 ${fmtKrw(acc.virtualPrincipal)}`;
    }

    const canvas = el(ids.doughnut);
    if (state.doughnuts[acc.id]) {
      state.doughnuts[acc.id].destroy();
    }
    const colors = getActiveChartColors();
    state.doughnuts[acc.id] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: acc.holdings.map((h) => h.shortName),
        datasets: [
          {
            data: acc.holdings.map((h) => h.weightPct),
            backgroundColor: acc.holdings.map((h) => h.color),
            borderColor: state.theme === 'dark' ? '#151c2c' : '#ffffff',
            borderWidth: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            callbacks: {
              label(ctx) {
                const h = acc.holdings[ctx.dataIndex];
                return ` ${h.shortName}: ${h.weightPct.toFixed(2)}% (목표 ${h.targetWeightPct.toFixed(0)}%)`;
              },
            },
          },
        },
      },
    });

    el(ids.driftBars).innerHTML = acc.holdings
      .map((h) => {
        const barWidth = Math.min(100, Math.max(2, h.weightPct));
        const targetPos = Math.min(100, Math.max(0, h.targetWeightPct));
        const rebBadge = h.needsRebalance ? '<span class="badge-pill badge-rebalance">리밸런싱</span>' : '';
        return `
          <div class="drift-item">
            <div class="drift-label-row">
              <span class="drift-name">
                <span class="legend-dot" style="background:${h.color}; margin-right:0"></span>
                ${h.shortName}${rebBadge}
              </span>
              <span class="drift-numbers">
                <strong>${h.weightPct.toFixed(1)}%</strong> / 목표 ${h.targetWeightPct.toFixed(0)}%
                <span class="${colorClass(h.driftPct)}">(${fmtDiffPt(h.driftPct, 1)})</span>
              </span>
            </div>
            <div class="bar-track" title="눈금선이 목표 비중(${h.targetWeightPct}%)입니다">
              <div class="bar-fill" style="width:${barWidth}%; background:${h.color}"></div>
              <div class="bar-target-mark" style="left:${targetPos}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    el(ids.holdings).innerHTML = acc.holdings
      .map((h) => `
        <tr>
          <td>
            <span class="etf-cell-name">${h.name}</span>
            <span class="etf-cell-code">${h.code} · 전일 ${fmtPct(h.dailyChangePct)}</span>
          </td>
          <td class="right">${h.price.toLocaleString('ko-KR')}원</td>
          <td class="right">
            <strong>${h.weightPct.toFixed(1)}%</strong>
            <span class="etf-cell-code">(${h.targetWeightPct.toFixed(0)}%)</span>
          </td>
          <td class="right">${fmtKrw(h.virtualValue)}</td>
          <td class="right ${colorClass(h.returnPct)}"><strong>${fmtPct(h.returnPct)}</strong></td>
        </tr>
      `)
      .join('');

    const eventBox = el(ids.events);
    if (acc.appliedEvents && acc.appliedEvents.length > 0) {
      eventBox.classList.remove('hidden');
      eventBox.innerHTML = `
        <h4>최근 반영 이벤트 (가상 환산)</h4>
        <div class="event-list">
          ${acc.appliedEvents
            .map((ev) => {
              const amtStr =
                ev.virtualAmount > 0
                  ? `+${ev.virtualAmount.toLocaleString('ko-KR')}원`
                  : '비중 재조정';
              return `
                <div class="event-item">
                  <span>${ev.date} · ${ev.note}</span>
                  <strong>${amtStr}</strong>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    } else {
      eventBox.classList.add('hidden');
    }
  }

  function renderTickers(data) {
    const order = ['367380', '458730', '411060', '459580'];
    el('tickerGrid').innerHTML = order
      .map((code) => {
        const item = data.etfPrices[code];
        if (!item) return '';
        return `
          <div class="ticker-card">
            <div class="ticker-name">${item.name}</div>
            <div class="ticker-code">KRX ${item.code} · 출처 ${item.source.toUpperCase()}</div>
            <div class="ticker-price-row">
              <span class="ticker-price">${item.price.toLocaleString('ko-KR')}원</span>
              <span class="ticker-change ${colorClass(item.dailyChangePct)}">${fmtPct(item.dailyChangePct)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderAll() {
    if (!state.data) return;
    renderHeader(state.data);
    renderKpis(state.data);
    renderMainChart(state.data);
    renderAccountDetail(state.data.accounts.stock1, {
      summaryVal: 'acc1SummaryValue',
      summaryRet: 'acc1SummaryRet',
      doughnut: 'doughnutStock1',
      driftBars: 'driftBarsStock1',
      holdings: 'holdingsStock1',
      events: 'eventsStock1',
    });
    renderAccountDetail(state.data.accounts.stock2, {
      summaryVal: 'acc2SummaryValue',
      summaryRet: 'acc2SummaryRet',
      dcaPrincipal: 'dcaPrincipalText',
      doughnut: 'doughnutStock2',
      driftBars: 'driftBarsStock2',
      holdings: 'holdingsStock2',
      events: 'eventsStock2',
    });
    renderTickers(state.data);
  }

  function bindControls() {
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMainChart(state.data);
      });
    });

    el('themeToggleBtn').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      renderAll();
    });
  }

  async function init() {
    applyTheme(state.theme);
    bindControls();

    try {
      const res = await fetch(`data/dashboard.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      state.data = await res.json();
      renderAll();
    } catch (err) {
      const banner = el('errorBanner');
      banner.classList.remove('hidden');
      banner.textContent = `데이터 파일을 불러오지 못했습니다 (${err.message}). 로컬에서 여는 경우 간단한 HTTP 서버를 사용하거나 GitHub Pages 배포 후 접속해 주세요.`;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
