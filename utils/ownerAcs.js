// ════════════════════════════════════════════════════════════════════════════
// utils/ownerAcs.js — 🏦 मालिक के खाते और उनके स्टेटमेंट: कौन सी file किस खाते या लोन की, महीने-वार क्या आया-गया, कौन सी किस्त कब कटी 🆕
// ════════════════════════════════════════════════════════════════════════════
//   group(docs, acs, loans)  स्टेटमेंट → खाता. पहचान: मालिक का चुना हुआ → आख़िरी 4 अंक → बैंक और प्रकार, अगर ऐसा एक ही खाता हो
//   view(g, months)          स्क्रीन के लिए: बाक़ी रक़म, हर महीने जमा-निकासी, किस्म-वार, कौन से महीने छूटे
//   logOf(...)               लोन की हर किस्त: कटी (किस दिन), नहीं दिखी, आगे आएगी, या उस महीने का स्टेटमेंट नहीं
// एक ही समय की दो file हों तो बाद में डाली हुई गिनी जाती है, दो बार नहीं जुड़ता.
// ════════════════════════════════════════════════════════════════════════════
/** मालिक के बताए चार खाते. नंबर स्टेटमेंट डालते ही भर जाता है */
const ACS = [
  { id: 'sbsav', k: 'sav', bank: 'SBI', n: 'SBI सेविंग खाता 1', of: 'me' }, { id: 'sbper', k: 'sav', bank: 'SBI', n: 'SBI सेविंग खाता 2', of: 'me' },
  { id: 'sbcur', k: 'cur', bank: 'SBI', n: 'SBI चालू खाता', of: 'vp' }, { id: 'axcur', k: 'cur', bank: 'Axis', n: 'Axis चालू खाता', of: 'md' }];
const D0 = Date.UTC(2024, 0, 1), n0 = v => Number(v) || 0, r2 = v => Math.round(n0(v) * 100) / 100, p2 = v => String(v).padStart(2, '0'), ix = m => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1, mon = i => `${Math.floor(i / 12)}-${p2(i % 12 + 1)}`;
const last4 = no => { const d = String(no || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : ''; };
const idOf = (acc, name) => { if (acc) return String(acc); let h = 7; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 9973; return String(h).padStart(4, '0'); };      // frontend utils/bankMatch.js जैसा ही
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const parse = tx => String(tx || '').split(';').filter(Boolean).map(t => { const [n, a, k] = t.split('.'); return { d: new Date(D0 + parseInt(n, 36) * 864e5).toISOString().slice(0, 10), v: parseInt(a || '0', 36) / 100, k: (k || 'o')[0] }; }).filter(x => x.v);

function group(docs, acs = [], loans = []) {
  const man = docs.find(d => d.kind === 'itr')?.data?.acType || {}, all = [...acs.map(a => ({ ...a, bk: 1, l4: last4(a.no) || a.l4 || '' })), ...loans.map(l => ({ ...l, l4: last4(l.no) || l.l4 || '' }))], by = new Map(all.map(a => [a.id, a]));
  const L = docs.filter(d => d.kind === 'bank' && d.data?.tx).map(d => { const x = d.data, key = idOf(x.acc, d.name); return { id: String(d._id ?? d.name), name: d.name, at: d.updatedAt ? +new Date(d.updatedAt) : 0, key, acc: x.acc || '', type: x.aid && by.has(x.aid) ? x.type || '' : man[key] || x.type || '', bank: x.bank || '', lk: x.lk || '', from: String(x.from), to: String(x.to), open: x.open ?? null, close: x.close ?? null, n: n0(x.n), bad: n0(x.bad), noBal: !!x.noBal, short: x.short || '', months: x.months || [], tx: x.tx, aid: by.has(x.aid) ? x.aid : '' }; });
  for (const x of L) x.go = x.aid || all.find(a => a.l4 && a.l4 === x.acc)?.id || ''; for (const x of L) if (!x.go && x.acc) x.go = L.find(y => y.go && y.acc === x.acc)?.go || '';
  // जो बचे: उसी बैंक और प्रकार का एक ही खाता ख़ाली हो तो वही
  const used = new Set(L.map(x => x.go).filter(Boolean)), rest = [...new Map(L.filter(x => !x.go).map(x => [x.key, x])).values()], give = (x, a) => { used.add(a.id); for (const y of L) if (y.key === x.key && !y.go) { y.go = a.id; y.sure = 0; } }, named = (a, b) => !!b && String(a.n || '').toLowerCase().includes(b.toLowerCase());
  for (const x of rest) {
    const free = all.filter(a => !used.has(a.id) && !(a.l4 && x.acc && a.bk)), fit = x.type === 'od' ? free.filter(a => !a.bk && a.k === 'od' && named(a, x.bank)) : x.type === 'loan' ? free.filter(a => !a.bk && a.k !== 'od' && !a.l4 && named(a, x.bank) && (!x.lk || a.use === x.lk)) : x.type ? free.filter(a => a.bk && a.k === x.type && (!x.bank || a.bank === x.bank)) : [];
    if (fit.length === 1 || (x.type === 'od' && fit.length)) give(x, fit[0]);
  }
  for (const x of rest.filter(r => !r.go && r.type === 'od')) { const a = all.find(b => !b.bk && b.k === 'od' && !used.has(b.id)); if (a) give(x, a); }
  const G = new Map(); for (const x of L) { const id = x.go || `~${x.key}`, a = by.get(x.go), g = G.get(id) || { id, to: x.go, l4: a?.l4 || x.acc, type: a ? (a.bk || a.k === 'od' ? a.k : 'loan') : '', bank: a?.bank || '', docs: [], m: new Map(), tx: [], span: [] }; g.type ||= x.type; g.bank ||= x.bank; g.l4 ||= x.acc; g.docs.push(x); G.set(id, g); }
  for (const g of G.values()) {
    const done = []; for (const x of [...g.docs].sort((p, q) => q.at - p.at || (p.to < q.to ? 1 : -1))) { for (const t of parse(x.tx)) if (!done.some(([a, z]) => t.d >= a && t.d <= z)) g.tx.push(t); done.push([x.from, x.to]); g.span.push([x.from.slice(0, 7), x.to.slice(0, 7)]); }
    g.tx.sort((p, q) => (p.d < q.d ? -1 : p.d > q.d ? 1 : 0));
    for (const t of g.tx) { const m = t.d.slice(0, 7), q = g.m.get(m) || { m, cr: 0, dr: 0, int: 0, chg: 0, pen: 0, cash: 0, n: 0 }; if (t.v > 0) q.cr += t.v; else q.dr -= t.v; q.n++; if (t.k === 'p') q.pen += Math.max(0, t.v); if (t.k === 'i') q.int += Math.max(0, -t.v); if (t.k === 'g') q.chg += Math.max(0, -t.v); if (t.k === 'c') q.cash += Math.max(0, t.v); g.m.set(m, q); }
    for (const q of g.m.values()) for (const k of ['cr', 'dr', 'int', 'chg', 'pen', 'cash']) q[k] = r2(q[k]);
    g.docs.sort((p, q) => (p.to < q.to ? 1 : -1)); const z = g.docs.find(x => x.close !== null); const e = g.docs[0].months.filter(y => y.end !== null && y.end !== undefined).at(-1); g.bal = z ? z.close : e ? e.end : null; g.balAt = z ? z.to : g.docs[0].to; g.to_ = g.docs[0].to;
  }
  return [...G.values()];
}
const covers = (g, m) => g.span.some(([a, z]) => m >= a && m <= z), at = (g, m) => g.m.get(m) || { int: 0, chg: 0, pen: 0, cr: 0, dr: 0, cash: 0, n: 0 };
const docOf = x => ({ id: x.id, name: x.name, from: x.from, to: x.to, n: x.n, bad: x.bad, at: x.at || null, guess: x.sure === 0 || undefined });

/** months = साल के वे महीने जो आ चुके */
function view(g, months) {
  if (!g) return { l4: '', docs: [], bal: null, balAt: '', months: [], gap: months, tot: { cr: 0, dr: 0, int: 0, chg: 0, n: 0 }, kinds: [] };
  const K = new Map(); for (const t of g.tx) { const q = K.get(t.k) || { k: t.k, cr: 0, dr: 0, n: 0 }; if (t.v > 0) q.cr += t.v; else q.dr -= t.v; q.n++; K.set(t.k, q); }
  const rows = months.map(m => { const on = covers(g, m), e = g.docs.filter(x => x.months.some(y => y.m === m && y.end !== null && y.end !== undefined)).sort((p, q) => (p.to < q.to ? 1 : -1))[0]; return { ...at(g, m), m, on, end: e ? r2(e.months.find(y => y.m === m).end) : null }; }), S = k => r2(rows.reduce((s, x) => s + n0(x[k]), 0));
  const cut = g.docs.filter(x => x.short && !g.docs.some(y => y !== x && y.from <= x.short && y.to >= x.short)).map(x => x.short).sort().at(-1) || '';      // 🆕 SBI 299 लेन-देन पर file काट देता है: इस तारीख़ से आगे का स्टेटमेंट चाहिए
  const f0 = [...g.docs].sort((p, q) => (p.from < q.from ? -1 : 1))[0], born = f0.open !== null && Math.abs(f0.open) < 1 ? f0.from.slice(0, 7) : '';      // पहला स्टेटमेंट ₹0 से शुरू = खाता या लोन तभी खुला, उससे पहले के महीने मत माँगो
  return { l4: g.l4, cut, born, docs: g.docs.map(docOf), bal: g.bal, balAt: g.balAt, months: rows, gap: rows.filter(x => !x.on && !(born && x.m < born)).map(x => x.m), tot: { cr: S('cr'), dr: S('dr'), int: S('int'), chg: S('chg'), n: S('n') }, kinds: [...K.values()].map(x => ({ ...x, cr: r2(x.cr), dr: r2(x.dr) })).sort((p, q) => q.cr + q.dr - p.cr - p.dr) };
}

/** plan = Map(महीना → { emi, int, prin, left }). pay = जिस खाते से कटती है, own = लोन का अपना स्टेटमेंट, taken = एक निकासी दो किस्तों में न गिने */
function logOf(l, plan, { pay, own, all, taken, today, dayIn }) {
  const cur = today.slice(0, 7), out = []; for (const [m, x] of [...plan].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const due = n0(l.day) ? dayIn(m, l.day) : '', fits = (g, s) => g.tx.map((t, i) => ({ t, i, g })).filter(({ t, i }) => t.v * s > 0 && !taken.has(`${g.id}|${i}`) && (due ? days(due, t.d) >= -5 && days(due, t.d) <= 20 : t.d.slice(0, 7) === m) && (Math.abs(Math.abs(t.v) - n0(l.emi)) <= 1 || (t.k === 'l' && s < 0 && g === pay && Math.abs(Math.abs(t.v) - n0(l.emi)) <= n0(l.emi) * 0.03))).sort((p, q) => Math.abs(Math.abs(p.t.v) - l.emi) - Math.abs(Math.abs(q.t.v) - l.emi) || (due ? Math.abs(days(due, p.t.d)) - Math.abs(days(due, q.t.d)) : 0));
    const hit = n0(l.emi) ? (own && fits(own, 1)[0]) || (pay ? fits(pay, -1)[0] : null) || all.filter(g => g !== pay).flatMap(g => fits(g, -1)).filter(h => h.t.k === 'l' && Math.abs(Math.abs(h.t.v) - n0(l.emi)) <= 1)[0] : null;      // 🆕 बताए खाते में न मिले तो बाक़ी खातों में ठीक इतनी ही रक़म की किस्त if (hit) taken.add(`${hit.g.id}|${hit.i}`);
    const seen = g => !!g && covers(g, m) && (!due || g.to_ >= due), st = hit ? 'paid' : m > cur || (m === cur && (!due || due > today)) ? 'next' : seen(own) || seen(pay) ? 'miss' : 'none';
    out.push({ m, due, emi: r2(x.emi), int: r2(x.int), prin: r2(x.prin), left: x.left === null ? null : r2(x.left), st, d: hit?.t.d || '', v: hit ? r2(Math.abs(hit.t.v)) : null });
  }
  return out;
}
/** 🆕 साल में एक भी किस्त न दिखी: क्या किसी खाते से इससे मिलती-जुलती किस्त हर महीने कट रही है? { v, n, id } */
function nearOf(l, all, taken) {
  const by = new Map(); for (const g of all) g.tx.forEach((t, i) => { const a = Math.abs(t.v); if (t.v < 0 && t.k === 'l' && !taken.has(`${g.id}|${i}`) && Math.abs(a - n0(l.emi)) <= n0(l.emi) * 0.4) { const k = `${g.id}|${Math.round(a)}`, x = by.get(k) || { v: r2(a), id: g.to || g.id, m: new Set() }; x.m.add(t.d.slice(0, 7)); by.set(k, x); } });
  const x = [...by.values()].filter(y => y.m.size >= 3).sort((p, q) => q.m.size - p.m.size || Math.abs(p.v - l.emi) - Math.abs(q.v - l.emi))[0]; return x ? { v: x.v, n: x.m.size, id: x.id } : null;
}
/** पेंशन कब-कब, किस खाते में आई */
const pensOf = groups => groups.flatMap(g => g.tx.filter(t => t.k === 'p' && t.v > 0).map(t => ({ m: t.d.slice(0, 7), d: t.d, v: r2(t.v), id: g.to || g.id }))).sort((a, b) => (a.d < b.d ? -1 : 1));
module.exports = { nearOf, ACS, group, view, covers, at, logOf, pensOf, last4, idOf, ix, mon };
