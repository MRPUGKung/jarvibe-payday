/* ============================================================
   store.js — ชั้นข้อมูล + API ของแอป (แทน Google Apps Script)
   ------------------------------------------------------------
   ข้อมูลทั้งหมดเก็บใน "เบราว์เซอร์ของเครื่องนี้" (localStorage)
   ไม่มีการส่งข้อมูลการเงินออกไปที่เซิร์ฟเวอร์ใดๆ เลย
   → เว็บโฮสต์ฟรี (GitHub Pages) เก็บแค่ตัวโปรแกรม ไม่เห็นข้อมูลเรา

   ข้อควรรู้:
   • ข้อมูลอยู่แยกกันในแต่ละเครื่อง/เบราว์เซอร์ → ย้ายเครื่องใช้ "สำรองข้อมูล" แล้วนำเข้า
   • ล้างข้อมูลเบราว์เซอร์ = ข้อมูลหาย → แอปจะเตือนให้สำรองทุก 14 วัน
   ============================================================ */

const STORE_KEY = 'jarvibe-payday-v1';
const BACKUP_APP = 'jarvibe-payday';
const APP_TZ = 'Asia/Bangkok';

/** โครงสร้างตาราง (เหมือนชีตเดิม) */
const DB = {
  TX: { name: 'Transactions', headers: ['id', 'date', 'time', 'item', 'amount', 'note', 'slipRef', 'createdAt'] },
  ITEMS: { name: 'Items', headers: ['key', 'name', 'group', 'emoji', 'amount', 'dueDay', 'sort', 'active', 'once'] },
  PLAN: { name: 'Plan', headers: ['id', 'cycle', 'item', 'amount'] },
  SET: { name: 'Settings', headers: ['key', 'value'] },
};

/* ---------------- เก็บ/โหลด ---------------- */

let DATA = null;

function readStore_() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && typeof d === 'object' ? d : null;
  } catch (e) { return null; }
}
function persist_() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(DATA)); }
  catch (e) { throw new Error('บันทึกไม่ได้ — เบราว์เซอร์ไม่ให้เก็บข้อมูล (โหมดไม่ระบุตัวตน หรือพื้นที่เต็ม)'); }
}
/** อ่านข้อมูลล่าสุดทุกครั้งก่อนทำงาน (กันเปิด 2 แท็บแล้วเขียนทับกัน) */
function fresh_() {
  DATA = readStore_() || {};
  [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(function (d) { if (!Array.isArray(DATA[d.name])) DATA[d.name] = []; });
}
function rows_(def) { return DATA[def.name]; }

function nowParts_() {
  const d = new Date();
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  const today = p.year + '-' + p.month + '-' + p.day;
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return {
    ms: d.getTime(), today: today, time: p.hour + ':' + p.minute,
    stamp: today + 'T' + p.hour + ':' + p.minute + ':' + p.second,
    offsetMin: Math.round((local - Math.floor(d.getTime() / 1000) * 1000) / 60000), tz: APP_TZ,
  };
}

/* ---------------- บันทึกการแก้ไขไว้ส่งขึ้น Google Sheet (ถ้าเชื่อมไว้) ----------------
   ทุกการแก้ไขถูกเก็บเป็น "op" ในคิว → sync.js ส่งขึ้นชีตเป็นชุด
   put = เพิ่ม/แก้แถว, del = ลบแถว, replace = แทนทั้งตาราง */
const SYNC_KEY_STORE = 'jarvibe-payday-sync';
const QUEUE_KEY = 'jarvibe-payday-queue';
function syncEnabled_() { try { return !!localStorage.getItem(SYNC_KEY_STORE); } catch (e) { return false; } }
function readQueue_() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || []; } catch (e) { return []; } }
function writeQueue_(q) { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch (e) { /* ignore */ } }
function logOp_(op) {
  if (!syncEnabled_()) return;
  const q = readQueue_();
  q.push(op);
  writeQueue_(q);
}
/** ใช้ op กับข้อมูลในเครื่อง (กติกาเดียวกับฝั่ง Google Sheet) — ไม่บันทึกลงคิว */
function applyOpsLocal_(data, ops) {
  const defs = {};
  [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(function (d) { defs[d.name] = d; });
  ops.forEach(function (o) {
    const def = o && defs[o.t];
    if (!def) return;
    const k = def.headers[0], list = data[o.t] = data[o.t] || [];
    if (o.op === 'put' && o.row) {
      const i = list.findIndex(function (r) { return String(r[k]) === String(o.row[k]); });
      if (i >= 0) list[i] = Object.assign({}, o.row); else list.push(Object.assign({}, o.row));
    } else if (o.op === 'del') {
      const j = list.findIndex(function (r) { return String(r[k]) === String(o.key); });
      if (j >= 0) list.splice(j, 1);
    } else if (o.op === 'replace' && Array.isArray(o.rows)) {
      data[o.t] = o.rows.map(function (r) { return Object.assign({}, r); });
    }
  });
  return data;
}

/* ---------------- CRUD (ชื่อเดียวกับ Database.gs เดิม) ---------------- */

function clean_(o) {
  const c = {};
  Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_') c[k] = o[k]; });
  return c;
}
function readAll_(def) { return rows_(def).map(function (r) { return Object.assign({}, r); }); }
function insert_(def, obj) {
  const r = {};
  def.headers.forEach(function (h) { r[h] = obj[h] === undefined || obj[h] === null ? '' : obj[h]; });
  rows_(def).push(r); persist_();
  logOp_({ t: def.name, op: 'put', row: clean_(r) });
  return clean_(r);
}
function update_(def, obj) {
  const key = def.headers[0];
  const r = rows_(def).find(function (x) { return String(x[key]) === String(obj[key]); });
  if (!r) throw new Error('ไม่พบข้อมูลที่จะแก้ไข (อาจถูกลบไปแล้ว ลองรีเฟรชหน้า)');
  def.headers.forEach(function (h) { if (h in obj) r[h] = obj[h] === undefined || obj[h] === null ? '' : obj[h]; });
  persist_();
  logOp_({ t: def.name, op: 'put', row: clean_(r) });
  return clean_(r);
}
function upsert_(def, obj) {
  const key = def.headers[0];
  return rows_(def).some(function (x) { return String(x[key]) === String(obj[key]); }) ? update_(def, obj) : insert_(def, obj);
}
function remove_(def, keyValue) {
  const key = def.headers[0], list = rows_(def);
  const i = list.findIndex(function (x) { return String(x[key]) === String(keyValue); });
  if (i < 0) return false;
  list.splice(i, 1); persist_();
  logOp_({ t: def.name, op: 'del', key: String(keyValue) });
  return true;
}
function removeWhere_(def, fn) {
  const list = rows_(def), keep = list.filter(function (r) { return !fn(r); });
  const k = def.headers[0];
  list.filter(fn).forEach(function (r) { logOp_({ t: def.name, op: 'del', key: String(r[k]) }); });
  DATA[def.name] = keep; persist_();
  return list.length - keep.length;
}
/** แทนทั้งตาราง (ใช้ตอนนำเข้า) */
function replaceTable_(def, rows) {
  DATA[def.name] = rows; persist_();
  logOp_({ t: def.name, op: 'replace', rows: rows });
}
function getSettings_() {
  const out = {};
  rows_(DB.SET).forEach(function (r) { out[r.key] = String(r.value); });
  return out;
}
function setSettings_(obj) {
  Object.keys(obj).forEach(function (k) {
    upsert_(DB.SET, { key: k, value: obj[k] === undefined || obj[k] === null ? '' : String(obj[k]) });
  });
}
function newId_() {
  const a = new Uint8Array(6);
  (window.crypto || window.msCrypto).getRandomValues(a);
  return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
}

/* ============================================================
   ค่าเริ่มต้น — ชื่อรายการตามตารางเดิม แต่ "ยอดเงินเป็น 0"
   (โค้ดนี้อยู่บน GitHub แบบสาธารณะ จึงไม่ใส่ตัวเลขการเงินจริงไว้)
   ตัวเลขจริงอยู่ในไฟล์ private/my-plan.json → กด "นำเข้า" ในแอป
   ============================================================ */
const DEFAULT_ITEMS = [
  { key: 'SALARY', name: 'เงินเดือน', group: 'income', emoji: '💼', amount: 0, dueDay: '' },
  { key: 'DAD', name: 'ยืมป๊า', group: 'income', emoji: '👨', amount: 0, dueDay: '' },
  { key: 'OTHER_IN', name: 'รายได้อื่นๆ', group: 'income', emoji: '🪙', amount: 0, dueDay: '' },
  { key: 'RENT', name: 'ค่าเช่าห้อง', group: 'fixed', emoji: '🏠', amount: 0, dueDay: 1 },
  { key: 'ELEC', name: 'ค่าไฟฟ้า', group: 'fixed', emoji: '⚡', amount: 0, dueDay: 5 },
  { key: 'WATER', name: 'ค่าน้ำ', group: 'fixed', emoji: '💧', amount: 0, dueDay: 5 },
  { key: 'PHONE', name: 'ค่าโทรศัพท์', group: 'fixed', emoji: '📱', amount: 0, dueDay: 10 },
  { key: 'NET', name: 'Internet', group: 'fixed', emoji: '🌐', amount: 0, dueDay: 10 },
  { key: 'STREAM', name: 'Netflix + Youtube', group: 'fixed', emoji: '📺', amount: 0, dueDay: 15 },
  { key: 'TRAVEL', name: 'ค่าเดินทาง', group: 'variable', emoji: '🛵', amount: 0, dueDay: '' },
  { key: 'FOOD', name: 'ค่ากิน', group: 'variable', emoji: '🍜', amount: 0, dueDay: '' },
  { key: 'PERSONAL', name: 'เสื้อผ้า ใช้ส่วนตัว', group: 'variable', emoji: '👕', amount: 0, dueDay: '' },
  { key: 'FUN', name: 'นันทนาการ', group: 'variable', emoji: '🎮', amount: 0, dueDay: '' },
  { key: 'OTHER', name: 'อื่นๆ (นอกแผน)', group: 'variable', emoji: '🧾', amount: 0, dueDay: '' },
  { key: 'SAVE_EMG', name: 'ออมฉุกเฉิน', group: 'saving', emoji: '🛟', amount: 0, dueDay: 25 },
  { key: 'SAVE_REG', name: 'ออมประจำ', group: 'saving', emoji: '🐷', amount: 0, dueDay: 25 },
  { key: 'DEBT', name: 'หนี้สิน', group: 'debt', emoji: '💳', amount: 0, dueDay: '' },
];
const DEFAULT_PLAN = [];
const DEFAULT_SETTINGS = {
  nickname: '', payDay: '25', payTime: '00:00', weekendRule: 'none', holidays: '',
  startCycle: '', forecastMonths: '6', lastBackup: '', setupDone: 'false',
};

function setup() {
  if (readAll_(DB.ITEMS).length === 0) {
    DEFAULT_ITEMS.forEach(function (it, i) { insert_(DB.ITEMS, Object.assign({ sort: i + 1, active: 'true', once: '' }, it)); });
    DEFAULT_PLAN.forEach(function (p) { insert_(DB.PLAN, { id: p[0] + '|' + p[1], cycle: p[0], item: p[1], amount: p[2] }); });
  }
  const s = getSettings_();
  const missing = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { if (!(k in s)) missing[k] = DEFAULT_SETTINGS[k]; });
  if (!s.startCycle) missing.startCycle = cycleKeyOf_(nowParts_().today, normalizeConfig_(Object.assign({}, DEFAULT_SETTINGS, s), 420));
  if (Object.keys(missing).length) setSettings_(missing);
}
function dbReady_() {
  fresh_();
  if (!rows_(DB.ITEMS).length || !rows_(DB.SET).length) setup();
}

/* ============================================================
   API (ชื่อเดียวกับ Code.gs เดิม)
   ============================================================ */

function loadContext_(now) {
  const settings = Object.assign({}, DEFAULT_SETTINGS, getSettings_());
  const cfg = normalizeConfig_(settings, now.offsetMin);
  const items = readAll_(DB.ITEMS).map(normalizeItem_)
    .sort(function (a, b) { return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.sort - b.sort; });
  const plan = {};
  readAll_(DB.PLAN).forEach(function (r) {
    const v = parseMoney_(r.amount);
    if (!isYm_(r.cycle) || isNaN(v)) return;
    plan[r.cycle] = plan[r.cycle] || {};
    plan[r.cycle][r.item] = round2_(v);
  });
  const tx = readAll_(DB.TX).map(normalizeTx_).filter(function (t) { return isIso_(t.date) && t.amount > 0; });
  return { settings: settings, cfg: cfg, items: items, plan: plan, tx: tx, today: now.today, nowMs: now.ms };
}

/** สรุปย้อนหลัง n รอบ (ใช้ในแดชบอร์ด) */
function buildHistory_(ctx, endKey, n) {
  const out = [];
  // ไม่ย้อนไปก่อนรอบเริ่มต้นของแผน (กราฟจะได้ไม่มีแท่งว่างๆ)
  const startKey = isYm_(ctx.settings.startCycle) && ctx.settings.startCycle <= endKey ? ctx.settings.startCycle : endKey;
  for (let i = n - 1; i >= 0; i--) {
    const k = addMonths_(endKey, -i);
    if (k < startKey) continue;
    const v = buildCycleView_(k, ctx);
    out.push({
      key: v.info.key, label: v.info.label, phase: v.timing.phase,
      income: v.groups.income.actual, incomePlanned: v.groups.income.planned,
      expense: v.cash.expenseActual, expensePlanned: v.cash.expensePlanned,
      fixed: v.groups.fixed.actual, variable: v.groups.variable.actual, saving: v.groups.saving.actual, debt: v.groups.debt.actual,
      count: v.transactions.length,
    });
  }
  return out;
}

function getAppData(cycleKey) {
  dbReady_();
  const now = nowParts_();
  const ctx = loadContext_(now);
  const currentKey = cycleKeyOf_(now.today, ctx.cfg);
  const key = isYm_(cycleKey) ? cycleKey : currentKey;
  const view = buildCycleView_(key, ctx);
  const current = key === currentKey ? view : buildCycleView_(currentKey, ctx);
  const startKey = isYm_(ctx.settings.startCycle) ? ctx.settings.startCycle : currentKey;
  return {
    now: { ms: now.ms, today: now.today, time: now.time, offsetMin: now.offsetMin, tz: now.tz },
    settings: ctx.settings,
    payTime: ctx.cfg.payTime,
    items: ctx.items,
    currentKey: currentKey,
    view: view,
    countdown: { paydayAtMs: current.timing.paydayAtMs, startAtMs: current.timing.startAtMs, nextPayday: current.info.nextPayday, cycleEnd: current.info.end },
    alerts: buildAlerts_(current),
    forecast: buildForecast_(ctx, startKey, ctx.settings.forecastMonths, currentKey),
    paydays: upcomingPaydays_(currentKey, 12, ctx.cfg),
    savings: buildSavings_(ctx),
    history: buildHistory_(ctx, key, 6),
    stats: { txCount: ctx.tx.length, firstDate: ctx.tx.reduce(function (m, t) { return !m || t.date < m ? t.date : m; }, '') },
  };
}

/** ข้อมูลทุกรายการ (ใช้ทำรายงาน CSV แบบทั้งหมด) */
function getAllTransactions() {
  dbReady_();
  const ctx = loadContext_(nowParts_());
  const map = {};
  ctx.items.forEach(function (i) { map[i.key] = i; });
  return ctx.tx.sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); }).map(function (t) {
    const it = map[t.item] || { name: 'หมวดที่ถูกลบ', group: 'variable' };
    return Object.assign({}, t, { itemName: it.name, group: it.group, cycle: cycleKeyOf_(t.date, ctx.cfg) });
  });
}

function saveTransaction(t) {
  t = t || {};
  dbReady_();
  const amount = round2_(parseMoney_(t.amount));
  if (!(amount > 0)) throw new Error('จำนวนเงินต้องมากกว่า 0');
  if (amount > 10000000) throw new Error('ยอดเงินเยอะผิดปกติ ลองเช็กอีกทีนะ');
  if (!isIso_(t.date)) throw new Error('วันที่ไม่ถูกต้อง');
  const now = nowParts_();
  if (diffDays_(now.today, t.date) > 366) throw new Error('วันที่ล่วงหน้าเกิน 1 ปี น่าจะพิมพ์ปีผิด (ใช้ ค.ศ. นะ)');
  if (!readAll_(DB.ITEMS).some(function (i) { return String(i.key) === String(t.item); })) throw new Error('ไม่พบหมวดนี้ ลองรีเฟรชหน้า');
  const rec = {
    id: t.id || newId_(), date: t.date, time: isTime_(t.time) ? t.time : now.time,
    item: String(t.item), amount: amount, note: String(t.note || '').trim().slice(0, 200),
  };
  if (t.id) return update_(DB.TX, rec);
  // สลิปเดิมห้ามบันทึกซ้ำ (เช็กจากเลขอ้างอิงใน QR)
  const ref = String(t.slipRef || '').trim().slice(0, 64);
  if (ref) {
    const dup = findSlip(ref);
    if (dup) throw new Error('สลิปนี้บันทึกไปแล้วเมื่อ ' + thDate_(dup.date, true) + ' 👀');
    rec.slipRef = ref;
  }
  rec.createdAt = now.stamp;
  return insert_(DB.TX, rec);
}

/** หารายการที่มาจากสลิปเลขอ้างอิงนี้ (ทุกรอบ ทุกเครื่องที่ซิงก์แล้ว) */
function findSlip(ref) {
  dbReady_();
  ref = String(ref || '').trim();
  if (!ref) return null;
  const t = rows_(DB.TX).find(function (x) { return String(x.slipRef || '') === ref; });
  return t ? { id: t.id, date: t.date, amount: t.amount } : null;
}

function deleteTransaction(id) { dbReady_(); return remove_(DB.TX, id); }

function savePlanCell(cycle, item, amount) {
  dbReady_();
  if (!isYm_(cycle)) throw new Error('รอบไม่ถูกต้อง');
  const id = cycle + '|' + item;
  if (amount === '' || amount === null || amount === undefined) { remove_(DB.PLAN, id); return null; }
  const v = round2_(parseMoney_(amount));
  if (isNaN(v) || v < 0) throw new Error('ยอดต้องเป็นตัวเลข 0 ขึ้นไป');
  return upsert_(DB.PLAN, { id: id, cycle: cycle, item: item, amount: v });
}

/** เพิ่ม/แก้หมวด — applyFrom: ใช้ยอดใหม่ตั้งแต่รอบนี้ไป, onceCycle: จ่ายครั้งเดียวเฉพาะรอบนั้น */
function saveItem(it, applyFrom, onceCycle) {
  it = it || {};
  dbReady_();
  const name = String(it.name || '').trim().slice(0, 40);
  if (!name) throw new Error('ตั้งชื่อหมวดก่อนนะ');
  if (!GROUPS[it.group]) throw new Error('กลุ่มไม่ถูกต้อง');
  const amount = round2_(parseMoney_(it.amount === '' ? 0 : it.amount));
  if (isNaN(amount) || amount < 0) throw new Error('ยอดต้องเป็นตัวเลข 0 ขึ้นไป');
  const due = it.dueDay === '' || it.dueDay === null || it.dueDay === undefined ? '' : parseInt(it.dueDay, 10);
  if (due !== '' && !(due >= 1 && due <= 31)) throw new Error('วันครบกำหนดต้องเป็น 1–31');
  const all = readAll_(DB.ITEMS);
  const rec = { name: name, group: it.group, emoji: String(it.emoji || '•').slice(0, 4), amount: amount, dueDay: due, active: 'true' };
  const nextSort = function () { return all.reduce(function (m, r) { return Math.max(m, Number(r.sort) || 0); }, 0) + 1; };

  const existing = it.key ? all.find(function (r) { return String(r.key) === String(it.key); }) : null;
  if (it.key && !existing) throw new Error('ไม่พบหมวดนี้');
  const once = existing ? (isYm_(existing.once) ? String(existing.once) : '') : (isYm_(onceCycle) ? onceCycle : '');
  if (once) {
    if (!(amount > 0)) throw new Error('รายการครั้งเดียวต้องใส่ยอดมากกว่า 0');
    rec.amount = 0; rec.once = once;
    rec.key = existing ? existing.key : 'I' + newId_();
    if (!existing) rec.sort = nextSort();
    const saved = existing ? update_(DB.ITEMS, rec) : insert_(DB.ITEMS, rec);
    upsert_(DB.PLAN, { id: once + '|' + rec.key, cycle: once, item: rec.key, amount: amount });
    return saved;
  }
  if (existing) {
    const oldAmount = round2_(parseMoney_(existing.amount) || 0);
    if (isYm_(applyFrom) && oldAmount !== amount) {
      const plan = readAll_(DB.PLAN);
      const startKey = getSettings_().startCycle;
      if (isYm_(startKey)) {
        for (let c = startKey; c < applyFrom; c = addMonths_(c, 1)) {
          const id = c + '|' + it.key;
          if (!plan.some(function (p) { return p.id === id; })) insert_(DB.PLAN, { id: id, cycle: c, item: it.key, amount: oldAmount });
        }
      }
    }
    rec.key = it.key;
    return update_(DB.ITEMS, rec);
  }
  rec.key = 'I' + newId_();
  rec.sort = nextSort();
  return insert_(DB.ITEMS, rec);
}

function deleteItem(key) {
  dbReady_();
  const used = readAll_(DB.TX).some(function (t) { return String(t.item) === String(key); });
  if (used) { update_(DB.ITEMS, { key: key, active: 'false' }); return { hidden: true }; }
  removeWhere_(DB.PLAN, function (p) { return String(p.item) === String(key); });
  remove_(DB.ITEMS, key);
  return { deleted: true };
}
function restoreItem(key) { dbReady_(); return update_(DB.ITEMS, { key: key, active: 'true' }); }

function saveSettings(obj) {
  obj = obj || {};
  dbReady_();
  const c = {};
  if ('nickname' in obj) c.nickname = String(obj.nickname || '').trim().slice(0, 30);
  if ('payDay' in obj) {
    const d = parseInt(obj.payDay, 10);
    if (!(d >= 1 && d <= 31)) throw new Error('วันเงินเข้าต้องเป็น 1–31');
    c.payDay = String(d);
  }
  if ('payTime' in obj) {
    if (!isTime_(obj.payTime)) throw new Error('เวลาเงินเข้าต้องเป็นรูปแบบ 00:00–23:59');
    c.payTime = obj.payTime;
  }
  if ('weekendRule' in obj) {
    if (['none', 'before', 'after'].indexOf(obj.weekendRule) < 0) throw new Error('ตัวเลือกวันหยุดไม่ถูกต้อง');
    c.weekendRule = obj.weekendRule;
  }
  if ('holidays' in obj) {
    const list = String(obj.holidays || '').split(/[\s,;]+/).filter(String);
    const bad = list.filter(function (h) { return !isIso_(h); });
    if (bad.length) throw new Error('วันหยุดต้องเป็นรูปแบบ 2027-04-13 (ผิดที่: ' + bad.slice(0, 3).join(', ') + ')');
    c.holidays = list.sort().filter(function (h, i, a) { return a.indexOf(h) === i; }).join(' ');
  }
  if ('startCycle' in obj) {
    if (!isYm_(obj.startCycle)) throw new Error('รอบเริ่มต้นไม่ถูกต้อง');
    c.startCycle = obj.startCycle;
  }
  if ('forecastMonths' in obj) {
    const n = parseInt(obj.forecastMonths, 10);
    if (!(n >= 1 && n <= 24)) throw new Error('จำนวนเดือนล่วงหน้าต้องเป็น 1–24');
    c.forecastMonths = String(n);
  }
  if ('setupDone' in obj) c.setupDone = obj.setupDone ? 'true' : 'false';
  setSettings_(c);
  return getSettings_();
}

/* ---------------- สำรอง / นำเข้า ---------------- */

function exportBackup() {
  dbReady_();
  const now = nowParts_();
  setSettings_({ lastBackup: now.stamp });
  return { app: BACKUP_APP, version: 1, exportedAt: now.stamp, data: JSON.parse(JSON.stringify(DATA)) };
}

/** นำเข้าไฟล์สำรอง: แทนที่ข้อมูลทั้งหมด (ตรวจโครงสร้างก่อน ไม่ผ่าน = ไม่แตะของเดิม) */
function importBackup(obj) {
  if (!obj || obj.app !== BACKUP_APP || !obj.data) throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรองของ JarVibe Payday');
  const d = obj.data, next = {};
  [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(function (def) {
    const list = d[def.name];
    if (list !== undefined && !Array.isArray(list)) throw new Error('ไฟล์เสีย: ' + def.name + ' ไม่ใช่รายการ');
    next[def.name] = (list || []).filter(function (r) { return r && r[def.headers[0]] !== undefined && r[def.headers[0]] !== ''; })
      .map(function (r) { const o = {}; def.headers.forEach(function (h) { o[h] = r[h] === undefined || r[h] === null ? '' : r[h]; }); return o; });
  });
  if (!next.Items.length) throw new Error('ไฟล์นี้ไม่มีรายการในแผนเลย');
  const bad = next.Transactions.filter(function (t) { return !isIso_(t.date) || !(parseMoney_(t.amount) > 0); });
  if (bad.length) throw new Error('ไฟล์มีรายการที่วันที่/ยอดผิด ' + bad.length + ' รายการ');
  DATA = next;
  persist_();
  [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(function (def) { logOp_({ t: def.name, op: 'replace', rows: next[def.name] }); });
  dbReady_();
  setSettings_({ setupDone: 'true' });
  return { tx: next.Transactions.length, items: next.Items.length };
}

/** นำเข้า "แผน" อย่างเดียว (หมวด + ยอดเฉพาะรอบ + ตั้งค่า) — รายการที่จดไว้แล้วไม่หาย */
function importPlan(obj) {
  if (!obj || obj.app !== BACKUP_APP || !obj.data || !Array.isArray(obj.data.Items)) throw new Error('ลิงก์แผนไม่ถูกต้อง');
  dbReady_();
  const pick = function (def, list) {
    return (list || []).filter(function (r) { return r && r[def.headers[0]] !== undefined && r[def.headers[0]] !== ''; })
      .map(function (r) { const o = {}; def.headers.forEach(function (h) { o[h] = r[h] === undefined || r[h] === null ? '' : r[h]; }); return o; });
  };
  const items = pick(DB.ITEMS, obj.data.Items);
  if (!items.length) throw new Error('ลิงก์นี้ไม่มีรายการในแผน');
  // หมวดที่มีรายการจดไว้แล้วแต่ไม่อยู่ในแผนใหม่ → เก็บไว้แบบซ่อน (ตัวเลขเก่าไม่หาย)
  const used = {};
  rows_(DB.TX).forEach(function (t) { used[t.item] = true; });
  rows_(DB.ITEMS).forEach(function (old) {
    if (used[old.key] && !items.some(function (i) { return i.key === old.key; })) items.push(Object.assign({}, old, { active: 'false' }));
  });
  replaceTable_(DB.ITEMS, items);
  replaceTable_(DB.PLAN, pick(DB.PLAN, obj.data.Plan));
  const s = {};
  pick(DB.SET, obj.data.Settings).forEach(function (r) { if (r.key !== 'lastBackup') s[r.key] = r.value; });
  s.setupDone = 'true';
  setSettings_(s);
  return { items: items.length, plan: DATA.Plan.length, tx: rows_(DB.TX).length };
}

/** ลบข้อมูล "ในเครื่องนี้" เท่านั้น — ถ้าเชื่อม Google Sheet อยู่ จะตัดการเชื่อมด้วย (ข้อมูลในชีตไม่ถูกลบ) */
function resetAll() {
  try { localStorage.removeItem(STORE_KEY); localStorage.removeItem(SYNC_KEY_STORE); localStorage.removeItem(QUEUE_KEY); } catch (e) { /* ignore */ }
  dbReady_();
  return true;
}

/* ---------------- ตัวเรียก API (แทน google.script.run) ---------------- */
const API = {
  getAppData: getAppData, getAllTransactions: getAllTransactions, saveTransaction: saveTransaction, deleteTransaction: deleteTransaction,
  savePlanCell: savePlanCell, saveItem: saveItem, deleteItem: deleteItem, restoreItem: restoreItem, saveSettings: saveSettings,
  exportBackup: exportBackup, importBackup: importBackup, importPlan: importPlan, resetAll: resetAll, findSlip: findSlip,
};
/** คืน Promise + ส่งข้อมูลผ่าน JSON (ได้สำเนา ไม่แก้ข้อมูลจริงโดยไม่ตั้งใจ) */
function api(name) {
  const args = Array.prototype.slice.call(arguments, 1);
  return new Promise(function (resolve, reject) {
    setTimeout(function () {
      try {
        if (!API[name]) throw new Error('ไม่มีคำสั่ง ' + name);
        const r = API[name].apply(null, JSON.parse(JSON.stringify(args)));
        // มีการแก้ไข → ส่งขึ้น Google Sheet (ถ้าเชื่อมไว้)
        if (name !== 'getAppData' && name !== 'getAllTransactions' && name !== 'findSlip' && typeof scheduleSync === 'function') scheduleSync();
        resolve(r === undefined ? null : JSON.parse(JSON.stringify(r)));
      } catch (e) { console.error(e); reject(e instanceof Error ? e : new Error(String(e))); }
    }, 0);
  });
}
