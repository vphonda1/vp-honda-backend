// ════════════════════════════════════════════════════════════════════════════
// routes/stockEntry.js — 🆕 🔩 Parts और 🎁 Accessories के फ़ॉर्म
// server.js में:  app.use('/api/entry/stock', require('./routes/stockEntry'));   (/api/entry से पहले)
//   GET  /options?kind=   list, पिछली ख़रीद का दाम/छूट, supplier, remark
//   GET  /recent?kind=    हाल की entries
//   GET  /sheet?kind=&m=2026-12   🆕 उस महीने की सारी entries, Excel की sheet जैसी (Excel वाली + ऐप वाली)
//   GET  /left?kind=      ऐप से डाली, Excel में अभी नहीं: हर sheet का एक ही copy (मालिक)
//   POST /count           { kind, lines:[{ partId, code, name, qty }] }  दुकान की गिनती (ख़रीद नहीं)
//   POST /                { formId, kind, dir:'in'|'out', date, supplier, billNo, lines[], reason, customerName, regNo }
//   POST /undo            { group } या { id } (एक ही पंक्ति)        POST /in-excel  { group | groups }  (हाथ से Excel में डाल दी)
//   POST /excel           { parts:[], acc:[] }  Excel की Parts / AcS_SUR sheet (मालिक)
// नियम: utils/stockEntry.js · utils/partStock.js
// ════════════════════════════════════════════════════════════════════════════
const router     = require('express').Router();
const Part       = require('../models/Part');
const StockEntry = require('../models/StockEntry');
const E          = require('../utils/stockEntry');
const S          = require('../utils/saleSync');
const { settle, sheetOf, supOf } = require('../utils/inventory');         // 🆕 import के बाद: list बने, एक जैसे जुड़ें, stock का हिसाब
const { hiOf } = require('../utils/partFit');        // 🆕 "ELEMENTAI R/C" → Air filter
const { serial, partKey, stockOf, loadParts, applyBill, revertBills } = require('../utils/partStock');

const fail = (http, message, extra) => Object.assign(new Error(message), { http, extra });
const wrap = fn => async (req, res) => {
  try { await fn(req, res, req.body || {}); }
  catch (e) {
    if (!e.http) console.error('[stock-entry]', req.path, e.message);
    res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।', ...(e.extra || {}) });
  }
};
const isOwner = req => !req.auth || req.auth.role === 'admin';
const by = req => (isOwner(req) ? 'मालिक' : req.auth.name || 'स्टाफ़');
const mustOwner = req => { if (!isOwner(req)) throw fail(403, '🔒 यह सिर्फ़ मालिक कर सकते हैं।'); };
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = v => { const n = Number(String(v ?? '').replace(/[₹,\s]/g, '')); return Number.isFinite(n) ? E.r2(n) : 0; };
const kindOf = v => (v === 'acc' ? 'acc' : 'parts');
const LIVE = { undone: { $ne: true } };

router.get('/options', wrap(async (req, res) => {
  const kind = kindOf(req.query.kind);
  const [parts, buys] = await Promise.all([
    Part.find({}).select('partNo partNumber description partName hsnCode category mrp unitPrice gstRate stock quantity').lean(),
    StockEntry.find({ kind, dir: 'in', ...LIVE }).select('date code name hsn mrp unitPrice qty uom discPct gstRate supplier remark').sort({ date: -1 }).limit(1500).lean(),
  ]);
  const last = new Map(), times = new Map(), each = new Map(), often = f => { const m = new Map(); buys.forEach(b => b[f] && m.set(b[f], (m.get(b[f]) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]).map(x => x[0]); };
  for (const b of buys) for (const k of [partKey(b.code), partKey(b.name)]) if (k) { if (!last.has(k)) last.set(k, b); times.set(k, (times.get(k) || 0) + 1); const w = each.get(k) || {}, who = supOf(b); if (!w[who]) { w[who] = b; each.set(k, w); } }
  const pick = b => (b ? { unit: b.unitPrice, disc: b.discPct, gst: b.gstRate, mrp: b.mrp, date: b.date, uom: b.uom, supplier: supOf(b), remark: b.remark, qty: b.qty } : null);
  const by = (code, name) => { const w = { ...(each.get(partKey(name)) || {}), ...(each.get(partKey(code)) || {}) }, l = Object.entries(w); return l.length > 1 ? { by: Object.fromEntries(l.map(([k, b]) => [k, pick(b)])) } : {}; };      // 🆕 सुराना, RAJ, AKASH: हर एक का अपना पिछला दाम
  const items = [], seen = new Set();
  for (const p of parts) {
    const code = p.partNo || p.partNumber || '', name = p.description || p.partName || '';
    [partKey(code), partKey(name)].forEach(k => k && seen.add(k));
    items.push({ id: String(p._id), code, name, ...(hiOf(code, name) ? { hi: hiOf(code, name) } : {}), hsn: p.hsnCode || '', mrp: Number(p.mrp) || 0, gst: Number(p.gstRate ?? 18), stock: stockOf(p), acc: p.category === 'Accessory', n: Math.max(times.get(partKey(code)) || 0, times.get(partKey(name)) || 0), last: pick(last.get(partKey(code)) || last.get(partKey(name))), ...by(code, name) });
  }
  for (const b of buys) {                                         // पहले ख़रीदी थी, पर list में नहीं
    const k = partKey(b.code) || partKey(b.name); if (!k || seen.has(k)) continue; seen.add(k);
    items.push({ id: '', code: b.code, name: b.name, hsn: b.hsn, mrp: b.mrp, gst: b.gstRate, stock: 0, acc: kind === 'acc', last: pick(b) });
  }
  const newest = buys.find(b => b.discPct > 0);
  res.json({ items, suppliers: often('supplier').slice(0, 12), remarks: often('remark').slice(0, 25), disc: newest ? newest.discPct : 0, today: S.istToday() });
}));

const canUndo = req => isOwner(req);                      // 🆕 👑 हटाना सिर्फ़ मालिक (पहले स्टाफ़ अपनी 24 घंटे तक हटा सकता था)
const groups = (req, list) => {
  const m = new Map();
  for (const e of list) {
    const g = m.get(e.group) || { group: e.group, kind: e.kind, dir: e.dir, date: e.date, supplier: e.supplier, billNo: e.billNo, remark: e.remark, by: e.by, at: e.createdAt, inExcel: true, total: 0, lines: [], undo: canUndo(req, e) };
    g.total = E.r2(g.total + e.total); g.inExcel = g.inExcel && !!e.inExcel;
    g.lines.push({ code: e.code, name: e.name, qty: e.qty, total: e.total }); m.set(e.group, g);
  }
  return [...m.values()];
};
router.get('/recent', wrap(async (req, res) => {
  const l = await StockEntry.find({ kind: kindOf(req.query.kind), source: 'app', ...LIVE }).sort({ createdAt: -1 }).limit(120).lean();
  res.json(groups(req, l).slice(0, 15));
}));

/** Excel में चिपकाने के लिए — Parts: A–Q · AcS_SUR: A–N (sheet के ही क्रम में) */
const dmy = d => String(d).split('-').reverse().join('-');
const LINE = {                                            // 🆕 RAJ का RAJ sheet में, Akash और SAHU का अपनी sheet में (उनके खाने अलग हैं)
  parts: (e, i) => [i + 1, e.code, e.name, e.hsn, e.mrp, e.unitPrice, e.qty, e.uom || 'Nos', e.discPct, e.discAmt, e.taxable, e.gstRate / 2, E.r2(e.gst / 2), e.gstRate / 2, E.r2(e.gst / 2), e.total, dmy(e.date)],
  acc: (e, i) => [i + 1, dmy(e.date), e.name, e.mrp, e.discPct, e.discAmt, e.qty, e.taxable, E.r2(e.gst / 2), E.r2(e.gst / 2), e.total, e.remark, e.code, e.hsn],
  Akash: (e, i) => [i + 1, e.name || e.code, e.qty, E.r2(e.total / e.qty), e.total, dmy(e.date)],
  'AcS SAHU': (e, i) => [i + 1, dmy(e.date), e.name || e.code, E.r2(e.total / e.qty), E.r2(e.total / e.qty), e.qty, e.total],
};
router.get('/left', wrap(async (req, res) => {
  mustOwner(req);
  // 🆕 फ़ॉर्म में हर part अपनी अलग entry है, इसलिए copy एक-एक नहीं: एक sheet में जितनी पंक्तियाँ डालनी हैं सब एक साथ
  const kind = kindOf(req.query.kind), l = await StockEntry.find({ kind, dir: 'in', source: 'app', inExcel: { $ne: true }, ...LIVE }).sort({ date: 1, createdAt: 1 }).limit(500).lean(), m = new Map();
  for (const e of l) { const sheet = sheetOf(e), g = m.get(sheet) || { group: e.group, groups: [], sheet, supplier: supOf(e), date: e.date, to: e.date, total: 0, lines: [], raw: [] }; if (!g.groups.includes(e.group)) g.groups.push(e.group); g.to = e.date; g.total = E.r2(g.total + e.total); g.lines.push({ code: e.code, name: e.name, qty: e.qty, total: e.total }); g.raw.push(e); m.set(sheet, g); }
  const no = raw => { const n = {}; return raw.map(e => { n[e.date] = (n[e.date] || 0) + 1; return [e, n[e.date] - 1]; }); };                 // S No हर तारीख़ पर 1 से, जैसे Excel में
  res.json([...m.values()].map(({ raw, ...g }) => ({ ...g, text: no(raw).map(([e, i]) => (LINE[g.sheet] || LINE[kind])(e, i).map(v => String(v ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n') })));
}));

/** 🆕 📋 Excel जैसी सूची: एक महीना एक बार में (पूरी सूची भारी है). स्टाफ़ को ख़रीद का दाम नहीं, जैसे Parts पेज पर */
router.get('/sheet', wrap(async (req, res) => {
  const kind = kindOf(req.query.kind), own = isOwner(req), all = await StockEntry.find({ kind, dir: 'in', ...LIVE }).select('date qty total').lean(), mon = new Map();
  for (const x of all) { const k = String(x.date).slice(0, 7); if (!/^\d{4}-\d\d$/.test(k)) continue; const e = mon.get(k) || { m: k, n: 0, q: 0, amt: 0 }; e.n++; e.q += Number(x.qty) || 0; e.amt += Number(x.total) || 0; mon.set(k, e); }
  const months = [...mon.values()].sort((a, b) => (a.m < b.m ? 1 : -1)).map(x => (own ? { ...x, amt: E.r2(x.amt) } : { m: x.m, n: x.n, q: x.q })), m = /^\d{4}-\d\d$/.test(req.query.m || '') ? req.query.m : months[0]?.m || S.istToday().slice(0, 7);
  const l = await StockEntry.find({ kind, dir: 'in', date: { $gte: `${m}-01`, $lte: `${m}-31` }, ...LIVE }).select('-xKey -__v -updatedAt').lean(), size = new Map(); l.forEach(e => size.set(e.group, (size.get(e.group) || 0) + 1));
  l.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : new Date(a.createdAt || 0) - new Date(b.createdAt || 0)));
  res.json({ owner: own, m, months, rows: l.map(e => ({ id: String(e._id), d: e.date, code: e.code || '', name: e.name || '', hsn: e.hsn || '', mrp: e.mrp || 0, qty: e.qty, uom: e.uom || 'Nos', sup: supOf(e), bill: e.billNo || '', remark: e.remark || '', partId: e.partId || '', app: e.source === 'app', by: e.source === 'app' ? e.by || '' : '', xl: e.source !== 'app' || !!e.inExcel,
    ...(own ? { unit: e.unitPrice || 0, disc: e.discPct || 0, discAmt: e.discAmt || 0, taxable: e.taxable || 0, gstRate: e.gstRate || 0, gst: e.gst || 0, total: e.total || 0 } : {}) })) });
}));

const lineOf = (x, kind, i) => {
  const l = { kind, partId: txt(x.partId, 30), code: txt(x.code, 40).toUpperCase(), name: txt(x.name, 90).toUpperCase(), hsn: txt(x.hsn, 12), mrp: Math.max(0, num(x.mrp)), qty: Number(x.qty), uom: txt(x.uom, 10) || 'Nos',
    discPct: num(x.discPct), gstRate: num(x.gstRate), remark: txt(x.remark, 40).toUpperCase(), category: txt(x.category, 20), setMrp: !!x.setMrp };
  const at = `${i + 1} नंबर की पंक्ति में `;
  if (!l.name && !l.code) throw fail(400, at + 'part का नाम या code भरें।', { line: i });
  if (!(l.qty > 0) || l.qty > 5000 || !Number.isInteger(l.qty)) throw fail(400, at + 'मात्रा सही भरें।', { line: i });
  if (l.discPct < 0 || l.discPct > 100) throw fail(400, at + 'छूट % 0 से 100 के बीच हो।', { line: i });
  if (l.gstRate < 0 || l.gstRate > 40) throw fail(400, at + 'GST % जाँचें।', { line: i });
  l.unitPrice = Math.max(0, num(x.unitPrice)) || E.r2(l.mrp / (1 + l.gstRate / 100));
  if (!(l.unitPrice > 0)) throw fail(400, at + 'MRP या Unit Price भरें।', { line: i });
  // 🆕 पक्के बिल से आई पंक्ति: बिल पर छपे पैसे ही रहें (656.14 ÷ 3 = 218.71 → 656.13 हो जाता था)
  const c = E.calc(l), t = num(x.taxable), g = num(x.gst); return { ...l, ...c, ...(t > 0 && Math.abs(t - c.taxable) <= 0.01 * l.qty + 0.05 && Math.abs(g - c.gst) <= 0.1 ? { taxable: t, gst: g, total: E.r2(t + g) } : {}) };
};

router.post('/', wrap(async (req, res, b) => {
  const kind = kindOf(b.kind), dir = b.dir === 'out' ? 'out' : 'in', group = txt(b.formId, 40), today = S.istToday();
  if (!group) throw fail(400, 'फ़ॉर्म दोबारा खोलें।');
  if (!S.isDay(b.date) || b.date < '2024-09-01' || b.date > today) throw fail(400, 'तारीख़ जाँचें।', { field: 'date' });
  const raw = Array.isArray(b.lines) ? b.lines.slice(0, 80) : [];
  if (!raw.length) throw fail(400, 'कम से कम एक चीज़ जोड़ें।', { field: 'lines' });

  const out = await serial(async () => {
    const dup = await StockEntry.find({ group, ...LIVE }).lean();                 // "सेव" दो बार दबा
    if (dup.length) return { again: true, lines: dup, items: [] };
    if (dir === 'out') {
      const M = await loadParts(), lines = raw.map((x, i) => {
        const p = M.byId.get(String(x.partId)) || M.byNo.get(partKey(x.code)), qty = Number(x.qty);
        if (!p) throw fail(400, `${i + 1} नंबर की चीज़ list में नहीं है।`, { line: i });
        if (!(qty > 0) || !Number.isInteger(qty)) throw fail(400, `${i + 1} नंबर की पंक्ति में मात्रा सही भरें।`, { line: i });
        if (qty > stockOf(p)) throw fail(400, `${p.description || p.partName} — stock में सिर्फ़ ${stockOf(p)} है।`, { line: i });
        return { p, qty };
      });
      const reason = txt(b.reason, 40) || 'बिना bill', r = await applyBill(
        { invoiceId: `USE-${group}`, invoiceNumber: reason, customerName: txt(b.customerName, 60), regNo: txt(b.regNo, 15).toUpperCase(), invoiceDate: b.date, consumedBy: by(req) },
        lines.map(l => ({ partId: String(l.p._id), partNo: l.p.partNo || l.p.partNumber, name: l.p.description || l.p.partName, qty: l.qty, unitPrice: Number(l.p.unitPrice) || 0 })), { force: true, maps: M });
      const docs = lines.map(l => ({ group, kind, dir, date: b.date, partId: String(l.p._id), code: l.p.partNo || l.p.partNumber || '', name: l.p.description || l.p.partName || '', mrp: Number(l.p.mrp) || 0, qty: l.qty, remark: [reason, txt(b.customerName, 60), txt(b.regNo, 15).toUpperCase()].filter(Boolean).join(' · '), source: 'app', by: by(req) }));
      await StockEntry.insertMany(docs);
      return { lines: docs, items: r.deducted.map(d => ({ code: d.partNumber, name: d.partName, qty: d.qty, before: d.stockBefore, after: d.stockAfter })) };
    }
    const lines = raw.map((x, i) => ({ ...lineOf(x, kind, i), supplier: txt(x.supplier || b.supplier, 50).toUpperCase() }));
    const items = await E.addLines(await loadParts(), lines);
    await StockEntry.insertMany(lines.map(({ setMrp, category, ...l }) => ({ ...l, group, dir, date: b.date, billNo: txt(b.billNo, 30), source: 'app', by: by(req) })));
    return { lines, items };
  });
  res.status(201).json({ ok: true, again: !!out.again, group, dir, total: E.r2(out.lines.reduce((s, l) => s + (l.total || 0), 0)), qty: out.lines.reduce((s, l) => s + l.qty, 0), items: out.items });
}));

router.post('/count', wrap(async (req, res, b) => {
  const kind = kindOf(b.kind), raw = Array.isArray(b.lines) ? b.lines.slice(0, 200) : [];
  if (!raw.length) throw fail(400, 'कम से कम एक चीज़ चुनें।', { field: 'lines' });
  const lines = raw.map((x, i) => {
    const l = { kind, partId: txt(x.partId, 30), code: txt(x.code, 40).toUpperCase(), name: txt(x.name, 90).toUpperCase(), hsn: txt(x.hsn, 12), mrp: Math.max(0, num(x.mrp)), unitPrice: 0, gstRate: num(x.gstRate) || 18, category: txt(x.category, 20), qty: Number(x.qty) };
    if (!l.name && !l.code && !l.partId) throw fail(400, `${i + 1} नंबर — नाम भरें।`, { line: i });
    if (x.qty === '' || x.qty == null || !Number.isInteger(l.qty) || l.qty < 0 || l.qty > 5000) throw fail(400, `${i + 1} नंबर — गिनती भरें (न हो तो 0)।`, { line: i });
    return l;
  });
  const items = await serial(async () => E.countLines(await loadParts(), lines));
  res.json({ ok: true, dir: 'count', total: 0, qty: lines.reduce((s, l) => s + l.qty, 0), items });
}));

router.post('/undo', wrap(async (req, res, b) => {
  const out = await serial(async () => {
    const one = /^[0-9a-f]{24}$/i.test(b.id || ''), l = await StockEntry.find({ ...(one ? { _id: b.id, dir: 'in' } : { group: txt(b.group, 40) }), source: 'app', ...LIVE }).lean();      // 🆕 id = Excel जैसी सूची की एक पंक्ति
    if (!l.length) throw fail(404, 'यह entry नहीं मिली।');
    if (!canUndo(req, l[0])) throw fail(403, '🔒 दूसरों की या पुरानी entry सिर्फ़ मालिक हटा सकते हैं।');
    if (l[0].dir === 'out') await revertBills([`USE-${l[0].group}`]);
    else { const M = await loadParts(); for (const e of l) await E.takeBack(M, e); }
    await StockEntry.updateMany(one ? { _id: b.id } : { group: l[0].group }, { $set: { undone: true } });
    return l.length;
  });
  res.json({ ok: true, removed: out });
}));

router.post('/in-excel', wrap(async (req, res, b) => {
  mustOwner(req);
  await StockEntry.updateMany({ group: { $in: (Array.isArray(b.groups) ? b.groups.slice(0, 500) : [b.group]).map(g => txt(g, 40)).filter(Boolean) }, source: 'app' }, { $set: { inExcel: true } });
  res.json({ ok: true });
}));

router.post('/excel', wrap(async (req, res, b) => {
  mustOwner(req);
  const clean = (l, kind) => (Array.isArray(l) ? l : []).slice(0, 5000).map(x => ({
    date: S.isDay(x.date) ? x.date : '', code: txt(x.code, 40), name: txt(x.name, 90), hsn: txt(x.hsn, 12), mrp: num(x.mrp), unitPrice: num(x.unitPrice), qty: num(x.qty), uom: txt(x.uom, 10), discPct: num(x.discPct), discAmt: num(x.discAmt),
    taxable: num(x.taxable), gstRate: num(x.gstRate), gst: num(x.gst), total: num(x.total), remark: txt(x.remark, 40), supplier: txt(x.supplier, 50) || (kind === 'acc' ? 'SURANA' : ''), sheet: txt(x.sheet, 20),
  })).filter(x => x.date && x.qty > 0 && (x.code || x.name));
  const out = await serial(async () => {
    const r = {};
    for (const kind of ['parts', 'acc']) { const l = clean(b[kind], kind); if (l.length) r[kind] = await E.mergeExcel(kind, l); }
    r.stock = await settle();
    return r;
  });
  res.json({ ok: true, ...out });
}));

module.exports = router;
module.exports.lineFor = e => LINE[sheetOf(e)] || LINE[kindOf(e.kind)];      // 🆕 📤 इंपोर्ट केंद्र का "Excel में वापस भरें" (routes/entry.js /xl)
