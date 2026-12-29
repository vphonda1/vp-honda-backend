// ════════════════════════════════════════════════════════════════════════════
// routes/caReport.js — 🧾 CA को GST रिपोर्ट: सिर्फ़ parts / सर्विस के Tax Invoice, तिमाही से 🆕
// ════════════════════════════════════════════════════════════════════════════
//   GET  /            किस तिमाही में कितने bill, CA का पता, पहले क्या भेजा
//   GET  /bills?from&to   उस तिमाही के पूरे bill (ग्राहक के ब्योरे समेत) + सही HSN की सूची
//   PUT  /set         CA का नाम, ईमेल, मोबाइल
//   POST /mail        तीनों file CA के ईमेल पर    ·    POST /sent  WhatsApp से भेजा, यह लिख लो
//   POST /void · DELETE /void/:id   बीच का bill नंबर रद्द हुआ था (GSTR-1 Table 13 में "cancelled")
//   GET|POST /filed   CA ने जो भरा (पढ़ा हुआ हिसाब). kind 'ret' = भरी हुई ITR (साल वाली)   ·   DELETE /filed/:id   ·   असली file: utils/ownerFiles.js
//   GET  /year?fy=2026   साल का पूरा हिसाब, ITR के लिए (utils/yearBook.js), साथ में लोन, पेंशन, MD, फ़ाइनेंस (utils/ownerBook.js)   ·   PUT /year  जो बातें ऐप में नहीं, वे हाथ से
// गाड़ी के Tax Invoice यहाँ कभी नहीं आते (मालिक का नियम). तारीख़ = bill पर छपी तारीख़: GST उसी से गिना जाता है, सर्विस की तारीख़ से नहीं.
// ताला: सिर्फ़ मालिक (utils/apiLock.js)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const Invoice = require('../models/Invoice');
const Part = require('../models/Part');
const Shop = require('../models/ShopSettings');
const Filing = require('../models/GstFiling');
const StockEntry = require('../models/StockEntry');
const K = require('../utils/billKey');
const { partyOf } = require('../utils/billParty');

const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { const ok = Number.isInteger(e.code) && e.code >= 400 && e.code < 600; if (!ok) console.error('[ca-report]', e.message); res.status(ok ? e.code : 500).json({ error: ok ? e.message : 'अभी नहीं हो पाया। 1 मिनट बाद फिर करें।' }); } };      // database की अपनी code (11000, 'ECONNRESET') को HTTP code मत समझो
const fail = (code, m) => Object.assign(new Error(m), { code });
const isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || ''));
const mailOk = s => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s);
const quarter = d => `${d.slice(0, 4)}-${Math.ceil(+d.slice(5, 7) / 3)}`;                      // 2026-4 = अक्टूबर से दिसंबर 2026
const conf = async () => (await Shop.findOne({ key: 'ca' }).select('ca').lean())?.ca || {};
const out = c => ({ name: c.name || '', email: c.email || '', phone: c.phone || '', sent: (c.sent || []).slice(0, 40) });
const save = set => Shop.updateOne({ key: 'ca' }, { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`ca.${k}`, v])) }, { upsert: true });
/** भेजने का record: कब, किस तिमाही या साल का, क्या-क्या (l = काग़ज़ों के नाम). k: gst | itr */
async function mark(b, how, to) { const c = await conf(); await save({ sent: [{ q: String(b.q || '').slice(0, 10), how, to, n: Number(b.n) || 0, total: Number(b.total) || 0, nos: String(b.nos || '').replace(/[^\w ,/-]/g, '').slice(0, 1500), k: b.k === 'itr' || /^FY/.test(b.q || '') ? 'itr' : 'gst', l: (Array.isArray(b.l) ? b.l : []).slice(0, 60).map(x => String(x).replace(/[<>\u0000-\u001f]/g, ' ').slice(0, 90)), at: new Date().toISOString() }, ...(c.sent || [])].slice(0, 60) }); }

const LITE = 'invoiceNumber invoiceType invoiceDate customerName importedFrom isManualEntry needsNo totals.totalAmount totalAmount grandTotal amount total items.qty parts.qty';
router.get('/', wrap(async (_req, res) => {
  const [list, c, filed] = await Promise.all([Invoice.find({}).select(LITE).lean(), conf(), Filing.find({ kind: { $in: KINDS } }).select('q kind').lean()]), Q = new Map();
  const at = k => Q.get(k) || Q.set(k, { k, n: 0, total: 0, veh: 0 }).get(k); let noDate = 0;
  for (const i of list) {
    const d = K.ymd(i.invoiceDate), veh = K.typeOf(i) === 'vehicle'; if (!d) { if (!veh) noDate++; continue; }
    const q = at(quarter(d)); if (veh) q.veh++; else { q.n++; q.total += K.amountOf(i); }
  }
  res.json({ quarters: [...Q.values()].sort((a, b) => (a.k < b.k ? 1 : -1)), filed: filed.map(f => ({ q: f.q, kind: f.kind })), noDate, ...out(c) });
}));

/** 📥 तिमाही में ख़रीदे parts / accessories: एक सप्लायर, एक तारीख़, एक bill = एक पंक्ति */
async function buysOf(from, to) {
  const l = await StockEntry.find({ dir: 'in', undone: { $ne: true }, date: { $gte: from, $lte: to } }).select('date supplier sheet billNo kind qty taxable gst gstRate total').lean(), m = new Map();
  for (const e of l) { const k = [e.date, e.supplier, e.billNo, e.kind, e.gstRate || 0].join('|'), g = m.get(k) || { d: e.date, sup: e.supplier || e.sheet || '', bill: e.billNo || '', kind: e.kind, pct: e.gst > 0 ? e.gstRate || 0 : 0, n: 0, qty: 0, taxable: 0, gst: 0, total: 0 }; g.n++; g.qty += e.qty || 0; g.taxable += e.taxable || 0; g.gst += e.gst || 0; g.total += e.total || 0; m.set(k, g); }
  return [...m.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
}
/** 🧾 दुकान के ख़र्च. वेतन और घर का ख़र्च यहाँ से बाहर नहीं जाता */
async function costsOf(from, to) {
  const b = await require('../utils/costBook').get(), a = from.slice(0, 7), z = to.slice(0, 7), on = x => x.m >= a && x.m <= z;
  return [...b.rows.filter(x => on(x) && (x.k !== 'pay' || x.c === 'rent') && !['staff', 'home'].includes(x.c)).map(x => ({ d: x.d || x.m, n: x.n, a: x.a, k: x.k === 'gift' ? 'gift' : x.c === 'rent' ? 'rent' : 'other' })), ...b.app.filter(x => on(x) && !/घर|मकान|home|house|room/i.test(x.p || '')).map(x => ({ d: x.d || x.m, n: x.n, a: x.a, k: x.cat }))].sort((p, q) => (p.d < q.d ? -1 : 1));
}

router.get('/bills', wrap(async (req, res) => {
  const { from, to } = req.query; if (!isDay(from) || !isDay(to) || from > to) throw fail(400, 'तिमाही चुनें।');
  const every = await Invoice.find({}).select(LITE).lean(), all = every.filter(i => K.typeOf(i) === 'service').map(i => ({ id: i._id, no: String(i.invoiceNumber || ''), d: K.ymd(i.invoiceDate), junk: K.isJunkNo(i) || !String(i.invoiceNumber || '').trim(), n: i.customerName || '' }));
  const pick = all.filter(i => i.d && i.d >= from && i.d <= to), before = all.filter(i => i.d && i.d < from && !i.junk && /^\d+$/.test(i.no)).map(i => +i.no);
  if (pick.length > 1500) throw fail(400, 'एक बार में 1,500 से ज़्यादा bill नहीं।');
  const bills = await Invoice.find({ _id: { $in: pick.map(i => i.id) } }).lean();
  // ग्राहक का पता, रंग, इंजन नंबर: 10-10 करके, ताकि database पर एक साथ ज़ोर न पड़े
  for (let i = 0; i < bills.length; i += 10) await Promise.all(bills.slice(i, i + 10).map(async b => { b.party = await partyOf(b).catch(() => null); b.junk = K.isJunkNo(b) || !String(b.invoiceNumber || '').trim(); b.day = K.ymd(b.invoiceDate); }));
  // जिन parts का HSN 4, 6 या 8 अंक का नहीं (Excel में बिगड़ा), उनका सही HSN stock की सूची से
  const bad = new Set(); for (const b of bills) for (const it of K.itemsOf(b)) { const h = String(it.hsnCode || it.hsn || '').trim(); if (/^\d+$/.test(h) && ![4, 6, 8].includes(h.length) && it.partNo) bad.add(String(it.partNo).trim().toUpperCase()); }
  const hsn = {}; if (bad.size) for (const p of await Part.find({ $or: [{ partNo: { $in: [...bad] } }, { partNumber: { $in: [...bad] } }] }).select('partNo partNumber hsnCode').lean()) if (/^(\d{4}|\d{6}|\d{8})$/.test(String(p.hsnCode || '').trim())) hsn[String(p.partNo || p.partNumber).trim().toUpperCase()] = String(p.hsnCode).trim();
  const [buys, costs, voids, pb] = await Promise.all([buysOf(from, to).catch(() => []), costsOf(from, to).catch(() => []), Filing.find({ kind: 'void' }).select('name').lean(), require('../utils/purchaseBills').between(from, to).catch(() => [])]);      // 🆕 pb = जिनका पक्का बिल डाला है
  // nums: पूरे वित्तीय साल के नंबर (एक नंबर दो bill पर तो नहीं) · undated: जिन पर तारीख़ नहीं · veh: गाड़ी के bill की सिर्फ़ गिनती और जोड़, मालिक को चेतावनी के लिए
  const y0 = `${+from.slice(5, 7) >= 4 ? from.slice(0, 4) : +from.slice(0, 4) - 1}-04-01`, y1 = `${+y0.slice(0, 4) + 1}-03-31`, veh = every.filter(i => K.typeOf(i) === 'vehicle').filter(i => { const d = K.ymd(i.invoiceDate); return d && d >= from && d <= to; });
  res.json({
    buys, pb, costs, bills, hsn, lastNo: before.length ? Math.max(...before) : 0, voids: voids.map(v => ({ id: String(v._id), no: v.name })), veh: { n: veh.length, total: Math.round(veh.reduce((s, i) => s + K.amountOf(i), 0)) },
    nums: all.filter(i => i.d && i.d >= y0 && i.d <= y1 && !i.junk).map(i => ({ no: i.no, d: i.d, n: i.n })), undated: all.filter(i => !i.d).slice(0, 60).map(i => ({ no: i.no, n: i.n })),
  });
}));

router.put('/set', wrap(async (req, res) => {
  const b = req.body || {}, name = String(b.name || '').trim().slice(0, 60), email = String(b.email || '').trim().slice(0, 100), phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
  if (email && !mailOk(email)) throw fail(400, 'ईमेल सही नहीं लिखा।'); if (phone && !/^[6-9]\d{9}$/.test(phone)) throw fail(400, 'मोबाइल 10 अंकों का भरें।');
  await save({ name, email, phone }); res.json({ ok: true, ...out(await conf()) });
}));

const FILE = /^[\w .()-]{3,90}\.(pdf|xlsx|zip)$/i;
router.post('/mail', wrap(async (req, res) => {
  const b = req.body || {}, c = await conf(); if (!mailOk(c.email || '')) throw fail(400, 'पहले CA का ईमेल भरें।');      // पता हमेशा सेव किया हुआ ही, request से नहीं
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 6).filter(f => FILE.test(f?.name || '') && /^[A-Za-z0-9+/=]+$/.test(f?.content || '')); if (Array.isArray(b.ids) && b.ids.length) files.push(...await require('../utils/ownerFiles').attach(b.ids).catch(e => { throw fail(e.http || 500, e.http ? e.message : 'असली file नहीं जुड़ीं।'); }));      // 🆕 रखे हुए काग़ज़ सीधे सर्वर से जुड़ते हैं
  if (!files.length) throw fail(400, 'कोई file नहीं मिली।');
  if (files.reduce((t, f) => t + f.content.length, 0) > 14e6) throw fail(413, 'files ईमेल के लिए बड़ी हैं। WhatsApp से भेजें।');
  const e = s => String(s ?? '').replace(/[<>&]/g, x => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[x])), lines = String(b.text || '').slice(0, 2500).split('\n'), subject = String(b.subject || 'V P HONDA: GST Report').replace(/[\r\n]/g, ' ').slice(0, 140);
  await require('../utils/accounts').sendCustom({ to: c.email, name: c.name, subject, text: lines.join('\n'), html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${lines.map(l => (l.trim() ? `<div>${e(l)}</div>` : '<br>')).join('')}</div>`, attachment: files.map(f => ({ name: f.name, content: f.content })), timeout: 60000 })
    .catch(x => { throw fail(502, x.why || 'ईमेल नहीं गया।'); });
  await mark(b, 'mail', c.email); res.json({ ok: true, to: c.email, ...out(await conf()) });
}));
router.post('/sent', wrap(async (req, res) => { await mark(req.body || {}, req.body?.how === 'hand' ? 'hand' : 'share', ''); res.json({ ok: true, ...out(await conf()) }); }));

// ── बीच का नंबर जो रद्द हुआ था ──
router.post('/void', wrap(async (req, res) => {
  const no = String(req.body?.no || '').trim().replace(/^0+(?=\d)/, '').slice(0, 20); if (!/^\d{1,8}$/.test(no)) throw fail(400, 'bill नंबर सही भरें।');
  if ((await Invoice.find({}).select(LITE).lean()).some(i => K.typeOf(i) === 'service' && String(i.invoiceNumber || '').trim().replace(/^0+(?=\d)/, '') === no)) throw fail(400, `Bill ${no} ऐप में है, रद्द नहीं लिख सकते।`);
  await Filing.updateOne({ key: `void|${no}` }, { $set: { key: `void|${no}`, kind: 'void', q: '', name: no, data: {} } }, { upsert: true }); res.json({ ok: true });
}));
const drop = kinds => wrap(async (req, res) => { if (!/^[0-9a-f]{24}$/i.test(req.params.id)) throw fail(400, 'file नहीं मिली।'); await Filing.deleteOne({ _id: req.params.id, kind: { $in: kinds } }); await require('../utils/ownerFiles').dropOf(req.params.id).catch(e => console.error('[ca-report] असली file', e.message)); res.json({ ok: true }); });      // 🆕 उसकी असली file भी साथ जाए
router.delete('/void/:id', drop(['void']));

// ── 📘 साल का हिसाब (ITR) ──
const isY = y => /^20\d\d$/.test(String(y || ''));
router.get('/year', wrap(async (req, res) => { if (!isY(req.query.fy)) throw fail(400, 'साल चुनें।'); const fy = +req.query.fy, [book, docs, own] = await Promise.all([require('../utils/yearBook').build(fy, { buysOf, costsOf }), Filing.find({ q: `FY${fy}` }).sort({ updatedAt: -1 }).lean(), (async () => require('../utils/ownerBook').forYear(fy))().catch(e => { console.error('[ca-report] लोन, पेंशन', e.message); return null; })]), man = docs.find(d => d.kind === 'itr'), PB = require('../utils/purchaseBills'); await PB.stamp(book.costs || [], `${fy}-04-01`, `${fy + 1}-03-31`).catch(() => {}); const pb = await PB.between(`${fy}-04-01`, `${fy + 1}-03-31`).catch(() => []); res.json({ ...book, pb, own, docs: docs.filter(d => d.kind !== 'itr').map(show), man: man?.data || {} }); }));
router.put('/year', wrap(async (req, res) => {
  const b = req.body || {}; if (!isY(b.fy)) throw fail(400, 'साल चुनें।'); const key = `FY${b.fy}|itr|`, old = (await Filing.findOne({ key }).lean())?.data || {}, set = {};
  for (const [k, v] of Object.entries(b.set || {}).slice(0, 40)) if (/^\w{1,20}$/.test(k)) set[k] = v === '' || v === null ? null : typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, 600).filter(([a]) => /^\w{1,30}$/.test(a)).map(([a, x]) => [a, typeof x === 'string' ? x.slice(0, 12) : !!x])) : typeof v === 'number' && Number.isFinite(v) ? v : String(v).slice(0, 300);
  const data = Object.fromEntries(Object.entries({ ...old, ...set }).filter(([, v]) => v !== null)); await Filing.updateOne({ key }, { $set: { key, q: `FY${b.fy}`, kind: 'itr', fp: '', name: '', data } }, { upsert: true }); res.json({ ok: true, man: data });
}));

// ── 🔍 CA ने क्या भरा ───────────────────────────────────────────────────────────
const isQ = q => /^(20\d\d-[1-4]|FY20\d\d)$/.test(String(q || '')), KINDS = ['r1', 'r3b', 'r2b', 'reg', 'other', 'bank', 'oyear', 'ret', 'chal'], show = f => ({ id: String(f._id), q: f.q, kind: f.kind, fp: f.fp, name: f.name, at: f.updatedAt, data: f.data });
router.get('/filed', wrap(async (req, res) => { if (!isQ(req.query.q)) throw fail(400, 'तिमाही चुनें।'); res.json((await Filing.find({ q: req.query.q, kind: { $in: KINDS } }).sort({ updatedAt: -1 }).lean()).map(show)); }));
router.post('/filed', wrap(async (req, res) => {
  const b = req.body || {}, fp = String(b.fp || '').replace(/\D/g, '').slice(0, b.kind === 'bank' ? 8 : 6); if (!isQ(b.q) || !KINDS.includes(b.kind) || !b.data || typeof b.data !== 'object' || Array.isArray(b.data)) throw fail(400, 'file का हिसाब अधूरा है।');
  if (JSON.stringify(b.data).length > 900000) throw fail(413, 'इस file में बहुत ज़्यादा पंक्तियाँ हैं।');
  // पहले चाबी में सिर्फ़ महीना (6 अंक) था, और कुछ PDF ग़लत पढ़ी गई थीं. वही file दोबारा आए तो पुरानी copy हटाओ, हिसाब दो बार न गिने
  if (b.kind === 'bank' && fp.length === 8) for (const x of await Filing.find({ kind: 'bank' }).select('q fp name data.from data.to').lean()) if (String(x.fp || '').length <= 6 && ((b.name && x.name === String(b.name).slice(0, 120)) || (x.q === b.q && x.fp === fp.slice(0, 6) && String(x.data?.from) <= String(b.data.to || '') && String(x.data?.to) >= String(b.data.from || '')))) { await Filing.deleteOne({ _id: x._id }); await require('../utils/ownerFiles').dropOf(x._id).catch(() => {}); }
  const key = [b.q, b.kind, fp].join('|'); await Filing.updateOne({ key }, { $set: { key, q: b.q, kind: b.kind, fp, name: String(b.name || '').slice(0, 120), data: b.data } }, { upsert: true });
  res.json(show(await Filing.findOne({ key }).lean()));
}));
router.delete('/filed/:id', drop(KINDS));

module.exports = router;
