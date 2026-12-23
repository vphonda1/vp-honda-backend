const router = require('express').Router();
const mongoose = require('mongoose');
const { isStaff } = require('../utils/apiLock');
const { mergeList } = require('../utils/listSync');

const oldBikeSchema = new mongoose.Schema({
  exchangeCustName: String, exchangeFathName: String,
  exchangeCustMob: String, exchangeCustAadhar: String,
  exchangeCustAddress: String, exchangeDate: String,
  regOwnerName: String, regFatherName: String, regOwnerMob: String,
  veh: String, mdl: String, regNo: String,
  engineNo: String, chassisNo: String, color: String, year: String,
  psPrice: Number, exchangeNotes: String,
  status: { type: String, default: 'Available' },
  buyerName: String, buyerFather: String, buyerMob: String,
  buyerAadhar: String, buyerAddress: String,
  slPrice: Number, sellDate: String, sellNotes: String,
  custName: String, custMob: String,
}, { timestamps: true, strict: false, id: false });      // 🆕 id:false — पेज अपना id भेजता है

const OldBike = mongoose.models.OldBike || mongoose.model('OldBike', oldBikeSchema);

router.get('/', async (req, res) => {
  try { res.json(await OldBike.find().sort({ createdAt: -1 })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/sync', async (req, res) => {
  try {
    const bikes = req.body.bikes || req.body;
    if (!Array.isArray(bikes)) return res.status(400).json({ error: 'Array required' });
    // 🆕 पेज से: स्टाफ़ सिर्फ़ जोड़ता है; मालिक की बदली हुई बदलती है, gone वाली हटती है. Excel import (gone नहीं) → पूरी सूची, पहले जैसा
    const staff = isStaff(req);
    if (staff || Array.isArray(req.body.gone)) {
      const out = await mergeList(OldBike, bikes, { staff, gone: req.body.gone, likeOf: b => { const n = String(b.exchangeCustName || b.custName || '').trim(); return n && (b.regNo || b.chassisNo || b.veh) ? [n, b.exchangeCustMob || b.custMob || '', b.regNo || b.chassisNo || b.veh].join('|').toUpperCase() : ''; } });
      return res.json({ success: true, count: await OldBike.countDocuments({}), ...out });
    }
    await OldBike.deleteMany({});
    if (bikes.length > 0) await OldBike.insertMany(bikes);
    res.json({ success: true, count: bikes.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', async (req, res) => {
  try { res.status(201).json(await OldBike.create(req.body)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try { await OldBike.findByIdAndDelete(req.params.id); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;