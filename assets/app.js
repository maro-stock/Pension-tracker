(() => {
  'use strict';

  const BASE_PRINCIPAL = 10000000;
  const state = {
    data: null,
    activeTracker: resolveInitialTracker(),
    theme: localStorage.getItem('pt-theme') || 'dark',
    perfChart: null,
    doughnutChart: null,
    driftChart: null,
  };

  function resolveInitialTracker() {
    const hash = window.location.hash.replace('#', '').toLowerCase();
    if (hash === 'isa' || hash === 'pension') return hash;
    const params = new URLSearchParams(window.location.search);
    const tab = (params.get('tab') || '').toLowerCase();
    if (tab === 'isa' || tab === 'pension') return tab;
    return 'pension';
  }

  function getTracker() {
    if (!state.data?.trackers) return null;
    return state.data.trackers[state.activeTracker] || state.data.trackers.pension || null;
  }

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

  function syncTabButtons() {
    document.querySelectorAll('[data-tracker]').forEach((btn) => {
      const active = btn.dataset.tracker === state.activeTracker;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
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
    };
  }

  function createEventAnnotationPlugin(events, isDark, options = {}) {
    const compact = Boolean(options.compact);
    return {
      id: `eventAnnotations_${Math.random().toString(36).slice(2, 8)}`,
      afterDatasetsDraw(chart) {
        const { ctx, chartArea, scales } = chart;
        const xScale = scales.x;
        const yScale = scales.y;
        const meta = chart.getDatasetMeta(0);
        if (!ctx || !chartArea || !xScale || !yScale || !meta?.data?.length) return;

        const placedBoxes = [];
        const fontSize = compact ? 10 : 11;
        const padX = compact ? 7 : 8;
        const boxH = compact ? 19 : 22;

        ctx.save();
        ctx.font = `700 ${fontSize}px Pretendard, -apple-system, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';

        events.forEach((ev, idx) => {
          if (!ev?.eventLabel) return;
          const pt = meta.data[idx];
          if (!pt) return;
          const x = pt.x;
          const y = pt.y;
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          if (
            x < chartArea.left - 1 ||
            x > chartArea.right + 1 ||
            y < chartArea.top - 1 ||
            y > chartArea.bottom + 1
          ) {
            return;
          }

          const isStart = ev.eventType === 'start';
          const accent = isStart
            ? (isDark ? '#60a5fa' : '#2563eb')
            : ev.eventType === 'deposit'
              ? (isDark ? '#34d399' : '#059669')
              : (isDark ? '#fbbf24' : '#d97706');
          const bgFill = isStart
            ? (isDark ? 'rgba(30, 58, 138, 0.92)' : 'rgba(219, 234, 254, 0.96)')
            : ev.eventType === 'deposit'
              ? (isDark ? 'rgba(6, 78, 59, 0.92)' : 'rgba(209, 250, 229, 0.96)')
              : (isDark ? 'rgba(120, 53, 15, 0.92)' : 'rgba(254, 243, 199, 0.96)');
          const textColor = isStart
            ? (isDark ? '#dbeafe' : '#1e40af')
            : ev.eventType === 'deposit'
              ? (isDark ? '#d1fae5' : '#065f46')
              : (isDark ? '#fef3c7' : '#92400e');

          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.34)' : 'rgba(15, 23, 42, 0.2)';
          ctx.lineWidth = 1;
          ctx.moveTo(x, chartArea.top);
          ctx.lineTo(x, chartArea.bottom);
          ctx.stroke();
          ctx.restore();

          ctx.save();
          ctx.beginPath();
          ctx.arc(x, y, compact ? 5.5 : 6.5, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = accent;
          ctx.stroke();
          ctx.restore();

          const textWidth = ctx.measureText(ev.eventLabel).width;
          const boxW = textWidth + padX * 2;
          let boxX = x - boxW / 2;
          boxX = Math.max(chartArea.left + 4, Math.min(chartArea.right - boxW - 4, boxX));

          let boxY = Math.max(chartArea.top + 4, y - boxH - 12);
          if (boxY + boxH > chartArea.bottom - 4) {
            boxY = chartArea.bottom - boxH - 4;
          }

          for (const prev of placedBoxes) {
            const overlapX = boxX < prev.x + prev.w + 6 && boxX + boxW + 6 > prev.x;
            const overlapY = boxY < prev.y + prev.h + 4 && boxY + boxH + 4 > prev.y;
            if (overlapX && overlapY) {
              const candidateUp = prev.y - boxH - 6;
              const candidateDown = prev.y + prev.h + 6;
              if (candidateUp >= chartArea.top + 2) {
                boxY = candidateUp;
              } else if (candidateDown + boxH <= chartArea.bottom - 2) {
                boxY = candidateDown;
              }
            }
          }
          placedBoxes.push({ x: boxX, y: boxY, w: boxW, h: boxH });

          const pillAnchorX = Math.max(boxX + 6, Math.min(boxX + boxW - 6, x));
          const pillAnchorY = boxY + boxH <= y ? boxY + boxH : boxY;
          ctx.save();
          ctx.beginPath();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.2;
          ctx.moveTo(pillAnchorX, pillAnchorY);
          ctx.lineTo(x, y + (boxY + boxH <= y ? -7 : 7));
          ctx.stroke();
          ctx.restore();

          const r = boxH / 2;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(boxX + r, boxY);
          ctx.lineTo(boxX + boxW - r, boxY);
          ctx.arcTo(boxX + boxW, boxY, boxX + boxW, boxY + r, r);
          ctx.arcTo(boxX + boxW, boxY + boxH, boxX + boxW - r, boxY + boxH, r);
          ctx.lineTo(boxX + r, boxY + boxH);
          ctx.arcTo(boxX, boxY + boxH, boxX, boxY + r, r);
          ctx.arcTo(boxX, boxY, boxX + r, boxY, r);
          ctx.closePath();
          ctx.fillStyle = bgFill;
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = accent;
          ctx.stroke();

          ctx.fillStyle = textColor;
          ctx.fillText(ev.eventLabel, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
          ctx.restore();
        });

        ctx.restore();
      },
    };
  }

  function renderHeader(data, tracker) {
    document.title = tracker.title;
    if (el('pageTitle')) el('pageTitle').textContent = tracker.title;
    if (el('privacyBadgeText')) el('privacyBadgeText').textContent = tracker.badgeText;

    const badge = el('statusBadge');
    const isLive = data.meta.dataMode === 'live';
    if (badge) {
      badge.textContent = isLive ? '실시간 자동갱신' : '초기 시드 미리보기';
      badge.classList.toggle('live', isLive);
    }
    if (el('updatedAtText')) el('updatedAtText').textContent = `갱신: ${data.meta.updatedAtKst}`;
    if (el('latestDateText')) {
      el('latestDateText').textContent = `추적 시작: ${tracker.anchorDate} · 시세 기준일: ${data.meta.latestTradingDate}`;
    }
    if (el('liveCountBadge')) el('liveCountBadge').textContent = `${tracker.livePointCount}거래일`;
    syncTabButtons();
  }

  function renderKpis(tracker) {
    const port = tracker.portfolio;
    const m = tracker.liveMetrics;
    const bench = tracker.benchmarks;
    const isFirstDay = tracker.livePointCount === 1;
    const dailyLabelPrefix = isFirstDay ? '당일(시가→종가)' : '전일대비';

    if (el('kpiPortLabel')) el('kpiPortLabel').textContent = tracker.kpiLabel;
    if (el('kpiPortTag')) el('kpiPortTag').textContent = tracker.kpiTag;
    if (el('kpiPortValue')) el('kpiPortValue').textContent = fmtKrw(port.virtualValue);
    setSignedText(el('kpiPortReturn'), fmtPct(port.simpleReturnPct), port.simpleReturnPct);
    const dailyEl = el('kpiPortDaily');
    if (dailyEl) {
      dailyEl.textContent = `${dailyLabelPrefix} ${fmtPct(port.dailyChangePct)}`;
      dailyEl.className = `kpi-daily ${colorClass(port.dailyChangePct)}`;
    }
    if (el('kpiPortFoot')) {
      const principalText =
        port.virtualPrincipal !== BASE_PRINCIPAL
          ? fmtKrw(port.virtualPrincipal)
          : fmtKrwMan(port.virtualPrincipal);
      el('kpiPortFoot').textContent =
        `환산 원금 ${principalText} · 손익 ${signPrefix(port.virtualProfit)}${fmtKrw(port.virtualProfit)}`;
    }

    const nas = m.nasdaq100;
    if (el('kpiNasdaqValue')) el('kpiNasdaqValue').textContent = fmtKrw(nas.finalValue);
    setSignedText(el('kpiNasdaqReturn'), fmtPct(nas.totalReturnPct), nas.totalReturnPct);
    if (el('kpiNasdaqDiff')) {
      el('kpiNasdaqDiff').textContent = `내 포트폴리오 대비 ${fmtDiffPt(nas.totalReturnPct - m.portfolio.totalReturnPct)}`;
    }
    if (el('kpiNasdaqFoot')) {
      el('kpiNasdaqFoot').textContent = `${bench.nasdaq100.name.replace(' (100%)', '')} · ${tracker.anchorDate} 이후 누적`;
    }

    const cd = m.cdRate;
    if (el('kpiCdValue')) el('kpiCdValue').textContent = fmtKrw(cd.finalValue);
    setSignedText(el('kpiCdReturn'), fmtPct(cd.totalReturnPct), cd.totalReturnPct);
    if (el('kpiCdDiff')) {
      el('kpiCdDiff').textContent = `포트폴리오 초과수익 ${fmtDiffPt(m.portfolio.totalReturnPct - cd.totalReturnPct)}`;
    }
    if (el('kpiCdFoot')) {
      el('kpiCdFoot').textContent = `${bench.cdRate.name.replace(' (안전자산)', '')} · ${tracker.anchorDate} 이후 누적`;
    }

    const reb = port.rebalanceStatus;
    if (reb) {
      const isAnnualOnly = reb.mode === 'annual_deposit';
      const tag = el('kpiRebTag');
      if (tag) {
        tag.textContent = reb.tagText || (isAnnualOnly ? '연 1회 · 납입 시' : `연 1회 / ±${reb.thresholdPct}%p`);
        tag.className = `kpi-tag ${reb.level}`;
      }
      if (el('kpiRebStatus')) el('kpiRebStatus').textContent = reb.badge;
      setSignedText(el('kpiRebDrift'), `최대 비중 괴리 ${fmtDiffPt(reb.maxDriftPct, 1)}`, reb.maxDriftPct);
      if (el('kpiRebLimit')) {
        el('kpiRebLimit').textContent = isAnnualOnly ? '중간 매매 없음' : `기준 ±${reb.thresholdPct.toFixed(1)}%p`;
      }
      if (el('kpiRebFoot')) {
        el('kpiRebFoot').textContent = isAnnualOnly
          ? '매년 신규 납입 시 부족한 종목 우선 매수'
          : `정기: 매년 ${reb.annualRebalanceMonth}월 · 수시: 종목별 ±${reb.thresholdPct}%p 이탈 시`;
      }
    }
  }

  function renderMainChart(tracker) {
    const canvas = el('performanceChart');
    if (!canvas) return;
    const liveNotice = el('liveInfoNotice');
    const colors = getActiveChartColors();
    const series = tracker.liveSeries || [];
    const m = tracker.liveMetrics;
    const bench = tracker.benchmarks;
    const anchor = tracker.anchorDate;
    const shortAnchor = `${Number(anchor.slice(5, 7))}.${Number(anchor.slice(8, 10))}`;

    if (el('chartSubtitle')) {
      el('chartSubtitle').textContent =
        `내 포트폴리오 (${tracker.targetSummary}) vs 나스닥100 100% vs ${bench.cdRate.shortName} · ${shortAnchor} 오전(시가) 총액 1,000만 원 환산`;
    }

    if (liveNotice) {
      if (tracker.livePointCount < 2) {
        liveNotice.classList.remove('hidden');
        liveNotice.innerHTML =
          `<strong>${anchor}</strong> 오전 매수(시가, 총액 1,000만 원 환산) 기준으로 <strong>${anchor}</strong> 당일 변동까지 반영되었습니다. ` +
          `다음 거래일부터 평일 장중(09:05~15:35 KST) 30분 간격 및 장 마감(16:05 KST)마다 자동 누적됩니다.`;
      } else {
        liveNotice.classList.add('hidden');
      }
    }

    const labels = series.map((r) => r.date);
    const showPoints = labels.length <= 15;
    const datasets = [
      {
        label: `내 포트폴리오 (${tracker.targetSummary})`,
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
        label: bench.nasdaq100.name,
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
        label: bench.cdRate.name,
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
      plugins: [createEventAnnotationPlugin(series, state.theme === 'dark')],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 28, right: 8 } },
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
          zoom: {
            limits: { y: { minRange: 100000 } },
            pan: { enabled: true, mode: 'xy' },
            zoom: { wheel: { enabled: true, speed: 0.1 }, pinch: { enabled: true }, mode: 'xy' },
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
              afterTitle(items) {
                const idx = items?.[0]?.dataIndex;
                const ev = idx != null ? series[idx] : null;
                if (!ev?.eventLabel) return '';
                const amtStr = ev.eventAmount > 0 ? ` (+${ev.eventAmount.toLocaleString('ko-KR')}원)` : '';
                return `📌 ${ev.eventLabel}${amtStr}`;
              },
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
            ticks: { color: colors.tick, maxTicksLimit: 8, font: { family: 'Pretendard', size: 11 } },
          },
          y: {
            ...yAxisExtra,
            grace: '15%',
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
      { name: `내 포트폴리오 (${tracker.targetSummary})`, color: colors.portfolio, m: m.portfolio },
      { name: bench.nasdaq100.name, color: colors.nasdaq, m: m.nasdaq100 },
      { name: bench.cdRate.name, color: colors.cd, m: m.cdRate },
    ];
    if (el('metricsTableBody')) {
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
  }

  function renderPortfolioDetail(tracker) {
    const port = tracker.portfolio;
    if (el('portCardTag')) el('portCardTag').textContent = tracker.cardTag;
    if (el('portCardSubtitle')) el('portCardSubtitle').textContent = tracker.cardSubtitle;
    if (el('doughnutTargetLabel')) el('doughnutTargetLabel').textContent = tracker.targetSummary;
    if (el('portSummaryValue')) el('portSummaryValue').textContent = fmtKrw(port.virtualValue);
    setSignedText(el('portSummaryRet'), fmtPct(port.simpleReturnPct), port.simpleReturnPct);

    const canvas = el('doughnutPortfolio');
    if (canvas) {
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
    }

    if (el('driftBarsPortfolio')) {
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
    }

    if (el('holdingsPortfolio')) {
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
    }

    const eventBox = el('eventsPortfolio');
    if (eventBox) {
      if (port.appliedEvents && port.appliedEvents.length > 0) {
        eventBox.classList.remove('hidden');
        eventBox.innerHTML = `
          <h4>최근 반영 이벤트 (1,000만 원 환산)</h4>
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
  }

  function renderDriftMonitor(tracker) {
    const dm = tracker.driftMonitor;
    if (!dm) return;
    const colors = getActiveChartColors();
    const isDark = state.theme === 'dark';
    const isAnnualOnly = dm.mode === 'annual_deposit';
    const th = dm.thresholdPct;
    const status = dm.status;

    const banner = el('driftSignalBanner');
    const canvas = el('driftChart');
    if (!banner || !canvas) return;
    if (el('driftHeaderTag')) {
      el('driftHeaderTag').textContent = isAnnualOnly ? '연 1회 · 신규 납입 시' : `±${th}%p 밴드 · 연 1회`;
    }
    if (el('driftSubtitle')) {
      el('driftSubtitle').textContent = `목표 비중(${tracker.targetSummary}) 대비 종목별 괴리율(%p) 추이`;
    }
    banner.className = `signal-banner signal-${status.level}`;
    if (el('driftSignalBadge')) el('driftSignalBadge').textContent = status.badge;
    if (el('driftAnnualText')) {
      el('driftAnnualText').textContent = isAnnualOnly ? '기준: 매년 신규 납입 시' : `정기: 매년 ${dm.annualRebalanceMonth}월`;
    }
    if (el('driftSignalSummary')) el('driftSignalSummary').textContent = status.summary;

    if (el('driftStatsGrid')) {
      el('driftStatsGrid').innerHTML = dm.items
        .map(
          (item) => `
            <div class="ma-stat-box">
              <span class="ma-stat-label">
                <span class="legend-dot" style="background:${item.color}; margin-right:5px; width:7px; height:7px;"></span>
                ${item.shortName} (목표 ${item.targetWeightPct.toFixed(0)}%)
              </span>
              <strong class="ma-stat-val ${colorClass(item.driftPct)}">${fmtDiffPt(item.driftPct, 1)}</strong>
              <span class="ma-stat-sub">현재 ${item.weightPct.toFixed(1)}%</span>
            </div>
          `
        )
        .join('');
    }

    if (el('driftRulesList')) {
      if (isAnnualOnly) {
        el('driftRulesList').innerHTML = `
          <li><strong>실행 시점:</strong> 매년 <strong>신규 납입하는 날 딱 연 1회</strong>만 리밸런싱 (중간에 분기·월 단위로 자주 매매하지 않음)</li>
          <li><strong>실행 방법:</strong> 기존 종목을 매도하지 않고, <strong>새로 넣는 납입금으로 -괴리(목표보다 부족한) 종목부터 채워</strong> <strong>${tracker.targetSummary}</strong> 복원</li>
          <li><strong>이유 (3년 중기 전략):</strong> 잦은 매매는 상승 추세를 깎아먹고 하락장에서 CD금리 방패를 너무 빨리 소진할 수 있기 때문</li>
        `;
      } else {
        const leadItem = dm.items[0];
        const leadLow = Math.round(leadItem.targetWeightPct - th);
        const leadHigh = Math.round(leadItem.targetWeightPct + th);
        const annualBullet =
          dm.annualRuleText ||
          `점선을 넘지 않더라도 <strong>매년 ${dm.annualRebalanceMonth}월 연 1회</strong> 목표 비중(<strong>${tracker.targetSummary}</strong>) 복원`;
        const methodBullet =
          dm.methodRuleText ||
          `<strong>+괴리 종목</strong>을 일부 매도하고 <strong>-괴리 종목</strong>을 매수해 <strong>0%p 기준선</strong>으로 맞춤`;

        el('driftRulesList').innerHTML = `
          <li><strong>수시 리밸런싱 (점선 기준):</strong> 3종목 중 하나라도 <strong>+${th}%p / -${th}%p 점선</strong>에 닿으면 실행 (예: ${leadItem.shortName} <strong>${leadLow}% 이하</strong> 또는 <strong>${leadHigh}% 이상</strong>)</li>
          <li><strong>정기 리밸런싱:</strong> ${annualBullet}</li>
          <li><strong>실행 방법:</strong> ${methodBullet}</li>
        `;
      }
    }

    if (state.driftChart) {
      state.driftChart.destroy();
    }

    const rows = dm.series || [];
    const labels = rows.map((r) => r.date);
    const showPoints = labels.length <= 15;

    const itemDatasets = dm.items.map((item) => ({
      label: `${item.shortName} (${item.targetWeightPct.toFixed(0)}%)`,
      data: rows.map((r) => r.drifts?.[item.code] ?? 0),
      borderColor: item.color,
      backgroundColor: item.color,
      borderWidth: 2.3,
      fill: false,
      tension: 0.2,
      pointRadius: showPoints ? 4 : 0,
      pointHoverRadius: 5,
      isThreshold: false,
      targetWeightPct: item.targetWeightPct,
      metaWeights: rows.map((r) => r.weights?.[item.code] ?? item.targetWeightPct),
    }));

    const datasets = isAnnualOnly
      ? itemDatasets
      : [
          ...itemDatasets,
          {
            label: `리밸런싱 상한 (+${th}%p)`,
            data: labels.map(() => th),
            borderColor: 'rgba(240, 68, 82, 0.72)',
            borderWidth: 1.5,
            borderDash: [5, 4],
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 0,
            isThreshold: true,
          },
          {
            label: `리밸런싱 하한 (-${th}%p)`,
            data: labels.map(() => -th),
            borderColor: 'rgba(240, 68, 82, 0.72)',
            borderWidth: 1.5,
            borderDash: [5, 4],
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 0,
            isThreshold: true,
          },
        ];

    const allDrifts = itemDatasets.flatMap((d) => d.data);
    const baseLimit = isAnnualOnly ? 5 : th + 1;
    const absMax = Math.max(baseLimit, ...allDrifts.map((v) => Math.abs(v)));
    const yLimit = Math.ceil(absMax);
    const driftEvents = rows.map((r) => (r.eventType && r.eventType !== 'start' ? r : null));

    state.driftChart = new Chart(canvas, {
      type: 'line',
      data: { labels, datasets },
      plugins: [createEventAnnotationPlugin(driftEvents, isDark, { compact: true })],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 20, right: 6 } },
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
              padding: 10,
              font: { family: 'Pretendard', size: 11, weight: '600' },
              filter(legendItem, chartData) {
                const ds = chartData.datasets[legendItem.datasetIndex];
                return !ds.label.includes('하한');
              },
            },
          },
          zoom: {
            limits: { y: { minRange: 2 } },
            pan: { enabled: true, mode: 'xy' },
            zoom: { wheel: { enabled: true, speed: 0.1 }, pinch: { enabled: true }, mode: 'xy' },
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
            filter(tooltipItem) {
              return !tooltipItem.dataset.isThreshold;
            },
            callbacks: {
              afterTitle(items) {
                const idx = items?.[0]?.dataIndex;
                const ev = idx != null ? rows[idx] : null;
                if (!ev?.eventLabel) return '';
                const amtStr = ev.eventAmount > 0 ? ` (+${ev.eventAmount.toLocaleString('ko-KR')}원)` : '';
                return `📌 ${ev.eventLabel}${amtStr}`;
              },
              label(ctx) {
                const val = ctx.parsed.y;
                const w = ctx.dataset.metaWeights?.[ctx.dataIndex];
                const t = ctx.dataset.targetWeightPct;
                const weightStr = w != null ? ` (현재 ${w.toFixed(2)}% / 목표 ${t.toFixed(0)}%)` : '';
                return ` ${ctx.dataset.label}: ${fmtDiffPt(val, 2)}${weightStr}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: colors.tick, maxTicksLimit: 6, font: { family: 'Pretendard', size: 10 } },
          },
          y: {
            min: -yLimit,
            max: yLimit,
            grid: {
              color(ctx) {
                if (ctx.tick?.value === 0) {
                  return isDark ? 'rgba(241, 245, 249, 0.38)' : 'rgba(15, 23, 42, 0.32)';
                }
                return colors.grid;
              },
              lineWidth(ctx) {
                return ctx.tick?.value === 0 ? 1.5 : 1;
              },
            },
            ticks: {
              color: colors.tick,
              stepSize: yLimit <= 6 ? 2 : Math.ceil(yLimit / 3),
              font: { family: 'Pretendard', size: 10 },
              callback(value) {
                const num = Number(value);
                return `${num > 0 ? '+' : ''}${num}%p`;
              },
            },
          },
        },
      },
    });
  }

  function renderTickers(data, tracker) {
    const order = tracker.tickerCodes || Object.keys(data.etfPrices);
    if (!el('tickerGrid')) return;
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
    const tracker = getTracker();
    if (!state.data || !tracker) return;
    renderHeader(state.data, tracker);
    renderKpis(tracker);
    renderMainChart(tracker);
    renderPortfolioDetail(tracker);
    renderDriftMonitor(tracker);
    renderTickers(state.data, tracker);
  }

  function bindControls() {
    document.querySelectorAll('[data-tracker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.tracker;
        if (!next || next === state.activeTracker) return;
        state.activeTracker = next;
        history.replaceState(null, '', `#${next}`);
        renderAll();
      });
    });

    window.addEventListener('hashchange', () => {
      const next = resolveInitialTracker();
      if (next !== state.activeTracker) {
        state.activeTracker = next;
        renderAll();
      }
    });

    el('themeToggleBtn')?.addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      renderAll();
    });

    el('resetPerfZoomBtn')?.addEventListener('click', () => {
      state.perfChart?.resetZoom?.();
    });
    el('performanceChart')?.addEventListener('dblclick', () => {
      state.perfChart?.resetZoom?.();
    });

    el('resetDriftZoomBtn')?.addEventListener('click', () => {
      state.driftChart?.resetZoom?.();
    });
    el('driftChart')?.addEventListener('dblclick', () => {
      state.driftChart?.resetZoom?.();
    });
  }

  async function init() {
    applyTheme(state.theme);
    syncTabButtons();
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
      if (banner) {
        banner.classList.remove('hidden');
        banner.textContent = `데이터 파일을 불러오지 못했습니다 (${err.message}). 로컬에서 여는 경우 간단한 HTTP 서버를 사용하거나 GitHub Pages 배포 후 접속해 주세요.`;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
