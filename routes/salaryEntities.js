// routes/salaryEntities.js
// IMPORTANT: Specific routes (/reset, /seed, /overview) MUST come before /:id routes
const express = require('express');
const router = express.Router();
const SalaryEntity = require('../models/SalaryEntity');
const SalaryPayment = require('../models/SalaryPayment');
const mongoose = require('mongoose');
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
/** इतिहास: पहली बार बदलने पर पुराना वेतन शुरुआत की तारीख़ से दर्ज करो */
const historyOf = e => (e.salaryHistory && e.salaryHistory.length
  ? e.salaryHistory.map(h => ({ amount: h.amount, from: h.from, note: h.note || '', at: h.at || '' }))
  : [{ amount: e.monthlyAmount || 0, from: e.startDate, note: 'शुरुआती वेतन', at: '' }]);
/** आज लागू वेतन */
const rateOn = (hist, day) => { let r = hist[0]?.amount || 0; for (const h of hist) if (h.from <= day) r = h.amount; return r; };
/** Staff (login) सूची में भी बंद करो — ताकि हाज़िरी/पॉप-अप/लॉगिन में न दिखे */
async function deactivateStaff(e) {
  const S = mongoose.models.Staff;
  if (!S) return 0;
  const or = [{ name: new RegExp(`^\\s*${String(e.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }];
  if (e.staffRef) { if (Number.isFinite(Number(e.staffRef))) or.push({ staffId: Number(e.staffRef) }); if (mongoose.isValidObjectId(e.staffRef)) or.push({ _id: e.staffRef }); }
  const r = await S.updateMany({ $or: or }, { $set: { active: false } });
  return r.modifiedCount || r.nModified || 0;
}

// GET all entities
router.get('/', async (req, res) => {
  try {
    const entities = await SalaryEntity.find().sort({ type: 1, startDate: 1 });
    res.json(entities);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// SPECIFIC ROUTES (must come before /:id to prevent collision)
// ═══════════════════════════════════════════════════════════════════════════

// 🆕 GET /dues — किसे कितना देना है (सैलरी पेज वाला ही हिसाब). Dashboard, Reports, Admin यहीं से लेते हैं.
router.get('/dues', async (req, res) => {
  try { res.json(await require('../utils/salaryBooks').dues()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// GET overview (for dashboard)
router.get('/overview', async (req, res) => {
  try {
    const entities = await SalaryEntity.find();
    const payments = await SalaryPayment.find();

    const overview = entities.map(e => {
      const pays = payments.filter(p => p.staffName === e.name);
      const totalPaid = pays.reduce((s, p) => s + (p.amount || 0), 0);

      const start = new Date(e.startDate);
      const end = e.endDate ? new Date(e.endDate) : new Date();
      const monthsActive = Math.max(0, (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + (end.getDate() >= start.getDate() ? 1 : 0));
      const expectedTotal = (e.monthlyAmount || 0) * monthsActive;
      const balance = expectedTotal - totalPaid;

      return {
        id: e._id, name: e.name, type: e.type,
        monthlyAmount: e.monthlyAmount,
        startDate: e.startDate, endDate: e.endDate, active: e.active,
        replaces: e.replaces, replacedBy: e.replacedBy,
        paymentCount: pays.length, totalPaid, monthsActive, expectedTotal, balance,
      };
    });

    res.json(overview);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST full reset — delete ALL entities and seeded payments
router.post('/reset', async (req, res) => {
  try {
    const entCount = await SalaryEntity.countDocuments();
    const payCount = await SalaryPayment.countDocuments({ seeded: true });
    await SalaryEntity.deleteMany({});
    await SalaryPayment.deleteMany({ seeded: true });
    res.json({ success: true, entitiesDeleted: entCount, paymentsDeleted: payCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST bulk seed — used for first-time setup
router.post('/seed', async (req, res) => {
  try {
    const { entities = [], payments = [], overwrite = false } = req.body;

    if (overwrite) {
      await SalaryEntity.deleteMany({});
      await SalaryPayment.deleteMany({ seeded: true });
    }

    const entityResults = [];
    for (const e of entities) {
      const existing = await SalaryEntity.findOne({ name: e.name });
      if (!existing) {
        const ent = await SalaryEntity.create(e);
        entityResults.push(ent);
      }
    }

    let paymentsInserted = 0;
    for (const p of payments) {
      const existing = await SalaryPayment.findOne({
        staffName: p.staffName,
        paymentDate: p.paymentDate,
        amount: p.amount,
      });
      if (!existing) {
        await SalaryPayment.create({ ...p, seeded: true });
        paymentsInserted++;
      }
    }

    res.json({
      success: true,
      entitiesCreated: entityResults.length,
      paymentsInserted,
      totalEntities: await SalaryEntity.countDocuments(),
      totalPayments: await SalaryPayment.countDocuments(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create new entity
router.post('/', async (req, res) => {
  try {
    const { name, type, monthlyAmount, startDate, endDate, replaces, photo, notes, phone, staffRef } = req.body;
    if (!name || !type || !startDate) return res.status(400).json({ error: 'name, type, startDate required' });

    const existing = await SalaryEntity.findOne({ name });
    if (existing) return res.status(400).json({ error: 'Entity with this name already exists' });

    const entity = new SalaryEntity({
      name, type, monthlyAmount: monthlyAmount || 0, startDate,
      endDate: endDate || null, replaces: replaces || null,
      photo: photo || '', notes: notes || '',
      phone: phone || '', staffRef: staffRef ? String(staffRef) : '',
      active: !endDate,
    });
    await entity.save();

    if (replaces) {
      await SalaryEntity.findOneAndUpdate(
        { name: replaces },
        { endDate: startDate, active: false, replacedBy: name }
      );
    }

    res.status(201).json(entity);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// PARAMETERIZED ROUTES — must come LAST
// ═══════════════════════════════════════════════════════════════════════════

// ── 🆕 📈 वेतन बदलें — { amount, from:'YYYY-MM-DD' (किस वेतन-महीने से), note } ──
//    पुराने महीने पुराने वेतन से ही रहते हैं; यही तारीख़ फिर से दें तो वह बदलाव सुधरता है.
router.post('/:id/revise', async (req, res) => {
  try {
    const e = await SalaryEntity.findById(req.params.id);
    if (!e) return res.status(404).json({ error: 'Not found' });
    const amount = Math.round(Number(req.body.amount));
    // "किस महीने से" — महीने की पहली तारीख़ (शुरुआत वाले महीने में शुरुआत की तारीख़)
    let from = String(req.body.from || '');
    if (/^\d{4}-\d{2}$/.test(from)) from = `${from}-01`;
    if (!(amount >= 0) || !isDay(from)) return res.status(400).json({ error: 'नया वेतन और "किस महीने से" दोनों भरें' });
    if (from.slice(0, 7) < String(e.startDate).slice(0, 7)) return res.status(400).json({ error: 'काम शुरू होने से पहले का महीना नहीं हो सकता' });
    if (from < e.startDate) from = e.startDate;
    const hist = historyOf(e).filter(h => String(h.from).slice(0, 7) !== from.slice(0, 7));   // उसी महीने का पुराना बदलाव — सुधार
    hist.push({ amount, from, note: String(req.body.note || '').slice(0, 200), at: new Date().toISOString() });
    hist.sort((a, b) => a.from.localeCompare(b.from));
    e.salaryHistory = hist;
    e.monthlyAmount = rateOn(hist, istToday());
    await e.save();
    res.json(e);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// इतिहास की एक पंक्ति हटाएँ (ग़लती से जोड़ी) — पहली (शुरुआती) नहीं हटती
router.post('/:id/revise/remove', async (req, res) => {
  try {
    const e = await SalaryEntity.findById(req.params.id);
    if (!e) return res.status(404).json({ error: 'Not found' });
    const hist = historyOf(e);
    if (hist.length < 2 || hist[0].from === req.body.from) return res.status(400).json({ error: 'शुरुआती वेतन नहीं हटता — उसे "सुधारें" से बदलें' });
    e.salaryHistory = hist.filter(h => h.from !== req.body.from);
    e.monthlyAmount = rateOn(e.salaryHistory, istToday());
    await e.save();
    res.json(e);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── 🆕 🌴 किसी महीने की छुट्टी / देरी गिनती बदलें या माफ़ करें ─────────────────
//    { month:'YYYY-MM', absent?: दिन, late?: बार, pen?: बिना मंज़ूरी छुट्टी के जुर्माने वाले दिन }  — दोनों null = वापस "हाज़िरी से अपने-आप"
// 🆕 वेतन ढाँचा (Basic / DA / HRA / भत्ता, PF / ESI / PT, PAN / UAN) — null भेजें तो हटे
router.post('/:id/structure', async (req, res) => {
  try {
    const b = req.body || {};
    let structure = null;
    if (b.structure !== null) {
      const n = v => Math.max(0, Math.round(Number(v) || 0));
      const t = v => String(v || '').trim().slice(0, 30);
      structure = { basic: n(b.basic), da: n(b.da), hra: n(b.hra), other: n(b.other), pf: !!b.pf, esi: !!b.esi,
        pt: b.pt === 'off' ? 'off' : 'auto', pan: t(b.pan).toUpperCase(), uan: t(b.uan), esic: t(b.esic),
        dedFrom: /^\d{4}-\d{2}$/.test(String(b.dedFrom || '')) ? b.dedFrom : '',      // PF/ESI/PT किस महीने से कटें
        at: new Date().toISOString() };
    }
    const e = await SalaryEntity.findByIdAndUpdate(req.params.id, { $set: { structure } }, { new: true });
    if (!e) return res.status(404).json({ error: 'खाता नहीं मिला' });
    res.json(e);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/:id/leave', async (req, res) => {
  try {
    const e = await SalaryEntity.findById(req.params.id);
    if (!e) return res.status(404).json({ error: 'Not found' });
    const month = String(req.body.month || req.body.cycle || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'महीना चुनें' });
    const num = v => (v === null || v === undefined || v === '' ? undefined : Math.max(0, Math.min(31, Number(v) || 0)));
    const absent = num(req.body.absent ?? req.body.days), late = num(req.body.late), pen = num(req.body.pen);
    const leaves = { ...(e.leaves || {}) };
    Object.keys(leaves).forEach(k => { if (k.length === 10 && k.slice(0, 7) === month) delete leaves[k]; });   // पुरानी तारीख़ वाली कुंजी
    if (absent === undefined && late === undefined && pen === undefined) delete leaves[month];
    else leaves[month] = { ...(absent !== undefined ? { absent } : {}), ...(late !== undefined ? { late } : {}), ...(pen !== undefined ? { pen } : {}) };
    e.leaves = leaves;
    e.markModified('leaves');
    await e.save();
    res.json(e);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── 🆕 🚪 काम छोड़ दिया — { endDate } — Staff (login) सूची से भी बंद ──────────
router.post('/:id/left', async (req, res) => {
  try {
    const e = await SalaryEntity.findById(req.params.id);
    if (!e) return res.status(404).json({ error: 'Not found' });
    const endDate = isDay(req.body.endDate) ? req.body.endDate : istToday();
    if (endDate < e.startDate) return res.status(400).json({ error: 'छोड़ने की तारीख़ शुरुआत से पहले नहीं हो सकती' });
    e.endDate = endDate; e.active = false;
    await e.save();
    const staffOff = e.type === 'staff' ? await deactivateStaff(e) : 0;
    res.json({ entity: e, staffOff });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// वापस काम पर
router.post('/:id/rejoin', async (req, res) => {
  try {
    const e = await SalaryEntity.findByIdAndUpdate(req.params.id, { $set: { endDate: null, active: true, hidden: false } }, { new: true });
    if (!e) return res.status(404).json({ error: 'Not found' });
    res.json(e);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// ── 🆕 🗑️ छिपाएँ (हटाएँ) / वापस लाएँ — भुगतान का रिकॉर्ड सुरक्षित रहता है ────
router.post('/:id/hide', async (req, res) => {
  try {
    const e = await SalaryEntity.findById(req.params.id);
    if (!e) return res.status(404).json({ error: 'Not found' });
    const hide = req.body.hidden !== false;
    e.hidden = hide;
    if (hide) { e.active = false; if (!e.endDate) e.endDate = istToday(); }
    await e.save();
    const staffOff = hide && e.type === 'staff' ? await deactivateStaff(e) : 0;
    res.json({ entity: e, staffOff });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id', async (req, res) => {
  try {
    const updates = { ...req.body };
    delete updates.salaryHistory; delete updates.leaves;          // इनके अलग रास्ते हैं (ऊपर)
    if (updates.endDate) updates.active = false;
    const old = await SalaryEntity.findById(req.params.id).lean();
    if (!old) return res.status(404).json({ error: 'Not found' });
    // 🆕 नाम बदला → उसके सारे भुगतान भी नए नाम पर (वरना खाता टूट जाता था)
    if (updates.name && updates.name.trim() && updates.name.trim() !== old.name) {
      updates.name = updates.name.trim();
      if (await SalaryEntity.findOne({ name: updates.name, _id: { $ne: old._id } })) return res.status(400).json({ error: 'इस नाम का खाता पहले से है' });
      await SalaryPayment.updateMany({ staffName: old.name }, { $set: { staffName: updates.name } });
    }
    // शुरुआती वेतन सुधारा (इतिहास न हो) — monthlyAmount ही इतिहास की पहली पंक्ति है
    if (updates.monthlyAmount !== undefined && old.salaryHistory && old.salaryHistory.length) {
      const hist = old.salaryHistory.map(h => ({ ...h }));
      hist[0].amount = Number(updates.monthlyAmount) || 0;
      updates.salaryHistory = hist;
      updates.monthlyAmount = rateOn(hist, istToday());
    }
    const entity = await SalaryEntity.findByIdAndUpdate(req.params.id, updates, { new: true });
    res.json(entity);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ⚠️ पहले यहाँ खाते के साथ उसके सारे भुगतान भी मिट जाते थे. अब: भुगतान हों तो
//    सिर्फ़ छिपाया जाता है (पुराना हिसाब सुरक्षित); बिना भुगतान वाला ही मिटता है.
router.delete('/:id', async (req, res) => {
  try {
    const entity = await SalaryEntity.findById(req.params.id);
    if (!entity) return res.status(404).json({ error: 'Not found' });
    const n = await SalaryPayment.countDocuments({ staffName: entity.name, cancelled: { $ne: true } });
    if (n > 0) {
      entity.hidden = true; entity.active = false;
      if (!entity.endDate) entity.endDate = istToday();
      await entity.save();
      return res.json({ success: true, archived: true, payments: n });
    }
    await SalaryEntity.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;