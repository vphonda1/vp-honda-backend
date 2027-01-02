// routes/attendance.js
const express = require('express');
const router = express.Router();
const Attendance = require('../models/Attendance');
const ShopSettings = require('../models/ShopSettings');

// Haversine distance calculation (meters)
function calcDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000; // earth radius in meters
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat/2) ** 2 +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng/2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

// ⏰ भारत का समय (IST) — Render server UTC पर चलता है, इसलिए new Date().getHours() 5:30 घंटे पीछे देता था
const IST_OFFSET = 330 * 60000;
function istNow() {
  const d = new Date(Date.now() + IST_OFFSET);                      // UTC getters = IST
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19), h: d.getUTCHours(), m: d.getUTCMinutes() };
}
// 📏 कम से कम 100 मीटर का दायरा (GPS अक्सर 30–60 मीटर तक भटकता है)
const MIN_RADIUS = 100;
const radiusOf = (shop) => Math.max(Number(shop && shop.allowedRadius) || 0, MIN_RADIUS);
// 📡 GPS की ग़लती की छूट: फ़ोन बताता है "±X मीटर" — उतनी (अधिकतम 50m) छूट दूरी में देते हैं.
//    फ़ोन की location बहुत मोटी हो (±150m से ज़्यादा) तो मना नहीं, "दोबारा कोशिश" कहते हैं.
const MAX_SLACK = 50, BAD_ACC = 150;
function gpsCheck(lat, lng, accuracy, shop) {
  const distance = calcDistance(lat, lng, shop.shopLat, shop.shopLng);
  const acc = Math.round(Number(accuracy) || 0);
  const radius = radiusOf(shop);
  const slack = Math.min(acc, MAX_SLACK);
  const ok = distance - slack <= radius;
  return { distance, acc, radius, ok, weak: !ok && acc > BAD_ACC };
}
const isLateAt = (h, m, shop) => {
  const [lh, lm] = String((shop && shop.lateAfter) || '09:30').split(':').map(Number);
  return h > lh || (h === lh && m > (lm || 0));
};

// 🔧 पुरानी GPS check-in (UTC में लिखी) को एक बार IST में बदलो — tz:'IST' लगते ही दोबारा नहीं छूती
let istFixRunning = null;
async function fixOldUtcTimes() {
  if (istFixRunning) return istFixRunning;
  istFixRunning = (async () => {
    const shop = await ShopSettings.findOne({ key: 'main' }).lean();
    const old = await Attendance.find({ checkInValid: true, tz: { $ne: 'IST' } }).lean();
    const add = (t) => {                                            // 'HH:MM:SS' + 5:30 → [नया समय, अगला दिन?]
      const [h, m, sec] = String(t).split(':').map(Number);
      let mins = h * 60 + m + 330;
      const next = mins >= 1440; mins %= 1440;
      return [`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:${String(sec || 0).padStart(2, '0')}`, next];
    };
    for (const a of old) {
      const upd = { tz: 'IST' };
      if (a.checkInTime && /^\d{1,2}:\d{2}/.test(a.checkInTime)) {
        const [t, next] = add(a.checkInTime);
        upd.checkInTime = t;
        const [h, m] = t.split(':').map(Number);
        upd.isLate = isLateAt(h, m, shop);
        if (next) {                                                 // रात 6:30 के बाद की UTC तारीख़ = भारत में अगला दिन
          const d = new Date(a.date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
          const nd = d.toISOString().slice(0, 10);
          if (!(await Attendance.findOne({ staffId: a.staffId, date: nd }).lean())) upd.date = nd;
        }
      }
      if (a.checkOutTime && a.checkOutValid && /^\d{1,2}:\d{2}/.test(a.checkOutTime)) upd.checkOutTime = add(a.checkOutTime)[0];
      await Attendance.updateOne({ _id: a._id }, { $set: upd });
    }
    if (old.length) console.log(`⏰ attendance: ${old.length} पुरानी entries UTC → IST`);
  })().catch(e => { console.error('IST fix:', e.message); istFixRunning = null; });
  return istFixRunning;
}

// GET all attendance (with filters)
router.get('/', async (req, res) => {
  try {
    const { staffId, date, fromDate, toDate, month, year } = req.query;
    const query = {};
    if (staffId) query.staffId = staffId;
    if (date) query.date = date;
    if (fromDate && toDate) query.date = { $gte: fromDate, $lte: toDate };
    if (month && year) {
      const mm = String(month).padStart(2,'0');
      query.date = { $regex: `^${year}-${mm}` };
    }
    await fixOldUtcTimes();
    const records = await Attendance.find(query).sort({ date: -1 });
    res.json(records);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET today's attendance for a staff
router.get('/today/:staffId', async (req, res) => {
  try {
    const today = istNow().date;
    const att = await Attendance.findOne({ staffId: req.params.staffId, date: today });
    res.json(att || null);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST check-in (with GPS verification)
router.post('/check-in', async (req, res) => {
  try {
    const { staffId, staffName, lat, lng } = req.body;
    if (!staffId) return res.status(400).json({ error: 'staffId required' });
    if (lat == null || lng == null) return res.status(400).json({ error: 'GPS location required. Enable location services.' });

    // 🆕 🔒 कल का काम नहीं भरा → पहले वह (मालिक लगाए तो नहीं रोकते). जाँच में गड़बड़ी हो तो हाज़िरी न रुके
    if (req.auth?.role !== 'admin') {
      const S = require('../utils/staffScore'), gate = await S.gate(staffId).catch(e => { console.error('[gate]', e.message); return null; });
      if (gate) { S.tellOwner(String(staffId), staffName || '', gate).catch(() => {}); return res.status(423).json({ error: S.gateText(gate), need: 'report', gate }); }
    }

    // Get shop settings
    const shop = await ShopSettings.findOne({ key: 'main' }) || { shopLat: null, shopLng: null, allowedRadius: 100 };
    if (!shop.shopLat || !shop.shopLng) {
      return res.status(400).json({ error: 'Shop location not set. Admin को पहले shop GPS set करना होगा।' });
    }

    const g = gpsCheck(lat, lng, req.body.accuracy, shop);
    const { distance, radius } = g;
    if (!g.ok) {
      return res.status(g.weak ? 422 : 403).json({
        error: g.weak
          ? `📡 GPS कमज़ोर है (±${g.acc}m) — दरवाज़े/खुली जगह पर आकर 10 सेकंड बाद दोबारा दबाएँ। फ़ोन में "Precise / सटीक location" चालू रखें।`
          : `❌ आप showroom से ${distance}m दूर हैं (GPS ±${g.acc}m)। Check-in शोरूम के ${radius}m के अंदर होती है।`,
        distance, accuracy: g.acc, allowedRadius: radius, weak: g.weak,
      });
    }

    // Check if already checked-in today (भारत की तारीख़)
    const ist = istNow();
    const today = ist.date;
    const existing = await Attendance.findOne({ staffId, date: today });
    if (existing?.checkInTime) {
      return res.status(400).json({ error: 'आज की check-in पहले से हो चुकी है' });
    }

    // Create/update check-in
    const time = ist.time;                         // HH:MM:SS — भारत का समय
    const isLate = isLateAt(ist.h, ist.m, shop);

    const data = {
      staffId, staffName: staffName || '', date: today, tz: 'IST',
      checkInTime: time, status: 'Present', isLate,
      checkInLat: lat, checkInLng: lng, checkInDistance: distance, checkInAccuracy: g.acc, checkInValid: true,
    };

    let result;
    if (existing) {
      result = await Attendance.findByIdAndUpdate(existing._id, data, { new: true });
    } else {
      result = await Attendance.create(data);
    }

    res.json({
      success: true,
      attendance: result,
      message: `✅ Check-in सफल! समय: ${time}${isLate ? ' ⚠️ (लेट)' : ''}`,
      distance,
      accuracy: g.acc,
      isLate,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST check-out (with GPS verification)
router.post('/check-out', async (req, res) => {
  try {
    const { staffId, lat, lng } = req.body;
    if (!staffId) return res.status(400).json({ error: 'staffId required' });
    if (lat == null || lng == null) return res.status(400).json({ error: 'GPS location required' });

    await fixOldUtcTimes();
    const ist = istNow();
    const today = ist.date;
    const existing = await Attendance.findOne({ staffId, date: today });
    if (!existing?.checkInTime) return res.status(400).json({ error: 'पहले Check-in करें' });
    if (existing.checkOutTime) return res.status(400).json({ error: 'Check-out पहले से हो चुकी है' });

    const shop = await ShopSettings.findOne({ key: 'main' }) || { shopLat: null, shopLng: null, allowedRadius: 100 };
    const g = shop.shopLat ? gpsCheck(lat, lng, req.body.accuracy, shop) : { distance: 0, acc: 0, radius: radiusOf(shop), ok: true };
    const { distance, radius } = g;
    if (!g.ok) {
      return res.status(g.weak ? 422 : 403).json({
        error: g.weak
          ? `📡 GPS कमज़ोर है (±${g.acc}m) — खुली जगह पर आकर दोबारा दबाएँ।`
          : `❌ Check-out भी showroom से होगी। आप ${distance}m दूर हैं (${radius}m तक चलेगा)।`,
        distance, accuracy: g.acc, allowedRadius: radius, weak: g.weak,
      });
    }

    const time = ist.time;

    // Calculate hours worked
    const [ih, im, is] = existing.checkInTime.split(':').map(Number);
    const inMinutes = ih * 60 + im;
    const outMinutes = ist.h * 60 + ist.m;
    const hoursWorked = ((outMinutes - inMinutes) / 60).toFixed(2);

    const result = await Attendance.findByIdAndUpdate(existing._id, {
      checkOutTime: time,
      checkOutLat: lat, checkOutLng: lng,
      checkOutDistance: distance, checkOutAccuracy: g.acc, checkOutValid: true,
      hoursWorked: parseFloat(hoursWorked),
    }, { new: true });

    res.json({
      success: true,
      attendance: result,
      message: `✅ Check-out सफल! समय: ${time} • काम: ${hoursWorked} घंटे`,
      hoursWorked,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Shop Settings ───────────────────────────────────────────────────────
// IMPORTANT: These must come BEFORE /:id routes to avoid collision
router.get('/shop/settings', async (req, res) => {
  try {
    let shop = await ShopSettings.findOne({ key: 'main' });
    if (!shop) shop = await ShopSettings.create({ key: 'main' });
    // 📏 दायरा कम से कम 100 मीटर (पुराना 50 सेव हो तो एक बार ठीक)
    if (!(Number(shop.allowedRadius) >= MIN_RADIUS)) { await ShopSettings.updateOne({ key: 'main' }, { $set: { allowedRadius: MIN_RADIUS } }); shop.allowedRadius = MIN_RADIUS; }
    res.json(shop);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/shop/settings', async (req, res) => {
  try {
    const shop = await ShopSettings.findOneAndUpdate(
      { key: 'main' },
      { ...req.body, key: 'main', ...(req.body.allowedRadius != null ? { allowedRadius: Math.max(Number(req.body.allowedRadius) || 0, MIN_RADIUS) } : {}) },
      { new: true, upsert: true }
    );
    res.json(shop);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// PARAMETERIZED ROUTES — must come LAST so specific paths match first
// ═══════════════════════════════════════════════════════════════════════════
// PUT manual attendance adjustment (admin only)
router.put('/:id', async (req, res) => {
  try {
    const att = await Attendance.findByIdAndUpdate(req.params.id, req.body, { new: true });
    res.json(att);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE attendance record
router.delete('/:id', async (req, res) => {
  try {
    await Attendance.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;