# Palleturi Cafe — counter app

Table billing, QR ordering and a daily WhatsApp report for Palleturi Cafe, in the
cafe's brand (signboard brown `#8C5862` + marigold logo `#F5A91B`).

- **Front end:** plain HTML/CSS/JS in `public/`
- **Server:** Node.js + Express in `server/`
- **Database:** MongoDB (local or MongoDB Atlas)
- **Live updates:** the counter screen checks for changes every 3 seconds and beeps on new QR orders
- **Hosting:** Vercel (`api/index.js` + `vercel.json`), or any Node host with `npm start`

## Run locally

Needs Node.js 22.9+ and MongoDB.

```bash
npm install
cp .env.example .env      # then edit MONGODB_URI if needed
npm start
```

Open http://localhost:3000.

On first start the server fills the menu and creates the settings. Default PINs
come from `OWNER_PIN` / `STAFF_PIN` in `.env` (`1234` / `0000` if not set); change
them in **Settings**.

- **Owner:** everything — tables, billing, credit, stock, reports, cash closing, QR stickers, operators, settings
- **Staff / operators:** tables, billing (cash, UPI, split, credit), QR orders, the Credit list and — if allowed — taking credit payments.
  Owner-only routes are enforced on the server, not just hidden in the app.

Operators: in **Settings → Operators** the owner gives each person their own 4-digit PIN. Bills,
credit and stock changes then show who did them. The shared staff PIN keeps working as “Staff”.

## Screens

| Route | Who | What |
|---|---|---|
| `#/` | Owner / staff | 12 tables + Parcel, incoming QR orders (with sound) |
| `#/table/5` | Owner / staff | Add items, settle bill with UPI QR (amount pre-filled) |
| `#/menu/5` | Customer | QR menu for table 5, English / Telugu, "Send to Kitchen" |
| `#/menu/5/order/<ref>` | Customer | Order confirmation: number, items, prices, total, live status (read from the saved order) |
| `#/credit` | Owner / staff | Credit (udhaar): outstanding, filters, collect full/part payments, customer history |
| `#/stock` | Owner | Stock in packets, purchases, adjustment history |
| `#/report` | Owner | Sales for a day / 7 / 30 days / any date range, cash-UPI-split-credit, cash closing history |
| `#/qr` | Owner | QR stickers: print all (1 or 4 per A4 page) or one table |
| `#/settings` | Owner | UPI ID, WhatsApp number, PINs, operators, credit settings, products |

## MongoDB collections

| Collection | Holds |
|---|---|
| `items` | Menu items and prices |
| `tables` | Open bills, one document per table (`_id` = table number, 0 = parcel) |
| `orders` | QR orders waiting for the counter |
| `sales` | Settled bills, with a `day` field (`YYYY-MM-DD`, cafe time) for reports. `method` Cash / UPI / Split / Credit with separate `cash`, `upi`, `credit` amounts (old bills: `method` + `total` only), `billNo`, `key` (no double saves) |
| `qr_orders` | Every customer QR order kept for the confirmation page: number, items with prices, note, status (sent / accepted / rejected) |
| `customers` | Credit customers: name, mobile (unique when given; same names are never merged) |
| `credits` | One per bill on credit: items, total, paid, balance, status pending / partial / paid |
| `credit_payments` | Every payment against credit (cash / UPI amounts, who, when). Nothing is ever deleted |
| `operators` | Named staff logins (name, PIN, may take credit payments) |
| `counters` | Bill numbers and QR order numbers |
| `settings` | UPI ID, WhatsApp number, PINs |
| `sessions` | Login tokens (expire after 30 days) |
| `attempts` | Wrong PIN tries, for the 5-minute lockout |
| `order_log` | Every order sent to the owner (staff "Send order" and QR orders) |
| `push_subs` | Owner phones signed up for notifications |
| `openings` | Each Open cafe: morning cash in the drawer, who, when |
| `closings` | Each Close cafe: cash counted, expected, difference, note, who |
| `stock_moves` | Every stock change: delivery, sale, shelf count, removal |

## Money and safety

- Amounts are whole rupees stored as integers (all prices are whole rupees); the server rejects
  fractions, negatives and overpayment. Split must add up to the bill exactly; anything paid later
  goes through Credit.
- Settling a bill (sale + payment + credit record + stock deduction) runs in one MongoDB
  transaction (Atlas). The table is taken atomically, and every payment carries a one-time key, so
  a double tap or network retry never saves twice or deducts stock twice.
- Staff cannot bill more than the stock on hand (items being tracked); the owner can override.
- Demo data, "clear all bills" and the test notification exist only with `ENABLE_DEV_TOOLS=1`
  (never set it on the live site).

## Before every deploy: back up

```bash
MONGODB_URI="mongodb+srv://…" MONGODB_DB=palleturi node scripts/backup.js
```

Writes every collection to `backups/` (read-only on the database). Schema changes in this app are
additive only (new collections, new fields, new indexes on new fields), and are applied
automatically on first start.

## Going live (Vercel + MongoDB Atlas)

1. Create a free M0 cluster on **MongoDB Atlas**, a database user, and allow
   network access from `0.0.0.0/0` (Vercel has no fixed IPs). Copy the
   `mongodb+srv://…` connection string.
2. Import the GitHub repo into **Vercel** (no build step needed) and set
   environment variables: `MONGODB_URI`, `MONGODB_DB`, `CRON_SECRET` (any long
   random string), plus the optional WhatsApp ones.
3. Print the stickers from **QR stickers** *after* deploying, so the codes point
   at the live address.

## Stock (inventory)

Owner only. Packaged items (cigarettes, cool drinks, biscuits, cookies, bun, rusk) are
tracked by default; any item can be switched on or off. **Add** records a delivery
(crates/packets + loose, optional amount paid → buying price), paid bills reduce stock
automatically, **Count** records a shelf count and the difference, **Remove** handles
damaged/expired/own use. Low and sold-out items notify the owner, sold-out items are
hidden from the QR menu, and the nightly report adds profit and a low-stock list.
Items start as "not counted" so nothing disappears until the owner enters stock.

## Order notifications on the owner’s phone

Staff add items and tap **Send order**; only items added since the last send go out.
QR orders and paid bills notify too. The owner turns alerts on in **Settings → Order
alerts on this phone** (on iPhone, first Share → Add to Home Screen). Needs the
`VAPID_*` keys from `.env.example`.

## Open cafe (morning) and Close cafe (night)

The day has three states, enforced by the server: **not open** (morning) → **open** →
**closed**. Billing, Send order, settling and QR orders only work while open. After
closing, only the owner can **Reopen cafe**; the next cash check continues from the
amount counted at closing.

**Morning — Open cafe** (banner on Tables): asks how much cash is in the drawer and
notifies the owner. **Night — Close cafe**: shows open tables / QR orders, shows the
morning cash, asks only for the cash in the drawer now (expected = morning cash + cash part of
bills + cash collected against credit; UPI never counts), then records the closing and sends the day report:
the owner’s phone is notified automatically, and the WhatsApp report opens with one
tap (fully automatic if the WhatsApp Cloud API is configured). The owner sees expected
cash and the difference live; staff count blind. At 10 PM the owner app reminds to close.

## Nightly WhatsApp report (10 PM)

- **Without setup:** at 10 PM the owner's screen asks to send the report; one tap
  opens WhatsApp with it already typed.
- **Automatic:** set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` and `WHATSAPP_TEMPLATE`
  (Meta WhatsApp Business Cloud API). The server sends the report itself at
  `REPORT_HOUR` (on Vercel: the cron in `vercel.json`, 17:00 UTC = 10:30 PM IST; the
  free plan may run it any time within that hour). WhatsApp only lets a business start a chat with an approved
  template, so create one with a single body variable `{{1}}`.
