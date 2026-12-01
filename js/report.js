/* ============================================================
   report.js — ดึงรายงาน: Excel (.xlsx), CSV, พิมพ์/PDF, สำรองข้อมูล
   ทุกอย่างสร้างในเครื่อง ไม่มีการอัปโหลดข้อมูลไปไหน
   ============================================================ */

const STATUS_TH = { paid: 'จ่ายแล้ว', overdue: 'เลยกำหนด', today: 'ครบกำหนดวันนี้', partial: 'จ่ายบางส่วน', upcoming: 'ยังไม่ถึงกำหนด', none: '-', '': '-' };

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function stampName() { return S.data.now.today.replace(/-/g, ''); }

/* ---------------- สำรองข้อมูล ---------------- */
async function downloadBackup() {
  try {
    const b = await api('exportBackup');
    downloadBlob(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }), 'JarVibe_สำรอง_' + stampName() + '.json');
    toast('ดาวน์โหลดไฟล์สำรองแล้ว — เก็บไว้ใน Drive/LINE ของตัวเองนะ', 'ok');
    load(S.cycle, true);
  } catch (e) { toast(e.message, 'err'); }
}

/* ---------------- CSV ---------------- */
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s;   // กันสูตรตอนเปิดใน Excel
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
async function exportCsv(scope) {
  try {
    const rows = scope === 'all' ? await api('getAllTransactions')
      : S.data.view.transactions.slice().reverse().map(t => Object.assign({}, t, { itemName: itemOf(t.item).name, group: itemOf(t.item).group, cycle: S.data.view.info.key }));
    const head = ['วันที่', 'เวลา', 'รอบ', 'กลุ่ม', 'หมวด', 'รายรับ', 'รายจ่าย', 'โน้ต'];
    const lines = [head].concat(rows.map(t => {
      const inc = t.group === 'income';
      return [t.date, t.time, cycleLabel(t.cycle), GROUP_NAMES[t.group] || t.group, t.itemName, inc ? t.amount : '', inc ? '' : t.amount, t.note];
    })).map(r => r.map(csvCell).join(','));
    // ﻿ = BOM ให้ Excel อ่านภาษาไทยถูก
    downloadBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
      'JarVibe_รายการ_' + (scope === 'all' ? 'ทั้งหมด' : 'รอบ_' + S.data.view.info.key) + '.csv');
    toast('ดาวน์โหลด CSV แล้ว (' + rows.length + ' รายการ)', 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

/* ---------------- Excel ---------------- */
function exportExcel(btn) {
  if (!window.XLSX) { toast('โหลดตัวสร้าง Excel ไม่ได้ (ต้องต่อเน็ต) ลองใช้ CSV แทน', 'err'); return; }
  if (btn) btn.disabled = true;
  try {
    const d = S.data, v = d.view, x = dashData(), wb = XLSX.utils.book_new();
    const money2 = '#,##0.00';
    const sheet = (aoa, cols, moneyCols, startRow) => {
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = cols.map(w => ({ wch: w }));
      const range = XLSX.utils.decode_range(ws['!ref']);
      for (let r = startRow || 0; r <= range.e.r; r++) {
        (moneyCols || []).forEach(c => { const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (cell && cell.t === 'n') cell.z = money2; });
      }
      return ws;
    };

    // 1) สรุปรอบ
    const s1 = [
      ['รายงานการเงิน รอบ ' + v.info.label + ' (' + v.info.rangeText + ')'],
      ['สร้างเมื่อ ' + thDate(d.now.today, true) + ' ' + d.now.time + ' น. · เงินเข้าทุกวันที่ ' + d.settings.payDay],
      [],
      ['ภาพรวม', 'แผน', 'จริง'],
      ['รายรับ', v.groups.income.planned, v.groups.income.actual],
      ['รายจ่ายรวม', v.cash.expensePlanned, v.cash.expenseActual],
      ['  บิลประจำ', v.groups.fixed.planned, v.groups.fixed.actual],
      ['  ใช้จ่ายรายวัน', v.groups.variable.planned, v.groups.variable.actual],
      ['  เงินออม', v.groups.saving.planned, v.groups.saving.actual],
      ['  หนี้สิน', v.groups.debt.planned, v.groups.debt.actual],
      ['คงเหลือ', v.cash.plannedNet, x.kpi.net],
      ['เหลือเผื่อสิ้นรอบ (คาดการณ์)', '', v.cash.buffer],
      ['ใช้จ่ายเฉลี่ยต่อวัน', v.daily.perDayPlan, Math.round(x.kpi.avgDaily * 100) / 100],
      ['อัตราการออม', '', x.kpi.savingRate === null ? '-' : x.kpi.savingRate.toFixed(1) + '%'],
      [],
      ['หมวด', 'กลุ่ม', 'แผน', 'จริง', 'คงเหลือ', 'ครบกำหนด', 'สถานะ'],
    ].concat(v.rows.map(r => [r.emoji + ' ' + r.name, GROUP_NAMES[r.group], r.planned, r.actual, r.remaining, r.dueDate ? thDate(r.dueDate, true) : '-', STATUS_TH[r.status] || '-']));
    XLSX.utils.book_append_sheet(wb, sheet(s1, [30, 16, 14, 14, 14, 16, 16], [1, 2, 3, 4], 3), 'สรุปรอบ');

    // 2) รายการ
    const s2 = [['วันที่', 'เวลา', 'กลุ่ม', 'หมวด', 'รายรับ', 'รายจ่าย', 'โน้ต']].concat(
      v.transactions.slice().reverse().map(t => {
        const it = itemOf(t.item), inc = it.group === 'income';
        return [thDate(t.date, true), t.time, GROUP_NAMES[it.group], it.name, inc ? t.amount : '', inc ? '' : t.amount, t.note];
      }));
    s2.push(['', '', '', 'รวม', v.groups.income.actual, v.cash.expenseActual, '']);
    XLSX.utils.book_append_sheet(wb, sheet(s2, [16, 8, 14, 22, 12, 12, 30], [4, 5], 1), 'รายการ');

    // 3) รายวัน
    const s3 = [['วันที่', 'วันที่ของรอบ', 'รายรับ', 'รายจ่ายทั้งหมด', 'ใช้จ่ายรายวัน', 'ใช้จ่ายรายวันสะสม', 'แผนสะสม', 'บิลครบกำหนด']].concat(
      v.calendar.map((c, i) => [thDate(c.date, true), i + 1, c.inc || '', c.out || '', x.dailyVar[i] || '', x.cumActual[i] === null ? '' : x.cumActual[i], x.cumPlan[i],
        v.rows.filter(r => r.dueDate === c.date && r.status !== 'none').map(r => r.name).join(', ')]));
    XLSX.utils.book_append_sheet(wb, sheet(s3, [16, 12, 12, 14, 14, 16, 12, 30], [2, 3, 4, 5, 6], 1), 'รายวัน');

    // 4) แผนล่วงหน้า (หน้าตาเหมือนชีตเดิม)
    const f = d.forecast;
    const s4 = [['รายการ'].concat(f.cols.map(c => c.label), ['รวม'])];
    UI_GROUP_ORDER.forEach(g => {
      const its = f.items.filter(i => i.group === g);
      if (!its.length) return;
      s4.push([GROUP_NAMES[g]]);
      its.forEach(i => s4.push(['  ' + i.name].concat(f.cols.map(c => c.cells[i.key].v), [f.rowTotals[i.key]])));
      if (g === 'income') s4.push(['รวมรายได้'].concat(f.cols.map(c => c.income), [f.totals.income]));
    });
    s4.push(['รวมรายจ่าย'].concat(f.cols.map(c => c.expense), [f.totals.expense]));
    s4.push(['ส่วนต่าง'].concat(f.cols.map(c => c.net), [f.totals.net]));
    s4.push(['เงินเหลือสะสม'].concat(f.cols.map(c => c.cumulative), ['']));
    XLSX.utils.book_append_sheet(wb, sheet(s4, [24].concat(f.cols.map(() => 11), [12]), f.cols.map((_, i) => i + 1).concat([f.cols.length + 1]), 1), 'แผนล่วงหน้า');

    // 5) ย้อนหลัง
    const s5 = [['รอบ', 'รายรับ', 'รายจ่าย', 'คงเหลือ', 'บิล', 'ใช้จ่ายรายวัน', 'ออม', 'หนี้', 'จำนวนรายการ']].concat(
      d.history.map(h => [h.label, h.income, h.expense, Math.round((h.income - h.expense) * 100) / 100, h.fixed, h.variable, h.saving, h.debt, h.count]));
    XLSX.utils.book_append_sheet(wb, sheet(s5, [10, 12, 12, 12, 12, 14, 12, 12, 12], [1, 2, 3, 4, 5, 6, 7], 1), 'ย้อนหลัง 6 รอบ');

    XLSX.writeFile(wb, 'JarVibe_รายงาน_รอบ_' + v.info.key + '.xlsx');
    toast('ดาวน์โหลดรายงาน Excel แล้ว ✓', 'ok');
  } catch (e) { console.error(e); toast('สร้าง Excel ไม่สำเร็จ: ' + e.message, 'err'); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------------- พิมพ์ / บันทึกเป็น PDF ---------------- */
function printReport() {
  const d = S.data, v = d.view, x = dashData();
  const row = (cells, tag) => '<tr>' + cells.map(c => `<${tag || 'td'}>${c}</${tag || 'td'}>`).join('') + '</tr>';
  const groupBars = ['fixed', 'variable', 'saving', 'debt'].map(g => {
    const p = v.groups[g].planned, a = v.groups[g].actual, pct = p ? Math.min(100, a / p * 100) : (a ? 100 : 0);
    return `<div class="pr-bar"><span>${GROUP_NAMES[g]}</span><div><i style="width:${pct}%"></i></div><b>${fmt(a)} / ${fmt(p)}</b></div>`;
  }).join('');
  // ภาพกราฟจากหน้าแดชบอร์ด (ถ้าเปิดอยู่)
  const imgs = CHARTS.slice(0, 2).map(c => `<img src="${c.toBase64Image()}" alt="">`).join('');
  $('#printArea').innerHTML = `
    <h1>รายงานการเงิน รอบ ${esc(v.info.label)}</h1>
    <p class="pr-sub">${esc(v.info.rangeText)} · พิมพ์เมื่อ ${thDate(d.now.today, true)} ${esc(d.now.time)} น.${d.settings.nickname ? ' · ' + esc(d.settings.nickname) : ''}</p>
    <div class="pr-kpis">
      <div><small>รายรับ</small><b>${money(x.kpi.income)}</b></div>
      <div><small>รายจ่าย</small><b>${money(x.kpi.expense)}</b></div>
      <div><small>คงเหลือ</small><b>${money(x.kpi.net)}</b></div>
      <div><small>อัตราการออม</small><b>${x.kpi.savingRate === null ? '–' : x.kpi.savingRate.toFixed(1) + '%'}</b></div>
    </div>
    <h2>แผน vs จริง</h2>${groupBars}
    ${imgs ? '<div class="pr-charts">' + imgs + '</div>' : ''}
    <h2>รายละเอียดตามหมวด</h2>
    <table>${row(['หมวด', 'กลุ่ม', 'แผน', 'จริง', 'คงเหลือ', 'สถานะ'], 'th')}
      ${v.rows.map(r => row([esc(r.emoji + ' ' + r.name), GROUP_NAMES[r.group], fmt(r.planned), fmt(r.actual), fmt(r.remaining), STATUS_TH[r.status] || '-'])).join('')}</table>
    <h2>รายการทั้งหมด (${v.transactions.length})</h2>
    <table>${row(['วันที่', 'เวลา', 'หมวด', 'จำนวน', 'โน้ต'], 'th')}
      ${v.transactions.slice().reverse().map(t => { const it = itemOf(t.item); return row([thDate(t.date, true), esc(t.time), esc(it.name), (it.group === 'income' ? '+' : '-') + fmt(t.amount), esc(t.note)]); }).join('')}</table>
    <p class="pr-sub">JarVibe Payday</p>`;
  setTimeout(() => window.print(), 50);
}
window.addEventListener('afterprint', () => { const p = $('#printArea'); if (p) p.innerHTML = ''; });
