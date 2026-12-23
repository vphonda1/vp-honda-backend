// ════════════════════════════════════════════════════════════════════════════
// routes/jobs.js — 🎫 जॉब कार्ड 🆕      server.js:  app.use('/api/jobs', require('./routes/jobs'));
//   GET  /            { open:[…], done:[आज और कल की], counts, days:[14 दिन], mech:[30 दिन] }
//   GET  /:id         एक कार्ड (सर्विस फ़ॉर्म इसी से भरता है)
//   POST /            नया कार्ड (गाड़ी जमा)
//   PATCH /:id        { status, mechanic, promise, est, note, work, km }   चालू कार्ड में बदलाव
//   DELETE /:id       सिर्फ़ मालिक (utils/apiLock.js)
// काम पूरा होने पर bill सर्विस फ़ॉर्म से बनता है (routes/entry.js) — वही कार्ड को "done" करता है.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const mongoose = require('mongoose');
const Job = require('../models/WorkshopJob');
const S = require('../utils/saleSync');
const { serial } = require('../utils/partStock');
const { isStaff } = require('../utils/apiLock');

const txt = (v, n) => String(v ?? '').trim().slice(0, n), num = v => Math.max(0, Math.round(Number(String(v ?? '').replace(/[,₹\s]/g, '')) || 0));
const fail = (http, m, field) => Object.assign(new Error(m), { http, field });
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body || {}); } catch (e) { if (!e.http) console.error('[jobs]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।', ...(e.field ? { field: e.field } : {}) }); } };
const OPEN = ['open', 'working', 'ready'], who = req => txt(req.auth?.name || (req.auth?.role === 'admin' ? 'मालिक' : ''), 60) || 'मालिक';
const when = v => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(v || '')) ? String(v) : '');
const out = j => ({ id: String(j._id), no: j.no, date: j.date, status: j.status, name: j.name || '', phone: j.phone || '', model: j.model || '', color: j.color || '', regNo: j.regNo || '', chassisNo: j.chassisNo || '', customerId: j.customerId || '', saleDate: j.saleDate || '',
  km: j.km || 0, n: j.n || 0, type: j.type || '', fuel: j.fuel || '', work: j.work || [], note: j.note || '', mechanic: j.mechanic || '', est: j.est || 0, promise: j.promise || '', billId: j.billId || '', billNo: j.billNo || '', total: j.total || 0, doneDate: j.doneDate || '', by: j.by || '', at: j.createdAt, log: j.log || [] });
/** आज करने वाला काम: गिनती, सूची */
async function board() {
  const today = S.istToday(), from = S.addDays(today, -30);
  const [open, recent] = await Promise.all([Job.find({ status: { $in: OPEN } }).sort({ no: 1 }).limit(200).lean(), Job.find({ status: 'done', doneDate: { $gte: from } }).sort({ no: -1 }).limit(600).lean()]);
  const l = open.map(out).sort((a, b) => a.no - b.no), done = recent.map(out), now = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16), mech = new Map();
  for (const j of [...done, ...l]) if (j.mechanic) { const e = mech.get(j.mechanic) || { name: j.mechanic, done: 0, open: 0, amt: 0 }; if (j.status === 'done') { e.done++; e.amt += j.total; } else e.open++; mech.set(j.mechanic, e); }
  return { today, open: l, done: done.filter(j => j.doneDate >= S.addDays(today, -1)), counts: { open: l.filter(j => j.status === 'open').length, working: l.filter(j => j.status === 'working').length, ready: l.filter(j => j.status === 'ready').length, late: l.filter(j => j.status !== 'ready' && j.promise && j.promise < now).length, today: done.filter(j => j.doneDate === today).length, month: done.filter(j => j.doneDate.slice(0, 7) === today.slice(0, 7)).length },
    mech: [...mech.values()].sort((a, b) => b.done - a.done || b.open - a.open).slice(0, 12) };
}
router.get('/', wrap(async (_req, res) => res.json(await board())));
router.get('/:id', wrap(async (req, res) => {
  const j = mongoose.isValidObjectId(req.params.id) ? await Job.findById(req.params.id).lean() : null;
  if (!j) throw fail(404, 'यह जॉब कार्ड नहीं मिला।');
  res.json(out(j));
}));

const fields = b => ({ km: num(b.km), n: Math.min(20, num(b.n)), type: b.type === 'PAID' ? 'PAID' : 'FREE', fuel: txt(b.fuel, 12), work: (Array.isArray(b.work) ? b.work : []).slice(0, 30).map(w => txt(w, 60)).filter(Boolean), note: txt(b.note, 500), mechanic: txt(b.mechanic, 60), est: Math.min(500000, num(b.est)), promise: when(b.promise) });
router.post('/', wrap(async (req, res, b) => {
  const name = txt(b.name, 80), phone = S.phone1(b.phone), model = txt(b.model, 60), reg = S.realReg(b.regNo) ? S.regKey(b.regNo) : '';
  if (S.nameKey(name).length < 2) throw fail(400, 'ग्राहक का नाम भरें।', 'name');
  if (!phone) throw fail(400, 'मोबाइल नंबर 10 अंकों का भरें।', 'phone');
  if (!model) throw fail(400, 'गाड़ी का मॉडल भरें।', 'model');
  if (txt(b.regNo, 20) && !reg) throw fail(400, 'गाड़ी नंबर ऐसे लिखें: MP04AB1234', 'regNo');
  const j = await serial(async () => {
    const same = await Job.find({ status: { $in: OPEN }, phone }).lean(), dup = same.find(x => (reg ? x.regNo === reg : S.nameKey(x.name) === S.nameKey(name) && x.model === model));
    if (dup) return { ...dup, again: true };                                     // दो बार दबा, या गाड़ी पहले से जमा है
    const last = (await Job.find({}).sort({ no: -1 }).limit(1).lean())[0], by = who(req);
    const made = await Job.create({ ...fields(b), no: (last?.no || 0) + 1, date: S.istToday(), status: 'open', name: name.toUpperCase(), phone, model, color: txt(b.color, 40), regNo: reg, chassisNo: txt(b.chassisNo, 30).toUpperCase(), customerId: mongoose.isValidObjectId(String(b.customerId || '')) ? String(b.customerId) : '', saleDate: S.isDay(b.saleDate) ? b.saleDate : '', by, log: [{ st: 'open', at: new Date().toISOString(), by }] });
    return made.toObject ? made.toObject() : made;
  });
  res.status(j.again ? 200 : 201).json({ ...out(j), again: !!j.again });
}));

router.patch('/:id', wrap(async (req, res, b) => {
  const j = mongoose.isValidObjectId(req.params.id) ? await Job.findById(req.params.id).lean() : null;
  if (!j) throw fail(404, 'यह जॉब कार्ड नहीं मिला।');
  if (!OPEN.includes(j.status) && isStaff(req)) throw fail(403, '🔒 बंद हो चुका जॉब कार्ड सिर्फ़ मालिक बदल सकते हैं।');
  const all = fields({ ...j, ...b }), set = {};
  for (const k of ['km', 'fuel', 'work', 'note', 'mechanic', 'est', 'promise', 'n', 'type']) if (b[k] !== undefined) set[k] = all[k];
  if (b.status !== undefined) {
    if (![...OPEN, 'cancel'].includes(b.status)) throw fail(400, 'bill सर्विस फ़ॉर्म से बनाएँ, कार्ड अपने-आप पूरा हो जाएगा।');
    if (b.status !== j.status) { set.status = b.status; set.log = [...(j.log || []), { st: b.status, at: new Date().toISOString(), by: who(req) }].slice(-20); if (b.status === 'cancel') set.doneDate = S.istToday(); }
  }
  if (!Object.keys(set).length) throw fail(400, 'बदलने को कुछ नहीं मिला।');
  res.json(out(await Job.findByIdAndUpdate(j._id, { $set: set }, { new: true }).lean()));
}));

router.delete('/:id', wrap(async (req, res) => { await Job.deleteOne({ _id: req.params.id }); res.json({ ok: true }); }));

/** सर्विस फ़ॉर्म सेव हुआ → कार्ड पूरा */
async function finish(id, { billId = '', billNo = '', total = 0, date, by = '' }) {
  if (!id || !mongoose.isValidObjectId(String(id))) return;
  const j = await Job.findById(id).lean(); if (!j || j.status === 'done') return;
  await Job.findByIdAndUpdate(id, { $set: { status: 'done', billId: String(billId || ''), billNo, total: Number(total) || 0, doneDate: date || S.istToday(), log: [...(j.log || []), { st: 'done', at: new Date().toISOString(), by }].slice(-20) } });
}
/** वह सर्विस हटाई गई → कार्ड फिर "तैयार" में */
const reopen = billId => (billId ? Job.updateMany({ billId: String(billId), status: 'done' }, { $set: { status: 'ready', billId: '', billNo: '', total: 0, doneDate: '' } }) : null);
module.exports = router;
Object.assign(module.exports, { finish, reopen, board });
