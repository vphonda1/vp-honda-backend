const router = require('express').Router();
const { cool } = require('../utils/billImport');        // 🆕 ग्राहक बदले → bill import की याद रखी सूची ताज़ा हो
router.use((req, res, next) => { if (req.method !== 'GET') cool(); next(); });
const Customer = require('../models/Customer');
// 🔗 🏍️ गाड़ी स्टॉक — ग्राहक जुड़ते/बदलते ही बिकी गाड़ी स्टॉक से हटे (जवाब रुके बिना)
const { syncSoon: stockSyncSoon } = require('./vehicleStock');
const S = require('../utils/saleSync');                 // 🆕 Excel और ऐप की बिक्री एक record में
const { withCodes } = S;
const { isStaff } = require('../utils/apiLock');        // 🆕 👑 पुराना record स्टाफ़ नहीं बदलता — सिर्फ़ ख़ाली खाने भरते हैं
const { keep } = require('../utils/reminderData');      // 🆕 ⚡ सूची याद; कुछ भी सेव होते ही ताज़ा
const HIDE = S.LIST_HIDE.map(f => `-${f}`).join(' ');    // सूची हल्की; दाम का अंदरूनी हिसाब स्टाफ़ के फ़ोन पर नहीं

router.get('/', async (req, res) => {
  try {
    res.json(await keep('customers', async () => (await Customer.find().select(HIDE).sort({ createdAt: -1 })).map(c => (c.toJSON ? c.toJSON() : c))));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { customerName, phone, name } = req.body;
    const cName = customerName || name || '';
    const cPhone = phone || '';
    if (cName && cPhone) {
      const existing = await Customer.findOne({ 
        $or: [
          { customerName: cName, phone: cPhone },
          { name: cName, phone: cPhone },
        ]
      });
      if (existing) {
        const { _id, __v, ...b } = req.body;
        Object.assign(existing, isStaff(req) ? Object.fromEntries(Object.entries(b).filter(([k]) => [undefined, null, '', 0].includes(existing[k]))) : b);
        await existing.save();
        stockSyncSoon();
        return res.json(existing);
      }
    }
    const customer = await Customer.create(withCodes([{ source: 'app', inExcel: false, appFields: S.FIELDS.filter(f => req.body[f] !== undefined && !S.blank(f, req.body[f])), ...req.body }])[0]);
    stockSyncSoon();
    res.status(201).json(customer);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// 🛡️ /sync — 🆕 अब मिटाकर नहीं, मिलाकर (नियम: utils/saleSync.js)
//    source:'excel' (इंपोर्ट केंद्र) → पूरी cost_detl: जो Excel में है वही चलेगा, ऐप से भरी बिक्री
//        और Excel में ख़ाली खाने बने रहेंगे, जो Excel से हट गए वे हटेंगे. पहले backup (आख़िरी 8).
//        सूची पुरानी से आधी से छोटी हो तो force:true के बिना रुकता है.
//    बाक़ी (Vehicle Sales / ग्राहक पेज) → सिर्फ़ भेजे हुए ग्राहक जुड़ते/बदलते हैं, हटता कोई नहीं
//        (हटाने के लिए DELETE) — ताकि किसी फ़ोन की पुरानी सूची नई बिक्री न मिटा दे.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const BACKUP_KEEP = 8;
const backupCol = () => mongoose.connection.collection('customer_backups');

// (customerCode का UNIQUE index: withCodes — अब utils/saleSync.js में)
async function takeBackup(reason) {
  const existing = await Customer.find({}).lean();
  if (!existing.length) return { count: 0, id: null };
  const r = await backupCol().insertOne({ savedAt: new Date(), count: existing.length, reason, customers: existing });
  const old = await backupCol().find({}, { projection: { _id: 1 } }).sort({ savedAt: -1 }).skip(BACKUP_KEEP).toArray();
  if (old.length) await backupCol().deleteMany({ _id: { $in: old.map(o => o._id) } });
  return { count: existing.length, id: r.insertedId };
}

let syncing = Promise.resolve();                        // दो import एक साथ न चलें
router.post('/sync', async (req, res) => {
  try {
    const list = req.body.customers || req.body;
    const force = req.body && req.body.force === true;
    if (!Array.isArray(list)) return res.status(400).json({ error: 'Array required' });

    if (req.body.source !== 'excel') {
      const out = await S.upsertFromApp(list, { fillOnly: isStaff(req) });
      stockSyncSoon();
      return res.json({ success: true, count: await Customer.countDocuments({}), ...out });
    }

    const existingCount = await Customer.countDocuments({});
    if (!force && existingCount >= 5 && list.length < existingCount * 0.5) {
      console.warn(`🛡️ /sync रोका: database में ${existingCount} customers, आने वाली लिस्ट सिर्फ़ ${list.length} की (force नहीं)`);
      return res.status(409).json({
        error: `सुरक्षा: database में ${existingCount} customers हैं, नई लिस्ट सिर्फ़ ${list.length} की है — नहीं बदला गया।`,
        existing: existingCount, incoming: list.length,
      });
    }
    const run = () => S.mergeExcel(list, { beforeWrite: () => takeBackup(force ? 'sync-force' : 'sync') });
    const out = await (syncing = syncing.then(run, run));
    stockSyncSoon();
    res.json({ success: true, count: await Customer.countDocuments({}), ...out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// backup की लिस्ट देखें:   GET  /api/customers/backups
router.get('/backups', async (req, res) => {
  try {
    const rows = await backupCol().find({}, { projection: { customers: 0 } }).sort({ savedAt: -1 }).toArray();
    res.json(rows.map(r => ({ id: r._id, savedAt: r.savedAt, count: r.count, reason: r.reason })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// किसी backup से वापस लाएँ:   POST /api/customers/restore/<id>   (वापस लाने से पहले मौजूदा का भी backup बनता है)
// 🆕 एक ग्राहक — ग्राहक का पन्ना यही माँगता था पर यह रास्ता था ही नहीं; जिस फ़ोन में ग्राहक पेज कभी न खुला हो वहाँ "नहीं मिला" आता था
router.get('/:id', async (req, res) => {
  try {
    if (!/^[0-9a-f]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'ग्राहक नहीं मिला' });
    const c = await Customer.findById(req.params.id).select(HIDE).lean();
    if (!c) return res.status(404).json({ error: 'ग्राहक नहीं मिला' });
    res.json({ ...c, name: c.name || c.customerName || '', linkedVehicle: { name: c.vehicleModel || '', model: c.variant || '', color: c.vehicleColor || c.color || '', regNo: c.registrationNo || '', chassisNo: c.chassisNo || '', engineNo: c.engineNo || '', keyNo: c.keyNo || '', purchaseDate: c.invoiceDate || '', ...(c.linkedVehicle || {}) } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/restore/:id', async (req, res) => {
  try {
    const b = await backupCol().findOne({ _id: new mongoose.Types.ObjectId(req.params.id) });
    if (!b || !Array.isArray(b.customers)) return res.status(404).json({ error: 'Backup नहीं मिला' });
    await takeBackup('before-restore');
    await Customer.deleteMany({});
    await Customer.insertMany(withCodes(b.customers), { ordered: false });
    stockSyncSoon();
    res.json({ success: true, restored: b.customers.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id', async (req, res) => {
  try {
    // 🆕 ऐप से क्या भरा, याद रखो — अगले Excel import में वह खाना ख़ाली हो तो यही बना रहे
    const old = await Customer.findById(req.params.id).lean();
    const { appFields, source, inExcel, ...body } = req.body || {};
    const mine = new Set(old?.appFields || []);
    for (const f of S.FIELDS) if (body[f] !== undefined && S.val(f, old?.[f]) !== S.val(f, body[f])) { if (S.blank(f, body[f])) mine.delete(f); else mine.add(f); }
    const customer = await Customer.findByIdAndUpdate(req.params.id, { ...body, appFields: [...mine] }, { new: true });
    if (customer && S.linkMoved(old, customer.toObject ? customer.toObject() : customer)) await S.relink(customer.toObject ? customer.toObject() : customer).catch(e => console.warn('[customers] link:', e.message));      // 🆕 🔗 RTO, सर्विस, बाक़ी, रिमाइंडर में भी वही
    stockSyncSoon();
    res.json(customer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await Customer.findByIdAndDelete(req.params.id);
    await S.unlinkSale(req.params.id).catch(e => console.warn('[customers] unlink:', e.message));      // 🆕 फ़ॉर्म से बना RTO / बाक़ी भी
    stockSyncSoon();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;