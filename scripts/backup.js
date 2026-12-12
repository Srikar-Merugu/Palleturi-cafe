// Full read-only backup of the cafe database, one JSON file per collection (MongoDB Extended JSON,
// so ObjectIds and dates survive). Run this BEFORE deploying a new version:
//
//   MONGODB_URI="mongodb+srv://..." MONGODB_DB=palleturi node scripts/backup.js
//
// Writes to backups/<db>-<timestamp>/. It never changes the database.
// Restore one collection (only if needed):  mongoimport --uri "$MONGODB_URI" --db palleturi \
//   --collection sales --jsonArray --file backups/.../sales.json
const fs = require('node:fs');
const path = require('node:path');
const { MongoClient, BSON } = require('mongodb');

(async () => {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB || 'palleturi';
  if (!uri) { console.error('Set MONGODB_URI (and MONGODB_DB) first.'); process.exit(1); }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(__dirname, '..', 'backups', `${dbName}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const cols = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
  let total = 0;
  for (const name of cols) {
    const docs = await db.collection(name).find().toArray();
    fs.writeFileSync(path.join(dir, name + '.json'), BSON.EJSON.stringify(docs, null, 0, { relaxed: false }));
    console.log(`${name}: ${docs.length}`);
    total += docs.length;
  }
  await client.close();
  console.log(`\nBacked up ${cols.length} collections, ${total} documents → ${dir}`);
})().catch((e) => { console.error('Backup failed:', e.message); process.exit(1); });
