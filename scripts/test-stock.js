const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { registerStock, status } = require('../server/stock');

// Minimal in-memory MongoDB collection stub for testing server/stock.js directly.
function makeDb(initialItems = []) {
  const store = {
    items: initialItems.map((d) => ({ ...d })),
    stock_moves: [],
    tables: [],
  };

  function match(doc, query = {}) {
    for (const [k, v] of Object.entries(query)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$ne' in v && doc[k] === v.$ne) return false;
        if ('$type' in v && v.$type === 'number' && typeof doc[k] !== 'number') return false;
        if ('$exists' in v && Boolean(k in doc) !== v.$exists) return false;
      } else if (doc[k] !== v) {
        return false;
      }
    }
    return true;
  }

  function applyUpdate(doc, update) {
    if (Array.isArray(update)) {
      for (const stage of update) {
        if (stage.$set) {
          for (const [k, expr] of Object.entries(stage.$set)) {
            if (expr && typeof expr === 'object' && expr.$add) {
              const [a, b] = expr.$add;
              const av = a && a.$ifNull ? (doc[a.$ifNull[0].slice(1)] ?? a.$ifNull[1]) : a;
              doc[k] = av + b;
            } else if (expr && typeof expr === 'object' && expr.$subtract) {
              const [a, b] = expr.$subtract;
              const av = a && a.$ifNull ? (doc[a.$ifNull[0].slice(1)] ?? a.$ifNull[1]) : a;
              doc[k] = av - b;
            } else {
              doc[k] = expr;
            }
          }
        }
      }
      return;
    }
    if (update.$set) Object.assign(doc, update.$set);
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) doc[k] = (doc[k] || 0) + v;
    }
  }

  const col = (name) => ({
    find(query = {}) {
      const list = store[name].filter((d) => match(d, query)).map((d) => ({ ...d }));
      return {
        sort() { return this; },
        limit(n) { list.splice(n); return this; },
        async toArray() { return list; },
      };
    },
    async findOne(query = {}) {
      const found = store[name].find((d) => match(d, query));
      return found ? { ...found } : null;
    },
    async findOneAndUpdate(query, update, opts = {}) {
      const idx = store[name].findIndex((d) => match(d, query));
      if (idx === -1) return null;
      const before = { ...store[name][idx] };
      applyUpdate(store[name][idx], update);
      const after = { ...store[name][idx] };
      return opts.returnDocument === 'before' ? before : after;
    },
    async updateOne(query, update) {
      const doc = store[name].find((d) => match(d, query));
      if (doc) applyUpdate(doc, update);
      return { matchedCount: doc ? 1 : 0 };
    },
    async insertOne(doc) {
      store[name].push({ ...doc });
      return { insertedId: doc._id || String(store[name].length) };
    },
    async insertMany(docs) {
      for (const d of docs) store[name].push({ ...d });
      return { insertedCount: docs.length };
    },
    aggregate() {
      return { async toArray() { return []; } };
    },
  });

  return { store, col };
}

function makeHarness(initialItems) {
  const { store, col } = makeDb(initialItems);
  const routes = {};
  const app = {
    get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); },
    post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); },
    put: (p, ...h) => { routes[`PUT ${p}`] = h.at(-1); },
  };
  const stockApi = registerStock(app, {
    col,
    auth: (req, res, next) => next(),
    ownerOnly: (req, res, next) => next(),
    wrap: (fn) => fn,
    bad: (res, error, code = 400) => { res.statusCode = code; res.body = { error }; return res; },
    broadcast: async () => {},
    notifyOwners: async () => {},
    dayKey: () => '2026-12-12',
    withTxn: (fn) => fn(undefined),
    who: (req) => ({ by: req.role || 'owner', byName: req.name || 'Owner' }),
  });

  async function call(methodPath, params = {}, body = {}) {
    const res = { statusCode: 200, body: null, json(b) { this.body = b; return this; } };
    await routes[methodPath]({ params, body, role: 'owner', name: 'Owner' }, res);
    return res;
  }

  return { store, stockApi, call };
}

describe('Palleturi Cafe Stock Management', () => {
  it('Test 1: Existing stock = 25 packets, purchase 10 packets -> 35 packets', async () => {
    const { store, call } = makeHarness([
      { _id: 'rusk', name: 'Rusk', cat: 'snacks', price: 5, track: true, stock: 25, lowAt: 5, unit: 'packets', packName: '', packSize: 0 },
    ]);
    const res = await call('POST /api/stock/:id/in', { id: 'rusk' }, { qty: 10, packSize: 0, packPrice: 4, purchaseDate: '2026-12-12', supplier: 'Ravi' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.stock, 35);
    assert.equal(store.items[0].stock, 35);
    assert.equal(store.stock_moves[0].type, 'in');
    assert.equal(store.stock_moves[0].before, 25);
    assert.equal(store.stock_moves[0].qty, 10);
    assert.equal(store.stock_moves[0].after, 35);
    assert.equal(store.stock_moves[0].byName, 'Owner');
  });

  it('Test 2: Existing stock = 35 packets, physical count = 32 -> 32 packets (not 67)', async () => {
    const { store, call } = makeHarness([
      { _id: 'rusk', name: 'Rusk', cat: 'snacks', price: 5, track: true, stock: 35, lowAt: 5, unit: 'packets', packName: '', packSize: 0 },
    ]);
    const res = await call('POST /api/stock/:id/count', { id: 'rusk' }, { actual: 32, reason: 'Physical count' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.stock, 32);
    assert.equal(res.body.diff, -3);
    assert.equal(store.items[0].stock, 32);
    assert.equal(store.stock_moves[0].type, 'count');
    assert.equal(store.stock_moves[0].before, 35);
    assert.equal(store.stock_moves[0].after, 32);
  });

  it('Test 3: Packet purchase (2 x 20 = 40 biscuits) + customer buys 3 -> 37 biscuits', async () => {
    const { store, stockApi, call } = makeHarness([
      { _id: 'biscuit', name: 'Biscuit', cat: 'snacks', price: 5, track: true, stock: null, lowAt: 10, unit: 'pcs', packName: 'packet', packSize: 20 },
    ]);
    const addRes = await call('POST /api/stock/:id/in', { id: 'biscuit' }, { packs: 2, packSize: 20, packPrice: 80 });
    assert.equal(addRes.body.stock, 40);
    await stockApi.deductForSale([{ id: 'biscuit', qty: 3 }], 'sale-1', { by: 'staff', byName: 'Staff' });
    assert.equal(store.items[0].stock, 37);
    const saleMove = store.stock_moves.find((m) => m.type === 'sale');
    assert.equal(saleMove.before, 40);
    assert.equal(saleMove.qty, -3);
    assert.equal(saleMove.after, 37);
  });

  it('Test 4: Existing stock = 5 packets, low-stock threshold = 5 -> Low Stock', () => {
    assert.equal(status({ track: true, stock: 5, lowAt: 5 }), 'low');
  });

  it('Test 5: Stock = 0 -> Out of Stock', () => {
    assert.equal(status({ track: true, stock: 0, lowAt: 5 }), 'out');
  });

  it('Test 6: Product stock never configured -> Stock Not Set (not Low Stock or Out)', () => {
    assert.equal(status({ track: true, stock: null, lowAt: 5 }), 'unset');
    assert.equal(status({ track: false, stock: null, lowAt: 5 }), 'untracked');
  });

  it('Test 7: Stock state persists across reloads (GET /api/stock returns updated DB values)', async () => {
    const { call } = makeHarness([
      { _id: 'rusk', name: 'Rusk', cat: 'snacks', price: 5, track: true, stock: 25, lowAt: 5, unit: 'packets', packName: '', packSize: 0 },
    ]);
    await call('POST /api/stock/:id/in', { id: 'rusk' }, { qty: 10, packSize: 0 });
    const getRes = await call('GET /api/stock');
    assert.equal(getRes.body.items[0].stock, 35);
    assert.equal(getRes.body.items[0].status, 'ok');
  });

  it('Test 8: Duplicate sale deduction prevented & refund restores stock once', async () => {
    const { store, stockApi } = makeHarness([
      { _id: 'biscuit', name: 'Biscuit', cat: 'snacks', price: 5, track: true, stock: 40, lowAt: 5, unit: 'pcs', packName: 'packet', packSize: 20 },
    ]);
    // Deduct for sale-99 twice: second call must be a no-op
    await stockApi.deductForSale([{ id: 'biscuit', qty: 3 }], 'sale-99', { by: 'staff', byName: 'Staff' });
    await stockApi.deductForSale([{ id: 'biscuit', qty: 3 }], 'sale-99', { by: 'staff', byName: 'Staff' });
    assert.equal(store.items[0].stock, 37);

    // Refund restores once; second refund call for same ref is a no-op
    await stockApi.restoreForRefund([{ id: 'biscuit', qty: 3 }], 'sale-99', { by: 'owner', byName: 'Owner' });
    await stockApi.restoreForRefund([{ id: 'biscuit', qty: 3 }], 'sale-99', { by: 'owner', byName: 'Owner' });
    assert.equal(store.items[0].stock, 40);
  });
});
