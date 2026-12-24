// ════════════════════════════════════════════════════════════════════════════
// utils/inventory.js — 🆕 📦 पार्ट्स इन्वेंटरी: आया − लगा = बचा, सब एक जगह
//
//   आया  = StockEntry (🔩/🎁 फ़ॉर्म + Excel की Parts / AcS_SUR sheet)
//   लगा  = PartConsumption (जॉब कार्ड, सर्विस फ़ॉर्म, PDF / Excel bill, बिक्री के साथ दी accessories, "निकला")
//   बचा  = Part.stock  — पूरी ऐप में एक यही संख्या है, हर पेज यही पढ़ता है
//
// stock दो तरह का:
//   ✅ गिना हुआ  — आपने दुकान में गिनकर भरा (stockSetAt). उस दिन से हर आना-जाना इसी पर जुड़ता-घटता है.
//   ≈ हिसाब से  — कभी गिना नहीं गया (est). तब पहली ख़रीद से आज तक तारीख़ के क्रम में चलाकर: आया तो +, लगा तो −, 0 से नीचे नहीं.
//                 (0 से नीचे = वह माल Excel की ख़रीद में लिखा ही नहीं था. सीधे "कुल ख़रीदा − कुल लगा" करने से
//                  Oil Filter — 260 ख़रीदे, 502 लगे — कल 60 आने पर भी 0 ही दिखता)
//                 पुराने bill / ख़रीद बाद में आएँ तो अपने-आप सुधरता है. गिनती भरते ही "गिना हुआ" बन जाता है.
// एक ही part दो नाम से हो (15412-K0N-D01 / 15412-K0N-DO1) → जुड़कर एक, मात्रा जुड़ जाती है.
// ════════════════════════════════════════════════════════════════════════════
const Part            = require('../models/Part');
const PartConsumption = require('../models/PartConsumption');
const StockEntry      = require('../models/StockEntry');
const Invoice         = require('../models/Invoice');
const mongoose        = require('mongoose');
const { partKey, stockOf, isWork, rowDeducted, serial, freeIndex } = require('./partStock');
const { autoDetectCategory } = require('./partCategory');
const { isPdf } = require('./billKey');

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const LIVE = { undone: { $ne: true } };
const codeOf = p => p.partNo || p.partNumber || '';
const nameOf = p => p.description || p.partName || '';
const keyOf  = (code, name) => partKey(code) || partKey(name);
const partK  = p => keyOf(codeOf(p), nameOf(p));

// 🏪 किससे आया / Excel की किस sheet में है. (Parts → SURANA, RAJ → RAJ, Akash → AKASH, AcS_SUR → SURANA, AcS SAHU → SAHU)
const SHEETS = { parts: [['Parts', 'SURANA'], ['RAJ', 'RAJ'], ['Akash', 'AKASH']], acc: [['AcS_SUR', 'SURANA'], ['AcS SAHU', 'SAHU']] };
const kindOf = x => (x.kind === 'acc' ? 'acc' : 'parts');
// 🆕 Parts sheet का माल सुराना से आता है; पहले यहाँ HONDA लिखा जाता था, इसलिए पुरानी entry में लिखा HONDA भी SURANA
const supOf  = x => { const s = String(x.supplier || '').trim().toUpperCase(); return (kindOf(x) === 'parts' && s === 'HONDA' ? 'SURANA' : s) || (x.source === 'excel' ? SHEETS[kindOf(x)][0][1] : 'नाम नहीं लिखा'); };
/** यह ख़रीद Excel की किस sheet की है (ऐप से डाली हो तो किसमें लिखनी है) */
const sheetOf = x => x.sheet || (SHEETS[kindOf(x)].find(([, s]) => new RegExp(`^${s}\\b`).test(supOf(x))) || SHEETS[kindOf(x)][0])[0];
/** supplier-वार जोड़: [{ name, kind, sheet, n, q, amt, last }], सबसे बड़ी रक़म पहले */
const bySupplier = ins => {
  const m = new Map();
  for (const x of ins) { const name = supOf(x), k = `${kindOf(x)}|${name}`, e = m.get(k) || { name, kind: kindOf(x), sheet: sheetOf(x), n: 0, q: 0, amt: 0, last: '' }; e.n++; e.q += Number(x.qty) || 0; e.amt += Number(x.total) || 0; if (x.date > e.last) e.last = x.date; m.set(k, e); }
  return [...m.values()].sort((a, b) => b.amt - a.amt);
};

/** सारा आना-जाना एक बार में. लौटाता है: part की पहचान → { in, out, … } */
async function flows() {
  const [ins, outs] = await Promise.all([
    StockEntry.find({ dir: 'in', ...LIVE }).select('kind date code name hsn qty total mrp unitPrice discPct gstRate taxable supplier sheet source partId uom createdAt').lean(),
    PartConsumption.find({ reverted: { $ne: true } }).select('partId partNumber partName quantity totalValue unitPrice consumedAt invoiceId invoiceNumber customerName regNo work consumedBy deducted stockBefore stockAfter countOnly').lean(),
  ]);
  return { ins, outs: outs.map(o => (o.work || isWork(o.partNumber, o.partName) ? { ...o, work: true } : o)) };
}

/** part → उसकी पहचान. bill में नाम से जुड़ा हो तो partId से, नहीं तो नंबर से */
const indexParts = parts => {
  const byId = new Map(parts.map(p => [String(p._id), p])), byKey = new Map();
  for (const p of parts) for (const n of p.aliases || []) if (partKey(n)) byKey.set(partKey(n), p);              // मालिक का पक्का किया नाम सबसे पहले
  for (const p of parts) for (const k of [partKey(codeOf(p)), partKey(nameOf(p))]) if (k && !byKey.has(k)) byKey.set(k, p);
  return (id, code, name) => (id && byId.get(String(id))) || byKey.get(partKey(code)) || (!partKey(code) && byKey.get(partKey(name))) || null;
};

const sums = (F, find) => {
  const m = new Map(), at = p => { const k = String(p._id); let e = m.get(k); if (!e) m.set(k, e = { in: 0, out: 0, inAmt: 0, moves: [] }); return e; };
  for (const x of F.ins) { const p = find(x.partId, x.code, x.name); if (p) { const e = at(p); e.in += Number(x.qty) || 0; e.moves.push({ d: x.date, q: Number(x.qty) || 0, x }); e.inAmt += Number(x.total) || 0; if (!e.lastIn || x.date > e.lastIn.date) e.lastIn = x; } }
  for (const x of F.outs) { if (x.work) continue; const p = find(x.partId, x.partNumber, x.partName); if (p) { const e = at(p); e.out += Number(x.quantity) || 0; e.moves.push({ d: dayOf(x.consumedAt), q: -(Number(x.quantity) || 0), x }); if (!e.lastOut || String(x.consumedAt) > e.lastOut) e.lastOut = String(x.consumedAt); } }
  return m;
};

const inOrder = moves => [...moves].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.q > 0 === b.q > 0 ? 0 : a.q > 0 ? -1 : 1));
/** तारीख़ के क्रम से चलाओ (एक ही दिन में पहले आया, फिर लगा). लौटाता है: आज बचा, कितना बिना ख़रीद के लगा, हर चाल के बाद का stock */
const replay = moves => {
  let bal = 0, gap = 0; const after = new Map();
  for (const m of inOrder(moves)) { bal += m.q; if (bal < 0) { gap -= bal; bal = 0; } after.set(m, bal); }
  return { stock: bal, gap, after };
};
const dayOf = v => { const t = String(v || ''); if (/^\d{4}-\d\d-\d\d$/.test(t)) return t; const d = new Date(v); return Number.isNaN(+d) ? '' : new Date(+d + 330 * 60000).toISOString().slice(0, 10); };

const never = p => !p.stockSetAt && (p.est || stockOf(p) <= 0);       // कभी गिना नहीं गया

/** ख़त्म / कम / ठीक — Parts पेज, Dashboard और सहायक तीनों का एक ही नियम: सीमा भरी हो तो वह, नहीं तो 90 दिन की खपत से 15 दिन से कम का माल */
const isLowBy = (stock, min, used90) => stock > 0 && (min > 0 ? stock <= min : used90 > 0 && Math.floor(stock / (used90 / 90)) <= 15);
async function states(parts) {
  const since = new Date(Date.now() - 90 * 864e5).toISOString(), u = new Map();
  for (const r of await PartConsumption.find({ reverted: { $ne: true }, consumedAt: { $gte: since } }).select('partNumber partName quantity').lean()) { const k = keyOf(r.partNumber, r.partName); u.set(k, (u.get(k) || 0) + (Number(r.quantity) || 0)); }
  return new Map(parts.map(p => { const s = stockOf(p); return [String(p._id), isWork(codeOf(p), nameOf(p)) ? 'work' : s <= 0 ? 'out' : isLowBy(s, Number(p.minStock) || 0, u.get(partK(p)) || 0) ? 'low' : 'ok']; }));
}

/** एक part में दूसरे मिलाओ. stock न दें तो जुड़ जाता है */
async function mergeParts(keep, drop, stock) {
  const ids = drop.map(d => String(d._id)), total = stock ?? [keep, ...drop].reduce((s, p) => s + stockOf(p), 0);
  const set = { stock: total, quantity: total, mergedFrom: [...(keep.mergedFrom || []), ...drop.map(d => ({ partNo: codeOf(d), name: nameOf(d), stock: stockOf(d), at: new Date() }))] };
  const alias = [...new Set([...(keep.aliases || []), ...drop.flatMap(d => [...(d.aliases || []), ...(partKey(codeOf(d)) && partKey(codeOf(d)) !== partKey(nameOf(d)) ? [] : [nameOf(d)])])])].filter(Boolean);
  if (alias.length) set.aliases = alias;                              // बिना code वाला नाम याद रहे
  for (const f of ['hsnCode', 'category', 'mrp', 'unitPrice', 'salePrice', 'minStock', 'supplier', 'location', 'description', 'partName', 'stockSetAt'])
    if (!keep[f]) { const d = drop.find(x => x[f]); if (d) set[f] = d[f]; }
  await Part.updateOne({ _id: keep._id }, { $set: set });
  await PartConsumption.updateMany({ partId: { $in: ids } }, { $set: { partId: String(keep._id) } });
  await StockEntry.updateMany({ partId: { $in: ids } }, { $set: { partId: String(keep._id) } });
  await Part.deleteMany({ _id: { $in: drop.map(d => d._id) } });
  return total;
}

const twins = parts => {
  const g = new Map();
  for (const p of parts) { const k = partKey(codeOf(p)); if (k) g.set(k, [...(g.get(k) || []), p]); }
  return [...g.values()].filter(l => l.length > 1);
};
const rank = p => (p.stockSetAt ? 100 : 0) + (stockOf(p) > 0 ? 50 : 0) + (/^\d{5}-/.test(codeOf(p)) ? 10 : 0) + (/O/.test(codeOf(p).replace(/^.*?-/, '').slice(0, 3)) ? 0 : 5) + (Number(p.mrp) > 0 ? 3 : 0) + (nameOf(p) ? 1 : 0);

/**
 * import के बाद मिलान (बार-बार चलाना सुरक्षित):
 *  1) जो part ख़रीदे गए या bill में बार-बार लगे पर list में नहीं → list में जोड़ो
 *  2) एक ही part दो जगह (और stock सिर्फ़ एक में) → अपने-आप जोड़ दो
 *  3) जो कभी गिने नहीं गए, उनका stock तारीख़ के क्रम से हिसाब लगाकर
 */
/**
 * 🆕 💰 list का दाम = जिस दाम पर आपका Excel आज bill बना रहा है. Job_card का import सिर्फ़ नए part जोड़ता था, इसलिए दाम बदलने पर
 * ऐप में पुराना ही रह जाता था (Engine Oil 483, जबकि Excel के bill में 619) और फ़ॉर्म / जॉब कार्ड का bill कम बनता था.
 *   1) सबसे ताज़ा Excel / PDF bill वाला MRP और दाम
 *   2) उसके बाद की ख़रीद में MRP बढ़कर आया हो → वह (घटा हो तो नहीं: Washer 6 का आता है, आप 12 में लगाते हैं)
 * हाथ से या Job_card से बदला दाम (priceAt) उससे पुराने bill / ख़रीद से नहीं बदलता.
 */
async function syncPrices(ins) {
  const parts = await Part.find({}).select('partNo partNumber description partName aliases mrp unitPrice hsnCode priceAt').lean(), find = indexParts(parts), sold = new Map(), buy = new Map();
  for (const b of await Invoice.find({ invoiceType: 'service', invoiceDate: { $gte: dayOf(new Date(Date.now() - 200 * 864e5)) } }).select('invoiceDate items xl importedFrom isManualEntry').lean()) {
    if (!b.xl && !isPdf(b)) continue;                       // ऐप में बना bill list वाला ही दाम लेता है — वह सबूत नहीं
    const d = dayOf(b.invoiceDate);
    for (const i of b.items || []) {
      const mrp = Number(i.mrp), unit = Number(i.unitPrice); if (!(mrp > 0) || !(unit >= mrp * 0.7 && unit <= mrp * 1.01)) continue;
      const p = find('', i.partNo, i.description); if (!p) continue;
      const k = String(p._id); let e = sold.get(k);
      if (!e || d > e.d) sold.set(k, e = { d, n: new Map() });
      if (d === e.d) { const q = `${mrp}|${r2(unit)}`; e.n.set(q, (e.n.get(q) || 0) + 1); }             // एक दिन में दो दाम → जो ज़्यादा बार लगा
    }
  }
  for (const x of ins || await StockEntry.find({ dir: 'in', mrp: { $gt: 0 }, ...LIVE }).select('date code name partId mrp').lean()) {
    const p = Number(x.mrp) > 0 && x.date && find(x.partId, x.code, x.name); if (!p) continue;
    const k = String(p._id), e = buy.get(k); if (!e || x.date > e.d) buy.set(k, { d: x.date, mrp: Number(x.mrp) });
  }
  const ops = [];
  for (const p of parts) {
    if (isWork(codeOf(p), nameOf(p))) continue;
    const k = String(p._id), s = sold.get(k), b = buy.get(k), was = p.priceAt || ''; let now = null;
    if (s && s.d > was) { const [mrp, unit] = [...s.n].sort((x, y) => y[1] - x[1])[0][0].split('|').map(Number); now = { d: s.d, mrp, unit }; }
    if (b && b.d > was && b.d >= (now?.d || '') && b.mrp > (now?.mrp || Number(p.mrp) || 0)) now = { d: b.d, mrp: b.mrp, unit: r2(b.mrp * 0.893) };
    if (now && (Math.abs((Number(p.mrp) || 0) - now.mrp) > 0.01 || Math.abs((Number(p.unitPrice) || 0) - now.unit) > Math.max(0.05, now.unit * 0.004)))
      ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: { mrp: now.mrp, unitPrice: now.unit, priceAt: now.d } } } });
  }
  if (ops.length) await Part.bulkWrite(ops, { ordered: false });
  return ops.length;
}
// server चालू होते ही एक बार — दोबारा import किए बिना भी दाम ठीक हो जाएँ
if (mongoose.connection && mongoose.connection.once) mongoose.connection.once('open', () => setTimeout(() => serial(() => syncPrices()).then(n => n && console.log(`💰 ${n} part का दाम ताज़ा`)).catch(e => console.error('parts दाम:', e.message)), 8000));

async function settle() {
  const out = { created: 0, merged: 0, filled: 0, qty: 0, short: [] };
  await freeIndex();
  let parts = await Part.find({}).lean(); const F = await flows();

  // 1) list
  let find = indexParts(parts); const want = new Map();
  const ask = (code, name, more) => { const k = keyOf(code, name); if (!k) return; const e = want.get(k) || { n: 0, code: '', name: '' }; e.n += more.buy ? 2 : 1; if (!e.date || more.date >= e.date) Object.assign(e, { ...more, code: code || e.code, name: name || e.name }); want.set(k, e); };
  for (const x of F.ins) if (!find(x.partId, x.code, x.name)) ask(x.code, x.name, { buy: true, date: x.date, hsn: x.hsn, mrp: x.mrp, unit: x.unitPrice, gst: x.gstRate, acc: x.kind === 'acc', supplier: x.supplier });
  for (const x of F.outs) if (!x.work && !find(x.partId, x.partNumber, x.partName)) ask(x.partNumber, x.partName, { date: '', unit: x.unitPrice, sold: true });
  const fresh = [];
  for (const e of want.values()) {
    if (e.n < 2) continue;                                            // एक बार लगा, कभी ख़रीदा नहीं (बाहर का part) — list न भरो
    const mrp = Number(e.mrp) || (e.n >= 2 && e.sold ? Math.round((Number(e.unit) || 0) / 0.893) : 0);      // Excel: Unit Price = MRP − 10.7%
    fresh.push({ partNo: e.code || '', partNumber: e.code || '', description: e.name || e.code, partName: e.name || e.code, hsnCode: e.hsn || '', category: e.acc ? 'Accessory' : autoDetectCategory(e.hsn, e.name),
      mrp, unitPrice: r2(e.mrp ? mrp * 0.893 : e.unit), gstRate: Number(e.gst) || 18, supplier: e.supplier || '', stock: 0, quantity: 0, est: true });
  }
  for (let i = 0; i < fresh.length; i += 200) {
    const l = fresh.slice(i, i + 200);
    // 🆕 एक-दो part न बनें तो भी बाक़ी सबका stock निकले (पहले पूरा हिसाब यहीं रुक जाता था)
    try { await Part.insertMany(l, { ordered: false }); out.created += l.length; } catch (e) { const n = e.insertedDocs?.length ?? e.result?.insertedCount ?? 0; out.created += n; out.failed = (out.failed || 0) + l.length - n; require('./errorLog').note('server', 'parts की सूची बनाना', e.message); console.error('[settle] parts:', e.message); }
  }
  if (fresh.length) parts = await Part.find({}).lean();

  // 2) एक ही part दो बार
  for (const l of twins(parts)) {
    const s = [...l].sort((a, b) => rank(b) - rank(a)), real = s.filter(p => !never(p));
    if (real.length > 1) continue;                                    // दोनों में अपनी-अपनी गिनती है → मालिक पेज पर देखकर जोड़ें
    const keep = real[0] || s[0]; await mergeParts(keep, s.filter(p => p !== keep), stockOf(keep)); out.merged += l.length - 1;
  }
  // जिसका "Part No" असल में नाम ही है (Job_card में ऐसी पंक्तियाँ हैं: "ENGINEOILILIN 900ML5W30MA") → असली code वाले part में
  const real = new Map();
  for (const x of [...F.ins.map(x => [x.name, x.code]), ...F.outs.map(x => [x.partName, x.partNumber])]) { const n = partKey(x[0]), c = partKey(x[1]); if (n && c && n !== c && /\d{3}/.test(c) && !real.has(n)) real.set(n, c); }
  if (out.merged) parts = await Part.find({}).lean();
  const byCode = new Map(parts.map(p => [partKey(codeOf(p)), p]));
  let fixed = 0;
  for (const p of parts) {
    const c = partKey(codeOf(p)); if (!c || c !== partKey(nameOf(p)) || !never(p)) continue;
    const keep = byCode.get(real.get(c)); if (!keep || keep === p) continue;
    await mergeParts(keep, [p], stockOf(keep)); fixed++;
  }
  if (fixed) { out.merged += fixed; parts = await Part.find({}).lean(); }

  // 3) stock (सिर्फ़ जो कभी गिने नहीं गए)
  find = indexParts(parts); const S = sums(F, find), now = new Date(), ops = [];
  for (const p of parts) {
    if (!never(p)) continue;
    const e = S.get(String(p._id)) || { in: 0, out: 0, moves: [] }, { stock, gap } = replay(e.moves);
    if (gap >= 3) out.short.push({ code: codeOf(p), name: nameOf(p), in: e.in, out: e.out, gap });
    const set = {}, b = e.lastIn;
    if (!(p.est === true && stockOf(p) === stock)) { Object.assign(set, { stock, quantity: stock, est: true, stockAsOf: p.stockAsOf || now }); out.filled++; out.qty += stock; }
    // bill से बना part — ख़रीद मिल गई तो MRP, HSN, category वहीं से
    if (b && !Number(p.mrp) && Number(b.mrp)) Object.assign(set, { mrp: Number(b.mrp), unitPrice: r2(Number(b.mrp) * 0.893) });
    if (b && !p.hsnCode && b.hsn) set.hsnCode = b.hsn;
    if (b && (p.category || 'Other') === 'Other') { const c = b.kind === 'acc' ? 'Accessory' : autoDetectCategory(b.hsn, nameOf(p) || b.name); if (c !== 'Other') set.category = c; }
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: set } } });
  }
  if (ops.length) await Part.bulkWrite(ops, { ordered: false });
  out.prices = await syncPrices(F.ins);
  out.short.sort((a, b) => b.gap - a.gap);
  return out;
}

// ── बिना Part No वाली ख़रीद (Akash sheet) — कौन-सा part? सुझाव आपके ही bill से मिलाकर निकले हैं, जोड़ना मालिक के हाथ में ──
const GUESS = [
  [/OIL FILTER/i, '15412-K0N-D01'], [/AIR FILTER.*ACT/i, '17210-K0L-D00'], [/AIR FILTER/i, '17220-K0N-D00'], [/BR(EA|A)KE? (SHUE|SHOW|SHOE)/i, '06430-KWP-900'],
  [/(CAPLING|COUPLING)/i, '06410-K67-900'], [/FOOT ?REST RUB/i, '50661-K0N-D00'], [/FAN BELT/i, '23100-K0L-D01'],
];
const guess = (name, parts) => { const g = GUESS.find(([re]) => re.test(name)); return g ? parts.find(p => partKey(codeOf(p)) === partKey(g[1])) || null : null; };
const isAcc = (p, e) => p.category === 'Accessory' || (!!e?.moves?.length && e.moves.some(m => m.q > 0 && m.x.kind === 'acc'));

module.exports = { SHEETS, supOf, sheetOf, bySupplier, guess, isAcc, inOrder, states, replay, dayOf, flows, indexParts, sums, twins, never, rank, mergeParts, settle, syncPrices, codeOf, nameOf, keyOf, partK, r2, rowDeducted };
