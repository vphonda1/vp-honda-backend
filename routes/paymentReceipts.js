// ════════════════════════════════════════════════════════════════════════════
// routes/paymentReceipts.js — 🧾 पैसे की रसीद        server.js: app.use('/api/payment-receipts', …)
// ════════════════════════════════════════════════════════════════════════════
// 🆕 नंबर अब सर्वर देता है. पहले हर फ़ोन अपनी गिनती से देता था — दो फ़ोन पर एक ही नंबर बनता और दूसरी रसीद सेव नहीं होती थी.
// 🆕 रसीद जिस बाक़ी के लिए कटी, वह उसी समय खाते में जमा होती है (link:true). पहले "Bank Transfer" वाली रसीद खाते में चढ़ती ही नहीं थी.
//    रसीद हटाओ → खाते की वही entry भी हटती है.
// 🆕 पहले से जमा पैसे की रसीद: { trackerId, entryId } → पैसा दोबारा नहीं जुड़ता, उसी entry की रसीद बनती है.
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const mongoose = require('mongoose');
const PR       = require('../models/PaymentReceipt');
const { addPayment, removePayment } = require('./paymentTracker');
const { serial } = require('../utils/partStock');

const txt = (v, n) => String(v ?? '').trim().slice(0, n), num = v => Math.round((Number(String(v ?? '').replace(/[,₹\s]/g, '')) || 0) * 100) / 100, isDay = s => /^\d{4}-\d{2}-\d{2}/.test(String(s || ''));
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), fail = (http, m) => Object.assign(new Error(m), { http });
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body || {}); } catch (e) { if (!e.http) console.error('[receipts]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।' }); } };
const SD = () => mongoose.models.ServiceData;
const totalOf = t => (t.type === 'emi' ? num(t.emiAmount) * num(t.totalEmis) : num(t.pendingAmount)), left = (t, n) => Math.max(0, num(totalOf(t) - (t.entries || []).slice(0, n).reduce((s, e) => s + num(e.amount), 0)));
const istDay = d => { const t = new Date(d); return Number.isNaN(+t) ? '' : new Date(+t + 330 * 60000).toISOString().slice(0, 10); }, ten = p => String(p || '').match(/\d{10}/)?.[0] || '';
const MODE = { cash: 'cash', upi: 'upi', cheque: 'cheque', neft: 'neft', 'bank-transfer': 'neft', bank: 'neft' };

async function nextNo() {
  const y = today().slice(0, 4), l = await PR.find({ receiptNumber: new RegExp(`^VPH/REC/${y}/`) }).select('receiptNumber').lean();
  return `VPH/REC/${y}/${String(l.reduce((m, r) => Math.max(m, Number(String(r.receiptNumber).split('/').pop()) || 0), 0) + 1).padStart(4, '0')}`;
}

router.get('/', wrap(async (req, res) => {
  const q = {}; if (req.query.customerId) q.customerId = String(req.query.customerId); if (req.query.paymentType) q.paymentType = String(req.query.paymentType);
  res.json(await PR.find(q).sort({ receiptDate: -1 }).lean());
}));
router.get('/:id', wrap(async (req, res) => {
  const d = mongoose.isValidObjectId(req.params.id) ? await PR.findById(req.params.id).lean() : null; if (!d) throw fail(404, 'यह रसीद नहीं मिली।');
  res.json(d);
}));

/** 🧾 जमा हो चुकी entry की रसीद. इसी पैसे की रसीद पहले अलग से कट चुकी हो तो वही जोड़ दी जाती है */
async function fromEntry(req, b) {
  const PT = require('../models/PaymentTracker'), had = await PR.findOne({ trackerId: String(b.trackerId), entryId: String(b.entryId) }).lean(); if (had) return { ...had, again: true };
  const t = mongoose.isValidObjectId(String(b.trackerId)) ? await PT.findById(b.trackerId) : null, i = t ? t.entries.findIndex(e => String(e._id) === String(b.entryId)) : -1; if (i < 0) throw fail(404, 'यह जमा entry नहीं मिली। पेज दोबारा खोलें।');
  const e = t.entries[i], day = istDay(e.date) || today(), amount = num(e.amount), ph = ten(t.customerPhone), bal = left(t, i + 1);
  const twin = (await PR.find({ amount }).lean()).find(r => !r.entryId && !r.sdKey && istDay(r.receiptDate) === day && (String(r.trackerId || '') === String(t._id) || (ph && ten(r.customerPhone) === ph)));
  if (twin) { await PR.updateOne({ _id: twin._id }, { $set: { trackerId: String(t._id), entryId: String(e._id), balance: bal } }); return { ...twin, trackerId: String(t._id), entryId: String(e._id), balance: bal, again: true }; }
  const no = await nextNo(), note = String(e.note || '').replace(/^रिमाइंडर पेज से$/, ''), emi = t.type === 'emi';
  const made = await PR.create({ receiptNumber: no, receiptDate: day, customerId: t.source === 'service-form' ? '' : String(t.customerId || ''), customerName: t.customerName || '—', customerPhone: t.customerPhone || '', vehicleModel: t.vehicleModel || '', regNo: t.regNo || '', paymentType: emi ? 'emi' : /down/i.test(`${t.notes || ''} ${note}`) ? 'downpayment' : 'other', amount, paymentMethod: e.mode || 'cash', notes: txt(note, 200), trackerId: String(t._id), entryId: String(e._id), balance: bal, financer: emi ? t.financer || '' : '', by: txt(e.receivedBy || req.auth?.name || '', 60) });
  e.note = `रसीद ${no}${note ? ` · ${note}` : ''}`; await t.save(); return made.toObject ? made.toObject() : made;
}

router.post('/', wrap(async (req, res, b) => {
  if (b.trackerId && b.entryId && !b.link) { const r = await serial(() => fromEntry(req, b)); return res.status(r.again ? 200 : 201).json(r); }
  const amount = num(b.amount), name = txt(b.customerName, 80);
  if (!name) throw fail(400, 'ग्राहक का नाम भरें।');
  if (!(amount > 0)) throw fail(400, 'कितना पैसा मिला, भरें।');
  const out = await serial(async () => {
    const day = isDay(b.receiptDate) ? String(b.receiptDate).slice(0, 10) : today(), by = txt(req.auth?.name || (req.auth?.role === 'admin' ? 'मालिक' : ''), 60);
    // दो बार दब गया → वही रसीद लौटाओ
    if (b.formId) { const had = await PR.findOne({ formId: txt(b.formId, 40) }).lean(); if (had) return { ...had, again: true }; }
    const { _id, __v, receiptNumber, link, ...rest } = b, doc = { ...rest, customerName: name, customerPhone: txt(b.customerPhone, 40), amount, paymentMethod: txt(b.paymentMethod, 20) || 'cash', paymentType: ['emi', 'downpayment', 'other'].includes(b.paymentType) ? b.paymentType : 'other', notes: txt(b.notes, 200), receiptDate: day, by, receiptNumber: await nextNo() };
    if (link && b.trackerId) {
      const r = await addPayment(b.trackerId, { amount, date: day, mode: MODE[doc.paymentMethod] || 'other', note: `रसीद ${doc.receiptNumber}${doc.notes ? ` · ${doc.notes}` : ''}`, receivedBy: by });
      if (!r) throw fail(404, 'यह बाक़ी खाता अब नहीं मिला। पेज दोबारा खोलें।');
      doc.entryId = r.entryId; doc.balance = left(r.doc, r.doc.entries.length);
    } else if (link && b.sdKey && SD()) {
      const s = await SD().findOne({ regNo: String(b.sdKey) }).lean(), rest = Math.max(0, num(s?.pendingAmount) - amount); if (!s) throw fail(404, 'यह बाक़ी अब नहीं मिला। पेज दोबारा खोलें।');
      await SD().findOneAndUpdate({ regNo: s.regNo }, { $set: { pendingAmount: rest, paymentReceivedDate: rest ? '' : day } }); doc.sdKey = s.regNo; doc.balance = rest;
    }
    const made = await PR.create(doc); return made.toObject ? made.toObject() : made;
  });
  res.status(out.again ? 200 : 201).json(out);
}));

router.delete('/:id', wrap(async (req, res) => {
  const d = mongoose.isValidObjectId(req.params.id) ? await PR.findById(req.params.id).lean() : null; if (!d) return res.json({ ok: true });
  await serial(async () => {
    if (d.trackerId && d.entryId) await removePayment(d.trackerId, d.entryId);
    else if (d.sdKey && SD()) { const s = await SD().findOne({ regNo: d.sdKey }).lean(); if (s) await SD().findOneAndUpdate({ regNo: d.sdKey }, { $set: { pendingAmount: num(s.pendingAmount) + num(d.amount), paymentReceivedDate: '' } }); }
    await PR.deleteOne({ _id: d._id });
  });
  return res.json({ ok: true, back: !!(d.entryId || d.sdKey) });
}));
module.exports = router;
