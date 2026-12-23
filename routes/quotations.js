const router = require('express').Router();
const mongoose = require('mongoose');
const { isStaff } = require('../utils/apiLock');
const { mergeList } = require('../utils/listSync');

const quotationSchema = new mongoose.Schema({
  quotationNo: String,
  customerName: String,
  fatherName: String,
  phone: String,
  address: String,
  vehicleModel: String,
  variant: String,
  color: String,
  status: { type: String, default: 'Hot' },
  followUpDate: String,
  notes: String,
  items: [{ name: String, amount: Number }],
  totalAmount: Number,
  discount: Number,
  finalAmount: Number,
  salesmanName: String,
  salesmanPhone: String,
  createdBy: String,
  createdAt: String,
  updatedAt: String,
}, { timestamps: true, strict: false, id: false });      // 🆕 id:false — पेज अपना id भेजता है; mongoose उसे चुपचाप गिरा देता था

const Quotation = mongoose.models.Quotation || mongoose.model('Quotation', quotationSchema);

router.get('/', async (req, res) => {
  try { res.json(await Quotation.find().sort({ createdAt: -1 })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', async (req, res) => {
  try { res.status(201).json(await Quotation.create(req.body)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.put('/:id', async (req, res) => {
  try {
    const q = await Quotation.findOneAndUpdate(
      { $or: [{ _id: req.params.id }, { quotationNo: req.params.id }] },
      req.body, { new: true }
    );
    res.json(q || { error: 'Not found' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try {
    await Quotation.findOneAndDelete(
      { $or: [{ _id: req.params.id }, { quotationNo: req.params.id }] }
    );
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/sync', async (req, res) => {
  try {
    const list = req.body.quotations || req.body;
    if (!Array.isArray(list)) return res.status(400).json({ error: 'Array required' });
    // 🆕 स्टाफ़: नई जुड़ेगी, पुरानी में सिर्फ़ follow-up की तारीख़. मालिक: बदली हुई बदलेगी, gone वाली हटेगी
    const staff = isStaff(req);
    if (staff || Array.isArray(req.body.gone)) {
      const out = await mergeList(Quotation, list, { staff, gone: req.body.gone, likeOf: q => (q.quotationNo ? [q.quotationNo, q.customerName, q.mobile || q.phone].join('|').toUpperCase() : ''),
        extra: (o, r) => { const have = Array.isArray(o.followUpDates) ? o.followUpDates : [], add = (Array.isArray(r.followUpDates) ? r.followUpDates : []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !have.includes(d)); return add.length ? { followUpDates: [...have, ...add].sort() } : null; } });
      return res.json({ success: true, count: await Quotation.countDocuments({}), ...out });
    }
    await Quotation.deleteMany({});
    if (list.length > 0) await Quotation.insertMany(list);
    res.json({ success: true, count: list.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;