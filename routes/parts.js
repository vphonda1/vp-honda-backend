// routes/parts.js — Parts inventory + stock consumption
// IMPORTANT: Specific routes (/consume, /restore, /history/*, /sync) MUST come before /:id
const router = require('express').Router();
const Part = require('../models/Part');
const PartConsumption = require('../models/PartConsumption');
const { serial, applyBill, revertBills, stockOf, isWork } = require('../utils/partStock');   // 🆕 सारा हिसाब एक ही जगह

// ── Helper: calculate effective stock ────────────────────────────────────────
// ⚠️ पहले `stock || quantity` था — stock 0 होते ही पुरानी quantity दिखने लगती थी
const getStock = stockOf;

// ── GET all parts with low-stock flag ────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const parts = await Part.find().sort({ createdAt: -1 }).lean();
    const enriched = parts.map(p => ({
      ...p,
      effectiveStock: getStock(p),
      isLowStock: getStock(p) <= (p.minStock || 0) && (p.minStock || 0) > 0,
      isOutOfStock: getStock(p) <= 0,
    }));
    res.json(enriched);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// CONSUMPTION HISTORY (must come BEFORE /:id route to prevent collision)
// GET /api/parts/history/all       → all consumptions (last 8000, सिर्फ़ ज़रूरी fields)
// GET /api/parts/history/invoice/:invoiceId → parts used in invoice
// GET /api/parts/history/:partId   → specific part history
// ════════════════════════════════════════════════════════════════════════════
router.get('/history/all', async (req, res) => {
  try {
    const list = await PartConsumption.find({ reverted: { $ne: true } })
      .select('partId partNumber partName quantity unitPrice totalValue invoiceId invoiceNumber customerName regNo consumedAt')
      .sort({ consumedAt: -1 }).limit(8000).lean();
    res.json(list.filter(c => !isWork(c.partNumber, c.partName)));      // धुलाई, मज़दूरी, consumable — part नहीं
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/history/invoice/:invoiceId', async (req, res) => {
  try {
    const list = await PartConsumption.find({ invoiceId: req.params.invoiceId }).lean();
    res.json(list);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/history/:partId', async (req, res) => {
  try {
    const list = await PartConsumption.find({ partId: req.params.partId })
      .sort({ consumedAt: -1 }).limit(200).lean();
    res.json(list);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// CRITICAL: STOCK CONSUMPTION when invoice is created
// POST /api/parts/consume
// ════════════════════════════════════════════════════════════════════════════
router.post('/consume', async (req, res) => {
  try {
    const { invoiceId, invoiceNumber, customerId, customerName, regNo, consumedBy, parts } = req.body;
    if (!Array.isArray(parts) || parts.length === 0) {
      return res.status(400).json({ error: 'parts array required' });
    }
    // वही bill दोबारा आए तो सिर्फ़ फ़र्क़ लगेगा — stock दो बार नहीं कटता (utils/partStock.js)
    const out = await serial(() => applyBill(
      { invoiceId, invoiceNumber, customerId, customerName, regNo, consumedBy },
      parts.map(i => ({ partId: i.partId, partNo: i.partNumber || i.partNo, name: i.partName || i.description, qty: Number(i.quantity || 0), unitPrice: Number(i.unitPrice || 0) })),
      { force: true },
    ));
    res.json({ success: true, deducted: out.deducted, alerts: out.alerts, errors: out.errors });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// RESTORE STOCK when invoice is deleted/cancelled
// POST /api/parts/restore   Body: { invoiceId }
// ════════════════════════════════════════════════════════════════════════════
router.post('/restore', async (req, res) => {
  try {
    const { invoiceId } = req.body;
    if (!invoiceId) return res.status(400).json({ error: 'invoiceId required' });
    const out = await serial(() => revertBills([invoiceId]));
    res.json({ success: true, ...out, ...(out.restored ? {} : { message: 'No consumption records for this invoice' }) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Sync from frontend bulk import ───────────────────────────────────────────
router.post('/sync', async (req, res) => {
  try {
    const list = req.body.parts || req.body;
    if (!Array.isArray(list)) return res.status(400).json({ error: 'Array required' });
    await Part.deleteMany({});
    if (list.length) await Part.insertMany(list, { ordered: false });
    res.json({ success: true, count: list.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── CREATE ───────────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const body = { ...req.body };
    if (Number(body.stock) > 0) { body.quantity = Number(body.stock); body.stockSetAt = new Date(); body.est = false; }   // stock हाथ से भरा
    res.status(201).json(await Part.create(body));
  }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// PARAMETERIZED ROUTES (must come LAST so they don't catch specific paths)
// ════════════════════════════════════════════════════════════════════════════
// ── GET single part by id ────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const p = await Part.findById(req.params.id).lean();
    if (!p) return res.status(404).json({ error: 'Not found' });
    res.json({ ...p, effectiveStock: getStock(p) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── UPDATE ───────────────────────────────────────────────────────────────────
router.put('/:id', async (req, res) => {
  try {
    const body = { ...req.body };
    delete body.stockSetAt; delete body.stockAsOf; delete body.est;
    if (body.stock !== undefined) {
      const old = await Part.findById(req.params.id).select('stock quantity stockSetAt stockAsOf updatedAt').lean();
      if (old && !old.stockSetAt && !old.stockAsOf) body.stockAsOf = old.updatedAt;     // नाम/दाम बदलने से stock की तारीख़ न खिसके
      body.stock = Math.max(0, Number(body.stock) || 0);
      body.quantity = body.stock;                                                   // दोनों हमेशा बराबर
      if (old && (stockOf(old) !== body.stock || req.body.counted)) { body.stockSetAt = new Date(); body.est = false; }          // आज गिनकर बदला / गिनकर पक्का किया
      delete body.counted;
    }
    const p = await Part.findByIdAndUpdate(req.params.id, body, { new: true });
    if (!p) return res.status(404).json({ error: 'Not found' });
    res.json(p);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── DELETE ───────────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  try { await Part.findByIdAndDelete(req.params.id); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;