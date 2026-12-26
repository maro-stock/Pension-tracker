(() => {
  'use strict';

  const BASE_PRINCIPAL = 10000000;
  const state = {
    data: null,
    theme: localStorage.getItem('pt-theme') || 'dark',
    perfChart: null,
    doughnutChart: null,
    maChart: null,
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
      maLine: '#f59e0b',
    };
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
    const port = data.portfolio;
    const m = data.liveMetrics;
    const isFirstDay = data.meta.livePointCount === 1;
    const dailyLabelPrefix = isFirstDay ? '당일(시가→종가)' : '전일대비';

    // Portfolio
    el('kpiPortValue').textContent = fmtKrw(port.virtualValue);
    setSignedText(el('kpiPortReturn'), fmtPct(port.simpleReturnPct), port.simpleReturnPct);
    const dailyEl = el('kpiPortDaily');
    dailyEl.textContent = `${dailyLabelPrefix} ${fmtPct(port.dailyChangePct)}`;
    dailyEl.className = `kpi-daily ${colorClass(port.dailyChangePct)}`;
    el('kpiPortFoot').textContent =
      `가상 원금 ${fmtKrwMan(port.virtualPrincipal)} · 손익 ${signPrefix(port.virtualProfit)}${fmtKrw(port.virtualProfit)}`;

    // Benchmark 1: Nasdaq 100
    const nas = m.nasdaq100;
    el('kpiNasdaqValue').textContent = fmtKrw(nas.finalValue);
    setSignedText(el('kpiNasdaqReturn'), fmtPct(nas.totalReturnPct), nas.totalReturnPct);
    el('kpiNasdaqDiff').textContent = `내 포트폴리오 대비 ${fmtDiffPt(nas.totalReturnPct - m.portfolio.totalReturnPct)}`;
    el('kpiNasdaqFoot').textContent = `ACE 미국나스닥100 · ${data.meta.anchorDate} 이후 누적`;

    // Benchmark 2: CD Rate
    const cd = m.cdRate;
    el('kpiCdValue').textContent = fmtKrw(cd.finalValue);
    setSignedText(el('kpiCdReturn'), fmtPct(cd.totalReturnPct), cd.totalReturnPct);
    el('kpiCdDiff').textContent = `포트폴리오 초과수익 ${fmtDiffPt(m.portfolio.totalReturnPct - cd.totalReturnPct)}`;
    el('kpiCdFoot').textContent = `KODEX CD금리액티브 · ${data.meta.anchorDate} 이후 누적`;

    // KPI 4: Portfolio Rebalancing Status
    const reb = port.rebalanceStatus;
    const ma = data.ma200Monitor;
    if (reb) {
      const tag = el('kpiRebTag');
      tag.textContent = `연 1회 / ±${reb.thresholdPct}%p`;
      tag.className = `kpi-tag ${reb.level}`;
      el('kpiRebStatus').textContent = reb.badge;
      setSignedText(el('kpiRebDrift'), `최대 비중 괴리 ${fmtDiffPt(reb.maxDriftPct, 1)}`, reb.maxDriftPct);
      el('kpiRebLimit').textContent = `기준 ±${reb.thresholdPct.toFixed(1)}%p`;
      const maNote = ma ? ` · 나스닥 200일선 대비 ${fmtPct(ma.disparityPct)}` : '';
      el('kpiRebFoot').textContent = `정기: 매년 ${reb.annualRebalanceMonth}월${maNote}`;
    }
  }

  function renderMainChart(data) {
    const canvas = el('performanceChart');
    if (!canvas) return;
    const liveNotice = el('liveInfoNotice');
    const colors = getActiveChartColors();
    const series = data.liveSeries || [];
    const m = data.liveMetrics;
    const anchor = data.meta.anchorDate;

    if (data.meta.livePointCount < 2) {
      liveNotice.classList.remove('hidden');
      liveNotice.innerHTML =
        `<strong>${anchor}</strong> 오전 매수(시가, 가상 1,000만 원) 기준으로 <strong>${anchor}</strong> 당일 변동까지 반영되었습니다. ` +
        `다음 거래일부터 평일 장중(09:05~15:35 KST) 30분 간격 및 장 마감(16:05 KST)마다 자동 누적됩니다.`;
    } else {
      liveNotice.classList.add('hidden');
    }

    const labels = series.map((r) => r.date);
    const showPoints = labels.length <= 15;
    const datasets = [
      {
        label: '내 포트폴리오 (70:20:10)',
        data: series.map((r) => r.value),
        borderColor: colors.portfolio,
        borderWidth: 2.7,
        fill: false,
        tension: 0.2,
        pointRadius: showPoints ? 4.5 : 0,
        pointHoverRadius: 6,
        metaReturns: series.map((r) => r.simpleReturnPct),
      },
      {
        label: 'ACE 미국나스닥100 (100%)',
        data: series.map((r) => r.nasdaqValue),
        borderColor: colors.nasdaq,
        borderWidth: 2.1,
        borderDash: [4, 3],
        fill: false,
        tension: 0.2,
        pointRadius: showPoints ? 4 : 0,
        pointHoverRadius: 5,
        metaReturns: series.map((r) => r.nasdaqReturnPct),
      },
      {
        label: 'KODEX CD금리액티브 (안전자산)',
        data: series.map((r) => r.cdValue),
        borderColor: colors.cd,
        borderWidth: 2.0,
        fill: false,
        tension: 0.1,
        pointRadius: showPoints ? 4 : 0,
        pointHoverRadius: 5,
        metaReturns: series.map((r) => r.cdReturnPct),
      },
    ];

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
        interaction: { mode: 'index', intersect: false },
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

    const metricsRows = [
      { name: '내 포트폴리오 (70:20:10)', color: colors.portfolio, m: m.portfolio },
      { name: 'ACE 미국나스닥100 (100%)', color: colors.nasdaq, m: m.nasdaq100 },
      { name: 'KODEX CD금리액티브 (안전자산)', color: colors.cd, m: m.cdRate },
    ];
    el('metricsTableBody').innerHTML = metricsRows
      .map(({ name, color, m: row }) => `
        <tr>
          <td><span class="legend-dot" style="background:${color}"></span><strong>${name}</strong></td>
          <td class="right">${fmtKrw(row.finalValue)}</td>
          <td class="right flat">${fmtKrw(row.finalPrincipal)}</td>
          <td class="right ${colorClass(row.totalReturnPct)}"><strong>${fmtPct(row.totalReturnPct)}</strong></td>
          <td class="right ${row.mddPct != null ? 'neg' : 'flat'}">${row.mddPct != null ? `${row.mddPct.toFixed(2)}%` : '누적중'}</td>
          <td class="right ${colorClass(row.alphaVsCdPct)}">${fmtDiffPt(row.alphaVsCdPct)}</td>
        </tr>
      `)
      .join('');
  }

  function renderPortfolioDetail(data) {
    const port = data.portfolio;
    el('portSummaryValue').textContent = fmtKrw(port.virtualValue);
    setSignedText(el('portSummaryRet'), fmtPct(port.simpleReturnPct), port.simpleReturnPct);

    const reb = port.rebalanceStatus;
    if (reb) {
      const banner = el('portRebBanner');
      banner.className = `signal-banner signal-${reb.level}`;
      el('portRebBadge').textContent = reb.badge;
      el('portRebAnnual').textContent = `정기: 매년 ${reb.annualRebalanceMonth}월`;
      el('portRebSummary').textContent = reb.summary;
      el('portRulesList').innerHTML = `
        <li><strong>정기 리밸런싱:</strong> 매년 <strong>${reb.annualRebalanceMonth}월 연 1회</strong> 목표 비중(<strong>70:20:10</strong>) 복원</li>
        <li><strong>수시 리밸런싱:</strong> 3종목 중 하나라도 목표 비중에서 <strong>±${reb.thresholdPct}%p 이상</strong> 벗어날 때 (예: 나스닥100 비중이 <strong>65% 이하</strong> 또는 <strong>75% 이상</strong>이 될 때)</li>
      `;
    }

    const canvas = el('doughnutPortfolio');
    if (state.doughnutChart) {
      state.doughnutChart.destroy();
    }
    const colors = getActiveChartColors();
    state.doughnutChart = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: port.holdings.map((h) => h.shortName),
        datasets: [
          {
            data: port.holdings.map((h) => h.weightPct),
            backgroundColor: port.holdings.map((h) => h.color),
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
                const h = port.holdings[ctx.dataIndex];
                return ` ${h.shortName}: ${h.weightPct.toFixed(2)}% (목표 ${h.targetWeightPct.toFixed(0)}%)`;
              },
            },
          },
        },
      },
    });

    el('driftBarsPortfolio').innerHTML = port.holdings
      .map((h) => {
        const barWidth = Math.min(100, Math.max(2, h.weightPct));
        const targetPos = Math.min(100, Math.max(0, h.targetWeightPct));
        const rebBadge = h.needsRebalance ? '<span class="badge-pill badge-rebalance">비중 조정</span>' : '';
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

    el('holdingsPortfolio').innerHTML = port.holdings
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

    const eventBox = el('eventsPortfolio');
    if (port.appliedEvents && port.appliedEvents.length > 0) {
      eventBox.classList.remove('hidden');
      eventBox.innerHTML = `
        <h4>최근 반영 이벤트 (가상 환산)</h4>
        <div class="event-list">
          ${port.appliedEvents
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

  function renderMa200Monitor(data) {
    const ma = data.ma200Monitor;
    if (!ma) return;
    const colors = getActiveChartColors();

    el('maSubtitle').textContent = `${ma.name} (${ma.code}) 종가 vs ${ma.maPeriod}일 이동평균선`;
    el('maPeriodLabel').textContent = `${ma.maPeriod}일선`;

    const banner = el('maSignalBanner');
    banner.className = `signal-banner signal-${ma.signal.level}`;
    el('maSignalBadge').textContent = ma.signal.badge;
    el('maSignalAction').textContent = ma.signal.action;

    if (ma.lastCross) {
      const crossLabel = ma.lastCross.type === 'golden' ? '최근 상향 돌파' : '최근 하향 이탈';
      el('maLastCross').textContent = `${crossLabel}: ${ma.lastCross.date}`;
    } else {
      el('maLastCross').textContent = '최근 1년 내 교차 없음';
    }

    el('maCurrentPrice').textContent = `${ma.currentPrice.toLocaleString('ko-KR')}원`;
    el('maLinePrice').textContent = `${ma.ma200.toLocaleString('ko-KR')}원`;
    setSignedText(
      el('maDisparityStat'),
      `${fmtPct(ma.disparityPct)} · ${ma.consecutiveDays}일`,
      ma.disparityPct
    );

    el('maRulesList').innerHTML = `
      <li><strong>주가 이격도(%) ≠ 비중 괴리(%p):</strong> 위 숫자는 ${ma.shortName} <strong>주가</strong>가 ${ma.maPeriod}일 평균가보다 얼마나 위/아래인지를 뜻하며, 리밸런싱 기준(±${ma.weightDriftAlertPct}%p)은 왼쪽 카드의 <strong>종목 비중</strong>입니다.</li>
      <li><strong>자동 매매 없음:</strong> ${ma.maPeriod}일선 이탈만으로 즉시 매도하지 않으며, 실제 리밸런싱은 왼쪽 기준(<strong>매년 ${ma.annualRebalanceMonth || 12}월</strong> 또는 <strong>비중 ±${ma.weightDriftAlertPct}%p 초과</strong>)으로만 실행합니다.</li>
      <li><strong>활용 팁:</strong> 주가가 ${ma.maPeriod}일선 아래(하락 구간)로 내려가면서 나스닥 비중이 <strong>65% 이하</strong>로 줄어들 때, 배당·금 일부로 나스닥을 저가 매수하는 타이밍 참고용으로 활용합니다.</li>
    `;

    const canvas = el('ma200Chart');
    if (state.maChart) {
      state.maChart.destroy();
    }

    const rows = ma.series || [];
    state.maChart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: rows.map((r) => r.date),
        datasets: [
          {
            label: `${ma.shortName} 종가`,
            data: rows.map((r) => r.close),
            borderColor: colors.portfolio,
            borderWidth: 2.0,
            fill: false,
            tension: 0.15,
            pointRadius: 0,
            pointHoverRadius: 4,
            metaDisp: rows.map((r) => r.disparityPct),
          },
          {
            label: `${ma.maPeriod}일 이동평균선`,
            data: rows.map((r) => r.ma200),
            borderColor: colors.maLine,
            borderWidth: 2.0,
            borderDash: [5, 4],
            fill: false,
            tension: 0.15,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: colors.tick,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 7,
              padding: 12,
              font: { family: 'Pretendard', size: 11, weight: '600' },
            },
          },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            padding: 10,
            titleFont: { family: 'Pretendard', size: 11, weight: '700' },
            bodyFont: { family: 'Pretendard', size: 11 },
            callbacks: {
              label(ctx) {
                const val = Math.round(ctx.parsed.y).toLocaleString('ko-KR');
                const disp = ctx.dataset.metaDisp?.[ctx.dataIndex];
                const dispStr = disp != null ? ` (이격도 ${fmtPct(disp)})` : '';
                return ` ${ctx.dataset.label}: ${val}원${dispStr}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: colors.tick,
              maxTicksLimit: 6,
              font: { family: 'Pretendard', size: 10 },
            },
          },
          y: {
            grid: { color: colors.grid },
            ticks: {
              color: colors.tick,
              font: { family: 'Pretendard', size: 10 },
              callback(value) {
                return `${Number(value).toLocaleString('ko-KR')}`;
              },
            },
          },
        },
      },
    });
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
    renderPortfolioDetail(state.data);
    renderMa200Monitor(state.data);
    renderTickers(state.data);
  }

  function bindControls() {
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
