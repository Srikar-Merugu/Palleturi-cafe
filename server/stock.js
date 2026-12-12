// Inventory for packaged items (cigarettes, cool drinks, biscuits, cookies…).
// item fields: track (bool), stock (number | null = not counted yet), lowAt, unit,
//              packName/packSize (e.g. crate of 24), cost (buying price per unit | null)
//              packPrice (buying price per pack | null)
// stock_moves: every change — in (delivery), sale, count (shelf count), remove (damaged…)
//              each with before / qty / after, reason, by (role) and byName (who did it)

const DEFAULTS = {
  drinks: { unit: 'bottles', packName: 'crate', packSize: 24, lowAt: 12 },
  cookies: { unit: 'pcs', packName: 'jar', packSize: 0, lowAt: 10 },
  cig: { unit: 'sticks', packName: 'packet', packSize: 10, lowAt: 20 },
  snacks: { unit: 'packets', packName: 'box', packSize: 0, lowAt: 5 },
  tea: { unit: 'cups', packName: '', packSize: 0, lowAt: 0 },
};
const PACKAGED_SNACKS = ['biscuits', 'rusk', 'bun'];

function stockDefaults(id, cat) {
  const d = DEFAULTS[cat] || { unit: 'pcs', packName: '', packSize: 0, lowAt: 5 };
  const track = ['drinks', 'cookies', 'cig'].includes(cat) || PACKAGED_SNACKS.includes(id);
  return { track, stock: null, lowAt: d.lowAt, unit: d.unit, packName: d.packName, packSize: d.packSize, cost: null };
}

function status(it) {
  if (!it.track) return 'untracked';
  if (it.stock === null || it.stock === undefined) return 'unset';
  if (it.stock <= 0) return 'out';
  if (it.stock <= (it.lowAt || 0)) return 'low';
  return 'ok';
}
const isOut = (it) => it.track && typeof it.stock === 'number' && it.stock <= 0;

function registerStock(app, { col, auth, ownerOnly, wrap, bad, broadcast, notifyOwners, dayKey, withTxn, who }) {
  // One-time: give existing items stock fields.
  async function migrate() {
    const items = await col('items').find({ track: { $exists: false } }).toArray();
    for (const it of items) await col('items').updateOne({ _id: it._id }, { $set: stockDefaults(it._id, it.cat) });
  }

  async function addMove(m, session, at) {
    const now = at ? new Date(at) : new Date();
    await col('stock_moves').insertOne({ ...m, at: now.getTime(), day: dayKey(now) }, { session });
  }
  const findItem = (id) => (typeof id === 'string' && /^[\w-]{1,40}$/.test(id) ? col('items').findOne({ _id: id, deleted: { $ne: true } }) : null);
  const int = (v) => (v === '' || v === null || v === undefined ? NaN : Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN);
  const money = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  function parseAt(v) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const now = new Date();
      const [y, m, d] = s.split('-').map(Number);
      const dt = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
      return Number.isFinite(dt.getTime()) ? dt.getTime() : NaN;
    }
    const ts = Date.parse(s);
    return Number.isFinite(ts) && ts > 0 ? ts : NaN;
  }

  // Called inside the settle transaction: reduce stock once per paid bill.
  // Returns the low / out alerts; the caller sends them after the bill is saved.
  async function deductForSale(lines, ref, w, session) {
    if (ref) {
      const dup = await col('stock_moves').findOne({ ref, type: 'sale' }, { session });
      if (dup) return [];
    }
    const now = new Date(), alerts = [], moves = [];
    for (const l of lines) {
      const it = await col('items').findOneAndUpdate({ _id: l.id, track: true, stock: { $type: 'number' } }, { $inc: { stock: -l.qty } }, { returnDocument: 'after', session });
      if (!it) continue;
      const before = it.stock + l.qty;
      moves.push({ item: l.id, name: it.name, qty: -l.qty, type: 'sale', reason: 'Sold', ref, ...w, before, after: it.stock, at: now.getTime(), day: dayKey(now) });
      if (before > 0 && it.stock <= 0) alerts.push(`❌ ${it.name} is out of stock`);
      else if (before > it.lowAt && it.stock <= it.lowAt) alerts.push(`⚠️ ${it.name}: only ${it.stock} ${it.unit} left`);
    }
    if (moves.length) await col('stock_moves').insertMany(moves, { session });
    return alerts;
  }

  // Restore stock once when a completed sale is refunded/cancelled.
  async function restoreForRefund(lines, ref, w, session, reason = 'Refund') {
    if (ref) {
      const dup = await col('stock_moves').findOne({ ref, type: 'refund' }, { session });
      if (dup) return [];
    }
    const now = new Date(), moves = [];
    for (const l of lines) {
      const it = await col('items').findOneAndUpdate({ _id: l.id, track: true, stock: { $type: 'number' } }, { $inc: { stock: l.qty } }, { returnDocument: 'after', session });
      if (!it) continue;
      const before = it.stock - l.qty;
      moves.push({ item: l.id, name: it.name, qty: l.qty, type: 'refund', reason, ref, ...w, before, after: it.stock, at: now.getTime(), day: dayKey(now) });
    }
    if (moves.length) await col('stock_moves').insertMany(moves, { session });
    return moves;
  }
  async function sendAlerts(alerts) {
    if (!alerts || !alerts.length) return;
    await notifyOwners(col, {
      title: alerts.length === 1 ? alerts[0] : `⚠️ ${alerts.length} items need restocking`,
      body: alerts.length === 1 ? 'Open Stock to add more.' : alerts.join(' · '),
      url: '/#/stock', tag: `stock-${Date.now()}`,
    });
  }

  // How many of a tracked item can still be billed (stock minus what is already on open bills).
  // null = not tracked / not counted, so there is no limit.
  async function available(it, session) {
    if (!it || !it.track || typeof it.stock !== 'number') return null;
    const [a] = await col('tables').aggregate([{ $group: { _id: null, n: { $sum: { $ifNull: ['$lines.' + it._id, 0] } } } }], { session }).toArray();
    return it.stock - (a?.n || 0);
  }

  async function lowStockList() {
    const items = await col('items').find({ track: true, stock: { $type: 'number' }, deleted: { $ne: true } }).sort({ sort: 1 }).toArray();
    return items.filter((i) => i.stock <= i.lowAt).map((i) => ({ name: i.name, stock: i.stock, unit: i.unit }));
  }

  // Delivery / purchase. Packets × pieces-per-packet + loose pieces, or direct quantity.
  // Cost: price per packet/unit, or the total paid for this delivery.
  function parsePurchase(b, it) {
    const packs = b.packs === undefined || b.packs === '' ? 0 : int(b.packs);
    const packSize = b.packSize === undefined || b.packSize === '' ? (it.packSize || 0) : int(b.packSize);
    const loose = b.loose === undefined || b.loose === '' ? 0 : int(b.loose);
    if (!(packs >= 0 && packs <= 10000)) return { error: 'Bad number of packets' };
    if (!(packSize >= 0 && packSize <= 1000)) return { error: 'Bad pieces per packet' };
    if (!(loose >= 0 && loose <= 100000)) return { error: 'Bad number of loose pieces' };
    if (packs > 0 && !packSize) return { error: 'Enter how many pieces are in one packet' };
    const qty = b.qty !== undefined && b.packs === undefined && b.loose === undefined ? int(b.qty) : packs * packSize + loose;
    if (!(qty > 0 && qty <= 100000)) return { error: 'Enter how many came in' };
    const packPrice = money(b.packPrice);
    if (packPrice !== null && !(packPrice >= 0 && packPrice <= 1000000)) return { error: 'Bad price per packet' };
    let bill = money(b.billAmount);
    if (bill !== null && !(bill >= 0 && bill <= 10000000)) return { error: 'Bad amount' };
    if (bill === null && packPrice !== null && packSize > 0) bill = Math.round((packs * packPrice + (loose * packPrice) / packSize) * 100) / 100;
    else if (bill === null && packPrice !== null && packSize === 0) bill = Math.round(qty * packPrice * 100) / 100;
    const cost = bill !== null && bill > 0 ? Math.round((bill / qty) * 100) / 100 : null;
    const at = parseAt(b.purchaseDate ?? b.at);
    if (Number.isNaN(at)) return { error: 'Bad purchase date' };
    return { qty, packs, packSize, loose, packPrice, bill, cost, at, supplier: String(b.supplier || '').trim().slice(0, 60) };
  }
  async function receive(it, p, w, session, reason = 'Purchase') {
    const set = { stock: { $add: [{ $ifNull: ['$stock', 0] }, p.qty] }, track: true };
    if (p.cost !== null) set.cost = p.cost;
    if (p.packSize > 0) set.packSize = p.packSize;
    if (p.packPrice !== null) set.packPrice = p.packPrice;
    else if (p.cost !== null && (p.packSize || it.packSize) > 0) set.packPrice = Math.round(p.cost * (p.packSize || it.packSize) * 100) / 100;
    const after = await col('items').findOneAndUpdate({ _id: it._id }, [{ $set: set }], { returnDocument: 'after', session });
    await addMove({ item: it._id, name: it.name, qty: p.qty, type: 'in', reason, packs: p.packs, packSize: p.packSize, loose: p.loose, packPrice: p.packPrice, supplier: p.supplier, bill: p.bill, cost: p.cost, ...w, before: after.stock - p.qty, after: after.stock }, session, p.at);
    return after;
  }

  const itemOut = (i, last) => ({ id: i._id, name: i.name, cat: i.cat, price: i.price, track: !!i.track, stock: i.stock ?? null, lowAt: i.lowAt ?? 0, unit: i.unit || 'pcs', packName: i.packName || '', packSize: i.packSize || 0, packPrice: i.packPrice ?? null, cost: i.cost ?? null, status: status(i), lastIn: last || null });
  // Older moves have no "before": work it out from after - qty.
  const moveOut = (m) => ({ ...m, _id: undefined, before: m.before ?? (m.type === 'count' ? m.expected ?? null : m.after - m.qty) });

  /* ---------- routes (owner only) ---------- */
  app.get('/api/stock', auth, ownerOnly, wrap(async (req, res) => {
    const [items, lastIn, moves, purchases] = await Promise.all([
      col('items').find({ deleted: { $ne: true } }).sort({ sort: 1 }).toArray(),
      col('stock_moves').aggregate([{ $match: { type: 'in' } }, { $group: { _id: '$item', at: { $max: '$at' } } }]).toArray(),
      col('stock_moves').find({ type: { $ne: 'sale' } }).sort({ at: -1 }).limit(150).toArray(),
      col('stock_moves').find({ type: 'in' }).sort({ at: -1 }).limit(150).toArray(),
    ]);
    const last = Object.fromEntries(lastIn.map((x) => [x._id, x.at]));
    res.json({ items: items.map((i) => itemOut(i, last[i._id])), moves: moves.map(moveOut), purchases: purchases.map(moveOut) });
  }));

  app.get('/api/stock/:id/moves', auth, ownerOnly, wrap(async (req, res) => {
    const moves = await col('stock_moves').find({ item: req.params.id }).sort({ at: -1 }).limit(40).toArray();
    res.json({ moves: moves.map(moveOut) });
  }));

  app.post('/api/stock/:id/in', auth, ownerOnly, wrap(async (req, res) => {
    const it = await findItem(req.params.id); if (!it) return bad(res, 'Unknown item', 404);
    const p = parsePurchase(req.body || {}, it);
    if (p.error) return bad(res, p.error);
    const after = await withTxn((s) => receive(it, p, who(req), s));
    await broadcast();
    res.json({ ok: true, stock: after.stock, added: p.qty });
  }));

  // Shelf count / stock correction: set the real number, record the difference and why.
  app.post('/api/stock/:id/count', auth, ownerOnly, wrap(async (req, res) => {
    const it = await findItem(req.params.id); if (!it) return bad(res, 'Unknown item', 404);
    const actual = int(req.body?.actual);
    if (!(actual >= 0 && actual <= 100000)) return bad(res, 'Enter the actual available quantity');
    const at = parseAt(req.body?.at ?? req.body?.dateTime);
    if (Number.isNaN(at)) return bad(res, 'Bad date and time');
    const note = String(req.body?.reason || '').trim().slice(0, 120);
    const r = await withTxn(async (s) => {
      const prev = await col('items').findOneAndUpdate({ _id: it._id }, { $set: { stock: actual, track: true } }, { returnDocument: 'before', session: s });
      const expected = typeof prev.stock === 'number' ? prev.stock : null;
      await addMove({ item: it._id, name: it.name, qty: expected === null ? actual : actual - expected, type: 'count', reason: note || 'Stock correction', expected, actual, ...who(req), before: expected, after: actual }, s, at);
      return expected;
    });
    await broadcast();
    res.json({ ok: true, stock: actual, diff: r === null ? null : actual - r });
  }));

  // Damaged / expired / own use.
  app.post('/api/stock/:id/remove', auth, ownerOnly, wrap(async (req, res) => {
    const it = await findItem(req.params.id); if (!it) return bad(res, 'Unknown item', 404);
    const qty = int(req.body?.qty);
    const reason = ['damaged', 'expired', 'own use', 'other'].includes(req.body?.reason) ? req.body.reason : 'other';
    const note = String(req.body?.note || '').trim().slice(0, 120);
    if (!(qty > 0 && qty <= 100000)) return bad(res, 'Enter how many to remove');
    const after = await withTxn(async (s) => {
      const a = await col('items').findOneAndUpdate({ _id: it._id }, [{ $set: { stock: { $subtract: [{ $ifNull: ['$stock', 0] }, qty] }, track: true } }], { returnDocument: 'after', session: s });
      await addMove({ item: it._id, name: it.name, qty: -qty, type: 'remove', reason: note ? `${reason}: ${note}` : reason, ...who(req), before: a.stock + qty, after: a.stock }, s);
      return a;
    });
    await broadcast();
    res.json({ ok: true, stock: after.stock });
  }));

  app.put('/api/stock/:id/settings', auth, ownerOnly, wrap(async (req, res) => {
    const it = await findItem(req.params.id); if (!it) return bad(res, 'Unknown item', 404);
    const b = req.body || {}, set = {};
    if (b.track !== undefined) set.track = Boolean(b.track);
    if (b.lowAt !== undefined) { const v = int(b.lowAt); if (!(v >= 0 && v <= 100000)) return bad(res, 'Bad low-stock level'); set.lowAt = v; }
    if (b.unit !== undefined) { const v = String(b.unit).trim().slice(0, 20); if (!v) return bad(res, 'Enter a unit, like bottles'); set.unit = v; }
    if (b.packName !== undefined) set.packName = String(b.packName).trim().slice(0, 20);
    if (b.packSize !== undefined) { const v = b.packSize === '' ? 0 : int(b.packSize); if (!(v >= 0 && v <= 1000)) return bad(res, 'Bad pack size'); set.packSize = v; }
    if (b.packPrice !== undefined) { const v = money(b.packPrice); if (v !== null && !(v >= 0 && v <= 1000000)) return bad(res, 'Bad price per packet'); set.packPrice = v; }
    if (b.cost !== undefined) { const v = money(b.cost); if (v !== null && !(v >= 0 && v <= 100000)) return bad(res, 'Bad buying price'); set.cost = v; }
    await col('items').updateOne({ _id: it._id }, { $set: set });
    await broadcast();
    res.json({ ok: true });
  }));

  return { migrate, deductForSale, restoreForRefund, sendAlerts, available, lowStockList, parsePurchase, receive };
}

module.exports = { registerStock, stockDefaults, status, isOut };
