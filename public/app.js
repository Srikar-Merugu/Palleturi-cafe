/* Palleturi Cafe — counter app + customer QR menu.
   Data lives in MongoDB behind the Express API in /server. The counter screen
   gets live updates over Server-Sent Events (/api/events). */

/* ---------------- state ---------------- */
let S = null;          // counter state from /api/state
let M = null;          // customer menu from /api/menu
let R = null;          // report from /api/report
let role = null;
let token = null;
try { token = localStorage.getItem('palleturi.token'); } catch (e) {}

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA');
const item = id => (S || M)?.items.find(i => i.id === id);
const tname = t => (+t === 0 ? 'Parcel' : 'Table ' + t);
const linesTotal = lines => Object.entries(lines || {}).reduce((a, [id, q]) => a + (item(id)?.price || 0) * q, 0);
const linesCount = lines => Object.values(lines || {}).reduce((a, q) => a + q, 0);
const mins = ts => Math.max(0, Math.floor((Date.now() - ts) / 60000));
const ago = ts => { const m = mins(ts); return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; };
const timeStr = d => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const hourLabel = h => `${h % 12 || 12} ${h >= 12 ? 'PM' : 'AM'}`;
// A fresh id for one payment / order, so a double tap or a retry is saved only once.
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12)).replace(/[^\w-]/g, '');
const whoName = x => x.byName || x.by || '';

/* ---------------- icons (inline SVG, stroke = currentColor) ---------------- */
const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  chart: '<path d="M3 20h18"/><path d="M6 16v-5M11 16V6M16 16v-8M20 16v-3"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20.5h.01M17.5 20.5H21V17"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  lock: '<rect x="4.5" y="11" width="15" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  receipt: '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21V3z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/><path d="M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10v4M18 10v4"/>',
  back: '<path d="m14.5 18-6-6 6-6"/>',
  send: '<path d="M21 3 10 14"/><path d="M21 3 14.5 21l-4.5-7-7-4.5L21 3z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  power: '<path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  cup: '<path d="M4 9.5h12V14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9.5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5c-.8.9.8 1.6 0 2.5M12 3.5c-.8.9.8 1.6 0 2.5"/>',
  samosa: '<path d="M12 4 3.5 19h17L12 4z"/><path d="M8.5 15h7M10 11.5h4"/>',
  bottle: '<path d="M10 2.5h4V5l1.6 2.6V20a1.8 1.8 0 0 1-1.8 1.8h-3.6A1.8 1.8 0 0 1 8.4 20V7.6L10 5V2.5z"/><path d="M8.4 12h7.2M8.4 16h7.2"/>',
  cookie: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="9" r=".9" fill="currentColor"/><circle cx="14.5" cy="9.5" r=".9" fill="currentColor"/><circle cx="9.5" cy="14.5" r=".9" fill="currentColor"/><circle cx="15" cy="14.5" r=".9" fill="currentColor"/>',
  book: '<path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2V4.5z"/><path d="M5 18a2 2 0 0 1 2-2h11"/><path d="M9 8.5h5"/>',
  split: '<path d="M12 3v6"/><path d="M12 9 6 15v6M12 9l6 6v6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  printer: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  cig: '<rect x="2.5" y="13" width="15" height="4" rx="1"/><path d="M13.5 13v4"/><path d="M20.5 13v4M18.5 4.5c0 2 2 2 2 4M16.5 6.5c0 1.5 1 2 1 3"/>',
};
const CAT_ICON = { tea: 'cup', snacks: 'samosa', drinks: 'bottle', cookies: 'cookie', cig: 'cig' };

/* ---------------- phone notifications (owner) ---------------- */
// pushState: 'unknown' | 'on' | 'off' | 'blocked' | 'ios-install' | 'unsupported'
let swReg = null, pushState = 'unknown';
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToU8 = s => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const deviceName = () => { const ua = navigator.userAgent; return /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iPhone' : /mac/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : 'Browser'; };

async function checkPush() {
  try {
    if (!pushSupported() || !swReg) pushState = isIOS && !isStandalone() ? 'ios-install' : 'unsupported';
    else if (Notification.permission === 'denied') pushState = 'blocked';
    else pushState = (await swReg.pushManager.getSubscription()) ? 'on' : 'off';
  } catch (e) { pushState = 'unsupported'; }
  if (S && !$('#modal').innerHTML) render();
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(r => { swReg = r; checkPush(); }).catch(() => checkPush());
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.open) location.href = e.data.open; });
} else { checkPush(); }

async function enablePush() {
  if (!S.pushKey) return toast('Notifications are not set up on the server yet');
  if (!pushSupported() || !swReg) return toast(isIOS ? 'On iPhone, add the app to the Home Screen first' : 'This browser can’t show notifications');
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { pushState = perm === 'denied' ? 'blocked' : 'off'; render(); return toast('Notifications were not allowed'); }
    const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(S.pushKey) });
    await api('/api/push/subscribe', { method: 'POST', body: { sub: sub.toJSON(), device: deviceName() } });
    pushState = 'on'; render(); toast('Order alerts are on for this phone');
  } catch (e) { toast(e.message || 'Could not turn on notifications'); }
}
async function disablePush() {
  try {
    const sub = swReg && await swReg.pushManager.getSubscription();
    if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
  } catch (e) {}
  pushState = 'off'; render(); toast('Order alerts turned off on this phone');
}
function pushCard() {
  const msg = {
    on: `<p class="sub">${ico('check', 16)} <b style="color:var(--green)">On.</b> This phone gets a notification for every staff order, QR order and paid bill, even when the app is closed.</p>
         <div class="row"><button class="btn ghost" data-act="push-off">Turn off</button></div>`,
    off: `<p class="sub">Get a notification on this phone for every order and paid bill, even when the app is closed.</p>
          <button class="btn gold" data-act="push-on">${ico('bell', 18)} Turn on order alerts</button>`,
    blocked: `<p class="sub">Notifications are blocked for this site. Allow them in the browser’s site settings (tap the lock icon next to the address), then reload.</p>`,
    'ios-install': `<p class="sub">On iPhone: tap <b>Share</b> → <b>Add to Home Screen</b>, open <b>Palleturi</b> from the home screen, log in, and turn on alerts here.</p>`,
    unsupported: `<p class="sub">This browser can’t show notifications. Use Chrome on Android, or Safari on iPhone with the app added to the Home Screen.</p>`,
    unknown: `<p class="sub">Checking…</p>`,
  };
  return `<h2>Order alerts on this phone</h2>${msg[pushState] || msg.unknown}`;
}
function pushBanner() {
  let hidden = false; try { hidden = localStorage.getItem('palleturi.pushBanner') === 'hide'; } catch (e) {}
  if (role !== 'owner' || hidden || !['off', 'ios-install'].includes(pushState) || !S.pushKey) return '';
  return `<div class="alert-banner">${ico('bell', 22)}
    <div class="txt"><b>Get every order on your phone</b><div class="sub">${pushState === 'off' ? 'Staff orders, QR orders and paid bills — even when the app is closed.' : 'On iPhone, first add Palleturi to the Home Screen (Share → Add to Home Screen).'}</div></div>
    ${pushState === 'off' ? `<button class="btn gold small" data-act="push-on">Turn on</button>` : ''}
    <button class="x" data-act="push-hide" aria-label="Hide">×</button></div>`;
}


/* ---------------- stock (owner) ---------------- */
let STK = null, stockTab = 'items', stockFilter = 'all', stockQ = '', stkItem = null, stkMoves = null, stkMode = 'in';
const STATUS_LABEL = { ok: 'In Stock', low: 'Low Stock', out: 'Out of Stock', unset: 'Stock Not Set', untracked: 'Stock Not Set' };
const MOVE_LABEL = { in: 'Purchased', sale: 'Sold', count: 'Stock Correction', remove: 'Removed', refund: 'Refund' };
// "39 pcs" → "1 packet + 19 pcs" when the item is bought in packets.
const inPacks = i => i.packSize > 0 && i.stock > 0 ? `${Math.floor(i.stock / i.packSize)} ${esc(i.packName || 'pack')}${Math.floor(i.stock / i.packSize) === 1 ? '' : 's'}${i.stock % i.packSize ? ` + ${i.stock % i.packSize}` : ''}` : '';
const fmtQty = (n, unit) => `${n} ${unit}`;
const todayDateStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowDateTimeStr = () => { const d = new Date(); return `${todayDateStr()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const agoDays = ts => { if (!ts) return 'never'; const d = Math.floor((Date.now() - ts) / 86400000); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };
const whenStr = ts => { const d = new Date(ts); return dayKey(d) === dayKey() ? timeStr(d) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' + timeStr(d); };
async function loadStock() { try { STK = await api('/api/stock'); if (stkItem) stkItem = STK.items.find(i => i.id === stkItem.id) || null; } catch (e) { toast(e.message); } }

function viewStock() {
  if (!STK) return `<div class="page-head"><h1>Stock</h1></div><p class="sub">Loading…</p>`;
  const tracked = STK.items.filter(i => i.track);
  const n = s => tracked.filter(i => i.status === s).length;
  const unsetCount = n('unset');
  const value = tracked.reduce((a, i) => a + (i.cost && i.stock > 0 ? i.cost * i.stock : 0), 0);
  const q = stockQ.trim().toLowerCase();
  const list = tracked.filter(i => (stockFilter === 'all' || i.status === stockFilter) && (!q || i.name.toLowerCase().includes(q)));
  const chip = (id, label, count) => `<button data-act="stk-filter" data-f="${id}" class="${stockFilter === id ? 'on' : ''}">${label}${count ? `<span class="cnt">${count}</span>` : ''}</button>`;
  const head = `
    <div class="page-head">
      <div><h1>Stock</h1><div class="sub">Simple stock management: record purchases or correct current stock</div></div>
      <div class="head-r">
        <div class="seg">
          <button data-act="stk-tab" data-tab="items" class="${stockTab === 'items' ? 'on' : ''}">Items</button>
          <button data-act="stk-tab" data-tab="purchases" class="${stockTab === 'purchases' ? 'on' : ''}">Purchases</button>
          <button data-act="stk-tab" data-tab="history" class="${stockTab === 'history' ? 'on' : ''}">History</button>
        </div>
        <button class="btn gold" data-act="add-item">${ico('plus', 16)} New product</button>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="ico">${ico('box')}</div><div><div class="k">All products</div><b>${tracked.length}</b></div></div>
      <div class="kpi ${n('low') ? 'hot' : ''}"><div class="ico">${ico('bell')}</div><div><div class="k">Low stock</div><b>${n('low')}</b></div></div>
      <div class="kpi ${n('out') ? 'danger' : ''}"><div class="ico">${ico('box')}</div><div><div class="k">Out of stock</div><b>${n('out')}</b></div></div>
      <div class="kpi brand"><div class="ico">${ico('cash')}</div><div><div class="k">Stock value (buying price)</div><b>${value ? rs(Math.round(value)) : '—'}</b></div></div>
    </div>`;
  if (stockTab === 'history') {
    return head + `<div class="panel"><h2>Stock movement history</h2><p class="sub" style="margin-top:-6px">Every purchase, stock correction and removal: previous, change, new quantity, reason and who updated it. (Click any product to see its sales too.)</p>
      ${STK.moves.length ? auditTable(STK.moves) : `<p class="sub">No stock changes yet. Tap <b>Update Stock</b> on any product to start.</p>`}</div>`;
  }
  if (stockTab === 'purchases') {
    const spent = STK.purchases.reduce((a, m) => a + (m.bill || 0), 0);
    return head + `<div class="panel"><h2>Purchase history</h2><p class="sub" style="margin-top:-6px">Last ${STK.purchases.length} purchases${spent ? ` · ${rs(Math.round(spent))} spent` : ''}</p>
      ${STK.purchases.length ? `<div class="tbl-wrap"><table class="list grid-tbl"><thead><tr><th>Date</th><th>Product</th><th>Bought</th><th class="r">Total qty</th><th class="r">Price / packet</th><th class="r">Total cost</th><th>Supplier</th><th>By</th></tr></thead><tbody>
        ${STK.purchases.map(m => `<tr><td>${whenStr(m.at)}</td><td><b>${esc(m.name)}</b></td><td>${m.packs ? `${m.packs} × ${m.packSize}${m.loose ? ` + ${m.loose}` : ''}` : '—'}</td><td class="r">${m.qty}</td><td class="r">${m.packPrice != null ? rs(m.packPrice) : '—'}</td><td class="r">${m.bill != null ? rs(m.bill) : '—'}</td><td>${esc(m.supplier || '')}</td><td>${esc(whoName(m))}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="sub">No purchases yet.</p>'}</div>`;
  }
  return head + `
    ${unsetCount ? `<div class="alert-banner">${ico('box', 22)}<div class="txt"><b>${unsetCount} product${unsetCount === 1 ? ' has' : 's have'} stock not set</b><div class="sub">Tap <b>Update Stock</b> to record a purchase or enter the actual quantity available.</div></div></div>` : ''}
    <div class="stk-bar">
      <div class="cats">${chip('all', 'All Products', tracked.length)}${chip('low', 'Low Stock', n('low'))}${chip('out', 'Out of Stock', n('out'))}${chip('unset', 'Stock Not Set', unsetCount)}</div>
      <label class="search">${ico('search', 18)}<input id="stk-search" type="search" placeholder="Search products…" value="${esc(stockQ)}" autocomplete="off" aria-label="Search products"></label>
    </div>
    <div class="stk-list" id="stk-list">${stockRows(list)}</div>`;
}
function stockRows(list) {
  if (!list.length) return `<div class="panel sub" style="text-align:center">No matching products.</div>`;
  return list.map(i => {
    const isUnset = !i.track || i.stock === null;
    const stClass = isUnset ? 'unset' : i.status;
    const unitLabel = esc(i.unit || 'pcs');
    const metaParts = [
      `Selling Price: ${rs(i.price)} / ${esc(singular(i.unit || 'pc'))}`,
      i.track && i.lowAt > 0 ? `Low alert: ${i.lowAt} ${unitLabel}` : '',
      i.status === 'low' ? `⚠️ Low Stock` : '',
    ].filter(Boolean);
    return `
    <div class="srow st-${stClass} cat-${esc(i.cat)}">
      <span class="ic">${ico(CAT_ICON[i.cat] || 'box', 20)}</span>
      <button class="nm" data-act="stk-open" data-id="${i.id}"><b>${esc(i.name)}</b><span class="meta">${metaParts.join(' · ')}</span></button>
      <div class="qty">${isUnset
        ? `<span class="sub">Stock not set</span>`
        : `<b>${i.stock}</b> <span>${unitLabel}</span>${inPacks(i) ? `<div class="meta">${inPacks(i)}</div>` : ''}`}</div>
      <span class="chip">${STATUS_LABEL[stClass]}</span>
      <div class="acts"><button class="btn small gold" data-act="stk-update" data-id="${i.id}">Update Stock</button><button class="btn small ghost ico-btn" data-act="item-edit" data-id="${i.id}" aria-label="Edit or delete ${esc(i.name)}" title="Edit name, price or delete">${ico('edit', 16)}</button></div>
    </div>`;
  }).join('');
}
function auditTable(moves) {
  return `<div class="tbl-wrap"><table class="list grid-tbl audit"><thead><tr><th>Date & time</th><th>Product</th><th>Operation</th><th class="r">Previous</th><th class="r">Added / Removed</th><th class="r">New Qty</th><th>Reason</th><th>Updated By</th></tr></thead><tbody>
    ${moves.map(m => `<tr class="mv-${m.type}"><td>${whenStr(m.at)}</td><td><b>${esc(m.name)}</b></td><td><span class="mt">${MOVE_LABEL[m.type] || m.type}</span></td><td class="r">${m.before ?? '—'}</td><td class="r ${m.qty < 0 ? 'neg' : 'pos'}">${m.qty > 0 ? '+' : ''}${m.qty}</td><td class="r"><b>${m.after}</b></td><td>${esc(m.reason || (m.type === 'in' ? 'Purchase' : m.type === 'sale' ? 'Sold' : ''))}${m.type === 'count' && m.before != null && m.qty ? ` <span class="sub">(${m.qty < 0 ? -m.qty + ' missing' : m.qty + ' extra'})</span>` : ''}</td><td>${esc(whoName(m))}</td></tr>`).join('')}
  </tbody></table></div>`;
}

/* pop-ups */
function stkFind(id) { return STK && STK.items.find(i => i.id === id); }
function openUpdateStock(id, mode = 'in') {
  const it = stkFind(id); if (!it) return;
  stkMode = mode;
  const pn = esc(it.packName || 'packet');
  const unitLabel = esc(it.unit || 'pcs');
  const isUnset = !it.track || it.stock === null;
  const curLabel = isUnset ? 'Stock not set' : fmtQty(it.stock, unitLabel);
  const usePacks = it.packSize > 0;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left wide" role="dialog" aria-label="Update Stock">
    <h1>Update Stock</h1>
    <div class="sub" style="margin-bottom:14px"><b>${esc(it.name)}</b> · Current: <b>${curLabel}</b></div>
    <div class="seg" style="margin-bottom:16px;width:100%">
      <button type="button" data-act="stk-mode" data-m="in" data-id="${id}" class="${mode === 'in' ? 'on' : ''}" style="flex:1">Option A: Purchased New Stock</button>
      <button type="button" data-act="stk-mode" data-m="count" data-id="${id}" class="${mode === 'count' ? 'on' : ''}" style="flex:1">Option B: Correct Current Stock</button>
    </div>
    ${mode === 'in' ? `
      <p class="sub" style="margin:-4px 0 12px">Use this when you buy new products and bring them into the shop. It <b>adds</b> to your existing stock.</p>
      <label class="qr-row" style="margin:0 0 12px"><input type="checkbox" class="switch" id="stk-usepacks" ${usePacks ? 'checked' : ''}><span>Bought in ${pn}s with multiple ${unitLabel} inside</span></label>
      <div id="stk-pack-fields" style="${usePacks ? '' : 'display:none'}">
        <div class="grid2">
          <div class="field"><label for="stk-packs">Number of ${pn}s purchased</label><input id="stk-packs" inputmode="numeric" placeholder="0"></div>
          <div class="field"><label for="stk-size">Pieces per ${pn}</label><input id="stk-size" inputmode="numeric" value="${it.packSize || ''}" placeholder="e.g. 20"></div>
          <div class="field"><label for="stk-loose">Loose ${unitLabel} (optional)</label><input id="stk-loose" inputmode="numeric" placeholder="0"></div>
          <div class="field"><label for="stk-pprice">Purchase price per ${pn} (₹)</label><input id="stk-pprice" inputmode="decimal" value="${it.packPrice ?? ''}" placeholder="e.g. 80"></div>
        </div>
      </div>
      <div id="stk-direct-fields" style="${usePacks ? 'display:none' : ''}">
        <div class="grid2">
          <div class="field"><label for="stk-qty">Quantity purchased (${unitLabel})</label><input id="stk-qty" inputmode="numeric" placeholder="0"></div>
          <div class="field"><label for="stk-uprice">Purchase price per ${esc(singular(it.unit || 'pc'))} (₹, optional)</label><input id="stk-uprice" inputmode="decimal" value="${it.packPrice ?? it.cost ?? ''}" placeholder="e.g. 4"></div>
        </div>
      </div>
      <div class="change ok" id="stk-total"><span>New Stock</span><b>${isUnset ? '0' : it.stock} ${unitLabel}</b></div>
      <div class="grid2">
        <div class="field"><label for="stk-pdate">Purchase date</label><input id="stk-pdate" type="date" value="${todayDateStr()}"></div>
        <div class="field"><label for="stk-supplier">Supplier name (optional)</label><input id="stk-supplier" placeholder="e.g. Ravi Agencies" maxlength="60"></div>
      </div>
      <div class="field"><label for="stk-bill">Total paid (₹, optional)</label><input id="stk-bill" inputmode="decimal" placeholder="auto-calculated from price"></div>
      <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="stk-save" data-act="stk-in-save" data-id="${id}" disabled>Add Purchased Stock</button></div>
    ` : `
      <p class="sub" style="margin:-4px 0 12px">Use this when you physically check the shop and want to <b>set</b> the actual available stock.</p>
      <div class="grid2">
        <div class="field"><label>System Stock</label><div class="ipt ro">${curLabel}</div></div>
        <div class="field"><label for="stk-actual">Actual available quantity (${unitLabel})</label><input id="stk-actual" inputmode="numeric" placeholder="0"></div>
      </div>
      <div class="change" id="stk-diff"><span>Difference</span><b>—</b></div>
      <div class="grid2">
        <div class="field"><label for="stk-why">Reason for correction (optional)</label><input id="stk-why" maxlength="120" placeholder="e.g. physical count, damaged"></div>
        <div class="field"><label for="stk-cdt">Date and time</label><input id="stk-cdt" type="datetime-local" value="${nowDateTimeStr()}"></div>
      </div>
      <div id="stk-confirm-box" class="alert-banner" style="display:none;margin-bottom:14px"></div>
      <div class="row" id="stk-count-actions"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="stk-save" data-act="stk-count-confirm" data-id="${id}" disabled>Update Stock</button></div>
    `}
  </div></div>`;
  if (mode === 'in') {
    $(usePacks ? '#stk-packs' : '#stk-qty')?.focus();
  } else {
    $('#stk-actual')?.focus();
  }
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const singular = u => u.replace(/s$/, '');
const numIn = id => parseInt(($('#' + id)?.value || '').replace(/\D/g, ''), 10) || 0;
function stockInTotal() {
  const it = stkFind($('#stk-save')?.dataset.id); if (!it) return 0;
  const usePacks = $('#stk-usepacks')?.checked;
  let total = 0, label = 'Adding';
  if (usePacks) {
    const packs = numIn('stk-packs'), size = numIn('stk-size'), loose = numIn('stk-loose');
    total = packs * size + loose;
    if (packs) label = `${packs} × ${size}${loose ? ` + ${loose}` : ''}`;
    $('#stk-save').disabled = !total || (packs > 0 && !size);
    const pp = parseFloat($('#stk-pprice')?.value || '');
    const billBox = $('#stk-bill');
    if (pp > 0 && size && !billBox.dataset.typed) billBox.value = Math.round((packs * pp + (loose * pp) / size) * 100) / 100 || '';
  } else {
    total = numIn('stk-qty');
    $('#stk-save').disabled = !total;
    const up = parseFloat($('#stk-uprice')?.value || '');
    const billBox = $('#stk-bill');
    if (up > 0 && total && !billBox.dataset.typed) billBox.value = Math.round(total * up * 100) / 100 || '';
  }
  const existing = it.stock || 0;
  const after = existing + total;
  const unitLabel = esc(it.unit || 'pcs');
  $('#stk-total').innerHTML = `<span>${label}: +${total} ${unitLabel}</span><b>${total ? `${existing} + ${total} = ${after} ${unitLabel}` : `${existing} ${unitLabel}`}</b>`;
  return total;
}
function countDiff() {
  const it = stkFind($('#stk-save')?.dataset.id); if (!it) return;
  const raw = ($('#stk-actual').value || '').replace(/\D/g, ''), box = $('#stk-diff');
  $('#stk-save').disabled = raw === '';
  if ($('#stk-confirm-box')) $('#stk-confirm-box').style.display = 'none';
  if ($('#stk-count-actions')) $('#stk-count-actions').style.display = '';
  if (raw === '' || it.stock === null || !it.track) { box.className = 'change'; box.innerHTML = `<span>New Stock</span><b>${raw === '' ? '—' : `${raw} ${esc(it.unit)}`}</b>`; return; }
  const d = parseInt(raw, 10) - it.stock;
  box.className = 'change ' + (d < 0 ? 'short' : 'ok');
  box.innerHTML = d === 0 ? `<span>Matches</span><b>✓</b>` : d < 0 ? `<span>Difference</span><b>-${-d} ${esc(it.unit)}</b>` : `<span>Difference</span><b>+${d} ${esc(it.unit)}</b>`;
}
function confirmCountSave(id) {
  const it = stkFind(id); if (!it) return;
  const raw = ($('#stk-actual').value || '').replace(/\D/g, '');
  if (raw === '') return;
  const actual = parseInt(raw, 10);
  const curText = !it.track || it.stock === null ? 'not set' : it.stock;
  const box = $('#stk-confirm-box');
  box.innerHTML = `<div class="txt"><b>Current stock is ${curText}. You are updating it to ${actual}. Continue?</b>
    <div class="row" style="margin-top:10px"><button type="button" class="btn small ghost" data-act="stk-count-cancel">No, edit</button><button type="button" class="btn small gold" data-act="stk-count-save" data-id="${id}">Yes, Continue</button></div></div>`;
  box.style.display = '';
  $('#stk-count-actions').style.display = 'none';
}
async function openStockItem(id) {
  stkItem = stkFind(id); if (!stkItem) return;
  stkMoves = null; renderStockItem();
  try { stkMoves = (await api(`/api/stock/${id}/moves`)).moves; } catch (e) { stkMoves = []; }
  if (stkItem && stkItem.id === id && $('#stk-sheet')) renderStockItem();
}
function renderStockItem() {
  const it = stkItem;
  const isUnset = !it.track || it.stock === null;
  const stClass = isUnset ? 'unset' : it.status;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left wide" id="stk-sheet" role="dialog" aria-label="${esc(it.name)} stock">
    <div class="stk-top st-${stClass}">
      <div><h1>${esc(it.name)}</h1><span class="chip">${STATUS_LABEL[stClass]}</span></div>
      <div class="big">${isUnset ? '<small>Stock not set</small>' : `${it.stock}<small> ${esc(it.unit)}</small>`}</div>
    </div>
    <div class="row" style="margin:14px 0 18px">
      <button class="btn gold" data-act="stk-update" data-id="${it.id}">Update Stock</button>
      <button class="btn ghost" data-act="stk-remove" data-id="${it.id}">Remove damaged / expired</button>
    </div>
    <h2>Settings</h2>
    <div class="grid2">
      <div class="field"><label for="ss-low">Low stock alert threshold</label><input id="ss-low" data-dirty="stk" data-stkset="lowAt" inputmode="numeric" value="${it.lowAt}"></div>
      <div class="field"><label for="ss-unit">Sold by unit</label><input id="ss-unit" data-dirty="stk" data-stkset="unit" value="${esc(it.unit)}" placeholder="packets, pcs, bottles, cups…" maxlength="20"></div>
      <div class="field"><label for="ss-pack">Purchase pack name (optional)</label><input id="ss-pack" data-dirty="stk" data-stkset="packName" value="${esc(it.packName)}" placeholder="packet, crate, box…" maxlength="20"></div>
      <div class="field"><label for="ss-size">${esc(it.unit)} per pack (0 = sold as single unit)</label><input id="ss-size" data-dirty="stk" data-stkset="packSize" inputmode="numeric" value="${it.packSize || ''}" placeholder="0"></div>
      <div class="field"><label for="ss-pprice">Buying price per pack (₹)</label><input id="ss-pprice" data-dirty="stk" data-stkset="packPrice" inputmode="decimal" value="${it.packPrice ?? ''}" placeholder="optional"></div>
      <div class="field"><label for="ss-cost">Buying price per ${esc(singular(it.unit))} (₹)</label><input id="ss-cost" data-dirty="stk" data-stkset="cost" inputmode="decimal" value="${it.cost ?? ''}" placeholder="for profit"></div>
      <div class="field"><label>Stock tracking</label><button class="btn ghost" data-act="stk-track" data-id="${it.id}" data-on="${it.track ? '0' : '1'}">${it.track ? 'Turn off tracking' : 'Turn on tracking'}</button></div>
    </div>
    <div class="save-bar"><button class="btn ghost" data-act="item-edit" data-id="${it.id}">Edit name / price</button><span class="sub" id="save-stk-note">All changes saved</span><button class="btn gold" id="save-stk" data-act="save-stk" disabled>Save</button></div>
    <h2 style="margin-top:8px">Stock history</h2>
    ${stkMoves === null ? '<p class="sub">Loading…</p>' : stkMoves.length ? auditTable(stkMoves) : '<p class="sub">No stock history yet.</p>'}
    <button class="btn ghost block" data-act="close-modal" style="margin-top:16px">Close</button>
  </div></div>`;
}
function openRemove(id) {
  const it = stkFind(id); if (!it) return;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Remove stock">
    <h1>Remove stock</h1><div class="sub" style="margin-bottom:16px">${esc(it.name)} · damaged, expired or used by staff</div>
    <div class="field"><label for="stk-rm">How many ${esc(it.unit)}</label><input id="stk-rm" inputmode="numeric" placeholder="0"></div>
    <div class="field"><label>Reason</label><div class="cats wrap" id="stk-reason">${['damaged', 'expired', 'own use', 'other'].map((r, i) => `<button data-act="stk-reason" data-r="${r}" class="${i === 0 ? 'on' : ''}">${cap(r)}</button>`).join('')}</div></div>
    <div class="field"><input id="stk-rmnote" maxlength="120" placeholder="Details (optional)"></div>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" data-act="stk-remove-save" data-id="${id}">Remove</button></div>
  </div></div>`;
  $('#stk-rm').focus();
}
async function stockSave(path, body, msg) {
  const r = await op(() => api(path, { method: 'POST', body }));
  if (!r) return;
  closeModal(); toast(msg(r)); await loadStock(); render();
}


/* ---------------- open (morning) and close (night) the cafe ---------------- */
// Morning: Open cafe asks how much cash is in the drawer.
// Night: Close cafe asks only for the cash in the drawer now; expected = morning cash + cash sales.
// Owner sees expected cash and the difference live; staff count "blind".
let dayBusy = false;
const todayLong = () => new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
const diffText = d => d === 0 ? 'Matches ✓' : d < 0 ? rs(-d) + ' short' : '+' + rs(d) + ' extra';

function dayLock() {
  if (S.dayStatus === 'open') return '';
  const closed = S.dayStatus === 'closed';
  return `<div class="lock-note">${ico('lock', 20)}<div class="txt"><b>${closed ? 'Cafe is closed for today' : 'Cafe is not open yet'}</b>
    <div class="sub">${closed ? (role === 'owner' ? 'Billing is locked. Reopen the cafe to add items or settle bills.' : 'Billing is locked. Ask the owner to reopen the cafe.') : 'Open the cafe on the Tables screen to start billing.'}</div></div>
    ${closed && role === 'owner' ? `<button class="btn gold small" data-act="reopen-day">Reopen</button>` : !closed ? `<a class="btn gold small" href="#/">Go to Tables</a>` : ''}</div>`;
}
const lockMsg = () => S.dayStatus === 'closed' ? (role === 'owner' ? 'Cafe is closed. Reopen it to bill again.' : 'Cafe is closed. Ask the owner to reopen.') : 'Open the cafe first (Tables → Open cafe).';
function openReopen() {
  const c = S.closing; if (!c) return;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Reopen cafe">
    <div class="day-head sun">${ico('sun', 26)}<div><h1>Reopen cafe?</h1><div class="sub">Closed at ${timeStr(new Date(c.at))} by ${c.by}</div></div></div>
    <p class="sub" style="margin:0 0 10px">Billing and QR orders start again. When you close again, tonight’s cash check continues from the <b style="color:var(--text)">${rs(c.counted)}</b> counted at closing.</p>
    <div class="row" style="margin-top:16px"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" data-act="reopen-go">${ico('sun', 18)} Reopen cafe</button></div>
  </div></div>`;
}
function dayButton() {
  if (S.dayStatus === 'open') return `<button class="btn close-btn" data-act="close-day">${ico('power', 18)} Close cafe</button>`;
  if (S.dayStatus === 'closed' && role === 'owner') return `<button class="btn gold" data-act="reopen-day">${ico('sun', 18)} Reopen cafe</button>`;
  return ''; // not open yet: the morning banner has the Open cafe button
}
function dayBanner() {
  const o = S.opening, c = S.closing;
  if (S.dayStatus === 'closed' && c) {
    const d = c.diff;
    return `<div class="day-banner closed">${ico('power', 20)}<div><b>Cafe closed today at ${timeStr(new Date(c.at))}</b> by ${c.by} · cash ${rs(c.counted)}${d === undefined ? '' : ` · <span class="${d < 0 ? 'neg' : ''}">${diffText(d)}</span>`}<div class="sub">Billing and QR orders are locked${role === 'owner' ? ' until you reopen.' : '. Ask the owner to reopen if needed.'}</div></div></div>`;
  }
  if (S.dayStatus === 'open' && o) return `<div class="day-banner open">${ico('sun', 20)}<div><b>${o.reopen ? 'Reopened' : 'Open since'} ${o.reopen ? 'at ' : ''}${timeStr(new Date(o.at))}</b> · ${o.reopen ? 'cash in drawer' : 'opening cash'} ${rs(o.float)} · by ${o.by}</div></div>`;
  return `<div class="day-banner start">${ico('sun', 24)}<div class="txt"><b>${(h => h < 12 ? 'Good morning!' : h < 17 ? 'Good afternoon!' : 'Good evening!')(new Date().getHours())} Open the cafe to start the day</b><div class="sub">Count the change in the cash drawer — tonight’s cash check uses it.</div></div>
    <button class="btn gold" data-act="open-day">Open cafe</button></div>`;
}

function openOpenDay() {
  const last = S.settings.lastFloat;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Open cafe">
    <div class="day-head sun">${ico('sun', 26)}<div><h1>Open cafe for today</h1><div class="sub">${todayLong()}</div></div></div>
    <label class="big-label" for="op-cash">How much cash is in the drawer now?</label>
    <div class="money"><span>₹</span><input id="op-cash" inputmode="numeric" placeholder="0" autocomplete="off"></div>
    <p class="hint">Count the change kept for customers.${last ? ` Last time: ${rs(last)}.` : ''}</p>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button>
      <button class="btn gold" id="op-go" data-act="open-day-go" disabled>${ico('sun', 18)} Open cafe</button></div>
  </div></div>`;
  $('#op-cash').focus();
}
async function openDayGo() {
  if (dayBusy) return;
  const v = ($('#op-cash').value || '').replace(/\D/g, ''); if (v === '') return;
  dayBusy = true; $('#op-go').disabled = true;
  const r = await op(() => api('/api/day/open', { method: 'POST', body: { float: +v } }));
  dayBusy = false;
  if (!r) { if ($('#op-go')) $('#op-go').disabled = false; return; }
  closeModal(); toast(`Cafe opened · ${rs(r.float)} in the drawer`);
}

function openCloseDay() {
  const open = Object.entries(S.tables).filter(([, t]) => linesCount(t.lines) > 0);
  const openAmt = open.reduce((a, [, t]) => a + linesTotal(t.lines), 0);
  const owner = role === 'owner' && S.today;
  const o = S.opening;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Close cafe">
    <div class="day-head">${ico('power', 26)}<div><h1>Close cafe for today</h1><div class="sub">${todayLong()}</div></div></div>
    ${open.length ? `<div class="warn">${ico('bell', 18)}<div><b>${open.length} table${open.length === 1 ? '' : 's'} still open · ${rs(openAmt)}</b><div>${open.map(([k]) => tname(+k)).join(', ')} — settle or clear first, or they won’t count in today’s sales.</div></div></div>` : ''}
    ${S.pending.length ? `<div class="warn">${ico('bell', 18)}<div><b>${S.pending.length} QR order${S.pending.length === 1 ? '' : 's'} not accepted</b></div></div>` : ''}
    ${owner ? `<div class="close-sum">
        <div><span>Sales today</span><b>${rs(S.today.total)}</b></div>
        <div><span>UPI (not in drawer)</span><b>${rs(S.today.upi + (S.today.creditInUpi || 0))}</b></div>
        <div><span>On credit</span><b>${rs(S.today.credit || 0)}</b></div>
        <div><span>Bills</span><b>${S.today.bills}</b></div>
      </div>
      <div class="cash-calc">
        <div><span>Opening cash</span><b id="cc-float">${rs(closeFloat())}</b></div>
        <div><span>+ Cash sales</span><b>${rs(S.today.cashSalesSinceOpen ?? S.today.cash)}</b></div>
        <div><span>+ Cash collected against credit</span><b>${rs(S.today.creditCashSinceOpen || 0)}</b></div>
        <div><span>− Cash refunds</span><b>${rs(0)}</b></div>
        <div class="tot"><span>Expected cash in drawer</span><b id="cc-exp">${rs(closeExpected())}</b></div>
      </div>` : ''}
    ${o ? `<div class="kv">${ico('sun', 16)}<span>${o.reopen ? 'Cash at reopen' : 'Morning cash'}</span><b>${rs(o.float)}</b><small>opened ${timeStr(new Date(o.at))}</small></div>`
      : `<div class="field"><label for="cl-float">Cash in the drawer this morning <small>(cafe wasn’t opened in the app today)</small></label>
          <div class="money sm"><span>₹</span><input id="cl-float" inputmode="numeric" placeholder="0" value="${S.settings.lastFloat || ''}"></div></div>`}
    <label class="big-label" for="cl-cash">How much cash is in the drawer now?</label>
    <div class="money"><span>₹</span><input id="cl-cash" inputmode="numeric" placeholder="0" autocomplete="off"></div>
    ${owner ? `<div class="change" id="cl-diff"><span>Expected in drawer</span><b>${rs(closeExpected())}</b></div>` : `<p class="hint">The owner will see if the cash matches.</p>`}
    <div class="field"><label for="cl-note">Note (optional)</label><input id="cl-note" maxlength="200" placeholder="e.g. ₹100 given to milk vendor"></div>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button>
      <button class="btn gold" id="cl-go" data-act="close-day-go" disabled>${ico('power', 18)} Close cafe</button></div>
  </div></div>`;
  $('#cl-cash').focus();
}
function closeFloat() { return S.opening ? S.opening.float : parseInt(($('#cl-float')?.value || '').replace(/\D/g, ''), 10) || 0; }
function closeExpected() { return closeFloat() + (S.today ? (S.today.cashSinceOpen ?? S.today.cash) : 0); }
function closeDiff() {
  const raw = ($('#cl-cash')?.value || '').replace(/\D/g, '');
  $('#cl-go').disabled = raw === '';
  const box = $('#cl-diff'); if (!box) return;
  const expected = closeExpected();
  if ($('#cc-float')) { $('#cc-float').textContent = rs(closeFloat()); $('#cc-exp').textContent = rs(expected); }
  if (raw === '') { box.className = 'change'; box.innerHTML = `<span>Expected in drawer</span><b>${rs(expected)}</b>`; return; }
  const d = parseInt(raw, 10) - expected;
  box.className = 'change ' + (d < 0 ? 'short' : 'ok');
  box.innerHTML = `<span>Expected ${rs(expected)}</span><b>${diffText(d)}</b>`;
}
async function closeDayGo() {
  if (dayBusy) return;
  const counted = ($('#cl-cash').value || '').replace(/\D/g, '');
  if (counted === '') return;
  dayBusy = true; $('#cl-go').disabled = true;
  const body = { counted: +counted, note: $('#cl-note').value };
  if (!S.opening) body.float = closeFloat();
  const r = await op(() => api('/api/day/close', { method: 'POST', body }));
  dayBusy = false;
  if (!r) { if ($('#cl-go')) $('#cl-go').disabled = false; return; }
  const d = r.diff;
  $('#modal').innerHTML = `<div class="overlay"><div class="sheet" role="dialog" aria-label="Cafe closed">
    <div class="done-ico">${ico('check', 34)}</div>
    <h1>Cafe closed for today</h1>
    ${r.total !== undefined ? `<div class="big">${rs(r.total)}</div>
      <div class="close-sum c3"><div><span>Cash counted</span><b>${rs(r.counted)}</b></div><div><span>UPI</span><b>${rs(r.upi)}</b></div><div><span>Bills</span><b>${r.bills}</b></div></div>
      <div class="cash-calc"><div><span>Opening ${rs(r.float)} + cash sales ${rs(r.cashSales)}${r.creditCash ? ` + credit cash ${rs(r.creditCash)}` : ''}</span><b>${rs(r.expected)}</b></div></div>
      <div class="change ${d < 0 ? 'short' : 'ok'}"><span>Expected ${rs(r.expected)}</span><b>${diffText(d)}</b></div>`
    : `<p class="sub" style="margin:8px 0 16px">Cash recorded: <b style="color:var(--text)">${rs(r.counted)}</b></p>`}
    ${r.openTables ? `<p class="sub" style="color:var(--gold)">${r.openTables} table(s) were still open.</p>` : ''}
    <p class="sub" style="margin:4px 0 14px">${ico('bell', 14)} Owner’s phone notified${r.waSent ? ' · report sent on WhatsApp ✓' : ''}</p>
    ${r.waSent ? '' : `<a class="btn green block" href="${esc(r.link)}" target="_blank" rel="noopener" data-act="close-wa" style="margin-bottom:10px">${ico('send', 18)} Send report on WhatsApp</a>`}
    <div class="row"><button class="btn ghost" data-act="close-done">Done</button><button class="btn" data-act="close-lock">${ico('lock', 16)} Lock counter</button></div>
  </div></div>`;
}

const ico = (name, size = 22) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
let audio, audioUnlocked = false;
let alarmOn = (() => { try { return localStorage.getItem('palleturi.alarm') !== 'off'; } catch (e) { return true; } })();
let alarmTimer = null;
const silencedOrders = new Set();

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (e) {}
}
document.addEventListener('pointerdown', unlockAudio, { passive: true });
document.addEventListener('keydown', unlockAudio, { passive: true });

function playOrderChime() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    // Loud Zomato/Swiggy-style "trin-trin" bell chime
    const notes = [
      [0, 1046.5, .14], [0.15, 1318.5, .14], [0.30, 1568.0, .18],
      [0.52, 1046.5, .14], [0.67, 1318.5, .14], [0.82, 1568.0, .28],
    ];
    for (const [offset, freq, dur] of notes) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      o.connect(g); g.connect(audio.destination);
      const t = audio.currentTime + offset;
      g.gain.setValueAtTime(0.42, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.start(t); o.stop(t + dur + 0.02);
    }
  } catch (e) {}
}

function speakOrder(o) {
  try {
    if (!('speechSynthesis' in window) || !o) return;
    const place = +o.table === 0 ? 'Parcel' : `Table ${o.table}`;
    const itemsText = Object.entries(o.lines || {}).map(([id, q]) => `${q} ${item(id)?.name || id}`).join(', ');
    const msg = new SpeechSynthesisUtterance(`New order, ${place}. ${itemsText}`);
    msg.lang = 'en-IN';
    msg.rate = 0.95;
    msg.pitch = 1.05;
    msg.volume = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(msg);
  } catch (e) {}
}

function ringOrderAlarm(o) {
  if (!alarmOn || !token) return;
  playOrderChime();
  setTimeout(() => { if (alarmOn && token && S?.pending?.some(p => p.id === o.id)) speakOrder(o); }, 1150);
}

function stopOrderAlarm() {
  clearInterval(alarmTimer);
  alarmTimer = null;
  try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
}

function syncOrderAlarm() {
  if (!token || !alarmOn || !S?.pending?.length) { stopOrderAlarm(); return; }
  const active = S.pending.filter(o => !silencedOrders.has(o.id));
  if (!active.length) { stopOrderAlarm(); return; }
  if (!alarmTimer) {
    alarmTimer = setInterval(() => {
      if (!token || !alarmOn || !S?.pending?.length) { stopOrderAlarm(); return; }
      const list = S.pending.filter(o => !silencedOrders.has(o.id));
      if (!list.length) { stopOrderAlarm(); return; }
      ringOrderAlarm(list[list.length - 1]);
    }, 6500);
  }
}

function beep() { playOrderChime(); }
function drawQRs(root) {
  root.querySelectorAll('[data-qr-text]').forEach(el => {
    el.innerHTML = '';
    if (!window.QRCode) { el.textContent = 'QR needs internet'; return; }
    const size = +el.dataset.size || 180;
    new QRCode(el, { text: el.dataset.qrText, width: size, height: size, colorDark: '#2B171B', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
  });
}
const menuUrl = n => location.origin + location.pathname + '#/menu/' + n;
const upiUrl = amt => `upi://pay?pa=${encodeURIComponent(S.settings.upi)}&pn=${encodeURIComponent('Palleturi Cafe')}&am=${amt}&cu=INR&tn=${encodeURIComponent('Palleturi Cafe bill')}`;

/* ---------------- API ---------------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(path, { method = 'GET', body } = {}) {
  const maxTries = method === 'GET' || body?.key ? 3 : 2;
  let r, lastErr;
  for (let i = 0; i < maxTries; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      r = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ac.signal,
      });
      clearTimeout(timer);
      lastErr = null;
      break;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (i < maxTries - 1 && navigator.onLine !== false) await sleep(300 * (i + 1));
    }
  }
  if (lastErr) {
    const err = new Error(navigator.onLine === false ? 'No internet connection.' : 'Connection hiccup. Please try again.');
    err.network = true;
    throw err;
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token && path !== '/api/login') { logout(true); throw new Error(j.error || 'Please log in again'); }
  if (!r.ok) { const err = new Error(j.error || 'Something went wrong'); err.status = r.status; err.data = j; throw err; }
  return j;
}

let inflight = 0, refreshing = false, refreshAgain = false;
async function refresh() {
  if (!token) return;
  if (inflight || refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try {
    const before = S ? new Set(S.pending.map(o => o.id)) : null;
    S = await api('/api/state'); role = S.role; lastRev = S.rev;
    const fresh = before ? S.pending.filter(o => !before.has(o.id) && !handled.has(o.id)) : [];
    if (fresh.length) {
      fresh.forEach(o => toast(`New order from ${tname(o.table)}`));
      if (alarmOn) ringOrderAlarm(fresh[fresh.length - 1]);
    }
    syncOrderAlarm();
    if (parts()[0] === 'report' && role === 'owner') await loadReport();
    if (parts()[0] === 'stock' && role === 'owner') await loadStock();
    if (parts()[0] === 'credit') await loadCredit();
    // Prefetch secondary tabs in the background so tab switches are instant.
    if (!CR) loadCredit().then(() => { if (parts()[0] === 'credit' && !$('#modal').innerHTML) render(); });
    if (role === 'owner' && !STK) loadStock().then(() => { if (parts()[0] === 'stock' && !$('#modal').innerHTML) render(); });
    if (role === 'owner' && OPS === null) loadOps();
    // Don't redraw over a modal or over edits that are not saved yet.
    if (!$('#modal').innerHTML && !document.querySelector('button[id^="save-"]:not(:disabled)')) render();
  } catch (e) { if (token && (!e.network || navigator.onLine === false)) toast(e.message); }
  refreshing = false;
  if (refreshAgain) { refreshAgain = false; refresh(); }
}
// Run a change on the server; the optimistic update (if any) is already on screen.
async function op(fn) {
  inflight++;
  try { return await fn(); }
  catch (e) { toast(e.message); }
  finally { inflight--; if (!inflight) refresh(); }
}

// Live updates: ask the server every 3 s whether anything changed (one tiny request),
// and reload the full state only when it did.
const handled = new Set();   // QR orders this screen accepted/rejected itself (no beep)
let pollTimer = null, lastRev = null;
function connectEvents() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!token || inflight || refreshing) return;
    try {
      const { rev } = await api('/api/rev');
      if (rev !== lastRev) refresh(); // refresh() stores the new counter
    } catch (e) {}
  }, 3000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && token) setTimeout(() => { if (!document.hidden && token) refresh(); }, 250); });

/* ---------------- routing ---------------- */
function parts() { return (location.hash.slice(1) || '/').split('/').filter(Boolean); }
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0); posQ = '';
  if (parts()[0] === 'stock' && role === 'owner') loadStock().then(render);
  if (parts()[0] === 'credit' && token) loadCredit().then(render);
  if (parts()[0] === 'report' && role === 'owner') { loadReport().then(render); }
  render();
});

function render() {
  const p = parts();
  if (p[0] === 'menu') return p[2] === 'order' ? renderOrderDone(p[1], p[3]) : renderMenu(p[1]);
  if (!token) return renderLogin();
  if (!S) { $('#app').innerHTML = `<div class="login"><div class="sub">Loading…</div></div>`; return; }
  if (p[0] === 'table') return shell(viewTable(p[1]), 'tables');
  if (p[0] === 'report' && role === 'owner') return shell(viewReport(), 'report');
  if (p[0] === 'stock' && role === 'owner') return shell(viewStock(), 'stock');
  if (p[0] === 'credit') return shell(viewCredit(), 'credit');
  if (p[0] === 'qr' && role === 'owner') return shell(viewQR(), 'qr', true);
  if (p[0] === 'settings' && role === 'owner') return shell(viewSettings(), 'settings');
  return shell(viewTables(), 'tables');
}

const NAV = [['', 'tables', 'Tables', 'grid'], ['credit', 'credit', 'Credit', 'book'], ['stock', 'stock', 'Stock', 'box'], ['report', 'report', 'Report', 'chart'], ['qr', 'qr', 'QR code', 'qr'], ['settings', 'settings', 'Settings', 'sliders']];
const STAFF_NAV = ['tables', 'credit'];
function shell(html, active, qr) {
  const n = S.pending.length;
  const act = document.activeElement, focusId = act && act.id, caret = act && act.selectionStart;
  const y = window.scrollY;
  const nav = NAV.filter(([, id]) => STAFF_NAV.includes(id) || role === 'owner');
  $('#app').innerHTML = `
    <div class="app">
      <header class="mtop"><img src="assets/logo.png" alt="Palleturi Cafe"><button class="btn small ghost" data-act="alarm-toggle" style="margin-left:auto;color:var(--cream);border-color:rgba(255,241,220,.25)" title="Toggle order alarm sound">${ico('bell', 15)} ${alarmOn ? 'Alarm On' : 'Muted'}</button><span class="clock">${timeStr(new Date())}</span></header>
      <aside class="rail" aria-label="Main menu">
        <a class="rail-logo board" href="#/" aria-label="Palleturi Cafe home"><img src="assets/logo.png" alt=""></a>
        <nav>${nav.map(([h, id, label, ic]) => `<a href="#/${h}" class="${active === id ? 'on' : ''}" ${active === id ? 'aria-current="page"' : ''}>${ico(ic, 22)}<span>${label}</span>${id === 'tables' && n ? `<span class="badge">${n}</span>` : ''}</a>`).join('')}</nav>
        <div class="rail-foot">
          <span class="clock">${timeStr(new Date())}</span>
          <span class="who">${esc(S.me?.name || (role === 'owner' ? 'Owner' : 'Staff'))}</span>
          <button class="rail-alarm" data-act="alarm-toggle" title="Toggle order alarm sound">${ico('bell', 20)}<span>${alarmOn ? 'Alarm On' : 'Muted'}</span></button>
          <button data-act="logout" title="Lock the counter">${ico('lock', 20)}<span>Lock</span></button>
        </div>
      </aside>
      <main>${html}</main>
    </div>`;
  window.scrollTo(0, y);
  if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (e) {} } }
  if (qr) drawQRs($('#app'));
}

/* ---------------- login ---------------- */
let pin = '', pinBusy = false;
function renderLogin(err) {
  $('#app').innerHTML = `
    <div class="login"><div class="card">
      <div class="board" style="border-radius:18px"><img src="assets/logo.png" alt="Palleturi Cafe" width="260"></div>
      <div class="sub">${esc(err || 'Enter PIN to open the counter')}</div>
      <div class="dots ${err ? 'err' : ''}" id="dots">${[0, 1, 2, 3].map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
      <div class="pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => `<button data-act="pin" data-k="${k}">${k}</button>`).join('')}
        <button data-act="pin" data-k="c" aria-label="Clear">✕</button>
        <button data-act="pin" data-k="0">0</button>
        <button data-act="pin" data-k="b" aria-label="Backspace">⌫</button>
      </div>
    </div></div>`;
}
async function pressPin(k) {
  if (pinBusy) return;
  if (k === 'c') pin = '';
  else if (k === 'b') pin = pin.slice(0, -1);
  else if (pin.length < 4) pin += k;
  renderLogin();
  if (pin.length < 4) return;
  pinBusy = true;
  try {
    const r = await api('/api/login', { method: 'POST', body: { pin } });
    token = r.token; role = r.role;
    try { localStorage.setItem('palleturi.token', token); } catch (e) {}
    pin = ''; location.hash = '#/';
    await refresh(); connectEvents();
  } catch (e) { pin = ''; renderLogin(e.message); }
  pinBusy = false;
}
function logout(expired) {
  if (!expired && token) api('/api/logout', { method: 'POST' }).catch(() => {});
  token = null; role = null; S = null; R = null; CR = null; STK = null; OPS = null; INS = null; CLS = null;
  try { localStorage.removeItem('palleturi.token'); } catch (e) {}
  clearInterval(pollTimer); pollTimer = null; stopOrderAlarm(); silencedOrders.clear();
  location.hash = '#/'; render();
}

/* ---------------- tables ---------------- */
const LATE_MIN = 30; // a table open this long gets a red "long wait" warning
function viewTables() {
  const pend = S.pending;
  const open = Object.entries(S.tables).filter(([, t]) => linesCount(t.lines) > 0);
  const openAmt = open.reduce((a, [, t]) => a + linesTotal(t.lines), 0);
  const occupied = open.filter(([k]) => +k !== 0).length;
  const oldest = open.reduce((m, [, t]) => Math.min(m, t.opened || Date.now()), Date.now());
  const kpis = `
    <div class="kpis">
      <div class="kpi"><div class="ico">${ico('grid')}</div><div><div class="k">Tables occupied</div><b>${occupied}<small> / ${S.tableCount}</small></b></div></div>
      <div class="kpi"><div class="ico">${ico('receipt')}</div><div><div class="k">Running bills</div><b>${rs(openAmt)}</b></div></div>
      <div class="kpi ${pend.length ? 'hot' : ''}"><div class="ico">${ico('bell')}</div><div><div class="k">New QR orders</div><b>${pend.length}</b></div></div>
      ${S.today
        ? `<div class="kpi brand"><div class="ico">${ico('chart')}</div><div><div class="k">Today’s sales</div><b>${rs(S.today.total)} <small>· ${S.today.bills} bills</small></b></div></div>`
        : `<div class="kpi"><div class="ico">${ico('clock')}</div><div><div class="k">Longest open bill</div><b>${open.length ? `<span data-since="${oldest}">${ago(oldest)}</span>` : '—'}</b></div></div>`}
    </div>`;
  const ringing = alarmOn && pend.some(o => !silencedOrders.has(o.id));
  const incoming = pend.length ? `
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><h2 style="margin:0">New QR orders</h2>${ringing ? `<button class="btn small ghost" data-act="alarm-silence">Silence alarm</button>` : ''}</div>
    <div class="incoming">${pend.map(o => `
      <div class="order-card">
        <div class="t">${+o.table === 0 ? 'P' : 'T' + o.table}</div>
        <div class="lines">${Object.entries(o.lines).map(([id, q]) => `<b>${q} ×</b> ${esc(item(id)?.name || id)}`).join(' · ')}
          ${o.note ? `<div class="onote">“${esc(o.note)}”</div>` : ''}
          <div class="when">${o.no ? `#${o.no} · ` : ''}${tname(o.table)} · <span data-since="${o.at}">${ago(o.at)}</span> ago</div></div>
        <button class="btn small ghost" data-act="reject" data-oid="${o.id}">Reject</button>
        <button class="btn small gold" data-act="accept" data-oid="${o.id}">Accept</button>
      </div>`).join('')}</div>` : '';
  const card = t => {
    const tb = S.tables[t]; const busy = tb && linesCount(tb.lines) > 0;
    const ping = pend.some(o => +o.table === t);
    const late = busy && mins(tb.opened) >= LATE_MIN;
    const chip = ping ? 'New order' : late ? 'Long wait' : busy ? 'Occupied' : 'Free';
    return `<a href="#/table/${t}" class="tcard ${busy ? 'busy' : ''} ${late ? 'late' : ''} ${ping ? 'ping' : ''}" aria-label="${tname(t)}, ${chip}${busy ? ', ' + rs(linesTotal(tb.lines)) : ''}">
      <div class="tc-top"><span class="tc-n">${t === 0 ? 'Parcel' : `<small>T</small>${t}`}</span><span class="chip">${chip}</span></div>
      ${busy
        ? `<div class="tc-amt">${rs(linesTotal(tb.lines))}</div><div class="tc-meta">${ico('clock', 14)}<span data-since="${tb.opened}">${ago(tb.opened)}</span><span>·</span><span>${linesCount(tb.lines)} items</span></div>`
        : `<div class="tc-amt empty">Tap to start a bill</div>`}
    </a>`;
  };
  return `
    <div class="page-head">
      <div><h1>Tables</h1><div class="sub">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      <div class="head-r"><div class="legend"><span><i></i>Free</span><span><i class="busy"></i>Occupied</span><span><i class="ping"></i>New QR order</span><span><i class="late"></i>Open ${LATE_MIN}+ min</span></div>
      ${dayButton()}</div>
    </div>
    ${dayBanner()}
    ${pushBanner()}
    ${kpis}
    ${incoming}
    <div class="tables">${Array.from({ length: S.tableCount }, (_, i) => card(i + 1)).join('')}${card(0)}</div>`;
}

/* ---------------- table billing ---------------- */
let posCat = 'tea', posQ = '';
function itemsHTML(t) {
  const lines = (S.tables[t] || { lines: {} }).lines;
  const q = posQ.trim().toLowerCase();
  const rawList = q ? S.items.filter(i => i.name.toLowerCase().includes(q) || (i.te || '').includes(posQ.trim())) : S.items.filter(i => i.cat === posCat);
  const list = [...rawList].sort((a, b) => (b.name.trim().toLowerCase() === 'tea') - (a.name.trim().toLowerCase() === 'tea'));
  if (!list.length) return `<div class="none">No items match “${esc(posQ)}”</div>`;
  const reserved = id => Object.values(S.tables).reduce((a, tb) => a + ((tb.lines || {})[id] || 0), 0);
  return list.map(i => {
    const n = lines[i.id] || 0;
    const left = i.track && i.stock !== null ? i.stock - reserved(i.id) : null;
    const stk = left === null ? '' : `<span class="stk ${left <= 0 ? 'out' : left <= i.lowAt ? 'low' : ''}">${left <= 0 ? 'Out of stock' : left + ' left'}</span>`;
    return `<div class="item cat-${esc(i.cat)} ${n ? 'sel' : ''} ${bumpId === i.id ? 'bump' : ''}">
      <button class="item-add" data-act="add" data-t="${t}" data-id="${i.id}" aria-label="Add ${esc(i.name)}${n ? `, ${n} on bill` : ''}">
        <span class="ic">${ico(CAT_ICON[i.cat] || 'cup', 20)}</span>
        <span class="nm">${esc(i.name)}${stk}</span>
        <span class="foot"><span class="pr">${rs(i.price)}</span>${n ? `<span class="q">× ${n}</span>` : ''}</span>
      </button>
      ${n ? `<button class="item-minus" data-act="dec" data-t="${t}" data-id="${i.id}" aria-label="Remove one ${esc(i.name)}">−</button>` : ''}
    </div>`;
  }).join('');
}
function viewTable(t) {
  t = +t;
  if (!(t >= 0 && t <= S.tableCount)) return `<p>Unknown table. <a href="#/">Back</a></p>`;
  const tb = S.tables[t] || { lines: {} };
  const lines = tb.lines, total = linesTotal(lines), count = linesCount(lines);
  const sent = tb.sent || {};
  const unsent = Object.entries(lines).reduce((a, [id, q]) => a + Math.max(0, q - (sent[id] || 0)), 0);
  const billLines = Object.entries(lines).filter(([, q]) => q > 0);
  const pendHere = S.pending.filter(o => +o.table === t);
  const catCount = c => S.items.filter(i => i.cat === c.id).reduce((a, i) => a + (lines[i.id] || 0), 0);
  const dis = total ? '' : 'disabled';
  const payBtns = `
    <button class="paybtn upi" data-act="pay-open" data-m="UPI" data-t="${t}" ${dis}>${ico('qr', 20)} UPI</button>
    <button class="paybtn cash" data-act="pay-open" data-m="Cash" data-t="${t}" ${dis}>${ico('cash', 20)} Cash</button>`;
  const morePay = `
    <button class="paybtn split" data-act="pay-open" data-m="Split" data-t="${t}" ${dis}>${ico('split', 20)} Split</button>
    <button class="paybtn credit" data-act="pay-open" data-m="Credit" data-t="${t}" ${dis}>${ico('book', 20)} Credit</button>`;
  return `
    ${dayLock()}
    <div class="pos ${S.dayStatus !== 'open' ? 'locked' : ''}">
      <section>
        <div class="pos-head">
          <a class="back" href="#/" aria-label="Back to tables">${ico('back', 20)}</a>
          <div class="ttl"><h1>${tname(t)}</h1>
            <div class="sub">${tb.opened ? `${ico('clock', 14)} Open since ${timeStr(new Date(tb.opened))} · <span data-since="${tb.opened}">${ago(tb.opened)}</span>` : 'New bill · tap items to add'}</div></div>
          <label class="search">${ico('search', 18)}<input id="search" type="search" placeholder="Search items…" value="${esc(posQ)}" autocomplete="off" aria-label="Search items"></label>
        </div>
        ${pendHere.map(o => `<div class="qr-banner">${ico('bell', 20)}
          <div class="lines"><b>QR order${o.no ? ' #' + o.no : ''}:</b> ${Object.entries(o.lines).map(([id, q]) => `${q} × ${esc(item(id)?.name || id)}`).join(', ')}${o.note ? ` <span class="onote">“${esc(o.note)}”</span>` : ''}</div>
          <button class="btn small ghost" data-act="reject" data-oid="${o.id}">Reject</button>
          <button class="btn small gold" data-act="accept" data-oid="${o.id}">Accept</button></div>`).join('')}
        <div class="cats">${S.cats.map(c => { const n = catCount(c); return `<button data-act="cat" data-cat="${c.id}" class="cat-${c.id} ${!posQ && posCat === c.id ? 'on' : ''}"><span class="dot"></span>${c.name}${n ? `<span class="cnt">${n}</span>` : ''}</button>`; }).join('')}</div>
        <div class="items" id="items">${itemsHTML(t)}</div>
      </section>
      <aside class="receipt" id="bill" aria-label="Bill for ${tname(t)}">
        <div class="r-head">
          <div class="t"><div class="r-title">${t === 0 ? 'PARCEL' : 'TABLE ' + t}</div>
            <div class="r-sub">${tb.opened ? `Since ${timeStr(new Date(tb.opened))} · ${count} item${count === 1 ? '' : 's'}` : 'No items yet'}</div></div>
          ${total ? `<button class="r-clear" data-act="clear" data-t="${t}" aria-label="Clear bill" title="Clear bill">${ico('trash', 18)}</button>` : ''}
        </div>
        <div class="r-lines">${billLines.length ? billLines.map(([id, q]) => { const it = item(id); return `
          <div class="r-line">
            <div><div class="nm">${esc(it?.name || id)}${q > (sent[id] || 0) ? `<span class="new">+${q - (sent[id] || 0)} new</span>` : ''}</div><div class="each">${rs(it?.price || 0)} each</div></div>
            <span class="stepper"><button data-act="dec" data-t="${t}" data-id="${id}" aria-label="Remove one">−</button><span>${q}</span><button data-act="add" data-t="${t}" data-id="${id}" aria-label="Add one">+</button></span>
            <span class="amt">${rs((it?.price || 0) * q)}</span>
          </div>`; }).join('') : `<div class="r-empty">${ico('receipt', 38)}<div>Tap items on the left<br>to add them to this bill</div></div>`}</div>
        <div class="r-sum">
          <div class="r-row"><span>Items</span><span class="num">${count}</span></div>
          <div class="r-total"><span>Total</span><b>${rs(total)}</b></div>
        </div>
        <div class="r-send">${unsent ? `<button class="sendbtn" data-act="send" data-t="${t}">${ico('send', 19)} Send order · ${unsent} new item${unsent === 1 ? '' : 's'}</button>` : count ? `<div class="sent-ok">${ico('check', 16)} All items sent to the owner</div>` : ''}</div>
        <div class="r-pay">${payBtns}${morePay}</div>
      </aside>
    </div>
    <div class="mbar"><div class="sum">${count} item${count === 1 ? '' : 's'}<b>${rs(total)}</b></div>${unsent ? `<button class="paybtn cash" data-act="send" data-t="${t}">${ico('send', 18)} Send ${unsent} new</button>` : `${payBtns}<button class="paybtn more" data-act="pay-open" data-m="Split" data-t="${t}" ${dis} aria-label="Split or credit">${ico('split', 18)}</button>`}</div>`;
}
let bumpId = null, bumpTimer = null;
function addLine(t, id, d) {
  // Tap feedback: the tapped card plays a short bounce (cleared so later re-renders don't replay it).
  bumpId = d > 0 ? id : null;
  clearTimeout(bumpTimer); bumpTimer = setTimeout(() => { bumpId = null; }, 400);
  // Optimistic: update the screen now, then tell the server.
  const tb = S.tables[t] || (S.tables[t] = { lines: {}, opened: Date.now() });
  tb.lines[id] = Math.max(0, (tb.lines[id] || 0) + d);
  if (!tb.lines[id]) delete tb.lines[id];
  if (!Object.keys(tb.lines).length) delete S.tables[t];
  render();
  op(() => api(`/api/tables/${t}/lines`, { method: 'POST', body: { id, d } }).catch(e => {
    // Not enough stock: staff are stopped; the owner may sell anyway (stock not entered yet).
    if (e.data?.canForce && confirm(`${e.message}.\n\nAdd it anyway? (Stock will go below zero until you add the delivery.)`)) return api(`/api/tables/${t}/lines`, { method: 'POST', body: { id, d, force: true } });
    throw e;
  }));
}
/* ---------------- settle a bill: Cash, UPI, Split (cash + UPI) or Credit ---------------- */
// PAY holds the open payment sheet: table, total shown, method, and the key that makes the save happen once.
let PAY = null, payBusy = false, custTimer = null;
const PAY_TABS = [['Cash', 'cash', 'Cash'], ['UPI', 'qr', 'UPI'], ['Split', 'split', 'Split'], ['Credit', 'book', 'Credit']];
const numVal = id => { const v = ($('#' + id)?.value || '').replace(/\D/g, ''); return v === '' ? 0 : parseInt(v, 10); };
function openPay(t, method) {
  const tb = S.tables[t]; const total = tb ? linesTotal(tb.lines) : 0;
  if (!total) return toast('Bill is empty');
  PAY = { t, total, method, key: newKey(), count: linesCount(tb.lines), cust: null, matches: [] };
  renderPay();
}
function renderPay() {
  const P = PAY, total = P.total;
  const head = `<div class="sub">${tname(P.t)} · ${P.count} item${P.count === 1 ? '' : 's'}</div><div class="big">${rs(total)}</div>
    <div class="paytabs" role="tablist">${PAY_TABS.map(([m, ic, n]) => `<button role="tab" aria-selected="${P.method === m}" class="${P.method === m ? 'on' : ''}" data-act="pay-tab" data-m="${m}">${ico(ic, 17)} ${n}</button>`).join('')}</div>`;
  let body = '';
  if (P.method === 'UPI') {
    const upi = S.settings.upi;
    body = `${upi ? `<div class="qrbox" data-qr-text="${esc(upiUrl(total))}" data-size="210"></div>
        <div class="sub" style="margin-bottom:18px">Customer scans with any UPI app · amount is filled in</div>`
      : `<p class="sub" style="margin-bottom:18px">${role === 'owner' ? 'Add the cafe’s UPI ID in Settings' : 'Ask the owner to add the UPI ID'} to show a payment QR here.</p>`}
      <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn green" id="pay-go" data-act="pay-go">Payment received</button></div>`;
  } else if (P.method === 'Cash') {
    const quick = [50, 100, 200, 500, 1000, 2000].filter(v => v > total).slice(0, 3);
    body = `<label class="sub" for="cash" style="display:block;text-align:left">Cash received</label>
      <div class="cash-in"><span>₹</span><input id="cash" inputmode="numeric" value="${total}" autocomplete="off"></div>
      <div class="quick"><button data-act="cash-quick" data-v="${total}">Exact</button>${quick.map(v => `<button data-act="cash-quick" data-v="${v}">₹${v}</button>`).join('')}</div>
      <div class="change ok" id="change"><span>Change to return</span><b>${rs(0)}</b></div>
      <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="pay-go" data-act="pay-go">Done · settle bill</button></div>`;
  } else if (P.method === 'Split') {
    body = `<p class="sub" style="text-align:left;margin:0 0 10px">Part in cash, part by UPI. Type one amount; the other fills in.</p>
      <div class="grid2">
        <div class="field"><label for="sp-cash">${ico('cash', 15)} Cash ₹</label><input id="sp-cash" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
        <div class="field"><label for="sp-upi">${ico('qr', 15)} UPI ₹</label><input id="sp-upi" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
      </div>
      <div id="sp-qr"></div>
      <div class="change" id="sp-check"><span>Cash + UPI</span><b>${rs(0)} of ${rs(total)}</b></div>
      <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="pay-go" data-act="pay-go" disabled>Both received · settle</button></div>`;
  } else {
    const c = P.cust;
    body = `<p class="sub" style="text-align:left;margin:0 0 10px">The customer pays later. It is kept under <b style="color:var(--text)">Credit</b> until paid.</p>
      ${c ? `<div class="cust-pick">${ico('user', 20)}<div><b>${esc(c.name)}</b>${c.mobile ? ` · ${esc(c.mobile)}` : ''}<div class="sub">${c.balance ? `Already owes ${rs(c.balance)} (${c.open} bill${c.open === 1 ? '' : 's'})` : 'No pending credit'}</div></div><button class="btn ghost small" data-act="cust-clear">Change</button></div>`
      : `<div class="grid2">
          <div class="field"><label for="cr-mobile">Mobile (optional)</label><input id="cr-mobile" inputmode="tel" maxlength="14" placeholder="10-digit number" autocomplete="off"></div>
          <div class="field"><label for="cr-name">Customer name</label><input id="cr-name" maxlength="60" placeholder="Name" autocomplete="off"></div>
        </div>
        <div id="cr-matches" class="cust-matches"></div>`}
      <details class="paynow" ${P.paidNow ? 'open' : ''}><summary>Customer is paying part of it now</summary>
        <div class="grid2">
          <div class="field"><label for="cr-cash">Cash now ₹</label><input id="cr-cash" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
          <div class="field"><label for="cr-upi">UPI now ₹</label><input id="cr-upi" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
        </div></details>
      <div class="change short" id="cr-check"><span>On credit</span><b>${rs(total)}</b></div>
      <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="pay-go" data-act="pay-go" ${c ? '' : 'disabled'}>${ico('book', 17)} Save as credit</button></div>`;
  }
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet" role="dialog" aria-label="${P.method} payment"><h1>Settle bill</h1>${head}${body}</div></div>`;
  if (P.method === 'UPI') drawQRs($('#modal'));
  if (P.method === 'Cash') { const inp = $('#cash'); inp.focus(); inp.select(); }
  if (P.method === 'Split') $('#sp-cash').focus();
  if (P.method === 'Credit') { if (!P.cust) $('#cr-mobile').focus(); creditCheck(); }
}
function updateChange() {
  const got = numVal('cash');
  const diff = got - PAY.total, box = $('#change'); if (!box) return;
  box.className = 'change ' + (diff >= 0 ? 'ok' : 'short');
  box.innerHTML = diff >= 0 ? `<span>Change to return</span><b>${rs(diff)}</b>` : `<span>Still to pay</span><b>${rs(-diff)}</b>`;
  $('#pay-go').disabled = diff < 0;
}
// Split: typing one amount fills in the other; both must be above 0 and add up to the bill exactly.
function splitCheck(src) {
  const total = PAY.total;
  if (src === 'sp-cash' || src === 'sp-upi') {
    const other = src === 'sp-cash' ? 'sp-upi' : 'sp-cash', v = numVal(src);
    if ($('#' + src).value.trim() !== '' && v <= total) $('#' + other).value = total - v;
  }
  const cash = numVal('sp-cash'), upi = numVal('sp-upi'), sum = cash + upi, box = $('#sp-check');
  const ok = sum === total && cash > 0 && upi > 0;
  box.className = 'change ' + (ok ? 'ok' : 'short');
  box.innerHTML = sum > total ? `<span>Too much</span><b>${rs(sum - total)} over the bill</b>` : sum < total ? `<span>Still to pay</span><b>${rs(total - sum)}</b>` : !cash || !upi ? `<span>Split needs both</span><b>Use Cash or UPI instead</b>` : `<span>Cash ${rs(cash)} + UPI ${rs(upi)}</span><b>= ${rs(total)} ✓</b>`;
  $('#pay-go').disabled = !ok;
  const q = $('#sp-qr');
  if (q) { const key = upi > 0 && S.settings.upi ? String(upi) : ''; if (q.dataset.amt !== key) { q.dataset.amt = key; q.innerHTML = key ? `<div class="qrbox" data-qr-text="${esc(upiUrl(upi))}" data-size="150"></div><div class="sub" style="margin:-4px 0 12px">UPI QR for ${rs(upi)}</div>` : ''; drawQRs(q); } }
}
function creditCheck() {
  const now = numVal('cr-cash') + numVal('cr-upi'), left = PAY.total - now, box = $('#cr-check');
  if (!box) return;
  PAY.paidNow = now > 0;
  box.className = 'change ' + (left > 0 ? 'short' : 'ok');
  box.innerHTML = left > 0 ? `<span>${now ? `Paid now ${rs(now)} · on credit` : 'On credit'}</span><b>${rs(left)}</b>` : `<span>Paying it all now</span><b>Use Cash, UPI or Split</b>`;
  const named = PAY.cust || ($('#cr-name')?.value.trim());
  $('#pay-go').disabled = !(left > 0 && named);
}
// Look up customers while typing the mobile or name: same mobile = same customer. Names are only suggestions.
function custLookup() {
  clearTimeout(custTimer);
  custTimer = setTimeout(async () => {
    const mob = ($('#cr-mobile')?.value || '').replace(/\D/g, ''), name = ($('#cr-name')?.value || '').trim();
    const q = mob.length >= 4 ? mob : name.length >= 2 ? name : '';
    const box = $('#cr-matches'); if (!box) return;
    if (!q) { box.innerHTML = ''; return; }
    try {
      const r = await api('/api/customers?q=' + encodeURIComponent(q));
      if (!$('#cr-matches')) return;
      PAY.matches = r.customers;
      const exact = mob.length === 10 && r.customers.find(c => c.mobile === mob);
      box.innerHTML = r.customers.length ? `<div class="sub" style="margin-bottom:6px">${exact ? 'This mobile is saved — tap to use:' : 'Existing customers (tap only if it’s the same person):'}</div>${r.customers.slice(0, 5).map(c => `<button class="cm ${exact && exact.id === c.id ? 'hit' : ''}" data-act="cust-pick" data-id="${c.id}">${ico('user', 16)}<span><b>${esc(c.name)}</b> ${c.mobile ? '· ' + esc(c.mobile) : '· no mobile'}</span><span class="${c.balance ? 'owes' : 'sub'}">${c.balance ? 'owes ' + rs(c.balance) : 'nothing due'}</span></button>`).join('')}` : (mob.length === 10 ? '<div class="sub">New customer — will be saved with this mobile.</div>' : '');
    } catch (e) {}
  }, 250);
}
async function payGo() {
  if (payBusy || !PAY) return;
  const P = PAY, body = { method: P.method, key: P.key, expect: P.total };
  if (P.method === 'Split') { body.cash = numVal('sp-cash'); body.upi = numVal('sp-upi'); }
  if (P.method === 'Credit') {
    body.cash = numVal('cr-cash'); body.upi = numVal('cr-upi');
    if (P.cust) body.customer = { id: P.cust.id };
    else {
      const name = $('#cr-name').value.trim(), mobile = $('#cr-mobile').value.trim();
      if (!name) { $('#cr-name').focus(); return toast('Enter the customer’s name'); }
      if (mobile && mobile.replace(/\D/g, '').length < 10) { $('#cr-mobile').focus(); return toast('Mobile must be 10 digits, or leave it empty'); }
      body.customer = { name, mobile };
    }
  }
  payBusy = true; const btn = $('#pay-go'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  const r = await op(() => api(`/api/tables/${P.t}/settle`, { method: 'POST', body }));
  payBusy = false;
  if (!r) { if ($('#pay-go')) renderPay(); return; }
  PAY = null; closeModal();
  const how = r.method === 'Split' ? `Cash ${rs(r.cash)} + UPI ${rs(r.upi)}` : r.method === 'Credit' ? `${rs(r.credit)} on credit · ${r.customer}` : r.method;
  toast(`${tname(P.t)} settled · ${rs(r.total)} · ${how}${r.billNo ? ` · Bill #${r.billNo}` : ''}`);
  location.hash = '#/';
}
function closeModal() { $('#modal').innerHTML = ''; }

/* ---------------- QR orders ---------------- */
async function accept(oid) {
  handled.add(oid); silencedOrders.add(oid);
  S.pending = S.pending.filter(o => o.id !== oid); syncOrderAlarm(); render();
  const r = await op(() => api(`/api/orders/${oid}/accept`, { method: 'POST' }).catch(e => {
    if (e.data?.canForce && confirm(`${e.message}\n\nAccept anyway?`)) return api(`/api/orders/${oid}/accept`, { method: 'POST', body: { force: true } });
    handled.delete(oid); throw e;
  }));
  if (r) toast(`Added to ${tname(r.table)}`);
}
async function reject(oid) {
  handled.add(oid); silencedOrders.add(oid);
  S.pending = S.pending.filter(o => o.id !== oid); syncOrderAlarm(); render();
  const r = await op(() => api(`/api/orders/${oid}/reject`, { method: 'POST' }));
  if (r) toast('Order rejected');
}

/* ---------------- customer menu ---------------- */
let cart = {}, lang = 'en', sending = false, orderNote = '', orderKey = null, ORD = null, ordTimer = null;
try { lang = localStorage.getItem('palleturi.lang') || 'en'; } catch (e) {}
const T = {
  en: { table: 'Table', parcel: 'Parcel', add: 'Add', items: 'items', send: 'Send to Kitchen', sending: 'Sending…', sent: 'Thank you! Your order has been sent to the kitchen.', more: 'Order more', pay: 'Pay at the counter when you’re done.',
        note: 'Special instructions (optional)', notePh: 'e.g. less sugar, one tea without milk', orderNo: 'Order number', yourOrder: 'Your order', product: 'Product', qty: 'Qty', price: 'Price', amount: 'Amount', total: 'Total amount', status: 'Order status', date: 'Date', time: 'Time', instr: 'Special instructions', lastOrder: 'View my last order', failed: 'Your order was NOT sent. Please try again or tell the counter.', notFound: 'We couldn’t find this order. Please ask at the counter.', back: 'Back to menu', refresh: 'Status updates on its own',
        st: { sent: 'Sent to Kitchen', accepted: 'Accepted by the counter', rejected: 'Not accepted — please ask at the counter' } },
  te: { table: 'టేబుల్', parcel: 'పార్సెల్', add: 'జోడించు', items: 'ఐటమ్స్', send: 'కిచెన్‌కు పంపండి', sending: 'పంపుతోంది…', sent: 'ధన్యవాదాలు! మీ ఆర్డర్ కిచెన్‌కు పంపబడింది.', more: 'ఇంకా ఆర్డర్ చేయండి', pay: 'తిన్న తర్వాత కౌంటర్‌లో చెల్లించండి.',
        note: 'ప్రత్యేక సూచనలు (ఐచ్ఛికం)', notePh: 'ఉదా: తక్కువ చక్కెర', orderNo: 'ఆర్డర్ నంబర్', yourOrder: 'మీ ఆర్డర్', product: 'ఐటమ్', qty: 'సంఖ్య', price: 'ధర', amount: 'మొత్తం', total: 'మొత్తం ధర', status: 'ఆర్డర్ స్థితి', date: 'తేదీ', time: 'సమయం', instr: 'ప్రత్యేక సూచనలు', lastOrder: 'నా చివరి ఆర్డర్ చూడండి', failed: 'మీ ఆర్డర్ పంపబడలేదు. మళ్ళీ ప్రయత్నించండి లేదా కౌంటర్‌లో చెప్పండి.', notFound: 'ఈ ఆర్డర్ కనబడలేదు. కౌంటర్‌లో అడగండి.', back: 'మెనూకి వెళ్ళండి', refresh: 'స్థితి స్వయంగా మారుతుంది',
        st: { sent: 'కిచెన్‌కు పంపబడింది', accepted: 'కౌంటర్ అంగీకరించింది', rejected: 'అంగీకరించలేదు — కౌంటర్‌లో అడగండి' } },
};
function renderMenu(t) {
  t = +t;
  const L = T[lang];
  if (!M) {
    $('#app').innerHTML = `<div class="c-done"><div class="sub">Loading menu…</div></div>`;
    api('/api/menu').then(m => { M = m; render(); }).catch(e => { $('#app').innerHTML = `<div class="c-done"><div><h1>Can’t load the menu</h1><p>${esc(e.message)}</p></div></div>`; });
    return;
  }
  if (!(t >= 0 && t <= M.tableCount)) { $('#app').innerHTML = `<div class="c-done"><div><h1>Table not found</h1><p>Please scan the QR on your table again.</p></div></div>`; return; }
  checkCustomerLaunch();
  let lastRef = null; try { lastRef = localStorage.getItem('palleturi.lastOrder.' + t); } catch (e) {}
  const tlabel = t === 0 ? L.parcel : `${L.table} ${t}`;
  const cats = M.cats.map(c => ({ ...c, items: M.items.filter(i => i.cat === c.id) })).filter(c => c.items.length);
  const count = linesCount(cart), total = linesTotal(cart);
  const nm = i => lang === 'te' && i.te ? i.te : i.name;
  const sub = i => lang === 'te' ? i.name : i.te;
  const y = window.scrollY;
  $('#app').innerHTML = `
    <div class="cust" lang="${lang === 'te' ? 'te' : 'en'}">
      <header class="c-hero">
        <img class="photo" src="assets/cafe.jpg" alt="">
        <button class="c-lang" data-act="m-lang">${lang === 'te' ? 'English' : 'తెలుగు'}</button>
        <div class="over"><img src="assets/logo.png" alt="Palleturi Cafe"><span class="tbl">${tlabel}</span></div>
      </header>
      ${lastRef ? `<a class="c-last" href="#/menu/${t}/order/${esc(lastRef)}">${ico('receipt', 16)} ${L.lastOrder}</a>` : ''}
      ${M.open ? '' : `<div class="c-closed">${lang === 'te' ? 'కేఫ్ ఇప్పుడు మూసివేయబడింది. మెనూ చూడవచ్చు, ఆర్డర్ చేయలేరు.' : 'The cafe is closed right now. You can look at the menu, but ordering is off.'}</div>`}
      <nav class="c-cats">${cats.map(c => `<a href="#" data-act="m-jump" data-cat="${c.id}">${lang === 'te' ? c.te : c.name}</a>`).join('')}</nav>
      ${cats.map(c => `<section class="c-sec" id="sec-${c.id}"><h2 class="serif">${lang === 'te' ? c.te : c.name}</h2>
        ${c.items.map(i => `<div class="c-item"><div class="info"><div class="nm">${esc(nm(i))}</div>${sub(i) ? `<div class="te">${esc(sub(i))}</div>` : ''}<div class="pr">${rs(i.price)}</div></div>
          ${!M.open ? '' : cart[i.id] ? `<span class="stepper"><button data-act="m-dec" data-id="${i.id}" aria-label="Remove one">−</button><span>${cart[i.id]}</span><button data-act="m-add" data-id="${i.id}" aria-label="Add one">+</button></span>`
          : `<button class="c-add" data-act="m-add" data-id="${i.id}">${L.add}</button>`}</div>`).join('')}
      </section>`).join('')}
      ${count && M.open ? `<section class="c-sec"><label class="c-note-l" for="m-note">${L.note}</label><textarea id="m-note" class="c-note" maxlength="140" rows="2" placeholder="${esc(L.notePh)}">${esc(orderNote)}</textarea></section>` : ''}
      ${count && M.open ? `<div class="c-bar"><div class="sum">${count} ${L.items} · <b>${rs(total)}</b></div><button class="btn gold" data-act="m-send" data-t="${t}" ${sending ? 'disabled' : ''}>${sending ? L.sending : L.send}</button></div>` : ''}
    </div>`;
  window.scrollTo(0, y);
}
async function sendOrder(t) {
  if (!linesCount(cart) || sending) return;
  // One key per cart: tapping again or retrying after a network error can't create a second order.
  orderKey = orderKey || newKey();
  sending = true; render();
  try {
    const r = await api('/api/orders', { method: 'POST', body: { table: t, lines: cart, note: orderNote, key: orderKey } });
    cart = {}; orderNote = ''; orderKey = null;
    try { localStorage.setItem('palleturi.lastOrder.' + t, r.ref); } catch (e) {}
    sending = false; ORD = null;
    location.hash = `#/menu/${t}/order/${r.ref}`; // the confirmation page reads the saved order
    return;
  } catch (e) {
    sending = false; render();
    if (e.status) orderKey = null; // the server answered "no": nothing was saved, a new try is a new order
    customerError(e.status === 409 || e.status === 423 || e.status === 429 ? e.message : `${T[lang].failed} (${e.message})`);
    if (e.status === 409) { M = null; render(); } // menu/stock changed: reload it
  }
}
function customerError(msg) {
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet c-err" role="alertdialog"><h1>⚠️</h1><p>${esc(msg)}</p><button class="btn gold block" data-act="close-modal">OK</button></div></div>`;
}

// Customer's confirmation: the saved order from the server (survives refresh), with its live status.
function renderOrderDone(t, ref) {
  const L = T[lang];
  clearTimeout(ordTimer);
  if (!ORD || ORD.ref !== ref) {
    ORD = { ref, loading: true };
    $('#app').innerHTML = `<div class="c-done"><div class="sub">…</div></div>`;
    api('/api/orders/public/' + encodeURIComponent(ref)).then(o => { ORD = { ref, o }; render(); }).catch(e => { ORD = { ref, err: e.status === 404 ? L.notFound : e.message }; render(); });
    return;
  }
  if (ORD.loading) return;
  if (ORD.err) {
    $('#app').innerHTML = `<div class="c-done"><div><h1>${esc(ORD.err)}</h1><a class="btn gold" href="#/menu/${+t}" style="margin-top:16px">${L.back}</a></div></div>`;
    return;
  }
  const o = ORD.o, nm = l => lang === 'te' && l.te ? l.te : l.name;
  const place = o.table === 0 ? L.parcel : `${L.table} ${o.table}`;
  $('#app').innerHTML = `
    <div class="cust confirm" lang="${lang === 'te' ? 'te' : 'en'}">
      <div class="c-receipt">
        <button class="c-lang" data-act="m-lang">${lang === 'te' ? 'English' : 'తెలుగు'}</button>
        <img class="c-logo" src="assets/logo.png" alt="${esc(o.cafe)}">
        <div class="done-ico">${ico('check', 34)}</div>
        <h1>${L.sent}</h1>
        <div class="c-meta">
          <div><span>${L.orderNo}</span><b class="ono">#${o.no}</b></div>
          <div><span>${esc(place)}</span><b>${esc(o.cafe)}</b></div>
          <div><span>${L.date}</span><b>${esc(o.date)}</b></div>
          <div><span>${L.time}</span><b>${esc(o.time)}</b></div>
        </div>
        <h2>${L.yourOrder}</h2>
        <table class="c-lines">
          <thead><tr><th>${L.product}</th><th class="r">${L.qty}</th><th class="r">${L.price}</th><th class="r">${L.amount}</th></tr></thead>
          <tbody>${o.lines.map(l => `<tr><td>${esc(nm(l))}</td><td class="r">${l.qty}</td><td class="r">${rs(l.price)}</td><td class="r">${rs(l.amount)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="3">${L.total}</td><td class="r">${rs(o.total)}</td></tr></tfoot>
        </table>
        ${o.note ? `<div class="c-instr"><span>${L.instr}</span>${esc(o.note)}</div>` : ''}
        <div class="c-status st-${esc(o.status)}"><span>${L.status}</span><b>${esc(L.st[o.status] || o.statusText)}</b></div>
        ${o.status === 'sent' ? `<p class="sub small">${L.refresh}</p>` : ''}
        <p class="c-pay">${L.pay}</p>
        <a class="btn gold block" href="#/menu/${o.table}">${L.more}</a>
      </div>
    </div>`;
  // Check the status every 10 s while waiting for the counter.
  if (o.status === 'sent') ordTimer = setTimeout(() => {
    if (parts()[3] !== ref) return;
    api('/api/orders/public/' + encodeURIComponent(ref)).then(x => { if (parts()[3] === ref) { ORD = { ref, o: x }; render(); } }).catch(() => { ordTimer = setTimeout(() => render(), 10000); });
  }, 10000);
}

/* ---------------- report: one day, last 7 days, last 30 days ---------------- */
let RQ = { range: 'day', day: null, start: null, end: null }, INS = null, repAll = false, repTab = 'sales', CLS = null;
const RANGES = [['day', 'Day'], ['week', '7 days'], ['month', '30 days'], ['custom', 'Custom']];
const SPAN = { day: 1, week: 7, month: 30 };
const shiftDay = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDay = (k, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
async function loadReport() {
  if (repTab === 'closing') { CLS = (await api('/api/closings')).closings; return; }
  const q = RQ.range === 'custom' ? `range=custom&start=${RQ.start || ''}&end=${RQ.end || ''}` : `range=${RQ.range}&day=${RQ.day || ''}`;
  const ins = await api('/api/insights?' + q);
  const rep = ins.days === 1 ? await api('/api/report?day=' + ins.end) : null;
  INS = ins; R = rep;
  if (RQ.range === 'custom') { RQ.start = ins.start; RQ.end = ins.end; }
}
function reloadReport() { INS = null; CLS = null; render(); loadReport().then(render).catch(e => toast(e.message)); }
// Cash closing history: what the drawer should have had vs what was counted, each night.
function viewClosings() {
  if (!CLS) return '<p class="sub">Loading…</p>';
  if (!CLS.length) return '<div class="panel"><p class="sub">No closings yet. Close the cafe at night (Tables → Close cafe) to record the cash check.</p></div>';
  const short = CLS.filter(c => c.diff < 0).reduce((a, c) => a + c.diff, 0);
  return `<div class="panel">
    <h2>${ico('cash', 18)} Cash closing history</h2>
    <p class="sub" style="margin-top:-6px">Only physical cash: opening cash + cash from bills + cash collected against credit. UPI is not counted.${short ? ` Total short in this list: <b style="color:var(--red)">${rs(-short)}</b>.` : ''}</p>
    <div class="tbl-wrap"><table class="list grid-tbl closings"><thead><tr><th>Day</th><th class="r">Opening cash</th><th class="r">Cash sales</th><th class="r">Credit cash</th><th class="r">Expected</th><th class="r">Counted</th><th class="r">Difference</th><th class="r">UPI (not in drawer)</th><th>Closed by</th><th>Note</th></tr></thead><tbody>
      ${CLS.map(c => `<tr><td><b>${fmtDay(c.day)}</b><div class="sub">${timeStr(new Date(c.at))}</div></td><td class="r">${rs(c.float)}</td><td class="r">${c.cashSales === null ? '—' : rs(c.cashSales)}</td><td class="r">${rs(c.creditCash)}</td><td class="r">${rs(c.expected)}</td><td class="r"><b>${rs(c.counted)}</b></td><td class="r ${c.diff < 0 ? 'neg' : c.diff > 0 ? 'pos' : ''}">${diffText(c.diff)}</td><td class="r">${rs(c.upi)}</td><td>${esc(c.by)}</td><td>${esc(c.note)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}
function trend(p, unit = '%') {
  if (p === null || p === undefined) return '';
  return `<span class="trend ${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '▲' : p < 0 ? '▼' : '•'} ${Math.abs(p)}${unit}</span>`;
}
function periodLabel(x) {
  if (x.days === 1 && x.range === 'custom') x = { ...x, range: 'day' };
  if (x.range === 'day') return x.end === x.today ? 'Today' : x.end === shiftDay(x.today, -1) ? 'Yesterday' : fmtDay(x.end, { weekday: 'long', day: 'numeric', month: 'long' });
  return `${fmtDay(x.start, { day: 'numeric', month: 'short' })} – ${fmtDay(x.end, { day: 'numeric', month: 'short' })}`;
}
function vsLabel(x) { return x.days === 1 ? 'vs day before' : `vs previous ${x.days} days`; }

function viewReport() {
  const x = INS;
  const tabs = `<div class="seg"><button class="${repTab === 'sales' ? 'on' : ''}" data-act="rep-tab" data-tab="sales">Sales</button><button class="${repTab === 'closing' ? 'on' : ''}" data-act="rep-tab" data-tab="closing">Cash closing</button></div>`;
  if (repTab === 'closing') return `<div class="rep-head"><h1>Reports</h1>${tabs}</div>` + viewClosings();
  const maxDay = x ? x.today : '';
  const picker = RQ.range === 'custom'
    ? `<div class="rep-dates">${ico('calendar', 16)}<input type="date" id="rep-from" value="${x ? x.start : ''}" max="${maxDay}" aria-label="From"><span>to</span><input type="date" id="rep-to" value="${x ? x.end : ''}" max="${maxDay}" aria-label="To"><button class="btn gold small" data-act="rep-custom">Show</button></div>`
    : `<label class="rep-dates" title="Pick a date">${ico('calendar', 16)}<input type="date" id="rep-day" value="${x ? x.end : ''}" max="${maxDay}" aria-label="${RQ.range === 'day' ? 'Pick a day' : 'Period ending on'}"></label>`;
  const head = `<div class="rep-head">
      <h1>Reports</h1>${tabs}
      <div class="seg">${RANGES.map(([k, n]) => `<button class="${RQ.range === k ? 'on' : ''}" data-act="rep-range" data-r="${k}">${n}</button>`).join('')}</div>
      <div class="rep-step">
        <button class="btn ghost small" data-act="rep-step" data-n="-1" aria-label="Earlier">${ico('back', 16)}</button>
        <b>${x ? periodLabel(x) : '…'}</b>
        <button class="btn ghost small flip" data-act="rep-step" data-n="1" aria-label="Later" ${!x || x.end >= x.today ? 'disabled' : ''}>${ico('back', 16)}</button>
      </div>
      ${picker}
      ${x && x.end !== x.today ? `<button class="btn ghost small" data-act="rep-today">Today</button>` : ''}
    </div>`;
  if (!x) return head + `<p class="sub">Loading…</p>`;
  const top = x.items[0]?.qty || 1;
  const shown = repAll ? x.items : x.items.slice(0, 10);
  const vs = vsLabel(x);
  const isToday = x.days === 1 && x.end === x.today;
  const oneDay = x.days === 1;

  const best = x.items.length ? `<div class="best">${shown.map(i => `
      <div class="b-row">
        <span class="rk ${i.rank <= 3 ? 'r' + i.rank : ''}">${i.rank}</span>
        <div class="b-main">
          <div class="b-top"><b>${esc(i.name)}</b><span><b>× ${i.qty}</b> · ${rs(i.amt)}</span></div>
          <div class="b-bar cat-${i.cat}"><i style="width:${Math.max(3, (i.qty / top) * 100)}%"></i></div>
        </div>
        <div class="b-chg">${i.prevQty ? trend(i.qty - i.prevQty, '') : `<span class="trend new">new</span>`}</div>
      </div>`).join('')}</div>
      ${x.items.length > 10 ? `<button class="btn ghost block small" style="margin-top:10px" data-act="rep-all">${repAll ? 'Show top 10' : `Show all ${x.items.length} items`}</button>` : ''}`
    : `<p class="sub">No bills settled ${oneDay ? 'on this day' : 'in these days'}.</p>`;

  const moves = (x.rising.length || x.falling.length) ? `<h2 style="margin-top:22px">Changes ${vs}</h2>
      ${x.rising.length ? `<div class="mv up"><span>Selling more</span>${x.rising.map(m => `<i>${esc(m.name)} <b>+${m.diff}</b></i>`).join('')}</div>` : ''}
      ${x.falling.length ? `<div class="mv down"><span>Selling less</span>${x.falling.map(m => `<i>${esc(m.name)} <b>${m.diff}</b></i>`).join('')}</div>` : ''}` : '';
  const dead = x.notSelling.length && x.items.length ? `<h2 style="margin-top:22px">Not sold even once</h2>
      <p class="sub" style="margin-top:-6px">Think about removing these or putting them on offer.</p>
      <div class="mv">${x.notSelling.map(m => `<i>${esc(m.name)}</i>`).join('')}</div>` : '';

  let chart;
  if (oneDay) {
    const hours = Array.from({ length: 15 }, (_, i) => i + 8); // 8 AM – 10 PM
    const max = Math.max(1, ...x.byHour.slice(8, 23));
    chart = `<h2>Sales by hour</h2>
      ${x.peak !== null ? `<p class="sub" style="margin-top:-6px">Busiest: ${hourLabel(x.peak)} – ${hourLabel((x.peak + 1) % 24)}</p>` : ''}
      <div class="bars">${hours.map(h => `<div class="${h === x.peak ? 'top1' : ''}" style="height:${(x.byHour[h] / max) * 100}%" title="${hourLabel(h)}: ${rs(x.byHour[h])}"></div>`).join('')}</div>
      <div class="bars-x">${hours.map(h => `<span>${h % 3 === 2 ? hourLabel(h).replace(' ', '') : ''}</span>`).join('')}</div>`;
  } else {
    const max = Math.max(1, ...x.daily.map(d => d.total));
    const every = x.daily.length <= 7 ? 1 : x.daily.length <= 31 ? 5 : 15;
    chart = `<h2>Sales by day</h2>
      ${x.bestDay ? `<p class="sub" style="margin-top:-6px">Best day: ${fmtDay(x.bestDay.day)} · ${rs(x.bestDay.total)}</p>` : ''}
      <div class="bars">${x.daily.map(d => `<div class="${x.bestDay && d.day === x.bestDay.day ? 'top1' : ''}" style="height:${(d.total / max) * 100}%" title="${fmtDay(d.day)}: ${rs(d.total)} · ${d.bills} bills"></div>`).join('')}</div>
      <div class="bars-x">${x.daily.map((d, i) => `<span>${(x.daily.length - 1 - i) % every === 0 ? (x.daily.length <= 7 ? fmtDay(d.day, { weekday: 'short' }) : fmtDay(d.day, { day: 'numeric' })) : ''}</span>`).join('')}</div>`;
  }

  const voids = x.voids.count ? `<div class="panel void-panel">
      <h2>${ico('trash', 18)} Cleared bills · ${x.voids.count} · ${rs(x.voids.amount)}</h2>
      <table class="list">${x.voids.list.map(v => `<tr><td><b>${tname(v.table)}</b> · ${esc(v.reason)}<div class="sub">${oneDay ? '' : fmtDay(v.day) + ' · '}${timeStr(new Date(v.at))} by ${esc(whoName(v))} · ${v.lines.map(l => `${l.qty} × ${esc(l.name)}`).join(', ') || 'empty'}</div></td><td class="r">${rs(v.total)}</td></tr>`).join('')}</table>
    </div>` : '';

  const wa = isToday && R ? `<div class="panel">
      <h2>WhatsApp message</h2>
      <p class="sub" style="margin-top:-6px">Goes to +${esc(R.wa)} at ${hourLabel(S.reportHour)}${R.waAuto ? ' automatically' : ''}</p>
      <div class="wa-preview"><div class="bubble">${esc(R.text)}</div></div>
      <button class="btn green block" style="margin-top:14px" data-act="wa-send">Send to WhatsApp now</button>
    </div>` : '';
  const low = isToday && R && R.low && R.low.length ? `<div class="panel"><h2>Low stock</h2><table class="list">${R.low.map(i => `<tr><td>${esc(i.name)}</td><td class="r" style="color:${i.stock <= 0 ? 'var(--red)' : 'var(--gold)'}">${i.stock <= 0 ? 'Out' : i.stock + ' ' + esc(i.unit) + ' left'}</td></tr>`).join('')}</table></div>` : '';

  return head + `
    <div class="stats">
      <div class="stat hero"><div class="k">Total sales</div><div class="v">${rs(x.total)}</div>
        <div class="k sm">${trend(x.change.total)} ${x.change.total !== null ? vs : ''}${x.profit !== null ? ` · profit ${rs(x.profit)}` : ''}</div></div>
      <div class="stat"><div class="k">Bills</div><div class="v">${x.bills}</div><div class="k sm">${trend(x.change.bills)}</div></div>
      <div class="stat"><div class="k">Average bill</div><div class="v">${rs(x.avgBill)}</div><div class="k sm">${x.prev.avgBill ? `was ${rs(x.prev.avgBill)}` : ''}</div></div>
      <div class="stat"><div class="k">Cash · UPI</div><div class="v sm">${rs(x.cash)} <small>·</small> ${rs(x.upi)}</div><div class="k sm">from bills</div></div>
    </div>
    <div class="panel pay-panel">
      <h2>${ico('cash', 18)} Money ${oneDay ? 'this day' : 'in these days'}</h2>
      <div class="pay-grid">
        <div><span>Total sales</span><b>${rs(x.total)}</b><small>${x.bills} bill${x.bills === 1 ? '' : 's'}${x.qrOrders ? ` · ${x.qrOrders} QR order${x.qrOrders === 1 ? '' : 's'}` : ''}</small></div>
        <div><span>Cash collection</span><b>${rs(x.received.cash)}</b><small>bills ${rs(x.cash)}${x.creditIn.cash ? ` + credit ${rs(x.creditIn.cash)}` : ''}</small></div>
        <div><span>UPI collection</span><b>${rs(x.received.upi)}</b><small>bills ${rs(x.upi)}${x.creditIn.upi ? ` + credit ${rs(x.creditIn.upi)}` : ''}</small></div>
        <div><span>Split payments</span><b>${x.split.count}</b><small>${x.split.count ? `${rs(x.split.total)} = cash ${rs(x.split.cash)} + UPI ${rs(x.split.upi)}` : 'none'}</small></div>
        <div class="cr"><span>Given on credit</span><b>${rs(x.credit)}</b><small>${x.creditBills} bill${x.creditBills === 1 ? '' : 's'}</small></div>
        <div class="cr"><span>Credit collected</span><b>${rs(x.creditIn.cash + x.creditIn.upi)}</b><small>${x.creditIn.count} payment${x.creditIn.count === 1 ? '' : 's'}</small></div>
        <div class="cr"><span>Outstanding credit (now)</span><b>${rs(x.outstanding)}</b><small><a href="#/credit">${x.outstandingBills} open bill${x.outstandingBills === 1 ? '' : 's'} →</a></small></div>
        <div><span>Bills by method</span><b class="sm">${Object.entries(x.methods).filter(([, n]) => n).map(([m, n]) => `${m} ${n}`).join(' · ') || '—'}</b></div>
      </div>
    </div>
    <div class="rgrid">
      <div class="panel"><h2>${ico('chart', 18)} Best sellers</h2>${best}${moves}${dead}</div>
      <div class="rcol">
        <div class="panel">${chart}</div>
        ${voids}${low}${wa}
      </div>
    </div>`;
}
async function sendReport() {
  if (!S.settings.waAuto) {
    // One tap: open WhatsApp with the report typed in, and mark today as sent.
    const r = await api('/api/report').catch(() => null);
    if (!r) return toast('Could not build the report');
    window.open(`https://wa.me/${r.wa}?text=${encodeURIComponent(r.text)}`, '_blank', 'noopener');
    op(() => api('/api/report/send', { method: 'POST' }));
    return;
  }
  const r = await op(() => api('/api/report/send', { method: 'POST' }));
  if (!r) return;
  if (r.sent) return toast('Report sent on WhatsApp');
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet">
    <h1>Couldn’t send automatically</h1><p class="sub">${esc(r.reason || '')}</p>
    <a class="btn green block" href="${esc(r.link)}" target="_blank" rel="noopener" style="margin:14px 0 10px">Open WhatsApp instead</a>
    <button class="btn ghost block" data-act="close-modal">Close</button></div></div>`;
}

/* ---------------- QR stickers ---------------- */
// Printing uses its own A4 pages (#print-area), never the screen layout, so a sticker is
// never cut across two pages: "1 per page" = one large centred sticker on each A4 sheet.
const stickerHTML = (t, size, link) => `
  <div class="sticker">
    <img class="logo" src="assets/logo.png" alt="Palleturi Cafe">
    <div class="tn">${t === 0 ? 'PARCEL' : 'TABLE ' + t}</div>
    <div class="qrbox" data-qr-text="${esc(menuUrl(t))}" data-size="${size}"></div>
    <div class="cap">Scan to order<br>ఆర్డర్ చేయడానికి స్కాన్ చేయండి</div>
    ${link ? `<div class="no-print sk-acts"><button class="btn small" data-act="print-one" data-t="${t}">${ico('printer', 15)} Print</button><a href="${esc(menuUrl(t))}" target="_blank" rel="noopener">Open as customer ↗</a></div>` : ''}
  </div>`;
function viewQR() {
  const list = [...Array.from({ length: S.tableCount }, (_, i) => i + 1), 0];
  return `
    <div class="no-print qr-head">
      <div><h1>QR stickers</h1><div class="sub">Print and stick one on each table. Scanning opens that table’s menu.</div></div>
      <div class="row">
        <button class="btn gold" data-act="print" data-per="1">${ico('printer', 18)} Print all · 1 per page</button>
        <button class="btn ghost" data-act="print" data-per="4">4 per page</button>
      </div>
    </div>
    <div class="stickers">${list.map(t => stickerHTML(t, 150, true)).join('')}</div>`;
}
function printStickers(list, per) {
  document.getElementById('print-area')?.remove();
  const size = per === 1 ? 420 : 200; // px; 420 px ≈ 11 cm on A4, easy to scan from a table
  const pages = [];
  for (let i = 0; i < list.length; i += per) pages.push(list.slice(i, i + per));
  const area = document.createElement('div');
  area.id = 'print-area';
  area.className = per === 1 ? 'one' : 'four';
  area.innerHTML = pages.map(pg => `<section class="print-page">${pg.map(t => stickerHTML(t, size, false)).join('')}</section>`).join('');
  document.body.appendChild(area);
  document.body.classList.add('printing');
  drawQRs(area);
  const done = () => { document.body.classList.remove('printing'); area.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  // Wait for the QR images and the logo to be ready before opening the print dialog.
  const imgs = [...area.querySelectorAll('img')];
  Promise.all(imgs.map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; }))).then(() => setTimeout(() => window.print(), 450));
}

/* ---------------- settings ---------------- */
let OPS = null;
async function loadOps() { try { OPS = (await api('/api/operators')).operators; } catch (e) { OPS = []; } }
function viewSettings() {
  const st = S.settings;
  if (OPS === null && !viewSettings.loading) { viewSettings.loading = true; loadOps().then(() => { viewSettings.loading = false; if (parts()[0] === 'settings' && !$('#modal').innerHTML) render(); }); }
  return `
    <h1>Settings</h1>
    <div class="rgrid">
      <div class="panel">
        ${pushCard()}
        <h2 style="margin-top:22px">Cafe</h2>
        <div class="field"><label for="upi">UPI ID (for the payment QR)</label><input id="upi" data-set="upi" data-dirty="cafe" placeholder="name@bank" value="${esc(st.upi)}"></div>
        <div class="field"><label for="wa">Owner WhatsApp (with country code)</label><input id="wa" data-set="wa" data-dirty="cafe" inputmode="numeric" value="${esc(st.wa)}"></div>
        <div class="row">
          <div class="field"><label for="op">Owner PIN</label><input id="op" data-set="ownerPin" data-dirty="cafe" inputmode="numeric" maxlength="4" value="${esc(st.ownerPin)}"></div>
          <div class="field"><label for="sp">Staff PIN</label><input id="sp" data-set="staffPin" data-dirty="cafe" inputmode="numeric" maxlength="4" value="${esc(st.staffPin)}"></div>
        </div>
        <div class="save-bar"><span class="sub" id="save-cafe-note">All changes saved</span><button class="btn gold" id="save-cafe" data-act="save-cafe" disabled>Save</button></div>
        <p class="sub">Staff can take orders, settle bills (cash, UPI, split, credit) and see the Credit list. Only the owner sees reports, stock, QR stickers and settings.</p>
        <p class="sub">Nightly WhatsApp: ${st.waAuto ? 'sends automatically from the server.' : 'one-tap reminder at 10 PM (automatic sending not set up on the server).'}</p>
        <h2 style="margin-top:22px">Credit (udhaar)</h2>
        <label class="qr-row"><input type="checkbox" class="switch" data-act="set-toggle" data-key="staffCollectCredit" ${st.staffCollectCredit ? 'checked' : ''}><span>Staff PIN can take credit payments</span></label>
        <div class="field"><label for="duedays">Credit is overdue after (days)</label><input id="duedays" data-set="creditDueDays" data-dirty="cafe" inputmode="numeric" maxlength="3" value="${st.creditDueDays}"></div>
        <div class="save-bar"><span class="sub" id="save-cafe-note2"></span><button class="btn gold small" data-act="save-cafe">Save</button></div>
        <h2 style="margin-top:22px">Grand Opening & Ribbon-Cutting</h2>
        <p class="sub" style="margin-top:-6px">Show a countdown and ribbon-cutting welcome on the customer QR menu before you open.</p>
        <label class="qr-row"><input type="checkbox" class="switch" data-act="launch-toggle" ${st.launch?.enabled ? 'checked' : ''}><span>Enable Grand Opening countdown</span></label>
        <div class="field"><label for="launch-at">Opening date & time</label><input id="launch-at" type="datetime-local" value="${st.launch?.launchAt ? new Date(st.launch.launchAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}"></div>
        <div class="row" style="flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <button class="btn gold small" data-act="launch-demo">Preview / Demo Grand Opening</button>
          <button class="btn small" data-act="launch-save">Save time</button>
          <button class="btn small ghost" data-act="launch-go">Cut Ribbon / Go Live Now</button>
          ${st.launch?.launched ? `<button class="btn small ghost" data-act="launch-reset">Reset</button>` : ''}
        </div>
        <p class="sub" style="margin:0">Status: <b>${!st.launch?.enabled ? 'Off (menu opens directly)' : st.launch?.launched ? 'Live (ribbon cut!)' : 'Countdown active on customer QR menu'}</b></p>
      </div>
      <div class="panel">
        <h2>Operators</h2>
        <p class="sub" style="margin-top:-6px">Give each person their own PIN. Bills, credit and stock changes then show their name. The shared staff PIN keeps working as “Staff”.</p>
        ${OPS === null ? '<p class="sub">Loading…</p>' : OPS.length ? `<div class="ops">${OPS.map(o => `<div class="line ${o.active ? '' : 'off'}"><span class="nm">${ico('user', 16)} ${esc(o.name)}${o.active ? '' : ' <span class="chip">removed</span>'}${o.canCollectCredit ? '' : ' <span class="chip">no credit payments</span>'}</span><b class="pr">PIN ${esc(o.pin)}</b><button class="btn ghost small" data-act="op-edit" data-id="${o.id}">Edit</button></div>`).join('')}</div>` : '<p class="sub">No operators yet.</p>'}
        <button class="btn gold" style="margin-top:12px" data-act="op-add">${ico('plus', 16)} Add operator</button>
      </div>
      <div class="panel">
        <h2>Menu & prices</h2>
        <p class="sub" style="margin-top:-6px">Tap Edit to change a name or price, hide it from the QR menu, or delete it.</p>
        ${S.cats.map(c => `<div style="color:var(--gold);font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.06em;margin:16px 0 6px">${c.name}${c.staffOnly ? ' · counter only' : ''}</div>
          ${S.items.filter(i => i.cat === c.id).map(i => `<div class="line">
            <span class="nm">${esc(i.name)}${!c.staffOnly && !i.qr ? ' <span class="chip">not on QR</span>' : ''}</span>
            <b class="pr">${rs(i.price)}</b>
            <button class="btn ghost small" data-act="item-edit" data-id="${i.id}">Edit</button>
          </div>`).join('')}`).join('')}
        <button class="btn gold" style="margin-top:22px" data-act="add-item">${ico('plus', 16)} Add product</button>
      </div>
    </div>`;
}

/* ---------------- clear a bill (needs a reason; the owner is told) ---------------- */
const CLEAR_REASONS = ['Customer left', 'Wrong entry', 'Customer changed mind', 'Other'];
function openClear(t) {
  const tb = S.tables[t]; if (!tb) return;
  const amt = linesTotal(tb.lines), n = linesCount(tb.lines);
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Clear bill">
    <div class="day-head">${ico('trash', 24)}<div><h1>Clear ${tname(t)} bill?</h1><div class="sub">${n} item${n === 1 ? '' : 's'} · ${rs(amt)}</div></div></div>
    <div class="field"><label>Why are you clearing it?</label><div class="cats wrap" id="clr-reason">${CLEAR_REASONS.map(r => `<button data-act="clr-reason" data-r="${r}">${r}</button>`).join('')}</div></div>
    <div class="field"><input id="clr-note" maxlength="100" placeholder="Add details (optional)" autocomplete="off"></div>
    <p class="hint">${role === 'owner' ? 'It is kept in the report under Cleared bills.' : 'The owner will see this in the report and on their phone.'}</p>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn danger" data-act="clr-go" data-t="${t}">${ico('trash', 16)} Clear bill</button></div>
  </div></div>`;
}
async function clearGo(t) {
  const pick = $('#clr-reason .on')?.dataset.r, note = ($('#clr-note').value || '').trim();
  if (!pick) return toast('Pick a reason');
  if (pick === 'Other' && !note) { $('#clr-note').focus(); return toast('Write the reason'); }
  const reason = pick === 'Other' ? note : note ? `${pick}: ${note}` : pick;
  closeModal(); delete S.tables[t]; render();
  const r = await op(() => api(`/api/tables/${t}/clear`, { method: 'POST', body: { reason } }));
  if (r) toast('Bill cleared');
}

/* ---------------- events ---------------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, t = el.dataset.t !== undefined ? +el.dataset.t : null;
  if (a === 'close-modal') { if (e.target === el) closeModal(); return; }
  if (S && role && S.dayStatus !== 'open' && ['add', 'dec', 'clear', 'pay-open', 'send', 'accept'].includes(a)) return toast(lockMsg());
  switch (a) {
    case 'pin': return pressPin(el.dataset.k);
    case 'logout': return logout();
    case 'cat': posCat = el.dataset.cat; posQ = ''; return render();
    case 'add': return addLine(t, el.dataset.id, 1);
    case 'dec': return addLine(t, el.dataset.id, -1);
    case 'clear': return openClear(t);
    case 'clr-reason': document.querySelectorAll('#clr-reason button').forEach(b => b.classList.toggle('on', b === el)); $('#clr-note').placeholder = el.dataset.r === 'Other' ? 'Write the reason' : 'Add details (optional)'; return;
    case 'clr-go': return clearGo(t);
    case 'rep-range': {
      if (el.dataset.r === 'custom' && RQ.range !== 'custom') { RQ.end = INS?.end || null; RQ.start = INS ? shiftDay(INS.end, -6) : null; }
      RQ.range = el.dataset.r; repAll = false; return reloadReport();
    }
    case 'rep-step': {
      if (!INS) return;
      const n = +el.dataset.n, span = INS.days, today = INS.today;
      if (RQ.range === 'custom') { let e2 = shiftDay(INS.end, n * span); if (e2 > today) e2 = today; RQ.end = e2; RQ.start = shiftDay(e2, -(span - 1)); return reloadReport(); }
      let d = shiftDay(INS.end, n * SPAN[RQ.range]); if (today && d >= today) d = null; RQ.day = d; return reloadReport();
    }
    case 'rep-custom': { const a = $('#rep-from').value, b = $('#rep-to').value; if (!a || !b) return toast('Pick both dates'); RQ.start = a <= b ? a : b; RQ.end = a <= b ? b : a; return reloadReport(); }
    case 'rep-today': RQ.day = null; if (RQ.range === 'custom') { RQ.range = 'day'; } return reloadReport();
    case 'rep-tab': repTab = el.dataset.tab; return reloadReport();
    case 'rep-all': repAll = !repAll; return render();
    case 'save-cafe': return saveCafe();
    case 'save-stk': return saveStk();
    case 'item-edit': return openItemEdit(el.dataset.id);
    case 'item-save': return saveItem(el.dataset.id);
    case 'item-del': return confirmItemDel(el.dataset.id);
    case 'item-del-go': return deleteItem(el.dataset.id);
    case 'send': { const tb = S.tables[t]; if (tb) { tb.sent = { ...tb.lines }; render(); } const r = await op(() => api(`/api/tables/${t}/send`, { method: 'POST' })); if (r) toast(`Order sent · ${r.count} item${r.count === 1 ? '' : 's'}`); return; }
    case 'push-on': return enablePush();
    case 'push-off': return disablePush();
    case 'push-hide': try { localStorage.setItem('palleturi.pushBanner', 'hide'); } catch (x) {} return render();
    case 'stk-filter': stockFilter = el.dataset.f; return render();
    case 'stk-tab': stockTab = el.dataset.tab; return render();
    case 'stk-open': return openStockItem(el.dataset.id);
    case 'stk-update': return openUpdateStock(el.dataset.id);
    case 'stk-mode': return openUpdateStock(el.dataset.id, el.dataset.m);
    case 'stk-remove': return openRemove(el.dataset.id);
    case 'stk-reason': document.querySelectorAll('#stk-reason button').forEach(b => b.classList.toggle('on', b === el)); return;
    case 'stk-track': { const on = el.dataset.on === '1'; const r = await op(() => api(`/api/stock/${el.dataset.id}/settings`, { method: 'PUT', body: { track: on } })); if (r) { closeModal(); toast(on ? 'Now tracking this item' : 'Stopped tracking'); await loadStock(); render(); } return; }
    case 'stk-in-save': {
      const qty = stockInTotal(); if (!qty) return;
      const usePacks = $('#stk-usepacks')?.checked;
      const bill = $('#stk-bill').value.trim(), purchaseDate = $('#stk-pdate')?.value || '';
      const body = usePacks
        ? { packs: numIn('stk-packs'), packSize: numIn('stk-size'), loose: numIn('stk-loose'), packPrice: ($('#stk-pprice').value.trim() || null), billAmount: bill === '' ? null : bill, purchaseDate, supplier: $('#stk-supplier').value }
        : { qty, packSize: 0, packPrice: ($('#stk-uprice').value.trim() || null), billAmount: bill === '' ? null : bill, purchaseDate, supplier: $('#stk-supplier').value };
      return stockSave(`/api/stock/${el.dataset.id}/in`, body, r => `Added ${qty} · now ${r.stock} in stock`);
    }
    case 'stk-count-confirm': return confirmCountSave(el.dataset.id);
    case 'stk-count-cancel': { if ($('#stk-confirm-box')) $('#stk-confirm-box').style.display = 'none'; if ($('#stk-count-actions')) $('#stk-count-actions').style.display = ''; return; }
    case 'stk-count-save': { const actual = ($('#stk-actual').value || '').replace(/\D/g, ''); if (actual === '') return; const cdt = $('#stk-cdt')?.value || ''; return stockSave(`/api/stock/${el.dataset.id}/count`, { actual: +actual, reason: $('#stk-why').value, at: cdt || undefined }, r => `Stock updated to ${r.stock}`); }
    case 'stk-remove-save': { const qty = numIn('stk-rm'); if (!qty) return toast('Enter how many'); const reason = $('#stk-reason .on')?.dataset.r || 'other'; return stockSave(`/api/stock/${el.dataset.id}/remove`, { qty, reason, note: $('#stk-rmnote').value }, r => `Removed ${qty} · now ${r.stock} in stock`); }
    case 'open-day': return openOpenDay();
    case 'reopen-day': return openReopen();
    case 'reopen-go': { const r = await op(() => api('/api/day/reopen', { method: 'POST' })); if (r) { closeModal(); toast(`Cafe reopened · ${rs(r.float)} in the drawer`); } return; }
    case 'open-day-go': return openDayGo();
    case 'close-day': return openCloseDay();
    case 'close-day-go': return closeDayGo();
    case 'close-done': closeModal(); return render();
    case 'close-lock': closeModal(); return logout();
    case 'pay-open': return openPay(t, el.dataset.m);
    case 'cash-quick': $('#cash').value = el.dataset.v; return updateChange();
    case 'pay-tab': if (PAY) { PAY.method = el.dataset.m; renderPay(); } return;
    case 'pay-go': return payGo();
    case 'cust-pick': if (PAY) { PAY.cust = PAY.matches.find(c => c.id === el.dataset.id) || null; renderPay(); } return;
    case 'cust-clear': if (PAY) { PAY.cust = null; renderPay(); } return;
    case 'accept': return accept(el.dataset.oid);
    case 'reject': return reject(el.dataset.oid);
    case 'alarm-toggle': alarmOn = !alarmOn; try { localStorage.setItem('palleturi.alarm', alarmOn ? 'on' : 'off'); } catch (e) {} if (alarmOn) unlockAudio(); syncOrderAlarm(); toast(alarmOn ? 'Order alarm turned on' : 'Order alarm muted'); return render();
    case 'alarm-silence': (S?.pending || []).forEach(o => silencedOrders.add(o.id)); stopOrderAlarm(); toast('Alarm silenced for current orders'); return render();
    case 'm-add': cart[el.dataset.id] = (cart[el.dataset.id] || 0) + 1; return render();
    case 'm-dec': cart[el.dataset.id]--; if (cart[el.dataset.id] <= 0) delete cart[el.dataset.id]; return render();
    case 'm-send': return sendOrder(t);
    case 'm-lang': lang = lang === 'te' ? 'en' : 'te'; try { localStorage.setItem('palleturi.lang', lang); } catch (x) {} return render();
    case 'm-jump': e.preventDefault(); document.getElementById('sec-' + el.dataset.cat)?.scrollIntoView({ behavior: 'smooth' }); return;
    case 'wa-send': return sendReport();
    case 'print': return printStickers([...Array.from({ length: S.tableCount }, (_, i) => i + 1), 0], +el.dataset.per || 1);
    case 'print-one': return printStickers([t], 1);
    case 'add-item': return openNewItem();
    case 'ni-save': return saveNewItem();
    case 'op-add': return openOperator(null);
    case 'op-edit': return openOperator(el.dataset.id);
    case 'op-save': return saveOperator(el.dataset.id || null);
    case 'op-active': { const r = await op(() => api(`/api/operators/${el.dataset.id}`, { method: 'PUT', body: { active: el.dataset.on === '1' } })); if (r) { closeModal(); toast(el.dataset.on === '1' ? 'Operator turned back on' : 'Operator removed · logged out'); await loadOps(); render(); } return; }
    case 'set-toggle': { const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: el.dataset.key, value: el.checked } })); if (r) toast('Saved'); return; }
    case 'launch-demo': return openGrandOpening({ targetMs: Date.now() + 5000, demo: true });
    case 'launch-toggle': { const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: 'launch', value: { enabled: el.checked } } })); if (r) { S.settings.launch = r.launch; toast(el.checked ? 'Grand Opening countdown enabled' : 'Grand Opening countdown turned off'); render(); } return; }
    case 'launch-save': { const v = $('#launch-at')?.value; const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: 'launch', value: { launchAt: v ? new Date(v).getTime() : null } } })); if (r) { S.settings.launch = r.launch; toast('Opening date & time saved'); render(); } return; }
    case 'launch-go': { const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: 'launch', value: { enabled: true, launched: true } } })); if (r) { S.settings.launch = r.launch; toast('Ribbon cut! Website is live'); render(); } return; }
    case 'launch-reset': { const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: 'launch', value: { launched: false } } })); if (r) { S.settings.launch = r.launch; toast('Launch status reset'); render(); } return; }
  }
});
// Search and cash box update only their own part of the page (keeps typing smooth).
document.addEventListener('input', e => {
  if (e.target.id === 'search') { posQ = e.target.value; const box = $('#items'); if (box) box.innerHTML = itemsHTML(+parts()[1]); document.querySelectorAll('.cats button').forEach(b => b.classList.toggle('on', !posQ && b.dataset.cat === posCat)); }
  else if (e.target.id === 'cash') updateChange();
  else if (['ni-packs', 'ni-size', 'ni-pprice', 'ni-price', 'ni-unit', 'ni-qty', 'ni-uprice'].includes(e.target.id)) newItemSum();
  else if (e.target.id === 'm-note') orderNote = e.target.value;
  else if (e.target.id === 'sp-cash' || e.target.id === 'sp-upi') splitCheck(e.target.id);
  else if (e.target.id === 'cr-cash' || e.target.id === 'cr-upi') creditCheck();
  else if (e.target.id === 'cr-mobile' || e.target.id === 'cr-name') { creditCheck(); custLookup(); }
  else if (e.target.id === 'stk-search') { stockQ = e.target.value; render(); }
  else if (e.target.id === 'stk-usepacks') { const on = e.target.checked; if ($('#stk-pack-fields')) $('#stk-pack-fields').style.display = on ? '' : 'none'; if ($('#stk-direct-fields')) $('#stk-direct-fields').style.display = on ? 'none' : ''; stockInTotal(); }
  else if (['stk-packs', 'stk-loose', 'stk-size', 'stk-pprice', 'stk-qty', 'stk-uprice'].includes(e.target.id)) stockInTotal();
  else if (e.target.id === 'stk-bill') { e.target.dataset.typed = e.target.value ? '1' : ''; stockInTotal(); }
  else if (e.target.id === 'stk-actual') countDiff();
  else if (e.target.id === 'cl-cash' || e.target.id === 'cl-float') closeDiff();
  else if (e.target.id === 'op-cash') $('#op-go').disabled = !e.target.value.replace(/\D/g, '');
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && ['stk-actual', 'stk-loose', 'stk-packs', 'stk-qty', 'stk-supplier', 'stk-bill', 'stk-rm'].includes(e.target.id)) { const b = $('#stk-save') || $('[data-act=stk-remove-save]'); if (b && !b.disabled) b.click(); }
  if (e.key === 'Enter' && e.target.id?.startsWith('ie-') && $('#save-item') && !$('#save-item').disabled) $('#save-item').click();
  if (e.key === 'Enter' && e.target.id === 'op-cash' && !$('#op-go').disabled) $('#op-go').click();
  if (e.key === 'Enter' && e.target.id === 'cl-cash' && !$('#cl-go').disabled) $('#cl-go').click();
  if (e.key === 'Enter' && ['cash', 'sp-cash', 'sp-upi'].includes(e.target.id) && $('#pay-go') && !$('#pay-go').disabled) $('#pay-go').click(); if (e.key === 'Escape' && $('#modal').innerHTML) closeModal(); });
// Edits are kept on screen until the Save button is pressed.
document.addEventListener('input', e => {
  const g = e.target.dataset?.dirty; if (!g) return;
  const btn = $('#save-' + g), note = $('#save-' + g + '-note');
  if (btn) btn.disabled = false;
  if (note) { note.textContent = 'Not saved yet'; note.classList.add('unsaved'); }
});
function savedState(g) {
  const btn = $('#save-' + g), note = $('#save-' + g + '-note');
  if (btn) { btn.disabled = true; btn.textContent = 'Save'; }
  if (note) { note.textContent = 'All changes saved ✓'; note.classList.remove('unsaved'); }
}
async function saveCafe() {
  const btn = $('#save-cafe'); btn.disabled = true; btn.textContent = 'Saving…';
  const st = S.settings, changed = [...document.querySelectorAll('[data-set]')].filter(el => String(st[el.dataset.set] ?? '') !== el.value.trim());
  for (const el of changed) {
    const r = await op(() => api('/api/settings', { method: 'PUT', body: { key: el.dataset.set, value: el.value } }));
    if (!r) { btn.disabled = false; btn.textContent = 'Save'; el.focus(); return; }
    st[el.dataset.set] = el.value.trim();
  }
  savedState('cafe'); toast(changed.length ? 'Settings saved' : 'Nothing changed');
}
async function saveStk() {
  if (!stkItem) return;
  const btn = $('#save-stk'); btn.disabled = true; btn.textContent = 'Saving…';
  const body = Object.fromEntries([...document.querySelectorAll('[data-stkset]')].map(el => [el.dataset.stkset, el.value.trim()]));
  const r = await op(() => api(`/api/stock/${stkItem.id}/settings`, { method: 'PUT', body }));
  if (!r) { btn.disabled = false; btn.textContent = 'Save'; return; }
  await loadStock(); stkItem = stkFind(stkItem.id) || stkItem;
  savedState('stk'); toast('Stock settings saved');
}

/* ---------------- new product, with optional packet-based stock (owner) ---------------- */
function openNewItem() {
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left wide" role="dialog" aria-label="Add product">
    <h1>Add product</h1>
    <div class="grid2">
      <div class="field"><label for="ni-name">Product name</label><input id="ni-name" maxlength="60" placeholder="e.g. Good Day biscuit"></div>
      <div class="field"><label for="ni-cat">Category</label><select id="ni-cat">${S.cats.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></div>
      <div class="field"><label for="ni-price">Selling price (₹)</label><input id="ni-price" inputmode="numeric" placeholder="5"></div>
      <div class="field"><label>Stock</label><label class="qr-row" style="margin:6px 0 0"><input type="checkbox" class="switch" id="ni-track" checked><span>Track stock</span></label></div>
    </div>
    <div id="ni-stock">
      <div class="grid2">
        <div class="field"><label for="ni-unit-sel">Sold by</label><select id="ni-unit-sel"><option value="pcs">Individual piece (pcs)</option><option value="packets">Packet (packets)</option><option value="bottles">Bottle (bottles)</option><option value="cups">Cup (cups)</option><option value="custom">Other unit…</option></select></div>
        <div class="field" id="ni-unit-wrap" style="display:none"><label for="ni-unit">Custom unit</label><input id="ni-unit" maxlength="20" placeholder="e.g. plates, sticks"></div>
        <div class="field"><label for="ni-low">Low stock alert threshold</label><input id="ni-low" inputmode="numeric" placeholder="5"></div>
      </div>
      <label class="qr-row" style="margin:4px 0 12px"><input type="checkbox" class="switch" id="ni-usepacks"><span>Bought in packets/boxes with multiple pieces inside</span></label>
      <div id="ni-pack-fields" style="display:none">
        <div class="grid2">
          <div class="field"><label for="ni-packname">Purchase unit</label><input id="ni-packname" maxlength="20" value="packet" placeholder="packet, box, crate…"></div>
          <div class="field"><label for="ni-packs">Packets purchased</label><input id="ni-packs" inputmode="numeric" placeholder="2"></div>
          <div class="field"><label for="ni-size">Pieces per packet</label><input id="ni-size" inputmode="numeric" placeholder="20"></div>
          <div class="field"><label for="ni-pprice">Purchase price per packet (₹)</label><input id="ni-pprice" inputmode="decimal" placeholder="80"></div>
        </div>
      </div>
      <div id="ni-direct-fields">
        <div class="grid2">
          <div class="field"><label for="ni-qty">Opening stock quantity (optional)</label><input id="ni-qty" inputmode="numeric" placeholder="0"></div>
          <div class="field"><label for="ni-uprice">Purchase price per unit (₹, optional)</label><input id="ni-uprice" inputmode="decimal" placeholder="e.g. 4"></div>
        </div>
      </div>
      <div class="change ok" id="ni-sum"><span>Opening stock</span><b>0 pcs</b></div>
    </div>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="ni-go" data-act="ni-save">Add product</button></div>
  </div></div>`;
  $('#ni-track').addEventListener('change', e => { $('#ni-stock').style.display = e.target.checked ? '' : 'none'; });
  $('#ni-unit-sel').addEventListener('change', e => { $('#ni-unit-wrap').style.display = e.target.value === 'custom' ? '' : 'none'; newItemSum(); });
  $('#ni-usepacks').addEventListener('change', e => {
    const on = e.target.checked;
    $('#ni-pack-fields').style.display = on ? '' : 'none';
    $('#ni-direct-fields').style.display = on ? 'none' : '';
    newItemSum();
  });
  $('#ni-name').focus();
}
function niUnit() {
  const sel = $('#ni-unit-sel')?.value || 'pcs';
  return sel === 'custom' ? ($('#ni-unit')?.value.trim() || 'pcs') : sel;
}
function newItemSum() {
  const unit = niUnit(), price = numVal('ni-price'), usePacks = $('#ni-usepacks')?.checked;
  let total = 0, per = null;
  if (usePacks) {
    const packs = numVal('ni-packs'), size = numVal('ni-size'), pp = parseFloat($('#ni-pprice')?.value || '');
    total = packs * size;
    per = pp > 0 && size ? Math.round(pp / size * 100) / 100 : null;
  } else {
    total = numVal('ni-qty');
    const up = parseFloat($('#ni-uprice')?.value || '');
    per = up > 0 ? up : null;
  }
  $('#ni-sum').innerHTML = `<span>Opening stock</span><b>${total} ${esc(unit)}${per ? ` <small class="sub">· costs ${rs(per)}/${esc(singular(unit))}${price ? `, sells ${rs(price)} → profit ${rs(Math.round((price - per) * 100) / 100)}` : ''}</small>` : ''}</b>`;
}
async function saveNewItem() {
  const name = $('#ni-name').value.trim(), price = numVal('ni-price'), cat = $('#ni-cat').value;
  if (!name) { $('#ni-name').focus(); return toast('Enter the product name'); }
  if (!(price > 0)) { $('#ni-price').focus(); return toast('Enter the selling price'); }
  const body = { name, cat, price };
  if ($('#ni-track').checked) {
    const unit = niUnit(), usePacks = $('#ni-usepacks')?.checked;
    const lowAt = $('#ni-low').value.trim() === '' ? 5 : numVal('ni-low');
    if (usePacks) {
      const packs = numVal('ni-packs'), size = numVal('ni-size');
      if (packs && !size) { $('#ni-size').focus(); return toast('Enter pieces per packet'); }
      body.stock = { track: true, packName: $('#ni-packname').value.trim(), unit, packs, packSize: size, packPrice: $('#ni-pprice').value.trim(), lowAt };
    } else {
      const qty = numVal('ni-qty');
      body.stock = { track: true, packName: '', unit, qty, packSize: 0, packPrice: $('#ni-uprice').value.trim(), lowAt };
    }
  }
  $('#ni-go').disabled = true;
  const r = await op(() => api('/api/items', { method: 'POST', body }));
  if (!r) { $('#ni-go').disabled = false; return; }
  closeModal(); toast(`${name} added`);
  if (parts()[0] === 'stock') { await loadStock(); render(); }
}

/* ---------------- operators (owner) ---------------- */
function openOperator(id) {
  const o = id ? OPS.find(x => x.id === id) : { name: '', pin: '', canCollectCredit: true, active: true };
  if (!o) return;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Operator">
    <h1>${id ? 'Edit operator' : 'Add operator'}</h1>
    <div class="grid2">
      <div class="field"><label for="op-name">Name</label><input id="op-name" maxlength="40" value="${esc(o.name)}" placeholder="e.g. Ravi"></div>
      <div class="field"><label for="op-pin">4-digit PIN</label><input id="op-pin" inputmode="numeric" maxlength="4" value="${esc(o.pin)}" placeholder="0000"></div>
    </div>
    <label class="qr-row"><input type="checkbox" class="switch" id="op-credit" ${o.canCollectCredit ? 'checked' : ''}><span>Can take credit payments</span></label>
    <div class="row" style="margin-top:8px"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" data-act="op-save" ${id ? `data-id="${id}"` : ''}>Save</button></div>
    ${id ? (o.active ? `<button class="btn danger-ghost block" style="margin-top:14px" data-act="op-active" data-id="${id}" data-on="0">${ico('trash', 16)} Remove operator (logs them out)</button>` : `<button class="btn ghost block" style="margin-top:14px" data-act="op-active" data-id="${id}" data-on="1">Turn back on</button>`) : ''}
  </div></div>`;
  $('#op-name').focus();
}
async function saveOperator(id) {
  const body = { name: $('#op-name').value.trim(), pin: $('#op-pin').value.trim(), canCollectCredit: $('#op-credit').checked };
  if (!body.name) return toast('Enter the name');
  if (!/^\d{4}$/.test(body.pin)) return toast('PIN must be 4 digits');
  const r = await op(() => api(id ? `/api/operators/${id}` : '/api/operators', { method: id ? 'PUT' : 'POST', body }));
  if (!r) return;
  closeModal(); toast('Operator saved'); await loadOps(); render();
}

/* ---------------- edit / delete a menu item (owner) ---------------- */
function openItemEdit(id) {
  const it = S.items.find(i => i.id === id); if (!it) return;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Edit ${esc(it.name)}">
    <h1>Edit item</h1><div class="sub" style="margin-bottom:16px">${esc(it.name)}</div>
    <div class="field"><label for="ie-name">Name</label><input id="ie-name" data-dirty="item" maxlength="60" value="${esc(it.name)}"></div>
    <div class="field"><label for="ie-te">Telugu name (QR menu)</label><input id="ie-te" data-dirty="item" maxlength="60" value="${esc(it.te || '')}" placeholder="optional"></div>
    <div class="grid2">
      <div class="field"><label for="ie-price">Price (₹)</label><input id="ie-price" data-dirty="item" inputmode="numeric" value="${it.price}"></div>
      <div class="field"><label for="ie-cat">Category</label><select id="ie-cat" data-dirty="item">${S.cats.map(c => `<option value="${c.id}" ${c.id === it.cat ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
    </div>
    ${it.cat === 'cig' ? '' : `<label class="qr-row"><input type="checkbox" class="switch" id="ie-qr" data-dirty="item" ${it.qr ? 'checked' : ''}><span>Show on the customer QR menu</span></label>`}
    <div class="row" style="margin-top:6px"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="save-item" data-act="item-save" data-id="${id}" disabled>Save</button></div>
    <button class="btn danger-ghost block" style="margin-top:14px" data-act="item-del" data-id="${id}">${ico('trash', 16)} Delete item</button>
  </div></div>`;
  $('#ie-qr')?.addEventListener('change', () => { $('#save-item').disabled = false; });
  $('#ie-cat').addEventListener('change', () => { $('#save-item').disabled = false; });
}
async function saveItem(id) {
  const name = $('#ie-name').value.trim(), price = parseInt(($('#ie-price').value || '').replace(/\D/g, ''), 10);
  if (!name) { $('#ie-name').focus(); return toast('Enter the item name'); }
  if (!(price > 0)) { $('#ie-price').focus(); return toast('Enter a price above ₹0'); }
  const body = { name, te: $('#ie-te').value.trim(), price, cat: $('#ie-cat').value };
  if ($('#ie-qr')) body.qr = $('#ie-qr').checked;
  const btn = $('#save-item'); btn.disabled = true; btn.textContent = 'Saving…';
  const r = await op(() => api(`/api/items/${id}`, { method: 'PUT', body }));
  if (!r) { btn.disabled = false; btn.textContent = 'Save'; return; }
  closeModal(); toast(`Saved · ${name} ${rs(price)}`);
  if (parts()[0] === 'stock') { await loadStock(); render(); }
}
function confirmItemDel(id) {
  const it = S.items.find(i => i.id === id); if (!it) return;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Delete item">
    <div class="day-head">${ico('trash', 24)}<div><h1>Delete ${esc(it.name)}?</h1><div class="sub">${rs(it.price)}</div></div></div>
    <p class="hint" style="margin-top:12px">It will be removed from billing, the QR menu and stock. Past bills and reports still show its sales.</p>
    <div class="row"><button class="btn ghost" data-act="item-edit" data-id="${id}">Cancel</button><button class="btn danger" data-act="item-del-go" data-id="${id}">${ico('trash', 16)} Delete</button></div>
  </div></div>`;
}
async function deleteItem(id) {
  const it = S.items.find(i => i.id === id);
  const r = await op(() => api(`/api/items/${id}`, { method: 'DELETE' }));
  if (!r) return;
  closeModal(); toast(`${it ? it.name : 'Item'} deleted`);
  if (parts()[0] === 'stock') { await loadStock(); render(); }
}

/* ---------------- credit (udhaar) ---------------- */
// Owner: totals, filters, full history. Staff: the list, and taking payments if allowed.
let CR = null, crQ = { status: 'open', period: 'all', from: '', to: '', q: '' }, crTimer = null, COLLECT = null, collectBusy = false;
const CR_STATUS = { pending: 'Pending', partial: 'Partly paid', paid: 'Fully paid' };
async function loadCredit() {
  const q = new URLSearchParams({ status: crQ.status, period: crQ.period, q: crQ.q, ...(crQ.period === 'custom' ? { from: crQ.from, to: crQ.to } : {}) });
  try { CR = await api('/api/credit?' + q); } catch (e) { toast(e.message); CR = CR || { credits: [], canCollect: false }; }
}
function reloadCredit() { loadCredit().then(() => { if (parts()[0] === 'credit') { const box = $('#cr-list'); if (box && !$('#modal').innerHTML) render(); } }); }
const itemsLine = lines => (lines || []).map(l => `${l.qty} × ${esc(l.name)}`).join(', ');
const dateTime = ts => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + timeStr(new Date(ts));
function viewCredit() {
  if (!CR) { if (!viewCredit.loading) { viewCredit.loading = true; loadCredit().then(() => { viewCredit.loading = false; render(); }); } return `<div class="page-head"><h1>Credit</h1></div><p class="sub">Loading…</p>`; }
  const x = CR.summary;
  const chip = (k, v, label) => `<button data-act="cr-filter" data-k="${k}" data-v="${v}" class="${crQ[k] === v ? 'on' : ''}">${label}</button>`;
  return `
    <div class="page-head">
      <div><h1>Credit <span class="sub" style="font-size:16px">· udhaar</span></h1><div class="sub">Bills customers will pay later. Overdue after ${CR.dueDays} days.</div></div>
      <div class="head-r"><button class="btn" data-act="cust-new">${ico('user', 16)} Add customer</button></div>
    </div>
    ${x ? `<div class="kpis">
      <div class="kpi danger"><div class="ico">${ico('book')}</div><div><div class="k">Total outstanding</div><b>${rs(x.outstanding)} <small>· ${x.openBills} bill${x.openBills === 1 ? '' : 's'}</small></b></div></div>
      <div class="kpi brand"><div class="ico">${ico('cash')}</div><div><div class="k">Collected today</div><b>${rs(x.collectedToday)}${x.collectedToday ? ` <small>· cash ${rs(x.collectedTodayCash)} · UPI ${rs(x.collectedTodayUpi)}</small>` : ''}</b></div></div>
      <div class="kpi"><div class="ico">${ico('user')}</div><div><div class="k">Customers with pending credit</div><b>${x.customers}</b></div></div>
      <div class="kpi ${x.overdue ? 'hot' : ''}"><div class="ico">${ico('clock')}</div><div><div class="k">Overdue (${CR.dueDays}+ days)</div><b>${rs(x.overdue)} <small>· ${x.overdueBills}</small></b></div></div>
    </div>` : ''}
    <div class="cr-filters">
      <div class="cats wrap">${chip('status', 'open', 'Not paid yet')}${chip('status', 'pending', 'Pending')}${chip('status', 'partial', 'Partly paid')}${chip('status', 'paid', 'Fully paid')}${chip('status', 'overdue', 'Overdue')}${chip('status', 'all', 'All')}</div>
      <div class="cats wrap">${chip('period', 'all', 'Any date')}${chip('period', 'today', 'Today')}${chip('period', 'week', 'Last 7 days')}${chip('period', 'month', 'Last 30 days')}${chip('period', 'custom', 'Custom')}
        ${crQ.period === 'custom' ? `<span class="rep-dates">${ico('calendar', 16)}<input type="date" id="cr-from" value="${esc(crQ.from)}"><span>to</span><input type="date" id="cr-to" value="${esc(crQ.to)}"><button class="btn gold small" data-act="cr-range">Show</button></span>` : ''}</div>
      <label class="search">${ico('search', 18)}<input id="cr-search" type="search" placeholder="Search name, mobile or bill #" value="${esc(crQ.q)}" autocomplete="off" aria-label="Search credit"></label>
    </div>
    ${x && x.range ? `<p class="sub">In these days: given ${rs(x.range.given)} (${x.range.givenBills} bills) · collected ${rs(x.range.collected)} (cash ${rs(x.range.cash)}, UPI ${rs(x.range.upi)})</p>` : ''}
    <div id="cr-list">${creditRows(CR.credits)}</div>`;
}
function creditRows(list) {
  if (!list.length) return `<div class="panel sub" style="text-align:center">No credit bills here.</div>`;
  return `<div class="tbl-wrap"><table class="list grid-tbl credit-tbl"><thead><tr><th>Customer</th><th>Bill</th><th>Items</th><th>Date & time</th><th>By</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Balance</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(c => `<tr class="${c.overdue ? 'overdue' : ''}">
      <td><button class="link" data-act="cust-open" data-id="${c.customerId}"><b>${esc(c.name)}</b></button><div class="sub">${c.mobile ? esc(c.mobile) : 'no mobile'}</div></td>
      <td><button class="link" data-act="cr-open" data-id="${c.id}">${c.billNo ? '#' + c.billNo : 'view'}</button><div class="sub">${tname(c.table)}</div></td>
      <td class="items">${itemsLine(c.lines)}</td>
      <td>${dateTime(c.at)}</td>
      <td>${esc(whoName(c))}</td>
      <td class="r">${rs(c.total)}</td><td class="r">${rs(c.paid)}</td><td class="r"><b>${rs(c.balance)}</b></td>
      <td><span class="chip st-${c.status}">${CR_STATUS[c.status]}</span>${c.overdue ? ' <span class="chip st-overdue">Overdue</span>' : ''}</td>
      <td>${c.balance > 0 && CR.canCollect ? `<button class="btn gold small" data-act="cr-collect" data-id="${c.id}">Collect</button>` : ''}</td>
    </tr>`).join('')}</tbody></table></div>`;
}
// One credit bill: items, all payments, and a Collect button.
async function openCreditDetail(id) {
  let r; try { r = await api('/api/credit/' + id); } catch (e) { return toast(e.message); }
  const c = r.credit;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left wide" role="dialog" aria-label="Credit bill">
    <div class="day-head">${ico('book', 24)}<div><h1>${esc(c.name)} · ${c.billNo ? 'Bill #' + c.billNo : 'Credit'}</h1><div class="sub">${c.mobile ? esc(c.mobile) + ' · ' : ''}${dateTime(c.at)} · ${tname(c.table)} · by ${esc(whoName(c))}</div></div></div>
    <table class="list">${c.lines.map(l => `<tr><td>${l.qty} × ${esc(l.name)}</td><td class="r">${rs(l.price * l.qty)}</td></tr>`).join('')}
      <tr class="tot"><td>Total</td><td class="r">${rs(c.total)}</td></tr><tr><td>Paid</td><td class="r">${rs(c.paid)}</td></tr><tr class="tot"><td>Balance</td><td class="r">${rs(c.balance)}</td></tr></table>
    <p><span class="chip st-${c.status}">${CR_STATUS[c.status]}</span>${c.overdue ? ' <span class="chip st-overdue">Overdue</span>' : ''}</p>
    <h2>Payment history</h2>
    ${r.payments.length ? payHistory(r.payments) : '<p class="sub">No payments yet.</p>'}
    <div class="row" style="margin-top:14px"><button class="btn ghost" data-act="close-modal">Close</button>${c.balance > 0 && CR?.canCollect !== false ? `<button class="btn gold" data-act="cr-collect" data-id="${c.id}">Collect payment</button>` : ''}</div>
  </div></div>`;
}
const payHistory = pays => `<table class="list">${pays.map(p => `<tr><td>${dateTime(p.at)}<div class="sub">${p.kind === 'sale' ? 'Paid when the bill was made' : 'Credit payment'}${p.billNo ? ' · bill #' + p.billNo : ''} · by ${esc(whoName(p))}</div></td><td class="r"><b>${rs(p.amount)}</b><div class="sub">${[p.cash ? 'cash ' + rs(p.cash) : '', p.upi ? 'UPI ' + rs(p.upi) : ''].filter(Boolean).join(' + ')}</div></td></tr>`).join('')}</table>`;
// A customer: everything they owe, all bills and payments. Collect pays the oldest bills first.
async function openCustomer(id) {
  let r; try { r = await api('/api/customers/' + id); } catch (e) { return toast(e.message); }
  const c = r.customer;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left wide" role="dialog" aria-label="Customer">
    <div class="day-head">${ico('user', 24)}<div><h1>${esc(c.name)}</h1><div class="sub">${c.mobile ? esc(c.mobile) : 'No mobile saved'} · ${r.credits.length} credit bill${r.credits.length === 1 ? '' : 's'}</div></div></div>
    <div class="change ${r.balance ? 'short' : 'ok'}"><span>Pending now</span><b>${rs(r.balance)}</b></div>
    ${r.balance && r.canCollect ? `<button class="btn gold block" data-act="cust-collect" data-id="${c.id}" style="margin-bottom:14px">Collect payment (oldest bills first)</button>` : ''}
    <h2>Credit bills</h2>
    ${r.credits.length ? `<table class="list">${r.credits.map(x => `<tr><td><button class="link" data-act="cr-open" data-id="${x.id}">${x.billNo ? '#' + x.billNo : 'bill'}</button> · ${dateTime(x.at)}<div class="sub">${itemsLine(x.lines)}</div></td><td class="r">${rs(x.total)}<div class="sub">${x.balance ? 'owes ' + rs(x.balance) : 'paid ✓'}</div></td></tr>`).join('')}</table>` : '<p class="sub">No credit bills.</p>'}
    <h2>Payments</h2>
    ${r.payments.length ? payHistory(r.payments) : '<p class="sub">No payments yet.</p>'}
    <button class="btn ghost block" data-act="close-modal" style="margin-top:14px">Close</button>
  </div></div>`;
  COLLECT = { customerId: c.id, name: c.name, owed: r.balance };
}
function openCollect(target) {
  // target: { creditId?, customerId, name, owed, billNo? }
  COLLECT = { ...target, key: newKey() };
  const T2 = COLLECT;
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Collect credit">
    <div class="day-head">${ico('cash', 24)}<div><h1>Collect from ${esc(T2.name)}</h1><div class="sub">${T2.creditId ? `Bill #${T2.billNo ?? ''} · ` : 'Oldest bills first · '}pending ${rs(T2.owed)}</div></div></div>
    <div class="grid2">
      <div class="field"><label for="co-cash">Cash ₹</label><input id="co-cash" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
      <div class="field"><label for="co-upi">UPI ₹</label><input id="co-upi" class="amt-in" inputmode="numeric" placeholder="0" autocomplete="off"></div>
    </div>
    <div class="quick"><button data-act="co-full" data-m="cash">Full ${rs(T2.owed)} cash</button><button data-act="co-full" data-m="upi">Full ${rs(T2.owed)} UPI</button></div>
    <div class="change" id="co-check"><span>Receiving</span><b>${rs(0)}</b></div>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" id="co-go" data-act="co-go" disabled>Record payment</button></div>
  </div></div>`;
  $('#co-cash').focus();
}
function collectCheck() {
  const cash = numVal('co-cash'), upi = numVal('co-upi'), amt = cash + upi, left = COLLECT.owed - amt, box = $('#co-check');
  box.className = 'change ' + (amt > COLLECT.owed ? 'short' : amt ? 'ok' : '');
  box.innerHTML = amt > COLLECT.owed ? `<span>Too much</span><b>Only ${rs(COLLECT.owed)} is pending</b>` : amt ? `<span>Receiving ${rs(amt)}</span><b>${left ? rs(left) + ' still pending' : 'Fully paid ✓'}</b>` : `<span>Receiving</span><b>${rs(0)}</b>`;
  $('#co-go').disabled = !(amt > 0 && amt <= COLLECT.owed);
}
async function collectGo() {
  if (collectBusy || !COLLECT) return;
  const body = { customerId: COLLECT.customerId, cash: numVal('co-cash'), upi: numVal('co-upi'), key: COLLECT.key };
  if (COLLECT.creditId) body.creditId = COLLECT.creditId;
  if (!confirm(`Record ${rs(body.cash + body.upi)} received from ${COLLECT.name}${body.cash && body.upi ? ` (cash ${rs(body.cash)} + UPI ${rs(body.upi)})` : body.cash ? ' in cash' : ' by UPI'}?`)) return;
  collectBusy = true; $('#co-go').disabled = true; $('#co-go').textContent = 'Saving…';
  const r = await op(() => api('/api/credit/collect', { method: 'POST', body }));
  collectBusy = false;
  if (!r) { if ($('#co-go')) { $('#co-go').textContent = 'Record payment'; collectCheck(); } return; }
  closeModal(); COLLECT = null;
  toast(r.duplicate ? 'Already recorded' : `${rs(r.amount)} received · ${r.balance ? rs(r.balance) + ' still pending' : 'fully paid ✓'}`);
  await loadCredit(); render();
}
function openNewCustomer() {
  $('#modal').innerHTML = `<div class="overlay" data-act="close-modal"><div class="sheet left" role="dialog" aria-label="Add customer">
    <h1>Add customer</h1><p class="sub">Save a regular customer once; pick them at checkout. The mobile number keeps people with the same name apart.</p>
    <div class="grid2"><div class="field"><label for="nc-name">Name</label><input id="nc-name" maxlength="60"></div><div class="field"><label for="nc-mobile">Mobile (optional)</label><input id="nc-mobile" inputmode="tel" maxlength="14"></div></div>
    <div class="row"><button class="btn ghost" data-act="close-modal">Cancel</button><button class="btn gold" data-act="cust-save">Save customer</button></div>
  </div></div>`;
  $('#nc-name').focus();
}
async function crAction(a, el) {
  switch (a) {
    case 'cr-filter': crQ[el.dataset.k] = el.dataset.v; if (el.dataset.k === 'period' && el.dataset.v === 'custom' && !crQ.from) { crQ.to = dayKey(); crQ.from = shiftDay(crQ.to, -6); } await loadCredit(); return render();
    case 'cr-range': crQ.from = $('#cr-from').value; crQ.to = $('#cr-to').value; if (!crQ.from || !crQ.to) return toast('Pick both dates'); await loadCredit(); return render();
    case 'cr-open': return openCreditDetail(el.dataset.id);
    case 'cust-open': return openCustomer(el.dataset.id);
    case 'cr-collect': { const c = CR?.credits.find(x => x.id === el.dataset.id) || (await api('/api/credit/' + el.dataset.id).catch(() => null))?.credit; if (!c) return; return openCollect({ creditId: c.id, customerId: c.customerId, name: c.name, owed: c.balance, billNo: c.billNo }); }
    case 'cust-collect': return openCollect({ customerId: COLLECT.customerId, name: COLLECT.name, owed: COLLECT.owed });
    case 'co-full': $('#co-cash').value = el.dataset.m === 'cash' ? COLLECT.owed : ''; $('#co-upi').value = el.dataset.m === 'upi' ? COLLECT.owed : ''; return collectCheck();
    case 'co-go': return collectGo();
    case 'cust-new': return openNewCustomer();
    case 'cust-save': {
      const name = $('#nc-name').value.trim(), mobile = $('#nc-mobile').value.trim();
      if (!name) return toast('Enter the name');
      const r = await op(() => api('/api/customers', { method: 'POST', body: { name, mobile } }));
      if (r) { closeModal(); toast(`${name} saved`); }
      return;
    }
  }
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (/^(cr-|cust-new|cust-save|cust-open|cust-collect|co-)/.test(el.dataset.act)) crAction(el.dataset.act, el);
});
document.addEventListener('input', e => {
  if (e.target.id === 'co-cash' || e.target.id === 'co-upi') collectCheck();
  if (e.target.id === 'cr-search') { crQ.q = e.target.value; clearTimeout(crTimer); crTimer = setTimeout(async () => { await loadCredit(); const box = $('#cr-list'); if (box) box.innerHTML = creditRows(CR.credits); }, 250); }
});

/* ---------------- clock and timers ---------------- */
setInterval(() => {
  document.querySelectorAll('.clock').forEach(c => { c.textContent = timeStr(new Date()); });
  document.querySelectorAll('[data-since]').forEach(el => { const s = ago(+el.dataset.since); el.textContent = el.closest('.when') ? s + ' ago' : s; });
}, 20000);

/* ---------------- Grand Opening Countdown & Ribbon-Cutting ---------------- */
let launchActive = false;
function fireworksAndFlowers(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width = window.innerWidth, h = canvas.height = window.innerHeight;
  const fwColors = ['#FFE08A', '#F5A91B', '#FF5E6C', '#4CC38A', '#FFF8E1', '#FF9F43'];
  const petalColors = ['#FF9E1B', '#E84A5F', '#FFD166', '#FFF5E6', '#F46036'];
  const rockets = [], sparks = [], petals = [];

  function spawnRocket(xFrac) {
    rockets.push({
      x: w * xFrac, y: h + 10,
      vx: (Math.random() - 0.5) * 1.6, vy: -(9.5 + Math.random() * 4.5),
      targetY: h * (0.16 + Math.random() * 0.28),
      color: fwColors[Math.floor(Math.random() * fwColors.length)],
      trail: [],
    });
  }
  function explode(x, y, color) {
    const count = 58;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.15;
      const spd = 2.2 + Math.random() * 5.2;
      sparks.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 1, decay: 0.012 + Math.random() * 0.01, sz: 2 + Math.random() * 2.4, c: i % 3 === 0 ? '#FFF8E1' : color });
    }
  }
  function spawnPetals(n) {
    for (let i = 0; i < n; i++) {
      petals.push({
        x: Math.random() * w, y: -20 - Math.random() * h * 0.4,
        vx: (Math.random() - 0.5) * 1.2, vy: 1.4 + Math.random() * 1.9,
        sway: Math.random() * Math.PI * 2, swSpd: 0.03 + Math.random() * 0.03,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.06,
        rx: 5 + Math.random() * 5, ry: 3 + Math.random() * 3.5,
        c: petalColors[Math.floor(Math.random() * petalColors.length)],
      });
    }
  }

  // Staggered skyshot bombs + shower of flower petals
  [0, 320, 680, 1150, 1650, 2250, 2900].forEach((ms, idx) => {
    setTimeout(() => { if (launchActive) spawnRocket([0.22, 0.78, 0.5, 0.34, 0.66, 0.18, 0.82][idx % 7]); }, ms);
  });
  spawnPetals(55);
  setTimeout(() => { if (launchActive) spawnPetals(45); }, 1400);

  let frames = 0;
  function step() {
    if (!launchActive && frames > 40) return;
    ctx.clearRect(0, 0, w, h);

    // Rockets
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 10) r.trail.shift();
      r.x += r.vx; r.y += r.vy; r.vy += 0.12;
      for (let j = 0; j < r.trail.length; j++) {
        ctx.fillStyle = `rgba(255,224,138,${(j + 1) / r.trail.length * 0.7})`;
        ctx.beginPath(); ctx.arc(r.trail[j].x, r.trail[j].y, 2.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#FFF8E1';
      ctx.beginPath(); ctx.arc(r.x, r.y, 3.2, 0, Math.PI * 2); ctx.fill();
      if (r.y <= r.targetY || r.vy >= -1.2) { explode(r.x, r.y, r.color); rockets.splice(i, 1); }
    }

    // Firework sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx; s.y += s.vy; s.vy += 0.085; s.vx *= 0.985; s.life -= s.decay;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.globalAlpha = Math.max(0, s.life);
      ctx.fillStyle = s.c;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.sz, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Falling flower petals
    for (let i = petals.length - 1; i >= 0; i--) {
      const p = petals[i];
      p.sway += p.swSpd; p.x += p.vx + Math.sin(p.sway) * 0.9; p.y += p.vy; p.rot += p.vr;
      if (p.y > h + 30) { petals.splice(i, 1); continue; }
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      ctx.beginPath(); ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    if (++frames < 360) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

const SCISSORS_SVG = `<svg class="scissors" id="launch-scissors" viewBox="0 0 96 96" fill="none" aria-hidden="true">
  <g class="blade-top">
    <path d="M36 42 L10 26 C6 24 8 31 15 35 L38 46 Z" fill="#FFF2B8" stroke="#D99414" stroke-width="1.5"/>
    <circle cx="68" cy="28" r="11" stroke="#F5A91B" stroke-width="4.5" fill="rgba(58,29,34,.4)"/>
    <path d="M36 44 L58 32" stroke="#F5A91B" stroke-width="4.5" stroke-linecap="round"/>
  </g>
  <g class="blade-bot">
    <path d="M36 46 L10 62 C6 64 8 57 15 53 L38 42 Z" fill="#FFE08A" stroke="#B87408" stroke-width="1.5"/>
    <circle cx="68" cy="60" r="11" stroke="#D99414" stroke-width="4.5" fill="rgba(58,29,34,.4)"/>
    <path d="M36 44 L58 56" stroke="#D99414" stroke-width="4.5" stroke-linecap="round"/>
  </g>
  <circle cx="37" cy="44" r="3.2" fill="#3A1D22" stroke="#FFE08A" stroke-width="1.5"/>
</svg>`;

function openGrandOpening({ targetMs, demo = false, immediateCut = false } = {}) {
  if (launchActive || $('#launch-gate')) return;
  launchActive = true;
  const gate = document.createElement('div');
  gate.id = 'launch-gate';
  gate.className = 'launch-gate';
  gate.innerHTML = `
    <canvas class="launch-confetti" id="launch-confetti"></canvas>
    <div class="launch-inner">
      <div class="board launch-logo"><img src="assets/logo.png" alt="Palleturi Cafe"></div>
      <div class="launch-tag">${demo ? 'Grand Opening Preview' : 'Grand Opening'}</div>
      <h1 class="launch-title" id="launch-heading">Opening Soon</h1>
      <div class="launch-timer" id="launch-timer">
        <div class="launch-box"><b id="lt-d">00</b><span>Days</span></div>
        <div class="launch-box"><b id="lt-h">00</b><span>Hours</span></div>
        <div class="launch-box"><b id="lt-m">00</b><span>Mins</span></div>
        <div class="launch-box"><b id="lt-s">00</b><span>Secs</span></div>
      </div>
      <div class="ribbon-wrap" id="ribbon-wrap">
        <div class="ribbon-half left"></div>
        <div class="ribbon-half right"></div>
        <div class="ribbon-knot" aria-hidden="true"></div>
        ${SCISSORS_SVG}
      </div>
      <div class="launch-welcome" id="launch-welcome">
        <div class="wl-sub">Welcome to</div>
        <h2>Palleturi Cafe</h2>
        <p class="wl-line">We are now open · Fresh Chai, Coffee &amp; Snacks</p>
      </div>
      ${demo ? `<div class="row" id="launch-demo-btns" style="margin-top:8px">
        <button class="btn gold" id="launch-cut-now">Cut Ribbon Now</button>
        <button class="btn ghost" id="launch-close-demo" style="color:#FFF1DC;border-color:rgba(255,241,220,.3)">Close Preview</button>
      </div>` : ''}
    </div>`;
  document.body.appendChild(gate);

  let cutDone = false, tickTimer = null, pollLTimer = null;
  const pad = n => String(Math.max(0, n)).padStart(2, '0');
  function cleanup() {
    clearInterval(tickTimer); clearInterval(pollLTimer);
    gate.classList.add('done');
    setTimeout(() => { gate.remove(); launchActive = false; }, 750);
  }
  function triggerCut() {
    if (cutDone) return;
    cutDone = true;
    clearInterval(tickTimer); clearInterval(pollLTimer);
    if (!demo) { try { localStorage.setItem('palleturi.launchedSeen', '1'); } catch (e) {} }
    if ($('#launch-demo-btns')) $('#launch-demo-btns').style.display = 'none';
    const sc = $('#launch-scissors');
    // 1. Scissors glide in with blades open
    sc?.classList.add('in');
    // 2. Scissors snip shut on the ribbon knot
    setTimeout(() => { sc?.classList.add('snip'); }, 700);
    // 3. Ribbon splits + skyshot fireworks + flower petals + chime
    setTimeout(() => {
      $('#launch-heading').style.display = 'none';
      $('#launch-timer').style.display = 'none';
      $('#ribbon-wrap')?.classList.add('cut');
      sc?.classList.add('out');
      playOrderChime();
      fireworksAndFlowers($('#launch-confetti'));
    }, 980);
    // 4. Slow royal "Welcome to Palleturi Cafe" reveal
    setTimeout(() => { $('#launch-welcome')?.classList.add('show'); }, 1450);
    // 5. Fade into the live website
    setTimeout(cleanup, 6200);
  }

  if (demo) {
    $('#launch-cut-now').onclick = triggerCut;
    $('#launch-close-demo').onclick = cleanup;
  }

  if (immediateCut) { setTimeout(triggerCut, 300); return; }

  function updateTick() {
    const diff = Math.max(0, (targetMs || Date.now()) - Date.now());
    const s = Math.floor(diff / 1000);
    $('#lt-d').textContent = pad(Math.floor(s / 86400));
    $('#lt-h').textContent = pad(Math.floor((s % 86400) / 3600));
    $('#lt-m').textContent = pad(Math.floor((s % 3600) / 60));
    $('#lt-s').textContent = pad(s % 60);
    if (diff <= 0) triggerCut();
  }
  updateTick();
  tickTimer = setInterval(updateTick, 250);

  if (!demo) {
    pollLTimer = setInterval(async () => {
      try {
        const l = await api('/api/launch');
        if (!l.enabled || l.launched) triggerCut();
      } catch (e) {}
    }, 5000);
  }
}

function checkCustomerLaunch() {
  const l = M?.launch;
  if (!l || !l.enabled) return;
  let seen = false;
  try { seen = localStorage.getItem('palleturi.launchedSeen') === '1'; } catch (e) {}
  if (seen) return;
  const skew = l.now ? l.now - Date.now() : 0;
  const targetLocal = l.launchAt ? l.launchAt - skew : null;
  if (l.launched || (targetLocal && Date.now() >= targetLocal)) {
    openGrandOpening({ immediateCut: true });
  } else if (targetLocal && Date.now() < targetLocal) {
    openGrandOpening({ targetMs: targetLocal });
  }
}

/* ---------------- start ---------------- */
render();
if (token && parts()[0] !== 'menu') { refresh().then(() => { if (token) connectEvents(); }); }
// Report date picker: jump straight to a day (or the period ending that day).
document.addEventListener('change', e => {
  if (e.target.id === 'rep-day' && e.target.value) { RQ.day = e.target.value; reloadReport(); }
});
