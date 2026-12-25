// ════════════════════════════════════════════════════════════════════════════
// utils/stockEntry.js — 🆕 🔩 Parts / 🎁 Accessories: ख़रीद से stock +, निकलने पर −
//
// • फ़ॉर्म से डाली ख़रीद → stock में तुरंत जुड़ती है. list में न हो तो नया part बनता है.
// • bill (जॉब कार्ड, सर्विस, PDF import) से घटना पहले से utils/partStock.js में है — वही यहाँ भी.
// • Excel की Parts / AcS_SUR sheet:
//     - पहली बार: पुरानी सारी ख़रीद सिर्फ़ रिकॉर्ड में. stock आपकी गिनती वाला ही रहता है.
//     - उसके बाद Excel में जो नई पंक्ति आए → stock में जुड़ती है. पर जिस part का stock आपने उस
//       तारीख़ को या उसके बाद हाथ से भरा है, उसमें नहीं (वह माल गिनती में आ चुका).
//     - वही ख़रीद ऐप में पहले से हो → दोबारा नहीं जुड़ती.
//     - Excel में मात्रा/रक़म सुधरी → फ़र्क़ ही लगता है. पंक्ति हटी → उतना वापस.
// • P&L: ऐप वाली जो ख़रीद अभी Excel में नहीं लिखी, वह उस महीने के Parts / Accessory ख़र्च में जुड़ती है.
// ════════════════════════════════════════════════════════════════════════════
const Part = require('../models/Part');
const StockEntry = require('../models/StockEntry');
const { ymd } = require('./billKey');
const { partKey, stockOf, loadParts, findPart, saveStock } = require('./partStock');

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const SALE_RATIO = 0.893;                              // Excel Job_card: बेचने का Unit Price = MRP − 10.7%
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** एक पंक्ति का हिसाब — Excel वाला ही: दाम × मात्रा − छूट% , फिर GST */
const calc = l => {
  const gross = l.unitPrice * l.qty, discAmt = gross * l.discPct / 100, taxable = gross - discAmt, gst = taxable * l.gstRate / 100;
  return { discAmt: r2(discAmt), taxable: r2(taxable), gst: r2(gst), total: r2(taxable + gst) };
};

const newPart = async (M, l, stock, counted = false) => {
  const doc = await Part.create({
    partNo: l.code, partNumber: l.code, description: l.name || l.code, partName: l.name || l.code, hsnCode: l.hsn || '', category: l.kind === 'acc' ? 'Accessory' : l.category || 'Other',
    mrp: l.mrp || 0, unitPrice: r2((l.mrp || l.unitPrice) * (l.mrp ? SALE_RATIO : 1)), gstRate: l.gstRate || 18, stock, quantity: stock, ...(counted ? { stockSetAt: new Date() } : { est: true, stockAsOf: new Date() }), supplier: l.supplier || '',
  });
  const p = doc.toObject ? doc.toObject() : { ...doc };
  M.byId.set(String(p._id), p); if (partKey(l.code)) M.byNo.set(partKey(l.code), p); if (partKey(l.name)) M.byName.set(partKey(l.name), p);
  return p;
};

/** ख़रीद की पंक्तियाँ stock में जोड़ो. lines पर ही partId और added लिख देता है */
const addLines = async (M, lines) => {
  const out = [];
  for (const l of lines) {
    let p = findPart(M, { partId: l.partId, partNo: l.code, name: l.name }), before = 0;
    const fresh = !p;
    if (fresh) p = await newPart(M, l, l.qty);
    else {
      before = stockOf(p);
      await saveStock(p, before + l.qty);
      const set = {};
      if (l.kind === 'acc' && !p.category) set.category = 'Accessory';
      if (l.setMrp && l.mrp > 0 && l.mrp !== Number(p.mrp)) {            // कंपनी ने MRP बदला → list का दाम भी उसी अनुपात में
        const ratio = Number(p.mrp) > 0 && p.unitPrice / p.mrp > 0.5 && p.unitPrice / p.mrp <= 1 ? p.unitPrice / p.mrp : SALE_RATIO;
        Object.assign(set, { mrp: l.mrp, unitPrice: r2(l.mrp * ratio), priceAt: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10) });
      }
      if (Object.keys(set).length) { await Part.updateOne({ _id: p._id }, { $set: set }); Object.assign(p, set); }
    }
    l.partId = String(p._id); l.added = l.qty;
    out.push({ id: l.partId, code: p.partNo || p.partNumber || '', name: p.description || p.partName || l.name, qty: l.qty, before, after: stockOf(p), fresh });
  }
  return out;
};

/** जुड़ा हुआ वापस निकालो. उसके बाद stock हाथ से गिनकर भरा गया हो तो वही सच है — मत छुओ */
const takeBack = async (M, entry, qty = entry.added) => {
  if (!(qty > 0)) return 0;
  const p = findPart(M, { partId: entry.partId, partNo: entry.code, name: entry.name });
  if (!p) return 0;
  const made = p.createdAt && entry.createdAt && Math.abs(new Date(p.createdAt) - new Date(entry.createdAt)) < 60000;       // इसी entry से part बना था
  if (!made && p.stockSetAt && entry.createdAt && new Date(entry.createdAt) < new Date(p.stockSetAt)) return 0;
  const n = Math.min(stockOf(p), qty);
  await saveStock(p, stockOf(p) - n);
  return n;
};

// ── Excel से मिलान ─────────────────────────────────────────────────────────────
const nameOf = r => partKey(r.code) || partKey(r.name);
const xName = r => { const k = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return k(r.code) || k(r.name); };      // पहले से सेव xKey इसी तरह बने हैं — मत बदलना
const near = (a, b, d) => Math.abs(Date.parse(a) - Date.parse(b)) <= d * 864e5;

async function mergeExcel(kind, rows) {
  const all = await StockEntry.find({ kind, dir: 'in', undone: { $ne: true } }).lean();
  const mine = all.filter(e => e.source === 'excel'), first = !mine.length;
  if (mine.length >= 20 && rows.length < mine.length / 2) throw Object.assign(new Error(`Excel में सिर्फ़ ${rows.length} पंक्तियाँ मिलीं, ऐप में ${mine.length} हैं — sheet अधूरी लग रही है, कुछ नहीं बदला।`), { http: 409 });

  const have = new Map(all.filter(e => e.xKey).map(e => [e.xKey, e])), seen = new Map(), fresh = [];
  for (const r of rows) {
    const k0 = `${kind}|${r.date}|${xName(r)}|${r.qty}|${Math.round(r.total)}`, n = (seen.get(k0) || 0) + 1; seen.set(k0, n);
    r.xKey = `${k0}#${n}`;
    if (have.has(r.xKey)) have.delete(r.xKey); else fresh.push(r);
  }
  const gone = [...have.values()], waiting = all.filter(e => e.source === 'app' && !e.xKey), M = await loadParts();
  const out = { first, total: rows.length, new: 0, added: 0, counted: 0, linked: 0, changed: 0, removed: 0, names: [] }, insert = [], later = [];

  // 🆕 23-12-2026 को यह import बीच में गिरता था: stock जुड़ जाता था पर ख़रीद लिखी नहीं जाती थी, इसलिए हर कोशिश पर वही माल फिर जुड़ा.
  // पहचान: कभी गिना नहीं गया part, उसी दिन के बाद बदला, और stock ठीक उतने का 1 से 12 गुना जितना अभी-अभी आना है → उसका stock दोबारा हिसाब से निकलेगा.
  const due = new Map();
  for (const r of fresh) { const p = findPart(M, { partNo: r.code, name: r.name }); if (p) due.set(p, (due.get(p) || 0) + r.qty); }
  const ghost = first ? [] : [...due].filter(([p, q]) => !p.stockSetAt && !p.est && stockOf(p) > 0 && q > 0 && stockOf(p) % q === 0 && stockOf(p) / q <= 12 && ymd(p.updatedAt) >= '2026-12-23').map(([p]) => p);
  if (ghost.length) { await Part.updateMany({ _id: { $in: ghost.map(p => p._id) } }, { $set: { stock: 0, quantity: 0, est: true } }); ghost.forEach(p => Object.assign(p, { stock: 0, quantity: 0, est: true })); out.fixed = ghost.length; }

  for (const r of fresh) {
    // 1) यही ख़रीद ऐप के फ़ॉर्म से पहले ही आ चुकी
    let i = waiting.findIndex(e => nameOf(e) === nameOf(r) && e.qty === r.qty && near(e.date, r.date, 10));
    if (i < 0) i = waiting.findIndex(e => e.qty === r.qty && Math.abs(e.total - r.total) <= 1 && near(e.date, r.date, 10));       // code अलग लिखा, रक़म वही
    if (i >= 0) { const e = waiting.splice(i, 1)[0]; await StockEntry.updateOne({ _id: e._id }, { $set: { inExcel: true, xKey: r.xKey } }); out.linked++; continue; }
    // 2) पुरानी पंक्ति ही सुधारी गई
    i = gone.findIndex(e => e.source === 'excel' && nameOf(e) === nameOf(r) && near(e.date, r.date, 10));
    if (i >= 0) {
      const e = gone.splice(i, 1)[0], d = r.qty - e.qty; let added = e.added;
      if (e.added > 0 && d) {
        if (d < 0) added -= await takeBack(M, e, -d);
        else { const l = { ...r, kind, qty: d, partId: e.partId }; await addLines(M, [l]); added += d; }
      }
      await StockEntry.updateOne({ _id: e._id }, { $set: { ...r, added } }); out.changed++; continue;
    }
    // 3) सचमुच नई
    const e = { ...r, kind, dir: 'in', source: 'excel', inExcel: true, group: `x-${kind}-${r.date}`, added: 0, by: 'Excel' };
    if (!first) {
      const p = findPart(M, { partNo: r.code, name: r.name }), setDay = p ? ymd(p.stockSetAt || p.stockAsOf || p.updatedAt || p.createdAt) : '';
      // 🆕 जिसका stock ख़रीद − खपत से निकलता है (या जो अभी list में नहीं) उसे settle() ही बनाएगा. गिने हुए part में ख़रीद लिखने के बाद जुड़ेगा
      const calc = !p || (!p.stockSetAt && (p.est || stockOf(p) <= 0));
      if (calc || !setDay || r.date > setDay) { if (!calc) later.push(e); out.added += r.qty; out.names.push(`${r.name || r.code} +${r.qty}`); }
      else { e.partId = String(p._id); out.counted++; }
    }
    insert.push(e); out.new++;
  }
  for (const e of gone) {
    if (e.source === 'app') { await StockEntry.updateOne({ _id: e._id }, { $set: { inExcel: false, xKey: '' } }); continue; }      // Excel से हटी, पर ऐप में असली entry है
    await takeBack(M, e); await StockEntry.deleteOne({ _id: e._id }); out.removed++;
  }
  // पहले ख़रीद लिखो, फिर stock जोड़ो — बीच में कुछ गिरे तो अगली कोशिश में वही माल दोबारा न जुड़े
  for (let i = 0; i < insert.length; i += 300) await StockEntry.insertMany(insert.slice(i, i + 300), { ordered: false });
  if (later.length) {
    await addLines(M, later);
    await StockEntry.bulkWrite(later.map(e => ({ updateOne: { filter: { xKey: e.xKey, source: 'excel' }, update: { $set: { partId: e.partId, added: e.added } } } })), { ordered: false });
  }
  out.names = out.names.slice(0, 12);
  return out;
}

// ── P&L ───────────────────────────────────────────────────────────────────────
/** ऐप वाली ख़रीद जो Excel में अभी नहीं → उस महीने के ख़र्च में. (Excel में आते ही अपने-आप हट जाती है) */
async function withPurchases(rows0) {
  const rows = await require('./costBook').withCosts(rows0);      // 🆕 Gift, वेतन, किराया, ख़र्च: एक-एक पंक्ति के जोड़ से
  const l = await StockEntry.find({ source: 'app', dir: 'in', inExcel: { $ne: true }, undone: { $ne: true } }).select('kind date total').lean();
  if (!l.length) return rows;
  const by = new Map();
  for (const e of l) { const k = String(e.date).slice(0, 7), o = by.get(k) || { parts: 0, acc: 0 }; o[e.kind === 'acc' ? 'acc' : 'parts'] += Number(e.total) || 0; by.set(k, o); }
  const put = (r, o) => ({ ...r, parts: r2((Number(r.parts) || 0) - o.parts), accesory: r2((Number(r.accesory) || 0) - o.acc), pft: r2((Number(r.pft) || 0) - o.parts - o.acc), appParts: r2(o.parts), appAcc: r2(o.acc) });
  const out = rows.map(r => { const k = `${r.y}-${String(MON.indexOf(r.m) + 1).padStart(2, '0')}`, o = by.get(k); if (!o) return r; by.delete(k); return put(r, o); });
  for (const [k, o] of by) {                                      // यह महीना अभी Excel से आया ही नहीं
    const y = Number(k.slice(0, 4)), m = MON[Number(k.slice(5)) - 1]; if (!m) continue;
    out.push(put({ key: `${y}-${m}`, m, y, veh: 0, fin: 0, cash: 0, access: 0, rto: 0, ins: 0, service: 0, ew: 0, gift: 0, accesory: 0, rent: 0, other: 0, parts: 0, pft: 0, source: 'app' }, o));
  }
  return out;
}

/** Dashboard में हाथ से बदला हुआ महीना सेव होते समय — जुड़ी हुई ऐप ख़रीद पहले निकाल दो, वरना दो बार गिनेगी */
const stripPurchases = b => {
  const o = { ...b }, p = Number(o.appParts) || 0, a = Number(o.appAcc) || 0, x = Number(o.appOther) || 0;
  delete o.appOther; if (x && o.other !== undefined) { o.other = r2(Math.min(0, Number(o.other) + x)); if (o.pft !== undefined) o.pft = r2(Number(o.pft) + x); }      // 🆕
  delete o.appParts; delete o.appAcc;
  if (p && o.parts !== undefined) { o.parts = r2(Math.min(0, Number(o.parts) + p)); }
  if (a && o.accesory !== undefined) { o.accesory = r2(Math.min(0, Number(o.accesory) + a)); }
  if ((p || a) && o.pft !== undefined) o.pft = r2(Number(o.pft) + p + a);
  return o;
};

/** 🔢 दुकान में गिनकर भरा stock — ख़रीद नहीं, इसलिए P&L में कुछ नहीं जुड़ता. इस दिन से पुराने bill से stock नहीं कटता */
const countLines = async (M, lines) => {
  const out = [];
  for (const l of lines) {
    let p = findPart(M, { partId: l.partId, partNo: l.code, name: l.name });
    const fresh = !p, before = p ? stockOf(p) : 0;
    if (fresh) p = await newPart(M, l, l.qty, true);
    else { await Part.updateOne({ _id: p._id }, { $set: { stock: l.qty, quantity: l.qty, stockSetAt: new Date(), est: false } }); p.stock = l.qty; p.quantity = l.qty; }
    l.partId = String(p._id);
    out.push({ code: p.partNo || p.partNumber || '', name: p.description || p.partName || l.name, qty: l.qty, before, after: l.qty, fresh });
  }
  return out;
};

module.exports = { countLines, calc, r2, addLines, takeBack, mergeExcel, withPurchases, stripPurchases, SALE_RATIO };
