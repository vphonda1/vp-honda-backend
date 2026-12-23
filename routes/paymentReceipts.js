// ════════════════════════════════════════════════════════════════════════════
// routes/paymentReceipts.js — 🧾 पैसे की रसीद        server.js: app.use('/api/payment-receipts', …)
// ════════════════════════════════════════════════════════════════════════════
// 🆕 नंबर अब सर्वर देता है. पहले हर फ़ोन अपनी गिनती से देता था — दो फ़ोन पर एक ही नंबर बनता और दूसरी रसीद सेव नहीं होती थी.
// 🆕 रसीद जिस बाक़ी के लिए कटी, वह उसी समय खाते में जमा होती है (link:true). पहले "Bank Transfer" वाली रसीद खाते में चढ़ती ही नहीं थी.
//    रसीद हटाओ → खाते की वही entry भी हटती है.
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

router.post('/', wrap(async (req, res, b) => {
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
      doc.entryId = r.entryId;
    } else if (link && b.sdKey && SD()) {
      const s = await SD().findOne({ regNo: String(b.sdKey) }).lean(), left = Math.max(0, num(s?.pendingAmount) - amount); if (!s) throw fail(404, 'यह बाक़ी अब नहीं मिला। पेज दोबारा खोलें।');
      await SD().findOneAndUpdate({ regNo: s.regNo }, { $set: { pendingAmount: left, paymentReceivedDate: left ? '' : day } }); doc.sdKey = s.regNo;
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
