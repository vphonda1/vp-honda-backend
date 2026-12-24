// ════════════════════════════════════════════════════════════════════════════
// routes/inventory.js — 🆕 📦 पार्ट्स इन्वेंटरी (Parts पेज का डैशबोर्ड, आना-जाना, गाड़ी-वार सर्विस)
// server.js में:  app.use('/api/inventory', require('./routes/inventory'));
//   GET  /                 पूरी तस्वीर: हर part का आया / लगा / बचा, महीने-वार, आज क्या हुआ, कहाँ से बदलता है
//   GET  /moves?id= | ?q=&dir=&page=      एक part का या पूरे स्टॉक का आना-जाना, नया ऊपर
//   GET  /vehicles?q=&page=   गाड़ी-वार सर्विस: 1st, 2nd, 3rd… कौन-से parts लगे
//   GET  /register?kind=parts|acc   Excel की पूरी ख़रीद sheet + सारांश: क्या ख़रीदा, क्या ज़्यादा लगा, कुल कितने का
//   POST /solo                { id }   "यह अलग ही चीज़ है"                                               (मालिक)
//   POST /settle              import के बाद मिलान (list बने, एक जैसे जुड़ें, stock का हिसाब)   (मालिक)
//   POST /merge               { keep, drop:[], stock }   एक ही part के दो नाम जोड़ो                 (मालिक)
// नियम: utils/inventory.js
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const Part     = require('../models/Part');
const Invoice  = require('../models/Invoice');
const Customer = require('../models/Customer');
const StockEntry = require('../models/StockEntry');
const V        = require('../utils/inventory');
const K        = require('../utils/billKey');
const { serial, stockOf, partKey, isWork, saneQty } = require('../utils/partStock');
const { keep, clear } = require('../utils/reminderData');

const isOwner = req => !req.auth || req.auth.role === 'admin';
const wrap = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) { if (!e.http) console.error('[inventory]', req.path, e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।' }); }
};
const mustOwner = req => { if (!isOwner(req)) throw Object.assign(new Error('🔒 यह सिर्फ़ मालिक कर सकते हैं।'), { http: 403 }); };
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const back = n => new Date(Date.now() + 330 * 60000 - n * 864e5).toISOString().slice(0, 10);

/** यह चाल कहाँ से आई */
const srcIn  = x => (x.source === 'excel' ? 'excel-in' : x.kind === 'acc' ? 'form-acc' : 'form');
const srcOut = x => (/^USE-/.test(x.invoiceId) ? 'use' : /^SALE-/.test(x.invoiceId) ? 'sale' : /PDF/i.test(x.consumedBy) ? 'pdf' : x.consumedBy === 'Excel' || x.consumedBy === 'गिनती मिलान' ? 'excel-out' : 'bill');
const moveIn  = (x, owner) => ({ d: x.date, q: Number(x.qty) || 0, code: x.code, name: x.name, who: V.supOf(x), src: srcIn(x), ...(owner ? { amt: x.total } : {}) });
const moveOut = x => ({ d: V.dayOf(x.consumedAt), q: -(Number(x.quantity) || 0), code: x.partNumber, name: x.partName, who: x.customerName || x.invoiceNumber || '', reg: x.regNo || '', bill: /^(USE|SALE)-/.test(x.invoiceId) ? '' : x.invoiceNumber, billId: /^(USE|SALE)-/.test(x.invoiceId) ? '' : x.invoiceId, src: srcOut(x), amt: x.totalValue });

// 🆕 ⚡ सारे parts और उनका आना-जाना एक बार पढ़कर याद; कुछ भी सेव होते ही ताज़ा (utils/reminderData.js keep)
const raw = () => keep('inv:raw', () => Promise.all([Part.find({}).lean(), V.flows()]));
router.get('/', wrap(async (req, res) => { const owner = isOwner(req); res.json(await keep(`inv:${owner}`, () => board(owner))); }));
async function board(owner) {
  const [parts, F] = await raw();
  const find = V.indexParts(parts), S = V.sums(F, find), d90 = back(90), d30 = back(30), now = today();
  const rows = parts.map(p => {
    const e = S.get(String(p._id)) || { in: 0, out: 0, moves: [] }, last = e.moves.reduce((m, x) => (x.q < 0 && x.d > m ? x.d : m), ''), used90 = e.moves.reduce((s, x) => (x.q < 0 && x.d >= d90 ? s - x.q : s), 0);
    const work = isWork(V.codeOf(p), V.nameOf(p)), stock = stockOf(p), min = Number(p.minStock) || 0, day = used90 / 90;
    return { id: String(p._id), code: V.codeOf(p), name: V.nameOf(p), cat: p.category || 'Other', hsn: p.hsnCode || '', mrp: V.r2(p.mrp), price: V.r2(p.unitPrice), stock, min, est: !!p.est && !p.stockSetAt, counted: p.stockSetAt ? V.dayOf(p.stockSetAt) : '',
      in: e.in, out: e.out, used90, last, lastIn: e.lastIn?.date || '', ...(e.lastIn ? { sup: V.supOf(e.lastIn), sups: [...new Set(e.moves.filter(m => m.q > 0).map(m => V.supOf(m.x)))] } : {}), ...(owner && e.lastIn ? { cost: V.r2((Number(e.lastIn.total) || 0) / (Number(e.lastIn.qty) || 1)) } : {}), ...(work ? { work: true } : {}),
      days: day > 0 ? Math.floor(stock / day) : null, ...(p.mergedFrom?.length ? { merged: p.mergedFrom.map(m => m.partNo || m.name) } : {}) };
  });
  // महीने-वार और "कहाँ से बदला"
  const mon = new Map(), at = m => { let e = mon.get(m); if (!e) mon.set(m, e = { m, in: 0, out: 0, buy: 0, sell: 0 }); return e; }, from = {}, add = (k, q) => { const e = from[k] = from[k] || { n: 0, q: 0 }; e.n++; e.q += q; };
  for (const x of F.ins) { const e = at(String(x.date).slice(0, 7)); e.in += Number(x.qty) || 0; e.buy += Number(x.total) || 0; if (x.date >= d30) add(srcIn(x), Number(x.qty) || 0); }
  const work = new Map();
  for (const x of F.outs) {
    const d = V.dayOf(x.consumedAt), q = Number(x.quantity) || 0;
    if (x.work) { const k = /CONSU|CONSE|COSU/i.test(x.partNumber + x.partName) ? 'Consumable' : /WASH|^WS/i.test(x.partNumber + x.partName) ? 'धुलाई' : /LABOU?R/i.test(x.partNumber + x.partName) ? 'मज़दूरी' : /CHN|CHAIN/i.test(x.partNumber + x.partName) ? 'Chain cleaning' : 'सर्विस चार्ज', w = work.get(k) || { name: k, q: 0, amt: 0 }; w.q += q; w.amt += Number(x.totalValue) || 0; work.set(k, w); continue; }
    const e = at(d.slice(0, 7)); e.out += q; e.sell += Number(x.totalValue) || 0; if (d >= d30) add(srcOut(x), q);
  }
  const recent = [...F.ins.filter(x => x.date >= d30).map(x => moveIn(x, owner)), ...F.outs.filter(x => !x.work && V.dayOf(x.consumedAt) >= d30).map(moveOut)].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)).slice(0, 12);
  const T = V.twins(parts).map(l => l.sort((a, b) => V.rank(b) - V.rank(a)).map(p => ({ id: String(p._id), code: V.codeOf(p), name: V.nameOf(p), stock: stockOf(p), mrp: Number(p.mrp) || 0 })));
  return { today: now, owner, parts: rows, months: [...mon.values()].filter(x => /^\d{4}-\d\d$/.test(x.m)).sort((a, b) => (a.m < b.m ? -1 : 1)).slice(-12).map(x => ({ ...x, buy: owner ? Math.round(x.buy) : undefined, sell: Math.round(x.sell) })),
    from, work: [...work.values()].map(w => ({ ...w, amt: Math.round(w.amt) })), recent, twins: T };
}

router.get('/moves', wrap(async (req, res) => {
  const owner = isOwner(req), size = 50, page = Math.max(1, Number(req.query.page) || 1), [parts, F] = await raw();
  if (req.query.id) {
    const p = parts.find(x => String(x._id) === String(req.query.id));
    if (!p) return res.status(404).json({ error: 'यह part नहीं मिला' });
    const e = V.sums(F, V.indexParts(parts)).get(String(p._id)) || { in: 0, out: 0, moves: [] }, est = p.est && !p.stockSetAt, setDay = p.stockSetAt ? V.dayOf(p.stockSetAt) : '';
    const list = V.inOrder(e.moves).reverse().map(m => ({ m, ...(m.q > 0 ? moveIn(m.x, owner) : moveOut(m.x)) }));
    if (est) { const { after } = V.replay(e.moves); list.forEach(x => { x.bal = after.get(x.m); }); }
    else { let bal = stockOf(p); for (const x of list) { if (setDay && x.d < setDay) break; x.bal = bal; bal -= x.q; } }        // गिनती वाले दिन तक पीछे चलो
    const b = e.lastIn, last = b ? { unit: b.unitPrice, disc: b.discPct || 0, gst: b.gstRate || 0, mrp: b.mrp || 0, supplier: b.supplier ? V.supOf(b) : '', date: b.date, uom: b.uom || 'Nos' } : null;
    return res.json({ last, acc: V.isAcc(p, e), mrp: Number(p.mrp) || 0, gst: Number(p.gstRate) || 18, hsn: p.hsnCode || '', aliases: p.aliases || [], part: { id: String(p._id), code: V.codeOf(p), name: V.nameOf(p), stock: stockOf(p), est, counted: setDay }, in: e.in, out: e.out, gap: est ? V.replay(e.moves).gap : 0, total: list.length, list: list.slice(0, 400).map(({ m, ...x }) => x) });
  }
  const q = String(req.query.q || '').trim().toUpperCase(), qk = partKey(q), dir = req.query.dir;
  const hit = x => !q || (qk.length > 1 && partKey(x.code).includes(qk)) || [x.name, x.who, x.reg, x.bill].some(v => String(v || '').toUpperCase().includes(q));
  const list = [...(dir === 'out' ? [] : F.ins.map(x => moveIn(x, owner))), ...(dir === 'in' ? [] : F.outs.filter(x => !x.work).map(moveOut))].filter(hit).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : a.q - b.q));
  res.json({ total: list.length, page, pages: Math.max(1, Math.ceil(list.length / size)), in: list.reduce((s, x) => s + (x.q > 0 ? x.q : 0), 0), out: list.reduce((s, x) => s - (x.q < 0 ? x.q : 0), 0), list: list.slice((page - 1) * size, page * size) });
}));

// ── 🏍️ गाड़ी-वार सर्विस ─────────────────────────────────────────────────────────
// एक गाड़ी के कई bill. bill में कभी गाड़ी नंबर होता है, कभी chassis, कभी बिक्री का S No — तीनों से एक ही गाड़ी पहचानो
async function vehicles() {
  const [bills, custs] = await Promise.all([
    Invoice.find({ invoiceType: { $nin: ['vehicle', 'sales'] } }).select('invoiceNumber invoiceType invoiceDate svcDate customerName customerPhone vehicle regNo frameNo saleNo serviceNumber serviceKm serviceType totals totalAmount grandTotal items parts needsNo importedFrom isManualEntry').lean(),
    Customer.find({}).select('sNo chassisNo registrationNo customerName name phone vehicleModel invoiceDate').lean(),
  ]);
  const saleNo = new Map(custs.filter(c => c.sNo).map(c => [K.noKey(c.sNo), c])), saleFr = new Map(custs.filter(c => K.frameKey(c.chassisNo)).map(c => [K.frameKey(c.chassisNo), c]));
  const root = new Map(), top = k => { let r = k; while (root.get(r) !== r) r = root.get(r); while (root.get(k) !== r) { const n = root.get(k); root.set(k, r); k = n; } return r; }, join = ks => { ks.forEach(k => root.has(k) || root.set(k, k)); ks.slice(1).forEach(k => root.set(top(k), top(ks[0]))); };
  const keyed = [];
  for (const b of bills) {
    if (K.typeOf(b) !== 'service' || (K.isJunkNo(b) && !K.itemsOf(b).length)) continue;
    const c = saleNo.get(K.noKey(b.saleNo)) || saleFr.get(K.frameKey(b.frameNo)), fr = K.frameKey(b.frameNo) || K.frameKey(c?.chassisNo), reg = K.regKey(b.regNo), okReg = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(reg) ? reg : '';
    const ks = [fr && `f:${fr}`, okReg && `r:${okReg}`].filter(Boolean);
    if (!ks.length) ks.push(`p:${K.phoneOf(b)}|${K.nameOf(b)}`);
    join(ks); keyed.push({ b, k: ks[0], c });
  }
  const g = new Map();
  for (const x of keyed) { const r = top(x.k); g.set(r, [...(g.get(r) || []), x]); }
  return [...g.entries()].map(([key, l]) => {
    l.sort((a, b) => (K.countDay(a.b) < K.countDay(b.b) ? -1 : 1));
    const pick = f => { for (let i = l.length - 1; i >= 0; i--) if (String(l[i].b[f] || '').trim()) return l[i].b[f]; return ''; }, c = l.map(x => x.c).find(Boolean);
    const visits = l.map(({ b }, i) => ({ n: i + 1, id: String(b._id), bill: b.invoiceNumber, d: K.countDay(b), svc: Number(b.serviceNumber) || null, km: Number(b.serviceKm) || 0, type: b.serviceType || '', total: Math.round(K.amountOf(b)),
      parts: K.itemsOf(b).map(i2 => ({ code: i2.partNo || '', name: i2.description || i2.partName || '', q: saneQty(i2), ...(isWork(i2.partNo, i2.description) ? { work: true } : {}) })) }));
    return { key, name: pick('customerName') || c?.customerName || '', phone: pick('customerPhone') || c?.phone || '', vehicle: pick('vehicle') || c?.vehicleModel || '', reg: K.regKey(pick('regNo')) || K.regKey(c?.registrationNo), frame: String(pick('frameNo') || c?.chassisNo || ''), sale: c?.sNo || '', sold: c?.invoiceDate || '', count: visits.length, last: visits[visits.length - 1].d, spent: visits.reduce((s, v) => s + v.total, 0), visits: visits.reverse() };
  });
}

router.get('/vehicles', wrap(async (req, res) => {
  const all = await keep('inv:veh', vehicles), q = String(req.query.q || '').trim().toUpperCase(), qk = q.replace(/[^A-Z0-9]/g, ''), size = 20, page = Math.max(1, Number(req.query.page) || 1), most = req.query.sort === 'most';
  const list = all.filter(v => !q || (qk && [v.reg, v.frame, v.phone, v.sale].some(x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '').includes(qk))) || String(v.name).toUpperCase().includes(q) || String(v.vehicle).toUpperCase().includes(q) || v.visits.some(x => String(x.bill) === q))
    .sort((a, b) => (most ? b.count - a.count : 0) || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  const by = {}; for (const v of all) { const k = v.count >= 4 ? '4+' : String(v.count); by[k] = (by[k] || 0) + 1; }
  res.json({ total: list.length, page, pages: Math.max(1, Math.ceil(list.length / size)), vehicles: all.length, bills: all.reduce((s, v) => s + v.count, 0), by, list: list.slice((page - 1) * size, page * size) });
}));

// ── 🔩 / 🎁 ख़रीद की पूरी sheet और उसका सारांश ────────────────────────────────────────
router.get('/register', wrap(async (req, res) => { const owner = isOwner(req), kind = req.query.kind === 'acc' ? 'acc' : 'parts'; res.json(await keep(`reg:${kind}:${owner}`, () => register(kind, owner))); }));
async function register(kind, owner) {
  const now = today(), m0 = now.slice(0, 7);
  const [[parts, F], buys] = await Promise.all([raw(), StockEntry.find({ kind, dir: 'in', undone: { $ne: true } }).select('-__v -updatedAt -xKey').lean()]);
  const find = V.indexParts(parts), S = V.sums(F, find), d90 = back(90), acc = kind === 'acc', mon = new Map(), at = m => { let e = mon.get(m); if (!e) mon.set(m, e = { m, in: 0, amt: 0, out: 0, sell: 0 }); return e; };
  const mine = parts.filter(p => !isWork(V.codeOf(p), V.nameOf(p)) && V.isAcc(p, S.get(String(p._id))) === acc), ids = new Set(mine.map(p => String(p._id))), sold = new Map();
  for (const x of buys) { const e = at(String(x.date).slice(0, 7)); e.in += Number(x.qty) || 0; e.amt += Number(x.total) || 0; }
  for (const x of F.outs) { if (x.work) continue; const p = find(x.partId, x.partNumber, x.partName); if (!p || !ids.has(String(p._id))) continue; const e = at(V.dayOf(x.consumedAt).slice(0, 7)), v = Number(x.totalValue) || 0; e.out += Number(x.quantity) || 0; e.sell += v; sold.set(String(p._id), (sold.get(String(p._id)) || 0) + v); }
  const items = mine.map(p => { const e = S.get(String(p._id)) || { in: 0, out: 0, inAmt: 0, moves: [] };
    return { id: String(p._id), code: V.codeOf(p), name: V.nameOf(p), stock: stockOf(p), est: !!p.est && !p.stockSetAt, mrp: V.r2(p.mrp), in: e.in, out: e.out, used90: e.moves.reduce((s, m) => (m.q < 0 && m.d >= d90 ? s - m.q : s), 0), last: e.lastIn?.date || '', ...(owner ? { amt: Math.round(e.inAmt) } : {}), sell: Math.round(sold.get(String(p._id)) || 0) }; }).filter(x => x.in || x.out || x.stock);
  const by = V.bySupplier(buys);
  const cut = x => (owner ? x : { ...x, amt: undefined }), sum = (l, f) => l.reduce((s, x) => s + (Number(x[f]) || 0), 0), cur = mon.get(m0) || { in: 0, amt: 0, out: 0, sell: 0 };
  const SL = owner ? await require('../utils/suranaLinks').load() : null;      // 🆕 यह पंक्ति सुराना के किस bill में है
  const rows = buys.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : new Date(b.createdAt || 0) - new Date(a.createdAt || 0))).map(x => { const p = find(x.partId, x.code, x.name); return { id: String(x._id), part: p ? String(p._id) : '', d: x.date, code: x.code || '', name: x.name || '', as: p && !x.code && V.codeOf(p) ? V.codeOf(p) : '', hsn: x.hsn || '', mrp: x.mrp || 0, qty: x.qty, uom: x.uom || '', sheet: x.source === 'app' ? '' : V.sheetOf(x), supplier: V.supOf(x), bill: x.billNo || '', remark: x.remark || '', app: x.source === 'app',
    ...(owner ? { unit: x.unitPrice || 0, disc: x.discPct || 0, discAmt: x.discAmt || 0, taxable: x.taxable || 0, gst: x.gst || 0, gstRate: x.gstRate || 0, total: x.total || 0 } : {}), ...(SL?.buys.has(String(x._id)) ? { sb: [SL.buys.get(String(x._id)).no, SL.buys.get(String(x._id)).st] } : {}) }; });
  const loose = !owner || acc ? [] : mine.filter(p => !partKey(V.codeOf(p)) && !p.solo && (S.get(String(p._id))?.in || 0) > 0).map(p => { const g = V.guess(V.nameOf(p), parts), e = S.get(String(p._id)), t = g && (S.get(String(g._id)) || { in: 0, out: 0 }); return { id: String(p._id), name: V.nameOf(p), in: e.in, guess: g ? { id: String(g._id), code: V.codeOf(g), name: V.nameOf(g), in: t.in, out: t.out } : null }; }).sort((a, b) => !!b.guess - !!a.guess || b.in - a.in);
  return { kind, owner, today: now, total: { rows: buys.length, in: sum(buys, 'qty'), ...(owner ? { amt: Math.round(sum(buys, 'total')), month: Math.round(cur.amt) } : {}), out: sum(items, 'out'), sell: sum(items, 'sell'), stock: sum(items, 'stock'), worth: Math.round(items.reduce((s, x) => s + x.stock * x.mrp, 0)), kinds: items.length, monthIn: cur.in, monthOut: cur.out, last: rows[0]?.d || '' },
    months: [...mon.values()].filter(x => /^\d{4}-\d\d$/.test(x.m)).sort((a, b) => (a.m < b.m ? -1 : 1)).map(x => cut({ ...x, amt: Math.round(x.amt), sell: Math.round(x.sell) })), by: by.map(x => cut({ ...x, amt: Math.round(x.amt) })), sheets: V.SHEETS[kind], items, rows, loose };
}

router.post('/solo', wrap(async (req, res) => { mustOwner(req); await Part.updateOne({ _id: String(req.body?.id || '') }, { $set: { solo: true } }); clear(); res.json({ ok: true }); }));

router.post('/settle', wrap(async (req, res) => { mustOwner(req); res.json({ ok: true, ...(await serial(() => V.settle())) }); }));

router.post('/merge', wrap(async (req, res) => {
  mustOwner(req);
  const { keep, drop, stock } = req.body || {};
  const out = await serial(async () => {
    const parts = await Part.find({ _id: { $in: [keep, ...(Array.isArray(drop) ? drop : [])] } }).lean(), k = parts.find(p => String(p._id) === String(keep)), d = parts.filter(p => p !== k);
    if (!k || !d.length) throw Object.assign(new Error('दोनों part नहीं मिले — पेज ताज़ा करें।'), { http: 404 });
    if (d.some(p => partKey(V.codeOf(p)) && partKey(V.codeOf(p)) !== partKey(V.codeOf(k)))) throw Object.assign(new Error('इनके Part No अलग हैं — ये एक part नहीं।'), { http: 400 });
    const n = Number(stock), est = V.never(k) && d.every(V.never);          // कोई गिना नहीं गया → जोड़कर हिसाब फिर से
    return V.mergeParts(k, d, stock != null && stock !== '' && Number.isInteger(n) && n >= 0 ? n : est ? 0 : undefined).then(async t => { if (!est) return t; await V.settle(); return stockOf(await Part.findById(k._id).lean() || {}); });
  });
  res.json({ ok: true, stock: out });
}));

// ── 🏍️ गाड़ी की तस्वीर से part code 🆕 (नियम: utils/partFit.js) ─────────────────────────────
//   GET /fit?f=&t=      मॉडल, और चुनी गाड़ी के parts हिस्से-वार          POST /fit { f, z, partId, code, name, ok }   "इसमें यही लगता है" / "यह इसका नहीं"
//   GET /photos?f=      अपनी फ़ोटो · POST /photo { f, title, url, w, h } · POST /photo/:id/pins { pins } · DELETE /photo/:id (मालिक)
const F = require('../utils/partFit'), { Photo, Fit } = require('../models/PartDemand'), short = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), bad = m => { throw Object.assign(new Error(m), { http: 400 }); };
const mayTeach = req => { if (!isOwner(req) && !['parts', 'service'].some(k => req.auth.keys?.has(k))) throw Object.assign(new Error('🔒 यह Parts या सर्विस वाले ही कर सकते हैं।'), { http: 403 }); return isOwner(req) ? 'मालिक' : req.auth.name || 'स्टाफ़'; };
router.get('/fit', wrap(async (req, res) => res.json(await F.fit(short(req.query.f, 12), short(req.query.t, 6)))));
router.post('/fit', wrap(async (req, res) => {
  const b = req.body || {}, by = mayTeach(req), f = F.FAM[b.f] ? b.f : bad('पहले गाड़ी चुनें।'), partId = /^[0-9a-f]{24}$/i.test(b.partId || '') ? String(b.partId) : '', code = short(b.code, 40).toUpperCase(), name = short(b.name, 90); if (!partId && !code) bad('Part No भरें।'); const key = `${f}|${partId || partKey(code) || code}`;
  if (b.ok === null) await Fit.deleteOne({ key }); else await Fit.updateOne({ key }, { $set: { f, z: F.ZONES[b.z] ? b.z : F.zoneOf(code, name), partId, code, name, ok: b.ok !== false, note: short(b.note, 80), by } }, { upsert: true }); clear(); res.json({ ok: true });
}));
const pinsOf = l => (Array.isArray(l) ? l : []).slice(0, 120).map(p => ({ x: Number(p.x), y: Number(p.y), partId: /^[0-9a-f]{24}$/i.test(p.partId || '') ? String(p.partId) : '', code: short(p.code, 40).toUpperCase(), name: short(p.name, 90) })).filter(p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && (p.code || p.name));
const photoOut = p => ({ id: String(p._id), f: p.f, title: p.title, url: p.url, w: p.w, h: p.h, pins: p.pins || [], by: p.by });
router.get('/photos', wrap(async (req, res) => res.json((await Photo.find({ f: short(req.query.f, 12) }).sort({ createdAt: 1 }).limit(60).lean()).map(photoOut))));
router.post('/photo', wrap(async (req, res) => { const b = req.body || {}, by = mayTeach(req); if (!F.FAM[b.f]) bad('पहले गाड़ी चुनें।'); if (!/^https:\/\/res\.cloudinary\.com\/[\w./%-]+$/.test(String(b.url || ''))) bad('फ़ोटो नहीं पहुँची, दोबारा चुनें।'); const p = await Photo.create({ f: b.f, title: short(b.title, 60), url: String(b.url).slice(0, 400), w: Number(b.w) || 0, h: Number(b.h) || 0, by, pins: [] }); res.status(201).json(photoOut(p.toObject ? p.toObject() : p)); }));
router.post('/photo/:id/pins', wrap(async (req, res) => { mayTeach(req); const id = /^[0-9a-f]{24}$/i.test(req.params.id) ? req.params.id : bad('फ़ोटो नहीं मिली।'), p = await Photo.findById(id).lean(); if (!p) throw Object.assign(new Error('यह फ़ोटो नहीं मिली, शायद हट गई।'), { http: 404 }); const pins = pinsOf(req.body?.pins); if (!isOwner(req) && pins.length < (p.pins || []).length) throw Object.assign(new Error('🔒 निशान सिर्फ़ मालिक हटा सकते हैं।'), { http: 403 }); await Photo.updateOne({ _id: id }, { $set: { pins, ...(req.body?.title !== undefined ? { title: short(req.body.title, 60) } : {}) } }); res.json(photoOut({ ...p, pins, title: req.body?.title !== undefined ? short(req.body.title, 60) : p.title })); }));
router.delete('/photo/:id', wrap(async (req, res) => { mustOwner(req); if (/^[0-9a-f]{24}$/i.test(req.params.id)) await Photo.deleteOne({ _id: req.params.id }); res.json({ ok: true }); }));

router.board = owner => keep(`inv:${owner}`, () => board(owner));      // 🆕 routes/demand.js: मँगाने की सूची भी इसी हिसाब से
module.exports = router;
