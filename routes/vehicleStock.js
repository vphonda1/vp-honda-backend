// ════════════════════════════════════════════════════════════════════════════
// routes/vehicleStock.js — 🆕 🏍️ नई गाड़ियों का स्टॉक
// server.js:  app.use('/api/vehicle-stock', require('./routes/vehicleStock'));
// ════════════════════════════════════════════════════════════════════════════
// दो तरह का स्टॉक:
//   📦 मॉडल-वार (मुख्य) — Excel की "Challan" sheet: DESCRIPTION + QTY.
//        स्टॉक = Challan में आईं − Vehicle Sales में बिकीं (मॉडल के नाम से मिलान)
//   🔢 चेसिस-वार — VP Honda की "Challan_(2)" sheet (या Yakuza की "STOCK" sheet): हर गाड़ी
//        का चेसिस/इंजन (अक्सर सिर्फ़ आख़िरी अंक, जैसे "W-314469"), मॉडल, रंग, Key.
//        जिस चेसिस/इंजन के आख़िरी अंक किसी बिक्री के पूरे नंबर के आख़िर से मिलें
//        (W-314469 ↔ ME4JK...W314469), वह "बिक गई". COST NAME में Return/Refund/EXCG
//        लिखा हो तो गाड़ी "वापस गई" — स्टॉक में नहीं गिनी जाती
//
//   GET    /models          → मॉडल-वार: आईं, बिकीं, स्टॉक में, रंग
//   GET    /challans        ?modelKey= → Challan की पंक्तियाँ
//   POST   /challan/import  { rows:[{date,piNo,sNo,description,qty,unitPrice,total,margin}], fileName }
//   DELETE /challan/:id
//   GET    /            ?status=in_stock|sold|all  → चेसिस-वार गाड़ियों की सूची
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

const StockChallan = require('../models/StockChallan');
const { skelWord } = require('../utils/assistantCore');

const DAY = 86400000;
const IST = 330 * 60000;
const clean = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// मिलान के लिए: चेसिस/VIN में "O" अक्षर होता ही नहीं — Excel में ग़लती से O लिखा हो तो 0 मानो
const matchKey = (s) => clean(s).replace(/O/g, '0');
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
    // पूरा नंबर, और आख़िरी 5 / 6 अंक — Challan में अक्सर सिर्फ़ "W-314469" जैसे आख़िरी अंक होते हैं
    const byChassis = new Map(), byEngine = new Map(), ch6 = new Map(), ch5 = new Map(), en6 = new Map(), en5 = new Map();
    const digits = (x) => String(x ?? '').replace(/\D/g, '');
    const addTail = (m, d, n, c) => { if (d.length >= n && !m.has(d.slice(-n))) m.set(d.slice(-n), c); };
    for (const c of custs) {
      const ch = matchKey(c.chassisNo), en = matchKey(c.engineNo);
      if (ch.length >= 6) byChassis.set(ch, c);
      if (en.length >= 6) byEngine.set(en, c);
      addTail(ch6, digits(c.chassisNo), 6, c); addTail(ch5, digits(c.chassisNo), 5, c);
      addTail(en6, digits(c.engineNo), 6, c); addTail(en5, digits(c.engineNo), 5, c);
    }
    const byTail = (val, m6, m5) => {
      const d = digits(val);
      if (d.length >= 6) return m6.get(d.slice(-6)) || null;
      if (d.length === 5) return m5.get(d) || null;
      return null;
    };
    const ops = [];
    let sold = 0, back = 0;
    for (const v of stock) {
      if (v.status === 'returned') continue;             // कंपनी को वापस गई — बिक्री से नहीं जोड़ते
      const c = byChassis.get(matchKey(v.chassisNo))
        || (v.engineNo && v.engineNo.length >= 6 ? byEngine.get(matchKey(v.engineNo)) : null)
        || byTail(v.chassisNo, ch6, ch5) || byTail(v.engineNo, en6, en5);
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
    modelCache = null;                                    // मॉडल-वार गिनती भी ताज़ा हो
    return { sold, back, checked: stock.length };
  })();
  try { return await running; } finally { running = null; }
}

/** customers.js से — ग्राहक जुड़ने/बदलने के बाद, जवाब रोके बिना */
function syncSoon() {
  lastSync = 0;                                           // नया ग्राहक आया — रोक हटाओ
  modelCache = null;
  setTimeout(() => { syncStockWithSales().catch(err => console.warn('[stock] sync:', err.message)); }, 1500);
}

// ════════════════════════════════════════════════════════════════════════════
// 📦 मॉडल-वार स्टॉक — Challan (आईं) − Vehicle Sales (बिकीं)
// ════════════════════════════════════════════════════════════════════════════
/** छोटे नाम → पूरा: ACT 110 → ACTIVA 110, SH 125 → SHINE 125 */
const MODEL_ALIAS = { ACT: 'ACTIVA', ACTV: 'ACTIVA', ACTIV: 'ACTIVA', SH: 'SHINE', SHIN: 'SHINE', UNI: 'UNICORN', HOR: 'HORNET', GRZ: 'GRAZIA', ANV: 'ANNIVERSARY' };
/** रंग एक जैसे: "B/ RED", "Black /Red", "BLACK/R" → "Black/Red"; "M-BLUE" → "M Blue" */
const COLOR_ALIAS = { B: 'BLACK', BLK: 'BLACK', R: 'RED', GRAY: 'GREY', G: 'GREY', W: 'WHITE', BL: 'BLUE' };
function normColor(c) {
  const s = String(c ?? '').toUpperCase().replace(/\s*\/\s*/g, '/').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.split('/').map(part => part.split(' ').map(w => COLOR_ALIAS[w] || w).join(' '))
    .join('/').toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()).slice(0, 40);
}

const BRAND_WORDS = new Set(['YAKUZA', 'HONDA', 'HMSI', 'NEW', 'EV', 'ELECTRIC', 'SCOOTER', 'SCOOTY', 'MOTORCYCLE', 'BIKE', 'E']);

/**
 * DESCRIPTION / बिक्री का मॉडल → { model, key, variant }
 *   "YAKUZA RE9 (LUCKA) 60V"             → LUCKA        · 60V
 *   "YAKUZA CHERRY W/O BATTERY CHARGER"  → CHERRY       · W/O BATTERY CHARGER
 *   "YAKUZA RAAVTA 60V 43AH"             → RAAVTA       · 60V 43AH
 *   "ACTIVA 6G STD" / "SP 125 DLX"       → ACTIVA 6G / SP 125
 * key = पहले शब्द का व्यंजन-ढाँचा (+ अंक): RAAVTA = RAVTA = "rvt", CHERRY = CHERREY
 */
function modelOf(desc) {
  let s = String(desc ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!s) return { model: '', key: '', variant: '' };
  const variant = [];
  const paren = s.match(/\(([^)]+)\)/);
  if (paren && /[A-Z]{3,}/.test(paren[1])) s = paren[1] + ' ' + s.replace(paren[0], ' ').replace(/^\S+/, '');   // "RE9 (LUCKA)" → LUCKA
  else if (paren) s = s.replace(paren[0], ' ');
  s = s.replace(/\b(W\/O|WITHOUT|WITH)\b.*$/, (m) => { variant.push(m.trim()); return ' '; });
  s = s.replace(/\d+\s*(VOLT|V|AH)(?![A-Z])/g, (m) => { variant.push(m.replace(/\s+/g, '').replace('VOLT', 'V')); return ' '; });   // 60V43AH भी
  s = s.replace(/\b([A-Z]{2,})(\d{2,3})\b/g, '$1 $2');                       // SP125 → SP 125
  const words = s.split(/[\s,/-]+/).filter(w => w && !BRAND_WORDS.has(w)).map((w, i) => (i === 0 && MODEL_ALIAS[w]) || w);
  if (!words.length) return { model: '', key: '', variant: variant.join(' ') };
  let model = words[0];
  if (words[1] && /^\d{1,3}[A-Z]?$/.test(words[1]) && /[A-Z]/.test(words[0])) model += ' ' + words[1];   // SP 125, ACTIVA 6G, SHINE 100
  const [w1, w2] = model.split(' ');
  let k1 = /^[A-Z]+$/.test(w1) ? skelWord(w1) : w1.toLowerCase();
  if (k1.length <= 1) k1 = w1.toLowerCase();                                  // NEU, DIO — ढाँचा बहुत छोटा
  const key = k1 + (w2 ? w2.toLowerCase() : '');
  return { model, key, variant: variant.join(' ') };
}

/** बिक्री वाले मॉडल का key → Challan का key (सीधा, या पहले शब्द से एक ही मिले तो वह) */
function resolveKey(k, keys) {
  if (!k) return '';
  if (keys.has(k)) return k;
  const base = k.replace(/[0-9].*$/, '');
  const same = [...keys].filter(x => x.replace(/[0-9].*$/, '') === base);
  if (same.length === 1) return same[0];
  if (same.includes(base)) return base;
  return '';
}

let modelCache = null;                                    // { at, data } — 20 सेकंड

async function modelStock() {
  if (modelCache && Date.now() - modelCache.at < 20000) return modelCache.data;
  const lines = await StockChallan.find({}).select('date model modelKey variant qty total').lean();
  if (!lines.length) {
    // VP Honda: Challan_(2) में हर गाड़ी अलग (चेसिस वाली) — गिनती सीधे उन्हीं से
    const data = await chassisModelStock();
    modelCache = { at: Date.now(), data };
    return data;
  }
  const [custs, chassis] = await Promise.all([
    Customer.find({}).select('vehicleModel invoiceDate').lean(),
    VehicleStock.find({ status: 'in_stock' }).select('model color').lean(),
  ]);
  const map = new Map();
  let start = '';
  for (const l of lines) {
    if (!l.modelKey) continue;
    const e = map.get(l.modelKey) || { modelKey: l.modelKey, model: l.model, variants: new Set(), received: 0, sold: 0, value: 0, lastDate: '', firstDate: '', colors: {} };
    e.received += Number(l.qty) || 0;
    e.value += Number(l.total) || 0;
    if (l.variant) e.variants.add(l.variant);
    if (l.date && (!e.lastDate || l.date > e.lastDate)) e.lastDate = l.date;
    if (l.date && (!e.firstDate || l.date < e.firstDate)) e.firstDate = l.date;
    if (l.date && (!start || l.date < start)) start = l.date;
    map.set(l.modelKey, e);
  }
  const keys = new Set(map.keys());
  // बिक्री — स्टॉक का हिसाब शुरू होने (पहला Challan) के बाद की. तारीख़ ग़लत/बहुत पुरानी (टाइपिंग की ग़लती) हो तो भी गिनो.
  const unmatched = {};
  for (const c of custs) {
    const { model, key } = modelOf(c.vehicleModel);
    if (!key) continue;
    const d = toIso(c.invoiceDate);
    if (start && d && d >= '2015-01-01' && d < start) continue;
    const k = resolveKey(key, keys);
    if (k) map.get(k).sold++;
    else unmatched[model] = (unmatched[model] || 0) + 1;
  }
  // चेसिस-वार (STOCK sheet) से रंग
  for (const v of chassis) {
    const k = resolveKey(modelOf(v.model).key, keys);
    if (k) { const e = map.get(k); const col = v.color || '—'; e.colors[col] = (e.colors[col] || 0) + 1; }
  }
  const models = [...map.values()].map(e => ({
    modelKey: e.modelKey, model: e.model, variants: [...e.variants], received: e.received, sold: e.sold,
    inStock: Math.max(0, e.received - e.sold), over: Math.max(0, e.sold - e.received),
    value: Math.round(e.value), lastDate: e.lastDate,
    ageDays: e.lastDate ? Math.floor((Date.now() + IST - Date.parse(e.lastDate)) / DAY) : null,
    colors: Object.entries(e.colors).map(([color, n]) => ({ color, n })),
  })).sort((a, b) => (b.inStock - a.inStock) || a.model.localeCompare(b.model));
  const data = {
    start,
    totals: models.reduce((t, m) => ({ received: t.received + m.received, sold: t.sold + m.sold, inStock: t.inStock + m.inStock }), { received: 0, sold: 0, inStock: 0 }),
    models,
    unmatchedSales: Object.entries(unmatched).map(([model, n]) => ({ model, n })),
    hasChallan: lines.length > 0, mode: 'qty',
  };
  modelCache = { at: Date.now(), data };
  return data;
}

/** चेसिस-वार records से मॉडल-वार: आईं = सारी (वापस गई छोड़कर), बिकीं, स्टॉक में, रंग */
async function chassisModelStock() {
  const cars = await VehicleStock.find({}).select('model variant color status challanDate soldAt price').lean();
  const map = new Map();
  let start = '';
  for (const v of cars) {
    const { model, key } = modelOf(v.model);
    const k = key || '—';
    const e = map.get(k) || { modelKey: k, model: model || '—', variants: new Set(), received: 0, sold: 0, inStock: 0, returned: 0, value: 0, lastDate: '', oldest: '', colors: {} };
    if (v.status === 'returned') { e.returned++; map.set(k, e); continue; }
    e.received++;
    if (v.variant) e.variants.add(v.variant);
    if (v.challanDate && (!start || v.challanDate < start)) start = v.challanDate;
    if (v.challanDate && (!e.lastDate || v.challanDate > e.lastDate)) e.lastDate = v.challanDate;
    if (v.status === 'sold') e.sold++;
    else {
      e.inStock++;
      e.value += Number(v.price) || 0;
      const c = v.color || '—'; e.colors[c] = (e.colors[c] || 0) + 1;
      if (v.challanDate && (!e.oldest || v.challanDate < e.oldest)) e.oldest = v.challanDate;
    }
    map.set(k, e);
  }
  const models = [...map.values()].filter(e => e.received || e.returned).map(e => ({
    modelKey: e.modelKey, model: e.model, variants: [...e.variants], received: e.received, sold: e.sold, inStock: e.inStock, over: 0,
    returned: e.returned, value: Math.round(e.value), lastDate: e.lastDate,
    // चेसिस-वार में "कितने दिन" = सबसे पुरानी बची गाड़ी
    ageDays: e.oldest ? Math.floor((Date.now() + IST - Date.parse(e.oldest)) / DAY) : null,
    colors: Object.entries(e.colors).map(([color, n]) => ({ color, n })).sort((a, b) => b.n - a.n),
  })).sort((a, b) => (b.inStock - a.inStock) || a.model.localeCompare(b.model));
  return {
    start, mode: 'chassis',
    totals: models.reduce((t, m) => ({ received: t.received + m.received, sold: t.sold + m.sold, inStock: t.inStock + m.inStock }), { received: 0, sold: 0, inStock: 0 }),
    returned: models.reduce((t, m) => t + m.returned, 0),
    models, unmatchedSales: [], hasChallan: cars.length > 0,
  };
}

router.get('/models', async (req, res) => {
  try { res.json(await modelStock()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/challans', async (req, res) => {
  try {
    const q = req.query.modelKey ? { modelKey: String(req.query.modelKey) } : {};
    res.json(await StockChallan.find(q).select('date piNo sNo description model modelKey variant qty unitPrice total margin').sort({ date: -1, sNo: 1 }).limit(2000).lean());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── POST /challan/import — Challan sheet की पंक्तियाँ ────────────────────────
router.post('/challan/import', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 5000) : [];
    if (!rows.length) return res.status(400).json({ error: 'कोई पंक्ति नहीं मिली।' });
    const fileName = str(req.body?.fileName, 120);
    const num = (v) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return isFinite(n) ? n : 0; };
    const ops = [];
    const seen = new Set();
    let skipped = 0;
    for (const r of rows) {
      const description = str(r.description, 120);
      const qty = num(r.qty);
      const date = toIso(r.date);
      const { model, key: modelKey, variant } = modelOf(description);
      // नीचे का "Month / VEH / Total" सारांश और ख़ाली महीने वाली पंक्तियाँ नहीं — असली पंक्ति में तारीख़ या PI No होता है
      const isSummary = !/[A-Za-z\u0900-\u097F]{2,}/.test(description) || /^(TOTAL|GRAND|MONTH|कुल)\b/i.test(description) || /^\d{4}-\d{2}-\d{2}/.test(description);
      if (!description || isSummary || !modelKey || qty <= 0 || qty > 500 || (!date && !str(r.piNo))) { skipped++; continue; }
      const key = [date, str(r.piNo, 30), str(r.sNo, 10), description.toUpperCase()].join('|');
      if (seen.has(key)) { skipped++; continue; }
      seen.add(key);
      ops.push({ updateOne: {
        filter: { key },
        update: { $set: {
          key, date, piNo: str(r.piNo, 30), sNo: str(r.sNo, 10), description, model, modelKey, variant, qty,
          unitPrice: num(r.unitPrice), total: num(r.total), margin: num(r.margin), importFile: fileName,
        } },
        upsert: true,
      } });
    }
    let added = 0, updated = 0;
    for (let i = 0; i < ops.length; i += 500) {
      const r = await StockChallan.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      added += r?.upsertedCount || 0;
      updated += r?.matchedCount || 0;
    }
    modelCache = null;
    res.json({ ok: true, added, updated, skipped, ...(await modelStock()) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/challan/:id', async (req, res) => {
  try {
    await StockChallan.findByIdAndDelete(req.params.id);
    modelCache = null;
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// GET / — सूची (पहले बिक्री से मिलान, 60 सेकंड में एक बार)
// ════════════════════════════════════════════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    await syncStockWithSales().catch(() => {});
    const st = req.query.status;
    const q = st === 'sold' ? { status: 'sold' } : st === 'returned' ? { status: 'returned' } : st === 'all' ? {} : { status: 'in_stock' };
    let rows = await VehicleStock.find(q)
      .select('chassisNo engineNo model variant color modelCode keyNo batteryNo challanNo challanDate price notes status soldAt soldTo customerId soldBy createdAt')
      .sort({ challanDate: -1, createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 3000, 5000)).lean();
    // ?modelKey= — सिर्फ़ उस मॉडल की गाड़ियाँ (चालान वाले नाम से मिलान: RAVTA = RAAVTA)
    if (req.query.modelKey) {
      const keys = new Set((await StockChallan.distinct('modelKey')).filter(Boolean));
      const want = String(req.query.modelKey);
      rows = rows.filter(r => { const k = modelOf(r.model).key; return keys.size ? resolveKey(k, keys) === want : (k || '—') === want; });
    }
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
// body: { rows: [{ chassisNo, engineNo, model, variant, color, modelCode, keyNo, batteryNo, challanNo, challanDate, price, margin }], fileName }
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
    let returned = 0;
    for (const r of rows) {
      const ch = clean(r.chassisNo);
      // मॉडल न हो तो वह गाड़ी नहीं — महीने का जोड़/सारांश वाली पंक्ति
      if (ch.length < 5 || seen.has(ch) || !String(r.model ?? '').trim() || !/[A-Za-z]/.test(String(r.model))) { skipped++; continue; }
      seen.add(ch);
      const set = { importFile: fileName, importedAt: at };
      const put = (k, v) => { if (v !== '' && v !== null && v !== undefined) set[k] = v; };
      put('engineNo', clean(r.engineNo));
      put('model', modelOf(r.model).model || str(r.model, 40));
      put('variant', str(r.variant, 40));
      put('color', normColor(r.color));
      put('modelCode', str(r.modelCode, 30));
      put('keyNo', str(r.keyNo, 20));
      put('batteryNo', str(r.batteryNo, 30));
      put('challanNo', str(r.challanNo, 30));
      put('challanDate', toIso(r.challanDate));
      const price = Number(String(r.price ?? '').replace(/[^\d.]/g, ''));
      if (price > 0) set.price = price;
      const margin = Number(String(r.margin ?? '').replace(/[^\d.]/g, '')); if (margin > 0 && margin < 20000) set.margin = margin;      // 🆕 सुराना का दिया margin
      // COST NAME में Return / Refund / EXCG → गाड़ी कंपनी को वापस गई
      const remark = str(r.remark, 60);
      if (remark) set.notes = remark;
      const isReturn = /return|rtrn|retrn|refund|excg|exchange|repl?a?ce|वापस/i.test(remark);
      if (isReturn) { returned++; Object.assign(set, { status: 'returned', soldBy: '', soldTo: '', customerId: '' }); }
      ops.push({ updateOne: {
        filter: { chassisNo: ch },
        update: { $set: set, $setOnInsert: isReturn ? { chassisNo: ch } : { chassisNo: ch, status: 'in_stock' } },
        upsert: true,
      } });
    }
    let added = 0, updated = 0;
    for (let i = 0; i < ops.length; i += 500) {
      const r = await VehicleStock.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      added += r.upsertedCount || 0;
      updated += r.matchedCount || 0;
    }
    // पुराने import की बेकार पंक्तियाँ (महीने का जोड़ — मॉडल ख़ाली) साफ़ करो
    await VehicleStock.deleteMany({ status: 'in_stock', $or: [{ model: '' }, { model: null }, { model: { $exists: false } }] }).catch(() => {});
    const sync = await syncStockWithSales({ force: true });
    modelCache = null;
    res.json({ ok: true, added, updated, skipped, returned, soldNow: sync.sold || 0, ...(await stockSummary()) });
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
module.exports.modelStock = modelStock;
module.exports.modelOf = modelOf;
