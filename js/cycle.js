/**
 * ============================================================
 *  cycle.js — เครื่องคำนวณ "วัน / รอบเงินเดือน / เวลา"
 * ============================================================
 *  ไฟล์นี้ไม่มีโค้ดที่แตะ Google เลย (ล้วนๆ = Pure functions)
 *  → เอาไปทดสอบบนเบราว์เซอร์ได้ (ดู tests/index.html)
 *
 *  กติกาสำคัญที่กันบัควันที่เพี้ยน:
 *   1) วันที่ทุกตัวเป็นข้อความ 'yyyy-MM-dd' ตามเวลาไทย
 *   2) ห้ามใช้ new Date('2026-12-01') — JS จะตีความเป็นเที่ยงคืน UTC
 *      ถ้าเครื่องอยู่คนละโซนเวลา วันที่จะเลื่อนไป 1 วัน
 *   3) นับจำนวนวันด้วย "เลขวัน" (จำนวนวันนับจาก 1970-01-01) แทนการลบ Date
 *
 *  "รอบเงินเดือน" = ตั้งแต่วันเงินเข้า ถึงวันก่อนเงินเข้าครั้งถัดไป
 *   เช่น เงินเข้าวันที่ 25 → รอบ พ.ย. 69 = 25 พ.ย. 69 – 24 ธ.ค. 69
 *   ชื่อรอบ (key) = เดือนที่เงินเข้า ในรูป 'yyyy-MM'
 * ============================================================
 */

const DAY_MS = 86400000;
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/* ---------------- วันที่พื้นฐาน ---------------- */

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

/** 'yyyy-MM-dd' → {y, m, d} หรือ null ถ้าไม่ใช่วันที่จริง (เช่น 2027-02-30) */
function parseIso_(s) {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!r) return null;
  const y = +r[1], m = +r[2], d = +r[3];
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth_(y, m)) return null;
  return { y: y, m: m, d: d };
}
function isIso_(s) { return parseIso_(s) !== null; }
function isYm_(s) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || '')); }
function isTime_(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')); }

/** วันที่ → เลขวัน (นับจาก 1970-01-01) */
function dayNum_(iso) {
  const p = parseIso_(iso);
  if (!p) throw new Error('วันที่ไม่ถูกต้อง: ' + iso);
  return Math.round(Date.UTC(p.y, p.m - 1, p.d) / DAY_MS);
}
function fromDayNum_(n) {
  const d = new Date(n * DAY_MS);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}
function addDays_(iso, n) { return fromDayNum_(dayNum_(iso) + n); }
/** จำนวนวันจาก a ไป b (b - a) เช่น diffDays_('2026-12-01','2026-12-25') = 24 */
function diffDays_(a, b) { return dayNum_(b) - dayNum_(a); }
/** 0 = อาทิตย์ … 6 = เสาร์ */
function weekday_(iso) { return new Date(dayNum_(iso) * DAY_MS).getUTCDay(); }

/** เลื่อนเดือน 'yyyy-MM' ไป n เดือน (ข้ามปีถูกต้อง: 2026-12 +1 = 2027-01) */
function addMonths_(ym, n) {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return Math.floor(t / 12) + '-' + pad2_((t % 12 + 12) % 12 + 1);
}

/** วันที่ไทยแบบสั้น: '2026-12-25' → '25 ธ.ค. 69' (withDow=true → 'ศ. 25 ธ.ค. 69') */
function thDate_(iso, withDow) {
  const p = parseIso_(iso);
  if (!p) return '-';
  const s = p.d + ' ' + TH_MONTHS[p.m - 1] + ' ' + String(p.y + 543).slice(-2);
  return withDow ? TH_DOW[weekday_(iso)] + ' ' + s : s;
}
/** ชื่อรอบ: '2026-11' → 'พ.ย. 69' */
function cycleLabel_(ym) {
  return TH_MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + String(Number(ym.slice(0, 4)) + 543).slice(-2);
}

/* ---------------- การตั้งค่าวันเงินเข้า ---------------- */

/**
 * แปลงค่าตั้งค่า (ข้อความจากชีต) → ค่าที่พร้อมคำนวณ
 * weekendRule: 'none' = เข้าตรงวันเสมอ | 'before' = ตรงเสาร์-อาทิตย์/วันหยุด เลื่อนมาวันทำการก่อนหน้า
 *              'after' = เลื่อนไปวันทำการถัดไป
 */
function normalizeConfig_(s, offsetMin) {
  s = s || {};
  const payDay = Math.min(31, Math.max(1, parseInt(s.payDay, 10) || 25));
  const holidays = {};
  String(s.holidays || '').split(/[\s,;]+/).forEach(function (h) { if (isIso_(h)) holidays[h] = true; });
  return {
    payDay: payDay,
    payTime: isTime_(s.payTime) ? s.payTime : '00:00',
    weekendRule: ['none', 'before', 'after'].indexOf(s.weekendRule) >= 0 ? s.weekendRule : 'none',
    holidays: holidays,
    offsetMin: typeof offsetMin === 'number' ? offsetMin : 420, // ไทย = UTC+7 = 420 นาที
  };
}

function isWorkday_(iso, cfg) {
  const w = weekday_(iso);
  return w !== 0 && w !== 6 && !cfg.holidays[iso];
}

/** วันที่ตามตัวเลขในเดือนนั้น (ถ้าตั้ง 31 แต่เดือนมี 30 วัน → ใช้วันสุดท้ายของเดือน) */
function clampDay_(ym, day) {
  const dim = daysInMonth_(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)));
  return ym + '-' + pad2_(Math.min(Math.max(1, day), dim));
}

/** วันเงินเข้าจริงของเดือน ym (คิดเรื่องเดือนสั้น + เลื่อนหนีวันหยุดแล้ว) */
function paydayOf_(ym, cfg) {
  let iso = clampDay_(ym, cfg.payDay);
  const step = cfg.weekendRule === 'before' ? -1 : cfg.weekendRule === 'after' ? 1 : 0;
  for (let i = 0; step && i < 14 && !isWorkday_(iso, cfg); i++) iso = addDays_(iso, step);
  return iso;
}

/** วันนี้อยู่ในรอบไหน → คืน key 'yyyy-MM' */
function cycleKeyOf_(today, cfg) {
  // เริ่มเช็กจากเดือนหน้า เผื่อกรณีเลื่อนวันเงินเข้ามาก่อนสิ้นเดือน (เช่นตั้งวันที่ 1 + เลื่อนก่อนวันหยุด)
  let ym = addMonths_(today.slice(0, 7), 1);
  for (let i = 0; i < 4 && paydayOf_(ym, cfg) > today; i++) ym = addMonths_(ym, -1);
  return ym;
}

/** ข้อมูลรอบ: วันเริ่ม วันจบ วันเงินเข้าครั้งหน้า จำนวนวัน */
function cycleInfo_(key, cfg) {
  const start = paydayOf_(key, cfg);
  const next = paydayOf_(addMonths_(key, 1), cfg);
  return {
    key: key,
    label: cycleLabel_(key),
    start: start,
    end: addDays_(next, -1),
    nextPayday: next,
    totalDays: diffDays_(start, next),
    rangeText: thDate_(start) + ' – ' + thDate_(addDays_(next, -1)),
  };
}

/** แปลง วันที่+เวลา (เวลาไทย) → epoch ms (ใช้นับถอยหลังแบบไม่ขึ้นกับโซนเวลาของมือถือ) */
function localToMs_(iso, hhmm, offsetMin) {
  const p = parseIso_(iso);
  const t = String(hhmm || '00:00').split(':');
  return Date.UTC(p.y, p.m - 1, p.d, Number(t[0]) || 0, Number(t[1]) || 0) - offsetMin * 60000;
}

/**
 * สถานะเวลาของรอบเทียบกับวันนี้
 * phase: 'past' | 'current' | 'future'
 * dayIndex = วันที่เท่าไหร่ของรอบ (เริ่ม 1), daysLeft = เหลือกี่วัน (นับวันนี้ด้วย)
 */
function cycleTiming_(info, today, nowMs, cfg) {
  const phase = today < info.start ? 'future' : today > info.end ? 'past' : 'current';
  const dayIndex = phase === 'current' ? diffDays_(info.start, today) + 1 : phase === 'past' ? info.totalDays : 0;
  const daysLeft = phase === 'current' ? diffDays_(today, info.end) + 1 : phase === 'future' ? info.totalDays : 0;
  const startMs = localToMs_(info.start, cfg.payTime, cfg.offsetMin);
  const nextMs = localToMs_(info.nextPayday, cfg.payTime, cfg.offsetMin);
  return {
    phase: phase,
    dayIndex: dayIndex,
    daysLeft: daysLeft,
    daysToPayday: diffDays_(today, info.nextPayday),
    progress: info.totalDays ? Math.round(dayIndex / info.totalDays * 1000) / 10 : 0,
    startAtMs: startMs,
    paydayAtMs: nextMs,
    // วันนี้คือวันเงินเข้า แต่ยังไม่ถึงเวลาเงินเข้า
    salaryPendingToday: phase === 'current' && today === info.start && nowMs < startMs,
  };
}

/** วันครบกำหนดของรายการภายในรอบ (เช่น ค่าห้องทุกวันที่ 1 → รอบ 25 พ.ย.–24 ธ.ค. = 1 ธ.ค.) */
function dueDateInCycle_(info, dueDay) {
  dueDay = parseInt(dueDay, 10);
  if (!(dueDay >= 1 && dueDay <= 31)) return null;
  let iso = clampDay_(info.start.slice(0, 7), dueDay);
  if (iso < info.start) iso = clampDay_(addMonths_(info.start.slice(0, 7), 1), dueDay);
  return iso > info.end ? info.end : iso;
}

/** ตารางวันเงินเข้า n รอบถัดไป (โชว์ในหน้าตั้งค่า ให้เห็นว่าระบบคิดวันยังไง) */
function upcomingPaydays_(fromKey, n, cfg) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ym = addMonths_(fromKey, i);
    const date = paydayOf_(ym, cfg);
    const nominal = ym + '-' + pad2_(cfg.payDay);
    out.push({
      key: ym, label: cycleLabel_(ym), date: date, text: thDate_(date, true),
      clamped: !isIso_(nominal),                 // เดือนนี้ไม่มีวันที่ตั้งไว้ (เช่น 31 ก.พ.)
      shifted: date !== clampDay_(ym, cfg.payDay), // ถูกเลื่อนหนีวันหยุด
      weekend: weekday_(date) === 0 || weekday_(date) === 6,
    });
  }
  return out;
}
