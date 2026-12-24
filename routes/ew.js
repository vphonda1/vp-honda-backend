// ════════════════════════════════════════════════════════════════════════════
// routes/ew.js — 🛡️ EW (Extended Warranty) की किताब 🆕      server.js: app.use('/api/ew', require('./routes/ew'))
// ════════════════════════════════════════════════════════════════════════════
//   GET  /            पूरी किताब: हर policy, किस ग्राहक की, महीने-वार, किसकी आनी बाक़ी. स्टाफ़ को रक़म नहीं
//   POST /excel       { rows:[{ no, d, amt, name, row }], sums:[{ m, q, amt }] }   "EW 25" sheet (मालिक). हाथ से दिए नाम नहीं बदलते
//   POST /stmt        { list:[{ no, d, amt, name }], disc:[{ m, n, v }], to, id }   सुराना का Statement (मालिक), frontend utils/suranaStore.js से
//   POST /allot       { list:[{ id, custId, how }] }   how: hand | sug | both (एक ग्राहक की दो policy सही हैं). ख़ाली policy स्टाफ़ भी भर सकता है, भरी हुई सिर्फ़ मालिक बदले
// नियम और मिलान: utils/ewBook.js
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const Ew = require('../models/EwPolicy'), B = require('../utils/ewBook'), { clear } = require('../utils/reminderData');
const fail = (http, m) => { throw Object.assign(new Error(m), { http }); }, isOwner = req => !req.auth || req.auth.role === 'admin', who = req => (isOwner(req) ? 'मालिक' : req.auth.name || 'स्टाफ़');
const wrap = fn => async (req, res) => { try { await fn(req, res, req.body || {}); } catch (e) { if (!e.http) console.error('[ew]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); } };
const day = v => (/^\d{4}-\d\d-\d\d$/.test(v || '') ? v : ''), str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), num = v => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0), today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const mustOwner = req => { if (!isOwner(req)) fail(403, '🔒 यह सिर्फ़ मालिक कर सकते हैं।'); };
const lean = o => { for (const k in o) if (o[k] === '' || o[k] === 0 || o[k] === false || o[k] === null || (Array.isArray(o[k]) && !o[k].length)) delete o[k]; return o; };
const setMeta = async o => { const m = await Ew.findOne({ v: '_meta' }).lean(), meta = { ...(m?.meta || {}), ...o }; await Ew.updateOne({ v: '_meta' }, { $set: { v: '_meta', meta } }, { upsert: true }); };

router.get('/', wrap(async (req, res) => {
  const K = await B.load(), own = isOwner(req), S = require('mongoose').models.SuranaBook, stm = own && S ? (await S.findOne({ kind: 'state' }).select('stm').lean())?.stm || '' : '';
  const c = x => (x ? { id: x.id, n: x.n, d: x.d, m: x.m, reg: x.reg, ch: x.ch.slice(-6), ew: own ? x.ew : x.ew > 0 ? 1 : 0 } : null);
  res.json({ owner: own, has: K.has, today: today(), to: K.meta.to || '', xlAt: K.meta.xlAt || '', stale: own && !!stm && K.meta.stm !== stm,
    list: K.list.map(p => lean({ id: p.id, no: p.no, d: p.d, st: p.st, plan: p.plan || 0, name: p.xName, raw: own ? p.raw : '', sName: p.sName, row: p.row, cmp: p.cmp, why: p.why || '', err: p.err, off: !!p.nameOff, how: p.how, by: p.by, at: p.at, c: c(p.c), till: p.c && p.st !== 'twin' ? B.until(p.c, p.plan) : '', xD: p.xD === p.d ? '' : p.xD, sD: p.sD === p.d ? '' : p.sD, inX: p.inX, inS: p.inS, ...(own ? { amt: p.amt, xAmt: p.xAmt === p.amt ? 0 : p.xAmt, sAmt: p.sAmt === p.amt ? 0 : p.sAmt } : {}) })),
    twins: K.twins.map(([g, b]) => ({ good: g.id, bad: b.id, c: c(g.c || b.c) })),
    wait: K.wait.map(x => ({ ...c(x), full: x.ch, ph: x.ph, days: x.d ? Math.round((Date.parse(today()) - Date.parse(x.d)) / 864e5) : null })),
    noEw: K.noEw.map(p => p.id), free: K.cust.filter(x => x.d && !(x.ew > 0) && !K.real.some(p => p.c?.id === x.id)).map(x => ({ id: x.id, n: x.n, d: x.d, m: x.m, ch: x.ch.slice(-6) })),
    months: K.months.map(m => { const sum = (K.meta.sums || []).find(x => x.m === m.m), dc = (K.meta.disc || []).find(x => x.m === m.m); return { ...m, amt: own ? m.amt : undefined, sum: sum ? sum.q : null, disc: own && dc ? dc.n : null, short: own && dc ? dc.short || 0 : 0 }; }), rate: own ? K.meta.rate || 0 : 0 });
}));

/** sheet या Statement की पंक्तियाँ जोड़ो. जो इस बार नहीं आईं उनका निशान हटता है (file ही पूरा सच है), हाथ से दिए नाम कभी नहीं हटते */
async function merge(rows, side) {
  const X = side === 'x', seen = new Map(), old = new Map((await Ew.find({ v: { $ne: '_meta' } }).lean()).map(p => [p.v, p])), ops = [], out = { total: 0, added: 0, changed: 0, gone: 0 };
  for (const r of rows) {
    const no = str(r.no, 40), d = day(r.d), amt = num(r.amt); let v = B.keyOf(no); if (v.length < 6 || !d) continue; if (seen.has(v)) { if (!X) continue; let i = 2; while (seen.has(`${v}#${i}`)) i++; v = `${v}#${i}`; } seen.set(v, 1); out.total++;
    const o = old.get(v), set = X ? { inX: true, xName: str(r.name, 120), xRow: Number(r.row) || 0, xD: d, xAmt: amt } : { inS: true, sName: str(r.name, 160), sD: d, sAmt: amt }; if (!o || (no.length > (o.no || '').length)) set.no = no; if (!o?.d) set.d = d; if (!o?.amt) set.amt = amt;
    if (!o) { out.added++; ops.push({ updateOne: { filter: { v }, update: { $set: { v, d, amt, ...set } }, upsert: true } }); } else if (Object.keys(set).some(k => set[k] !== o[k])) { out.changed++; ops.push({ updateOne: { filter: { v }, update: { $set: set } } }); }
  }
  if (!out.total) fail(400, 'EW की कोई पंक्ति नहीं मिली।');
  const have = [...old.values()].filter(p => (X ? p.inX : p.inS)); if (have.length >= 20 && out.total < have.length / 2) fail(409, `इस file में सिर्फ़ ${out.total} policy हैं, ऐप में ${have.length}। sheet अधूरी लग रही है, कुछ नहीं बदला।`);
  for (const p of have) if (!seen.has(p.v)) { out.gone++; ops.push(!(X ? p.inS : p.inX) && !p.custId ? { deleteOne: { filter: { v: p.v } } } : { updateOne: { filter: { v: p.v }, update: { $set: X ? { inX: false, xName: '', xRow: 0 } : { inS: false, sName: '' } } } }); }
  for (let i = 0; i < ops.length; i += 400) await Ew.bulkWrite(ops.slice(i, i + 400), { ordered: false }); clear(); return out;
}
router.post('/excel', wrap(async (req, res, b) => {
  mustOwner(req); const out = await merge((Array.isArray(b.rows) ? b.rows : []).slice(0, 5000), 'x');
  await setMeta({ xlAt: today(), sums: (Array.isArray(b.sums) ? b.sums : []).slice(0, 200).map(x => ({ m: str(x.m, 7), q: num(x.q), amt: num(x.amt) })).filter(x => /^\d{4}-\d\d$/.test(x.m)) }); clear();
  const K = await B.load(), n = s => K.real.filter(p => p.st === s).length; res.json({ ...out, named: n('name') + n('hand'), sug: n('sug'), twin: K.twins.length, wait: K.wait.length });
}));
router.post('/stmt', wrap(async (req, res, b) => {
  mustOwner(req); const out = await merge((Array.isArray(b.list) ? b.list : []).slice(0, 5000), 's');
  await setMeta({ to: day(b.to), stm: str(b.id, 40), rate: num(b.rate), disc: (Array.isArray(b.disc) ? b.disc : []).slice(0, 200).map(x => ({ m: str(x.m, 7), n: num(x.n), short: num(x.short), v: num(x.v) })) }); clear(); res.json(out);
}));

router.post('/allot', wrap(async (req, res, b) => {
  const list = (Array.isArray(b.list) ? b.list : []).slice(0, 400), own = isOwner(req); if (!list.length) fail(400, 'कौन सी policy, चुनें।');
  const ids = list.map(x => String(x.id || '')), pols = new Map((await Ew.find({ _id: { $in: ids.filter(x => /^[0-9a-f]{24}$/i.test(x)) } }).lean()).map(p => [String(p._id), p])), K = await B.load(), cust = new Set(K.cust.map(c => c.id)), taken = new Map(); K.real.forEach(p => { if (p.st === 'hand' && p.c) taken.set(p.c.id, [...(taken.get(p.c.id) || []), p.id]); });
  const ops = []; for (const x of list) {
    const p = pols.get(String(x.id)); if (!p) fail(404, 'यह policy नहीं मिली, पन्ना ताज़ा करें।'); const c = String(x.custId || ''); if (c && !cust.has(c)) fail(404, 'यह ग्राहक नहीं मिला।'); if (!own && (p.custId || !c)) fail(403, '🔒 भरा हुआ नाम सिर्फ़ मालिक बदल सकते हैं।');
    if (c && x.how !== 'both' && (taken.get(c) || []).some(i => i !== String(p._id) && !ids.includes(i)) && K.cust.find(y => y.id === c).ew < 1250) fail(409, `${K.cust.find(y => y.id === c).n} को पहले से एक policy दी हुई है।`);
    ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: c ? { custId: c, how: ['sug', 'both'].includes(x.how) ? x.how : 'hand', by: who(req), at: today() } : { custId: '', how: '', by: '', at: '' } } } });
  }
  const cs = list.filter(x => x.custId && x.how !== 'both').map(x => x.custId); if (new Set(cs).size !== cs.length) fail(400, 'एक ही ग्राहक दो policy पर चुना है। जाँच लें।');
  await Ew.bulkWrite(ops, { ordered: false }); clear(); res.json({ ok: true, n: ops.length });
}));

module.exports = router;
