/* ============================================================
   app.js — หน้าจอของแอป
   ------------------------------------------------------------
   ตัวเลข/วันที่คำนวณใน cycle.js + budget.js, เก็บข้อมูลผ่าน store.js
   ไฟล์นี้มีหน้าที่ "แสดงผล" + นับถอยหลังทุกวินาที
   แดชบอร์ด/กราฟ อยู่ใน dashboard.js, รายงาน/สำรอง อยู่ใน report.js
   บัคที่กันไว้:
     • เวลาไทยคิดจากโซน Asia/Bangkok เสมอ (เครื่องตั้งโซนอื่นก็ไม่เพี้ยน)
     • เปิดแอปค้างข้ามคืน / ข้ามวันเงินเข้า → โหลดข้อมูลใหม่อัตโนมัติ
     • กดบันทึกรัวๆ → ล็อกปุ่มระหว่างบันทึก (กันรายการซ้ำ)
     • ข้อความที่ผู้ใช้พิมพ์ → escape ก่อนแสดง (กัน HTML แทรก)
     • พิมพ์ยอด "1,250" → อ่านเป็น 1250 ได้
   ============================================================ */
'use strict';

/* ==================== Utils ==================== */
const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_D = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const GROUP_NAMES = { income: 'รายได้', fixed: 'บิลประจำ', variable: 'ใช้จ่ายรายวัน', saving: 'เงินออม', debt: 'หนี้สิน' };
const UI_GROUP_ORDER = ['income', 'fixed', 'variable', 'saving', 'debt'];
const $ = (s, el) => (el || document).querySelector(s);

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmt(n, dec) {
  n = Math.round((Number(n) || 0) * 100) / 100;
  return n.toLocaleString('th-TH', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: 2 });
}
function money(n) { return '฿' + fmt(n); }
function parseMoney(v) {
  const s = String(v == null ? '' : v).replace(/[,\s฿]|บาท/g, '');
  return s === '' ? NaN : Number(s);
}
function isoParts(iso) { const p = String(iso).split('-').map(Number); return { y: p[0], m: p[1], d: p[2] }; }
function dow(iso) { const p = isoParts(iso); return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); }
function thDate(iso, withDow) {
  if (!iso) return '-';
  const p = isoParts(iso);
  const s = p.d + ' ' + TH_M[p.m - 1] + ' ' + String(p.y + 543).slice(-2);
  return withDow ? TH_D[dow(iso)] + ' ' + s : s;
}
function cycleLabel(ym) { return TH_M[+ym.slice(5, 7) - 1] + ' ' + String(+ym.slice(0, 4) + 543).slice(-2); }
function addMonths(ym, n) {
  const t = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n;
  return Math.floor(t / 12) + '-' + String((t % 12 + 12) % 12 + 1).padStart(2, '0');
}
function dayDiff(a, b) {
  const A = isoParts(a), B = isoParts(b);
  return Math.round((Date.UTC(B.y, B.m - 1, B.d) - Date.UTC(A.y, A.m - 1, A.d)) / 86400000);
}
function daysText(n) {
  if (n === 0) return 'วันนี้';
  if (n === 1) return 'พรุ่งนี้';
  if (n === -1) return 'เมื่อวาน';
  return n > 0 ? 'อีก ' + n + ' วัน' : 'เลยมา ' + (-n) + ' วัน';
}

/* ==================== State ==================== */
const S = { data: null, cycle: null, view: 'home', busy: false, skew: 0, loadedAt: 0, loading: false, txQuery: '', txGroup: '' };

/** เวลาตอนนี้ (ปรับตามนาฬิกาเซิร์ฟเวอร์) */
function nowMs() { return Date.now() + S.skew; }
/** วันที่วันนี้ตามเวลาไทย จากเวลาเซิร์ฟเวอร์ */
function todayIso() { return new Date(nowMs() + S.data.now.offsetMin * 60000).toISOString().slice(0, 10); }
function nowTime() { return new Date(nowMs() + S.data.now.offsetMin * 60000).toISOString().slice(11, 16); }

async function load(cycleKey, quiet) {
  if (S.loading) return;
  S.loading = true;
  try {
    const t0 = Date.now();
    const d = await api('getAppData', cycleKey || S.cycle || '');
    // ชดเชยนาฬิกาเครื่อง: เวลาเซิร์ฟเวอร์ + ครึ่งหนึ่งของเวลาที่ใช้รับส่ง
    S.skew = d.now.ms + (Date.now() - t0) / 2 - Date.now();
    S.data = d;
    S.cycle = d.view.info.key;
    S.loadedAt = Date.now();
    render();
  } catch (e) {
    if (!quiet || !S.data) $('#view').innerHTML = '<div class="card empty"><span class="e-ico">😵</span>โหลดข้อมูลไม่สำเร็จ<br><small>' + esc(e.message) + '</small><br><br><button class="btn btn-primary" data-action="reload">ลองใหม่</button></div>';
    toast(e.message, 'err');
  } finally { S.loading = false; }
}

/* ==================== Toast / Modal ==================== */
function toast(msg, type) {
  const el = document.createElement('div');
  el.className = 'toast ' + (type || 'ok');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? 5200 : 2800);
}
function openModal(html) {
  $('#modalBody').innerHTML = html;
  $('#modal').hidden = false;
  const f = $('#modalBody [autofocus]');
  if (f) setTimeout(() => f.focus(), 60);
}
function closeModal() {
  $('#modal').hidden = true; $('#modalBody').innerHTML = '';
  if (S.syncChoice) { const fn = S.syncChoice; S.syncChoice = null; fn(null); }
  // มีข้อมูลจากเครื่องอื่นเข้ามาระหว่างกรอกฟอร์ม → อัปเดตหน้าจอตอนปิดฟอร์ม
  if (typeof SYNC !== 'undefined' && SYNC.refreshPending) { SYNC.refreshPending = false; load(S.cycle, true); }
}

/** ทำงานที่ต้องบันทึก: ล็อกปุ่มกันกดซ้ำ แล้วโหลดข้อมูลใหม่ */
async function run(task, okMsg, btn) {
  if (S.busy) return;
  S.busy = true;
  const btns = document.querySelectorAll('#modalBody button');
  btns.forEach(b => { b.disabled = true; });
  if (btn) btn.disabled = true;
  try {
    const r = await task();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
    closeModal();
    S.busy = false;
    await load(S.cycle, true);
  } catch (e) {
    toast(e.message || String(e), 'err');
    btns.forEach(b => { b.disabled = false; });
    if (btn) btn.disabled = false;
  } finally { S.busy = false; }
}

/* ==================== Nav ==================== */
const NAV = [
  { id: 'home', ico: '🏠', name: 'หน้าหลัก' },
  { id: 'tx', ico: '🧾', name: 'รายการ' },
  { id: 'dash', ico: '📈', name: 'แดชบอร์ด' },
  { id: 'plan', ico: '📊', name: 'แผน' },
  { id: 'settings', ico: '⚙️', name: 'ตั้งค่า' },
];
function renderNav() {
  $('#sideNav').innerHTML = NAV.map(n => `<button class="${S.view === n.id ? 'active' : ''}" data-action="go" data-view="${n.id}">${n.ico} ${n.name}</button>`).join('');
  // มือถือ: ตั้งค่าอยู่ที่ปุ่ม ⚙️ ด้านบน แถบล่างจะได้ไม่แน่น
  const b = NAV.filter(n => n.id !== 'settings').map(n => `<button class="${S.view === n.id ? 'active' : ''}" data-action="go" data-view="${n.id}"><span class="ico">${n.ico}</span>${n.name}</button>`);
  b.splice(2, 0, '<button class="fab" data-action="open-tx" aria-label="จดรายการ">＋</button>');
  $('#bottomNav').innerHTML = b.join('');
}

/** แบนเนอร์บนสุด: ยังไม่ได้ตั้งแผน / ถึงเวลาสำรองข้อมูล */
function banners() {
  const d = S.data, s = d.settings;
  const out = [];
  if (s.setupDone !== 'true') {
    out.push(`<div class="card welcome">
      <h3>👋 ยินดีต้อนรับ! เริ่มยังไงดี</h3>
      <p class="small">ข้อมูลทั้งหมดเก็บอยู่ในเครื่องนี้เท่านั้น ไม่ถูกส่งไปที่ไหน</p>
      <div class="quick">
        <button class="btn btn-primary" data-action="import">📂 นำเข้าไฟล์แผน/ไฟล์สำรอง</button>
        <button class="btn" data-action="go" data-view="plan">✏️ ใส่ยอดเองในหน้าแผน</button>
        <button class="btn btn-ghost" data-action="dismiss-welcome">ปิด</button>
      </div></div>`);
  }
  const last = s.lastBackup ? dayDiff(s.lastBackup.slice(0, 10), d.now.today) : null;
  if (d.stats.txCount >= 5 && (last === null || last >= 14)) {
    out.push(`<div class="alert warn"><span class="a-ico">💾</span><span>${last === null ? 'ยังไม่เคยสำรองข้อมูลเลย' : 'สำรองข้อมูลล่าสุด ' + last + ' วันที่แล้ว'} — ถ้าล้างเบราว์เซอร์/เปลี่ยนเครื่อง ข้อมูลจะหาย
      <br><button class="btn btn-sm" style="margin-top:6px" data-action="backup">สำรองตอนนี้</button></span></div>`);
  }
  return out.join('');
}

function render() {
  const d = S.data;
  if (!d) return;
  const v = d.view;
  const isNow = v.info.key === d.currentKey;
  $('#cycleLabel').innerHTML = 'รอบ ' + esc(v.info.label) + '<small>' + esc(v.info.rangeText) + (isNow ? '' : ' · ไม่ใช่รอบปัจจุบัน') + '</small>';
  renderNav();
  const views = { home: renderHome, tx: renderTx, dash: renderDashboard, plan: renderPlan, settings: renderSettings };
  destroyCharts();
  $('#view').innerHTML = (S.view === 'home' ? banners() : '') + views[S.view]();
  if (S.view === 'dash') drawDashboard();
  if (S.view === 'settings') setSyncStatus(SYNC.status);
  tick();
}

/* ==================== หน้าหลัก ==================== */
function renderHome() {
  const d = S.data, v = d.view, t = v.timing, dl = v.daily, c = v.cash;
  const isNow = v.info.key === d.currentKey;
  const nick = d.settings.nickname || 'เพื่อน';
  const dotPct = Math.min(100, Math.max(0, t.phase === 'current' ? (t.dayIndex - 0.5) / v.info.totalDays * 100 : t.phase === 'past' ? 100 : 0));

  const hero = `
  <div class="card hero">
    <div class="hello"><span>สวัสดี ${esc(nick)} 👋</span><span class="pill">วันนี้ ${thDate(d.now.today, true)}</span></div>
    <p class="sub" id="cdTitle">เงินเดือนเข้าอีก</p>
    <div class="countdown" id="countdown">
      <div><b data-cd="d">–</b><small>วัน</small></div>
      <div><b data-cd="h">–</b><small>ชั่วโมง</small></div>
      <div><b data-cd="m">–</b><small>นาที</small></div>
      <div><b data-cd="s">–</b><small>วินาที</small></div>
    </div>
    <p class="target" id="cdTarget">💸 ${thDate(d.countdown.nextPayday, true)} เวลา ${esc(d.payTime)} น.</p>
    <div class="cyclebar">
      <div class="small" style="display:flex;justify-content:space-between;margin-bottom:4px">
        <b class="head">${t.phase === 'current' ? 'วันที่ ' + t.dayIndex + ' จาก ' + v.info.totalDays + ' วันของรอบ' : t.phase === 'past' ? 'รอบนี้จบไปแล้ว' : 'รอบนี้ยังไม่เริ่ม'}</b>
        <span>${t.phase === 'current' ? 'เหลือ ' + t.daysLeft + ' วัน (รวมวันนี้)' : v.info.totalDays + ' วัน'}</span>
      </div>
      <div class="track"><div class="fill" style="width:${dotPct}%"></div>${t.phase === 'current' ? `<div class="dot" style="left:${dotPct}%"></div>` : ''}</div>
      <div class="ends"><span>เริ่ม <b>${thDate(v.info.start, true)}</b></span><span>ถึง <b>${thDate(v.info.end, true)}</b></span></div>
    </div>
    <div class="kpis">
      <div class="kpi"><small>${t.phase === 'current' ? 'วันนี้ใช้ได้อีก' : 'งบต่อวัน'}</small><b>${money(t.phase === 'current' ? dl.leftToday : dl.perDayPlan)}</b></div>
      <div class="kpi ${c.balance >= 0 ? 'in' : 'out'}"><small>เงินคงเหลือ</small><b>${money(c.balance)}</b></div>
      <div class="kpi ${c.buffer >= 0 ? 'in' : 'out'}"><small>เหลือเผื่อสิ้นรอบ</small><b>${money(c.buffer)}</b></div>
    </div>
  </div>`;

  const alerts = isNow && d.alerts.length ? `<div class="alerts">${d.alerts.map(a => `<div class="alert ${a.level}"><span class="a-ico">${a.icon}</span><span>${esc(a.text)}</span></div>`).join('')}</div>` : '';

  return `${hero}${alerts}
  <div class="home-grid">
    ${dailyCard()}
    ${billsCard()}
    ${cashCard()}
    ${calendarCard()}
    ${savingsCard()}
  </div>`;
}

function dailyCard() {
  const v = S.data.view, t = v.timing, dl = v.daily;
  const quick = '<button class="chip slip-chip" data-action="scan-slip">📸 อ่านสลิป</button>' + v.rows.filter(r => r.group === 'variable').map(r =>
    `<button class="chip" data-action="open-tx" data-item="${esc(r.key)}">${r.emoji} ${esc(r.name)}</button>`).join('');
  const pct = dl.budget ? Math.min(100, dl.spent / dl.budget * 100) : 0;
  let body;
  if (t.phase === 'current') {
    const paceTxt = dl.pace > 0 ? `<span class="neg">ใช้เร็วกว่าแผน ${money(dl.pace)}</span>` : `<span class="pos">ประหยัดกว่าแผน ${money(-dl.pace)}</span>`;
    body = `
      <div class="stat-grid">
        <div class="stat big ${dl.leftToday < 0 ? 'bad' : ''}"><small>วันนี้ใช้ได้อีก</small><b class="${dl.leftToday < 0 ? 'neg' : ''}">${money(dl.leftToday)}</b></div>
        <div class="stat"><small>งบวันนี้ทั้งหมด</small><b>${money(dl.allowanceToday)}</b></div>
        <div class="stat"><small>วันนี้ใช้ไปแล้ว</small><b>${money(dl.spentToday)}</b></div>
      </div>
      <p class="formula">วิธีคิด: งบใช้จ่ายรายวันที่เหลือ (ไม่นับวันนี้) <b>${money(dl.budget - (dl.spent - dl.spentToday))}</b> ÷ <b>${t.daysLeft} วัน</b>ที่เหลือ = <b>${money(dl.allowanceToday)}</b>/วัน</p>
      <p class="formula">แผนเดิมวันละ <b>${money(dl.perDayPlan)}</b> · ป่านนี้ควรใช้ไป <b>${money(dl.expectedByNow)}</b> ใช้จริง <b>${money(dl.spent)}</b> → ${paceTxt}</p>`;
  } else {
    body = `<div class="stat-grid"><div class="stat"><small>งบทั้งรอบ</small><b>${money(dl.budget)}</b></div><div class="stat"><small>ใช้จริง</small><b>${money(dl.spent)}</b></div></div>
      <p class="formula">แผนวันละ <b>${money(dl.perDayPlan)}</b> (${money(dl.budget)} ÷ ${v.info.totalDays} วัน)</p>`;
  }
  return `<div class="card">
    <div class="card-title"><h3>🍜 งบใช้จ่ายรายวัน</h3><span class="pill">${money(dl.spent)} / ${money(dl.budget)}</span></div>
    ${body}
    <div class="progress" style="margin-top:12px"><i style="width:${pct}%;background:${pct >= 100 ? 'var(--expense)' : pct >= 80 ? 'var(--warn)' : 'var(--lime)'}"></i></div>
    <div class="quick">${quick}</div>
  </div>`;
}

function billStatusText(b) {
  if (b.status === 'paid') return '<span class="pill st paid">จ่ายแล้ว ✓</span>';
  if (b.status === 'overdue') return '<span class="pill st overdue">เลยกำหนด ' + (-b.daysToDue) + ' วัน</span>';
  if (b.status === 'today') return '<span class="pill st today">ครบกำหนดวันนี้</span>';
  if (b.status === 'partial') return '<span class="pill st partial">จ่ายบางส่วน</span>';
  return b.dueDate ? '<span class="pill st">' + daysText(b.daysToDue) + '</span>' : '<span class="pill st">ภายในรอบนี้</span>';
}
function billsCard() {
  const v = S.data.view;
  const list = v.bills.map(b => `
    <div class="bill">
      <div class="tx-emoji">${b.emoji}</div>
      <div class="bill-name" data-action="edit-item" data-item="${esc(b.key)}" title="กดเพื่อแก้"><b>${esc(b.name)}</b>${b.once ? ' <span class="pill st">ครั้งเดียว</span>' : ''}<small>${b.dueDate ? 'ครบกำหนด ' + thDate(b.dueDate, true) : 'ไม่ได้ตั้งวันครบกำหนด'} · ${GROUP_NAMES[b.group]}</small>
        <small>${money(b.actual)} / ${money(b.planned)}</small></div>
      <div class="bill-act">${billStatusText(b)}${b.status !== 'paid' ? `<button class="btn btn-sm" data-action="pay-bill" data-item="${esc(b.key)}">จ่ายแล้ว ✓</button>` : ''}</div>
    </div>`).join('');
  const left = v.bills.reduce((s, b) => s + Math.max(0, b.remaining), 0);
  return `<div class="card">
    <div class="card-title"><h3>📌 บิล · ออม · หนี้ รอบนี้</h3><span class="pill">ค้าง ${money(left)}</span></div>
    ${list || '<div class="empty">ไม่มีบิลในรอบนี้</div>'}
    <button class="btn btn-block add-bill" data-action="new-bill">＋ เพิ่มรายการที่ต้องจ่าย</button>
  </div>`;
}

function cashCard() {
  const v = S.data.view, c = v.cash, g = v.groups;
  const salary = v.rows.find(r => r.key === 'SALARY');
  const incomeLine = c.incomeAssumed
    ? `<div class="alert info" style="margin-bottom:10px"><span class="a-ico">ℹ️</span><span>ยังไม่ได้จดเงินเดือนเข้ารอบนี้ เลยใช้ยอดตามแผน ${money(c.incomePlanned)} คำนวณไปก่อน
       ${salary ? `<br><button class="btn btn-sm btn-primary" style="margin-top:6px" data-action="got-salary">เงินเดือนเข้าแล้ว ✓</button>` : ''}</span></div>` : '';
  const row = (label, val, cls) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0"><span>${label}</span><b class="head ${cls || ''}">${val}</b></div>`;
  return `<div class="card">
    <div class="card-title"><h3>💰 เงินรอบนี้</h3><span class="pill">แผนเหลือ ${money(c.plannedNet)}</span></div>
    ${incomeLine}
    ${row('รายได้' + (c.incomeAssumed ? ' (ตามแผน)' : ''), money(c.incomeAssumed ? c.incomePlanned : c.incomeActual), 'pos')}
    ${row('จ่ายไปแล้ว', '− ' + money(c.expenseActual), 'neg')}
    <div style="border-top:2px solid var(--line);margin:4px 0"></div>
    ${row('<b>เงินคงเหลือตอนนี้</b>', money(c.balance))}
    ${row('ต้องกันไว้ บิล/ออม/หนี้ ที่ยังไม่จ่าย', '− ' + money(c.commitLeft), 'neg')}
    ${row('งบใช้จ่ายรายวันที่เหลือ', '− ' + money(c.variableLeft), 'neg')}
    <div style="border-top:2px solid var(--line);margin:4px 0"></div>
    ${row('<b>เหลือเผื่อสิ้นรอบ</b>', money(c.buffer), c.buffer >= 0 ? 'pos' : 'neg')}
    <p class="formula">แผน: รายได้ ${money(c.incomePlanned)} − รายจ่าย ${money(c.expensePlanned)} = ${money(c.plannedNet)} · บิล ${money(g.fixed.planned)} · ใช้จ่าย ${money(g.variable.planned)} · ออม ${money(g.saving.planned)} · หนี้ ${money(g.debt.planned)}</p>
  </div>`;
}

function calendarCard() {
  const v = S.data.view, days = v.calendar, today = S.data.now.today;
  const max = Math.max(1, ...days.map(x => x.out));
  const pad = days.length ? days[0].dow : 0;
  const cells = TH_D.map(x => `<div class="dow">${x}</div>`).join('') +
    '<div class="day empty"></div>'.repeat(pad) +
    days.map(x => {
      const hot = x.out ? Math.min(3, Math.ceil(x.out / max * 3)) : 0;
      const cls = ['day', x.today ? 'today' : '', x.payday ? 'payday' : '', x.holiday ? 'holiday' : '', x.date < today ? 'past' : '', hot && !x.today && !x.payday ? 'hot-' + hot : ''].join(' ');
      return `<div class="${cls}" data-action="day" data-date="${x.date}" title="${thDate(x.date, true)}">
        <span class="d">${x.d}${x.d === 1 ? ' ' + TH_M[isoParts(x.date).m - 1] : ''}</span>
        ${x.payday ? '<span class="due">💸</span>' : ''}${x.dues.length ? `<span class="due">${x.dues.join('')}</span>` : ''}
        ${x.out ? `<span class="o">-${fmt(x.out)}</span>` : ''}${x.inc ? `<span class="i">+${fmt(x.inc)}</span>` : ''}
      </div>`;
    }).join('');
  return `<div class="card span-2">
    <div class="card-title"><h3>🗓️ ปฏิทินรอบ ${esc(v.info.label)}</h3><span class="pill">${v.info.totalDays} วัน</span></div>
    <div class="cal">${cells}</div>
    <div class="cal-legend"><span>💸 วันเงินเข้า</span><span>🏠⚡📱 วันครบกำหนดบิล</span><span>สีชมพูเข้ม = ใช้เยอะ</span><span>กดที่วันเพื่อจดรายการวันนั้น</span></div>
  </div>`;
}

function savingsCard() {
  const d = S.data, f = d.forecast;
  const sv = d.savings.map(s => `<div class="stat"><small>${s.emoji} ${esc(s.name)} สะสม</small><b>${money(s.total)}</b></div>`).join('');
  const debt = f.debt.lastKey
    ? (f.debt.lastKey < d.currentKey ? '🎉 ปลดหนี้ตามแผนแล้ว!' : `💳 หนี้ตามแผนเหลือ <b>${money(f.debt.leftFromNow)}</b> จ่ายงวดสุดท้ายรอบ <b>${esc(f.debt.lastLabel)}</b> แล้วจะปลดหนี้ 🎉`)
    : '🎉 ไม่มีหนี้ในแผน';
  return `<div class="card span-2">
    <div class="card-title"><h3>🐷 ออม & หนี้</h3></div>
    <div class="stat-grid">${sv}</div>
    <p class="formula" style="font-size:14px">${debt}</p>
    <p class="formula">ถ้าทำตามแผน ${f.cols.length} รอบ (${esc(f.cols[0].label)} – ${esc(f.cols[f.cols.length - 1].label)}) จะเหลือสะสม <b>${money(f.totals.net)}</b></p>
  </div>`;
}

/* ==================== นับถอยหลัง ==================== */
function tick() {
  const d = S.data;
  if (!d) return;
  const now = nowMs();
  // ข้ามวัน หรือ ถึงเวลาเงินเข้า → โหลดใหม่ให้รอบ/งบวันนี้อัปเดต
  if (!S.loading && Date.now() - S.loadedAt > 3000 && (todayIso() !== d.now.today || now >= d.countdown.paydayAtMs)) {
    load(S.cycle === d.currentKey ? '' : S.cycle, true);
    return;
  }
  const box = $('#countdown');
  if (!box) return;
  const pendingToday = now < d.countdown.startAtMs; // วันนี้วันเงินเข้า แต่ยังไม่ถึงเวลา
  const target = pendingToday ? d.countdown.startAtMs : d.countdown.paydayAtMs;
  let ms = Math.max(0, target - now);
  const D = Math.floor(ms / 86400000); ms -= D * 86400000;
  const H = Math.floor(ms / 3600000); ms -= H * 3600000;
  const M = Math.floor(ms / 60000); ms -= M * 60000;
  const Sx = Math.floor(ms / 1000);
  const set = (k, val) => { const el = box.querySelector('[data-cd="' + k + '"]'); if (el) el.textContent = val; };
  set('d', D); set('h', String(H).padStart(2, '0')); set('m', String(M).padStart(2, '0')); set('s', String(Sx).padStart(2, '0'));
  if (pendingToday) {
    $('#cdTitle').textContent = 'วันนี้เงินเดือนเข้า! อีก';
    $('#cdTarget').textContent = '💸 วันนี้ เวลา ' + d.payTime + ' น.';
  }
}
setInterval(tick, 1000);
document.addEventListener('visibilitychange', () => {
  // กลับมาเปิดแอปหลังทิ้งไว้นาน (มือถือพักแท็บ) → ดึงข้อมูลใหม่
  if (!document.hidden && S.data && Date.now() - S.loadedAt > 5 * 60000) load(S.cycle === S.data.currentKey ? '' : S.cycle, true);
});

/* ==================== รายการ ==================== */
function itemOf(key) { return S.data.items.find(i => i.key === key) || { key, name: 'หมวดที่ถูกลบ', emoji: '❓', group: 'variable' }; }

function renderTx() {
  const v = S.data.view;
  const q = S.txQuery.trim().toLowerCase();
  const list = v.transactions.filter(t => {
    const it = itemOf(t.item);
    if (S.txGroup && it.group !== S.txGroup) return false;
    return !q || (it.name + ' ' + t.note + ' ' + t.amount).toLowerCase().includes(q);
  });
  const byDate = {};
  list.forEach(t => { (byDate[t.date] = byDate[t.date] || []).push(t); });
  const today = S.data.now.today;
  const groups = Object.keys(byDate).sort().reverse().map(date => {
    const items = byDate[date];
    const out = items.filter(t => itemOf(t.item).group !== 'income').reduce((s, t) => s + t.amount, 0);
    return `<div class="tx-group"><h4><span>${thDate(date, true)} · ${daysText(dayDiff(today, date))}</span><span>${out ? '-' + fmt(out) : ''}</span></h4>
      ${items.map(t => {
        const it = itemOf(t.item), inc = it.group === 'income';
        return `<div class="tx-item" data-action="edit-tx" data-id="${esc(t.id)}">
          <div class="tx-emoji">${it.emoji}</div>
          <div class="tx-main"><b>${esc(it.name)}</b><small>${esc(t.time)} น.${t.note ? ' · ' + esc(t.note) : ''}</small></div>
          <div class="tx-amt ${inc ? 'in' : 'out'}">${inc ? '+' : '-'}${fmt(t.amount)}</div></div>`;
      }).join('')}</div>`;
  }).join('');
  const chips = [['', 'ทั้งหมด']].concat(UI_GROUP_ORDER.map(g => [g, GROUP_NAMES[g]]))
    .map(([g, n]) => `<span class="chip ${S.txGroup === g ? 'on' : ''}" data-action="tx-group" data-group="${g}">${n}</span>`).join('');
  return `<div class="card">
    <div class="card-title"><h3>🧾 รายการรอบ ${esc(v.info.label)}</h3><span class="quick" style="margin:0"><button class="btn btn-sm" data-action="scan-slip">📸 สลิป</button><button class="btn btn-sm btn-primary" data-action="open-tx">＋ จด</button></span></div>
    <div class="toolbar" style="margin-bottom:10px"><input class="input" id="txSearch" placeholder="ค้นหา หมวด / โน้ต / ยอด" value="${esc(S.txQuery)}"></div>
    <div class="chips" style="margin-bottom:12px">${chips}</div>
    ${groups || '<div class="empty"><span class="e-ico">🫙</span>ยังไม่มีรายการในรอบนี้</div>'}
  </div>`;
}

/** หา "รอบ" ของวันที่ จากช่วงรอบที่รู้จัก (แผน + ตารางวันเงินเข้า) */
function cycleOfDate(iso) {
  const d = S.data, ranges = d.forecast.cols.map(c => ({ key: c.key, label: c.label, start: c.start, end: c.end }));
  ranges.push({ key: d.view.info.key, label: d.view.info.label, start: d.view.info.start, end: d.view.info.end });
  for (let i = 0; i < d.paydays.length - 1; i++) {
    ranges.push({ key: d.paydays[i].key, label: d.paydays[i].label, start: d.paydays[i].date, end: null, next: d.paydays[i + 1].date });
  }
  for (const r of ranges) {
    const end = r.end || (r.next && addDaysIso(r.next, -1));
    if (end && iso >= r.start && iso <= end) return Object.assign({}, r, { end, day: dayDiff(r.start, iso) + 1, total: dayDiff(r.start, end) + 1 });
  }
  return null;
}
function addDaysIso(iso, n) { const p = isoParts(iso); return new Date(Date.UTC(p.y, p.m - 1, p.d + n)).toISOString().slice(0, 10); }

function itemPicker(selected) {
  const items = S.data.items.filter(i => i.active || i.key === selected);
  return `<div class="item-select" id="itemSelect">${UI_GROUP_ORDER.map(g => {
    const its = items.filter(i => i.group === g);
    if (!its.length) return '';
    return `<div class="grp-label">${GROUP_NAMES[g]}</div>` + its.map(i =>
      `<span class="chip ${i.key === selected ? 'on' : ''}" data-action="pick-item" data-item="${esc(i.key)}">${i.emoji} ${esc(i.name)}</span>`).join('');
  }).join('')}</div>`;
}

function openTxForm(opts) {
  opts = opts || {};
  const t = opts.id ? S.data.view.transactions.find(x => x.id === opts.id) : null;
  const v = S.data.view;
  // วันที่เริ่มต้น: วันนี้ ถ้าวันนี้อยู่ในรอบที่ดูอยู่ ไม่งั้นใช้วันแรกของรอบ
  const today = todayIso();
  const defDate = opts.date || (today >= v.info.start && today <= v.info.end ? today : v.info.start);
  const item = t ? t.item : (opts.item || 'FOOD');
  openModal(`
    <div class="modal-head"><h3>${t ? '✏️ แก้รายการ' : '＋ จดรายการ'}</h3><button class="icon-btn" data-action="close-modal">✕</button></div>
    <form class="form" id="txForm" autocomplete="off">
      <input type="hidden" name="id" value="${t ? esc(t.id) : ''}">
      <input type="hidden" name="item" value="${esc(item)}">
      <input type="hidden" name="slipRef" value="">
      ${t ? (t.slipRef ? '<div class="slip-info">📸 รายการนี้มาจากสลิป · เลขอ้างอิง ' + esc(t.slipRef) + '</div>' : '') : `
      <button type="button" class="scan-btn" data-action="pick-slip">
        <span class="s-ico">📸</span>
        <span><b>อ่านสลิปโอนเงิน</b><small class="muted">เลือกรูปสลิป → กรอกยอด วันที่ เวลาให้เอง (ไม่เก็บรูป)</small></span>
      </button>
      <div class="slip-info" id="slipInfo" hidden></div>`}
      <label class="field"><span>หมวด</span></label>
      ${itemPicker(item)}
      <div class="amount-box"><span>฿</span><input name="amount" inputmode="decimal" placeholder="0" value="${t ? t.amount : (opts.amount || '')}" autofocus></div>
      <div class="row">
        <label class="field"><span>วันที่</span><input class="input" type="date" name="date" value="${t ? t.date : defDate}" required></label>
        <label class="field"><span>เวลา</span><input class="input" type="time" name="time" value="${t ? t.time : nowTime()}"></label>
      </div>
      <div class="cycle-hint" id="cycleHint"></div>
      <label class="field"><span>โน้ต</span><input class="input" name="note" maxlength="200" placeholder="เช่น ข้าวมันไก่" value="${t ? esc(t.note) : (opts.note ? esc(opts.note) : '')}"></label>
      <div class="form-actions">
        ${t ? '<button type="button" class="btn btn-danger" data-action="del-tx">ลบ</button>' : ''}
        <button type="submit" class="btn btn-primary">บันทึก</button>
      </div>
    </form>`);
  updateCycleHint();
  const on = $('#itemSelect .chip.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}

/* ==================== อ่านสลิป ==================== */
async function handleSlip(file) {
  if (!$('#txForm')) openTxForm({});
  const f = $('#txForm'), info = $('#slipInfo');
  if (!f || !info) return;
  const say = html => { info.hidden = false; info.className = 'slip-info'; info.innerHTML = html; };
  S.slipReading = true;
  f.querySelector('button[type=submit]').disabled = true;
  try {
    const r = await readSlipImage(file, msg => say('⏳ ' + esc(msg)));
    if (!$('#txForm')) return; // ปิดฟอร์มไประหว่างอ่าน
    if (r.amount) f.amount.value = r.amount;
    if (r.date) f.date.value = r.date;
    if (r.time) f.time.value = r.time;
    if (!f.note.value) f.note.value = [r.bank ? 'โอนผ่าน ' + r.bank : 'โอนเงิน (สลิป)'].join('');
    f.slipRef.value = r.ref || '';
    updateCycleHint();
    const dup = r.ref ? await api('findSlip', r.ref) : null;
    const lines = [];
    if (r.amount) lines.push(`✅ อ่านยอดได้ <b>${money(r.amount)}</b>${r.date ? ' · ' + thDate(r.date, true) : ''}${r.time ? ' ' + esc(r.time) + ' น.' : ''}`);
    if (r.ref) lines.push(`🔖 เลขอ้างอิง ${esc(r.ref)}${r.bank ? ' · ' + esc(r.bank) : ''}`);
    if (dup) lines.push(`🚫 <b>สลิปนี้บันทึกไปแล้ว</b> เมื่อ ${thDate(dup.date, true)} (${money(dup.amount)}) — บันทึกซ้ำไม่ได้`);
    r.warnings.forEach(w => lines.push('ℹ️ ' + esc(w)));
    lines.push(`<small>อ่านด้วย: ${esc(r.engine)} · เลือกหมวดให้ถูก แล้วเหลือบดูตัวเลขก่อนกดบันทึก · รูปสลิปไม่ถูกเก็บ</small>`);
    say(lines.join('<br>'));
    if (dup || !r.amount) info.classList.add('warn');
    if (dup) toast('สลิปนี้เคยบันทึกแล้ว 👀', 'warn');
    else if (r.amount) f.amount.focus();
  } catch (e) {
    say('อ่านสลิปไม่สำเร็จ: ' + esc(e.message) + '<br>กรอกตัวเลขเองได้เลย');
    info.classList.add('warn');
  } finally {
    S.slipReading = false;
    const btn = $('#txForm button[type=submit]');
    if (btn) btn.disabled = false;
  }
}

function updateCycleHint() {
  const f = $('#txForm');
  if (!f) return;
  const date = f.date.value, el = $('#cycleHint');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { el.textContent = 'เลือกวันที่ก่อนนะ'; return; }
  const c = cycleOfDate(date);
  const rel = daysText(dayDiff(todayIso(), date));
  el.innerHTML = c
    ? `📅 ${thDate(date, true)} (${rel}) → นับเข้า <b>รอบ ${esc(c.label)}</b> วันที่ ${c.day}/${c.total} <small class="muted">(${thDate(c.start)} – ${thDate(c.end)})</small>`
    : `📅 ${thDate(date, true)} (${rel}) — อยู่นอกช่วงแผนที่แสดง แต่ยังบันทึกได้`;
}

async function submitTx(f) {
  const amount = parseMoney(f.amount.value);
  if (!(amount > 0)) { toast('ใส่จำนวนเงินก่อนนะ', 'warn'); f.amount.focus(); return; }
  if (!f.date.value) { toast('เลือกวันที่ก่อนนะ', 'warn'); return; }
  if (S.slipReading) { toast('รออ่านสลิปให้เสร็จก่อนนะ', 'warn'); return; }
  const rec = { id: f.id.value || '', item: f.item.value, amount, date: f.date.value, time: f.time.value, note: f.note.value, slipRef: f.slipRef.value };
  const c = cycleOfDate(rec.date);
  await run(() => api('saveTransaction', rec), () => 'บันทึกแล้ว ✓' + (c && c.key !== S.cycle ? ' (อยู่รอบ ' + c.label + ')' : ''));
}

/* ==================== แผน ==================== */
function renderPlan() {
  const d = S.data, f = d.forecast;
  const head = `<tr><th class="name">รายการ</th>${f.cols.map(c => `<th class="${c.key === d.currentKey ? 'now' : ''}">${esc(c.label)}<small>${thDate(c.start)}</small></th>`).join('')}<th>รวม</th></tr>`;
  const cell = (c, it) => {
    const x = c.cells[it.key];
    return `<td class="cell ${x.custom ? 'custom' : ''} ${x.v ? '' : 'zero'}" data-action="edit-cell" data-cycle="${c.key}" data-item="${esc(it.key)}" title="${x.custom ? 'ยอดเฉพาะรอบนี้' : 'ยอดปกติ'}">${x.v ? fmt(x.v) : '-'}</td>`;
  };
  const rowsOf = g => f.items.filter(it => it.group === g).map(it =>
    `<tr class="${it.active ? '' : 'off'}"><td class="name edit" data-action="edit-item" data-item="${esc(it.key)}">${it.emoji} ${esc(it.name)}${it.dueDay ? ` <small class="muted">(${it.dueDay})</small>` : ''}</td>${f.cols.map(c => cell(c, it)).join('')}<td class="total">${fmt(f.rowTotals[it.key])}</td></tr>`).join('');
  const grp = (g) => `<tr class="grp"><td class="name">${GROUP_NAMES[g]}</td><td colspan="${f.cols.length + 1}"></td></tr>${rowsOf(g)}`;
  const sumRow = (cls, label, fn, total) => `<tr class="sum ${cls}"><td class="name">${label}</td>${f.cols.map(c => `<td>${fn(c)}</td>`).join('')}<td>${total}</td></tr>`;
  const actualRow = (label, key) => `<tr class="actual"><td class="name">${label}</td>${f.cols.map(c => `<td>${c[key] !== undefined ? fmt(c[key]) : ''}</td>`).join('')}<td></td></tr>`;

  const table = `<table class="plan"><thead>${head}</thead><tbody>
    ${grp('income')}
    ${sumRow('sum-in', 'รวมรายได้', c => fmt(c.income), fmt(f.totals.income))}
    ${actualRow('↳ รับจริง', 'actualIncome')}
    ${grp('fixed')}${grp('variable')}${grp('saving')}${grp('debt')}
    ${sumRow('sum-out', 'รวมรายจ่าย', c => fmt(c.expense), fmt(f.totals.expense))}
    ${actualRow('↳ จ่ายจริง', 'actualExpense')}
    ${sumRow('', 'ส่วนต่าง', c => `<span class="${c.net >= 0 ? 'pos' : 'neg'}">${fmt(c.net)}</span>`, `<span class="${f.totals.net >= 0 ? 'pos' : 'neg'}">${fmt(f.totals.net)}</span>`)}
    ${sumRow('', 'เงินเหลือสะสม', c => fmt(c.cumulative), '')}
  </tbody></table>`;

  return `<div class="card">
    <div class="card-title"><h3>📊 แผนรายรับ-รายจ่ายล่วงหน้า</h3><button class="btn btn-sm btn-primary" data-action="new-item">＋ เพิ่มรายการ</button></div>
    <p class="formula" style="margin:0 0 10px">แต่ละคอลัมน์ = 1 รอบเงินเดือน (เงินเข้าวันที่ ${esc(d.settings.payDay)} ถึงวันก่อนเงินเข้าครั้งถัดไป) · กดตัวเลขเพื่อแก้ยอดเฉพาะรอบ (<span style="color:#6A3FE0;font-weight:600">สีม่วง</span> = ยอดเฉพาะรอบ) · กดชื่อรายการเพื่อแก้ยอดปกติ/วันครบกำหนด</p>
    <div class="plan-wrap">${table}</div>
    <p class="formula">${f.debt.lastKey ? `💳 หนี้จ่ายงวดสุดท้ายรอบ <b>${esc(f.debt.lastLabel)}</b>` : '🎉 ไม่มีหนี้ในช่วงแผนนี้'} · ตัวเลขในวงเล็บหลังชื่อ = วันที่ครบกำหนดจ่าย</p>
  </div>`;
}

function openCellEdit(cycle, key) {
  const it = itemOf(key), col = S.data.forecast.cols.find(c => c.key === cycle);
  const x = col.cells[key];
  openModal(`
    <div class="modal-head"><h3>${it.emoji} ${esc(it.name)} · รอบ ${esc(col.label)}</h3><button class="icon-btn" data-action="close-modal">✕</button></div>
    <form class="form" id="cellForm" data-cycle="${cycle}" data-item="${esc(key)}">
      <p class="form-hint">รอบ ${thDate(col.start)} – ${thDate(col.end)} · ยอดปกติ ${money(it.amount)}</p>
      <div class="amount-box"><span>฿</span><input name="amount" inputmode="decimal" value="${x.v}" autofocus></div>
      <div class="form-actions">
        ${x.custom ? '<button type="button" class="btn" data-action="reset-cell">ใช้ยอดปกติ</button>' : ''}
        <button type="submit" class="btn btn-primary">บันทึกเฉพาะรอบนี้</button>
      </div>
    </form>`);
}

/**
 * ฟอร์มเพิ่ม/แก้รายการในแผน
 * opts.group = กลุ่มเริ่มต้น (กดจากการ์ดบิล → 'fixed')
 * opts.bill = เปิดจากการ์ดบิล → มีตัวเลือก "ทุกรอบ / ครั้งเดียวรอบนี้"
 */
function openItemForm(key, opts) {
  opts = opts || {};
  const d = S.data;
  const it = key ? itemOf(key) : { key: '', name: '', emoji: '🧾', group: opts.group || 'variable', amount: '', dueDay: '', active: true, once: '' };
  const viewKey = d.view.info.key;
  const onceAmount = it.once && d.forecast.cols.find(c => c.key === it.once)
    ? d.forecast.cols.find(c => c.key === it.once).cells[it.key].v
    : (it.once && d.view.rows.find(r => r.key === it.key) ? d.view.rows.find(r => r.key === it.key).planned : '');
  const freq = !key && opts.bill ? `
      <label class="field"><span>จ่ายบ่อยแค่ไหน</span></label>
      <div class="seg" id="freqSeg">
        <button type="button" class="on exp" data-action="freq" data-v="every">ทุกรอบ (ประจำ)</button>
        <button type="button" data-action="freq" data-v="once">ครั้งเดียว รอบ ${esc(cycleLabel(viewKey))}</button>
      </div>
      <input type="hidden" name="once" value="">` : '';
  const due = d.view.info;
  openModal(`
    <div class="modal-head"><h3>${key ? '✏️ แก้รายการ' : opts.bill ? '＋ เพิ่มรายการที่ต้องจ่าย' : '＋ เพิ่มรายการในแผน'}</h3><button class="icon-btn" data-action="close-modal">✕</button></div>
    <form class="form" id="itemForm" data-key="${esc(it.key)}" data-once="${esc(it.once || '')}" data-view="${esc(viewKey)}">
      ${freq}
      ${it.once ? `<p class="cycle-hint">🔂 รายการครั้งเดียว เฉพาะรอบ ${esc(cycleLabel(it.once))}</p>` : ''}
      <div class="row" style="grid-template-columns:80px 1fr">
        <label class="field"><span>อีโมจิ</span><input class="input" name="emoji" maxlength="4" value="${esc(it.emoji)}"></label>
        <label class="field"><span>ชื่อ</span><input class="input" name="name" maxlength="40" value="${esc(it.name)}" required autofocus></label>
      </div>
      <label class="field"><span>กลุ่ม</span>
        <select class="input" name="group">${UI_GROUP_ORDER.map(g => `<option value="${g}" ${g === it.group ? 'selected' : ''}>${GROUP_NAMES[g]}</option>`).join('')}</select></label>
      <p class="form-hint">บิล/ออม/หนี้ = มีวันครบกำหนด ระบบจะเตือน · ใช้จ่ายรายวัน = ระบบหารเป็นงบต่อวันให้</p>
      <div class="row">
        <label class="field"><span id="amountLabel">${it.once ? 'ยอดที่ต้องจ่าย' : 'ยอดปกติต่อรอบ'}</span><input class="input" name="amount" inputmode="decimal" placeholder="0" value="${it.once ? onceAmount : it.amount}"></label>
        <label class="field"><span>ครบกำหนดวันที่</span><input class="input" name="dueDay" type="number" min="1" max="31" placeholder="ไม่มี" value="${it.dueDay || ''}"></label>
      </div>
      <p class="form-hint">ใส่แค่ "วันที่" (1–31) ระบบหาให้เองว่าตรงกับวันไหนในรอบ ${esc(thDate(due.start))} – ${esc(thDate(due.end))}</p>
      ${key && !it.once ? `<label class="switch"><span class="small">เปลี่ยนยอดตั้งแต่รอบ ${esc(cycleLabel(d.currentKey))} เป็นต้นไป (รอบก่อนหน้าคงยอดเดิม)</span><input type="checkbox" name="fromNow" checked><span class="knob"></span></label>` : ''}
      <div class="form-actions">
        ${key ? (it.active ? '<button type="button" class="btn btn-danger" data-action="del-item">ลบ</button>' : '<button type="button" class="btn" data-action="restore-item">แสดงอีกครั้ง</button>') : ''}
        <button type="submit" class="btn btn-primary">บันทึก</button>
      </div>
    </form>`);
}

/* ==================== ตั้งค่า ==================== */
function renderSettings() {
  const d = S.data, s = d.settings;
  const pays = d.paydays.map((p, i) => `<div class="${i === 0 ? 'now' : ''}"><small>รอบ ${esc(p.label)}</small><b>${esc(p.text)}</b>
    ${p.shifted ? '<span class="flag">↪ เลื่อนหนีวันหยุด</span>' : p.weekend ? '<span class="flag">⚠ ตรงวันหยุดสุดสัปดาห์</span>' : ''}${p.clamped ? '<span class="flag">เดือนนี้ไม่มีวันที่ ' + esc(s.payDay) + ' → ใช้วันสุดท้าย</span>' : ''}</div>`).join('');
  return `<div class="settings-grid">
    <div class="card">
      <div class="card-title"><h3>💸 วันเงินเข้า</h3></div>
      <form class="form" id="payForm">
        <label class="field"><span>ชื่อเล่น</span><input class="input" name="nickname" maxlength="30" value="${esc(s.nickname)}"></label>
        <div class="row">
          <label class="field"><span>เงินเข้าทุกวันที่</span><input class="input" type="number" min="1" max="31" name="payDay" value="${esc(s.payDay)}"></label>
          <label class="field"><span>เวลาโดยประมาณ</span><input class="input" type="time" name="payTime" value="${esc(s.payTime)}"></label>
        </div>
        <label class="field"><span>ถ้าวันเงินเข้าตรงเสาร์-อาทิตย์/วันหยุด</span>
          <select class="input" name="weekendRule">
            <option value="none" ${s.weekendRule === 'none' ? 'selected' : ''}>เข้าตรงวันเดิมเสมอ</option>
            <option value="before" ${s.weekendRule === 'before' ? 'selected' : ''}>เลื่อนมาวันทำการก่อนหน้า (เข้าเร็วขึ้น)</option>
            <option value="after" ${s.weekendRule === 'after' ? 'selected' : ''}>เลื่อนไปวันทำการถัดไป</option>
          </select></label>
        <label class="field"><span>วันหยุดบริษัท (ใช้เลื่อนวันเงินเข้า)</span>
          <textarea class="input" name="holidays" placeholder="เช่น 2027-04-13 2027-04-14">${esc(s.holidays)}</textarea></label>
        <p class="form-hint">ใส่เป็น ปี ค.ศ.-เดือน-วัน คั่นด้วยเว้นวรรค</p>
        <div class="row">
          <label class="field"><span>แผนเริ่มรอบ</span><input class="input" type="month" name="startCycle" value="${esc(s.startCycle)}"></label>
          <label class="field"><span>แผนล่วงหน้า (เดือน)</span><input class="input" type="number" min="1" max="24" name="forecastMonths" value="${esc(s.forecastMonths)}"></label>
        </div>
        <button class="btn btn-primary" type="submit">บันทึก</button>
      </form>
    </div>
    <div class="card">
      <div class="card-title"><h3>📆 วันเงินเข้า 12 รอบถัดไป</h3></div>
      <p class="formula" style="margin:0 0 10px">ระบบคำนวณให้ตามการตั้งค่า (คิดเดือนที่มี 28/29/30/31 วัน และปีอธิกสุรทินแล้ว)</p>
      <div class="paylist">${pays}</div>
    </div>
    ${syncCard()}
    <div class="card">
      <div class="card-title"><h3>💾 ข้อมูล & สำรอง</h3></div>
      <p class="small">${syncConfig() ? `ข้อมูลทั้งหมด (${d.stats.txCount} รายการ) เก็บใน<b>เครื่องนี้ + Google Sheet ของคุณ</b>` : `ข้อมูลทั้งหมด (${d.stats.txCount} รายการ) เก็บอยู่ใน<b>เบราว์เซอร์ของเครื่องนี้เท่านั้น</b> ไม่ได้ส่งขึ้นเว็บไหนเลย`}</p>
      <p class="small muted">สำรองล่าสุด: ${s.lastBackup ? esc(thDate(s.lastBackup.slice(0, 10), true) + ' ' + s.lastBackup.slice(11, 16)) : 'ยังไม่เคย'} · พื้นที่ถาวร: <span id="persistState">${S.persisted === undefined ? 'กำลังเช็ก…' : S.persisted ? 'เปิดแล้ว ✓' : 'ยังไม่เปิด (ติดตั้งเป็นแอปช่วยได้)'}</span></p>
      <div class="quick">
        <button class="btn btn-primary" data-action="backup">⬇️ สำรองข้อมูล (.json)</button>
        <button class="btn" data-action="import">📂 นำเข้า / ย้ายเครื่อง</button>
      </div>
      <p class="form-hint" style="margin-top:10px">ย้ายไปใช้มือถือ: กดสำรองบนเครื่องนี้ → ส่งไฟล์ให้ตัวเอง (LINE/Drive) → เปิดแอปบนมือถือ → นำเข้า</p>
      <div class="quick" style="margin-top:14px"><button class="btn btn-danger btn-sm" data-action="reset-all">🗑️ ลบข้อมูลทั้งหมดในเครื่องนี้</button></div>
    </div>
    <div class="card">
      <div class="card-title"><h3>📱 ติดตั้งเป็นแอป</h3></div>
      <p class="small">ติดตั้งแล้วเปิดได้แม้ไม่มีเน็ต และข้อมูลไม่โดนเบราว์เซอร์ลบทิ้งง่ายๆ</p>
      <ul class="small" style="margin:0;padding-left:18px;line-height:1.8">
        <li><b>Android/Chrome:</b> ⋮ → ติดตั้งแอป / เพิ่มลงในหน้าจอหลัก</li>
        <li><b>iPhone/Safari:</b> ปุ่มแชร์ → เพิ่มไปยังหน้าจอโฮม (สำคัญ! ถ้าไม่ติดตั้ง Safari อาจลบข้อมูลเมื่อไม่ได้เปิด 7 วัน)</li>
        <li><b>คอม/Chrome, Edge:</b> ไอคอน ⊕ ท้ายช่อง URL</li>
      </ul>
      ${S.installPrompt ? '<div class="quick"><button class="btn btn-primary" data-action="install">📲 ติดตั้งเลย</button></div>' : ''}
      <p class="small muted" style="margin-top:10px">เวลาที่ใช้คำนวณ: ${esc(d.now.today)} ${esc(d.now.time)} (${esc(d.now.tz)})</p>
    </div>
  </div>`;
}

/** การ์ดเชื่อม Google Sheet (ข้อมูลตามไปทุกเครื่อง) */
function syncCard() {
  const cfg = syncConfig();
  if (!cfg) {
    return `<div class="card sync-card">
      <div class="card-title"><h3>☁️ ซิงก์ Google Sheet</h3><span class="pill">ปิดอยู่</span></div>
      <p class="small">เชื่อมแล้วข้อมูลจะเก็บใน Google Sheet ของคุณ และ<b>ตามไปทุกเครื่อง</b>ที่เชื่อมด้วยลิงก์เดียวกัน (มือถือ + คอม)</p>
      <form class="form" id="syncForm" autocomplete="off">
        <label class="field"><span>Web app URL (ลงท้าย /exec)</span><input class="input" name="url" placeholder="https://script.google.com/macros/s/…/exec" inputmode="url"></label>
        <label class="field"><span>รหัสลับ (จาก Execution log)</span><input class="input" name="key" placeholder="วางรหัสลับ"></label>
        <button class="btn btn-primary" type="submit">🔗 เชื่อมต่อ</button>
      </form>
      <p class="form-hint" style="margin-top:8px">ยังไม่มี URL? ดูวิธีตั้งค่า 5 นาทีที่ <a href="https://github.com/MRPUGKung/jarvibe-payday/blob/main/google-sheet/README.md" target="_blank" rel="noopener">คู่มือ Google Sheet ↗</a></p>
    </div>`;
  }
  return `<div class="card sync-card">
    <div class="card-title"><h3>☁️ ซิงก์ Google Sheet</h3><span class="pill st paid">เชื่อมแล้ว</span></div>
    <p class="small" id="syncState">—</p>
    <p class="small muted">รายการรอส่ง: ${readQueue_().length} · จดตอนไม่มีเน็ตได้ จะส่งขึ้นเองเมื่อออนไลน์</p>
    <div class="quick">
      <button class="btn btn-primary btn-sm" data-action="sync-now">🔄 ซิงก์ตอนนี้</button>
      <button class="btn btn-sm" data-action="copy-sync-link">🔗 คัดลอกลิงก์เชื่อมเครื่องอื่น</button>
      <button class="btn btn-ghost btn-sm" data-action="disconnect-sync">ตัดการเชื่อม</button>
    </div>
    <p class="form-hint" style="margin-top:8px">ลิงก์เชื่อมเครื่องอื่นมี "รหัสลับ" อยู่ข้างใน — ส่งให้ตัวเองเท่านั้น ห้ามแชร์</p>
  </div>`;
}

/* ==================== Events ==================== */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action, d = S.data;
  if (!d && a !== 'reload' && a !== 'toggle-theme') return;
  switch (a) {
    case 'go': S.view = el.dataset.view; render(); window.scrollTo(0, 0); break;
    case 'reload': load(S.cycle); break;
    case 'cycle-prev': load(addMonths(S.cycle, -1)); break;
    case 'cycle-next': load(addMonths(S.cycle, 1)); break;
    case 'toggle-theme': toggleTheme(); break;
    case 'close-modal': if (!S.busy) closeModal(); break;
    case 'open-tx': openTxForm({ item: el.dataset.item }); break;
    case 'scan-slip': openTxForm({}); $('#slipInput').click(); break;
    case 'pick-slip': $('#slipInput').click(); break;
    case 'day': openTxForm({ date: el.dataset.date }); break;
    case 'edit-tx': openTxForm({ id: el.dataset.id }); break;
    case 'pick-item': {
      const f = $('#txForm');
      f.item.value = el.dataset.item;
      document.querySelectorAll('#itemSelect .chip').forEach(c => c.classList.toggle('on', c === el));
      break;
    }
    case 'del-tx': {
      const id = $('#txForm').id.value;
      if (confirm('ลบรายการนี้?')) run(() => api('deleteTransaction', id), 'ลบแล้ว');
      break;
    }
    case 'tx-group': S.txGroup = el.dataset.group; render(); break;
    case 'pay-bill': {
      const b = d.view.bills.find(x => x.key === el.dataset.item);
      const today = todayIso();
      const inCycle = today >= d.view.info.start && today <= d.view.info.end;
      openTxForm({ item: b.key, amount: Math.max(0, b.remaining), date: inCycle ? today : (b.dueDate || d.view.info.start), note: 'จ่ายตามแผน' });
      break;
    }
    case 'got-salary': {
      const r = d.view.rows.find(x => x.key === 'SALARY');
      openTxForm({ item: 'SALARY', amount: r ? r.planned : '', date: d.view.info.start, note: 'เงินเดือนเข้า' });
      break;
    }
    case 'edit-cell': openCellEdit(el.dataset.cycle, el.dataset.item); break;
    case 'reset-cell': {
      const f = $('#cellForm');
      run(() => api('savePlanCell', f.dataset.cycle, f.dataset.item, ''), 'กลับไปใช้ยอดปกติแล้ว');
      break;
    }
    case 'edit-item': openItemForm(el.dataset.item); break;
    case 'new-item': openItemForm(''); break;
    case 'new-bill': openItemForm('', { group: 'fixed', bill: true }); break;
    case 'freq': {
      const once = el.dataset.v === 'once';
      document.querySelectorAll('#freqSeg button').forEach(b => b.classList.toggle('on', b === el));
      document.querySelectorAll('#freqSeg button').forEach(b => b.classList.toggle('exp', b === el));
      $('#itemForm').once.value = once ? $('#itemForm').dataset.view : '';
      $('#amountLabel').textContent = once ? 'ยอดที่ต้องจ่าย' : 'ยอดปกติต่อรอบ';
      break;
    }
    case 'del-item': {
      const key = $('#itemForm').dataset.key;
      if (confirm('ลบรายการนี้ออกจากแผน? (ถ้าเคยจดรายการในหมวดนี้ จะซ่อนแทน ข้อมูลเก่าไม่หาย)'))
        run(() => api('deleteItem', key), r => r && r.hidden ? 'ซ่อนแล้ว (มีรายการเก่าใช้อยู่)' : 'ลบแล้ว');
      break;
    }
    case 'restore-item': run(() => api('restoreItem', $('#itemForm').dataset.key), 'แสดงอีกครั้งแล้ว'); break;
    case 'sync-now':
      syncNow().then(ok => { if (ok) { toast('ซิงก์แล้ว ✓', 'ok'); load(S.cycle, true); } else if (SYNC.error) toast(SYNC.error, 'err'); });
      break;
    case 'sync-choice': {
      const fn = S.syncChoice; S.syncChoice = null; closeModal();
      if (fn) fn(el.dataset.v || null);
      break;
    }
    case 'copy-sync-link': {
      const link = syncLink();
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(
        () => toast('คัดลอกแล้ว — ส่งเข้า LINE ตัวเอง แล้วเปิดบนอีกเครื่อง', 'ok'),
        () => prompt('คัดลอกลิงก์นี้ไปเปิดในอีกเครื่อง:', link));
      break;
    }
    case 'disconnect-sync':
      if (confirm('ตัดการเชื่อม Google Sheet ในเครื่องนี้?\nข้อมูลในเครื่องและในชีตยังอยู่ครบ แค่หยุดซิงก์')) { disconnectSync(); render(); toast('ตัดการเชื่อมแล้ว', 'ok'); }
      break;
    case 'backup': downloadBackup(); break;
    case 'import': $('#importInput').click(); break;
    case 'reset-all':
      if (confirm('ลบข้อมูลทั้งหมดในเครื่องนี้? กู้คืนไม่ได้ (ยกเว้นมีไฟล์สำรอง)') && confirm('แน่ใจนะ? กด OK อีกครั้งเพื่อลบจริง'))
        run(() => api('resetAll'), 'ลบแล้ว เริ่มใหม่');
      break;
    case 'dismiss-welcome': run(() => api('saveSettings', { setupDone: true }), null); break;
    case 'install':
      if (S.installPrompt) { S.installPrompt.prompt(); S.installPrompt = null; }
      break;
    case 'dash-range': S.dashRange = +el.dataset.n; render(); break;
    case 'export-xlsx': exportExcel(el); break;
    case 'export-csv': exportCsv(el.dataset.scope); break;
    case 'print-report': printReport(); break;
  }
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, fid = f.getAttribute('id'); // ห้ามใช้ f.id: ฟอร์มมี <input name="id"> ทับชื่อ
  if (fid === 'txForm') submitTx(f);
  else if (fid === 'cellForm') {
    const v = parseMoney(f.amount.value);
    if (isNaN(v) || v < 0) { toast('ใส่ตัวเลข 0 ขึ้นไป', 'warn'); return; }
    run(() => api('savePlanCell', f.dataset.cycle, f.dataset.item, v), 'แก้ยอดรอบนี้แล้ว');
  } else if (fid === 'itemForm') {
    const rec = { key: f.dataset.key, name: f.name.value, emoji: f.emoji.value, group: f.group.value, amount: parseMoney(f.amount.value || 0), dueDay: f.dueDay.value };
    if (!rec.name.trim()) { toast('ตั้งชื่อก่อนนะ', 'warn'); f.name.focus(); return; }
    if (isNaN(rec.amount) || rec.amount < 0) { toast('ยอดต้องเป็นตัวเลข 0 ขึ้นไป', 'warn'); return; }
    const once = (f.once && f.once.value) || f.dataset.once || '';
    if (once && !(rec.amount > 0)) { toast('รายการครั้งเดียวต้องใส่ยอดมากกว่า 0', 'warn'); f.amount.focus(); return; }
    const from = f.fromNow && f.fromNow.checked ? S.data.currentKey : '';
    run(() => api('saveItem', rec, from, once), once ? 'เพิ่มในรอบ ' + cycleLabel(once) + ' แล้ว' : 'บันทึกแล้ว');
  } else if (fid === 'syncForm') {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'กำลังเชื่อม…';
    connectSync(f.url.value, f.key.value).then(choice => {
      if (!choice) { btn.disabled = false; btn.textContent = '🔗 เชื่อมต่อ'; return; }
      toast(choice === 'download' ? 'เชื่อมแล้ว ✓ ดึงข้อมูลจาก Google Sheet มาแล้ว' : 'เชื่อมแล้ว ✓ อัปข้อมูลเครื่องนี้ขึ้น Google Sheet แล้ว', 'ok');
      S.cycle = null; load('', true);
    }).catch(err => { toast(err.message, 'err'); btn.disabled = false; btn.textContent = '🔗 เชื่อมต่อ'; });
  } else if (fid === 'payForm') {
    const o = {};
    ['nickname', 'payDay', 'payTime', 'weekendRule', 'holidays', 'startCycle', 'forecastMonths'].forEach(k => { o[k] = f[k].value; });
    S.cycle = null; // วันเงินเข้าเปลี่ยน → กลับไปรอบปัจจุบัน
    run(() => api('saveSettings', o), 'บันทึกแล้ว ✓', f.querySelector('button[type=submit]'));
  }
});

/* ==================== นำเข้าไฟล์ ==================== */
document.addEventListener('change', async e => {
  if (e.target.id === 'slipInput') {
    const file = e.target.files[0];
    e.target.value = ''; // เลือกรูปเดิมซ้ำได้
    if (file) handleSlip(file);
    return;
  }
  if (e.target.id !== 'importInput') return;
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast('ไฟล์ใหญ่เกินไป', 'err'); return; }
  let obj;
  try { obj = JSON.parse(await file.text()); } catch (err) { toast('อ่านไฟล์ไม่ได้ (ต้องเป็นไฟล์ .json ที่สำรองจากแอปนี้)', 'err'); return; }
  const n = obj && obj.data && Array.isArray(obj.data.Transactions) ? obj.data.Transactions.length : 0;
  const cur = S.data ? S.data.stats.txCount : 0;
  if (!confirm(`นำเข้า "${file.name}" (${n} รายการ)?\nข้อมูลในเครื่องตอนนี้ (${cur} รายการ) จะถูกแทนที่ทั้งหมด`)) return;
  S.cycle = null;
  run(() => api('importBackup', obj), r => `นำเข้าแล้ว ✓ ${r.tx} รายการ, ${r.items} หมวด`);
});

// เปิดแอปไว้ 2 แท็บ → แท็บหนึ่งบันทึก อีกแท็บอัปเดตตาม
window.addEventListener('storage', e => { if (e.key === STORE_KEY && !S.busy) load(S.cycle, true); });
// ปุ่ม "ติดตั้งแอป" (Chrome/Edge/Android)
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installPrompt = e; if (S.view === 'settings') render(); });
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().then(ok => { S.persisted = ok; const el = $('#persistState'); if (el) el.textContent = ok ? 'เปิดแล้ว ✓' : 'ยังไม่เปิด (ติดตั้งเป็นแอปช่วยได้)'; }).catch(() => {});
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

document.addEventListener('input', e => {
  if (e.target.id === 'txSearch') {
    S.txQuery = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const inp = $('#txSearch'); inp.focus(); inp.setSelectionRange(pos, pos);
  }
  if (e.target.name === 'date' && e.target.form && e.target.form.getAttribute('id') === 'txForm') updateCycleHint();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden && !S.busy) closeModal(); });

/* ==================== Theme ==================== */
function getTheme() { try { return localStorage.getItem('payday-theme'); } catch (e) { return null; } }
function applyTheme(t) {
  if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  const dark = t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  $('#themeBtn').textContent = dark ? '☀️' : '🌙';
}
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('payday-theme', next); } catch (e) { /* โหมดส่วนตัว */ }
  applyTheme(next);
  if (S.view === 'dash') render(); // วาดกราฟใหม่ให้สีตรงธีม
}

/* ==================== ลิงก์นำเข้าแผน ====================
   ลิงก์แบบ .../#plan=xxxx  (ส่วนหลัง # ไม่ถูกส่งไปที่เซิร์ฟเวอร์ GitHub เลย
   ข้อมูลอยู่ในลิงก์ที่เราเก็บไว้เองเท่านั้น) เปิดแล้วนำเข้าแผนให้อัตโนมัติ */
function decodePlanHash(hash) {
  const m = /^#plan=([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) throw new Error('bad link');
  const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function handlePlanLink() {
  const hash = location.hash;
  if (!hash.startsWith('#plan=')) return;
  // ลบข้อมูลออกจากแถบที่อยู่ทันที (ไม่ค้างในประวัติ/บุ๊กมาร์ก)
  history.replaceState(null, '', location.pathname + location.search);
  let obj;
  try { obj = decodePlanHash(hash); } catch (e) { toast('ลิงก์แผนเสียหาย คัดลอกลิงก์ให้ครบแล้วลองใหม่', 'err'); return; }
  const n = (obj.data && obj.data.Items || []).filter(i => String(i.active) !== 'false').length;
  if (!confirm(`นำเข้าแผน ${n} รายการ (รายได้ ค่าใช้จ่าย หนี้ วันเงินเข้า) จากลิงก์นี้?\nรายการรับ-จ่ายที่จดไว้แล้วจะไม่หาย`)) return;
  S.cycle = null;
  await run(() => api('importPlan', obj), r => `ใส่แผนแล้ว ✓ ${r.items} รายการ`);
}
/** ลิงก์เชื่อม Google Sheet จากอีกเครื่อง (#sync=...) */
async function handleSyncLink() {
  const hash = location.hash;
  if (!hash.startsWith('#sync=')) return;
  history.replaceState(null, '', location.pathname + location.search);
  let cfg;
  try { cfg = decodeSyncHash(hash); } catch (e) { toast('ลิงก์เชื่อมเสียหาย คัดลอกลิงก์ให้ครบแล้วลองใหม่', 'err'); return; }
  if (!confirm('เชื่อมเครื่องนี้กับ Google Sheet?\nข้อมูลจะซิงก์กับเครื่องอื่นที่เชื่อมไว้')) return;
  try {
    const choice = await connectSync(cfg.url, cfg.key);
    if (choice) { toast('เชื่อม Google Sheet แล้ว ✓', 'ok'); S.cycle = null; await load('', true); }
  } catch (e) { toast(e.message, 'err'); }
}
async function handleLinks() { await handleSyncLink(); await handlePlanLink(); }
// กรณีแอปเปิดอยู่แล้วแล้ววางลิงก์ใหม่ในแท็บเดิม
window.addEventListener('hashchange', () => { if (/^#(plan|sync)=/.test(location.hash)) handleLinks(); });

applyTheme(getTheme());
renderNav();
setSyncStatus(syncConfig() ? (readQueue_().length ? 'pending' : 'ok') : 'off');
load('').then(handleLinks).then(() => syncNow());
