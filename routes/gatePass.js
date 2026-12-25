// ════════════════════════════════════════════════════════════════════════════
// routes/gatePass.js — 🆕 🚪 गेट पास: सब ठीक हो तभी बने, गाड़ी किसने दी इसका पक्का record
// server.js में:  app.use('/api/gate-pass', require('./routes/gatePass'));
// ════════════════════════════════════════════════════════════════════════════
//   GET  /                 सारे गेट पास (table)   ?q= खोज
//   GET  /sale/:id         इस बिक्री की जाँच + गेट पास (बना हो तो)
//   POST /sale/:id         गेट पास बनाओ. कुछ बाक़ी हो तो सिर्फ़ मालिक { force:true }
//   POST /sale/:id/give    { toName, toRel, km, note } गाड़ी ग्राहक को दे दी → किसने, कब पक्का
//   POST /sale/:id/mail    ईमेल दोबारा
//   POST /sale/:id/cancel  रद्द (मालिक)
//   GET|PUT /mail-to       ईमेल किस-किसको (मालिक)
// "किसने" हमेशा login से आता है, फ़ॉर्म में बदला नहीं जा सकता.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const Gate = require('../models/GatePass'), Customer = require('../models/Customer'), Invoice = require('../models/Invoice'), PaymentTracker = require('../models/PaymentTracker'), Shop = require('../models/ShopSettings');
const S = require('../utils/saleSync'), K = require('../utils/billKey'), N = require('../utils/notify');

const fail = (http, m, extra) => Object.assign(new Error(m), { http, extra });
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body || {}); } catch (e) { if (!e.http) console.error('[gate-pass]', req.path, e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।', ...(e.extra || {}) }); } };
const isOwner = req => !req.auth || req.auth.role === 'admin', by = req => (isOwner(req) ? 'मालिक (विष्णु)' : req.auth.name || 'स्टाफ़');
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), n0 = v => Number(String(v ?? '').replace(/[₹,\s]/g, '')) || 0, rs = n => `₹${Math.round(n).toLocaleString('en-IN')}`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = d => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '');
const APP = 'https://vp-honda-frontend.vercel.app';

async function sale(id) { const c = mongoose.isValidObjectId(id) ? await Customer.findById(id).lean() : null; if (!c) throw fail(404, 'यह बिक्री नहीं मिली।'); return c; }
/** ✅ गाड़ी छोड़ने लायक़ है? */
async function check(c) {
  const t = S.tail(c.chassisNo), i = c.intim || {};
  const [bills, pt] = await Promise.all([t ? Invoice.find({ frameNo: new RegExp(`${t}$`, 'i') }).limit(30).lean() : [], PaymentTracker.findOne({ source: 'sale-form', customerId: String(c._id) }).lean()]);
  const bill = bills.find(b => K.typeOf(b) === 'vehicle'), due = pt ? n0(pt.pendingAmount) : n0(c.dueAmount), dueDate = pt?.dueDate || c.dueDate || '', paid = (pt?.entries || []).reduce((s, e) => s + n0(e.amount), 0);
  const road = [c.price, c.insurance, c.rto, i.zero, i.accAmt, i.ewAmt, i.amc, i.other].reduce((s, v) => s + n0(v), 0), got = n0(c.downPay) + n0(c.disburse) + n0(c.oldVehAmt) + paid, gap = road - got - due;
  const list = [
    ['चेसिस और इंजन नंबर पूरे', String(c.chassisNo || '').length >= 17 && !!S.tail(c.engineNo), 'बिक्री में चेसिस के 17 अंक और इंजन नंबर भरें'],
    ['ग्राहक का नाम और मोबाइल', !!(c.customerName || c.name) && !!S.phone1(c.phone), 'नाम या मोबाइल नहीं है'],
    ['Tax Invoice बना', !!bill, 'पहले Tax Invoice बनाएँ'],
    ['बीमा हुआ', S.isDay(c.insDate), 'बीमे की तारीख़ नहीं भरी'],
    ['पैसे का हिसाब', !(road > 0) ? false : gap <= 500 && (due <= 0 || S.isDay(dueDate)), !(road > 0) ? 'गाड़ी का दाम नहीं भरा' : gap > 500 ? `कुल ${rs(road)} में से ${rs(got)} मिले${due ? `, ${rs(due)} बाक़ी लिखे` : ''}। ${rs(gap)} का हिसाब नहीं है` : 'बाक़ी पैसा कब देगा, तारीख़ नहीं भरी'],
  ].map(([label, ok, why]) => ({ label, ok, ...(ok ? {} : { why }) }));
  return { list, ok: list.every(x => x.ok), bill };
}

// ── 📧 किस-किसको: मालिक + चुने हुए स्टाफ़ (ख़ाली = सागर तोमर और प्रिया) ───────────────────
async function staffList() { const M = mongoose.models.Staff; return M ? (await M.find({ active: { $ne: false } }).select('staffId name email').lean()).map(s => ({ id: String(s.staffId ?? s._id), name: s.name || '', email: s.email || '' })) : []; }
async function targets() {
  const [l, s] = await Promise.all([staffList(), Shop.findOne({ key: 'main' }).select('gateMail').lean()]);
  return l.filter(x => (Array.isArray(s?.gateMail) ? s.gateMail.includes(x.id) : /sagar|सागर|priya|प्रिया/i.test(x.name)));
}
const rowsOf = g => [['गेट पास नंबर', `GP-${g.no}`], ['ग्राहक', [g.name, g.father && `पिता/पति ${g.father}`].filter(Boolean).join(', ')], ['मोबाइल', g.phone], ['गाड़ी', [g.model, g.color].filter(Boolean).join(', ')], ['चेसिस नंबर', g.chassisNo], ['इंजन नंबर', g.engineNo], ['Key नंबर', g.keyNo], ['Tax Invoice', g.invoiceNo],
  ['गेट पास बनाया', `${g.issuedBy}, ${when(g.issuedAt)}`], ...(g.byOwner ? [['मालिक की मंज़ूरी से', g.why]] : []),
  ...(g.status === 'delivered' ? [['गाड़ी किसने दी', g.givenBy], ['गाड़ी किसको दी', [g.toName, g.toRel].filter(Boolean).join(', ')], ['तारीख़ और समय', when(g.givenAt)], ['KM', g.km], ['टिप्पणी', g.note]] : [])].filter(r => r[1]);
/** ईमेल + फ़ोन पर सूचना. लौटाता है किसको गया, किसका ईमेल नहीं भरा */
async function tell(g) {
  const A = require('../utils/accounts'), gave = g.status === 'delivered', [T, own] = await Promise.all([targets(), A.ownerMail()]);
  const to = [...(own ? [{ name: 'मालिक', email: own }] : []), ...T.filter(x => x.email && x.email.toLowerCase() !== String(own).toLowerCase())], none = [...(own ? [] : ['मालिक']), ...T.filter(x => !x.email).map(x => x.name)];
  const title = gave ? `✅ गाड़ी दे दी: ${g.name}, ${g.model}` : `🚪 गेट पास GP-${g.no}: ${g.name}, ${g.model}`, line = gave ? `${g.givenBy} ने ${when(g.givenAt)} पर ${g.toName || g.name} को गाड़ी दी।` : 'सब जाँच पूरी है। गाड़ी अभी दुकान में है।';
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f172a"><div style="background:${gave ? '#166534' : '#1e1b4b'};color:#fff;padding:12px 14px;font-size:18px;font-weight:bold">${esc(gave ? 'गाड़ी ग्राहक को दे दी गई' : 'गेट पास बना')}</div><p style="font-size:15px;line-height:1.5">${esc(gave ? line : g.byOwner ? 'मालिक की मंज़ूरी से गेट पास बना। गाड़ी अभी दुकान में है।' : line)}</p><table style="width:100%;border-collapse:collapse;font-size:14px">${rowsOf(g).map(([a, b]) => `<tr><td style="border:1px solid #cbd5e1;padding:7px 9px;color:#475569;width:38%">${esc(a)}</td><td style="border:1px solid #cbd5e1;padding:7px 9px"><b>${esc(b)}</b></td></tr>`).join('')}</table><p style="font-size:13px"><a href="${APP}/gate-pass">सारे गेट पास ऐप में देखें</a></p><p style="font-size:12px;color:#64748b">V P HONDA, परवलिया सड़क, भोपाल</p></div>`;
  const text = `${line}\n${rowsOf(g).map(r => r.join(': ')).join('\n')}`;
  N.push(['admin-1', ...T.map(x => x.id)], title, line, '/gate-pass', `vph-gate-${g.no}-${g.status}`);
  const r = await Promise.all(to.map(x => A.sendCustom({ to: x.email, name: x.name, subject: title, html, text }).then(() => x.name).catch(e => { console.error('[gate-pass] ईमेल', x.name, e.why || e.message); return ''; })));
  const sent = r.filter(Boolean), out = { sent, none, bad: to.map(x => x.name).filter(n => !sent.includes(n)) };
  await Gate.updateOne({ _id: g._id }, { $set: { [`mail.${g.status}`]: sent } }).catch(() => {});
  return out;
}

const out = g => (g ? { ...g, id: String(g._id), _id: undefined, __v: undefined, updatedAt: undefined } : null);
router.get('/', wrap(async (req, res) => {
  const q = txt(req.query.q, 40), rx = q && new RegExp(q.replace(/^gp-?/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const l = await Gate.find(rx ? { $or: [...['name', 'phone', 'model', 'chassisNo', 'invoiceNo', 'givenBy', 'toName'].map(k => ({ [k]: rx })), ...(/^(gp-?)?\d{1,6}$/i.test(q) ? [{ no: Number(q.replace(/\D/g, '')) }] : [])] } : {}).sort({ no: -1 }).limit(300).lean();
  res.json({ list: l.map(out), total: await Gate.countDocuments({}), waiting: await Gate.countDocuments({ status: 'issued' }) });
}));
router.get('/mail-to', wrap(async (req, res) => {
  if (!isOwner(req)) throw fail(403, '🔒 यह सिर्फ़ मालिक देख सकते हैं।');
  const on = new Set((await targets()).map(x => x.id)); res.json({ owner: await require('../utils/accounts').ownerMail(), staff: (await staffList()).map(x => ({ ...x, on: on.has(x.id) })) });
}));
router.put('/mail-to', wrap(async (req, res, b) => {
  if (!isOwner(req)) throw fail(403, '🔒 यह सिर्फ़ मालिक बदल सकते हैं।');
  await Shop.updateOne({ key: 'main' }, { $set: { gateMail: (Array.isArray(b.ids) ? b.ids : []).map(x => txt(x, 30)).slice(0, 30) } }, { upsert: true }); res.json({ ok: true });
}));
router.get('/sale/:id', wrap(async (req, res) => {
  const g = await Gate.findOne({ saleId: String(req.params.id) }).lean(); if (g && g.status !== 'cancelled') return res.json({ pass: out(g) });
  const k = await check(await sale(req.params.id)); return res.json({ pass: null, cancelled: !!g, checks: k.list, ok: k.ok });
}));

let queue = Promise.resolve(); const one = fn => { const r = queue.then(fn, fn); queue = r.catch(() => {}); return r; };      // दो फ़ोन से एक साथ → एक ही नंबर न बने
router.post('/sale/:id', wrap(async (req, res, b) => {
  const id = String(req.params.id), r = await one(async () => {
    const old = await Gate.findOne({ saleId: id }).lean(); if (old && old.status !== 'cancelled') return { g: old, again: true };
    const c = await sale(id), k = await check(c), force = b.force === true && isOwner(req);
    if (!k.ok && !force) throw fail(422, 'गेट पास अभी नहीं बन सकता। नीचे जो बाक़ी है वह पूरा करें, या मालिक मंज़ूरी दें।', { checks: k.list });
    const last = await Gate.findOne({}).sort({ no: -1 }).select('no').lean();
    const doc = { name: c.customerName || c.name || '', father: c.fatherName || '', phone: S.phone1(c.phone), model: c.vehicleModel || '', color: c.vehicleColor || '', chassisNo: c.chassisNo || '', engineNo: c.engineNo || '', keyNo: String(c.keyNo || ''), invoiceNo: k.bill?.invoiceNumber || '', sNo: c.sNo || '', saleDate: c.invoiceDate || '',
      status: 'issued', issuedBy: by(req), issuedAt: new Date(), byOwner: !k.ok, why: k.ok ? '' : k.list.filter(x => !x.ok).map(x => x.why).join('; '), givenBy: '', givenAt: null, toName: '', toRel: '', km: '', note: '' };
    const g = await Gate.findOneAndUpdate({ saleId: id }, { $set: doc, $setOnInsert: { no: (last?.no || 0) + 1 } }, { upsert: true, new: true }).lean();
    return { g };
  });
  res.status(r.again ? 200 : 201).json({ ok: true, again: !!r.again, pass: out(r.g), mail: r.again ? null : await tell(r.g) });
}));
router.post('/sale/:id/give', wrap(async (req, res, b) => {
  const toName = txt(b.toName, 60); if (!toName) throw fail(400, 'गाड़ी किसने ली, उनका नाम भरें।', { field: 'toName' });
  const g = await Gate.findOneAndUpdate({ saleId: String(req.params.id), status: 'issued' }, { $set: { status: 'delivered', givenBy: by(req), givenAt: new Date(), toName, toRel: txt(b.toRel, 30), km: txt(b.km, 8), note: txt(b.note, 200) } }, { new: true }).lean();
  if (!g) { const x = await Gate.findOne({ saleId: String(req.params.id) }).lean(); if (x?.status === 'delivered') return res.json({ ok: true, again: true, pass: out(x), mail: null }); throw fail(409, 'पहले गेट पास बनाएँ।'); }
  return res.json({ ok: true, pass: out(g), mail: await tell(g) });
}));
router.post('/sale/:id/mail', wrap(async (req, res) => {
  const g = await Gate.findOne({ saleId: String(req.params.id) }).lean(); if (!g || g.status === 'cancelled') throw fail(404, 'गेट पास नहीं मिला।');
  if (!require('../utils/assistantCore').rateOk(`gate:${g._id}`, 4, 3600000)) throw fail(429, 'अभी कई बार भेज चुके हैं, एक घंटे बाद भेजें।');
  res.json({ ok: true, mail: await tell(g) });
}));
router.post('/sale/:id/cancel', wrap(async (req, res) => {
  if (!isOwner(req)) throw fail(403, '🔒 गेट पास सिर्फ़ मालिक रद्द कर सकते हैं।');
  const g = await Gate.findOneAndUpdate({ saleId: String(req.params.id) }, { $set: { status: 'cancelled' } }, { new: true }).lean(); if (!g) throw fail(404, 'गेट पास नहीं मिला।');
  res.json({ ok: true, pass: out(g) });
}));
module.exports = router; module.exports.check = check;
