/* ============================================================
   sync.js — ซิงก์ข้อมูลกับ Google Sheet (ทุกเครื่องเห็นข้อมูลเดียวกัน)
   ------------------------------------------------------------
   หลักการ "เครื่องก่อน แล้วค่อยขึ้นชีต":
   1) กดบันทึก → เก็บในเครื่องทันที (เร็ว + ใช้ตอนไม่มีเน็ตได้) และจดการแก้ไขลงคิว
   2) sync.js ส่งคิวขึ้น Google Sheet → ชีตส่งข้อมูลล่าสุดทั้งหมดกลับมา
   3) แทนข้อมูลในเครื่องด้วยของชีต (+ ใส่การแก้ไขที่เกิดระหว่างรอคืนให้)
   → ไม่มีเน็ตก็จดได้ เน็ตมาเมื่อไหร่ค่อยส่งขึ้นเอง ไม่มีอะไรหาย
   ============================================================ */

const SYNC = { busy: false, timer: null, status: 'off', lastAt: 0, error: '', again: false };

function syncConfig() {
  try { const c = JSON.parse(localStorage.getItem(SYNC_KEY_STORE)); return c && c.url && c.key ? c : null; } catch (e) { return null; }
}
function saveSyncConfig(c) { localStorage.setItem(SYNC_KEY_STORE, JSON.stringify(c)); }

/** ส่งคำขอไป Apps Script (Content-Type text/plain = ไม่ต้องขอ CORS preflight) */
async function syncPost(cfg, body) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(cfg.url, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ key: cfg.key }, body)),
    });
    const text = await res.text();
    let j;
    try { j = JSON.parse(text); } catch (e) {
      throw new Error(/<html/i.test(text) ? 'URL ไม่ถูกต้อง หรือ Deploy ไม่ได้ตั้ง "Who has access: Anyone"' : 'Google Sheet ตอบกลับผิดรูปแบบ');
    }
    if (!j.ok) {
      const map = { UNAUTHORIZED: 'รหัสลับไม่ถูกต้อง', NOT_SETUP: 'ยังไม่ได้รัน setup ใน Apps Script', BUSY: 'ชีตกำลังบันทึกจากอีกเครื่อง ลองใหม่อีกครั้ง' };
      throw new Error(map[j.error] || j.error || 'ซิงก์ไม่สำเร็จ');
    }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Google Sheet ตอบช้าเกินไป');
    if (e instanceof TypeError) throw new Error(navigator.onLine ? 'ติดต่อ Google Sheet ไม่ได้ (เช็ก URL)' : 'ไม่มีอินเทอร์เน็ต — จะซิงก์ให้เองเมื่อออนไลน์');
    throw e;
  } finally { clearTimeout(to); }
}

/** แปลงข้อมูลจากชีตให้อยู่ในรูปเดียวกับในเครื่อง */
function normalizeRemote(data) {
  const out = {};
  [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(def => {
    out[def.name] = (data && Array.isArray(data[def.name]) ? data[def.name] : []).map(r => {
      const o = {};
      def.headers.forEach(h => { o[h] = r[h] === undefined || r[h] === null ? '' : r[h]; });
      return o;
    });
  });
  return out;
}

/** ซิงก์ 1 รอบ: ส่งคิว → รับข้อมูลล่าสุด → อัปเดตหน้าจอถ้ามีอะไรเปลี่ยน */
async function syncNow(opts) {
  opts = opts || {};
  const cfg = syncConfig();
  if (!cfg) { setSyncStatus('off'); return false; }
  if (SYNC.busy) { SYNC.again = true; return false; }
  SYNC.busy = true;
  setSyncStatus('syncing');
  const sent = readQueue_();
  try {
    const res = await syncPost(cfg, { action: 'sync', ops: sent });
    // คิวที่เพิ่มเข้ามาระหว่างรอ (ยังไม่ได้ส่ง) → เก็บไว้ส่งรอบหน้า และใส่คืนให้ข้อมูลในเครื่อง
    const rest = readQueue_().slice(sent.length);
    writeQueue_(rest);
    const before = localStorage.getItem(STORE_KEY);
    DATA = applyOpsLocal_(normalizeRemote(res.data), rest);
    persist_();
    SYNC.lastAt = Date.now();
    SYNC.error = '';
    setSyncStatus(rest.length ? 'pending' : 'ok');
    if (localStorage.getItem(STORE_KEY) !== before && !opts.silent) refreshAfterSync();
    return true;
  } catch (e) {
    SYNC.error = e.message;
    setSyncStatus(navigator.onLine ? 'error' : 'offline');
    if (opts.throwErrors) throw e;
    return false;
  } finally {
    SYNC.busy = false;
    if (SYNC.again) { SYNC.again = false; scheduleSync(300); }
  }
}

function scheduleSync(ms) {
  if (!syncConfig()) return;
  clearTimeout(SYNC.timer);
  setSyncStatus(readQueue_().length ? 'pending' : SYNC.status);
  SYNC.timer = setTimeout(() => syncNow(), ms == null ? 1200 : ms);
}

/** ข้อมูลจากเครื่องอื่นเข้ามา → วาดหน้าจอใหม่ (ถ้ากำลังกรอกฟอร์มอยู่ รอปิดฟอร์มก่อน) */
function refreshAfterSync() {
  if (typeof load !== 'function') return;
  if (!$('#modal').hidden || S.busy) { SYNC.refreshPending = true; return; }
  load(S.cycle, true);
}

function setSyncStatus(st) {
  SYNC.status = st;
  const b = $('#syncBtn');
  if (!b) return;
  const map = {
    off: ['', 'ยังไม่ได้เชื่อม Google Sheet'],
    ok: ['☁️', 'ซิงก์กับ Google Sheet แล้ว'],
    syncing: ['🔄', 'กำลังซิงก์…'],
    pending: ['⏳', 'มีรายการรอส่งขึ้น Google Sheet'],
    offline: ['📴', 'ออฟไลน์ — จะซิงก์ให้เมื่อมีเน็ต'],
    error: ['⚠️', 'ซิงก์ไม่สำเร็จ: ' + SYNC.error],
  };
  const m = map[st] || map.off;
  b.hidden = st === 'off';
  b.textContent = m[0];
  b.title = m[1];
  b.setAttribute('aria-label', m[1]);
  b.classList.toggle('spin', st === 'syncing');
  const el = $('#syncState');
  if (el) el.textContent = m[1] + (SYNC.lastAt ? ' · ล่าสุด ' + new Date(SYNC.lastAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '');
}

/* ---------------- เชื่อมต่อครั้งแรก ---------------- */

/** ตรวจ URL + รหัส แล้วถามว่าจะใช้ข้อมูลฝั่งไหน */
async function connectSync(url, key) {
  url = String(url || '').trim();
  key = String(key || '').trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec(\?.*)?$/.test(url)) throw new Error('URL ต้องเป็น Web app URL ที่ลงท้ายด้วย /exec');
  if (key.length < 16) throw new Error('รหัสลับสั้นเกินไป (คัดลอกจาก Execution log ให้ครบ)');
  const cfg = { url, key };
  const res = await syncPost(cfg, { action: 'pull', ops: [] });
  const remote = normalizeRemote(res.data);
  dbReady_();
  const local = { tx: DATA.Transactions.length, items: DATA.Items.length, setup: getSettings_().setupDone === 'true' };
  const remoteHas = remote.Items.length > 0;
  const localHas = local.tx > 0 || local.setup;
  let choice = 'upload';
  if (remoteHas && !localHas) choice = 'download';
  else if (remoteHas && localHas) choice = await askSyncChoice(remote.Transactions.length, local.tx);
  if (!choice) return null;

  saveSyncConfig(cfg);
  writeQueue_([]);
  if (choice === 'download') {
    DATA = remote;
    persist_();
    dbReady_(); // เติมค่าตั้งค่าที่ขาด (ถ้ามี) แล้วส่งกลับขึ้นชีต
  } else {
    [DB.TX, DB.ITEMS, DB.PLAN, DB.SET].forEach(def => logOp_({ t: def.name, op: 'replace', rows: DATA[def.name] }));
  }
  await syncNow({ silent: true, throwErrors: true });
  return choice;
}

function askSyncChoice(remoteTx, localTx) {
  return new Promise(resolve => {
    S.syncChoice = resolve;
    openModal(`
      <div class="modal-head"><h3>☁️ ใช้ข้อมูลชุดไหน?</h3><button class="icon-btn" data-action="sync-choice" data-v="">✕</button></div>
      <p class="small">ทั้งใน Google Sheet และในเครื่องนี้มีข้อมูลอยู่แล้ว เลือกชุดที่จะใช้ต่อ (อีกชุดจะถูกแทนที่)</p>
      <div class="form">
        <button class="btn btn-primary btn-block" data-action="sync-choice" data-v="download">⬇️ ใช้ข้อมูลจาก Google Sheet (${remoteTx} รายการ)</button>
        <button class="btn btn-block" data-action="sync-choice" data-v="upload">⬆️ ใช้ข้อมูลในเครื่องนี้ (${localTx} รายการ) แล้วอัปขึ้นชีต</button>
        <p class="form-hint">ไม่แน่ใจ? กด ✕ แล้วไป "สำรองข้อมูล" ของเครื่องนี้ไว้ก่อน</p>
      </div>`);
  });
}

function disconnectSync() {
  localStorage.removeItem(SYNC_KEY_STORE);
  writeQueue_([]);
  setSyncStatus('off');
}

/** ลิงก์เชื่อมเครื่องอื่น (#sync=...) — มีรหัสลับอยู่ในลิงก์ ห้ามแชร์ให้คนอื่น */
function syncLink() {
  const cfg = syncConfig();
  if (!cfg) return '';
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(cfg)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return location.origin + location.pathname + '#sync=' + b64;
}
function decodeSyncHash(hash) {
  const m = /^#sync=([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) throw new Error('bad');
  const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
}

/* ---------------- จังหวะการซิงก์อัตโนมัติ ---------------- */
setInterval(() => { if (!document.hidden && navigator.onLine) syncNow(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
window.addEventListener('online', () => syncNow());
