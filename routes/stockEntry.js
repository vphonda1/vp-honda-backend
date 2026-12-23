// ════════════════════════════════════════════════════════════════════════════
// routes/stockEntry.js — 🆕 🔩 Parts और 🎁 Accessories के फ़ॉर्म
// server.js में:  app.use('/api/entry/stock', require('./routes/stockEntry'));   (/api/entry से पहले)
//   GET  /options?kind=   list, पिछली ख़रीद का दाम/छूट, supplier, remark
//   GET  /recent?kind=    हाल की entries
//   GET  /left?kind=      ऐप से डाली, Excel में अभी नहीं (मालिक)
//   POST /count           { kind, lines:[{ partId, code, name, qty }] }  दुकान की गिनती (ख़रीद नहीं)
//   POST /                { formId, kind, dir:'in'|'out', date, supplier, billNo, lines[], reason, customerName, regNo }
//   POST /undo            { group }        POST /in-excel  { group }  (हाथ से Excel में डाल दी)
//   POST /excel           { parts:[], acc:[] }  Excel की Parts / AcS_SUR sheet (मालिक)
// नियम: utils/stockEntry.js · utils/partStock.js
// ════════════════════════════════════════════════════════════════════════════
const router     = require('express').Router();
const Part       = require('../models/Part');
const StockEntry = require('../models/StockEntry');
const E          = require('../utils/stockEntry');
const S          = require('../utils/saleSync');
const { settle, sheetOf } = require('../utils/inventory');         // 🆕 import के बाद: list बने, एक जैसे जुड़ें, stock का हिसाब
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
    StockEntry.find({ kind, dir: 'in', ...LIVE }).select('date code name hsn mrp unitPrice uom discPct gstRate supplier remark').sort({ date: -1 }).limit(1500).lean(),
  ]);
  const last = new Map(), times = new Map(), often = f => { const m = new Map(); buys.forEach(b => b[f] && m.set(b[f], (m.get(b[f]) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]).map(x => x[0]); };
  for (const b of buys) for (const k of [partKey(b.code), partKey(b.name)]) if (k) { if (!last.has(k)) last.set(k, b); times.set(k, (times.get(k) || 0) + 1); }
  const pick = b => (b ? { unit: b.unitPrice, disc: b.discPct, gst: b.gstRate, mrp: b.mrp, date: b.date, uom: b.uom, supplier: b.supplier, remark: b.remark } : null);
  const items = [], seen = new Set();
  for (const p of parts) {
    const code = p.partNo || p.partNumber || '', name = p.description || p.partName || '';
    [partKey(code), partKey(name)].forEach(k => k && seen.add(k));
    items.push({ id: String(p._id), code, name, hsn: p.hsnCode || '', mrp: Number(p.mrp) || 0, gst: Number(p.gstRate ?? 18), stock: stockOf(p), acc: p.category === 'Accessory', n: Math.max(times.get(partKey(code)) || 0, times.get(partKey(name)) || 0), last: pick(last.get(partKey(code)) || last.get(partKey(name))) });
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
  const kind = kindOf(req.query.kind), l = await StockEntry.find({ kind, dir: 'in', source: 'app', inExcel: { $ne: true }, ...LIVE }).sort({ date: 1, createdAt: 1 }).limit(300).lean();
  const raw = new Map(); l.forEach(e => raw.set(e.group, [...(raw.get(e.group) || []), e]));
  res.json(groups(req, l).map(g => ({ ...g, sheet: sheetOf(g), text: raw.get(g.group).map((e, i) => (LINE[sheetOf(g)] || LINE[kind])(e, i).map(v => String(v ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n') })));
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
  return { ...l, ...E.calc(l) };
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
    const lines = raw.map((x, i) => ({ ...lineOf(x, kind, i), supplier: txt(b.supplier, 50) }));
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
    const l = await StockEntry.find({ group: txt(b.group, 40), source: 'app', ...LIVE }).lean();
    if (!l.length) throw fail(404, 'यह entry नहीं मिली।');
    if (!canUndo(req, l[0])) throw fail(403, '🔒 दूसरों की या पुरानी entry सिर्फ़ मालिक हटा सकते हैं।');
    if (l[0].dir === 'out') await revertBills([`USE-${l[0].group}`]);
    else { const M = await loadParts(); for (const e of l) await E.takeBack(M, e); }
    await StockEntry.updateMany({ group: l[0].group }, { $set: { undone: true } });
    return l.length;
  });
  res.json({ ok: true, removed: out });
}));

router.post('/in-excel', wrap(async (req, res, b) => {
  mustOwner(req);
  await StockEntry.updateMany({ group: txt(b.group, 40), source: 'app' }, { $set: { inExcel: true } });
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
