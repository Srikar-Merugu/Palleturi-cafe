const { CATS } = require('./menu');
const { hourOf, dayLabel, timeLabel } = require('./time');

const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const hourLabel = (h) => `${h % 12 || 12} ${h >= 12 ? 'PM' : 'AM'}`;

// How a bill was paid. New bills store cash / upi / credit amounts separately;
// old bills only have method + total (anything not UPI was cash).
function payOf(s) {
  const t = s.total || 0;
  if (typeof s.cash === 'number' || typeof s.upi === 'number' || typeof s.credit === 'number') {
    return { cash: s.cash || 0, upi: s.upi || 0, credit: s.credit || 0 };
  }
  return s.method === 'UPI' ? { cash: 0, upi: t, credit: 0 } : { cash: t, upi: 0, credit: 0 };
}

function summarize(sales) {
  const byItem = {};
  const byHour = Array(24).fill(0);
  let total = 0, upi = 0, cash = 0, credit = 0, profit = 0, costed = false;
  const split = { count: 0, cash: 0, upi: 0, total: 0 };
  const methods = { Cash: 0, UPI: 0, Split: 0, Credit: 0 };
  let creditBills = 0;
  for (const s of sales) {
    total += s.total;
    const p = payOf(s);
    cash += p.cash; upi += p.upi; credit += p.credit;
    const m = s.method === 'UPI' || s.method === 'Split' || s.method === 'Credit' ? s.method : 'Cash';
    methods[m]++;
    if (m === 'Split') { split.count++; split.cash += p.cash; split.upi += p.upi; split.total += s.total; }
    if (p.credit > 0) creditBills++;
    byHour[hourOf(new Date(s.at))] += s.total;
    for (const l of s.lines) {
      const k = l.id + '|' + l.price;
      const r = byItem[k] || (byItem[k] = { name: l.name, cat: l.cat, qty: 0, amt: 0 });
      r.qty += l.qty;
      r.amt += l.qty * l.price;
      if (typeof l.cost === 'number') { profit += (l.price - l.cost) * l.qty; costed = true; }
    }
  }
  const groups = CATS
    .map((c) => {
      const rows = Object.values(byItem).filter((r) => r.cat === c.id).sort((a, b) => b.qty - a.qty);
      return { id: c.id, name: c.name, qty: rows.reduce((a, r) => a + r.qty, 0), rows };
    })
    .filter((g) => g.rows.length);
  const peak = total ? byHour.indexOf(Math.max(...byHour)) : null;
  // Profit only counts items that have a buying price set in Stock.
  return { total, upi, cash, credit, creditBills, split, methods, bills: sales.length, groups, byHour, peak, profit: costed ? Math.round(profit) : null };
}

// closing (optional): { counted, float, expected, diff, by, at, note } from the Close cafe screen
function reportText(r, day, openTables, low = [], closing = null, voids = []) {
  const out = ['☕ *Palleturi Cafe — Daily Report*', `📅 ${dayLabel(day)}`, ''];
  for (const g of r.groups) {
    out.push(`*${g.name}* (${g.qty})`);
    for (const x of g.rows) out.push(`• ${x.name} × ${x.qty} = ${rs(x.amt)}`);
    out.push('');
  }
  if (!r.groups.length) out.push('No bills today.', '');
  out.push('━━━━━━━━━━━━');
  out.push(`🧾 Bills: ${r.bills}`);
  out.push(`💰 *Total: ${rs(r.total)}*`);
  const top = r.groups.flatMap((g) => g.rows).sort((a, b) => b.qty - a.qty).slice(0, 3);
  if (top.length) out.push(`🏆 Best sellers: ${top.map((x) => `${x.name} (${x.qty})`).join(', ')}`);
  out.push(`📱 UPI: ${rs(r.upi)}  ·  💵 Cash: ${rs(r.cash)}`);
  if (r.split && r.split.count) out.push(`🔀 Split bills: ${r.split.count} (cash ${rs(r.split.cash)} + UPI ${rs(r.split.upi)})`);
  if (r.credit) out.push(`📒 Given on credit: ${rs(r.credit)} (${r.creditBills} bill${r.creditBills === 1 ? '' : 's'})`);
  if (r.creditIn && (r.creditIn.cash || r.creditIn.upi)) out.push(`📥 Credit collected: ${rs(r.creditIn.cash + r.creditIn.upi)} (cash ${rs(r.creditIn.cash)} · UPI ${rs(r.creditIn.upi)})`);
  if (r.outstanding) out.push(`📒 Total credit pending: ${rs(r.outstanding)}`);
  if (r.profit !== null) out.push(`📈 Profit: ${rs(r.profit)} (items with buying price)`);
  if (r.peak !== null) out.push(`⏰ Busiest hour: ${hourLabel(r.peak)} – ${hourLabel((r.peak + 1) % 24)}`);
  if (closing) {
    out.push('', '💵 *Cash closing*');
    const d = closing.diff;
    out.push(`Cash in drawer: ${rs(closing.counted)} ${d === 0 ? '✅ matches' : d < 0 ? `❗ ${rs(-d)} short` : `➕ ${rs(d)} extra`}`);
    out.push(`Expected: ${rs(closing.expected)} (opening ${rs(closing.float)} + cash sales ${rs(closing.cashSales ?? r.cash)}${closing.creditCash ? ` + credit collected ${rs(closing.creditCash)}` : ''})`);
    if (closing.openedAt) out.push(`☀️ Opened at ${timeLabel(new Date(closing.openedAt))} by ${closing.openedBy} with ${rs(closing.float)}`);
    if (closing.note) out.push(`Note: ${closing.note}`);
    out.push(`🔒 Closed at ${timeLabel(new Date(closing.at))} by ${closing.by}`);
  }
  const lost = voids.filter((v) => v.total);
  if (lost.length) {
    out.push('', `🗑️ *Cleared bills: ${lost.length} (${rs(lost.reduce((a, v) => a + v.total, 0))})*`);
    for (const v of lost) out.push(`• ${v.table === 0 ? 'Parcel' : 'Table ' + v.table} ${rs(v.total)} at ${timeLabel(new Date(v.at))} by ${v.by} — ${v.reason}`);
  }
  if (openTables) out.push(`⚠️ ${openTables} table(s) still not settled`);
  if (low.length) {
    out.push('', '📦 *Low stock*');
    for (const i of low) out.push(`• ${i.name}: ${i.stock <= 0 ? 'OUT' : `${i.stock} ${i.unit} left`}`);
  }
  return out.join('\n');
}

module.exports = { summarize, reportText, payOf };
