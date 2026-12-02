/**
 * ============================================================
 *  JarVibe Payday — ฐานข้อมูล Google Sheet (ไฟล์เดียวจบ)
 * ============================================================
 *  วิธีใช้ (ละเอียดใน google-sheet/README.md):
 *   1) สร้าง Google Sheet ใหม่ → ส่วนขยาย → Apps Script → ลบโค้ดเดิม → วางไฟล์นี้
 *   2) เลือกฟังก์ชัน setup → Run → อนุญาตสิทธิ์ → ดู "รหัสลับ" ใน Execution log
 *   3) Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone
 *   4) เอา Web app URL + รหัสลับ ไปใส่ในแอป (⚙️ ตั้งค่า → ซิงก์ Google Sheet)
 *
 *  ความปลอดภัย: ทุกคำขอต้องมี "รหัสลับ" ตรงกัน ไม่งั้นไม่ให้อ่าน/เขียนอะไรเลย
 *  (ตั้ง Who has access เป็น Anyone เพราะแอปบน GitHub Pages ต้องเรียกได้
 *   แต่คนที่ไม่มีรหัสลับจะได้แค่ข้อความ UNAUTHORIZED)
 *  ถ้าสงสัยว่ารหัสหลุด → รันฟังก์ชัน newKey แล้วเชื่อมทุกเครื่องใหม่
 * ============================================================
 */

const TABLES = {
  Transactions: { headers: ['id', 'date', 'time', 'item', 'amount', 'note', 'slipRef', 'createdAt'], num: ['amount'] },
  Items: { headers: ['key', 'name', 'group', 'emoji', 'amount', 'dueDay', 'sort', 'active', 'once'], num: ['amount', 'sort'] },
  Plan: { headers: ['id', 'cycle', 'item', 'amount'], num: ['amount'] },
  Settings: { headers: ['key', 'value'], num: [] },
};
const MAX_OPS = 5000;

/* ---------------- ติดตั้ง ---------------- */

function setup() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('SYNC_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('SYNC_KEY', key);
  }
  Object.keys(TABLES).forEach(sheet_);
  Logger.log('✅ ติดตั้งเรียบร้อย — ชีตข้อมูล: ' + ss_().getUrl());
  Logger.log('🔑 รหัสลับ (คัดลอกไปใส่ในแอป): ' + key);
  return key;
}

/** สร้างรหัสลับใหม่ (รหัสเก่าใช้ไม่ได้ทันที — ต้องเชื่อมทุกเครื่องใหม่) */
function newKey() {
  PropertiesService.getScriptProperties().deleteProperty('SYNC_KEY');
  return setup();
}

/** หลัง Deploy แล้ว: รันฟังก์ชันนี้ → คัดลอกลิงก์จาก log ไปเปิด = เชื่อมแอปเสร็จในคลิกเดียว
 *  (ลิงก์มีรหัสลับอยู่ข้างใน ห้ามแชร์ให้ใคร) */
function connectLink() {
  const key = PropertiesService.getScriptProperties().getProperty('SYNC_KEY') || setup();
  const url = (ScriptApp.getService().getUrl() || '').replace(/\/dev$/, '/exec');
  if (!/\/exec$/.test(url)) { Logger.log('⚠️ ยังไม่ได้ Deploy เป็น Web app — ทำข้อ 4 ก่อน'); return ''; }
  const b64 = Utilities.base64EncodeWebSafe(JSON.stringify({ url: url, key: key }), Utilities.Charset.UTF_8).replace(/=+$/, '');
  const link = 'https://mrpugkung.github.io/jarvibe-payday/#sync=' + b64;
  Logger.log('🔗 เปิดลิงก์นี้ในเครื่องที่จะใช้ (ห้ามแชร์): ' + link);
  return link;
}

/* ---------------- API ---------------- */

function doGet() {
  return ContentService.createTextOutput('JarVibe Payday sync ✓ — ใช้งานผ่านแอปเท่านั้น');
}

function doPost(e) {
  let out;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const key = PropertiesService.getScriptProperties().getProperty('SYNC_KEY');
    if (!key) throw new Error('NOT_SETUP');
    if (!body.key || body.key !== key) throw new Error('UNAUTHORIZED');
    out = body.action === 'ocr' ? ocr_(body.base64) : handle_(body);
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** รับการแก้ไข (ops) จากแอป → บันทึกลงชีต → ส่งข้อมูลทั้งหมดล่าสุดกลับไป */
function handle_(body) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('BUSY');
  try {
    const tables = {};
    Object.keys(TABLES).forEach(function (t) { tables[t] = readTable_(t); });
    const ops = Array.isArray(body.ops) ? body.ops : [];
    if (ops.length > MAX_OPS) throw new Error('TOO_MANY_OPS');
    const dirty = applyOps_(tables, ops);
    Object.keys(dirty).forEach(function (t) { writeTable_(t, tables[t]); });
    return { ok: true, data: tables, applied: ops.length, at: new Date().toISOString() };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- อ่านสลิป (OCR ของ Google Drive) ----------------
   รูปถูกแปลงเป็น Google Doc ชั่วคราวเพื่ออ่านข้อความ แล้วลบทิ้งถาวรทันที (ไม่เก็บสลิป)
   ต้องเปิด Services → Drive API (ดูคู่มือข้อ 3) */
function ocr_(base64) {
  if (!base64 || base64.length > 8 * 1024 * 1024) throw new Error('รูปใหญ่เกินไป');
  if (typeof Drive === 'undefined') throw new Error('ยังไม่ได้เปิด Drive API ใน Apps Script');
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', 'slip.jpg');
  let id;
  if (Drive.Files.create) id = Drive.Files.create({ name: 'jarvibe-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocrLanguage: 'th', fields: 'id' }).id;
  else id = Drive.Files.insert({ title: 'jarvibe-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocr: true, ocrLanguage: 'th' }).id;
  try {
    return { ok: true, text: DocumentApp.openById(id).getBody().getText().slice(0, 4000) };
  } finally {
    try { Drive.Files.remove ? Drive.Files.remove(id) : DriveApp.getFileById(id).setTrashed(true); }
    catch (e) { DriveApp.getFileById(id).setTrashed(true); }
  }
}

/* ---------------- ใช้การแก้ไข ---------------- */

function pick_(t, r) {
  const def = TABLES[t], o = {};
  def.headers.forEach(function (h) {
    let v = r && r[h] !== undefined && r[h] !== null ? r[h] : '';
    if (def.num.indexOf(h) >= 0 && v !== '') v = Number(v) || 0;
    else if (typeof v !== 'number') v = String(v).slice(0, 500);
    o[h] = v;
  });
  return o;
}

/** put = เพิ่ม/แก้แถว, del = ลบแถว, replace = แทนทั้งตาราง */
function applyOps_(tables, ops) {
  const dirty = {};
  ops.forEach(function (o) {
    if (!o || !TABLES[o.t]) return;
    const k = TABLES[o.t].headers[0];
    const list = tables[o.t];
    if (o.op === 'put' && o.row && o.row[k] !== undefined && o.row[k] !== '') {
      const row = pick_(o.t, o.row);
      const i = list.findIndex(function (r) { return String(r[k]) === String(row[k]); });
      if (i >= 0) list[i] = row; else list.push(row);
    } else if (o.op === 'del') {
      const j = list.findIndex(function (r) { return String(r[k]) === String(o.key); });
      if (j >= 0) list.splice(j, 1);
    } else if (o.op === 'replace' && Array.isArray(o.rows)) {
      tables[o.t] = o.rows.filter(function (r) { return r && r[k] !== undefined && r[k] !== ''; }).map(function (r) { return pick_(o.t, r); });
    } else return;
    dirty[o.t] = true;
  });
  return dirty;
}

/* ---------------- ชีต ---------------- */

/** ชีตที่ใช้เก็บข้อมูล: ถ้าสคริปต์ผูกกับชีต ใช้ชีตนั้น
 *  ถ้าเป็นสคริปต์เดี่ยว (สร้างจาก script.google.com) → หาไฟล์ชื่อ "Payday DB" ใน Drive หรือสร้างใหม่ */
let SS_CACHE_ = null;
function ss_() {
  if (SS_CACHE_) return SS_CACHE_;
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    const props = PropertiesService.getScriptProperties();
    const id = props.getProperty('SHEET_ID');
    if (id) ss = SpreadsheetApp.openById(id);
    else {
      const files = DriveApp.getFilesByName('Payday DB');
      while (files.hasNext()) {
        const f = files.next();
        if (f.getMimeType() === MimeType.GOOGLE_SHEETS && !f.isTrashed()) { ss = SpreadsheetApp.openById(f.getId()); break; }
      }
      if (!ss) ss = SpreadsheetApp.create('Payday DB');
      props.setProperty('SHEET_ID', ss.getId());
    }
  }
  SS_CACHE_ = ss;
  return ss;
}

function sheet_(t) {
  const ss = ss_();
  let sh = ss.getSheetByName(t);
  const def = TABLES[t];
  if (!sh) {
    sh = ss.insertSheet(t);
    sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers])
      .setFontWeight('bold').setBackground('#151515').setFontColor('#C6F432');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** อ่านตามชื่อหัวคอลัมน์ (สลับคอลัมน์ในชีตได้ ไม่พัง) */
function readTable_(t) {
  const def = TABLES[t], sh = sheet_(t);
  const last = sh.getLastRow(), width = Math.max(sh.getLastColumn(), def.headers.length);
  if (last < 2) return [];
  const head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  const tz = Session.getScriptTimeZone();
  const k = def.headers[0];
  return sh.getRange(2, 1, last - 1, width).getValues().map(function (row) {
    const o = {};
    def.headers.forEach(function (h) {
      const c = head.indexOf(h);
      let v = c >= 0 ? row[c] : '';
      if (v instanceof Date) v = Utilities.formatDate(v, tz, h === 'time' || h === 'value' ? 'HH:mm' : h === 'cycle' || h === 'once' ? 'yyyy-MM' : h === 'createdAt' ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
      if (typeof v === 'string' && /^'[=+\-@]/.test(v)) v = v.slice(1);
      if (def.num.indexOf(h) >= 0 && v !== '') v = Number(v) || 0;
      else if (typeof v !== 'number') v = String(v);
      o[h] = v;
    });
    return o;
  }).filter(function (o) { return o[k] !== ''; });
}

/** เขียนทับทั้งตาราง (ข้อมูลส่วนตัวมีไม่กี่พันแถว เขียนทั้งก้อนเร็วและไม่เพี้ยน) */
function writeTable_(t, rows) {
  const def = TABLES[t], sh = sheet_(t), n = def.headers.length;
  sh.getRange(1, 1, 1, n).setValues([def.headers]);
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(n, sh.getLastColumn())).clearContent();
  if (!rows.length) return;
  // คอลัมน์ที่ไม่ใช่ตัวเลข → รูปแบบข้อความ (กัน Sheets แปลง 2026-12-01 / 09:30 เป็นวันที่เอง)
  def.headers.forEach(function (h, c) {
    sh.getRange(2, c + 1, rows.length, 1).setNumberFormat(def.num.indexOf(h) >= 0 ? '#,##0.00' : '@');
  });
  sh.getRange(2, 1, rows.length, n).setValues(rows.map(function (r) {
    return def.headers.map(function (h) {
      const v = r[h];
      return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; // กันสูตร
    });
  }));
}
