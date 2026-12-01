/**
 * ============================================================
 *  budget.js — คำนวณเงิน: แผน vs ใช้จริง, งบรายวัน, บิลที่ต้องจ่าย, แผนล่วงหน้า
 * ============================================================
 *  Pure functions เหมือน cycle.js (ไม่แตะ Google) → ทดสอบได้ในเบราว์เซอร์
 *
 *  กลุ่มของรายการ (group):
 *   income   รายได้            เช่น เงินเดือน, ยืมป๊า
 *   fixed    บิลประจำ          มี "วันครบกำหนด" → ระบบเตือนว่าใกล้ถึง/เลยกำหนด
 *   variable ใช้จ่ายรายวัน      ค่ากิน ค่าเดินทาง → ระบบหาร "งบต่อวัน" ให้
 *   saving   เงินออม           ออมฉุกเฉิน ออมประจำ (แนะนำให้ออมวันเงินเข้า)
 *   debt     หนี้สิน           ยอดแต่ละเดือนไม่เท่ากันได้ (แก้รายเดือนในหน้าแผน)
 * ============================================================
 */

const GROUPS = {
  income: { name: 'รายได้', sign: 1 },
  fixed: { name: 'บิลประจำ', sign: -1 },
  variable: { name: 'ใช้จ่ายรายวัน', sign: -1 },
  saving: { name: 'เงินออม', sign: -1 },
  debt: { name: 'หนี้สิน', sign: -1 },
};
const GROUP_ORDER = ['income', 'fixed', 'variable', 'saving', 'debt'];

/** ปัดเป็นสตางค์ กันบัคทศนิยม เช่น 0.1 + 0.2 = 0.30000000000000004 */
function round2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function sum_(list, fn) { return round2_(list.reduce(function (s, x) { return s + (Number(fn(x)) || 0); }, 0)); }

/** '1,250.50 บาท' / '฿1250.5' → 1250.5 (ถ้าอ่านไม่ได้ → NaN) */
function parseMoney_(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/[,\s฿]|บาท|THB/gi, '');
  return s === '' ? NaN : Number(s);
}

function normalizeItem_(r) {
  return {
    key: String(r.key),
    name: String(r.name || r.key),
    group: GROUPS[r.group] ? r.group : 'variable',
    emoji: String(r.emoji || '•'),
    amount: round2_(parseMoney_(r.amount) || 0),
    dueDay: parseInt(r.dueDay, 10) >= 1 && parseInt(r.dueDay, 10) <= 31 ? parseInt(r.dueDay, 10) : '',
    sort: Number(r.sort) || 0,
    active: String(r.active) !== 'false',
    once: isYm_(r.once) ? String(r.once) : '',
  };
}

function normalizeTx_(r) {
  return {
    id: String(r.id),
    date: String(r.date),
    time: isTime_(r.time) ? r.time : '00:00',
    item: String(r.item || ''),
    amount: round2_(parseMoney_(r.amount) || 0),
    note: String(r.note || ''),
    slipRef: String(r.slipRef || ''),
    createdAt: String(r.createdAt || ''),
  };
}

/** ยอดตามแผนของรายการในรอบนั้น: ถ้าแก้ยอดเฉพาะเดือนไว้ใช้ยอดนั้น ไม่งั้นใช้ยอดปกติ */
function plannedAmount_(ctx, cycleKey, item) {
  const ov = ctx.plan[cycleKey];
  if (ov && ov[item.key] !== undefined) return ov[item.key];
  return item.active ? item.amount : 0;
}

function itemMap_(ctx) {
  const m = {};
  ctx.items.forEach(function (i) { m[i.key] = i; });
  return m;
}
/** รายการที่ถูกลบหมวดไปแล้ว → นับเป็นรายจ่ายรายวัน "อื่นๆ" (กันตัวเลขหาย) */
function groupOfTx_(t, map) { return map[t.item] ? map[t.item].group : 'variable'; }

/**
 * สรุปรอบเดียว — หัวใจของหน้าหลัก
 * ctx = { cfg, items, plan, tx, today, nowMs }
 */
function buildCycleView_(key, ctx) {
  const info = cycleInfo_(key, ctx.cfg);
  const timing = cycleTiming_(info, ctx.today, ctx.nowMs, ctx.cfg);
  const map = itemMap_(ctx);
  const tx = ctx.tx
    .filter(function (t) { return t.date >= info.start && t.date <= info.end; })
    .sort(function (a, b) { return (b.date + b.time + b.createdAt).localeCompare(a.date + a.time + a.createdAt); });

  // รวมยอดจริงต่อรายการ
  const actual = {}, actualToday = {};
  tx.forEach(function (t) {
    actual[t.item] = round2_((actual[t.item] || 0) + t.amount);
    if (t.date === ctx.today) actualToday[t.item] = round2_((actualToday[t.item] || 0) + t.amount);
  });

  // ทุกรายการที่มีแผน หรือมีการใช้จริงในรอบนี้
  const keys = ctx.items.map(function (i) { return i.key; });
  Object.keys(actual).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });

  const rows = keys.map(function (k) {
    const it = map[k] || { key: k, name: 'หมวดที่ถูกลบ', group: 'variable', emoji: '❓', amount: 0, dueDay: '', active: false };
    const planned = plannedAmount_(ctx, key, it);
    const act = actual[k] || 0;
    const row = {
      key: k, name: it.name, emoji: it.emoji, group: it.group, once: it.once || '', planned: planned, actual: act,
      remaining: round2_(planned - act), today: actualToday[k] || 0, dueDate: null, daysToDue: null, status: '',
    };
    if (it.group !== 'variable' && it.group !== 'income') {
      row.dueDate = dueDateInCycle_(info, it.dueDay);
      row.daysToDue = row.dueDate ? diffDays_(ctx.today, row.dueDate) : null;
      if (planned <= 0 && act <= 0) row.status = 'none';
      else if (act >= planned) row.status = 'paid';
      else if (row.dueDate && row.daysToDue < 0) row.status = 'overdue';
      else if (row.dueDate && row.daysToDue === 0) row.status = 'today';
      else row.status = act > 0 ? 'partial' : 'upcoming';
    }
    return row;
  }).filter(function (r) {
    if (r.planned !== 0 || r.actual !== 0) return true;
    const it = map[r.key];
    return !!(it && it.active && !it.once); // รายการครั้งเดียว: โชว์เฉพาะรอบของมัน
  });

  const by = function (g) { return rows.filter(function (r) { return r.group === g; }); };
  const groups = {};
  GROUP_ORDER.forEach(function (g) {
    const rs = by(g);
    groups[g] = { name: GROUPS[g].name, planned: sum_(rs, function (r) { return r.planned; }), actual: sum_(rs, function (r) { return r.actual; }) };
  });

  // ---------- งบใช้จ่ายรายวัน ----------
  const v = by('variable');
  const vBudget = groups.variable.planned;
  const vSpent = groups.variable.actual;
  const vToday = sum_(v, function (r) { return r.today; });
  const vBefore = round2_(vSpent - vToday);
  const perDayPlan = info.totalDays ? round2_(vBudget / info.totalDays) : 0;
  let allowanceToday = 0;
  if (timing.phase === 'current') allowanceToday = round2_(Math.max(0, vBudget - vBefore) / timing.daysLeft);
  else if (timing.phase === 'future') allowanceToday = perDayPlan;
  const expectedByNow = round2_(perDayPlan * timing.dayIndex);
  const daily = {
    budget: vBudget, spent: vSpent, spentToday: vToday,
    left: round2_(vBudget - vSpent),
    perDayPlan: perDayPlan,
    allowanceToday: allowanceToday,                 // วันนี้ใช้ได้เท่านี้ (คิดจากเงินที่เหลือ ÷ วันที่เหลือ)
    leftToday: round2_(allowanceToday - vToday),    // วันนี้เหลืออีกเท่าไหร่
    expectedByNow: expectedByNow,                   // ถ้าใช้ตามแผนเป๊ะ ป่านนี้ควรใช้ไปเท่านี้
    pace: round2_(vSpent - expectedByNow),          // + = ใช้เร็วกว่าแผน, - = ประหยัดกว่าแผน
    // ถ้าจากนี้ใช้วันละเท่าแผนเดิม จะเหลือ/ขาดเท่าไหร่ตอนสิ้นรอบ
    projectedEnd: timing.phase === 'current' ? round2_(vBudget - vSpent - perDayPlan * Math.max(0, timing.daysLeft - (vToday > 0 ? 1 : 0))) : null,
  };

  // ---------- เงินสด ----------
  const incomeActual = groups.income.actual;
  const incomeAssumed = incomeActual <= 0 && timing.phase !== 'future';
  const incomeBase = incomeActual > 0 ? incomeActual : groups.income.planned;
  const expenseActual = round2_(groups.fixed.actual + groups.variable.actual + groups.saving.actual + groups.debt.actual);
  const expensePlanned = round2_(groups.fixed.planned + groups.variable.planned + groups.saving.planned + groups.debt.planned);
  const commitLeft = sum_(rows.filter(function (r) { return r.status && r.status !== 'none'; }),
    function (r) { return Math.max(0, r.remaining); });
  const balance = round2_(incomeBase - expenseActual);
  const cash = {
    incomeActual: incomeActual, incomePlanned: groups.income.planned, incomeAssumed: incomeAssumed,
    expenseActual: expenseActual, expensePlanned: expensePlanned,
    balance: balance,                                   // เงินที่ควรเหลือในบัญชีตอนนี้
    commitLeft: commitLeft,                             // ต้องกันไว้จ่ายบิล/ออม/หนี้ ที่ยังไม่จ่าย
    variableLeft: Math.max(0, daily.left),
    buffer: round2_(balance - commitLeft - Math.max(0, daily.left)), // เงินเหลือเผื่อจริงๆ หลังทุกอย่างตามแผน
    plannedNet: round2_(groups.income.planned - expensePlanned),
  };

  const bills = rows.filter(function (r) { return r.status && r.status !== 'none'; })
    .sort(function (a, b) {
      const rank = { overdue: 0, today: 1, partial: 2, upcoming: 3, paid: 4 };
      return (rank[a.status] - rank[b.status]) || String(a.dueDate || '9').localeCompare(String(b.dueDate || '9'));
    });

  return {
    info: info, timing: timing, rows: rows, groups: groups, daily: daily, cash: cash, bills: bills,
    transactions: tx, calendar: buildCalendar_(info, tx, rows, map, ctx),
  };
}

/** ปฏิทินของรอบ: ยอดใช้จ่ายรายวัน + วันครบกำหนดบิล + วันเงินเข้า */
function buildCalendar_(info, tx, rows, map, ctx) {
  const days = [];
  for (let i = 0; i < info.totalDays; i++) {
    const iso = addDays_(info.start, i);
    const dayTx = tx.filter(function (t) { return t.date === iso; });
    days.push({
      date: iso, d: parseIso_(iso).d, dow: weekday_(iso),
      out: sum_(dayTx.filter(function (t) { return groupOfTx_(t, map) !== 'income'; }), function (t) { return t.amount; }),
      inc: sum_(dayTx.filter(function (t) { return groupOfTx_(t, map) === 'income'; }), function (t) { return t.amount; }),
      dues: rows.filter(function (r) { return r.dueDate === iso && r.status !== 'none'; }).map(function (r) { return r.emoji; }),
      payday: iso === info.start,
      holiday: !!ctx.cfg.holidays[iso],
      today: iso === ctx.today,
    });
  }
  return days;
}

/** ตารางแผนล่วงหน้า (เหมือนชีต Excel ที่ทำไว้) + ยอดจริงของรอบที่ผ่านมาแล้ว */
function buildForecast_(ctx, startKey, months, currentKey) {
  months = Math.min(24, Math.max(1, parseInt(months, 10) || 6));
  const cycles = [];
  for (let i = 0; i < months; i++) cycles.push(addMonths_(startKey, i));
  const map = itemMap_(ctx);
  const hasOverride = function (it) { return cycles.some(function (c) { return ctx.plan[c] && ctx.plan[c][it.key] !== undefined; }); };
  // รายการครั้งเดียวโชว์ในตารางเฉพาะเมื่อรอบของมันอยู่ในช่วงแผน (ตารางจะได้ไม่รก)
  const items = ctx.items.filter(function (it) { return it.once ? hasOverride(it) : (it.active || hasOverride(it)); });

  let cum = 0;
  const cols = cycles.map(function (c) {
    const info = cycleInfo_(c, ctx.cfg);
    const cell = {};
    items.forEach(function (it) {
      cell[it.key] = { v: plannedAmount_(ctx, c, it), custom: !!(ctx.plan[c] && ctx.plan[c][it.key] !== undefined) };
    });
    const income = sum_(items.filter(function (it) { return it.group === 'income'; }), function (it) { return cell[it.key].v; });
    const expense = sum_(items.filter(function (it) { return it.group !== 'income'; }), function (it) { return cell[it.key].v; });
    const net = round2_(income - expense);
    cum = round2_(cum + net);
    const col = { key: c, label: info.label, start: info.start, end: info.end, cells: cell, income: income, expense: expense, net: net, cumulative: cum };
    if (c <= currentKey) {
      const tx = ctx.tx.filter(function (t) { return t.date >= info.start && t.date <= info.end; });
      col.actualIncome = sum_(tx.filter(function (t) { return groupOfTx_(t, map) === 'income'; }), function (t) { return t.amount; });
      col.actualExpense = sum_(tx.filter(function (t) { return groupOfTx_(t, map) !== 'income'; }), function (t) { return t.amount; });
    }
    return col;
  });

  const totals = { income: sum_(cols, function (c) { return c.income; }), expense: sum_(cols, function (c) { return c.expense; }) };
  totals.net = round2_(totals.income - totals.expense);
  const rowTotals = {};
  items.forEach(function (it) { rowTotals[it.key] = sum_(cols, function (c) { return c.cells[it.key].v; }); });

  // ปลดหนี้เมื่อไหร่: รอบสุดท้ายที่ยังมีหนี้ในแผน
  const debtKeys = items.filter(function (it) { return it.group === 'debt'; }).map(function (it) { return it.key; });
  let lastDebt = null;
  cols.forEach(function (c) { if (debtKeys.some(function (k) { return c.cells[k].v > 0; })) lastDebt = c; });
  // หนี้ที่เหลือ = แผนตั้งแต่รอบนี้ไป − ส่วนที่จ่ายไปแล้วในรอบนี้
  const curInfo = cycleInfo_(currentKey, ctx.cfg);
  const debtLeftFromNow = sum_(cols.filter(function (c) { return c.key >= currentKey; }), function (c) {
    return sum_(debtKeys, function (k) {
      if (c.key !== currentKey) return c.cells[k].v;
      const paid = sum_(ctx.tx.filter(function (t) { return t.item === k && t.date >= curInfo.start && t.date <= curInfo.end; }), function (t) { return t.amount; });
      return Math.max(0, c.cells[k].v - paid);
    });
  });

  return {
    items: items.map(function (it) { return { key: it.key, name: it.name, emoji: it.emoji, group: it.group, amount: it.amount, dueDay: it.dueDay, active: it.active, once: it.once }; }),
    cols: cols, totals: totals, rowTotals: rowTotals,
    debt: { lastKey: lastDebt ? lastDebt.key : null, lastLabel: lastDebt ? lastDebt.label : null, leftFromNow: debtLeftFromNow, freeAfterForecast: !lastDebt || lastDebt !== cols[cols.length - 1] },
  };
}

/** เงินออมสะสมทั้งหมด (จากรายการที่จดว่าโอนเข้าออมแล้ว) */
function buildSavings_(ctx) {
  return ctx.items.filter(function (it) { return it.group === 'saving'; }).map(function (it) {
    return { key: it.key, name: it.name, emoji: it.emoji, total: sum_(ctx.tx.filter(function (t) { return t.item === it.key; }), function (t) { return t.amount; }) };
  });
}

/** กฎแจ้งเตือน (ใช้ทั้งหน้าเว็บและอีเมล) */
function buildAlerts_(view) {
  const out = [];
  const t = view.timing, d = view.daily, c = view.cash;
  if (t.phase !== 'current') return out;
  if (t.salaryPendingToday) out.push({ level: 'good', icon: '💸', text: 'วันนี้เงินเดือนเข้า! อย่าลืมแบ่งไปออมก่อนใช้นะ' });
  else if (t.daysToPayday === 1) out.push({ level: 'good', icon: '⏰', text: 'พรุ่งนี้เงินเดือนเข้าแล้ว อดทนอีกนิด!' });

  view.bills.forEach(function (b) {
    if (b.status === 'overdue') out.push({ level: 'danger', icon: '🚨', text: b.name + ' เลยกำหนดมา ' + (-b.daysToDue) + ' วัน (ค้าง ' + fmtMoney_(b.remaining) + ' บาท)' });
    else if (b.status === 'today') out.push({ level: 'warn', icon: '📌', text: 'วันนี้ครบกำหนดจ่าย ' + b.name + ' ' + fmtMoney_(b.remaining) + ' บาท' });
    else if ((b.status === 'upcoming' || b.status === 'partial') && b.daysToDue !== null && b.daysToDue <= 3) {
      out.push({ level: 'info', icon: '🗓️', text: b.name + ' ครบกำหนดอีก ' + b.daysToDue + ' วัน (' + thDate_(b.dueDate, true) + ')' });
    }
  });

  if (d.budget > 0 && d.spent > d.budget) out.push({ level: 'danger', icon: '🔥', text: 'ค่าใช้จ่ายรายวันเกินงบทั้งรอบแล้ว ' + fmtMoney_(d.spent - d.budget) + ' บาท' });
  else if (d.leftToday < 0) out.push({ level: 'warn', icon: '⚠️', text: 'วันนี้ใช้เกินงบรายวันไป ' + fmtMoney_(-d.leftToday) + ' บาท พรุ่งนี้งบจะลดลงนะ' });
  else if (d.budget > 0 && d.pace > d.budget * 0.1) out.push({ level: 'warn', icon: '🏃', text: 'ใช้เร็วกว่าแผน ' + fmtMoney_(d.pace) + ' บาท ลองชะลอหน่อย' });

  if (c.buffer < 0) out.push({ level: 'danger', icon: '🧯', text: 'ถ้าใช้ตามแผนต่อ สิ้นรอบเงินจะขาด ' + fmtMoney_(-c.buffer) + ' บาท' });
  return out;
}

function fmtMoney_(n) {
  n = round2_(n);
  const neg = n < 0;
  const parts = Math.abs(n).toFixed(2).split('.');
  const s = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts[1] === '00' ? '' : '.' + parts[1]);
  return (neg ? '-' : '') + s;
}
