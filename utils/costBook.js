// ════════════════════════════════════════════════════════════════════════════
// utils/costBook.js — 🆕 🧾 मुनाफ़े में Gift, वेतन, किराया और बाक़ी ख़र्च एक-एक पंक्ति से
// ════════════════════════════════════════════════════════════════════════════
// Excel की Summary इन तीन sheets के जोड़ उठाती है. जोड़ का formula ग़लत हो (पंक्ति छूटी / दो बार गिनी) तो मुनाफ़ा भी ग़लत.
// इसलिए जिस महीने का ब्योरा आ चुका है, वहाँ gift / rent / other पंक्तियों के जोड़ से चलते हैं.
// ऐप में डाला ख़र्च (सैलरी पेज → ख़र्च) जो Excel में नहीं मिला, वह भी "अन्य ख़र्च" में जुड़ता है. Excel में आते ही अपने-आप हट जाता है.
// P&L में हाथ से बदला खाना (man) सबसे ऊपर रहता है, अगले Summary import तक.
// जगहें: routes/pnl.js, Dashboard (homeData.js), सहायक: सब stockEntry.withPurchases से होकर आते हैं.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const CostBook = require('../models/CostBook');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], F = { gift: 'gift', pay: 'rent', other: 'other' };
const r2 = n => Math.round((Number(n) || 0) * 100) / 100, mk = r => `${r.y}-${String(MON.indexOf(r.m) + 1).padStart(2, '0')}`;

/** ऐप में डाला ख़र्च जो Excel की उसी महीने की सूची में (उसी रक़म से) नहीं मिलता */
async function appOnly(book) {
  const E = mongoose.models.Expense; if (!E) return [];
  const l = await E.find({ cancelled: { $ne: true } }).select('category label place amount date month notes').lean(), left = new Map();
  for (const x of book?.rows || []) if (x.k === 'other' || x.k === 'gift') { const k = `${x.m}|${r2(x.a)}`; left.set(k, (left.get(k) || 0) + 1); }
  return l.filter(e => { const k = `${e.month}|${r2(e.amount)}`, n = left.get(k) || 0; if (n) { left.set(k, n - 1); return false; } return true; });
}
/** P&L की पंक्तियों में असली ख़र्च बैठाओ */
async function withCosts(rows) {
  const book = await CostBook.findOne({ key: 'main' }).select('rows sums').lean(), app = await appOnly(book), by = new Map();
  if (!book && !app.length) return rows;
  for (const e of app) by.set(e.month, (by.get(e.month) || 0) + (Number(e.amount) || 0));
  return rows.map(r => {
    const k = mk(r), s = book?.sums?.[k], man = r.man || {}, o = { ...r }; let d = 0;
    if (r.source !== 'app' && s) for (const [c, f] of Object.entries(F)) if (!man[f] && s[c] !== undefined) { const v = -Math.abs(Number(s[c]) || 0); d += v - (Number(r[f]) || 0); o[f] = v; }
    const a = r.source !== 'app' && !man.other ? by.get(k) || 0 : 0;
    if (a) { o.other = r2(o.other - a); o.appOther = r2(a); d -= a; }
    if (d) o.pft = r2((Number(r.pft) || 0) + d);
    return o;
  });
}
const KIND = ['gift', 'pay', 'other'], isM = v => /^20\d\d-(0[1-9]|1[0-2])$/.test(v), isD = v => /^20\d\d-\d\d-\d\d$/.test(v), t = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
async function save(b, by) {
  const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 8000).filter(x => KIND.includes(x?.k) && isM(x.m) && Number.isFinite(Number(x.a)) && Number(x.a)).map(x => ({ k: x.k, m: x.m, d: isD(x.d) ? x.d : '', n: t(x.n, 90), a: r2(x.a), ...(x.t ? { t: t(x.t, 90) } : {}), ...(['staff', 'rent', 'home'].includes(x.c) ? { c: x.c } : {}), x: Number(x.x) || 0, ...(x.s ? { s: 1 } : {}) }));
  const months = [...new Set((Array.isArray(b.months) ? b.months : []).filter(isM))]; if (!rows.length || !months.length) throw Object.assign(new Error('तीनों शीटों में कोई ख़र्च नहीं मिला।'), { http: 400 });
  const old = await CostBook.findOne({ key: 'main' }).select('rows').lean();
  if (old?.rows?.length > 40 && rows.length < old.rows.length * 0.5 && !b.force) throw Object.assign(new Error(`पहले ${old.rows.length} ख़र्च थे, इस file में सिर्फ़ ${rows.length} हैं।`), { http: 409 });
  const sums = Object.fromEntries(months.map(m => [m, { gift: 0, pay: 0, other: 0 }])); for (const x of rows) { sums[x.m] ||= { gift: 0, pay: 0, other: 0 }; sums[x.m][x.k] = r2(sums[x.m][x.k] + x.a); }
  const diffs = (Array.isArray(b.diffs) ? b.diffs : []).filter(x => KIND.includes(x?.k) && isM(x.m)).slice(0, 60).map(x => ({ m: x.m, k: x.k, xl: r2(x.xl), real: r2(x.real) }));
  await CostBook.updateOne({ key: 'main' }, { $set: { rows, sums, diffs, file: t(b.file, 80), by, at: new Date().toISOString() } }, { upsert: true, strict: false });
  return { total: rows.length, was: old?.rows?.length || 0, months: months.length, diffs: diffs.length };
}
async function get() {
  const b = await CostBook.findOne({ key: 'main' }).select('-_id rows sums diffs file at').lean(), app = await appOnly(b);
  return { rows: b?.rows || [], diffs: b?.diffs || [], file: b?.file || '', at: b?.at || '', app: app.map(e => ({ m: e.month, d: e.date, n: e.label || e.category, cat: e.category, p: e.place || '', a: e.amount, t: e.notes || '' })) };
}
module.exports = { withCosts, save, get, FIELDS: Object.values(F) };
