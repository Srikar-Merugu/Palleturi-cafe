const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const { CATS, DEFAULT_ITEMS } = require('./menu');
const { dayKey, hourOf, timeLabel, dayLabel } = require('./time');
const { summarize, reportText } = require('./report');
const { sendWhatsApp, whatsappConfigured } = require('./whatsapp');
const { notifyOwners, pushConfigured } = require('./push');
const { registerStock, stockDefaults, isOut } = require('./stock');
const { registerInsights } = require('./insights');
const { registerCredit, Fail } = require('./credit');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const DB_NAME = process.env.MONGODB_DB || 'palleturi';
const TABLE_COUNT = parseInt(process.env.TABLE_COUNT || '12', 10);
const REPORT_HOUR = parseInt(process.env.REPORT_HOUR || '22', 10); // 22 = 10 PM cafe time
// Demo data, "clear all bills" and the test notification are for development only.
const DEV_TOOLS = process.env.ENABLE_DEV_TOOLS === '1';

let db, client, txnOK = false;
const col = (name) => db.collection(name);

// Run fn(session) as one MongoDB transaction: either everything is saved or nothing is.
// Atlas (a replica set) supports this. A plain local mongod does not; then fn runs without a
// session and the single-document guards (findOneAndDelete, balance checks) still apply.
async function withTxn(fn) {
  if (!txnOK) return fn(undefined);
  const session = client.startSession();
  try {
    let out;
    await session.withTransaction(async () => { out = await fn(session); }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return out;
  } finally { await session.endSession(); }
}
// Next number in a sequence (bill numbers, QR order numbers).
async function nextSeq(name, start, session) {
  const r = await col('counters').findOneAndUpdate({ _id: name }, [{ $set: { seq: { $add: [{ $ifNull: ['$seq', start] }, 1] } } }], { upsert: true, returnDocument: 'after', session });
  return r.seq;
}

/* ---------------- database setup ---------------- */
// Connect once per server instance and reuse it (serverless functions are reused between requests).
let ready = null;
function connect() {
  if (!ready) ready = setup().catch((e) => { ready = null; throw e; });
  return ready;
}
async function setup() {
  client = new MongoClient(MONGODB_URI, { maxPoolSize: 5 });
  await client.connect();
  db = client.db(DB_NAME);
  try {
    const h = await db.admin().command({ hello: 1 });
    txnOK = process.env.DISABLE_TRANSACTIONS !== '1' && Boolean(h.setName || h.msg === 'isdbgrid');
  } catch (e) { txnOK = false; }
  await col('sessions').createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
  await col('attempts').createIndex({ at: 1 }, { expireAfterSeconds: 5 * 60 });
  await col('sales').createIndex({ day: 1 });
  await col('orders').createIndex({ at: 1 });
  await col('order_log').createIndex({ day: 1 });
  await col('closings').createIndex({ day: 1, at: -1 });
  await col('openings').createIndex({ day: 1, at: -1 });
  await col('voids').createIndex({ day: 1, at: -1 });
  await col('sales').createIndex({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
  await col('qr_orders').createIndex({ ref: 1 }, { unique: true });
  await col('qr_orders').createIndex({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
  await col('qr_orders').createIndex({ day: 1 });
  await creditApi.indexes();
  await col('counters').updateOne({ _id: 'bill' }, { $setOnInsert: { seq: 0 } }, { upsert: true });
  await col('counters').updateOne({ _id: 'qr' }, { $setOnInsert: { seq: 1000 } }, { upsert: true });
  if (!(await col('items').countDocuments())) await col('items').insertMany(DEFAULT_ITEMS);
  await stockApi.migrate();
  await col('stock_moves').createIndex({ item: 1, at: -1 });
  await col('stock_moves').createIndex({ at: -1 });
  await col('stock_moves').createIndex({ ref: 1, item: 1, type: 1 }, { unique: true, partialFilterExpression: { type: { $in: ['sale', 'refund'] }, ref: { $type: 'string' } } });
  await col('settings').updateOne(
    { _id: 'cafe' },
    { $setOnInsert: { upi: '', wa: '919398895450', ownerPin: process.env.OWNER_PIN || '1234', staffPin: process.env.STAFF_PIN || '0000', lastReport: '', lastAutoReport: '' } },
    { upsert: true },
  );
  console.log(`MongoDB connected (${DB_NAME})${txnOK ? ' · transactions on' : ' · transactions not available (standalone server)'}`);
}
const getSettings = () => col('settings').findOne({ _id: 'cafe' });
// Deleted items are only hidden (deleted: true), so old bills and reports keep their names.
const getItems = () => col('items').find({ deleted: { $ne: true } }).sort({ sort: 1 }).toArray();
const itemOut = (i) => ({ id: i._id, name: i.name, te: i.te, cat: i.cat, price: i.price, qr: i.qr, track: !!i.track, stock: i.stock ?? null, lowAt: i.lowAt ?? 0, unit: i.unit || '' });
const placeName = (t) => (t === 0 ? 'Parcel' : 'Table ' + t);
const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
// "2 × Masala Tea, 1 × Samosa Plate" and the total, using current prices.
function describe(lines, items) {
  let total = 0;
  const text = Object.entries(lines).filter(([, q]) => q > 0).map(([id, q]) => {
    const it = items.find((i) => i._id === id) || { name: id, price: 0 };
    total += it.price * q;
    return `${q} × ${it.name}`;
  }).join(', ');
  return { text, total };
}
// Record an order (for history) and tell the owner's phone(s).
async function logAndNotify({ table, lines, source, by, title }) {
  const items = await getItems();
  const { text, total } = describe(lines, items);
  const now = new Date();
  await col('order_log').insertOne({ table, lines, total, source, by, at: now.getTime(), day: dayKey(now) });
  await notifyOwners(col, { title, body: `${text} · ${rs(total)}`, url: `/#/table/${table}`, tag: `order-${table}-${now.getTime()}` });
}

/* ---------------- live updates ---------------- */
// Every change bumps a counter in MongoDB. Counter screens poll /api/rev every few
// seconds and reload only when it moved. Works on serverless hosts like Vercel.
async function broadcast() {
  await col('settings').updateOne({ _id: 'cafe' }, { $inc: { rev: 1 } });
}

/* ---------------- small helpers ---------------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/api', (req, res, next) => connect().then(() => next(), (e) => { console.error(e); res.status(503).json({ error: 'Database not reachable' }); }));
app.get('/api/health', (req, res) => res.json({ ok: true }));

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'Server error' }); });
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const validTable = (t) => Number.isInteger(t) && t >= 0 && t <= TABLE_COUNT; // 0 = parcel
const validId = (id) => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);

// Very small in-memory rate limiter (per IP + key).
const hits = new Map();
function limited(req, key, max, windowMs) {
  const k = key + '|' + req.ip, now = Date.now();
  const h = (hits.get(k) || []).filter((t) => now - t < windowMs);
  h.push(now); hits.set(k, h);
  return h.length > max;
}
setInterval(() => hits.clear(), 60 * 60 * 1000).unref();

async function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '') || req.query.token;
    const s = token && (await col('sessions').findOne({ _id: String(token) }));
    if (!s) return bad(res, 'Please log in again', 401);
    req.role = s.role;
    req.token = String(token);
    // Named operators: checked on every request, so a removed operator is logged out at once.
    if (s.opId) {
      const op = await col('operators').findOne({ _id: s.opId, active: true });
      if (!op) { await col('sessions').deleteOne({ _id: s._id }); return bad(res, 'Please log in again', 401); }
      req.op = op;
    }
    req.name = req.op ? req.op.name : s.role === 'owner' ? 'Owner' : 'Staff';
    next();
  } catch (e) { next(e); }
}
const ownerOnly = (req, res, next) => (req.role === 'owner' ? next() : bad(res, 'Owner only', 403));
// Who did it: role (owner / staff) for permissions, byName for people to read.
const who = (req) => ({ by: req.role, byName: req.name || req.role, ...(req.op ? { opId: String(req.op._id) } : {}) });
const devOnly = (req, res, next) => (DEV_TOOLS ? next() : bad(res, 'Not found', 404));
const stockApi = registerStock(app, { col, auth, ownerOnly, wrap, bad, broadcast, notifyOwners, dayKey, withTxn, who });
const creditApi = registerCredit(app, { col, auth, ownerOnly, wrap, bad, broadcast, withTxn, who, dayKey, dayState: () => dayState(), getSettings: () => getSettings(), notifyOwners, rs });
registerInsights(app, { col, auth, ownerOnly, wrap, getItems, bizDay: () => bizDay(), creditApi });

/* ---------------- public: customer QR menu ---------------- */
const launchOut = (st) => ({ enabled: !!st?.launchEnabled, launchAt: st?.launchAt || null, launched: !!st?.launched, now: Date.now() });

app.get('/api/launch', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(launchOut(await getSettings()));
}));

app.get('/api/menu', wrap(async (req, res) => {
  const [st, allItems] = await Promise.all([getSettings(), getItems()]);
  const items = allItems.filter((i) => i.qr && !isOut(i) && !CATS.find((c) => c.id === i.cat)?.staffOnly);
  res.json({ open: (await dayState()).status === 'open', tableCount: TABLE_COUNT, cats: CATS.filter((c) => !c.staffOnly), items: items.map(itemOut), launch: launchOut(st) });
}));

// Customer sends a QR order. Every order is kept in qr_orders (the customer's confirmation page
// reads it back by its private ref); "orders" is the counter's queue of orders not yet accepted.
// The browser sends a key per order so a double tap or a retry never creates a second order.
app.post('/api/orders', requireOpen(true), wrap(async (req, res) => {
  const table = Number(req.body?.table);
  const raw = req.body?.lines;
  if (!validTable(table)) return bad(res, 'Unknown table');
  if (!raw || typeof raw !== 'object') return bad(res, 'Empty order');
  const key = typeof req.body?.key === 'string' && /^[\w-]{8,64}$/.test(req.body.key) ? req.body.key : null;
  if (key) {
    const prev = await col('qr_orders').findOne({ key });
    if (prev) return res.json({ ok: true, id: String(prev.orderId || ''), ref: prev.ref, no: prev.no, duplicate: true });
  }
  if (limited(req, 'order', 6, 60 * 1000)) return bad(res, 'Too many orders, please wait a minute', 429);
  const items = await getItems();
  const lines = {}, snap = [];
  let soldOut = 0;
  for (const [id, q] of Object.entries(raw).slice(0, 40)) {
    const it = items.find((i) => i._id === id);
    const qty = Math.floor(Number(q));
    if (it && isOut(it)) { soldOut++; continue; }
    if (!it || !it.qr || CATS.find((c) => c.id === it.cat)?.staffOnly || !(qty > 0 && qty <= 20)) continue;
    const left = await stockApi.available(it);
    if (left !== null && qty > left) return bad(res, left <= 0 ? `Sorry, ${it.name} just ran out. Please remove it and order again.` : `Sorry, only ${left} ${it.name} left. Please change the quantity.`, 409);
    lines[id] = qty;
    snap.push({ id, name: it.name, te: it.te || '', price: it.price, qty });
  }
  if (!Object.keys(lines).length) return bad(res, soldOut ? 'Sorry, that item just ran out. Please choose something else.' : 'Empty order');
  const note = String(req.body?.note || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const now = new Date();
  const ref = crypto.randomBytes(12).toString('hex');
  const total = snap.reduce((a, l) => a + l.price * l.qty, 0);
  let rec;
  try {
    rec = await withTxn(async (s) => {
      const no = await nextSeq('qr', 1000, s);
      const o = await col('orders').insertOne({ table, lines, note, no, ref, at: now.getTime() }, { session: s });
      const doc = { ref, no, table, lines: snap, total, note, status: 'sent', orderId: o.insertedId, at: now.getTime(), day: dayKey(now), ...(key ? { key } : {}) };
      await col('qr_orders').insertOne(doc, { session: s });
      return doc;
    });
  } catch (e) {
    if (e.code === 11000 && key) { const prev = await col('qr_orders').findOne({ key }); if (prev) return res.json({ ok: true, ref: prev.ref, no: prev.no, duplicate: true }); }
    throw e;
  }
  await broadcast();
  await logAndNotify({ table, lines, source: 'qr', by: 'customer', title: `📱 QR order #${rec.no} · ${placeName(table)}` });
  res.json({ ok: true, id: String(rec.orderId), ref: rec.ref, no: rec.no });
}));

// The customer's confirmation page: what was ordered, from the saved order (works after a refresh).
const STATUS_TEXT = { sent: 'Sent to the counter', accepted: 'Accepted', rejected: 'Not accepted' };
app.get('/api/orders/public/:ref', wrap(async (req, res) => {
  if (!/^[a-f0-9]{24}$/.test(req.params.ref)) return bad(res, 'Order not found', 404);
  if (limited(req, 'order-view', 120, 60 * 1000)) return bad(res, 'Too many requests, please wait a minute', 429);
  const o = await col('qr_orders').findOne({ ref: req.params.ref });
  if (!o) return bad(res, 'Order not found', 404);
  res.set('Cache-Control', 'no-store').json({
    cafe: 'Palleturi Cafe', no: o.no, table: o.table, place: placeName(o.table),
    lines: o.lines.map((l) => ({ name: l.name, te: l.te, price: l.price, qty: l.qty, amount: l.price * l.qty })),
    total: o.total, note: o.note || '', status: o.status, statusText: STATUS_TEXT[o.status] || o.status,
    at: o.at, date: dayLabel(dayKey(new Date(o.at))), time: timeLabel(new Date(o.at)), updatedAt: o.updatedAt || null,
  });
}));

/* ---------------- login ---------------- */
app.post('/api/login', wrap(async (req, res) => {
  // Wrong PINs are counted in MongoDB (shared by all server instances); 8 per IP per 5 minutes.
  const ip = String(req.ip || 'unknown');
  if ((await col('attempts').countDocuments({ ip })) >= 8) return bad(res, 'Too many tries. Wait 5 minutes.', 429);
  const pin = String(req.body?.pin || '');
  const st = await getSettings();
  let role = pin === st.ownerPin ? 'owner' : pin === st.staffPin ? 'staff' : null;
  let op = null;
  if (!role && /^\d{4}$/.test(pin)) { op = await col('operators').findOne({ pin, active: true }); if (op) role = 'staff'; }
  if (!role) { await col('attempts').insertOne({ ip, at: new Date() }); return bad(res, 'Wrong PIN', 401); }
  const token = crypto.randomBytes(24).toString('hex');
  await col('sessions').insertOne({ _id: token, role, createdAt: new Date(), ...(op ? { opId: op._id, name: op.name } : {}) });
  res.json({ token, role, name: op ? op.name : role === 'owner' ? 'Owner' : 'Staff' });
}));
app.post('/api/logout', auth, wrap(async (req, res) => {
  await col('sessions').deleteOne({ _id: (req.headers.authorization || '').replace(/^Bearer /, '') });
  res.json({ ok: true });
}));

/* ---------------- counter (owner + staff) ---------------- */
// Cheap check the counter screen polls every few seconds.
app.get('/api/rev', auth, wrap(async (req, res) => {
  const st = await col('settings').findOne({ _id: 'cafe' }, { projection: { rev: 1 } });
  res.set('Cache-Control', 'no-store').json({ rev: st?.rev || 0 });
}));

app.get('/api/state', auth, wrap(async (req, res) => {
  // Read settings (and its change counter) first: if something changes while we read
  // the rest, the screen sees a newer counter on its next check and reloads again.
  const st = await getSettings();
  const [items, tables, orders] = await Promise.all([getItems(), col('tables').find().toArray(), col('orders').find().sort({ at: 1 }).toArray()]);
  const settings = { upi: st.upi, wa: st.wa, lastReport: st.lastReport, waAuto: whatsappConfigured(), lastFloat: st.lastFloat || 0, staffCollectCredit: st.staffCollectCredit !== false, creditDueDays: Number.isInteger(st.creditDueDays) ? st.creditDueDays : 7, launch: launchOut(st), devTools: DEV_TOOLS };
  // Today's closing, if the cafe was closed (difference only for the owner: staff count "blind").
  const ds = await dayState();
  const c = ds.closing, o = ds.opening;
  const opening = o ? { at: o.at, float: o.float, by: o.byName || o.by, reopen: !!o.reopen } : null;
  const closing = c ? { at: c.at, counted: c.counted, by: c.byName || c.by, ...(req.role === 'owner' ? { diff: c.diff, expected: c.expected } : {}) } : null;
  if (req.role === 'owner') Object.assign(settings, { ownerPin: st.ownerPin, staffPin: st.staffPin });
  // Today's takings, owner only (staff don't see revenue).
  let today = null;
  if (req.role === 'owner') {
    const [agg] = await col('sales').aggregate([{ $match: { day: ds.day } }, { $group: { _id: null, total: { $sum: '$total' }, bills: { $sum: 1 }, cash: { $sum: CASH_EXPR }, upi: { $sum: UPI_EXPR }, credit: { $sum: { $ifNull: ['$credit', 0] } } } }]).toArray();
    const cin = await creditApi.collectedBetween(ds.day, ds.day);
    today = { total: agg?.total || 0, bills: agg?.bills || 0, cash: agg?.cash || 0, upi: agg?.upi || 0, credit: agg?.credit || 0, creditInCash: cin.cash, creditInUpi: cin.upi };
    // Cash taken since the latest Open/Reopen: what tonight's cash check adds to the opening cash.
    if (o) {
      today.cashSalesSinceOpen = await cashSince(ds.day, o.at);
      today.creditCashSinceOpen = await creditApi.cashCollectedSince(ds.day, o.at);
    } else { today.cashSalesSinceOpen = today.cash; today.creditCashSinceOpen = cin.cash; }
    today.cashSinceOpen = today.cashSalesSinceOpen + today.creditCashSinceOpen;
  }
  res.json({
    role: req.role,
    me: { role: req.role, name: req.name, operator: !!req.op },
    perms: { collectCredit: req.role === 'owner' || (req.op ? !!req.op.canCollectCredit : st.staffCollectCredit !== false) },
    tableCount: TABLE_COUNT,
    reportHour: REPORT_HOUR,
    rev: st.rev || 0,
    today,
    dayStatus: ds.status,
    opening,
    closing,
    cats: CATS,
    items: items.map(itemOut),
    tables: Object.fromEntries(tables.map((t) => [t._id, { lines: t.lines, sent: t.sent || {}, opened: t.opened }])),
    pushKey: process.env.VAPID_PUBLIC_KEY || null,
    pending: orders.map((o) => ({ id: String(o._id), table: o.table, lines: o.lines, at: o.at, no: o.no || null, note: o.note || '' })),
    settings,
  });
}));

app.post('/api/tables/:t/lines', auth, requireOpen(), wrap(async (req, res) => {
  const t = Number(req.params.t), id = req.body?.id, d = Number(req.body?.d);
  if (!validTable(t) || !validId(id) || ![1, -1].includes(d)) return bad(res, 'Bad request');
  const it = d > 0 ? await col('items').findOne({ _id: id, deleted: { $ne: true } }) : null;
  if (d > 0 && !it) return bad(res, 'Unknown item');
  // Don't bill more than is in stock. The owner may override (force) for stock that came in but isn't entered yet.
  if (d > 0 && !(req.role === 'owner' && req.body?.force === true)) {
    const left = await stockApi.available(it);
    if (left !== null && left < 1) return res.status(409).json({ error: left <= 0 && it.stock <= 0 ? `${it.name} is out of stock` : `No more ${it.name} in stock (all ${it.stock} are on open bills)`, stock: true, canForce: req.role === 'owner' });
  }
  const key = 'lines.' + id;
  if (d > 0) {
    await col('tables').updateOne({ _id: t }, { $inc: { [key]: 1 }, $setOnInsert: { opened: Date.now() } }, { upsert: true });
  } else {
    await col('tables').updateOne({ _id: t, [key]: { $gt: 0 } }, { $inc: { [key]: -1 } });
    await col('tables').updateOne({ _id: t, [key]: { $lte: 0 } }, { $unset: { [key]: '' } });
    await col('tables').deleteOne({ _id: t, lines: {} });
    // If an already-sent item is removed, lower its "sent" count too, so adding it
    // back later counts as new and is sent again.
    const tb = await col('tables').findOne({ _id: t });
    const have = tb?.lines?.[id] || 0;
    if (tb && (tb.sent?.[id] || 0) > have) await col('tables').updateOne({ _id: t }, have ? { $set: { ['sent.' + id]: have } } : { $unset: { ['sent.' + id]: '' } });
  }
  await broadcast();
  res.json({ ok: true });
}));

// Staff tap "Send order": everything added since the last send goes to the owner.
app.post('/api/tables/:t/send', auth, requireOpen(), wrap(async (req, res) => {
  const t = Number(req.params.t);
  if (!validTable(t)) return bad(res, 'Unknown table');
  const tb = await col('tables').findOne({ _id: t });
  const fresh = {};
  for (const [id, q] of Object.entries(tb?.lines || {})) { const d = q - (tb.sent?.[id] || 0); if (d > 0) fresh[id] = d; }
  if (!Object.keys(fresh).length) return bad(res, 'Nothing new to send');
  // $max: items added while we were working stay "not sent".
  await col('tables').updateOne({ _id: t }, { $max: Object.fromEntries(Object.keys(fresh).map((id) => ['sent.' + id, tb.lines[id]])) });
  await broadcast();
  await logAndNotify({ table: t, lines: fresh, source: 'staff', by: req.role, title: `🧾 ${placeName(t)} · new order` });
  res.json({ ok: true, count: Object.values(fresh).reduce((a, q) => a + q, 0) });
}));

// Old screens (opened before the update) still call DELETE: ask them to reload.
app.delete('/api/tables/:t', auth, (req, res) => bad(res, 'The app was updated. Please reload the page and try again.', 409));

// Clearing a bill needs a reason. Every clear is kept in "voids", shown in the report,
// and the owner's phone is told, so money can't disappear without a trace.
app.post('/api/tables/:t/clear', auth, requireOpen(), wrap(async (req, res) => {
  const t = Number(req.params.t);
  if (!validTable(t)) return bad(res, 'Unknown table');
  const reason = String(req.body?.reason || '').trim().slice(0, 120);
  if (!reason) return bad(res, 'Please give a reason for clearing the bill');
  const tb = await col('tables').findOneAndDelete({ _id: t });
  if (!tb) return bad(res, 'This table has no bill', 404);
  const items = await getItems();
  const lines = Object.entries(tb.lines || {}).filter(([, q]) => q > 0).map(([id, qty]) => {
    const it = items.find((i) => i._id === id) || { name: id, price: 0 };
    return { id, name: it.name, price: it.price, qty, sent: Math.min(qty, tb.sent?.[id] || 0) };
  });
  const now = new Date();
  const v = { table: t, lines, total: lines.reduce((a, l) => a + l.price * l.qty, 0), reason, ...who(req), at: now.getTime(), day: req.day || dayKey(now), opened: tb.opened || null };
  await col('voids').insertOne(v);
  await broadcast();
  if (v.total) await notifyOwners(col, {
    title: `⚠️ ${placeName(t)} bill ${rs(v.total)} cleared by ${req.name}`,
    body: `Reason: ${reason} · ${lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}`,
    url: '/#/report', tag: `void-${t}-${v.at}`,
  });
  res.json({ ok: true, total: v.total });
}));

// Settle a bill. method: Cash | UPI | Split (cash + UPI) | Credit (customer pays later, maybe part now).
// The bill, its payment, the credit record and the stock deduction are saved in one transaction,
// and the table is taken with findOneAndDelete, so a bill can only ever be settled once.
const PAY_METHODS = ['Cash', 'UPI', 'Split', 'Credit'];
const wholeRupees = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
function parsePayment(b, total) {
  const method = PAY_METHODS.includes(b?.method) ? b.method : 'Cash';
  if (method === 'Cash') return { method, cash: total, upi: 0, credit: 0 };
  if (method === 'UPI') return { method, cash: 0, upi: total, credit: 0 };
  const cash = wholeRupees(b.cash), upi = wholeRupees(b.upi);
  if (!Number.isInteger(cash) || !Number.isInteger(upi)) return { error: 'Amounts must be whole rupees' };
  if (cash < 0 || upi < 0) return { error: 'Amounts can’t be negative' };
  if (method === 'Split') {
    if (cash + upi > total) return { error: `Cash + UPI is ${rs(cash + upi)}, more than the bill ${rs(total)}. Enter only the bill amount.` };
    if (cash + upi < total) return { error: `Cash + UPI is ${rs(cash + upi)}, ${rs(total - cash - upi)} short of the bill. Put the rest on credit if the customer pays later.` };
    if (!cash || !upi) return { error: 'For split, enter both a cash and a UPI amount' };
    return { method, cash, upi, credit: 0 };
  }
  // Credit: anything paid now is cash/UPI, the rest is owed.
  if (cash + upi >= total) return { error: 'The customer is paying everything now. Use Cash, UPI or Split instead of credit.' };
  return { method, cash, upi, credit: total - cash - upi };
}
const billLines = (tb, items) => Object.entries(tb.lines || {}).filter(([, q]) => q > 0).map(([id, qty]) => {
  const it = items.find((i) => i._id === id) || { name: id, cat: 'tea', price: 0 };
  return { id, name: it.name, cat: it.cat, price: it.price, cost: it.cost ?? null, qty };
});
const saleOut = (sale, id, extra = {}) => ({ ok: true, id: String(id), billNo: sale.billNo ?? null, total: sale.total, method: sale.method, cash: sale.cash, upi: sale.upi, credit: sale.credit || 0, ...extra });

app.post('/api/tables/:t/settle', auth, requireOpen(), wrap(async (req, res) => {
  const t = Number(req.params.t);
  if (!validTable(t)) return bad(res, 'Unknown table');
  const b = req.body || {};
  const key = typeof b.key === 'string' && /^[\w-]{8,64}$/.test(b.key) ? b.key : null;
  // Same request again (double tap, network retry): answer with the bill already saved.
  if (key) { const prev = await col('sales').findOne({ key }); if (prev) return res.json(saleOut(prev, prev._id, { duplicate: true })); }
  const items = await getItems();
  const peek = await col('tables').findOne({ _id: t });
  if (!peek) return bad(res, 'This table has no bill', 404);
  const total = billLines(peek, items).reduce((a, l) => a + l.price * l.qty, 0);
  // The screen sends the total it showed. If another phone changed the bill, stop.
  if (b.expect !== undefined && Number(b.expect) !== total) return bad(res, `The bill changed to ${rs(total)}. Please check it and settle again.`, 409);
  const pay = parsePayment(b, total);
  if (pay.error) return bad(res, pay.error);
  let customer = null;
  if (pay.method === 'Credit') {
    customer = creditApi.parseCustomer(b.customer);
    if (customer.error) return bad(res, customer.error);
  }
  const w = who(req), now = new Date();
  let out;
  try {
    out = await withTxn(async (s) => {
      const tb = await col('tables').findOneAndDelete({ _id: t }, { session: s });
      if (!tb) throw new Fail('This bill was already settled', 404);
      const lines = billLines(tb, items);
      const sum = lines.reduce((a, l) => a + l.price * l.qty, 0);
      if (sum !== total) throw new Fail(`The bill changed to ${rs(sum)}. Please check it and settle again.`, 409);
      const billNo = await nextSeq('bill', 0, s);
      const sale = { table: t, lines, total, method: pay.method, cash: pay.cash, upi: pay.upi, credit: pay.credit, billNo, at: now.getTime(), day: req.day || dayKey(now), ...w, ...(key ? { key } : {}) };
      const ins = await col('sales').insertOne(sale, { session: s });
      let cr = null;
      if (pay.method === 'Credit') {
        cr = await creditApi.createCredit({ customer, sale, saleId: ins.insertedId, paidCash: pay.cash, paidUpi: pay.upi, w, key }, s);
        await col('sales').updateOne({ _id: ins.insertedId }, { $set: { creditId: cr.creditId, customerId: cr.customer._id, customerName: cr.customer.name } }, { session: s });
      }
      const alerts = await stockApi.deductForSale(lines, String(ins.insertedId), w, s);
      return { sale, id: ins.insertedId, cr, alerts };
    });
  } catch (e) {
    if (e instanceof Fail) return bad(res, e.message, e.status);
    if (e.code === 11000 && key) { const prev = await col('sales').findOne({ key }); if (prev) return res.json(saleOut(prev, prev._id, { duplicate: true })); }
    throw e;
  }
  const { sale } = out;
  await broadcast();
  await stockApi.sendAlerts(out.alerts);
  const how = sale.method === 'Split' ? `Cash ${rs(sale.cash)} + UPI ${rs(sale.upi)}`
    : sale.method === 'Credit' ? `Credit ${rs(sale.credit)} · ${out.cr.customer.name}${sale.cash + sale.upi ? ` (paid ${rs(sale.cash + sale.upi)} now)` : ''}` : sale.method;
  await notifyOwners(col, {
    title: `${sale.method === 'Credit' ? '📒' : '✅'} ${placeName(t)} ${sale.method === 'Credit' ? 'on credit' : 'paid'} ${rs(sale.total)} · ${how}`,
    body: sale.lines.map((l) => `${l.qty} × ${l.name}`).join(', ') + ` · by ${w.byName}`,
    url: sale.method === 'Credit' ? '/#/credit' : '/#/', tag: `paid-${t}-${sale.at}`,
  });
  res.json(saleOut(sale, out.id, out.cr ? { creditId: String(out.cr.creditId), customer: out.cr.customer.name } : {}));
}));

app.post('/api/orders/:id/accept', auth, requireOpen(), wrap(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return bad(res, 'Bad order');
  // Stock check before taking the order off the queue (owner can override).
  const pend = await col('orders').findOne({ _id: new ObjectId(req.params.id) });
  if (!pend) return bad(res, 'Order already handled', 404);
  if (!(req.role === 'owner' && req.body?.force === true)) {
    for (const [id, q] of Object.entries(pend.lines || {})) {
      const it = await col('items').findOne({ _id: id });
      const left = await stockApi.available(it);
      if (left !== null && q > left) return res.status(409).json({ error: left <= 0 ? `${it.name} is out of stock. Reject the order or tell the customer.` : `Only ${left} ${it.name} left, the order wants ${q}.`, stock: true, canForce: req.role === 'owner' });
    }
  }
  const o = await col('orders').findOneAndDelete({ _id: new ObjectId(req.params.id) });
  if (!o) return bad(res, 'Order already handled', 404);
  if (o.ref) await col('qr_orders').updateOne({ ref: o.ref }, { $set: { status: 'accepted', updatedAt: Date.now(), ...who(req) } });
  // The owner was already notified when the customer ordered, so mark these as sent.
  const inc = Object.fromEntries(Object.entries(o.lines).flatMap(([id, q]) => [['lines.' + id, q], ['sent.' + id, q]]));
  await col('tables').updateOne({ _id: o.table }, { $inc: inc, $setOnInsert: { opened: Date.now() } }, { upsert: true });
  await broadcast();
  res.json({ ok: true, table: o.table });
}));

app.post('/api/orders/:id/reject', auth, wrap(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return bad(res, 'Bad order');
  const o = await col('orders').findOneAndDelete({ _id: new ObjectId(req.params.id) });
  if (o?.ref) await col('qr_orders').updateOne({ ref: o.ref }, { $set: { status: 'rejected', updatedAt: Date.now(), ...who(req) } });
  await broadcast();
  res.json({ ok: true });
}));

/* ---------------- open the cafe in the morning ---------------- */
app.post('/api/day/open', auth, wrap(async (req, res) => {
  const float = Math.round(Number(req.body?.float));
  if (!(float >= 0 && float <= 1000000)) return bad(res, 'Enter the cash in the drawer');
  const ds = await dayState();
  if (ds.status === 'open') return bad(res, 'The cafe is already open');
  if (ds.status === 'closed') return bad(res, 'The cafe was closed today. Only the owner can reopen it.');
  const day = dayKey(), now = Date.now();
  await col('openings').insertOne({ day, float, ...who(req), at: now });
  await col('settings').updateOne({ _id: 'cafe' }, { $set: { lastFloat: float } });
  await broadcast();
  await notifyOwners(col, { title: `☀️ Cafe opened · ${timeLabel(new Date(now))}`, body: `Opening cash in drawer: ${rs(float)} (by ${req.name})`, url: '/#/', tag: 'opened-' + day });
  res.json({ ok: true, float, at: now });
}));

// Owner only: reopen after closing (e.g. closed by mistake). The drawer starts from the cash counted at closing.
app.post('/api/day/reopen', auth, ownerOnly, wrap(async (req, res) => {
  const ds = await dayState();
  if (ds.status !== 'closed') return bad(res, 'The cafe is not closed');
  const now = Date.now();
  await col('openings').insertOne({ day: ds.day, float: ds.closing.counted, ...who(req), at: now, reopen: true });
  await broadcast();
  res.json({ ok: true, float: ds.closing.counted });
}));

/* ---------------- close the cafe for the day ---------------- */
// Count the cash, record it, send the day report to the owner (phone + WhatsApp).
app.post('/api/day/close', auth, wrap(async (req, res) => {
  const counted = Math.round(Number(req.body?.counted));
  // Opening cash comes from Open cafe this morning; if the cafe wasn't opened in the app, the screen asks for it.
  const ds = await dayState();
  if (ds.status !== 'open') return bad(res, ds.status === 'closed' ? 'The cafe is already closed' : 'The cafe is not open yet');
  const opened = ds.opening;
  const float = opened.float;
  if (!(counted >= 0 && counted <= 10000000)) return bad(res, 'Enter the cash in the drawer');
  if (!(float >= 0 && float <= 1000000)) return bad(res, 'Bad opening cash');
  const note = String(req.body?.note || '').trim().slice(0, 200);
  const day = ds.day;
  const sales = await col('sales').find({ day }).toArray();
  const sum = summarize(sales);
  // Physical cash only: opening cash + cash part of bills + cash collected against credit. UPI is never counted here.
  const cashSales = await cashSince(day, opened.at);
  const creditCash = await creditApi.cashCollectedSince(day, opened.at);
  const refunds = 0; // the app has no refund flow yet
  const expected = float + cashSales + creditCash - refunds;
  const closing = { day, counted, float, expected, cashSales, creditCash, refunds, diff: counted - expected, note, ...who(req), at: Date.now(), openedAt: opened?.at || null, openedBy: opened?.byName || opened?.by || null, total: sum.total, upi: sum.upi, cash: sum.cash, credit: sum.credit, bills: sum.bills };
  await col('closings').insertOne(closing);
  await col('settings').updateOne({ _id: 'cafe' }, { $set: { lastReport: day, lastFloat: float } });
  await broadcast();
  const [rep, st] = await Promise.all([buildReport(day), getSettings()]);
  const d = closing.diff;
  await notifyOwners(col, {
    title: `🔒 Cafe closed · ${rs(sum.total)} today`,
    body: `Cash ${rs(counted)} (${d === 0 ? 'matches' : d < 0 ? rs(-d) + ' short' : rs(d) + ' extra'}) · UPI ${rs(sum.upi)} · ${sum.bills} bills`,
    url: '/#/report', tag: 'closed-' + day,
  });
  let waSent = false;
  if (whatsappConfigured()) {
    const w = await sendWhatsApp(st.wa, rep.text);
    waSent = w.sent;
    if (waSent) await col('settings').updateOne({ _id: 'cafe' }, { $set: { lastAutoReport: day } });
  }
  res.json({
    ok: true, waSent, text: rep.text, link: `https://wa.me/${st.wa}?text=${encodeURIComponent(rep.text)}`,
    counted, openTables: rep.open,
    ...(req.role === 'owner' ? { expected, diff: closing.diff, float, cashSales, creditCash, total: sum.total, upi: sum.upi, cash: sum.cash, credit: sum.credit, bills: sum.bills } : {}),
  });
}));

/* ---------------- owner: phone notifications ---------------- */
app.post('/api/push/subscribe', auth, ownerOnly, wrap(async (req, res) => {
  const sub = req.body?.sub;
  const ok = sub && typeof sub.endpoint === 'string' && /^https:\/\//.test(sub.endpoint) && sub.endpoint.length < 1000 && typeof sub.keys?.p256dh === 'string' && typeof sub.keys?.auth === 'string';
  if (!ok) return bad(res, 'Bad subscription');
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  await col('push_subs').updateOne({ _id: sub.endpoint }, { $set: { sub: clean, role: 'owner', device: String(req.body?.device || '').slice(0, 80), createdAt: new Date() } }, { upsert: true });
  res.json({ ok: true, phones: await col('push_subs').countDocuments({ role: 'owner' }) });
}));
app.post('/api/push/unsubscribe', auth, wrap(async (req, res) => {
  if (typeof req.body?.endpoint === 'string') await col('push_subs').deleteOne({ _id: req.body.endpoint });
  res.json({ ok: true });
}));
app.post('/api/push/test', devOnly, auth, ownerOnly, wrap(async (req, res) => {
  if (!pushConfigured()) return bad(res, 'Notifications are not set up on the server');
  const n = await notifyOwners(col, { title: '🔔 Palleturi Cafe', body: 'Notifications are working on this phone.', url: '/#/', tag: 'test' });
  res.json({ ok: true, phones: n });
}));

/* ---------------- owner: report ---------------- */
// Day status: 'not-open' (morning, before Open cafe) → 'open' → 'closed' (after Close cafe; owner can reopen).
// "day" is the business day: a cafe opened today and still open after 12 midnight stays on
// today's day (billing, cash check, report) until Close cafe, for up to 20 hours after opening.
const LATE_MS = 20 * 60 * 60 * 1000;
async function dayState() {
  const today = dayKey();
  const [lastOpen, lastClose] = await Promise.all([
    col('openings').find().sort({ at: -1 }).limit(1).next(),
    col('closings').find().sort({ at: -1 }).limit(1).next(),
  ]);
  if (lastOpen && lastOpen.day !== today && (!lastClose || lastOpen.at > lastClose.at) && Date.now() - lastOpen.at < LATE_MS) {
    return { status: 'open', day: lastOpen.day, opening: lastOpen, closing: null };
  }
  const [opening, closing] = await Promise.all([latestOpening(today), latestClosing(today)]);
  const status = opening && (!closing || opening.at > closing.at) ? 'open' : closing ? 'closed' : 'not-open';
  return { status, day: today, opening, closing };
}
const bizDay = async () => (await dayState()).day;
// Billing, QR orders and settling only work while the cafe is open.
function requireOpen(customer = false) {
  return (req, res, next) => dayState().then((ds) => {
    if (ds.status === 'open') { req.day = ds.day; return next(); }
    if (customer) return bad(res, 'Sorry, the cafe is closed right now.', 423);
    bad(res, ds.status === 'closed' ? 'The cafe is closed for today.' + (req.role === 'owner' ? ' Reopen it to bill again.' : ' Ask the owner to reopen.') : 'Open the cafe first (Open cafe on the Tables screen).', 423);
  }, next);
}
// Cash part of a bill: the stored amount, or the whole total for old cash bills.
const CASH_EXPR = { $ifNull: ['$cash', { $cond: [{ $eq: ['$method', 'UPI'] }, 0, '$total'] }] };
const UPI_EXPR = { $ifNull: ['$upi', { $cond: [{ $eq: ['$method', 'UPI'] }, '$total', 0] }] };
async function cashSince(day, at) {
  const [a] = await col('sales').aggregate([{ $match: { day, at: { $gte: at } } }, { $group: { _id: null, cash: { $sum: CASH_EXPR } } }]).toArray();
  return a?.cash || 0;
}
const latestOpening = (day) => col('openings').find({ day }).sort({ at: -1 }).limit(1).next();
const latestClosing = (day) => col('closings').find({ day }).sort({ at: -1 }).limit(1).next();
async function buildReport(day) {
  const [sales, open] = await Promise.all([col('sales').find({ day }).toArray(), col('tables').countDocuments()]);
  const r = summarize(sales);
  const [low, closing, voids, creditIn, outst] = await Promise.all([stockApi.lowStockList(), latestClosing(day), col('voids').find({ day }).sort({ at: 1 }).toArray(), creditApi.collectedBetween(day, day), creditApi.outstandingTotal()]);
  r.creditIn = creditIn; r.outstanding = outst.amount;
  return { day, ...r, open, low, closing, voids, text: reportText(r, day, open, low, closing, voids) };
}

app.get('/api/report', auth, ownerOnly, wrap(async (req, res) => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : await bizDay();
  const st = await getSettings();
  res.json({ ...(await buildReport(day)), wa: st.wa, waAuto: whatsappConfigured() });
}));

// Cash closing history (owner): one row per Close cafe.
app.get('/api/closings', auth, ownerOnly, wrap(async (req, res) => {
  const q = {};
  const D = /^\d{4}-\d{2}-\d{2}$/;
  if (D.test(req.query.from || '') && D.test(req.query.to || '')) q.day = { $gte: req.query.from, $lte: req.query.to };
  const list = await col('closings').find(q).sort({ at: -1 }).limit(120).toArray();
  res.json({ closings: list.map((c) => ({ day: c.day, at: c.at, float: c.float, cashSales: c.cashSales ?? null, creditCash: c.creditCash || 0, refunds: c.refunds || 0, expected: c.expected, counted: c.counted, diff: c.diff, note: c.note || '', by: c.byName || c.by, openedAt: c.openedAt, openedBy: c.openedBy, total: c.total, upi: c.upi, cash: c.cash, credit: c.credit || 0, bills: c.bills })) });
}));

app.post('/api/report/send', auth, ownerOnly, wrap(async (req, res) => {
  const day = await bizDay();
  const [rep, st] = await Promise.all([buildReport(day), getSettings()]);
  const result = await sendWhatsApp(st.wa, rep.text);
  await col('settings').updateOne({ _id: 'cafe' }, { $set: { lastReport: day } });
  res.json({ ...result, link: `https://wa.me/${st.wa}?text=${encodeURIComponent(rep.text)}` });
}));

/* ---------------- owner: settings & menu ---------------- */
app.put('/api/settings', auth, ownerOnly, wrap(async (req, res) => {
  const { key } = req.body || {};
  if (key === 'staffCollectCredit') {
    await col('settings').updateOne({ _id: 'cafe' }, { $set: { staffCollectCredit: Boolean(req.body.value) } });
    await broadcast();
    return res.json({ ok: true, value: Boolean(req.body.value) });
  }
  if (key === 'creditDueDays') {
    const v = Number(req.body.value);
    if (!(Number.isInteger(v) && v >= 1 && v <= 365)) return bad(res, 'Enter days between 1 and 365');
    await col('settings').updateOne({ _id: 'cafe' }, { $set: { creditDueDays: v } });
    await broadcast();
    return res.json({ ok: true, value: v });
  }
  if (key === 'launch') {
    const v = req.body?.value || {}, set = {};
    if (v.enabled !== undefined) set.launchEnabled = Boolean(v.enabled);
    if (v.launched !== undefined) set.launched = Boolean(v.launched);
    if (v.launchAt !== undefined) {
      if (v.launchAt === null || v.launchAt === '') set.launchAt = null;
      else {
        const ts = typeof v.launchAt === 'number' ? v.launchAt : Date.parse(String(v.launchAt));
        if (!Number.isFinite(ts) || ts <= 0) return bad(res, 'Bad launch date/time');
        set.launchAt = ts;
      }
    }
    await col('settings').updateOne({ _id: 'cafe' }, { $set: set });
    await broadcast();
    return res.json({ ok: true, launch: launchOut(await getSettings()) });
  }
  let value = String(req.body?.value ?? '').trim();
  if (!['upi', 'wa', 'ownerPin', 'staffPin'].includes(key)) return bad(res, 'Unknown setting');
  if ((key === 'ownerPin' || key === 'staffPin') && !/^\d{4}$/.test(value)) return bad(res, 'PIN must be 4 digits');
  if (key === 'wa') { value = value.replace(/\D/g, ''); if (value.length === 10) value = '91' + value; if (!/^\d{11,15}$/.test(value)) return bad(res, 'Enter a valid WhatsApp number'); }
  if (key === 'upi' && value && !/^[\w.\-]{2,256}@[a-zA-Z][\w.\-]{1,64}$/.test(value)) return bad(res, 'Enter a valid UPI ID, like name@bank');
  const st = await getSettings();
  if (key === 'ownerPin' && value === st.staffPin) return bad(res, 'Owner and staff PINs must be different');
  if (key === 'staffPin' && value === st.ownerPin) return bad(res, 'Owner and staff PINs must be different');
  if ((key === 'ownerPin' || key === 'staffPin') && (await col('operators').findOne({ pin: value, active: true }))) return bad(res, 'An operator already uses that PIN');
  await col('settings').updateOne({ _id: 'cafe' }, { $set: { [key]: value } });
  await broadcast();
  res.json({ ok: true, value });
}));

app.put('/api/items/:id', auth, ownerOnly, wrap(async (req, res) => {
  const b = req.body || {}, set = {};
  if (b.name !== undefined) { const v = String(b.name).trim().slice(0, 60); if (!v) return bad(res, 'Enter the item name'); set.name = v; }
  if (b.te !== undefined) set.te = String(b.te).trim().slice(0, 60);
  if (b.price !== undefined) { const p = Math.floor(Number(b.price)); if (!(p > 0 && p <= 100000)) return bad(res, 'Enter a price above ₹0'); set.price = p; }
  if (b.cat !== undefined) { if (!CATS.find((c) => c.id === b.cat)) return bad(res, 'Pick a category'); set.cat = b.cat; if (b.cat === 'cig') set.qr = false; }
  if (b.qr !== undefined && set.qr === undefined) set.qr = Boolean(b.qr);
  if (!Object.keys(set).length) return bad(res, 'Nothing to save');
  const r = await col('items').updateOne({ _id: req.params.id, deleted: { $ne: true } }, { $set: set });
  if (!r.matchedCount) return bad(res, 'Unknown item', 404);
  await broadcast();
  res.json({ ok: true });
}));

// Delete = hide from the menu, billing, stock and QR. Past sales and reports keep it.
app.delete('/api/items/:id', auth, ownerOnly, wrap(async (req, res) => {
  const id = req.params.id;
  if (!validId(id)) return bad(res, 'Unknown item', 404);
  const onBill = await col('tables').findOne({ ['lines.' + id]: { $gt: 0 } });
  if (onBill) return bad(res, `It is on the ${placeName(onBill._id)} bill. Settle or clear that bill first.`, 409);
  await col('orders').updateMany({}, { $unset: { ['lines.' + id]: '' } });
  await col('orders').deleteMany({ lines: {} });
  const r = await col('items').updateOne({ _id: id, deleted: { $ne: true } }, { $set: { deleted: true, deletedAt: new Date(), qr: false } });
  if (!r.matchedCount) return bad(res, 'Unknown item', 404);
  await broadcast();
  res.json({ ok: true });
}));

app.post('/api/items', auth, ownerOnly, wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60), cat = req.body?.cat, price = Math.floor(Number(req.body?.price));
  if (!name || !CATS.find((c) => c.id === cat) || !(price > 0 && price <= 100000)) return bad(res, 'Enter a name, category and price');
  const last = await col('items').find().sort({ sort: -1 }).limit(1).next();
  const newId = 'x' + Date.now().toString(36);
  const doc = { _id: newId, name, te: '', cat, price, qr: cat !== 'cig', sort: (last?.sort ?? 0) + 1, ...stockDefaults(newId, cat) };
  // Optional packet-based stock: purchase unit, packets bought, pieces per packet, price per packet, alert level.
  const st = req.body?.stock;
  let purchase = null;
  if (st && typeof st === 'object' && st.track) {
    doc.track = true;
    doc.unit = String(st.unit || 'pcs').trim().slice(0, 20) || 'pcs';
    doc.packName = String(st.packName || 'packet').trim().slice(0, 20);
    const size = Math.round(Number(st.packSize || 0));
    if (!(size >= 0 && size <= 1000)) return bad(res, 'Bad pieces per packet');
    doc.packSize = size;
    const low = Math.round(Number(st.lowAt ?? doc.lowAt));
    if (!(low >= 0 && low <= 100000)) return bad(res, 'Bad low-stock alert');
    doc.lowAt = low;
    if (Number(st.packs) > 0 || Number(st.loose) > 0 || Number(st.qty) > 0) {
      purchase = stockApi.parsePurchase({ qty: st.qty, packs: st.packs, packSize: size, loose: st.loose, packPrice: st.packPrice, supplier: st.supplier }, doc);
      if (purchase.error) return bad(res, purchase.error);
    } else if (st.packPrice !== undefined && st.packPrice !== '' && st.packPrice !== null) {
      const pp = Number(st.packPrice);
      if (!(pp >= 0 && pp <= 1000000)) return bad(res, 'Bad price per packet');
      doc.packPrice = pp; if (size) doc.cost = Math.round((pp / size) * 100) / 100;
    }
  }
  await withTxn(async (s) => {
    await col('items').insertOne(doc, { session: s });
    if (purchase) await stockApi.receive(doc, purchase, who(req), s, 'Opening stock');
  });
  await broadcast();
  res.json({ ok: true, id: newId });
}));

// Development only (ENABLE_DEV_TOOLS=1): never available on the live cafe.
app.post('/api/demo/seed', devOnly, auth, ownerOnly, wrap(async (req, res) => {
  const day = dayKey();
  const items = await getItems();
  const weights = { tea: 30, masala: 14, ginger: 12, coffee: 8, lemon: 4, blacktea: 3, blackcoffee: 2, green: 2, boost: 3, milk: 3, samosa: 10, biscuits: 8, rusk: 4, bun: 6, 'cd-small': 7, 'cd-big': 3, water: 4, cookie: 6, cig10: 10, cig15: 5, cig20: 6, cig25: 3 };
  const pool = Object.entries(weights).flatMap(([id, w]) => Array(w).fill(id));
  const hourWeight = [1, 2, 2, 1, 1, 1, 1, 2, 3, 4, 6, 6, 4, 2]; // 8 AM .. 9 PM
  const slots = hourWeight.flatMap((w, h) => Array(w).fill(h + 8));
  const now = Date.now(), currentHour = hourOf();
  const sales = [];
  for (let n = 0; n < 92; n++) {
    const h = slots[Math.floor(Math.random() * slots.length)];
    if (h > currentHour) continue;
    const at = now - (currentHour - h) * 3600000 - Math.floor(Math.random() * 3000000);
    const counts = {};
    for (let j = 0, k = 1 + Math.floor(Math.random() * 4); j < k; j++) { const id = pool[Math.floor(Math.random() * pool.length)]; counts[id] = (counts[id] || 0) + 1; }
    const lines = Object.entries(counts).map(([id, qty]) => { const it = items.find((i) => i._id === id); return it && { id, name: it.name, cat: it.cat, price: it.price, qty }; }).filter(Boolean);
    sales.push({ table: 1 + Math.floor(Math.random() * TABLE_COUNT), lines, total: lines.reduce((a, l) => a + l.price * l.qty, 0), method: Math.random() < 0.6 ? 'UPI' : 'Cash', at, day, demo: true });
  }
  await col('sales').deleteMany({ day, demo: true });
  if (sales.length) await col('sales').insertMany(sales);
  res.json({ ok: true, count: sales.length });
}));

app.post('/api/reset', devOnly, auth, ownerOnly, wrap(async (req, res) => {
  await Promise.all([col('sales').deleteMany({}), col('tables').deleteMany({}), col('orders').deleteMany({}), col('order_log').deleteMany({}), col('closings').deleteMany({}), col('openings').deleteMany({}), col('voids').deleteMany({})]);
  await broadcast();
  res.json({ ok: true });
}));


/* ---------------- owner: operators (named staff logins) ---------------- */
// Each operator has their own 4-digit PIN, so bills, credit and stock changes show who did them.
// The shared staff PIN keeps working as "Staff".
const opOut = (o) => ({ id: String(o._id), name: o.name, pin: o.pin, canCollectCredit: !!o.canCollectCredit, active: !!o.active, createdAt: o.createdAt });
async function pinTaken(pin, exceptId) {
  const st = await getSettings();
  if (pin === st.ownerPin || pin === st.staffPin) return true;
  return !!(await col('operators').findOne({ pin, active: true, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }));
}
app.get('/api/operators', auth, ownerOnly, wrap(async (req, res) => {
  res.json({ operators: (await col('operators').find().sort({ active: -1, name: 1 }).toArray()).map(opOut) });
}));
app.post('/api/operators', auth, ownerOnly, wrap(async (req, res) => {
  const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), pin = String(req.body?.pin || '');
  if (!name) return bad(res, 'Enter the operator’s name');
  if (!/^\d{4}$/.test(pin)) return bad(res, 'PIN must be 4 digits');
  if (await pinTaken(pin)) return bad(res, 'That PIN is already used. Pick another.');
  await col('operators').insertOne({ name, pin, canCollectCredit: req.body?.canCollectCredit !== false, active: true, createdAt: new Date() });
  res.json({ ok: true });
}));
app.put('/api/operators/:id', auth, ownerOnly, wrap(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return bad(res, 'Unknown operator', 404);
  const id = new ObjectId(req.params.id), b = req.body || {}, set = {};
  if (b.name !== undefined) { const n = String(b.name).replace(/\s+/g, ' ').trim().slice(0, 40); if (!n) return bad(res, 'Enter the name'); set.name = n; }
  if (b.pin !== undefined) { const p = String(b.pin); if (!/^\d{4}$/.test(p)) return bad(res, 'PIN must be 4 digits'); if (await pinTaken(p, id)) return bad(res, 'That PIN is already used. Pick another.'); set.pin = p; }
  if (b.canCollectCredit !== undefined) set.canCollectCredit = Boolean(b.canCollectCredit);
  if (b.active !== undefined) {
    set.active = Boolean(b.active);
    if (set.active) { const cur = await col('operators').findOne({ _id: id }); if (cur && (await pinTaken(set.pin || cur.pin, id))) return bad(res, 'Its PIN is now used by someone else. Give it a new PIN first.'); }
  }
  const r = await col('operators').updateOne({ _id: id }, { $set: set });
  if (!r.matchedCount) return bad(res, 'Unknown operator', 404);
  if (set.active === false || set.pin) await col('sessions').deleteMany({ opId: id }); // log them out
  res.json({ ok: true });
}));

/* ---------------- nightly WhatsApp report ---------------- */
// force = called by the scheduled job (Vercel Cron), which already runs after closing.
async function nightlyCheck(force = false) {
  try {
    if (!whatsappConfigured()) return { sent: false, reason: 'not-configured' };
    if (!force && hourOf() < REPORT_HOUR) return { sent: false, reason: 'too-early' };
    const day = dayKey();
    // Claim today's send atomically so two server instances can't both send it.
    const claim = await col('settings').updateOne({ _id: 'cafe', lastAutoReport: { $ne: day } }, { $set: { lastAutoReport: day } });
    if (!claim.modifiedCount) return { sent: false, reason: 'already-sent' };
    const [rep, st] = await Promise.all([buildReport(day), getSettings()]);
    const r = await sendWhatsApp(st.wa, rep.text);
    // On failure we don't retry automatically; the owner app shows its 10 PM pop-up
    // because lastReport is still not today.
    if (r.sent) { await col('settings').updateOne({ _id: 'cafe' }, { $set: { lastReport: day } }); await broadcast(); }
    console.log(`Nightly report ${day}:`, r.sent ? 'sent' : r.reason);
    return r;
  } catch (e) { console.error('Nightly report failed', e); return { sent: false, reason: e.message }; }
}

// Vercel Cron calls this with "Authorization: Bearer <CRON_SECRET>".
app.get('/api/cron/nightly', wrap(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return bad(res, 'Forbidden', 403);
  res.json(await nightlyCheck(true));
}));

app.use('/api', (req, res) => bad(res, 'Not found', 404));

module.exports = { app, connect, nightlyCheck };
