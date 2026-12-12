// Customer credit (udhaar): bills the customer will pay later.
//
// customers        { name, mobile (10 digits | null), createdAt, by, byName }
//                  Mobile is the unique key when given. Same names are never merged.
// credits          one per bill put on credit: { customerId, name, mobile, saleId, billNo, table,
//                  lines, total, paid, balance, status: pending | partial | paid, at, day, by, byName }
// credit_payments  every rupee received against a credit: { creditId, customerId, billNo, amount,
//                  cash, upi, kind: 'sale' (paid at the counter when the bill was made) | 'collect', at, day, key, by, byName }
// The original bill (sales) and credit records are never deleted; payments only add rows.
const { ObjectId } = require('mongodb');

const MOBILE_RE = /^[6-9]\d{9}$/;
// "+91 98480 12345" → "9848012345". '' → null. Anything else → false (invalid).
function normMobile(v) {
  let d = String(v ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return MOBILE_RE.test(d) ? d : false;
}
const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const statusFor = (paid, total) => (paid >= total ? 'paid' : paid > 0 ? 'partial' : 'pending');
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const shift = (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

class Fail extends Error { constructor(msg, code = 400) { super(msg); this.status = code; } }

function registerCredit(app, { col, auth, ownerOnly, wrap, bad, broadcast, withTxn, who, dayKey, dayState, getSettings, notifyOwners, rs }) {
  async function indexes() {
    await col('customers').createIndex({ mobile: 1 }, { unique: true, partialFilterExpression: { mobile: { $type: 'string' } } });
    await col('customers').createIndex({ name: 1 });
    await col('credits').createIndex({ customerId: 1, at: 1 });
    await col('credits').createIndex({ status: 1, at: -1 });
    await col('credits').createIndex({ day: 1 });
    await col('credit_payments').createIndex({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
    await col('credit_payments').createIndex({ creditId: 1, at: 1 });
    await col('credit_payments').createIndex({ day: 1, kind: 1 });
  }

  const dueDays = async () => { const st = await getSettings(); return Number.isInteger(st.creditDueDays) ? st.creditDueDays : 7; };
  // Can this login take credit payments? Owner always; staff if the owner allowed it.
  async function canCollect(req) {
    if (req.role === 'owner') return true;
    if (req.op) return !!req.op.canCollectCredit;
    const st = await getSettings();
    return st.staffCollectCredit !== false;
  }

  // Check the customer given at checkout. { id } = existing customer, else name (+ optional mobile).
  function parseCustomer(c) {
    if (!c || typeof c !== 'object') return { error: 'Enter the customer’s name' };
    if (c.id) {
      if (!ObjectId.isValid(String(c.id))) return { error: 'Unknown customer' };
      return { id: new ObjectId(String(c.id)) };
    }
    const name = cleanName(c.name);
    const mobile = normMobile(c.mobile);
    if (mobile === false) return { error: 'Enter a 10-digit mobile number, or leave it empty' };
    if (!name) return { error: 'Enter the customer’s name' };
    return { name, mobile };
  }
  // Find or create the customer inside the bill's transaction.
  // Mobile given: that mobile's customer (one person per mobile). No mobile: always a new customer,
  // unless the operator picked an existing one (id) — names alone are never matched.
  async function resolveCustomer(pc, w, session) {
    if (pc.id) {
      const c = await col('customers').findOne({ _id: pc.id }, { session });
      if (!c) throw new Fail('Unknown customer', 404);
      return c;
    }
    const doc = { name: pc.name, mobile: pc.mobile, createdAt: new Date(), ...w };
    if (pc.mobile) {
      return col('customers').findOneAndUpdate({ mobile: pc.mobile }, { $setOnInsert: doc }, { upsert: true, returnDocument: 'after', session });
    }
    const r = await col('customers').insertOne(doc, { session });
    return { _id: r.insertedId, ...doc };
  }

  // Called from settle (inside its transaction) when the bill goes on credit.
  async function createCredit({ customer, sale, saleId, paidCash, paidUpi, w, key }, session) {
    const cust = await resolveCustomer(customer, w, session);
    const paid = paidCash + paidUpi;
    const credit = {
      customerId: cust._id, name: cust.name, mobile: cust.mobile || null,
      saleId, billNo: sale.billNo, table: sale.table, lines: sale.lines,
      total: sale.total, paid, paidAtSale: paid, balance: sale.total - paid, status: statusFor(paid, sale.total),
      at: sale.at, day: sale.day, ...w,
    };
    const r = await col('credits').insertOne(credit, { session });
    if (paid > 0) {
      await col('credit_payments').insertOne({
        creditId: r.insertedId, customerId: cust._id, billNo: sale.billNo, amount: paid, cash: paidCash, upi: paidUpi,
        kind: 'sale', at: sale.at, day: sale.day, ...(key ? { key: key + ':sale' } : {}), ...w,
      }, { session });
    }
    return { creditId: r.insertedId, customer: cust };
  }

  const creditOut = (c, due) => ({
    id: String(c._id), customerId: String(c.customerId), name: c.name, mobile: c.mobile || '', billNo: c.billNo ?? null,
    saleId: c.saleId ? String(c.saleId) : null, table: c.table, lines: c.lines, total: c.total, paid: c.paid, balance: c.balance,
    status: c.status, at: c.at, day: c.day, by: c.by, byName: c.byName || null, lastPaidAt: c.lastPaidAt || null,
    overdue: c.balance > 0 && Date.now() - c.at > due * 86400000,
  });
  const payOut = (p) => ({ id: String(p._id), creditId: String(p.creditId), billNo: p.billNo ?? null, amount: p.amount, cash: p.cash, upi: p.upi, kind: p.kind, at: p.at, day: p.day, by: p.by, byName: p.byName || null });

  async function outstandingTotal() {
    const [a] = await col('credits').aggregate([{ $match: { balance: { $gt: 0 } } }, { $group: { _id: null, amt: { $sum: '$balance' }, n: { $sum: 1 }, people: { $addToSet: '$customerId' } } }]).toArray();
    return { amount: a?.amt || 0, bills: a?.n || 0, customers: a?.people?.length || 0 };
  }
  // Money received against credit (not at the bill itself) in a range of days.
  async function collectedBetween(start, end) {
    const [a] = await col('credit_payments').aggregate([{ $match: { kind: 'collect', day: { $gte: start, $lte: end } } }, { $group: { _id: null, cash: { $sum: '$cash' }, upi: { $sum: '$upi' }, n: { $sum: 1 } } }]).toArray();
    return { cash: a?.cash || 0, upi: a?.upi || 0, count: a?.n || 0 };
  }
  // Cash taken against credit since a moment (for tonight's cash check).
  async function cashCollectedSince(day, at) {
    const [a] = await col('credit_payments').aggregate([{ $match: { kind: 'collect', day, at: { $gte: at } } }, { $group: { _id: null, cash: { $sum: '$cash' } } }]).toArray();
    return a?.cash || 0;
  }

  /* ---------- routes ---------- */
  // List credits with filters. Staff see the list (to collect); totals are for the owner.
  app.get('/api/credit', auth, wrap(async (req, res) => {
    const q = req.query, due = await dueDays(), today = dayKey();
    const match = {};
    const st = String(q.status || 'open');
    if (st === 'open') match.balance = { $gt: 0 };
    else if (['pending', 'partial', 'paid'].includes(st)) match.status = st;
    else if (st === 'overdue') { match.balance = { $gt: 0 }; match.at = { $lt: Date.now() - due * 86400000 }; }
    const period = String(q.period || 'all');
    let from = null, to = null;
    if (period === 'today') from = to = today;
    else if (period === 'week') { from = shift(today, -6); to = today; }
    else if (period === 'month') { from = shift(today, -29); to = today; }
    else if (period === 'custom' && DAY_RE.test(q.from || '') && DAY_RE.test(q.to || '')) { from = q.from; to = q.to; if (from > to) [from, to] = [to, from]; }
    if (from) match.day = { $gte: from, $lte: to };
    const text = String(q.q || '').trim().slice(0, 40);
    if (text) {
      const digits = text.replace(/\D/g, '');
      const or = [{ name: { $regex: escRe(text), $options: 'i' } }];
      if (digits.length >= 3) or.push({ mobile: { $regex: escRe(digits) } });
      if (/^#?\d+$/.test(text)) or.push({ billNo: Number(text.replace('#', '')) });
      match.$or = or;
    }
    if (q.customer && ObjectId.isValid(String(q.customer))) match.customerId = new ObjectId(String(q.customer));
    const list = await col('credits').find(match).sort({ at: -1 }).limit(300).toArray();
    const out = { credits: list.map((c) => creditOut(c, due)), dueDays: due, canCollect: await canCollect(req), from, to };
    if (req.role === 'owner') {
      const [outst, todayIn, overdue, given, inRange] = await Promise.all([
        outstandingTotal(),
        collectedBetween(today, today),
        col('credits').aggregate([{ $match: { balance: { $gt: 0 }, at: { $lt: Date.now() - due * 86400000 } } }, { $group: { _id: null, amt: { $sum: '$balance' }, n: { $sum: 1 } } }]).toArray(),
        from ? col('credits').aggregate([{ $match: { day: { $gte: from, $lte: to } } }, { $group: { _id: null, amt: { $sum: { $subtract: ['$total', { $ifNull: ['$paidAtSale', 0] }] } }, n: { $sum: 1 } } }]).toArray() : Promise.resolve([]),
        from ? collectedBetween(from, to) : Promise.resolve(null),
      ]);
      out.summary = {
        outstanding: outst.amount, openBills: outst.bills, customers: outst.customers,
        collectedToday: todayIn.cash + todayIn.upi, collectedTodayCash: todayIn.cash, collectedTodayUpi: todayIn.upi,
        overdue: overdue[0]?.amt || 0, overdueBills: overdue[0]?.n || 0,
        range: from ? { given: given[0]?.amt || 0, givenBills: given[0]?.n || 0, collected: inRange.cash + inRange.upi, cash: inRange.cash, upi: inRange.upi } : null,
      };
    }
    res.json(out);
  }));

  app.get('/api/credit/:id', auth, wrap(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return bad(res, 'Unknown credit', 404);
    const c = await col('credits').findOne({ _id: new ObjectId(req.params.id) });
    if (!c) return bad(res, 'Unknown credit', 404);
    const pays = await col('credit_payments').find({ creditId: c._id }).sort({ at: 1 }).toArray();
    res.json({ credit: creditOut(c, await dueDays()), payments: pays.map(payOut) });
  }));

  // Search customers by name or mobile, with what they owe. Used at checkout and on the Credit screen.
  app.get('/api/customers', auth, wrap(async (req, res) => {
    const text = String(req.query.q || '').trim().slice(0, 40);
    const digits = text.replace(/\D/g, '');
    const match = {};
    if (text) {
      const or = [];
      if (digits.length >= 3) or.push({ mobile: { $regex: escRe(digits) } });
      if (/[^\d\s+]/.test(text)) or.push({ name: { $regex: escRe(text), $options: 'i' } });
      if (!or.length) return res.json({ customers: [] });
      match.$or = or;
    }
    const custs = await col('customers').find(match).sort({ name: 1 }).limit(20).toArray();
    const ids = custs.map((c) => c._id);
    const owed = await col('credits').aggregate([{ $match: { customerId: { $in: ids } } }, { $group: { _id: '$customerId', balance: { $sum: '$balance' }, bills: { $sum: 1 }, open: { $sum: { $cond: [{ $gt: ['$balance', 0] }, 1, 0] } }, last: { $max: '$at' } } }]).toArray();
    const m = Object.fromEntries(owed.map((o) => [String(o._id), o]));
    res.json({ customers: custs.map((c) => ({ id: String(c._id), name: c.name, mobile: c.mobile || '', balance: m[c._id]?.balance || 0, bills: m[c._id]?.bills || 0, open: m[c._id]?.open || 0, last: m[c._id]?.last || null })) });
  }));

  app.get('/api/customers/:id', auth, wrap(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return bad(res, 'Unknown customer', 404);
    const c = await col('customers').findOne({ _id: new ObjectId(req.params.id) });
    if (!c) return bad(res, 'Unknown customer', 404);
    const due = await dueDays();
    const [credits, pays] = await Promise.all([
      col('credits').find({ customerId: c._id }).sort({ at: -1 }).limit(200).toArray(),
      col('credit_payments').find({ customerId: c._id }).sort({ at: -1 }).limit(200).toArray(),
    ]);
    res.json({
      customer: { id: String(c._id), name: c.name, mobile: c.mobile || '', createdAt: c.createdAt },
      balance: credits.reduce((a, x) => a + x.balance, 0),
      credits: credits.map((x) => creditOut(x, due)), payments: pays.map(payOut), canCollect: await canCollect(req),
    });
  }));

  // Register a walk-in customer (optional; credit checkout also creates customers).
  app.post('/api/customers', auth, wrap(async (req, res) => {
    const pc = parseCustomer({ name: req.body?.name, mobile: req.body?.mobile });
    if (pc.error) return bad(res, pc.error);
    if (pc.mobile) {
      const ex = await col('customers').findOne({ mobile: pc.mobile });
      if (ex) return bad(res, `${pc.mobile} is already saved as ${ex.name}`, 409);
    }
    try {
      const r = await col('customers').insertOne({ name: pc.name, mobile: pc.mobile, createdAt: new Date(), ...who(req) });
      res.json({ ok: true, id: String(r.insertedId) });
    } catch (e) {
      if (e.code === 11000) return bad(res, 'That mobile number is already saved', 409);
      throw e;
    }
  }));

  // Owner: fix a customer's name or mobile.
  app.put('/api/customers/:id', auth, ownerOnly, wrap(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return bad(res, 'Unknown customer', 404);
    const set = {};
    if (req.body?.name !== undefined) { const n = cleanName(req.body.name); if (!n) return bad(res, 'Enter the name'); set.name = n; }
    if (req.body?.mobile !== undefined) { const m = normMobile(req.body.mobile); if (m === false) return bad(res, 'Enter a 10-digit mobile number'); set.mobile = m; }
    try {
      const r = await col('customers').updateOne({ _id: new ObjectId(req.params.id) }, { $set: set });
      if (!r.matchedCount) return bad(res, 'Unknown customer', 404);
    } catch (e) { if (e.code === 11000) return bad(res, 'Another customer has that mobile number', 409); throw e; }
    await broadcast();
    res.json({ ok: true });
  }));

  // Take a payment against credit: full or part, cash and/or UPI.
  // creditId given: only that bill. Otherwise the customer's oldest bills are paid first.
  app.post('/api/credit/collect', auth, wrap(async (req, res) => {
    if (!(await canCollect(req))) return bad(res, 'Only the owner can take credit payments on this login', 403);
    const b = req.body || {};
    const cash = Number(b.cash || 0), upi = Number(b.upi || 0);
    if (!Number.isInteger(cash) || !Number.isInteger(upi) || cash < 0 || upi < 0) return bad(res, 'Amounts must be whole rupees, not negative');
    const amount = cash + upi;
    if (!(amount > 0 && amount <= 10000000)) return bad(res, 'Enter the amount received');
    if (!ObjectId.isValid(String(b.customerId || ''))) return bad(res, 'Pick the customer');
    const customerId = new ObjectId(String(b.customerId));
    const creditId = b.creditId ? (ObjectId.isValid(String(b.creditId)) ? new ObjectId(String(b.creditId)) : null) : undefined;
    if (creditId === null) return bad(res, 'Unknown credit');
    const key = typeof b.key === 'string' && /^[\w-]{8,64}$/.test(b.key) ? b.key : null;
    if (key && (await col('credit_payments').findOne({ key: key + ':0' }))) return res.json({ ok: true, duplicate: true });
    const ds = await dayState();
    // Cash goes into the drawer, so it needs the cafe open (tonight's cash check counts it).
    if (ds.status !== 'open' && (cash > 0 || req.role !== 'owner')) return bad(res, ds.status === 'closed' ? 'The cafe is closed. Cash payments can be taken after reopening.' : 'Open the cafe first to take cash payments.', 423);
    const w = who(req), now = new Date(), day = ds.status === 'open' ? ds.day : dayKey(now);
    let result;
    try {
      result = await withTxn(async (s) => {
        const q = { customerId, balance: { $gt: 0 } };
        if (creditId) q._id = creditId;
        const open = await col('credits').find(q, { session: s }).sort({ at: 1 }).toArray();
        const owed = open.reduce((a, c) => a + c.balance, 0);
        if (!open.length) throw new Fail('Nothing is pending for this customer', 409);
        if (amount > owed) throw new Fail(`Only ${rs(owed)} is pending. Don’t take more than that.`);
        let leftCash = cash, leftUpi = upi, i = 0;
        const paidBills = [];
        for (const c of open) {
          const take = Math.min(c.balance, leftCash + leftUpi);
          if (!take) break;
          const pc = Math.min(take, leftCash), pu = take - pc;
          leftCash -= pc; leftUpi -= pu;
          const paid = c.paid + take, bal = c.balance - take;
          // Guard on the balance we read: if someone else just took a payment, stop and retry.
          const u = await col('credits').updateOne({ _id: c._id, balance: c.balance }, { $set: { paid, balance: bal, status: statusFor(paid, c.total), lastPaidAt: now.getTime() } }, { session: s });
          if (!u.modifiedCount) throw new Fail('This credit just changed. Please try again.', 409);
          await col('credit_payments').insertOne({ creditId: c._id, customerId, billNo: c.billNo ?? null, amount: take, cash: pc, upi: pu, kind: 'collect', at: now.getTime(), day, ...(key ? { key: `${key}:${i}` } : {}), ...w }, { session: s });
          paidBills.push({ billNo: c.billNo, take, balance: bal });
          i++;
        }
        return { owedBefore: owed, owedAfter: owed - amount, paidBills, name: open[0].name };
      });
    } catch (e) {
      if (e instanceof Fail) return bad(res, e.message, e.status);
      if (e.code === 11000 && key) return res.json({ ok: true, duplicate: true });
      throw e;
    }
    await broadcast();
    await notifyOwners(col, { title: `📥 Credit paid · ${result.name} ${rs(amount)}`, body: `${cash ? 'Cash ' + rs(cash) : ''}${cash && upi ? ' + ' : ''}${upi ? 'UPI ' + rs(upi) : ''} · ${result.owedAfter ? rs(result.owedAfter) + ' still pending' : 'fully paid ✓'} · by ${w.byName}`, url: '/#/credit', tag: 'credit-' + now.getTime() });
    res.json({ ok: true, amount, cash, upi, balance: result.owedAfter, bills: result.paidBills });
  }));

  return { indexes, parseCustomer, createCredit, outstandingTotal, collectedBetween, cashCollectedSince, Fail };
}

module.exports = { registerCredit, normMobile, Fail };
