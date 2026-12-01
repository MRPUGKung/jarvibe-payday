/* ============================================================
   dashboard.js — แดชบอร์ด + กราฟ (Chart.js)
   ------------------------------------------------------------
   หลักการกราฟ:
   • สีชุดข้อมูลใช้ลำดับคงที่ (ผ่านการทดสอบตาบอดสีแล้ว) แยกโหมดสว่าง/มืด
   • ไม่มีกราฟ 2 แกน Y — หน่วยต่างกันแยกเป็นคนละกราฟ
   • ทุกกราฟชี้ดูตัวเลขได้ (tooltip) + มีตารางสรุปท้ายหน้า
   ============================================================ */

const VIZ = {
  light: { series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'], ink: '#151515', muted: '#6B6459', grid: 'rgba(21,21,21,.08)', surface: '#FFFFFF' },
  dark: { series: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'], ink: '#F4F1EA', muted: '#A39E94', grid: 'rgba(244,241,234,.10)', surface: '#1B1B1D' },
};
const GROUP_SLOT = { fixed: 0, variable: 1, saving: 2, debt: 3 }; // สีตามกลุ่ม คงที่ทุกกราฟ
let CHARTS = [];

function vizMode() {
  const t = document.documentElement.getAttribute('data-theme');
  const dark = t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  return dark ? VIZ.dark : VIZ.light;
}
function destroyCharts() { CHARTS.forEach(c => c.destroy()); CHARTS = []; }

/* ---------------- ตัวเลขที่ใช้ในแดชบอร์ด ---------------- */
function dashData() {
  const d = S.data, v = d.view;
  const groupOf = key => itemOf(key).group;
  const expTx = v.transactions.filter(t => groupOf(t.item) !== 'income');
  const varTx = v.transactions.filter(t => groupOf(t.item) === 'variable');

  // รายวันในรอบ
  const days = v.calendar.map(c => c.date);
  const dailyVar = days.map(day => varTx.filter(t => t.date === day).reduce((s, t) => s + t.amount, 0));
  const lastIdx = v.timing.phase === 'past' ? days.length - 1 : v.timing.phase === 'future' ? -1 : v.timing.dayIndex - 1;
  let run = 0;
  const cumActual = dailyVar.map((x, i) => { run += x; return i <= lastIdx ? Math.round(run * 100) / 100 : null; });
  const cumPlan = days.map((_, i) => Math.round(v.daily.budget * (i + 1) / days.length * 100) / 100);

  // รายจ่ายตามหมวด (เรียงมาก → น้อย)
  const byItem = {};
  expTx.forEach(t => { byItem[t.item] = (byItem[t.item] || 0) + t.amount; });
  const items = Object.keys(byItem).map(k => ({ key: k, name: itemOf(k).emoji + ' ' + itemOf(k).name, group: groupOf(k), v: Math.round(byItem[k] * 100) / 100 }))
    .sort((a, b) => b.v - a.v);

  // วันในสัปดาห์ (ค่าเฉลี่ยเฉพาะวันที่ผ่านมาแล้ว)
  const dowSum = [0, 0, 0, 0, 0, 0, 0], dowCnt = [0, 0, 0, 0, 0, 0, 0];
  v.calendar.forEach((c, i) => { if (i <= lastIdx) { dowSum[c.dow] += dailyVar[i]; dowCnt[c.dow]++; } });
  const dowAvg = dowSum.map((s, i) => dowCnt[i] ? Math.round(s / dowCnt[i]) : 0);

  const income = v.groups.income.actual;
  const saved = v.groups.saving.actual;
  const elapsed = Math.max(1, v.timing.phase === 'future' ? 0 : v.timing.dayIndex);
  const billRows = v.bills;
  return {
    days, dailyVar, cumActual, cumPlan, items, dowAvg, lastIdx,
    top: expTx.slice().sort((a, b) => b.amount - a.amount).slice(0, 5),
    kpi: {
      income, expense: v.cash.expenseActual, net: Math.round((income - v.cash.expenseActual) * 100) / 100,
      savingRate: income > 0 ? saved / income * 100 : null,
      avgDaily: v.timing.phase === 'future' ? 0 : v.daily.spent / elapsed,
      billsPaid: billRows.filter(b => b.status === 'paid').length, billsTotal: billRows.length,
    },
  };
}

/* ---------------- HTML ---------------- */
function renderDashboard() {
  const d = S.data, v = d.view, x = dashData(), k = x.kpi;
  const tile = (label, value, sub, cls) => `<div class="stat ${cls || ''}"><small>${label}</small><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const top = x.top.map(t => `<div class="tx-item" data-action="edit-tx" data-id="${esc(t.id)}"><div class="tx-emoji">${itemOf(t.item).emoji}</div>
    <div class="tx-main"><b>${esc(itemOf(t.item).name)}</b><small>${thDate(t.date, true)} ${esc(t.time)}${t.note ? ' · ' + esc(t.note) : ''}</small></div><div class="tx-amt out">-${fmt(t.amount)}</div></div>`).join('');
  const hist = d.history.map(h => `<tr><td>${esc(h.label)}</td><td>${fmt(h.income)}</td><td>${fmt(h.expense)}</td><td class="${h.income - h.expense >= 0 ? 'pos' : 'neg'}">${fmt(h.income - h.expense)}</td><td>${fmt(h.saving)}</td><td>${h.count}</td></tr>`).join('');

  return `
  <div class="card report-bar">
    <div class="card-title"><h3>📈 แดชบอร์ดรอบ ${esc(v.info.label)}</h3><span class="pill">${esc(v.info.rangeText)}</span></div>
    <div class="quick" style="margin-top:0">
      <button class="btn btn-primary btn-sm" data-action="export-xlsx">📊 รายงาน Excel</button>
      <button class="btn btn-sm" data-action="print-report">🖨️ พิมพ์ / PDF</button>
      <button class="btn btn-sm" data-action="export-csv" data-scope="cycle">🧾 CSV รอบนี้</button>
      <button class="btn btn-sm" data-action="export-csv" data-scope="all">🗂️ CSV ทั้งหมด</button>
    </div>
  </div>

  <div class="kpi-grid">
    ${tile('รายรับ', money(k.income), k.income ? '' : 'ยังไม่ได้จดรายรับ')}
    ${tile('รายจ่าย', money(k.expense), 'แผน ' + money(v.cash.expensePlanned))}
    ${tile('คงเหลือ', `<span class="${k.net >= 0 ? 'pos' : 'neg'}">${money(k.net)}</span>`, 'เหลือเผื่อสิ้นรอบ ' + money(v.cash.buffer))}
    ${tile('อัตราการออม', k.savingRate === null ? '–' : k.savingRate.toFixed(1) + '%', 'ออมแล้ว ' + money(v.groups.saving.actual))}
    ${tile('ใช้จ่ายเฉลี่ย/วัน', money(k.avgDaily), 'แผน ' + money(v.daily.perDayPlan) + '/วัน')}
    ${tile('บิลจ่ายแล้ว', k.billsPaid + ' / ' + k.billsTotal, v.cash.commitLeft ? 'ค้าง ' + money(v.cash.commitLeft) : 'ครบแล้ว 🎉')}
  </div>

  <div class="home-grid dash-grid">
    <div class="card span-2">
      <div class="card-title"><h3>🔥 ค่าใช้จ่ายรายวันสะสม vs แผน</h3><span class="pill">${money(v.daily.spent)} / ${money(v.daily.budget)}</span></div>
      <p class="formula" style="margin:0 0 8px">เส้นทึบอยู่ <b>ใต้</b> เส้นประ = ใช้น้อยกว่าแผน 👍 · อยู่ <b>เหนือ</b> = ใช้เร็วกว่าแผน</p>
      <div class="chart-box tall"><canvas id="chBurn" aria-label="กราฟค่าใช้จ่ายสะสมเทียบแผน"></canvas></div>
    </div>
    <div class="card">
      <div class="card-title"><h3>📅 ใช้จ่ายแต่ละวัน</h3></div>
      <div class="chart-box"><canvas id="chDaily" aria-label="กราฟใช้จ่ายรายวัน"></canvas></div>
      <p class="formula">เส้นประ = งบต่อวันตามแผน ${money(v.daily.perDayPlan)} · <span class="key-swatch" style="background:${vizMode().series[1]}"></span> แท่งสีส้ม = วันที่ใช้เกิน 1.5 เท่าของงบ</p>
    </div>
    <div class="card">
      <div class="card-title"><h3>🧩 แผน vs จริง ตามกลุ่ม</h3></div>
      <div class="chart-box"><canvas id="chGroups" aria-label="กราฟแผนเทียบจริงตามกลุ่ม"></canvas></div>
      <p class="formula">แต่ละกลุ่ม: แท่งซ้าย (เทา) = แผน · แท่งขวา (สี) = จ่ายจริง</p>
    </div>
    <div class="card">
      <div class="card-title"><h3>🏷️ จ่ายไปกับอะไรบ้าง</h3></div>
      ${x.items.length ? `<div class="chart-box" style="height:${Math.max(160, x.items.length * 30 + 40)}px"><canvas id="chItems" aria-label="กราฟรายจ่ายตามหมวด"></canvas></div>` : '<div class="empty">ยังไม่มีรายจ่ายในรอบนี้</div>'}
    </div>
    <div class="card">
      <div class="card-title"><h3>📆 วันไหนใช้เยอะ</h3><span class="pill">เฉลี่ยต่อวัน</span></div>
      <div class="chart-box"><canvas id="chDow" aria-label="กราฟค่าเฉลี่ยตามวันในสัปดาห์"></canvas></div>
      <p class="formula"><span class="key-swatch" style="background:${vizMode().series[4]}"></span> เสาร์-อาทิตย์ · นับเฉพาะค่าใช้จ่ายรายวัน (ไม่รวมบิล/ออม/หนี้)</p>
    </div>
    <div class="card span-2">
      <div class="card-title"><h3>📊 ย้อนหลัง 6 รอบ</h3></div>
      <div class="chart-box"><canvas id="chHistory" aria-label="กราฟรายรับรายจ่าย 6 รอบ"></canvas></div>
      <details class="table-view"><summary>ดูเป็นตาราง</summary>
        <div class="plan-wrap" style="margin-top:8px"><table class="plan"><thead><tr><th class="name">รอบ</th><th>รายรับ</th><th>รายจ่าย</th><th>คงเหลือ</th><th>ออม</th><th>รายการ</th></tr></thead><tbody>${hist}</tbody></table></div>
      </details>
    </div>
    <div class="card span-2">
      <div class="card-title"><h3>🔮 แผนล่วงหน้า: เงินเหลือสะสม & หนี้คงเหลือ</h3></div>
      <div class="chart-box"><canvas id="chForecast" aria-label="กราฟเงินสะสมและหนี้ตามแผน"></canvas></div>
    </div>
    <div class="card span-2">
      <div class="card-title"><h3>💸 รายจ่ายก้อนใหญ่สุด 5 อันดับ</h3></div>
      ${top || '<div class="empty">ยังไม่มีรายจ่าย</div>'}
    </div>
  </div>`;
}

/* ---------------- วาดกราฟ ---------------- */
function drawDashboard() {
  if (!window.Chart) {
    document.querySelectorAll('.chart-box').forEach(b => { b.innerHTML = '<div class="empty small">โหลดตัววาดกราฟไม่ได้ (ต้องต่อเน็ตครั้งแรก)</div>'; });
    return;
  }
  const P = vizMode(), x = dashData(), d = S.data, v = d.view;
  Chart.defaults.font.family = "'IBM Plex Sans Thai', 'Mitr', sans-serif";
  Chart.defaults.color = P.muted;
  Chart.defaults.borderColor = P.grid;
  const baht = val => '฿' + fmt(val);
  const tooltip = {
    backgroundColor: P.surface, titleColor: P.ink, bodyColor: P.ink, borderColor: P.ink, borderWidth: 1.5, padding: 10, cornerRadius: 10,
    callbacks: { label: c => ' ' + (c.dataset.label ? c.dataset.label + ': ' : '') + (c.parsed.y === null ? '–' : baht(c.chart.options.indexAxis === 'y' ? c.parsed.x : c.parsed.y)) },
  };
  const axis = (stacked) => ({ grid: { color: P.grid }, border: { display: false }, ticks: { color: P.muted, callback: val => fmtShort(val) }, stacked: !!stacked, beginAtZero: true });
  const xAxis = { grid: { display: false }, border: { color: P.grid }, ticks: { color: P.muted, maxRotation: 0, autoSkip: true } };
  const base = (extra) => Object.assign({
    responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { labels: { color: P.ink, usePointStyle: true, boxWidth: 8, boxHeight: 8 } }, tooltip },
  }, extra);
  const make = (id, cfg) => { const el = document.getElementById(id); if (el) CHARTS.push(new Chart(el, cfg)); };
  const dayLabels = x.days.map((iso, i) => (i === 0 || isoParts(iso).d === 1 ? isoParts(iso).d + ' ' + TH_M[isoParts(iso).m - 1] : String(isoParts(iso).d)));
  const blue = P.series[0], orange = P.series[1];

  // 1) สะสม vs แผน (เส้นเดียวกันหน่วยบาท แกนเดียว)
  make('chBurn', {
    type: 'line',
    data: { labels: dayLabels, datasets: [
      { label: 'ใช้จริงสะสม', data: x.cumActual, borderColor: blue, backgroundColor: blue + '22', fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: 0.15, spanGaps: false },
      { label: 'แผนสะสม', data: x.cumPlan, borderColor: P.muted, borderDash: [6, 5], borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, fill: false },
    ] },
    options: base({ scales: { x: xAxis, y: axis() } }),
  });

  // 2) รายวัน + เส้นงบต่อวัน
  make('chDaily', {
    data: { labels: dayLabels, datasets: [
      { type: 'bar', label: 'ใช้จ่ายวันนั้น', data: x.dailyVar, backgroundColor: x.dailyVar.map(val => val > v.daily.perDayPlan * 1.5 ? orange : blue), borderRadius: 4, maxBarThickness: 18 },
      { type: 'line', label: 'งบต่อวัน', data: x.days.map(() => v.daily.perDayPlan), borderColor: P.muted, borderDash: [5, 4], borderWidth: 2, pointRadius: 0 },
    ] },
    options: base({ plugins: { legend: { display: false }, tooltip }, scales: { x: xAxis, y: axis() } }),
  });

  // 3) แผน vs จริง ตามกลุ่ม
  const gk = ['fixed', 'variable', 'saving', 'debt'];
  make('chGroups', {
    type: 'bar',
    data: { labels: gk.map(g => GROUP_NAMES[g]), datasets: [
      { label: 'แผน', data: gk.map(g => v.groups[g].planned), backgroundColor: P.grid.replace(/[\d.]+\)$/, '.35)'), borderRadius: 4, maxBarThickness: 26 },
      { label: 'จ่ายจริง', data: gk.map(g => v.groups[g].actual), backgroundColor: gk.map(g => P.series[GROUP_SLOT[g]]), borderRadius: 4, maxBarThickness: 26 },
    ] },
    options: base({ plugins: { legend: { display: false }, tooltip }, scales: { x: xAxis, y: axis() } }),
  });

  // 4) ตามหมวด (แท่งแนวนอน สีตามกลุ่ม)
  make('chItems', {
    type: 'bar',
    data: { labels: x.items.map(i => i.name), datasets: [{ label: 'จ่ายไป', data: x.items.map(i => i.v), backgroundColor: x.items.map(i => P.series[GROUP_SLOT[i.group] || 0]), borderRadius: 4, maxBarThickness: 18 }] },
    options: base({ indexAxis: 'y', interaction: { mode: 'nearest', intersect: true, axis: 'y' }, plugins: { legend: { display: false }, tooltip },
      scales: { x: Object.assign(axis(), { grid: { color: P.grid } }), y: { grid: { display: false }, border: { display: false }, ticks: { color: P.ink } } } }),
  });

  // 5) วันในสัปดาห์
  make('chDow', {
    type: 'bar',
    data: { labels: TH_D, datasets: [{ label: 'เฉลี่ย', data: x.dowAvg, backgroundColor: x.dowAvg.map((val, i) => (i === 0 || i === 6) ? P.series[4] : blue), borderRadius: 4, maxBarThickness: 28 }] },
    options: base({ plugins: { legend: { display: false }, tooltip }, scales: { x: xAxis, y: axis() } }),
  });

  // 6) ย้อนหลัง 6 รอบ
  make('chHistory', {
    type: 'bar',
    data: { labels: d.history.map(h => h.label), datasets: [
      { label: 'รายรับ', data: d.history.map(h => h.income), backgroundColor: blue, borderRadius: 4, maxBarThickness: 28 },
      { label: 'รายจ่าย', data: d.history.map(h => h.expense), backgroundColor: orange, borderRadius: 4, maxBarThickness: 28 },
    ] },
    options: base({ scales: { x: xAxis, y: axis() } }),
  });

  // 7) แผนล่วงหน้า: เงินเหลือสะสม + หนี้คงเหลือ (หน่วยบาท แกนเดียว)
  const f = d.forecast;
  const debtKeys = f.items.filter(i => i.group === 'debt').map(i => i.key);
  const debtPerCol = f.cols.map(c => debtKeys.reduce((s, k) => s + c.cells[k].v, 0));
  const debtLeft = debtPerCol.map((_, i) => debtPerCol.slice(i + 1).reduce((s, val) => s + val, 0));
  make('chForecast', {
    type: 'line',
    data: { labels: f.cols.map(c => c.label), datasets: [
      { label: 'เงินเหลือสะสม', data: f.cols.map(c => c.cumulative), borderColor: P.series[2], backgroundColor: P.series[2] + '22', fill: true, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, tension: 0.2 },
      { label: 'หนี้คงเหลือ (หลังจ่ายรอบนั้น)', data: debtLeft, borderColor: P.series[3], borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, tension: 0.2 },
    ] },
    options: base({ scales: { x: xAxis, y: axis() } }),
  });
}

/** ตัวเลขย่อบนแกน: 12,500 → 12.5k */
function fmtShort(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n));
}

// เปลี่ยนธีม → วาดกราฟใหม่ให้สีตรงโหมด
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.view === 'dash') render(); });
