// ════════════════════════════════════════════════════════════════════════════
// routes/expenses.js — 🆕 🧾 महीने के ख़र्च: बिजली बिल, मेंटेनेंस, पानी…  (सिर्फ़ मालिक — utils/apiLock.js)
// server.js में:  app.use('/api/expenses', require('./routes/expenses'));
// किराया यहाँ नहीं — वह सैलरी खाते (/api/salaries) में ही रहता है, दो जगह नहीं गिनता.
// ════════════════════════════════════════════════════════════════════════════
const router  = require('express').Router();
const Expense = require('../models/Expense');

const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const isMonth = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
const t = (v, n) => String(v || '').trim().slice(0, n);

function clean(b, old = {}) {
  const out = {
    category: b.category ?? old.category, label: t(b.label ?? old.label, 40), place: t(b.place ?? old.place, 80),
    amount: Math.round(Number(b.amount ?? old.amount) * 100) / 100, date: String(b.date ?? old.date ?? ''),
    mode: ['CASH', 'UPI', 'BANK'].includes(b.mode ?? old.mode) ? (b.mode ?? old.mode) : 'CASH', billNo: t(b.billNo ?? old.billNo, 40), notes: t(b.notes ?? old.notes, 200),
  };
  out.month = String(b.month ?? old.month ?? out.date.slice(0, 7));
  if (!Expense.CATS.includes(out.category)) return { err: 'किस चीज़ का ख़र्च है, चुनें।' };
  if (!(out.amount > 0)) return { err: 'रक़म भरें।' };
  if (!isDay(out.date)) return { err: 'तारीख़ सही भरें।' };
  if (!isMonth(out.month)) return { err: 'किस महीने का ख़र्च है, चुनें।' };
  return { out };
}

// GET /?from=YYYY-MM&to=YYYY-MM  (ख़ाली = सब)
router.get('/', async (req, res) => {
  try {
    const q = { cancelled: { $ne: true } };
    if (isMonth(req.query.from)) q.month = { $gte: req.query.from };
    if (isMonth(req.query.to)) q.month = { ...(q.month || {}), $lte: req.query.to };
    res.json(await Expense.find(q).select('-createdAt -updatedAt -__v -cancelled').sort({ date: -1 }).lean());
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/', async (req, res) => {
  try {
    const { err, out } = clean(req.body || {});
    if (err) return res.status(400).json({ error: err });
    res.status(201).json(await Expense.create(out));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/:id', async (req, res) => {
  try {
    const old = await Expense.findById(req.params.id).lean();
    if (!old) return res.status(404).json({ error: 'यह entry नहीं मिली।' });
    const { err, out } = clean(req.body || {}, old);
    if (err) return res.status(400).json({ error: err });
    res.json(await Expense.findByIdAndUpdate(req.params.id, { $set: out }, { new: true }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/:id', async (req, res) => {
  try {
    const d = await Expense.findByIdAndUpdate(req.params.id, { $set: { cancelled: true } }, { new: true });
    if (!d) return res.status(404).json({ error: 'यह entry नहीं मिली।' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
