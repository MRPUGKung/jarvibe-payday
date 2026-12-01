/* sw.js — ทำให้เปิดแอปได้แม้ไม่มีเน็ต
   ไฟล์ของแอป: ลองโหลดใหม่จากเน็ตก่อน (จะได้อัปเดตทันที) ไม่มีเน็ตค่อยใช้ของที่เก็บไว้
   ไลบรารี/ฟอนต์จาก CDN: ใช้ของที่เก็บไว้ก่อน (ไฟล์มีเวอร์ชันตายตัว ไม่เปลี่ยน)
   ** ไม่มีข้อมูลการเงินผ่านไฟล์นี้ — ข้อมูลอยู่ใน localStorage ** */
const CACHE = 'payday-v4';
const SHELL = [
  './', './index.html', './css/styles.css', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png',
  './js/cycle.js', './js/budget.js', './js/store.js', './js/sync.js', './js/slip.js', './js/dashboard.js', './js/report.js', './js/app.js',
];
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (CDN.test(req.url)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (url.origin !== location.origin) return;
  // cache: 'no-cache' = ถามเซิร์ฟเวอร์ทุกครั้งว่าไฟล์เปลี่ยนไหม (กันได้เวอร์ชันเก่าค้าง 10 นาทีจากแคชของ GitHub)
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('./index.html'))));
});
