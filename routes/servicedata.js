// routes/servicedata.js — Service Data Cross-Device Sync
// server.js में add करें:
//   app.use('/api/service-data', require('./routes/servicedata'));

const { isStaff } = require('../utils/apiLock');      // 🆕
const router   = require('express').Router();
const mongoose = require('mongoose');
const { serial } = require('../utils/partStock');
const { settleDates } = require('../utils/billDates');       // 🆕 📅

let ServiceData;
try { ServiceData = mongoose.model('ServiceData'); } catch {
  ServiceData = mongoose.model('ServiceData', new mongoose.Schema({
    regNo:              { type: String, index: true, unique: true },
    customerName:       String, phone: String, vehicle: String,
    purchaseDate:       String,
    firstServiceDate:   String, firstServiceKm:   String,
    secondServiceDate:  String, secondServiceKm:  String,
    thirdServiceDate:   String, thirdServiceKm:   String,
    fourthServiceDate:  String, fourthServiceKm:  String,
    fifthServiceDate:   String, fifthServiceKm:   String,
    sixthServiceDate:   String, sixthServiceKm:   String,
    seventhServiceDate: String, seventhServiceKm: String,
    pendingAmount:      Number, paymentDueDate:    String,
    insuranceDate:      String, rtoDoneDate:       String,
    lastRemarks:        String,
    // ⭐ reminder बंद / snooze की स्थिति — key = reminder id (जैसे "svc-2nd-MP04XX1234")
    reminderState:      { type: Object, default: {} },
    paymentReceivedDate:String,
    insuranceStartDate: String,
    insuranceRenewed:   Boolean,
  }, { timestamps: true, strict: false }));
}


// ════════════════════════════════════════════════════════════════════════════
// डुप्लिकेट record जोड़ने का logic (frontend के src/utils/vehicleIdentity.js
// जैसा ही — दोनों जगह एक ही नियम चलें इसलिए यहाँ दोहराया गया है)
// ════════════════════════════════════════════════════════════════════════════
const normKey     = k => String(k || '').trim().toUpperCase();
const REG_RE      = /^[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{0,3}[\s-]?\d{1,4}$/;
const OBJECTID_RE = /^[0-9A-F]{24}$/;

const isRealRegNo = (k) => {
  const s = normKey(k);
  if (!s || s === '—' || s === '-' || s === 'N/A' || s === 'NA') return false;
  if (s.startsWith('IMPORTED-') || s.startsWith('NO_REG_') || s.startsWith('TEMP-') || s.startsWith('AUTO-')) return false;
  if (OBJECTID_RE.test(s)) return false;
  if (/^\d+$/.test(s)) return false;
  return REG_RE.test(s);
};

const phoneKey = p => String(p || '').replace(/\D/g, '').slice(-10);
const nameKey  = n => String(n || '').replace(/^\d+\s*/, '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '');

const identityOf = (rec) => {
  const reg = normKey(rec.regNo);
  if (isRealRegNo(reg)) return `REG:${reg}`;
  const ph = phoneKey(rec.phone);
  const vh = String(rec.vehicle || '').toLowerCase().replace(/\s+/g, '');
  if (ph) return `PH:${ph}|${vh}`;
  const nm = nameKey(rec.customerName);
  if (nm) return `NM:${nm}|${vh}`;
  return `KEY:${reg}`;
};

const DATE_FIELDS = new Set(['purchaseDate','firstServiceDate','secondServiceDate','thirdServiceDate',
  'fourthServiceDate','fifthServiceDate','sixthServiceDate','seventhServiceDate',
  'insuranceDate','rtoDoneDate','insuranceStartDate','insuranceRenewalDate','paymentReceivedDate']);
const SKIP_FIELDS = new Set(['_id','__v','createdAt','updatedAt','regNo']);

const richness = (rec) => Object.entries(rec || {})
  .filter(([k, v]) => !SKIP_FIELDS.has(k) && k !== 'reminderState' && v !== undefined && v !== null && v !== '' && v !== 0).length;

const newerDate = (a, b) => {
  if (!a) return b; if (!b) return a;
  const da = new Date(a), db = new Date(b);
  if (isNaN(da)) return b; if (isNaN(db)) return a;
  return db > da ? b : a;
};

/** सारे records देखकर बताओ किसे किसमें जोड़ना है */
function planMerge(docs) {
  const buckets = new Map();
  for (const d of docs) {
    const key = normKey(d.regNo);
    if (!key || key === 'NO_REG_') continue;
    const id = identityOf({ ...d, regNo: key });
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id).push({ ...d, regNo: key, _origKey: d.regNo });
  }

  // दूसरा दौर — कचरा-key वाला bucket उसी ग्राहक के असली reg no वाले bucket में
  // (frontend के vehicleIdentity.js जैसा ही नियम)
  const regBuckets = [...buckets.entries()].filter(([id]) => id.startsWith('REG:'));
  for (const [id, list] of [...buckets.entries()]) {
    if (id.startsWith('REG:')) continue;
    const ph = phoneKey(list[0].phone);
    if (!ph) continue;
    const vh = String(list[0].vehicle || '').toLowerCase().replace(/\s+/g, '');
    const hits = regBuckets.filter(([, rl]) => {
      if (phoneKey(rl[0].phone) !== ph) return false;
      const rv = String(rl[0].vehicle || '').toLowerCase().replace(/\s+/g, '');
      return !vh || !rv || rv === vh;
    });
    if (hits.length === 1) { hits[0][1].push(...list); buckets.delete(id); }
  }

  const plan = [];
  for (const [, list] of buckets) {
    if (list.length < 2 && normKey(list[0]._origKey) === list[0]._origKey) continue;
    list.sort((a, b) => {
      const ra = isRealRegNo(a.regNo) ? 1 : 0, rb = isRealRegNo(b.regNo) ? 1 : 0;
      if (ra !== rb) return rb - ra;
      return richness(b) - richness(a);
    });
    const primary = list[0];
    const merged = {};
    for (const [k, v] of Object.entries(primary)) {
      if (SKIP_FIELDS.has(k) || k === '_origKey') continue;
      merged[k] = v;
    }
    for (let i = 1; i < list.length; i++) {
      for (const [f, v] of Object.entries(list[i])) {
        if (SKIP_FIELDS.has(f) || f === '_origKey') continue;
        if (v === undefined || v === null || v === '') continue;
        if (f === 'reminderState') { merged.reminderState = { ...(v || {}), ...(merged.reminderState || {}) }; continue; }
        if (DATE_FIELDS.has(f)) { merged[f] = newerDate(merged[f], v); continue; }
        if (f === 'pendingAmount') { merged[f] = Math.max(Number(merged[f] || 0), Number(v || 0)); continue; }
        if (merged[f] === undefined || merged[f] === '' || merged[f] === null) merged[f] = v;
      }
    }
    plan.push({
      keep: primary.regNo,
      keepIsRealReg: isRealRegNo(primary.regNo),
      dropKeys: [...new Set(list.slice(1).map(x => x._origKey).concat(
        normKey(primary._origKey) !== primary._origKey ? [primary._origKey] : []))]
        .filter(k => k !== primary.regNo),
      customerName: merged.customerName || '—',
      vehicle: merged.vehicle || '',
      phone: merged.phone || '',
      merged,
    });
  }
  return plan;
}

// GET all service records
// 🆕 हर गाड़ी की एक ही पंक्ति, और उसमें bill / Excel की Record sheet / बिक्री से निकली सर्विस, KM और तारीख़ें भरी हुई (utils/reminderData.js).
//    ग्राहक पेज, Dashboard, Reports, सर्विस प्रोफ़ाइल — सब यहीं से पढ़ते हैं, इसलिए सब जगह एक जैसा दिखता है. ?raw=1 = database में जैसा पड़ा है
router.get('/', async (req, res) => {
  if (!req.query.raw) { try { return res.json(await require('../utils/reminderData').rows()); } catch (e) { console.warn('[service-data] किताब नहीं बनी:', e.message); } }
  try { res.json(await ServiceData.find().lean()); }
  catch(err) { res.status(500).json({ error: err.message }); }
});

// POST bulk upsert — sync entire customerServiceData object from any device
router.post('/sync', async (req, res) => {
  try {
    const data = req.body; // { regNo: {...}, regNo2: {...} }
    const ops = Object.entries(data).map(([regNo, val]) => ({
      updateOne: {
        filter: { regNo },
        update: { $set: { ...clean(val), regNo } },
        upsert: true,
      }
    }));
    if (ops.length) await ServiceData.bulkWrite(ops);
    res.json({ success: true, synced: ops.length });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// 🆕 एक ही ग्राहक/गाड़ी (ग्राहक का सर्विस पन्ना) ?customerId=&regNo=&chassis=&phone=
router.get('/of', async (req, res) => {
  try { const R = require('../utils/reminderData'), c = await R.carOf(req.query); res.json(c ? R.rowOf(c) : {}); } catch (err) { res.status(500).json({ error: err.message }); }
});

// 📗 Excel की Record sheet → POST { rows:[{ inv, date, name, phone, regNo, vehicle, km, n, type, dealer }], first, last }
//    पूरी सूची Excel जैसी ही रहे: नई/बदली पंक्ति सेव, जो Excel से हट गई वह हटे
router.post('/records/import', async (req, res) => {
  try {
    const M = require('../models/ServiceRecord'), rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 20000) : [], t = (v, n) => String(v ?? '').trim().slice(0, n);
    const seen = new Map();
    for (const r of rows) {
      const date = t(r.date, 10), name = t(r.name, 80), phone = (String(r.phone ?? '').match(/[6-9]\d{9}/) || [''])[0], regNo = t(r.regNo, 20).toUpperCase().replace(/[\s-]/g, '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) continue;
      let key = `${date}|${regNo || phone || name.toUpperCase()}`; while (seen.has(key)) key += '+';
      seen.set(key, { key, inv: t(r.inv, 20), date, name, phone, regNo, vehicle: t(r.vehicle, 60), km: Math.max(0, Math.min(500000, Math.round(Number(r.km) || 0))), n: Math.max(0, Math.min(20, Math.round(Number(r.n) || 0))), type: t(r.type, 20).toUpperCase(), dealer: t(r.dealer, 40) });
    }
    if (!seen.size) return res.status(400).json({ error: 'Record sheet में कोई सर्विस नहीं मिली' });
    const old = new Map((await M.find({}).lean()).map(d => [d.key, d]));
    if (old.size > 50 && seen.size < old.size * 0.5 && !req.body.force) return res.status(409).json({ error: `Excel में सिर्फ़ ${seen.size} सर्विस हैं, ऐप में ${old.size} — अधूरी file तो नहीं?` });
    const F = ['inv', 'date', 'name', 'phone', 'regNo', 'vehicle', 'km', 'n', 'type', 'dealer'], ops = []; let added = 0, changed = 0;
    for (const [key, d] of seen) { const o = old.get(key); if (!o) added++; else if (F.some(f => String(o[f] ?? '') !== String(d[f]))) changed++; else continue; ops.push({ updateOne: { filter: { key }, update: { $set: d }, upsert: true } }); }
    for (let i = 0; i < ops.length; i += 500) await M.bulkWrite(ops.slice(i, i + 500), { ordered: false });
    const gone = [...old.keys()].filter(k => !seen.has(k)); if (gone.length) await M.deleteMany({ key: { $in: gone } });
    // 📅 सर्विस की असली तारीख़ आ गई → bill, रक़म और parts उसी दिन में गिनें
    const dates = await serial(settleDates).catch(e => { console.error('bill की तारीख़:', e.message); return null; });
    res.json({ ok: true, total: seen.size, added, changed, removed: gone.length, dates });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ये खाने हिसाब से निकलते हैं (या अलग रास्ते से बदलते हैं) — किसी पेज से वापस आएँ तो सेव न हों
const MADE = ['_id', '__v', 'services', 'reminderState', 'lastVisit', 'visitCount', 'nextServiceDate', 'nextServiceNo', 'nextServiceKm', 'createdAt', 'updatedAt'];
const clean = b => { const o = { ...b }; for (const k of MADE) delete o[k]; return o; };

// PUT upsert single record (when service is marked done)
router.put('/:regNo', async (req, res) => {
  try {
    // 🆕 👑 स्टाफ़ यहाँ सिर्फ़ रोज़ का काम दर्ज करता है (पैसा मिला, RTO हुआ, बीमा renew) — भरी हुई बात बदलना मालिक का काम
    if (isStaff(req)) {
      const b = req.body || {}, had = (await ServiceData.findOne({ regNo: req.params.regNo }).lean()) || {}, no = t => res.status(403).json({ error: `🔒 ${t} सिर्फ़ मालिक बदल सकते हैं।` });
      for (const k of ['customerName', 'phone', 'vehicle', 'customerId']) if (had[k]) delete b[k];
      if (b.pendingAmount !== undefined && Number(had.pendingAmount) >= 0 && had.pendingAmount !== '' && Number(b.pendingAmount) > Number(had.pendingAmount)) return no('बक़ाया बढ़ाना');
      if (b.rtoDoneDate !== undefined && had.rtoDoneDate && b.rtoDoneDate !== had.rtoDoneDate) return no('RTO की तारीख़');
      if (b.insuranceStartDate !== undefined && had.insuranceStartDate && !(String(b.insuranceStartDate) >= String(had.insuranceStartDate))) return no('बीमा की तारीख़');
    }
    const doc = await ServiceData.findOneAndUpdate(
      { regNo: req.params.regNo },
      { $set: { ...clean(req.body), regNo: req.params.regNo } },
      { upsert: true, new: true }
    );
    res.json(doc);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// 🆕 ✅ सर्विस हो गई (Reminders पेज) → { date, km, n, note, who } — सर्विस फ़ॉर्म जैसी ही entry, बिना bill के
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
router.post('/:regNo/visit', async (req, res) => {
  try {
    const b = req.body || {}, key = req.params.regNo, date = String(b.date || ''), km = Math.max(0, Math.min(500000, Math.round(Number(b.km) || 0))), n = Math.max(0, Math.min(20, Math.round(Number(b.n) || 0)));
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return res.status(400).json({ error: 'सर्विस की तारीख़ जाँचें।' });
    const had = await ServiceData.findOne({ regNo: key }).lean(), f = NTH[n - 1] || '', set = { regNo: key }, who = req.auth?.name || req.user?.name || '';
    for (const k of ['customerName', 'phone', 'vehicle', 'customerId']) if (b.who?.[k] && !had?.[k]) set[k] = String(b.who[k]).slice(0, 80);
    const id = `r${Date.now().toString(36)}`, was = f ? { date: had?.[`${f}ServiceDate`] || '', km: had?.[`${f}ServiceKm`] || '' } : null;
    if (f) { set[`${f}ServiceDate`] = date; set[`${f}ServiceKm`] = km ? String(km) : ''; }
    if (b.note) set.lastRemarks = String(b.note).slice(0, 300);
    set.services = [...(had?.services || []), { id, n, date, km, type: '', work: [], note: String(b.note || '').slice(0, 300), total: 0, billNo: '', by: who, at: new Date().toISOString(), was }].slice(-60);
    await ServiceData.findOneAndUpdate({ regNo: key }, { $set: set }, { upsert: true, new: true });
    res.json({ ok: true, id });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// DELETE single record by regNo or customerId (called by DiagnosticPage Auto-Fix)
router.delete('/:key', async (req, res) => {
  try {
    const result = await ServiceData.deleteOne({
      $or: [
        { regNo: req.params.key },
        { customerId: req.params.key },
      ]
    });
    res.json({ success: true, deleted: result.deletedCount });
  } catch(err) { res.status(500).json({ error: err.message }); }
});

// ⭐ NEW — PATCH /api/service-data/:regNo/reminder-state
// एक reminder को "पूरा हुआ" / "बाद में" mark करता है.
// पूरा reminderState object replace करने के बजाय सिर्फ़ एक key set करता है, ताकि
// दो devices एक साथ अलग-अलग reminder बंद करें तो एक-दूसरे को मिटाएँ नहीं.
// body: { rid: "svc-2nd-MP04XX1234", closedAt: "...", snoozeUntil: "...", reason: "..." }
router.patch('/:regNo/reminder-state', async (req, res) => {
  try {
    const { rid, who, ...state } = req.body || {};
    if (!rid) return res.status(400).json({ error: 'rid required' });
    const own = {}; for (const f of ['customerName', 'phone', 'vehicle', 'customerId']) if (who?.[f]) own[f] = String(who[f]).slice(0, 80);      // 🆕 record पहली बार बने तो किसका है, यह भी लिखा रहे
    const doc = await ServiceData.findOneAndUpdate(
      { regNo: req.params.regNo },
      { $set: { [`reminderState.${rid}`]: { ...state, updatedAt: new Date() }, regNo: req.params.regNo }, ...(Object.keys(own).length ? { $setOnInsert: own } : {}) },
      { upsert: true, new: true }
    );
    res.json({ ok: true, regNo: req.params.regNo, rid, reminderState: doc.reminderState });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ⭐ NEW — DELETE reminder state (बंद किया हुआ reminder वापस चालू करें)
router.delete('/:regNo/reminder-state/:rid', async (req, res) => {
  try {
    await ServiceData.updateOne(
      { regNo: req.params.regNo },
      { $unset: { [`reminderState.${req.params.rid}`]: '' } }
    );
    res.json({ ok: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});


// ⭐ GET /api/service-data/duplicates — सिर्फ़ दिखाता है, कुछ बदलता नहीं (preview)
// एक ही गाड़ी के कितने record पड़े हैं — imported-…, ObjectId और case वाले duplicate.
router.get('/duplicates', async (req, res) => {
  try {
    const docs = await ServiceData.find().lean();
    const plan = planMerge(docs).filter(p => p.dropKeys.length > 0);
    res.json({
      ok: true,
      totalRecords: docs.length,
      junkKeyRecords: docs.filter(d => !isRealRegNo(d.regNo)).length,
      duplicateGroups: plan.length,
      recordsToRemove: plan.reduce((n, p) => n + p.dropKeys.length, 0),
      groups: plan.slice(0, 100).map(p => ({
        keep: p.keep, keepIsRealReg: p.keepIsRealReg,
        dropKeys: p.dropKeys, customerName: p.customerName, vehicle: p.vehicle,
      })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ⭐ POST /api/service-data/dedupe — सचमुच जोड़कर duplicate हटाता है
// ⚠️ कोई जानकारी मिटती नहीं: सारे records के fields एक में जोड़े जाते हैं और
//    तारीख़ों में हमेशा नई तारीख़ रखी जाती है, ताकि कोई हुई सर्विस न छूटे.
router.post('/dedupe', async (req, res) => {
  try {
    const docs = await ServiceData.find().lean();
    const plan = planMerge(docs).filter(p => p.dropKeys.length > 0);
    if (!plan.length) return res.json({ ok: true, merged: 0, removed: 0, message: 'कोई duplicate नहीं मिला' });

    let removed = 0;
    for (const p of plan) {
      const keys = p.dropKeys.filter(k => normKey(k) !== p.keep || k !== p.keep);
      if (keys.length) {
        const r = await ServiceData.deleteMany({ regNo: { $in: keys } });
        removed += r.deletedCount || 0;
      }
      await ServiceData.findOneAndUpdate(
        { regNo: p.keep },
        { $set: { ...p.merged, regNo: p.keep } },
        { upsert: true, new: true }
      );
    }
    res.json({
      ok: true,
      merged: plan.length,
      removed,
      message: `${plan.length} गाड़ियों के ${removed} डुप्लिकेट record जोड़कर हटा दिए`,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;