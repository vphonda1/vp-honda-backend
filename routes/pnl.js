// ════════════════════════════════════════════════════════════════════════════
// routes/pnl.js — महीने-वार नफ़ा/नुक़सान
// Excel की Summary sheet यहीं import होती है.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const Pnl    = require('../models/PnlMonth');
const { withPurchases, stripPurchases } = require('../utils/stockEntry');     // 🆕 फ़ॉर्म से डाली ख़रीद जो अभी Excel में नहीं

const MONTH_ORDER = { Jan:1,Feb:2,Mar:3,Apr:4,May:5,Jun:6,Jul:7,Aug:8,Sep:9,Oct:10,Nov:11,Dec:12 };
const costs  = require('../utils/costBook');      // 🆕 🧾 Gift, ख़र्च, वेतन, किराया का ब्योरा
const fresh = () => { try { require('../utils/homeData').clear(); } catch { /* */ } };      // Dashboard तुरंत नया आँकड़ा दिखाए
const META_KEY = '_meta';   // 🆕 मॉडल-वार तालिका + नोट — इसी collection में एक अलग record (नया collection नहीं)

// ── सारे महीने (पुराने से नए क्रम में) ───────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const rows = await withPurchases(await Pnl.find({ key: { $ne: META_KEY } }).lean());
    rows.sort((a, b) => (a.y - b.y) || ((MONTH_ORDER[a.m] || 0) - (MONTH_ORDER[b.m] || 0)));
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ⭐ Excel import — एक साथ कई महीने ────────────────────────────────────────
// body: { rows: [ {m,y,veh,access,rto,ins,service,gift,accesory,rent,other,parts,pft}, … ] }
//
// वही महीना दोबारा आए तो नया record नहीं बनता — पुराना update होता है (key से).
// इसलिए Excel में नया महीना जोड़कर दोबारा import करना पूरी तरह सुरक्षित है.
router.post('/import', async (req, res) => {
  try {
    const rows = Array.isArray(req.body) ? req.body : (req.body?.rows || []);
    if (!rows.length) return res.status(400).json({ error: 'कोई row नहीं मिली' });

    let added = 0, updated = 0;
    const skipped = [];

    for (const r of rows) {
      if (!r?.m || !r?.y) { skipped.push(r?.m || '(बिना महीने)'); continue; }
      const key = `${r.y}-${r.m}`;
      const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
      const neg = v => -Math.abs(num(v));   // ख़र्च हमेशा ऋणात्मक
      const numN = v => (v === null || v === undefined || v === '' ? null : num(v));
      const str = v => String(v ?? '').slice(0, 400);

      const doc = {
        key, m: r.m, y: num(r.y), man: {},      // Excel दोबारा आया → हाथ के बदलाव हटे
        veh: num(r.veh), fin: num(r.fin), cash: num(r.cash),
        access: num(r.access), rto: num(r.rto), ins: num(r.ins),
        service: num(r.service), ew: num(r.ew),
        gift: neg(r.gift), accesory: neg(r.accesory), rent: neg(r.rent),
        other: neg(r.other), parts: neg(r.parts),
        source: r.source || 'excel',
        // 🆕 Summary का बाक़ी हिसाब
        dlxText: str(r.dlxText), stdText: str(r.stdText), vehSaleText: str(r.vehSaleText),
        vehSaleQty: numN(r.vehSaleQty), vehPurchase: numN(r.vehPurchase), serviceQty: numN(r.serviceQty),
        partsBuy: numN(r.partsBuy), servicePrice: numN(r.servicePrice), accBuy: numN(r.accBuy),
        ewQty: numN(r.ewQty), ewCost: numN(r.ewCost), ewMargin: numN(r.ewMargin), accEwPft: numN(r.accEwPft),
        importedAt: new Date().toISOString(),
      };
      // pft भेजा हो तो वही, वरना खुद जोड़ लो
      doc.pft = (r.pft !== undefined && r.pft !== null && r.pft !== '')
        ? num(r.pft)
        : doc.access + doc.rto + doc.ins + doc.service + doc.ew +
          doc.gift + doc.accesory + doc.rent + doc.other + doc.parts;

      const existing = await Pnl.findOne({ key });
      await Pnl.findOneAndUpdate({ key }, doc, { upsert: true, new: true });
      existing ? updated++ : added++;
    }

    fresh(); res.json({ ok: true, added, updated, skipped, कुल: rows.length });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── 🆕 मॉडल-वार तालिका + नीचे के नोट (Total Profit, GST, Stock EW, Surana To PFT) ──
router.get('/meta', async (req, res) => {
  try {
    const d = await Pnl.findOne({ key: META_KEY }).lean();
    res.json(d ? { models: d.models || [], modelTotal: d.modelTotal || null, notes: d.notes || [], importedAt: d.importedAt } : { models: [], notes: [] });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/meta', async (req, res) => {
  try {
    const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
    const models = (Array.isArray(req.body?.models) ? req.body.models : []).slice(0, 60)
      .map(x => ({ model: String(x.model || '').slice(0, 60), std: num(x.std), dlx: num(x.dlx), qty: num(x.qty) }));
    const t = req.body?.modelTotal;
    const notes = (Array.isArray(req.body?.notes) ? req.body.notes : []).slice(0, 30)
      .map(x => ({ label: String(x.label || '').slice(0, 80), value: num(x.value) }));
    await Pnl.findOneAndUpdate({ key: META_KEY }, {
      key: META_KEY, m: 'meta', y: 0, models, notes,
      modelTotal: t ? { std: num(t.std), dlx: num(t.dlx), qty: num(t.qty) } : null,
      importedAt: new Date().toISOString(),
    }, { upsert: true, new: true, strict: false });
    res.json({ ok: true, models: models.length, notes: notes.length });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── 🆕 🧾 Gift_other + Expense + Sallery: एक-एक ख़र्च (सिर्फ़ मालिक: utils/apiLock.js) ──────────────
// ── 🆕 💹 असली मुनाफ़ा, बचा सामान, खड़ी गाड़ियाँ (सिर्फ़ मालिक): utils/trueProfit.js ──
router.get('/true', async (_req, res) => { try { res.json(await require('../utils/trueProfit').build()); } catch (err) { console.error('[true]', err); res.status(500).json({ error: 'हिसाब नहीं बना, थोड़ी देर बाद फिर खोलें।' }); } });
router.post('/once', async (req, res) => { try { await require('../utils/trueProfit').mark(req.body?.key, req.body?.on); res.json({ ok: true }); } catch (err) { res.status(err.http || 500).json({ error: err.message }); } });
router.get('/costs', async (_req, res) => { try { res.json(await costs.get()); } catch (err) { res.status(500).json({ error: err.message }); } });
router.post('/costs', async (req, res) => { try { const o = await costs.save(req.body || {}, req.auth?.name || 'मालिक'); fresh(); res.json({ ok: true, ...o }); } catch (err) { res.status(err.http || 500).json({ error: err.message }); } });

// ── एक महीना बदलो (Dashboard के expense boxes से) ────────────────────────────
router.put('/:key', async (req, res) => {
  try {
    // 🆕 gift / rent / other में से जो सच में बदला गया, वही "हाथ का" माना जाए (वरना ब्योरे वाला जोड़ चलता रहे)
    const { man: _m, ...body } = req.body || {}, old = await Pnl.findOne({ key: req.params.key }).lean(), eff = old ? (await withPurchases([old]))[0] : null, man = { ...(old?.man || {}) };
    if (eff) for (const f of costs.FIELDS) if (body[f] !== undefined && Math.abs((Number(body[f]) || 0) - (Number(eff[f]) || 0)) > 0.5) { man[f] = true; if (f === 'other') delete body.appOther; }
    const doc = await Pnl.findOneAndUpdate({ key: req.params.key }, { $set: { ...stripPurchases(body), man } }, { new: true, upsert: true }); fresh();
    res.json(doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/:key', async (req, res) => {
  try {
    if (req.params.key === META_KEY) return res.status(400).json({ error: 'meta नहीं हटता' });
    const out = await Pnl.deleteOne({ key: req.params.key });
    res.json({ ok: true, deleted: out.deletedCount });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

module.exports = router;
