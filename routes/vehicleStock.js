// ════════════════════════════════════════════════════════════════════════════
// routes/vehicleStock.js — 🆕 🏍️ नई गाड़ियों का स्टॉक
// server.js:  app.use('/api/vehicle-stock', require('./routes/vehicleStock'));
// ════════════════════════════════════════════════════════════════════════════
//   GET    /            ?status=in_stock|sold|all  → गाड़ियों की सूची
//   GET    /summary     → मॉडल × रंग गिनती, 60 दिन से पुरानी
//   POST   /import      { rows:[…], fileName } → Challan sheet की गाड़ियाँ (चेसिस से upsert)
//   POST   /sync        → Vehicle Sales (customers) से मिलाओ: बिकी गाड़ियाँ स्टॉक से हटाओ
//   PATCH  /:id         { status:'sold'|'in_stock', soldTo, notes } → हाथ से बदलना
//   DELETE /:id         → record हटाना
//
// 🔗 बिक्री से जोड़: customers.js में ग्राहक जुड़ते/बदलते ही syncStockWithSales()
//    अपने-आप चलता है (60 सेकंड में अधिकतम एक बार). मिलान: चेसिस नंबर, न मिले तो इंजन नंबर.
// ════════════════════════════════════════════════════════════════════════════
const router       = require('express').Router();
const VehicleStock = require('../models/VehicleStock');
const Customer     = require('../models/Customer');

const DAY = 86400000;
const IST = 330 * 60000;
const clean = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const str = (s, n = 80) => String(s ?? '').trim().slice(0, n);
const today = () => new Date(Date.now() + IST).toISOString().slice(0, 10);

/** Excel / text तारीख़ → "YYYY-MM-DD" (न पहचानी तो "") */
function toIso(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && v > 20000 && v < 80000) {            // Excel serial
    return new Date(Math.round((v - 25569) * DAY)).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/);   // 05-Dec-2026
  if (m) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
    let y = +m[3]; if (y < 100) y += 2000;
    if (mon >= 0) return `${y}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const t = Date.parse(s);
  return isNaN(t) ? '' : new Date(t + IST).toISOString().slice(0, 10);
}

// ════════════════════════════════════════════════════════════════════════════
// 🔗 बिक्री से मिलान — स्टॉक की गाड़ी का चेसिस/इंजन किसी ग्राहक में है → बिक गई
// ════════════════════════════════════════════════════════════════════════════
let lastSync = 0;
let running = null;

async function syncStockWithSales({ force = false } = {}) {
  if (running) return running;
  if (!force && Date.now() - lastSync < 60 * 1000) return { skipped: true };
  running = (async () => {
    const [stock, custs] = await Promise.all([
      VehicleStock.find({}).select('chassisNo engineNo status soldBy customerId soldTo soldAt').lean(),
      Customer.find({ $or: [{ chassisNo: { $nin: ['', null] } }, { engineNo: { $nin: ['', null] } }] })
        .select('chassisNo engineNo customerName name invoiceDate').lean(),
    ]);
    const byChassis = new Map(), byEngine = new Map();
    for (const c of custs) {
      const ch = clean(c.chassisNo), en = clean(c.engineNo);
      if (ch.length >= 6) byChassis.set(ch, c);
      if (en.length >= 6) byEngine.set(en, c);
    }
    const ops = [];
    let sold = 0, back = 0;
    for (const v of stock) {
      const c = byChassis.get(v.chassisNo) || (v.engineNo && v.engineNo.length >= 6 ? byEngine.get(v.engineNo) : null);
      if (c) {
        const name = str(c.customerName || c.name, 60);
        const when = toIso(c.invoiceDate) || v.soldAt || today();
        if (v.status !== 'sold' || v.customerId !== String(c._id) || v.soldTo !== name) {
          if (v.status !== 'sold') sold++;
          ops.push({ updateOne: { filter: { _id: v._id }, update: { $set: {
            status: 'sold', soldAt: when, soldTo: name, customerId: String(c._id), soldBy: v.soldBy === 'manual' ? 'manual' : 'auto',
          } } } });
        }
      } else if (v.status === 'sold' && v.soldBy === 'auto' && custs.length > 0) {
        // बिक्री का ग्राहक हट गया (बिक्री रद्द) → गाड़ी वापस स्टॉक में
        back++;
        ops.push({ updateOne: { filter: { _id: v._id }, update: { $set: { status: 'in_stock', soldAt: '', soldTo: '', customerId: '', soldBy: '' } } } });
      }
    }
    if (ops.length) await VehicleStock.bulkWrite(ops, { ordered: false });
    lastSync = Date.now();
    return { sold, back, checked: stock.length };
  })();
  try { return await running; } finally { running = null; }
}

/** customers.js से — ग्राहक जुड़ने/बदलने के बाद, जवाब रोके बिना */
function syncSoon() {
  lastSync = 0;                                           // नया ग्राहक आया — रोक हटाओ
  setTimeout(() => { syncStockWithSales().catch(err => console.warn('[stock] sync:', err.message)); }, 1500);
}

// ════════════════════════════════════════════════════════════════════════════
// GET / — सूची (पहले बिक्री से मिलान, 60 सेकंड में एक बार)
// ════════════════════════════════════════════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    await syncStockWithSales().catch(() => {});
    const st = req.query.status;
    const q = st === 'sold' ? { status: 'sold' } : st === 'all' ? {} : { status: 'in_stock' };
    const rows = await VehicleStock.find(q)
      .select('chassisNo engineNo model variant color modelCode keyNo batteryNo challanNo challanDate price notes status soldAt soldTo customerId soldBy createdAt')
      .sort({ challanDate: -1, createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 3000, 5000)).lean();
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// GET /summary — मॉडल × रंग (स्टॉक में), पुरानी गाड़ियाँ, इस महीने बिकीं
// ════════════════════════════════════════════════════════════════════════════
router.get('/summary', async (req, res) => {
  try {
    await syncStockWithSales().catch(() => {});
    res.json(await stockSummary());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

async function stockSummary() {
  const month = today().slice(0, 7);
  const old = new Date(Date.now() + IST - 60 * DAY).toISOString().slice(0, 10);
  const [byModel, aged, soldMonth, total] = await Promise.all([
    VehicleStock.aggregate([
      { $match: { status: 'in_stock' } },
      { $group: { _id: { model: '$model', color: '$color' }, n: { $sum: 1 } } },
      { $sort: { '_id.model': 1, n: -1 } },
    ]),
    VehicleStock.countDocuments({ status: 'in_stock', challanDate: { $ne: '', $lt: old } }),
    VehicleStock.countDocuments({ status: 'sold', soldAt: { $gte: `${month}-01`, $lte: `${month}-31` } }),
    VehicleStock.countDocuments({ status: 'in_stock' }),
  ]);
  return { total, aged, soldMonth, byModel: byModel.map(x => ({ model: x._id.model || '—', color: x._id.color || '—', n: x.n })) };
}

// ════════════════════════════════════════════════════════════════════════════
// POST /import — Challan sheet की पंक्तियाँ
// body: { rows: [{ chassisNo, engineNo, model, variant, color, modelCode, keyNo, batteryNo, challanNo, challanDate, price }], fileName }
// ════════════════════════════════════════════════════════════════════════════
router.post('/import', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 3000) : [];
    if (!rows.length) return res.status(400).json({ error: 'कोई पंक्ति नहीं मिली।' });
    const fileName = str(req.body?.fileName, 120);
    const at = new Date().toISOString();
    const seen = new Set();
    const ops = [];
    let skipped = 0;
    for (const r of rows) {
      const ch = clean(r.chassisNo);
      if (ch.length < 6 || seen.has(ch)) { skipped++; continue; }
      seen.add(ch);
      const set = { importFile: fileName, importedAt: at };
      const put = (k, v) => { if (v !== '' && v !== null && v !== undefined) set[k] = v; };
      put('engineNo', clean(r.engineNo));
      put('model', str(r.model, 40));
      put('variant', str(r.variant, 40));
      put('color', str(r.color, 40));
      put('modelCode', str(r.modelCode, 30));
      put('keyNo', str(r.keyNo, 20));
      put('batteryNo', str(r.batteryNo, 30));
      put('challanNo', str(r.challanNo, 30));
      put('challanDate', toIso(r.challanDate));
      const price = Number(String(r.price ?? '').replace(/[^\d.]/g, ''));
      if (price > 0) set.price = price;
      ops.push({ updateOne: {
        filter: { chassisNo: ch },
        update: { $set: set, $setOnInsert: { chassisNo: ch, status: 'in_stock' } },
        upsert: true,
      } });
    }
    let added = 0, updated = 0;
    for (let i = 0; i < ops.length; i += 500) {
      const r = await VehicleStock.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      added += r.upsertedCount || 0;
      updated += r.matchedCount || 0;
    }
    const sync = await syncStockWithSales({ force: true });
    res.json({ ok: true, added, updated, skipped, soldNow: sync.sold || 0, ...(await stockSummary()) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── POST /sync — "🔄 बिक्री से मिलाएँ" बटन ────────────────────────────────────
router.post('/sync', async (req, res) => {
  try {
    const r = await syncStockWithSales({ force: true });
    res.json({ ok: true, ...r, ...(await stockSummary()) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── PATCH /:id — हाथ से "बिक गई" / "वापस स्टॉक में" ─────────────────────────
router.patch('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const set = {};
    if (b.status === 'sold') Object.assign(set, { status: 'sold', soldBy: 'manual', soldAt: toIso(b.soldAt) || today(), soldTo: str(b.soldTo, 60) });
    if (b.status === 'in_stock') Object.assign(set, { status: 'in_stock', soldBy: '', soldAt: '', soldTo: '', customerId: '' });
    if (typeof b.notes === 'string') set.notes = str(b.notes, 200);
    const doc = await VehicleStock.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).lean();
    if (!doc) return res.status(404).json({ error: 'गाड़ी नहीं मिली' });
    res.json(doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try {
    await VehicleStock.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
module.exports.syncStockWithSales = syncStockWithSales;
module.exports.syncSoon = syncSoon;
module.exports.stockSummary = stockSummary;
