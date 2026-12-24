// ════════════════════════════════════════════════════════════════════════════
// routes/surana.js — 🤝 सुराना का Statement ↔ अपना Ledger 🆕      server.js: app.use('/api/surana', require('./routes/surana'))
// ════════════════════════════════════════════════════════════════════════════
// मिलान फ़ोन / laptop पर होता है (frontend utils/suranaMatch.js), इसलिए सर्वर पर बोझ नहीं. यहाँ सिर्फ़ file और नतीजा रहता है. सिर्फ़ मालिक (utils/apiLock.js).
//   GET    /            files की सूची + पिछला नतीजा और निशान
//   GET    /file/:id    file की पंक्तियाँ (gzip ही भेजते हैं)
//   POST   /file        { kind:'stmt'|'led', name, a, z, n, info, rows }   वही file दोबारा → नई copy नहीं बनती
//   POST   /sum         { led, stm, sum, probs }   नतीजा: Dashboard, सहायक और Reports यही दिखाते हैं
//   POST   /mark        { key, st:'told'|'ok'|'', note }
//   DELETE /file/:id
//   POST   /links       🆕 { h, z, head, list, cars, buys }   मिलान की छोटी सूची, बाक़ी पेजों के लिए (utils/suranaLinks.js)
//   POST   /cfg         🆕 { bike, activa, small, acc }   margin का नियम (utils/suranaMargin.js)
//   GET    /open?dept=parts,acc   🆕 उस पेज की, जो नहीं मिलीं
//   GET    /extra       🆕 पोर्टल के लिए: सुराना से ख़रीदे parts / accessories, बिकी गाड़ियाँ, स्टॉक (छोटी सूची, हिसाब फ़ोन पर)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), zlib = require('zlib'), crypto = require('crypto'), mongoose = require('mongoose');
const Book = require('../models/SuranaBook'), StockEntry = require('../models/StockEntry'), Customer = require('../models/Customer'), VehicleStock = require('../models/VehicleStock'), { supOf } = require('../utils/inventory');
const KEEP = { stmt: 8, led: 2 }, fail = (http, m) => { throw Object.assign(new Error(m), { http }); };
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body || {}); } catch (e) { if (!e.http) console.error('[surana]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); } };
const day = v => (/^\d{4}-\d\d-\d\d$/.test(v || '') ? v : ''), str = (v, n) => String(v ?? '').slice(0, n), state = () => Book.findOne({ kind: 'state' }).lean();
const file = d => ({ id: String(d._id), kind: d.kind, name: d.name, a: d.a, z: d.z, n: d.n, info: d.info || null, at: d.at || d.createdAt });
const bytes = z => (Buffer.isBuffer(z) ? z : z?._bsontype === 'Binary' ? Buffer.from(z.buffer.subarray(0, z.position)) : Buffer.from(z?.data || z || []));

router.get('/', wrap(async (_q, res) => {
  const [l, s, ewM, lk] = await Promise.all([Book.find({ kind: { $in: ['stmt', 'led'] } }).select('-zip').sort({ at: -1 }).lean(), state(), require('../models/EwPolicy').findOne({ v: '_meta' }).lean().catch(() => null), Book.findOne({ kind: 'links' }).select('hash').lean()]);
  res.json({ files: l.map(file), state: s ? { sum: s.sum || null, probs: s.probs || [], prev: s.prev || null, marks: s.marks || {}, led: s.led || '', stm: s.stm || '', links: lk?.hash || '', cfg: s.cfg || null, ewStm: ewM?.meta?.stm || '' } : { sum: null, probs: [], prev: null, marks: {}, led: '', stm: '', links: lk?.hash || '', ewStm: ewM?.meta?.stm || '' } });
}));
router.get('/file/:id', wrap(async (req, res) => {
  const d = mongoose.isValidObjectId(req.params.id) ? await Book.findById(req.params.id).select('kind zip').lean() : null; if (!d?.zip) fail(404, 'यह file अब सर्वर पर नहीं है।');
  res.set('Content-Type', 'application/json; charset=utf-8'); res.set('Content-Encoding', 'gzip'); res.set('Cache-Control', 'no-store'); res.end(bytes(d.zip));
}));
/** 🆕 हर पंक्ति सिर्फ़ एक सूची (नाम नहीं भेजते), ताकि सब मिलाकर भी हल्का रहे. मिलान: frontend utils/suranaPortal.js */
router.get('/extra', wrap(async (_q, res) => {
  const [buys, cars, stock] = await Promise.all([
    StockEntry.find({ dir: 'in', undone: { $ne: true } }).select('date kind code name qty total supplier source').lean(),
    Customer.find({}).select('customerName name invoiceDate purchaseDate vehicleModel chassisNo ew').lean(),
    VehicleStock.find({}).select('chassisNo model variant challanNo status soldTo challanDate price margin').lean(),
  ]);
  const d = v => String(v || '').slice(0, 10), t = v => (v === undefined || v === null ? '' : String(v).trim());
  const EB = require('../utils/ewBook'), ew = await EB.load().catch(() => null);
  res.json({
    ew: ew?.has ? (tw => ew.real.map(p => [p.v.replace(/#.*/, ''), p.c?.id || '', tw.has(p) ? 'twin' : p.st === 'twin' ? 'name' : p.st, tw.get(p)?.v || '', p.amt, p.no, p.d]))(new Map(ew.twins.map(([g, b]) => [b, g]))) : null,      // 🆕 EW पेज पर जिस ग्राहक की है वही यहाँ भी
    buys: buys.filter(x => supOf(x) === 'SURANA' && day(d(x.date))).map(x => [String(x._id), d(x.date), x.kind === 'acc' ? 'a' : 'p', t(x.code), t(x.name).slice(0, 60), Number(x.qty) || 0, Math.round((Number(x.total) || 0) * 100) / 100]),
    cars: cars.filter(x => x.chassisNo).map(x => [String(x._id), t(x.customerName || x.name), day(d(x.invoiceDate || x.purchaseDate)), t(x.vehicleModel), t(x.chassisNo), Number(x.ew) || 0]),
    stock: stock.map(x => [t(x.chassisNo), `${t(x.model)} ${t(x.variant)}`.trim(), t(x.challanNo), x.status === 'sold' ? 'sold' : x.status === 'returned' ? 'back' : 'in_stock', t(x.soldTo), day(d(x.challanDate)), Number(x.price) || 0, Number(x.margin) || 0]),
  });
}));
router.post('/file', wrap(async (_q, res, b) => {
  if (!KEEP[b.kind] || !Array.isArray(b.rows) || !b.rows.length) fail(400, 'file में पंक्तियाँ नहीं मिलीं।');
  const text = JSON.stringify(b.rows); if (text.length > 8e6) fail(413, 'file बहुत बड़ी है।');
  const hash = crypto.createHash('sha1').update(text).digest('hex'), same = await Book.findOne({ kind: b.kind, hash }).select('-zip').lean();
  if (same) { const at = new Date(); await Book.updateOne({ _id: same._id }, { $set: { at, name: str(b.name, 120) } }); return res.json({ ...file({ ...same, at, name: str(b.name, 120) }), same: true }); }
  const d = await Book.create({ kind: b.kind, name: str(b.name, 120), hash, at: new Date(), a: day(b.a), z: day(b.z), n: Number(b.n) || 0, info: b.info || null, zip: zlib.gzipSync(text) });
  const old = (await Book.find({ kind: b.kind }).select('_id z at').lean()).sort((x, y) => (b.kind === 'stmt' && x.z !== y.z ? (x.z < y.z ? 1 : -1) : new Date(y.at || 0) - new Date(x.at || 0)));      // Statement: सबसे आगे तक वाली पहले
  if (old.length > KEEP[b.kind]) await Book.deleteMany({ _id: { $in: old.slice(KEEP[b.kind]).map(x => x._id) } });
  res.status(201).json(file(d));
}));
router.post('/sum', wrap(async (_q, res, b) => {
  if (!b.sum || typeof b.sum !== 'object') fail(400, 'नतीजा नहीं मिला।');
  const s = await state(), probs = (Array.isArray(b.probs) ? b.probs : []).slice(0, 400).map(p => ({ k: str(p.k, 20), t: str(p.t, 160), v: Number(p.v) || 0 })), set = { sum: { ...b.sum, at: new Date().toISOString() }, probs, led: str(b.led, 30), stm: str(b.stm, 30) };
  if (s?.stm && (s.stm !== set.stm || s.led !== set.led)) set.prev = { at: s.sum?.at || null, z: s.sum?.z || '', probs: s.probs || [], diff: s.sum?.diff || 0 };                      // "पिछली बार से क्या ठीक हुआ"
  await Book.updateOne({ kind: 'state' }, { $set: set }, { upsert: true }); res.json({ ok: true, prev: set.prev || s?.prev || null });
}));
router.post('/links', wrap(async (_q, res, b) => {
  if (!b.h || !Array.isArray(b.list)) fail(400, 'सूची नहीं मिली।'); const n = v => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0), t = str;
  const list = b.list.slice(0, 300).map(r => ({ k: t(r.k, 20), lv: r.lv === 'ask' ? 'ask' : 'sure', dept: t(r.dept, 8), of: t(r.of, 8), who: r.who === 'sur' ? 'sur' : 'me', d: day(r.d), what: t(r.what, 12), nos: (Array.isArray(r.nos) ? r.nos : []).slice(0, 80).map(x => t(x, 30)), vno: t(r.vno, 80), at: t(r.at, 160), t: t(r.t, 160), l: t(r.l, 80), s: t(r.s, 80), v: n(r.v), why: t(r.why, 400), todo: t(r.todo, 400), cust: t(r.cust, 30) }));
  const links = { z: day(b.z), head: { a: day(b.head?.a), z: day(b.head?.z), stmt: n(b.head?.stmt), ledger: n(b.head?.ledger), diff: n(b.head?.diff) }, pft: b.pft ? { n: n(b.pft.n), sold: n(b.pft.sold), mg: n(b.pft.mg), diff: n(b.pft.diff), ew: n(b.pft.ew), acc: n(b.pft.acc), pft: n(b.pft.pft), disc: n(b.pft.disc), tot: n(b.pft.tot), loss: n(b.pft.loss), mon: (Array.isArray(b.pft.mon) ? b.pft.mon : []).slice(-36).map(x => [t(x[0], 7), n(x[1]), n(x[2])]) } : null, mod: (Array.isArray(b.mod) ? b.mod : []).slice(0, 2000).map(x => [t(x[0], 7), t(x[1], 40), n(x[2])]), list, cars: (Array.isArray(b.cars) ? b.cars : []).slice(0, 5000).map(c => [t(c[0], 30), t(c[1], 20), day(c[2]), n(c[3]), t(c[4], 80), n(c[5]), n(c[6]), n(c[7]), n(c[8])]), buys: (Array.isArray(b.buys) ? b.buys : []).slice(0, 8000).map(x => [t(x[0], 30), t(x[1], 100), day(x[2]), t(x[3], 6)]) };
  await Book.updateOne({ kind: 'links' }, { $set: { kind: 'links', hash: t(b.h, 40), at: new Date(), links } }, { upsert: true }); res.json({ ok: true, n: list.length });
}));
/** 🆕 💰 हर तरह की गाड़ी पर margin और accessories की तय रक़म */
router.post('/cfg', wrap(async (_q, res, b) => {
  const cfg = {}; for (const k of ['bike', 'activa', 'small', 'acc']) { const v = Number(b[k]); if (!Number.isFinite(v) || v < 0 || v > 20000) fail(400, 'रक़म 0 से 20,000 के बीच लिखें।'); cfg[k] = Math.round(v); }
  await Book.updateOne({ kind: 'state' }, { $set: { kind: 'state', cfg } }, { upsert: true }); res.json({ cfg });
}));
router.get('/open', wrap(async (req, res) => {
  const L = await require('../utils/suranaLinks').load(), q = String(req.query.dept || '').split(',').filter(Boolean); if (!L) return res.json({ has: false, list: [] });
  res.json({ has: true, z: L.z, head: L.head, at: L.at, list: L.list.filter(r => !q.length || q.includes(r.dept) || q.includes(r.of)) });
}));
router.post('/mark', wrap(async (_q, res, b) => {
  const k = str(b.key, 20).replace(/[^a-z0-9]/gi, ''); if (!k || !['told', 'ok', ''].includes(b.st || '')) fail(400, 'किस entry पर निशान लगाना है?');
  const s = await state(), marks = { ...(s?.marks || {}) }; if (b.st) marks[k] = { st: b.st, at: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), note: str(b.note, 200) }; else delete marks[k];
  const l = Object.entries(marks).sort((x, y) => (x[1].at < y[1].at ? 1 : -1)).slice(0, 500);
  await Book.updateOne({ kind: 'state' }, { $set: { marks: Object.fromEntries(l) } }, { upsert: true }); res.json({ marks: Object.fromEntries(l) });
}));
router.delete('/file/:id', wrap(async (req, res) => { if (!mongoose.isValidObjectId(req.params.id)) fail(404, 'यह file नहीं मिली।'); const r = await Book.deleteOne({ _id: req.params.id, kind: { $in: ['stmt', 'led'] } }); if (!r.deletedCount) fail(404, 'यह file नहीं मिली।'); res.json({ ok: true }); }));

module.exports = router;
