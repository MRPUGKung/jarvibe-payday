/* ============================================================
   slip.js — อ่านสลิปโอนเงิน (ไม่เก็บรูป แค่อ่านตัวเลขมาจดให้)
   ------------------------------------------------------------
   1) QR มุมสลิป  → อ่านในเครื่องด้วย jsQR → ได้ "เลขอ้างอิง + ธนาคาร"
      ✅ ใช้กันบันทึกสลิปซ้ำ  ❌ ใน QR ไม่มียอดเงิน
   2) ตัวหนังสือ → OCR ได้ ยอดเงิน / วันที่ / เวลา
      • เชื่อม Google Sheet อยู่ → ใช้ OCR ของ Google Drive (แม่นกว่า)
      • ไม่ได้เชื่อม / ใช้ไม่ได้ → ใช้ Tesseract ในเบราว์เซอร์ (ครั้งแรกโหลดนานหน่อย)
   รูปสลิปถูกใช้แค่ในหน่วยความจำตอนอ่าน แล้วทิ้งทันที ไม่บันทึกที่ไหน
   ============================================================ */

const BANKS = {
  '002': 'กรุงเทพ (BBL)', '004': 'กสิกรไทย (KBank)', '006': 'กรุงไทย (KTB)', '011': 'ทีทีบี (ttb)',
  '014': 'ไทยพาณิชย์ (SCB)', '022': 'ซีไอเอ็มบี (CIMB)', '024': 'ยูโอบี (UOB)', '025': 'กรุงศรี (BAY)',
  '030': 'ออมสิน (GSB)', '033': 'ธอส. (GHB)', '034': 'ธ.ก.ส. (BAAC)', '067': 'ทิสโก้ (TISCO)',
  '069': 'เกียรตินาคินภัทร (KKP)', '073': 'แลนด์ แอนด์ เฮ้าส์ (LH Bank)',
};
const SLIP_MONTHS = {
  'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6, 'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12,
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

/* ---------------- อ่านข้อความ (เหมือน Slip.gs เดิม) ---------------- */

/** TLV แบบ EMVCo ที่ QR สลิปธนาคารไทยใช้ */
function parseTLV(s) {
  const out = {};
  let i = 0;
  while (i + 4 <= s.length) {
    const tag = s.substr(i, 2), len = parseInt(s.substr(i + 2, 2), 10);
    if (isNaN(len)) break;
    out[tag] = s.substr(i + 4, len);
    i += 4 + len;
  }
  return out;
}
/** QR สลิป: 00 = {00: API ID, 01: รหัสธนาคาร, 02: เลขอ้างอิง} */
function parseSlipQr(qr) {
  const top = parseTLV(String(qr).trim());
  if (!top['00']) return null;
  const sub = parseTLV(top['00']);
  if (!sub['02']) return null;
  return { bankCode: sub['01'], transRef: sub['02'] };
}

/** OCR ภาษาไทยมักใส่ช่องว่างระหว่างตัวอักษร → ลบออกก่อนอ่าน */
function tidyOcr(text) {
  return String(text || '')
    .replace(/([฀-๿.])[ \t]+(?=[฀-๿.])/g, '$1')
    .replace(/(\d)[ \t]*,[ \t]*(\d{3})/g, '$1,$2')
    .replace(/(\d)[ \t]*\.[ \t]*(\d{2})\b/g, '$1.$2');
}

function toNum(s) { return Number(String(s).replace(/,/g, '')); }

/** ยอดเงิน: บรรทัด "จำนวน/ยอดเงิน" → ตัวเลขตามด้วย "บาท" → ทศนิยมที่มากที่สุด */
function extractAmount(text) {
  const NUM = /(\d{1,3}(?:,\d{3})+|\d+)\.\d{2}/;
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (/จำนวน|ยอดเงิน|ยอดโอน|amount/i.test(lines[i]) && !/ค่าธรรมเนียม|fee/i.test(lines[i])) {
      for (let j = i; j <= i + 2 && j < lines.length; j++) {
        if (j > i && /ค่าธรรมเนียม|fee/i.test(lines[j])) break;
        const m = lines[j].match(NUM);
        if (m) return toNum(m[0]);
      }
    }
  }
  const withBaht = text.match(/((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\s*(?:บาท|THB|฿)/i);
  if (withBaht) return toNum(withBaht[1]);
  const all = (text.match(/(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}/g) || []).map(toNum).filter(n => n > 0);
  return all.length ? Math.max.apply(null, all) : null;
}

/** วันที่/เวลา เช่น "21 ต.ค. 69 10:45" / "21 ต.ค. 2569" / "21/10/2026" */
function extractDateTime(text) {
  const out = { date: null, time: null };
  // เวลา: ใช้แบบมี ":" ก่อน (10:45) — แบบจุด (10.45) ต้องมี "น." ตามหลัง ไม่งั้นจะสับสนกับยอดเงิน 12.00
  const t = text.match(/(?:^|[^\d,.])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d])/m) || text.match(/(?:^|[^\d,.])(\d{1,2})\.(\d{2})\s*น/m);
  if (t && +t[1] < 24 && +t[2] < 60) out.time = ('0' + t[1]).slice(-2) + ':' + t[2];
  const reTh = /(\d{1,2})\s*(ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(\d{2,4})/i;
  let m = text.match(reTh), d, mo, y;
  if (m) {
    const key = m[2].replace(/\./g, '');
    const thKey = Object.keys(SLIP_MONTHS).find(k => k.replace(/\./g, '') === key);
    d = +m[1]; mo = SLIP_MONTHS[thKey] || SLIP_MONTHS[m[2].toLowerCase().slice(0, 3)]; y = +m[3];
  } else {
    m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  }
  if (d && mo && y) {
    if (y < 100) y += (y > 50 ? 2500 : 2000);  // 69 → 2569 (พ.ศ.), 26 → 2026
    if (y > 2400) y -= 543;                    // พ.ศ. → ค.ศ.
    const iso = y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
    if (isIso_(iso)) out.date = iso;
  }
  return out;
}

function extractRef(text) {
  const m = text.match(/(?:เลขที่รายการ|รหัสอ้างอิง|เลขอ้างอิง|Ref(?:erence)?\.?\s*(?:No\.?)?)\s*[:：]?\s*([A-Za-z0-9]{10,})/i);
  return m ? m[1] : null;
}

/* ---------------- รูป / QR ---------------- */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve;
    s.onerror = () => reject(new Error('โหลดตัวอ่านไม่ได้ (ต้องต่อเน็ต)'));
    document.head.appendChild(s);
  });
}
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('เปิดรูปไม่ได้ (รองรับ JPG/PNG)')); };
    img.src = url;
  });
}
function drawScaled(img, max) {
  const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { cv, ctx, w, h };
}
/** QR บนสลิปมักเล็ก → ลองหลายขนาด */
async function decodeQR(img) {
  if (!window.jsQR) { try { await loadScript(JSQR_URL); } catch (e) { return null; } }
  for (const max of [1400, 2200, 900]) {
    const { ctx, w, h } = drawScaled(img, max);
    const r = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
    if (r && r.data) return r.data;
  }
  return null;
}

/* ---------------- OCR ---------------- */

async function ocrGoogle(cv) {
  const cfg = syncConfig();
  if (!cfg) throw new Error('no-sync');
  const base64 = cv.toDataURL('image/jpeg', 0.88).split(',')[1];
  const res = await syncPost(cfg, { action: 'ocr', base64 });
  return res.text || '';
}
let OCR_WORKER = null;
async function ocrLocal(cv, onProgress) {
  if (!window.Tesseract) await loadScript(TESSERACT_URL);
  if (!OCR_WORKER) {
    OCR_WORKER = window.Tesseract.createWorker('tha+eng', 1, {
      logger: m => { if (onProgress && m.status) onProgress(m.status, m.progress); },
    });
  }
  const worker = await OCR_WORKER;
  const { data } = await worker.recognize(cv);
  return data.text || '';
}

/**
 * อ่านสลิป 1 รูป → { amount, date, time, ref, bank, engine, warnings }
 * onProgress(text) ใช้โชว์สถานะ
 */
async function readSlipImage(file, onProgress) {
  const say = onProgress || (() => {});
  const out = { amount: null, date: null, time: null, ref: null, bank: null, engine: '', warnings: [] };
  say('กำลังเปิดรูป…');
  const img = await loadImage(file);

  say('กำลังหา QR บนสลิป…');
  const qr = await decodeQR(img);
  if (qr) {
    const q = parseSlipQr(qr);
    if (q && q.transRef) { out.ref = q.transRef; out.bank = BANKS[q.bankCode] || (q.bankCode ? 'ธนาคารรหัส ' + q.bankCode : null); }
    else out.warnings.push('QR นี้ไม่ใช่ QR สลิปโอนเงิน');
  } else out.warnings.push('ไม่เจอ QR บนรูป (ยังอ่านตัวเลขได้ แต่เช็กสลิปซ้ำไม่ได้)');

  const { cv } = drawScaled(img, 1600);
  let text = '';
  if (syncConfig()) {
    try { say('กำลังอ่านตัวเลขด้วย Google…'); text = await ocrGoogle(cv); out.engine = 'Google Drive OCR'; }
    catch (e) { out.warnings.push('อ่านผ่าน Google ไม่ได้ (' + e.message + ') ใช้ตัวอ่านในเครื่องแทน'); }
  }
  if (!text) {
    say('กำลังอ่านตัวเลขในเครื่อง… (ครั้งแรกโหลดตัวอ่านภาษาไทยนานหน่อย)');
    text = await ocrLocal(cv, (st, p) => say('กำลังอ่านตัวเลขในเครื่อง… ' + (p ? Math.round(p * 100) + '%' : '')));
    out.engine = 'อ่านในเครื่อง';
  }
  const clean = tidyOcr(text);
  out.amount = extractAmount(clean);
  const dt = extractDateTime(clean);
  out.date = dt.date; out.time = dt.time;
  if (!out.ref) out.ref = extractRef(clean);
  if (out.amount === null) out.warnings.push('อ่านยอดเงินไม่ได้ กรอกเองนิดนึงนะ');
  if (!out.date) out.warnings.push('อ่านวันที่ไม่ได้ ใช้วันนี้ไปก่อน');
  return out;
}
