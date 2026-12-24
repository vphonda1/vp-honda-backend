// ════════════════════════════════════════════════════════════════════════════
// routes/demand.js — 📝 Parts की डिमांड 🆕      server.js: app.use('/api/demand', require('./routes/demand'))
// ════════════════════════════════════════════════════════════════════════════
//   GET  /               चालू माँग, मँगाने की सूची, गिनती          GET /book?q=&st=&page=   📒 लेखा-जोखा: पुरानी सब, महीने-वार, क्या ज़्यादा माँगा गया
//   GET  /who?q=         नाम, मोबाइल, गाड़ी नंबर या chassis से ग्राहक        GET /warn?part=&model=&ch=   ⚠️ part दूसरी गाड़ी का तो नहीं
//   POST /               { formId, who, name, p, cid, model, reg, ch, need, note, parts:[{ partId, code, name, qty }] }
//   POST /ask            { lines:[{ id, code, name, q, ids, shop }], sup }   इतने मँगा लिए
//   POST /:id/st         { st, why } · POST /:id/told · POST /:id/part { partId, code, name, qty, need }        DELETE /:id  मालिक
// नियम: utils/demand.js
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const D = require('../utils/demand'), F = require('../utils/partFit'), RD = require('../utils/reminderData'), CT = require('../utils/contacts'), S = require('../utils/saleSync'), { partKey } = require('../utils/partStock'), { Demand } = require('../models/PartDemand');

const M = n => mongoose.models[n], fail = (http, m, field) => { throw Object.assign(new Error(m), { http, field }); }, txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || ''));
const own = req => !req.auth || req.auth.role === 'admin', by = req => (own(req) ? 'मालिक' : req.auth.name || 'स्टाफ़'), esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body && typeof req.body === 'object' ? req.body : {}); } catch (e) { if (!e.http) console.error('[demand]', req.path, e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।', ...(e.field ? { field: e.field } : {}) }); } };
const get = async id => { const d = mongoose.isValidObjectId(id) ? await Demand.findById(id).lean() : null; if (!d) fail(404, 'यह माँग नहीं मिली, शायद हट गई।'); return d; };
const lineOf = x => { const l = { partId: mongoose.isValidObjectId(String(x.partId || x.id || '')) ? String(x.partId || x.id) : '', code: txt(x.code, 40).toUpperCase(), part: txt(x.name, 90), qty: Number(x.qty ?? x.q) }; if (!l.code && l.part.length < 2) fail(400, 'part का नाम या Part No भरें।', 'part'); if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 500) fail(400, 'कितने नग चाहिए, सही भरें।', 'part'); return l; };

const board = async req => { const [{ today, rows }, inv, full] = await Promise.all([D.open(), require('./inventory').board(own(req)), RD.full().catch(() => null)]); return { today, rows, buy: D.buyOf(inv.parts, rows, full?.need?.parts || []) }; };
router.get('/', wrap(async (req, res) => {
  const b = await board(req), c = b.rows.filter(d => d.who === 'cust'), got = d => d.st === 'came' || d.ready;
  res.json({ owner: own(req), today: b.today, rows: b.rows, buy: b.buy, k: { wait: c.filter(d => !got(d)).length, got: c.filter(got).length, call: c.filter(d => got(d) && !d.told).length, asked: b.rows.filter(d => d.st === 'asked').length, late: c.filter(d => d.late && !got(d)).length, buy: b.buy.length, out: b.buy.filter(x => x.st === 'out').length } });
}));

router.get('/book', wrap(async (req, res) => {
  const q = txt(req.query.q, 40), st = ['new', 'asked', 'came', 'given', 'off'].includes(req.query.st) ? req.query.st : '', page = Math.max(1, Number(req.query.page) || 1), size = 40, rx = q && new RegExp(esc(q), 'i'), T = RD.istToday();
  const all = await Demand.find({ who: 'cust' }).select('part code createdAt st at qty').lean(), mon = new Map(), top = new Map(), took = [];
  for (const d of all) { const m = D.istDay(d.createdAt).slice(0, 7), e = mon.get(m) || { m, n: 0, ok: 0, off: 0 }; e.n++; if (d.st === 'given') e.ok++; if (d.st === 'off') e.off++; mon.set(m, e); const k = partKey(d.code) || partKey(d.part), t = top.get(k) || { code: d.code, name: d.part, n: 0, q: 0 }; t.n++; t.q += d.qty; top.set(k, t); const c = d.at?.came || d.at?.given; if (c) took.push(Math.max(0, Math.round((Date.parse(c) - Date.parse(D.istDay(d.createdAt))) / 864e5))); }
  const f = { ...(st ? { st } : {}), ...(rx ? { $or: [{ name: rx }, { p: rx }, { reg: new RegExp(esc(q.replace(/[\s-]/g, '')), 'i') }, { code: rx }, { part: rx }, { note: rx }] } : {}) }, [total, l] = await Promise.all([Demand.countDocuments(f), Demand.find(f).sort({ createdAt: -1 }).skip((page - 1) * size).limit(size).lean()]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / size)), rows: l.map(d => D.rowOf(d, { T })), months: [...mon.values()].sort((a, b) => (a.m < b.m ? -1 : 1)).slice(-12), top: [...top.values()].filter(x => x.n > 1).sort((a, b) => b.n - a.n).slice(0, 8), all: all.length, given: all.filter(d => d.st === 'given').length, off: all.filter(d => d.st === 'off').length, avg: took.length ? Math.round(took.reduce((a, b) => a + b, 0) / took.length * 10) / 10 : null });
}));

/** 🔎 जिनकी गाड़ी हमारे यहाँ दर्ज है. chassis भी साथ: उसी से पता चलता है कि गाड़ी पुरानी वाली है या नई */
router.get('/who', wrap(async (req, res) => {
  const q = txt(req.query.q, 40), c = q.replace(/[\s-]/g, ''); if (c.length < 3) return res.json([]); const words = q.split(' ').filter(Boolean).map(w => new RegExp(esc(w), 'i')), loose = new RegExp([...c].map(esc).join('[\\s-]*'), 'i'), end = new RegExp(`${esc(c)}$`, 'i');
  const [cu, cars] = await Promise.all([M('Customer').find({ $or: [{ $and: words.map(w => ({ customerName: w })) }, { phone: new RegExp(esc(c)) }, { registrationNo: loose }, { chassisNo: end }] }).select('customerName phone vehicleModel registrationNo chassisNo').limit(12).lean(), RD.full().then(x => Object.values(x.map)).catch(() => [])]);
  const out = cu.map(x => ({ cid: String(x._id), n: CT.nice(x.customerName), p: CT.mobs(x.phone)[0] || '', model: x.vehicleModel || '', reg: S.realReg(x.registrationNo) ? S.regKey(x.registrationNo) : '', ch: x.chassisNo || '' })), have = new Set(out.map(x => x.cid));
  for (const r of cars) { if (out.length >= 15) break; if (r.customerId && have.has(String(r.customerId))) continue; const n = CT.nice(r.customerName); if (!n || !(words.every(w => w.test(n)) || String(r.phone || '').includes(c) || S.regKey(r.regNo).includes(c.toUpperCase()))) continue; out.push({ cid: r.customerId ? String(r.customerId) : '', n, p: CT.mobs(r.phone)[0] || '', model: r.vehicle || '', reg: S.realReg(r.regNo) ? S.regKey(r.regNo) : '', ch: '' }); }
  return res.json(out.map(x => ({ ...x, f: F.family(x.model), t: F.typeOf(x.ch) })));
}));
router.get('/warn', wrap(async (req, res) => res.json({ why: await F.warn(txt(req.query.part, 30), txt(req.query.model, 60), txt(req.query.ch, 30)) })));

router.post('/', wrap(async (req, res, b) => {
  const group = txt(b.formId, 40), who = b.who === 'shop' ? 'shop' : 'cust', T = RD.istToday(); if (!group) fail(400, 'फ़ॉर्म दोबारा खोलें।');
  const was = await Demand.find({ group }).lean(); if (was.length) return res.json({ ok: true, again: true, ids: was.map(d => String(d._id)) });
  const name = CT.nice(txt(b.name, 60)), p = CT.mobs(b.p)[0] || ''; if (who === 'cust') { if (name.length < 2) fail(400, 'ग्राहक का नाम भरें।', 'name'); if (!p) fail(400, 'मोबाइल नंबर 10 अंकों का भरें, ताकि part आने पर बता सकें।', 'p'); }
  if (b.need && (!isDay(b.need) || b.need < T)) fail(400, 'कब तक चाहिए, आज या आगे की तारीख़ चुनें।', 'need'); const raw = Array.isArray(b.parts) ? b.parts.slice(0, 20) : []; if (!raw.length) fail(400, 'कम से कम एक part जोड़ें।', 'part');
  const lines = raw.map(lineOf), open = who === 'cust' ? await Demand.find({ who, p, st: { $in: D.OPEN } }).lean() : await Demand.find({ who, st: 'new' }).lean(), k = l => partKey(l.code) || partKey(l.part), dup = lines.find(l => open.some(d => k(d) === k(l))); if (dup) { const d = open.find(x => k(x) === k(dup)); fail(409, `${who === 'cust' ? 'इनकी' : 'दुकान के लिए'} यह माँग ${D.istDay(d.createdAt).split('-').reverse().join('-')} से लिखी हुई है: ${dup.part || dup.code}`, 'part'); }
  await Demand.insertMany(lines.map(x => ({ group, who, ...(who === 'cust' ? { name, p, cid: mongoose.isValidObjectId(String(b.cid || '')) ? String(b.cid) : '', model: txt(b.model, 60), reg: S.realReg(b.reg) ? S.regKey(b.reg) : '', ch: txt(b.ch, 25).toUpperCase() } : { model: txt(b.model, 60) }), ...x, need: b.need || '', note: txt(b.note, 200), sup: txt(b.sup, 30).toUpperCase(), src: 'desk', st: 'new', by: by(req) })));
  RD.clear(); const rows = (await D.open()).rows.filter(d => d.group === group); return res.status(201).json({ ok: true, ids: rows.map(d => d.id), rows });
}));

/** 🛒 "इतने मँगा लिए": ग्राहकों वाली माँग आगे बढ़ी, और बाक़ी नग दुकान के नाम लिखे गए. माल चढ़ते ही दोनों अपने-आप पूरे */
router.post('/ask', wrap(async (req, res, b) => {
  const raw = Array.isArray(b.lines) ? b.lines.slice(0, 200) : [], sup = txt(b.sup, 30).toUpperCase(), T = RD.istToday(), group = txt(b.formId, 40); if (!raw.length) fail(400, 'कम से कम एक part चुनें।'); if (!group) fail(400, 'सूची दोबारा खोलें।'); if (await Demand.findOne({ group }).lean()) return res.json({ ok: true, again: true });
  const idOk = l => (Array.isArray(l) ? l : []).map(String).filter(x => mongoose.isValidObjectId(x)).slice(0, 100), make = [], told = []; let n = 0;
  for (const x of raw) {
    const l = lineOf(x), c = await Demand.find({ _id: { $in: idOk(x.ids) }, st: 'new' }).lean(), s = await Demand.find({ _id: { $in: idOk(x.shop) }, st: 'new' }).lean(), sum = c.reduce((a, d) => a + d.qty, 0); n++;
    if (c.length) { await Demand.updateMany({ _id: { $in: c.map(d => d._id) } }, { $set: { ...D.bump(null, 'asked', T), ...(sup ? { sup } : {}), last: by(req) } }); told.push(...c.filter(d => d.thread)); }
    if (s.length) await Demand.updateMany({ _id: { $in: s.map(d => d._id) } }, { $set: { st: 'off', 'at.off': T, why: 'मँगाने की सूची में जुड़ गई', last: by(req) } }); const more = l.qty - sum; if (more > 0) make.push({ group, who: 'shop', ...l, qty: more, sup, st: 'asked', at: { asked: T }, src: 'desk', by: by(req) });
  }
  if (make.length) await Demand.insertMany(make); RD.clear(); told.forEach(d => D.tell(d, 'asked')); return res.json({ ok: true, n });
}));

router.post('/:id/st', wrap(async (req, res, b) => {
  const d = await get(req.params.id), st = ['new', 'asked', 'came', 'given', 'off'].includes(b.st) ? b.st : fail(400, 'क्या करना है, नहीं समझा।'); if (d.st === st) return res.json({ ok: true });
  if (st === 'off' && txt(b.why, 80).length < 2) fail(400, 'बंद क्यों कर रहे हैं, चुनें।');
  await Demand.updateOne({ _id: d._id }, { $set: { ...D.bump(d, st, RD.istToday()), why: st === 'off' ? txt(b.why, 80) : '', last: by(req), ...(st === 'new' ? { told: '', got: [] } : {}) } }); RD.clear();
  if (d.thread || st === 'came') D.tell(d, st, by(req)); return res.json({ ok: true });
}));
router.post('/:id/told', wrap(async (req, res) => { const d = await get(req.params.id); await Demand.updateOne({ _id: d._id }, { $set: { told: RD.istToday(), last: by(req) } }); RD.clear(); res.json({ ok: true }); }));
/** ग्राहक ने ऐप में "पीछे वाला शीशा" लिखा → यहाँ असली Part No चुनें */
router.post('/:id/part', wrap(async (req, res, b) => { const d = await get(req.params.id); if (!['new', 'asked'].includes(d.st)) fail(400, 'यह माँग पूरी हो चुकी है।'); const l = lineOf({ qty: d.qty, ...b }); if (b.need && !isDay(b.need)) fail(400, 'तारीख़ जाँचें।'); await Demand.updateOne({ _id: d._id }, { $set: { ...l, ...(b.need !== undefined ? { need: b.need } : {}), note: d.partId || d.code || !d.part || d.note.includes(d.part) ? d.note : [`लिखा था: ${d.part}`, d.note].filter(Boolean).join(' · ').slice(0, 200), last: by(req) } }); RD.clear(); res.json({ ok: true, why: await F.warn(l.partId, d.model, d.ch) }); }));
router.delete('/:id', wrap(async (req, res) => { const d = await get(req.params.id); await Demand.deleteOne({ _id: d._id }); RD.clear(); res.json({ ok: true }); }));
module.exports = router;
