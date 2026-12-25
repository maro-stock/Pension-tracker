(() => {
  'use strict';

  const BASE_PRINCIPAL = 10000000;
  const state = {
    data: null,
    unit: 'krw', // 'krw' | 'index'
    view: 'backtest', // 'backtest' | 'live'
    account: 'stock1', // 'stock1' | 'stock2'
    period: '1y', // '3m' | '6m' | '1y'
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

  function fmtDisplayValue(valueKrw, principalKrw = BASE_PRINCIPAL) {
    if (state.unit === 'index') {
      const idx = principalKrw > 0 ? (valueKrw / principalKrw) * 100 : 100;
      return `${idx.toFixed(2)}pt`;
    }
    return fmtKrw(valueKrw);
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
    badge.textContent = isLive ? '실시간 자동갱신' : '초기 미리보기 (시드 데이터)';
    badge.classList.toggle('live', isLive);
    el('updatedAtText').textContent = `갱신: ${data.meta.updatedAtKst}`;
    el('latestDateText').textContent = `시세 기준일: ${data.meta.latestTradingDate}`;
    el('liveCountBadge').textContent = `${data.meta.livePointCount}일`;
  }

  function renderKpis(data) {
    const s1 = data.accounts.stock1;
    const s2 = data.accounts.stock2;
    const bt1y = data.backtest.lumpSum['1y'].metrics;

    // Stock 1
    el('kpiStock1Value').textContent = fmtDisplayValue(s1.virtualValue, s1.virtualPrincipal);
    setSignedText(el('kpiStock1Return'), fmtPct(s1.simpleReturnPct), s1.simpleReturnPct);
    const s1Daily = el('kpiStock1Daily');
    s1Daily.textContent = `전일대비 ${fmtPct(s1.dailyChangePct)}`;
    s1Daily.className = `kpi-daily ${colorClass(s1.dailyChangePct)}`;
    el('kpiStock1Foot').textContent =
      state.unit === 'index'
        ? '초기 기준 100.00pt 대비 평가 지수'
        : `가상 원금 ${fmtKrwMan(s1.virtualPrincipal)} · 손익 ${signPrefix(s1.virtualProfit)}${fmtKrw(s1.virtualProfit)}`;

    // Stock 2
    el('kpiStock2Value').textContent = fmtDisplayValue(s2.virtualValue, s2.virtualPrincipal);
    setSignedText(el('kpiStock2Return'), fmtPct(s2.simpleReturnPct), s2.simpleReturnPct);
    const s2Twr = el('kpiStock2Twr');
    s2Twr.textContent = `전일대비 ${fmtPct(s2.dailyChangePct)} · TWR ${fmtPct(s2.twrPct)}`;
    s2Twr.className = 'kpi-daily';
    el('kpiStock2Foot').textContent =
      state.unit === 'index'
        ? '원금 기준 100.00pt · 매월 적립식'
        : `누적 가상원금 ${fmtKrw(s2.virtualPrincipal)}`;

    // Benchmark 1: Nasdaq 100 (1Y lump sum reference)
    const nas = bt1y.nasdaq100;
    const port1y = bt1y.portfolio;
    el('kpiNasdaqValue').textContent = fmtDisplayValue(nas.finalValue, nas.finalPrincipal);
    setSignedText(el('kpiNasdaqReturn'), fmtPct(nas.totalReturnPct), nas.totalReturnPct);
    const nasDiff = el('kpiNasdaqDiff');
    const diffVsNas = port1y.totalReturnPct - nas.totalReturnPct;
    nasDiff.textContent = `70:20:10 대비 ${fmtDiffPt(-diffVsNas)}`;
    nasDiff.className = 'kpi-daily';
    el('kpiNasdaqFoot').textContent = `ACE 미국나스닥100 · 최근 1년 MDD ${nas.mddPct.toFixed(1)}%`;

    // Benchmark 2: CD Rate (1Y lump sum reference)
    const cd = bt1y.cdRate;
    el('kpiCdValue').textContent = fmtDisplayValue(cd.finalValue, cd.finalPrincipal);
    setSignedText(el('kpiCdReturn'), fmtPct(cd.totalReturnPct), cd.totalReturnPct);
    const cdDiff = el('kpiCdDiff');
    const excessVsCd = port1y.totalReturnPct - cd.totalReturnPct;
    cdDiff.textContent = `70:20:10 초과수익 ${fmtDiffPt(excessVsCd)}`;
    cdDiff.className = 'kpi-daily';
    el('kpiCdFoot').textContent = `KODEX CD금리액티브 · 최근 1년 MDD ${cd.mddPct.toFixed(1)}%`;
  }

  function getActiveChartColors() {
    const isDark = state.theme === 'dark';
    return {
      grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.08)',
      tick: isDark ? '#94a3b8' : '#475569',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipText: isDark ? '#f1f5f9' : '#0f172a',
      tooltipBorder: isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.15)',
      portfolio: '#3b82f6',
      nasdaq: '#a855f7',
      cd: isDark ? '#94a3b8' : '#64748b',
    };
  }

  function renderMainChart(data) {
    const canvas = el('performanceChart');
    if (!canvas) return;
    const periodControls = el('periodControls');
    const liveNotice = el('liveInfoNotice');
    const colors = getActiveChartColors();

    periodControls.classList.toggle('hidden', state.view === 'live');

    let labels = [];
    let pData = [];
    let nData = [];
    let cData = [];
    let pMeta = [];
    let nMeta = [];
    let cMeta = [];
    let metricsRows = [];

    if (state.view === 'live') {
      const liveArr = data.liveSeries[state.account] || [];
      const acc = data.accounts[state.account];
      el('chartSubtitle').textContent = `${acc.label} 실시간 누적 추적 (시작일 ${data.meta.anchorDate})`;

      if (liveArr.length < 3) {
        liveNotice.classList.remove('hidden');
        liveNotice.innerHTML =
          `실시간 추적은 <strong>${data.meta.anchorDate}</strong>부터 시작되었으며, 현재 <strong>${liveArr.length}개 거래일</strong>이 기록되었습니다. ` +
          `GitHub Actions가 평일 장중/장 마감마다 자동 갱신하면 이 그래프가 계속 길어집니다. ` +
          `과거 1년 흐름을 보시려면 <strong>최근 백테스트</strong> 탭을 선택하세요.`;
      } else {
        liveNotice.classList.add('hidden');
      }

      labels = liveArr.map((r) => r.date);
      if (state.unit === 'index') {
        pData = liveArr.map((r) => r.portfolioIndex);
        nData = liveArr.map((r) => r.nasdaqIndex);
        cData = liveArr.map((r) => r.cdIndex);
      } else {
        pData = liveArr.map((r) => r.value);
        nData = liveArr.map((r) => r.nasdaqValue);
        cData = liveArr.map((r) => r.cdValue);
      }
      pMeta = liveArr.map((r) => r.twrPct);
      nMeta = liveArr.map((r) => Number((r.nasdaqIndex - 100).toFixed(2)));
      cMeta = liveArr.map((r) => Number((r.cdIndex - 100).toFixed(2)));

      const last = liveArr[liveArr.length - 1];
      const pRet = last ? last.twrPct : 0;
      const nRet = last ? Number((last.nasdaqIndex - 100).toFixed(2)) : 0;
      const cRet = last ? Number((last.cdIndex - 100).toFixed(2)) : 0;

      metricsRows = [
        {
          name: `${acc.label} (70:20:10)`,
          color: colors.portfolio,
          finalValue: last?.value || acc.virtualValue,
          principal: last?.principal || acc.virtualPrincipal,
          ret: last?.simpleReturnPct ?? acc.simpleReturnPct,
          mdd: null,
          vol: null,
          alphaCd: pRet - cRet,
        },
        {
          name: 'ACE 미국나스닥100 (100%)',
          color: colors.nasdaq,
          finalValue: last?.nasdaqValue || BASE_PRINCIPAL,
          principal: last?.principal || BASE_PRINCIPAL,
          ret: nRet,
          mdd: null,
          vol: null,
          alphaCd: nRet - cRet,
        },
        {
          name: 'KODEX CD금리액티브 (안전자산)',
          color: colors.cd,
          finalValue: last?.cdValue || BASE_PRINCIPAL,
          principal: last?.principal || BASE_PRINCIPAL,
          ret: cRet,
          mdd: null,
          vol: null,
          alphaCd: 0,
        },
      ];
    } else {
      liveNotice.classList.add('hidden');
      const modeKey = state.account === 'stock1' ? 'lumpSum' : 'dca';
      const modeLabel = state.account === 'stock1' ? '거치식' : '매월 적립식 (비율 환산)';
      const bt = data.backtest[modeKey][state.period];
      const periodText = state.period === '3m' ? '최근 3개월' : state.period === '6m' ? '최근 6개월' : '최근 1년';
      el('chartSubtitle').textContent = `${periodText} 백테스트 · ${modeLabel} · 70:20:10 vs 나스닥100 100% vs CD금리`;

      const rows = bt.series;
      labels = rows.map((r) => r.date);
      if (state.unit === 'index') {
        pData = rows.map((r) => r.portfolioIndex);
        nData = rows.map((r) => r.nasdaqIndex);
        cData = rows.map((r) => r.cdIndex);
      } else {
        pData = rows.map((r) => r.portfolio);
        nData = rows.map((r) => r.nasdaq100);
        cData = rows.map((r) => r.cdRate);
      }
      pMeta = rows.map((r) => r.portfolioReturnPct);
      nMeta = rows.map((r) => r.nasdaqReturnPct);
      cMeta = rows.map((r) => r.cdReturnPct);

      const m = bt.metrics;
      metricsRows = [
        {
          name: '내 포트폴리오 (70:20:10)',
          color: colors.portfolio,
          finalValue: m.portfolio.finalValue,
          principal: m.portfolio.finalPrincipal,
          ret: m.portfolio.totalReturnPct,
          mdd: m.portfolio.mddPct,
          vol: m.portfolio.volatilityPct,
          alphaCd: m.portfolio.alphaVsCdPct,
        },
        {
          name: 'ACE 미국나스닥100 (100%)',
          color: colors.nasdaq,
          finalValue: m.nasdaq100.finalValue,
          principal: m.nasdaq100.finalPrincipal,
          ret: m.nasdaq100.totalReturnPct,
          mdd: m.nasdaq100.mddPct,
          vol: m.nasdaq100.volatilityPct,
          alphaCd: m.nasdaq100.alphaVsCdPct,
        },
        {
          name: 'KODEX CD금리액티브 (안전자산)',
          color: colors.cd,
          finalValue: m.cdRate.finalValue,
          principal: m.cdRate.finalPrincipal,
          ret: m.cdRate.totalReturnPct,
          mdd: m.cdRate.mddPct,
          vol: m.cdRate.volatilityPct,
          alphaCd: 0,
        },
      ];
    }

    if (state.perfChart) {
      state.perfChart.destroy();
    }

    const showPoints = labels.length <= 10;
    state.perfChart = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: '내 포트폴리오 (70:20:10)',
            data: pData,
            borderColor: colors.portfolio,
            backgroundColor: 'rgba(59, 130, 246, 0.10)',
            borderWidth: 2.6,
            fill: false,
            tension: 0.2,
            pointRadius: showPoints ? 4 : 0,
            pointHoverRadius: 5,
            metaReturns: pMeta,
          },
          {
            label: 'ACE 미국나스닥100 (100%)',
            data: nData,
            borderColor: colors.nasdaq,
            borderWidth: 2.1,
            borderDash: [4, 3],
            fill: false,
            tension: 0.2,
            pointRadius: showPoints ? 4 : 0,
            pointHoverRadius: 5,
            metaReturns: nMeta,
          },
          {
            label: 'KODEX CD금리액티브 (안전자산)',
            data: cData,
            borderColor: colors.cd,
            borderWidth: 2.0,
            fill: false,
            tension: 0.1,
            pointRadius: showPoints ? 4 : 0,
            pointHoverRadius: 5,
            metaReturns: cMeta,
          },
        ],
      },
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
                if (state.unit === 'index') {
                  return ` ${ctx.dataset.label}: ${val.toFixed(2)}pt${retStr}`;
                }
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
            grid: { color: colors.grid },
            ticks: {
              color: colors.tick,
              font: { family: 'Pretendard', size: 11 },
              callback(value) {
                if (state.unit === 'index') {
                  return `${Number(value).toFixed(0)}pt`;
                }
                return `${Math.round(Number(value) / 10000).toLocaleString('ko-KR')}만`;
              },
            },
          },
        },
      },
    });

    // Render comparison metrics table
    const tbody = el('metricsTableBody');
    tbody.innerHTML = metricsRows
      .map((row) => {
        const valText =
          state.unit === 'index'
            ? `${((row.finalValue / row.principal) * 100).toFixed(2)}pt`
            : fmtKrw(row.finalValue);
        return `
          <tr>
            <td><span class="legend-dot" style="background:${row.color}"></span><strong>${row.name}</strong></td>
            <td class="right">${valText}</td>
            <td class="right ${colorClass(row.ret)}"><strong>${fmtPct(row.ret)}</strong></td>
            <td class="right ${row.mdd != null ? 'neg' : 'flat'}">${row.mdd != null ? `${row.mdd.toFixed(2)}%` : '누적중'}</td>
            <td class="right flat">${row.vol != null ? `${row.vol.toFixed(2)}%` : '누적중'}</td>
            <td class="right ${colorClass(row.alphaCd)}">${fmtDiffPt(row.alphaCd)}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderAccountDetail(acc, ids) {
    el(ids.summaryVal).textContent = fmtDisplayValue(acc.virtualValue, acc.virtualPrincipal);
    setSignedText(el(ids.summaryRet), fmtPct(acc.simpleReturnPct), acc.simpleReturnPct);

    if (ids.dcaPrincipal) {
      el(ids.dcaPrincipal).textContent =
        state.unit === 'index'
          ? `원금 기준 100.00pt · TWR ${fmtPct(acc.twrPct)}`
          : `누적 가상원금 ${fmtKrw(acc.virtualPrincipal)}`;
    }

    // Doughnut Chart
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

    // Target vs Current drift bars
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
            <div class="bar-track" title="검은/흰 눈금선이 목표 비중(${h.targetWeightPct}%)입니다">
              <div class="bar-fill" style="width:${barWidth}%; background:${h.color}"></div>
              <div class="bar-target-mark" style="left:${targetPos}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Holdings Table
    el(ids.holdings).innerHTML = acc.holdings
      .map((h) => {
        const valText =
          state.unit === 'index'
            ? `${((h.virtualValue / acc.virtualPrincipal) * 100).toFixed(2)}pt`
            : fmtKrw(h.virtualValue);
        return `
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
            <td class="right">${valText}</td>
            <td class="right ${colorClass(h.returnPct)}"><strong>${fmtPct(h.returnPct)}</strong></td>
          </tr>
        `;
      })
      .join('');

    // Recent applied events (if any)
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
                  ? state.unit === 'index'
                    ? `+${((ev.virtualAmount / BASE_PRINCIPAL) * 100).toFixed(2)}pt`
                    : `+${ev.virtualAmount.toLocaleString('ko-KR')}원`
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
    document.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.unit = btn.dataset.unit;
        document.querySelectorAll('[data-unit]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAll();
      });
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.view = btn.dataset.view;
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMainChart(state.data);
      });
    });

    document.querySelectorAll('[data-account]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.account = btn.dataset.account;
        document.querySelectorAll('[data-account]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMainChart(state.data);
      });
    });

    document.querySelectorAll('[data-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.period = btn.dataset.period;
        document.querySelectorAll('[data-period]').forEach((b) => b.classList.toggle('active', b === btn));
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
      // Auto-select backtest when live tracking has fewer than 3 days
      state.view = state.data.meta.livePointCount >= 3 ? 'live' : 'backtest';
      document.querySelectorAll('[data-view]').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === state.view);
      });
      renderAll();
    } catch (err) {
      const banner = el('errorBanner');
      banner.classList.remove('hidden');
      banner.textContent = `데이터 파일을 불러오지 못했습니다 (${err.message}). 로컬에서 여는 경우 간단한 HTTP 서버를 사용하거나 GitHub Pages 배포 후 접속해 주세요.`;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
