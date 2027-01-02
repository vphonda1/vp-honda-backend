// ════════════════════════════════════════════════════════════════════════════
// utils/ownerBook.js — 💼 मालिक का पूरा हिसाब, महीने-वार: VP Honda + MD Automobile + फ़ाइनेंस − लोन, OD का ब्याज 🆕
// ════════════════════════════════════════════════════════════════════════════
//   build(fy)    अप्रैल fy से मार्च fy+1 का हर महीना, लोन, पेंशन, और क्या भरना बाक़ी है → pages/OwnerBookPage.jsx
//   forYear(fy)  वही, साल के जोड़ में → साल की ITR (routes/caReport.js)
//   plan(loan)   किस्त में कितना ब्याज, कितना मूलधन. ब्याज ख़र्च है; मूलधन अपना ही उधार चुकाना है, ख़र्च नहीं
//   saveAcc / saveLoan / learn / assign   बैंक खाते और लोन; स्टेटमेंट में मिला नंबर, ब्याज दर, बाक़ी रक़म अपने-आप भरना
//   saveProp / dropProp   ज़मीन, मकान, दुकान, FD, सोना; ITR में डाली रजिस्ट्री अपने-आप आती है     ·   spend(fy)   हर महीने सैलरी, किराया, ख़र्च की एक-एक पंक्ति 🆕
//   pull(app)    MD Automobile / फ़ाइनेंस ऐप से महीने के जोड़ (वहाँ utils/ownerLink.js जवाब देता है)
//   morning()    एक दिन पहले किस्त की याद, महीने की शुरुआत में पिछले महीने का हिसाब, तिमाही के बाद GST और साल की ITR की याद: सिर्फ़ मालिक के फ़ोन पर
// VP Honda का मुनाफ़ा utils/trueProfit.js वाला ही ("रोज़ की दुकान"); घर का ख़र्च और एक बार का सामान अलग पंक्ति में.
// कौन सा स्टेटमेंट किस खाते का, और किस्त कब कटी: utils/ownerAcs.js. OD का ब्याज स्टेटमेंट से, उस महीने का न हो तो अंदाज़ा (src 'est').
// ════════════════════════════════════════════════════════════════════════════
const Book = require('../models/OwnerBook'), A = require('./ownerAcs');
const APPS = { md: 'MD Automobile', fin: 'फ़ाइनेंस' }, USE = { biz: 'धंधे का', home: 'घर का', me: 'पर्सनल' };
const n0 = v => Number(v) || 0, r2 = v => Math.round(n0(v) * 100) / 100, r0 = v => Math.round(n0(v)), p2 = v => String(v).padStart(2, '0'), sum = (l, f) => r2(l.reduce((t, x) => t + n0(f(x)), 0));
const isM = v => /^20\d\d-(0[1-9]|1[0-2])$/.test(String(v || '')), isD = v => /^20\d\d-\d\d-\d\d$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)), ix = m => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1, mon = i => `${Math.floor(i / 12)}-${p2(i % 12 + 1)}`;
const fail = (http, m) => Object.assign(new Error(m), { http }), ist = (now = Date.now()) => new Date(now + 330 * 60000).toISOString(), fyOf = d => (+d.slice(5, 7) >= 4 ? +d.slice(0, 4) : +d.slice(0, 4) - 1);
const inr = v => `₹${Math.abs(r0(v)).toLocaleString('en-IN')}`, ML = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'], monL = m => `${ML[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
/** महीने में वह तारीख़ न हो (31 जून) तो आख़िरी दिन */
const dayIn = (m, d) => `${m}-${p2(Math.min(n0(d) || 1, new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate()))}`;

// ── 🏦 लोन ───────────────────────────────────────────────────────────────────
/** 🆕 "2026-10-05,33665,25305;…" → हर किस्त का मूलधन, ब्याज और उसके बाद कितना बाक़ी */
const schOf = l => { if (typeof l.sch !== 'string' || !l.sch) return null; const a = l.sch.split(';').map(x => x.split(',')).filter(x => isD(x[0])).map(([d, p, i]) => ({ m: d.slice(0, 7), prin: n0(p), int: n0(i), emi: n0(p) + n0(i) })); let left = a.reduce((s, x) => s + x.prin, 0); for (const x of a) { left -= x.prin; x.left = Math.max(0, r2(left)); } return a.length ? a : null; };
/** 🆕 कुल रक़म, किस्त और कुल किस्तों से ब्याज दर (साल की %). जोड़ न बैठे तो 0 */
function rateOf(p, e, n) { if (!(p > 0 && e > 0 && n > 1) || e * n <= p) return 0; let a = 0.01, z = 60; const f = r => { const m = r / 1200, k = (1 + m) ** n; return p * m * k / (k - 1); }; if (f(z) < e) return 0; for (let i = 0; i < 60; i++) { const c = (a + z) / 2; if (f(c) > e) z = c; else a = c; } return Math.round(a * 100) / 100; }
/** बिना ब्याज का लोन: किस्त × कुल किस्त = रक़म. ब्याज दर ख़ाली हो पर ऐसा न हो, तो बाक़ी मूलधन का अंदाज़ा नहीं लगाते */
const free = l => n0(l.tot) > 0 && Math.abs(n0(l.amt) - n0(l.emi) * n0(l.tot)) <= n0(l.tot);
/** from से to तक हर महीने की किस्त: { emi, int, prin, left }. बाक़ी मूलधन जिस दिन का लिखा है वहाँ से आगे भी, पीछे भी */
function plan(l, from, to) {
  const S = schOf(l); if (S) { const a = ix(from), z = ix(to), out = new Map(); for (const x of S) { const i = ix(x.m); if (i >= a && i <= z) out.set(x.m, { emi: x.emi, int: x.int, prin: x.prin, left: x.left }); } return out; }      // 🆕 कंपनी की छपी हुई किस्तों की सूची हो तो वही, अंदाज़ा नहीं
  const out = new Map(), r = n0(l.rate) / 1200, e = n0(l.emi), a = ix(from), z = ix(to), s = isM(l.from) ? ix(l.from) : -Infinity, stop = isM(l.end) ? ix(l.end) : Infinity; if (!(e > 0)) return out;
  const put = (i, v) => { if (i >= a && i <= z && i >= s && i <= stop) out.set(mon(i), v); }; let b = null, x = 0;
  if (n0(l.left) > 0 && isD(l.at)) { b = ix(l.at) - (+l.at.slice(8, 10) >= (n0(l.day) || 1) ? 0 : 1); x = n0(l.left); } else if (n0(l.amt) > 0 && isM(l.from) && (r > 0 || free(l))) { b = ix(l.from) - 1; x = n0(l.amt); }
  if (b === null) { for (let i = a; i <= z; i++) put(i, { emi: e, int: 0, prin: e, left: null }); return out; }
  for (let i = b, y = x; i >= a; i--) { const was = (y + e) / (1 + r), int = was * r; put(i, { emi: e, int, prin: e - int, left: y }); y = was; }
  for (let i = b + 1, y = x; i <= z && y > 0.5; i++) { const int = y * r, prin = Math.min(y, e - int); if (prin <= 0) { put(i, { emi: e, int: e, prin: 0, left: y, bad: 1 }); continue; } y -= prin; put(i, { emi: int + prin, int, prin, left: y }); }
  return out;
}
/** कितनी किस्त और बाक़ी */
const restOf = (x, e, r) => (!(x > 0.5) ? 0 : !(e > 0) || e <= x * r ? null : r === 0 ? Math.ceil(x / e - 1e-6) : Math.ceil(-Math.log(1 - x * r / e) / Math.log(1 + r) - 1e-6));
/** आज की हालत: कितना बाक़ी, अगली किस्त कब, कब पूरा होगा */
function nowOf(l, today) {
  const cur = today.slice(0, 7), off = isM(l.end) && l.end < cur; if (l.k === 'od') return { left: n0(l.left), next: null, off };
  const P = plan(l, mon(ix(cur) - 1), cur), paid = today >= dayIn(cur, l.day), x = P.get(paid ? cur : mon(ix(cur) - 1))?.left, left = off ? 0 : x === undefined || x === null ? (n0(l.left) || n0(l.cr) || null) : r2(x), r = n0(l.rate) / 1200, rest = left === null || (left > 0.5 && !r && !free(l)) ? null : restOf(left, n0(l.emi), r), nm = paid ? mon(ix(cur) + 1) : cur;
  return { ...(!off && n0(l.cr) && left === n0(l.cr) ? { cr: 1 } : {}), left, rest, over: rest ? mon(ix(nm) + rest - 1) : null, next: off || rest === 0 ? null : dayIn(nm, l.day), off, bad: left !== null && n0(l.emi) > 0 && r > 0 && n0(l.emi) <= left * r };
}

const INT = /interest|ब्याज|byaj|\bod\s*(a\/?c|acc|int|charge|limit)|bank\s*charge|bajaj\s*fin/i, EMI = /\bemi\b|\bloan\b|किस्त|लोन/i;

// ── 📊 पूरा हिसाब ──
function compute(fy, { P = { none: true }, doc = null, docs = [], costs = [], lands = [], today }) {
  const cur = today.slice(0, 7), months = Array.from({ length: 12 }, (_, i) => mon(fy * 12 + 3 + i)).filter(m => m <= cur), z = `${fy + 1}-03`, loans = (doc?.loans || []).map(l => ({ ...l })), vp = new Map((P.months || []).map(x => [x.k, x])), feed = doc?.feed || {}, hand = doc?.hand || {};
  const got = (app, m) => (feed[app]?.m?.[m] ? { ...feed[app].m[m], src: 'link' } : hand[m]?.[app] !== undefined && hand[m][app] !== null ? { profit: n0(hand[m][app]), src: 'hand' } : null), any = app => !!Object.keys(feed[app]?.m || {}).length || Object.values(hand).some(h => h?.[app] !== undefined && h[app] !== null);
  const pick = doc?.pick || 'auto', finOn = any('fin'), mdFin = Object.values(feed.md?.m || {}).some(x => n0(x.finance)), way = pick !== 'auto' ? pick : finOn ? 'fin' : mdFin ? 'md' : 'fin';
  const finOf = m => { const a = got('fin', m), b = got('md', m)?.finance, A = way !== 'md' && a, B = way !== 'fin' && b !== undefined; return A || B ? { ...(A || {}), p: r2((A ? a.profit : 0) + (B ? b : 0)), src: A ? a.src : 'md' } : null; };
  const acs = doc?.acs || A.ACS, banks = A.group(docs, acs, loans), stmt = new Map(loans.map(l => [l.id, banks.find(b => b.to === l.id)]).filter(x => x[1])), extra = banks.filter(b => !b.to && b.type === 'od'), { covers, at } = A, biz = loans.filter(l => l.use === 'biz'), own = loans.filter(l => l.use !== 'biz'), plans = new Map(loans.filter(l => l.k !== 'od').map(l => [l.id, plan(l, `${fy}-04`, z)]));
  const live = (l, m) => !(isM(l.from) && m < l.from) && !(isM(l.end) && m > l.end);
  /** उस महीने का ब्याज: स्टेटमेंट → किस्त का हिसाब → अंदाज़ा */
  const intOf = (l, m) => { const b = stmt.get(l.id); if (b && covers(b, m)) { const x = at(b, m); return { v: r2(x.int + x.chg), src: 'bank' }; } if (l.k !== 'od') { const x = plans.get(l.id).get(m); return { v: r2(x?.int), src: 'plan' }; } return !live(l, m) ? { v: 0, src: 'est' } : n0(l.mi) ? { v: n0(l.mi), src: 'est' } : { v: r2(n0(l.left) * n0(l.rate) / 1200), src: 'est' }; };
  /** उस महीने किस्त में असल में कितना गया: लोन का अपना स्टेटमेंट → किस्त का हिसाब. चूकी किस्त में मूलधन घटा नहीं, ब्याज जुड़कर बढ़ा (इसलिए ऋण में) */
  const gone = (l, m) => { const b = stmt.get(l.id); if (b && covers(b, m) && (m < cur || b.to_ >= dayIn(m, l.day))) { const x = at(b, m); return { emi: r2(x.cr), prin: r2(x.cr - x.int - x.chg) }; } const x = plans.get(l.id).get(m); return { emi: r2(x?.emi), prin: r2(x?.prin) }; };
  const rows = months.map(m => {
    const v = vp.get(m) || null, md = got('md', m), fin = finOf(m), ints = biz.map(l => ({ id: l.id, n: l.n, ...intOf(l, m) })).filter(x => x.v), chg = sum(banks.filter(b => b.type === 'cur' && covers(b, m)), b => at(b, m).int + at(b, m).chg);
    for (const b of extra) if (covers(b, m)) { const x = at(b, m); if (x.int + x.chg) ints.push({ id: b.id, n: `OD …${b.l4 || b.id.slice(1)}`, v: r2(x.int + x.chg), src: 'bank' }); } if (chg) ints.push({ id: 'chg', n: 'चालू खाते के बैंक charge', v: chg, src: 'bank' });
    // Excel के ख़र्च में ब्याज पहले से लिखा हो तो उतना दो बार मत घटाओ
    const all = sum(ints, x => x.v), noted = Math.min(all, sum(costs.filter(c => c.m === m && c.k === 'other' && INT.test(c.n || '')), c => c.a)), int = r2(all - noted), none = !v && !md && !fin, biz1 = none ? null : r2((v ? v.run : 0) + (md ? md.profit : 0) + (fin ? fin.p : 0) - int);
    const pb = sum(banks, b => (covers(b, m) ? at(b, m).pen : 0)), ps = doc?.pens, pen = pb || (ps && n0(ps.a) && !(isM(ps.from) && m < ps.from) ? n0(ps.a) : 0), emis = own.map(l => (l.k === 'od' ? { id: l.id, n: `${l.n} का ब्याज`, v: intOf(l, m).v } : { id: l.id, n: `${l.n} की किस्त`, v: gone(l, m).emi })).filter(x => x.v), prins = biz.filter(l => l.k !== 'od').map(l => { const v = gone(l, m).prin; return { id: l.id, n: v < 0 ? `${l.n}: किस्त नहीं कटी, ब्याज उधार में जुड़ा` : `${l.n} का मूलधन`, v }; }).filter(x => x.v);
    const pays = costs.filter(c => c.m === m && c.k === 'pay'), pay0 = v ? r2(v.pay - v.home) : 0, rent = Math.min(pay0, sum(pays.filter(c => c.c === 'rent'), c => c.a));      // Excel की Salary sheet में किराया भी है: यहाँ अलग
    const home = v ? n0(v.home) : 0, once = v ? n0(v.once) : 0, out = r2(home + once + sum(emis, x => x.v) + sum(prins, x => x.v));
    return { m, live: m === cur, vp: v && { p: r2(v.run), veh: v.veh, inc: v.inc, car: v.car, pay: pay0, ...(pays.length ? { rent, staff: r2(pay0 - rent) } : {}), other: r2(v.other - v.once), gift: v.gift, used: v.used }, md: md && { p: r2(md.profit), cost: md.cost ?? null, sale: md.sale ?? null, n: md.n ?? null, got: md.got ?? null, src: md.src }, fin: fin && { p: fin.p, emi: fin.emi ?? null, int: fin.int ?? null, fees: fin.fees ?? null, given: fin.given ?? null, loss: fin.loss ?? null, cost: fin.cost ?? null, src: fin.src }, ints, noted, int, biz: biz1, pen: r2(pen), penSrc: pb ? 'bank' : 'set', home, once, emis, prins, out, left: biz1 === null ? null : r2(biz1 + pen - out) };
  });
  const S = f => sum(rows, f), tot = { vp: S(x => x.vp?.p), md: S(x => x.md?.p), fin: S(x => x.fin?.p), int: S(x => x.int), biz: S(x => x.biz), pen: S(x => x.pen), home: S(x => x.home), once: S(x => x.once), emi: S(x => sum(x.emis, e => e.v)), prin: S(x => sum(x.prins, e => e.v)), left: S(x => x.left), good: rows.filter(x => !x.live && x.biz > 0).length, all: rows.filter(x => !x.live && x.biz !== null).length };
  const payOf = l => { const a = acs.find(x => x.id === l.aid) || acs.find(x => x.n === l.ac || (l.ac === 'SBI पर्सनल खाता' && x.id === 'sbper') || (l.ac === 'SBI सेविंग खाता' && x.id === 'sbsav')) || acs.find(x => x.l4 && String(l.ac || '').includes(x.l4)); return a && banks.find(b => b.to === a.id); }, taken = new Set();
  const L = loans.map(l => { const pl = plans.get(l.id), use = months.map(m => intOf(l, m)), b = stmt.get(l.id), last = months.at(-1), close = !pl ? null : isM(l.end) && l.end < last ? 0 : pl.get(last)?.left ?? null; const w = nowOf(l, today), pay = payOf(l), n = countOf(l, w); return { ...l, l4: A.last4(l.no) || l.l4 || '', now: w, payer: pay?.to || '', ...n, log: pl ? A.logOf(l, pl, { pay, own: b, all: banks.filter(g => !['od', 'loan'].includes(g.type)), taken, today, dayIn }) : [], st: A.view(b, months), stmt: b ? b.l4 || b.id : null, y: { int: sum(use, x => x.v), est: use.filter(x => x.src === 'est' && x.v).length, bank: use.filter(x => x.src === 'bank').length, prin: pl ? sum(months, m => gone(l, m).prin) : 0, emi: pl ? sum(months, m => gone(l, m).emi) : 0, close: close === null ? null : r2(close) } }; });
  for (const l of L) if (l.log.filter(x => x.st === 'miss').length >= 3 && !l.log.some(x => x.st === 'paid')) { const x = A.nearOf(l, banks.filter(g => !['od', 'loan'].includes(g.type)), taken); if (x) l.near = x; }      // 🆕 कोई किस्त न दिखे: मिलती-जुलती किस्त कहाँ कट रही है
  const on = L.filter(l => !l.now.off), side = u => sum(on.filter(l => (l.use === 'biz') === u), l => l.now.left);
  return { fy, today, cur, months, rows, tot, loans: L, debt: { biz: side(true), own: side(false), emi: sum(on.filter(l => l.k !== 'od'), l => l.emi) }, acs: acs.map(a => ({ ...a, l4: A.last4(a.no) || a.l4 || '', ...pick0(A.view(banks.find(b => b.to === a.id), months), a) })), loose: banks.filter(b => !b.to).map(b => ({ id: b.id, type: b.type, bank: b.bank, ...A.view(b, months) })), pensLog: A.pensOf(banks), pens: doc?.pens || null, props: propsOf(doc?.props, lands), hand, pick, way, mdFin, need: { loans: loans.length > 0, pens: !!n0(doc?.pens?.a) || rows.some(r => r.penSrc === 'bank' && r.pen), md: any('md'), fin: finOn || (way === 'md' && mdFin), stm: { n: acs.filter(a => banks.some(b => b.to === a.id)).length + L.filter(l => l.k === 'od' && stmt.has(l.id)).length, all: acs.length + L.filter(l => l.k === 'od' && !l.now.off).length } }, apps: Object.fromEntries(Object.keys(APPS).map(k => [k, { at: feed[k]?.at || null, err: feed[k]?.err || '', name: feed[k]?.name || '', months: Object.keys(feed[k]?.m || {}).length }])), be: evenOf(P, rows, cur), why: whyOf(P, months, cur), ...stand(P, feed, on), note: notesOf({ P, rows, L, way, mdFin, finOn, costs }), noVp: !!P.none, miss: P.miss || [] };
}
/** view का l4 तभी, जब खाते में ख़ुद का न लिखा हो */
const pick0 = (v, a) => ({ ...v, l4: A.last4(a.no) || a.l4 || v.l4 });
/** कुल कितनी किस्त, कितनी चुकीं: 'कुल किस्त' लिखी हो तो उससे, नहीं तो पहली किस्त के महीने से */
function countOf(l, w) {
  if (l.k === 'od') return {}; const tot = n0(l.tot); if (w.off || w.rest === 0) return { total: tot || null, paid: tot || null }; if (tot && w.rest !== null) return { total: tot, paid: Math.max(0, tot - w.rest) };
  if (!isM(l.from) || !w.next) return { total: tot || null, paid: null }; const paid = Math.max(0, ix(w.next.slice(0, 7)) - ix(l.from)); return { total: tot || (w.rest !== null ? paid + w.rest : null), paid };
}
/** महीने में कितनी गाड़ी बिकें तो पक्का ख़र्च निकले: पिछले 6 पूरे महीनों से */
function evenOf(P, rows, cur) {
  const l = (P.months || []).filter(x => x.k < cur).slice(-6), veh = l.reduce((s, x) => s + n0(x.veh), 0), car = sum(l, x => x.car); if (l.length < 3 || veh < 5 || car <= 0) return null;
  const n = l.length, per = car / veh, fixed = sum(l, x => x.pay - x.home + x.other - x.once + x.gift - (x.inc - x.car - x.used)) / n, li = rows.filter(r => !r.live), int = li.length ? sum(li, r => r.int) / li.length : 0, need = Math.ceil((fixed + int) / per); return need > 0 && need < 500 ? { n: need, per: r0(per), fixed: r0(fixed + int), avg: Math.round(veh / n * 10) / 10 } : null;
}
/** VP Honda में घाटा या फ़ायदा किस वजह से: बाक़ी महीनों के औसत से सबसे बड़ा फ़र्क़ */
function whyOf(P, months, cur) {
  const all = (P.months || []).filter(x => x.k < cur), out = {}; if (all.length < 4) return out;
  const K = [['गाड़ी, RTO, बीमा से कमाई', x => n0(x.car), 1], ['सर्विस, पुरानी गाड़ी से कमाई', x => x.inc - n0(x.car) - x.used, 1], ['वेतन, किराया', x => x.pay - x.home, -1], ['दुकान ख़र्च', x => x.other - x.once, -1], ['Gift', x => x.gift, -1]];
  for (const m of months) { const x = all.find(y => y.k === m); if (!x) continue; const rest = all.filter(y => y.k !== m).slice(-12), avg = f => sum(rest, f) / rest.length, bad = x.run < avg(y => y.run), veh = avg(y => y.veh);
    out[m] = K.map(([n, f, s]) => { const a = avg(f), d = f(x) - a; return { n, d, w: d * s * (bad ? -1 : 1), a }; }).filter(q => q.w >= 8000 && q.w >= Math.abs(q.a) * 0.2).sort((p, q) => q.w - p.w).slice(0, 2).map(q => `${q.n} औसत से ${inr(q.d)} ${q.d < 0 ? 'कम' : 'ज़्यादा'}${/^गाड़ी/.test(q.n) ? ` (${x.veh} गाड़ियाँ बिकीं, औसत ${r0(veh)})` : ''}`); }
  return out;
}
/** आज पास में क्या है, किसका देना है: तीनों धंधे और लोन मिलाकर */
function stand(P, feed, loans) {
  const a = feed.md?.now || {}, f = feed.fin?.now || {}, have = [...(P.have || []).map(x => ({ l: `VP Honda: ${x.l}`, v: x.v, g: x.to === '/payments' ? 'due' : 'stock', to: x.to, ...(x.q ? { q: x.q, u: x.u } : {}) })), { l: 'MD Automobile: stock', v: n0(a.stock), g: 'stock' }, { l: 'MD Automobile: ग्राहकों से लेना', v: n0(a.due), g: 'due' }, { l: 'फ़ाइनेंस: ग्राहकों पर मूलधन बाक़ी', v: n0(f.out) || n0(a.out), g: 'due' }], owe = [...(P.owe || []).map(x => ({ l: `VP Honda: ${x.l}`, v: x.v, to: x.to })), { l: 'MD Automobile: कंपनी को देना', v: n0(a.owe) }, ...loans.map(l => ({ l: l.n, v: n0(l.now.left), own: l.use !== 'biz', loan: 1 }))];
  return { have: have.filter(x => x.v), owe: owe.filter(x => x.v) };
}
/** 🏠 अपनी प्रॉपर्टी. ITR में डाली रजिस्ट्री वाली ज़मीन अपने-आप; मालिक ने आज की क़ीमत लिख दी हो तो वही (lid से पहचान) */
const PK = ['land', 'home', 'shop', 'car', 'gold', 'fd', 'other'];
function propsOf(list, lands) {
  const mine = Array.isArray(list) ? list : [], got = new Set(mine.map(x => x.lid).filter(Boolean)), auto = lands.filter(x => !got.has(x.lid)).map(x => ({ id: x.lid, lid: x.lid, k: 'land', n: 'ज़मीन, रजिस्ट्री से', d: x.d, p: x.p, gv: x.gv, auto: 1 }));
  return [...mine.map(x => ({ ...x, ...(x.lid ? { gv: lands.find(l => l.lid === x.lid)?.gv || x.gv } : {}) })), ...auto].map(x => ({ ...x, now: n0(x.v) || n0(x.gv) || n0(x.p), by: n0(x.v) ? 'me' : n0(x.gv) ? 'gov' : 'buy' }));
}
/** साल की ITR में रखी रजिस्ट्री (frontend utils/docIn.js भरता है) → ज़मीन */
const landsOf = docs => { const m = new Map(); for (const d of docs) for (const [k, v] of Object.entries(d.data || {})) if (/^land_\w{1,12}$/.test(k) && v && typeof v === 'object') m.set(k, { lid: k, d: isD(v.d) ? v.d : '', p: r2(n0(v.price) + n0(v.duty) + n0(v.fee)), gv: n0(v.val) }); return [...m.values()]; };
function notesOf({ P, rows, L, way, mdFin, finOn, costs }) {
  const N = [], add = (lv, t, x, to = '') => N.push({ lv, t, x, to }), gone = rows.filter(r => !r.live && !r.vp).map(r => monL(r.m));
  if (P.none) add('red', 'VP Honda का हिसाब नहीं आया', 'इंपोर्ट केंद्र में Veh Details वाली Excel एक बार चुनें।', '/data-import'); else if (gone.length) add('red', `VP Honda: ${gone.length} महीने Excel में नहीं हैं`, `${gone.join(', ')}। नई Excel इंपोर्ट केंद्र में डालें।`, '/data-import');
  const est = L.filter(l => l.k === 'od' && l.use === 'biz' && l.y.est); if (est.length) add('amber', `${est.map(l => l.n).join(', ')}: ब्याज अंदाज़े से घटाया है`, 'OD में रोज़ रक़म बदलती है, इसलिए असली ब्याज बैंक ही बताता है। "🏦 खाते, लोन" में उस OD पर "📥 स्टेटमेंट डालें" दबाएँ, असली ब्याज अपने-आप आ जाएगा।', 'loan');
  for (const l of L) { if (l.now.bad) add('red', `${l.n}: किस्त ब्याज से भी कम है`, 'किस्त, ब्याज दर या बाक़ी मूलधन में से कुछ ग़लत भरा है। बैंक के ऐप से मिलाएँ।', 'loan'); else if (l.k !== 'od' && !l.now.off && !n0(l.rate)) add('amber', `${l.n}: ब्याज दर नहीं भरी`, 'इसलिए किस्त में से ब्याज अलग नहीं हो पाया।', 'loan'); else if (l.k !== 'od' && !l.now.off && l.now.left === null) add('amber', `${l.n}: कितना बाक़ी है, यह नहीं भरा`, 'बैंक के ऐप में लोन खाते में "Outstanding" देखकर भरें, तभी ब्याज और मूलधन अलग होंगे।', 'loan'); }
  if (mdFin && finOn && way === 'fin') add('info', 'EMI का ब्याज फ़ाइनेंस ऐप से गिना है', 'MD Automobile ऐप में भी EMI का ब्याज दर्ज है। दो बार न जुड़े, इसलिए उसे छोड़ा है। दोनों ऐप में अलग-अलग ग्राहक हों तो "MD, फ़ाइनेंस" हिस्से में "दोनों जोड़ें" चुनें।', 'link');
  const wrote = costs.filter(c => rows.some(r => r.m === c.m) && c.k === 'other' && EMI.test(c.n || '') && n0(c.a) >= 2000); if (wrote.length && L.length) add('amber', `Excel के ख़र्च में लोन की किस्त लिखी है: ${inr(sum(wrote, c => c.a))}`, `${wrote.slice(0, 3).map(c => c.n).join(', ')}। किस्त यहाँ लोन से अपने-आप घटती है, इसलिए Excel के Expense में न लिखें, वरना दो बार घटेगी।`, '/profit?tab=cost');
  return N;
}

// ── database से ──
let memo = null, every = null; const clear = () => { memo = null; every = null; };
try { require('./reminderData').also.push(clear); } catch { /* */ }
async function load(fy) {
  const today = ist().slice(0, 10), Filing = require('../models/GstFiling'), Cost = require('../models/CostBook');
  const [P, doc, docs, cb, man] = await Promise.all([require('./trueProfit').build().catch(e => { console.error('[my-book]', e.message); return { none: true }; }), Book.findOne({ key: 'main' }).lean(), Filing.find({ q: `FY${fy}`, kind: { $in: ['bank', 'itr', 'oyear'] } }).select('kind name updatedAt data.turnover data.profit data.aid data.acc data.type data.bank data.lk data.from data.to data.open data.close data.n data.bad data.noBal data.months data.tx data.acType').lean(), Cost.findOne({ key: 'main' }).select('rows').lean(), Filing.find({ kind: 'itr' }).select('q data').lean().catch(() => [])]);
  const links = (await Book.findOne({ key: 'main' }).select('+link').lean())?.link || {}, o = compute(fy, { P, doc, docs, costs: cb?.rows || [], lands: landsOf(man || []), today });
  const oy = docs.find(x => x.kind === 'oyear')?.data; o.mdYear = oy ? { t: n0(oy.turnover), p: n0(oy.profit) } : null;      // MD Automobile की साल वाली file (महीने-वार नहीं)
  for (const k of Object.keys(APPS)) Object.assign(o.apps[k], { on: !!links[k]?.u, host: links[k]?.u ? links[k].u.replace(/^https?:\/\//, '') : '' });
  return o;
}
/** थोड़ी देर याद (पेज 1 मिनट, Dashboard की पंक्ति 10 मिनट, ताकि database बार-बार न पढ़ना पड़े); कुछ भी सेव होते ही ताज़ा */
function build(fy = fyOf(ist()), ttl = 60000) { if (memo?.fy === fy && Date.now() - memo.t < ttl) return memo.p; const mine = { fy, t: Date.now(), p: load(fy) }; memo = mine; mine.p.catch(() => { if (memo === mine) memo = null; }); return mine.p; }
/** साल की ITR के लिए: सिर्फ़ जोड़ */
async function forYear(fy) {
  const o = await build(fy), md = o.rows.filter(r => r.md), fin = o.rows.filter(r => r.fin);
  return { acs: o.acs.map(({ id, k, n, bank, no, ifsc, br, of, l4 }) => ({ id, k, n, bank, no: no || '', ifsc: ifsc || '', br: br || '', of, l4 })), loans: o.loans.map(({ id, k, n, use, ac, no, l4, rate, emi, y, stmt, now }) => ({ id, k, n, use, ac: ac || '', no: no || '', l4: l4 || stmt || '', rate: n0(rate), emi: n0(emi), int: y.int, prin: y.prin, est: y.est, bank: y.bank, close: fy === fyOf(o.today) ? now.left : y.close })), pen: { v: o.tot.pen, n: o.rows.filter(r => r.pen).length, bank: o.rows.filter(r => r.pen && r.penSrc === 'bank').length }, md: md.length ? { n: md.length, sale: sum(md, r => r.md.sale), profit: sum(md, r => r.md.p) } : null, fin: fin.length ? { n: fin.length, v: sum(fin, r => r.fin.p), way: o.way } : null };
}

// ── ✍️ भरना ──
const noOf = v => { const s = String(v ?? '').replace(/[\s-]/g, '').toUpperCase(); return /^[A-Z0-9]{6,24}$/.test(s) && /\d{4}/.test(s) ? s : ''; }, ifscOf = v => { const s = String(v ?? '').replace(/\s/g, '').toUpperCase(); return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s) ? s : ''; };
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, what, max = 1e10) => { if (v === '' || v === null || v === undefined) return undefined; const n = Number(String(v).replace(/[₹,\s]/g, '')); if (!Number.isFinite(n) || n < 0 || n > max) throw fail(400, `${what} ठीक से भरें।`); return r2(n) || undefined; };
let seen = '';                    // आज की सुबह वाली सूचना देखी जा चुकी
const edit = async f => { const d = await Book.findOne({ key: 'main' }).lean(), set = await f(d || { loans: [], hand: {}, feed: {} }); await Book.updateOne({ key: 'main' }, { $set: set }, { upsert: true }); clear(); seen = ''; };
async function saveLoan(b) {
  await edit(d => {
    const loans = [...(d.loans || [])], i = loans.findIndex(x => x.id === b.id), old = loans[i], k = b.k === 'od' ? 'od' : 'emi', l = { id: old?.id || require('crypto').randomBytes(5).toString('hex'), k, n: txt(b.n, 40), use: USE[b.use] ? b.use : 'me', ac: txt(b.ac, 40), emi: num(b.emi, 'किस्त की रक़म'), day: num(b.day, 'किस्त की तारीख़', 31), rate: num(b.rate, 'ब्याज दर', 60), left: num(b.left, 'बाक़ी रक़म'), amt: num(b.amt, 'कुल लोन'), lim: num(b.lim, 'OD की limit'), mi: num(b.mi, 'महीने का ब्याज'), from: isM(b.from) ? b.from : undefined, end: isM(b.end) ? b.end : undefined, no: noOf(b.no) || undefined, l4: A.last4(b.no) || (/^\d{4}$/.test(b.l4 || '') ? b.l4 : undefined), aid: /^\w{1,12}$/.test(b.aid || '') ? b.aid : undefined, tot: num(b.tot, 'कुल किस्त', 600), sch: old?.sch, cr: old?.cr, ifsc: ifscOf(b.ifsc) || undefined, br: txt(b.br, 40) || undefined, sid: /^\w{1,8}$/.test(b.sid || '') ? b.sid : undefined };
    if (!l.n) throw fail(400, 'लोन का नाम लिखें।'); if (b.l4 && !l.l4) throw fail(400, 'खाते के सिर्फ़ आख़िरी 4 अंक लिखें।'); if (b.no && !l.no) throw fail(400, 'खाता नंबर ठीक से लिखें।'); if (b.ifsc && !l.ifsc) throw fail(400, 'IFSC 11 अक्षर का होता है, जैसे SBIN0001234।'); if (l.tot) l.tot = Math.round(l.tot); if (k === 'emi' && !l.emi) throw fail(400, 'महीने की किस्त भरें।'); if (l.day) l.day = Math.max(1, Math.round(l.day)); if (!old && loans.length >= 20) throw fail(400, '20 से ज़्यादा लोन नहीं।');
    if (k === 'emi' && !l.rate) l.rate = rateOf(n0(l.amt), n0(l.emi), n0(l.tot)) || undefined;      // 🆕 दर न पता हो पर बाक़ी तीन बातें हों तो निकल आती है
    if (l.left) { const same = old && old.left === l.left && isD(old.at); l.at = same ? old.at : ist().slice(0, 10); if (same && old.src) l.src = old.src; }          // बाक़ी रक़म जिस दिन लिखी, उसी दिन की
    const x = Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)); if (i < 0) loans.push(x); else loans[i] = x; return { loans };
  });
}
/** बैंक खाता: नया या बदला हुआ */
async function saveAcc(b) {
  await edit(d => {
    const acs = [...(d.acs || A.ACS)], i = acs.findIndex(x => x.id === b.id), old = acs[i], a = { id: old?.id || `a${require('crypto').randomBytes(4).toString('hex')}`, k: b.k === 'cur' ? 'cur' : 'sav', bank: txt(b.bank, 20), n: txt(b.n, 40), of: ['vp', 'md', 'me'].includes(b.of) ? b.of : 'me', no: noOf(b.no), ifsc: ifscOf(b.ifsc), br: txt(b.br, 40), jt: b.jt === undefined ? old?.jt ?? '' : b.jt ? 1 : 0 };      // jt = जॉइंट खाता
    if (!a.n) throw fail(400, 'खाते का नाम लिखें।'); if (b.no && !a.no) throw fail(400, 'खाता नंबर ठीक से लिखें।'); if (b.ifsc && !a.ifsc) throw fail(400, 'IFSC 11 अक्षर का होता है, जैसे SBIN0001234।'); if (!old && acs.length >= 20) throw fail(400, '20 से ज़्यादा खाते नहीं।');
    if (a.no && acs.some((x, k) => k !== i && x.no === a.no)) throw fail(400, 'यह खाता नंबर दूसरे खाते में पहले से लिखा है।'); a.l4 = A.last4(a.no) || (old?.no ? '' : old?.l4) || ''; const x = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== '')); if (i < 0) acs.push(x); else acs[i] = x; return { acs };
  });
}
const dropAcc = id => edit(d => ({ acs: (d.acs || A.ACS).filter(a => a.id !== id) }));
/** स्टेटमेंट में जो मिला, वह ख़ाली खानों में भरो. लिखा हुआ कभी नहीं बदलता; सिर्फ़ लोन, OD की बाक़ी रक़म नए स्टेटमेंट से ताज़ा होती है. → किस id में गया */
async function learn(b) {
  let id = String(b.id || ''); const no = noOf(b.no), l4 = A.last4(no) || (/^\d{4}$/.test(b.l4 || '') ? b.l4 : ''), got = { no, l4, ifsc: ifscOf(b.ifsc), br: txt(b.br, 40) }, val = (v, max) => { const x = Number(v); return Number.isFinite(x) && x > 0 && x <= max ? r2(x) : undefined; };
  await edit(d => {
    const acs = [...(d.acs || A.ACS)], loans = [...(d.loans || [])], i = acs.findIndex(a => a.id === id); if (i >= 0) { const a = { ...acs[i] }; if (!a.no) for (const k of ['no', 'l4']) if (got[k]) a[k] = got[k]; for (const k of ['ifsc', 'br']) if (!a[k] && got[k]) a[k] = got[k]; if (a.jt === undefined && b.jt) a.jt = 1; acs[i] = a; return { acs }; }
    let j = loans.findIndex(l => l.id === id || (b.sid && l.sid === b.sid)); if (j < 0) { if (!b.sid || !txt(b.n, 40)) throw fail(400, 'यह खाता नहीं मिला।'); loans.push({ id: require('crypto').randomBytes(5).toString('hex'), k: b.k === 'od' ? 'od' : 'emi', n: txt(b.n, 40), use: USE[b.use] ? b.use : 'me', ac: txt(b.ac, 40), ...(/^\w{1,12}$/.test(b.aid || '') ? { aid: b.aid } : {}), sid: txt(b.sid, 8) }); j = loans.length - 1; }
    const l = { ...loans[j] }; id = l.id; if (!l.no) for (const k of ['no', 'l4']) if (got[k]) l[k] = got[k]; for (const k of ['ifsc', 'br']) if (!l[k] && got[k]) l[k] = got[k];
    const rate = val(b.rate, 60), lim = val(b.lim, 1e10), emi = val(b.emi, 1e8), left = Number(b.left); if (!l.rate && rate) l.rate = rate; if (!l.lim && lim && l.k === 'od') l.lim = lim; if (!l.emi && emi && l.k !== 'od') l.emi = emi; if (!l.day && val(b.day, 31) && l.k !== 'od') l.day = Math.round(b.day);
    // 🆕 लोन की पूरी बात: कुल रक़म, कितनी किस्तें, कब से कब तक, आगे की छपी हुई सूची, किस खाते से कटती है
    const amt = val(b.amt, 1e10), tot = val(b.tot, 600), cr = val(b.cr, 1e10), pay = /^\d{4}$/.test(b.pay || '') && acs.find(a => (A.last4(a.no) || a.l4) === b.pay); if (!l.amt && amt) l.amt = amt; if (!l.tot && tot && l.k !== 'od') l.tot = Math.round(tot); if (!l.from && isM(b.from) && l.k !== 'od') l.from = b.from; if (cr) l.cr = cr; if (pay) { l.aid = pay.id; l.ac = pay.n; }
    if (typeof b.sch === 'string' && /^(20\d\d-\d\d-\d\d,\d+,\d+;?){1,400}$/.test(b.sch)) { const first = b.sch.slice(0, 10), was = String(l.sch || '').split(';').filter(x => x && x.slice(0, 10) < first); l.sch = [...was, b.sch.replace(/;$/, '')].join(';'); }
    if (!l.rate && l.k !== 'od') { const r = rateOf(n0(l.amt), n0(l.emi), n0(l.tot)); if (r) l.rate = r; }
    if (Number.isFinite(left) && left >= 0 && left < 1e10 && isD(b.at) && !(isD(l.at) && l.at > b.at)) { l.left = r2(left); l.at = b.at; l.src = 'bank'; } loans[j] = l; return { loans };
  });
  return id;
}
/** यह स्टेटमेंट किस खाते का है: मालिक ने चुना. उस नंबर की सारी file उसी खाते में */
async function assign(b, more = true) {
  const Filing = require('../models/GstFiling'), d = await Book.findOne({ key: 'main' }).lean(), a = (d?.acs || A.ACS).find(x => x.id === b.to), l = (d?.loans || []).find(x => x.id === b.to), s = b.seed && typeof b.seed === 'object' ? b.seed : null; if (!a && !l && !s) throw fail(400, 'पहले खाता चुनें।'); if (!/^[0-9a-f]{24}$/i.test(b.id || '')) throw fail(400, 'file नहीं मिली।');
  const f = await Filing.findOne({ _id: b.id, kind: 'bank' }).lean(); if (!f) throw fail(404, 'यह file अब नहीं है।'); const x = f.data || {}, k = a ? a.k : (l || s).k === 'od' ? 'od' : 'loan', close = Number(x.close), debt = !a && x.close !== null && Number.isFinite(close) ? { left: k === 'loan' ? Math.abs(close) : Math.max(0, -close), at: x.to } : {};      // बाक़ी रक़म सिर्फ़ लोन, OD में
  const id = await learn({ ...(x.det || {}), ...debt, l4: x.det?.l4 || x.acc, ...(s ? { sid: s.sid, n: s.n, k: s.k, use: s.use, ac: s.ac, aid: s.aid } : { id: b.to }) }), set = { $set: { 'data.aid': id, 'data.type': k } }; if (x.acc) await Filing.updateMany({ kind: 'bank', 'data.acc': x.acc }, set); else await Filing.updateOne({ _id: b.id }, set); clear();
  // 🆕 दो बचत खातों में से एक चुन लिया तो दूसरी file अब पक्की है: उसका नंबर, IFSC भी उसी खाते में भर दो
  if (more && a) { const now = (await Book.findOne({ key: 'main' }).lean())?.acs || A.ACS, docs = await Filing.find({ q: f.q, kind: { $in: ['bank', 'itr'] } }).lean(); for (const g of A.group(docs, now, d?.loans || [])) { const z = now.find(q => q.id === g.to); if (z && !z.no) { const y = g.docs.find(q => !q.aid && docs.find(w => String(w._id) === q.id)?.data?.det?.no); if (y) await assign({ id: y.id, to: z.id }, false); } } }
}
/** एक खाते के सारे लेन-देन (तारीख़, रक़म, किस्म). विवरण असली file में है */
async function txOf(fy, id) {
  const doc = await Book.findOne({ key: 'main' }).lean(), docs = await require('../models/GstFiling').find({ q: `FY${fy}`, kind: { $in: ['bank', 'itr'] } }).lean(), g = A.group(docs, doc?.acs || A.ACS, doc?.loans || []).find(x => x.id === id); return { tx: g ? g.tx.map(t => [t.d, t.v, t.k]) : [] };
}
const dropLoan = id => edit(d => ({ loans: (d.loans || []).filter(l => l.id !== id) }));
/** 🆕 प्रॉपर्टी जोड़ो या बदलो */
async function saveProp(b) {
  await edit(d => {
    const l = [...(d.props || [])], i = l.findIndex(x => x.id === b.id), old = l[i], x = { id: old?.id || require('crypto').randomBytes(5).toString('hex'), k: PK.includes(b.k) ? b.k : 'other', n: txt(b.n, 50), d: isD(b.d) ? b.d : undefined, p: num(b.p, 'ख़रीद की रक़म'), v: num(b.v, 'आज की क़ीमत'), note: txt(b.note, 120) || undefined, lid: /^land_\w{1,12}$/.test(b.lid || '') ? b.lid : undefined, gv: num(b.gv, 'सरकारी क़ीमत') };
    if (!x.n) throw fail(400, 'नाम लिखें, जैसे "गाँव की ज़मीन"।'); if (!x.p && !x.v && !x.gv) throw fail(400, 'कितने में ली या आज की क़ीमत, एक रक़म भरें।'); if (!old && l.length >= 60) throw fail(400, '60 से ज़्यादा नहीं।'); if (!old && x.lid && l.some(y => y.lid === x.lid)) throw fail(400, 'यह ज़मीन पहले से लिखी है।');
    x.at = old && old.v === x.v && old.at ? old.at : ist().slice(0, 10); const y = Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)); if (i < 0) l.push(y); else l[i] = y; return { props: l };
  });
}
const dropProp = id => edit(d => ({ props: (d.props || []).filter(x => x.id !== id) }));
/** 🆕 हर महीने की एक-एक पंक्ति, नाम से जोड़कर: { '2026-11': { staff:[[नाम, रक़म, कितनी बार]], rent, home, other, once, gift } } */
async function spend(fy) {
  const cb = await require('../models/CostBook').findOne({ key: 'main' }).select('rows cap').lean(), c = cb?.rows || [], caps = new Map(Array.isArray(cb?.cap) ? cb.cap : []), { isOnce } = require('./trueProfit'), a = `${fy}-04`, z = `${fy + 1}-03`, out = {};
  for (const x of c) { if (!isM(x.m) || x.m < a || x.m > z || !n0(x.a)) continue; const k = x.k === 'pay' ? (['rent', 'home'].includes(x.c) ? x.c : 'staff') : x.k === 'gift' ? 'gift' : isOnce(x, caps) ? 'once' : 'other', o = (out[x.m] ||= {}), m = (o[k] ||= new Map()), n = txt(x.n, 60) || 'बिना नाम', e = m.get(n) || [n, 0, 0]; e[1] = r2(e[1] + n0(x.a)); e[2]++; m.set(n, e); }
  for (const o of Object.values(out)) for (const k of Object.keys(o)) o[k] = [...o[k].values()].sort((p, q) => q[1] - p[1]); return out;
}
const savePens = b => edit(() => { const a = num(b.a, 'पेंशन की रक़म', 1e7); return { pens: a ? { a, day: Math.max(1, Math.round(num(b.day, 'तारीख़', 31) || 1)), ...(isM(b.from) ? { from: b.from } : {}) } : null }; });
/** हाथ से: { m, md, fin } घाटा हो तो minus में, ख़ाली = हटाओ */
const saveHand = list => edit(d => { const h = { ...(d.hand || {}) }; for (const b of (Array.isArray(list) ? list : []).slice(0, 24)) { if (!isM(b?.m)) throw fail(400, 'महीना सही नहीं।'); const o = { ...(h[b.m] || {}) }; for (const k of Object.keys(APPS)) if (b[k] !== undefined) { if (b[k] === '' || b[k] === null) { delete o[k]; continue; } const v = Number(String(b[k]).replace(/[₹,\s]/g, '').replace(/^[−–]/, '-')); if (!Number.isFinite(v) || Math.abs(v) > 1e9) throw fail(400, `${monL(b.m)}: रक़म ठीक से भरें।`); o[k] = r2(v); } if (Object.keys(o).length) h[b.m] = o; else delete h[b.m]; } return { hand: h }; });
const savePick = p => edit(() => { if (!['auto', 'fin', 'md', 'both'].includes(p)) throw fail(400, 'यह चुनाव नहीं पहचाना।'); return { pick: p }; });

// ── 🔗 दूसरे ऐप से ──
const NUM = { md: ['sale', 'profit', 'finance', 'cost', 'n', 'got'], fin: ['profit', 'int', 'fees', 'emi', 'prin', 'given', 'loss', 'cost', 'n', 'got'] }, NOW = ['stock', 'due', 'owe', 'out', 'late'];
const nums = (x, keys) => Object.fromEntries(keys.map(k => [k, x?.[k]]).filter(([, v]) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) < 1e10).map(([k, v]) => [k, r2(v)]));
function readCode(code) {
  const m = /^VPJ1\.([\w-]{20,900})$/.exec(String(code || '').replace(/\s+/g, '')); let o = null; try { o = m && JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { /* */ } if (!o) throw fail(400, 'कोड पूरा नहीं है। उस ऐप में "कॉपी करें" दबाकर पूरा कोड यहाँ चिपकाएँ।');
  let u = null; try { u = new URL(o.u); } catch { /* */ } const k = String(o.k || '');
  if (!APPS[o.a] || !u || u.protocol !== 'https:' || u.port || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || /\.(local|internal|localhost)$/i.test(u.hostname) || !/^[0-9a-f]{40,128}$/i.test(k)) throw fail(400, 'यह कोड MD Automobile या फ़ाइनेंस ऐप का नहीं है।');
  return { app: o.a, u: u.origin, k };
}
async function ask(L, fy) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 75000);                                     // Render का सोया सर्वर जागने में ~50 सेकंड लेता है
  try {
    const r = await fetch(`${L.u}/owner-link/months?fy=${fy}`, { headers: { 'x-link-key': L.k, accept: 'application/json' }, signal: c.signal, redirect: 'error' });
    if (r.status === 401 || r.status === 403) throw fail(409, 'यह कोड अब नहीं चलता। उस ऐप में नया कोड बनाकर यहाँ डालें।'); if (r.status === 404) throw fail(409, 'उस ऐप के सर्वर में जोड़ने वाली file अभी चालू नहीं हुई।'); if (!r.ok) throw fail(502, `उस ऐप के सर्वर में गड़बड़ी है (${r.status})। वहाँ मुनाफ़ा पेज खुलता है या नहीं, देखें।`);
    const s = await r.text(); let j = null; if (s.length < 3e5) try { j = JSON.parse(s); } catch { /* */ } if (!Array.isArray(j?.months)) throw fail(502, 'उस ऐप का जवाब समझ नहीं आया।'); return j;
  } catch (e) { throw e.http ? e : fail(504, 'उस ऐप का सर्वर जवाब नहीं दे रहा। 1 मिनट बाद फिर दबाएँ।'); } finally { clearTimeout(t); }
}
async function fetchAll(app, L, fys) {
  const m = {}; let now = null, name = ''; for (const fy of fys) { const j = await ask(L, fy); for (const x of j.months.slice(0, 24)) { const v = nums(x, NUM[app]); if (isM(x?.m) && v.profit !== undefined) m[x.m] = v; } now = nums(j.now, NOW); name = txt(j.app, 40); } return { m, now, name };
}
const store = async (app, got, fys, extra = {}) => { const d = await Book.findOne({ key: 'main' }).select('feed').lean(), was = Object.fromEntries(Object.entries(d?.feed?.[app]?.m || {}).filter(([m]) => !fys.includes(fyOf(`${m}-01`)))); await Book.updateOne({ key: 'main' }, { $set: { [`feed.${app}`]: { at: new Date().toISOString(), err: '', name: got.name, now: got.now, m: { ...was, ...got.m } }, ...extra } }, { upsert: true }); clear(); };
const two = () => { const y = fyOf(ist()); return [y - 1, y]; };
async function join(code) { const L = readCode(code), got = await fetchAll(L.app, L, two()); if (!Object.keys(got.m).length) throw fail(409, `${APPS[L.app]} ऐप जुड़ गया, पर उसने किसी महीने का मुनाफ़ा नहीं भेजा।`); await store(L.app, got, two(), { [`link.${L.app}`]: { u: L.u, k: L.k } }); return L.app; }
const part = async app => { if (!APPS[app]) throw fail(400, 'यह ऐप नहीं पहचाना।'); await Book.updateOne({ key: 'main' }, { $unset: { [`link.${app}`]: 1, [`feed.${app}`]: 1 } }); clear(); };
const busy = {};
/** जुड़े हुए ऐप से ताज़ा आँकड़े. न मिलें तो पुराने बने रहते हैं और वजह लिख जाती है */
function pull(app, fys = [fyOf(ist())]) {
  return busy[app] ||= (async () => {
    const L = (await Book.findOne({ key: 'main' }).select('+link').lean())?.link?.[app]; if (!L?.u) return false;
    try { await store(app, await fetchAll(app, L, fys), fys); return true; } catch (e) { await Book.updateOne({ key: 'main' }, { $set: { [`feed.${app}.err`]: e.http ? e.message : 'अभी नहीं आया।' } }); clear(); if (!e.http) console.error('[my-book] pull', app, e.message); return false; }
  })().finally(() => { delete busy[app]; });
}

// ── 🔔 सुबह 9 से शाम 7 के बीच, दिन में एक बार ──
const once = async (k, v) => !!(await Book.findOneAndUpdate({ key: 'main', [`sent.${k}`]: { $ne: v } }, { $set: { [`sent.${k}`]: v } }));
async function morning(now = Date.now()) {
  try {
    const t = ist(now), T = t.slice(0, 10), h = +t.slice(11, 13); if (h < 9 || h >= 19 || seen === T || require('mongoose').connection.readyState !== 1) return 0;
    const d = await Book.findOne({ key: 'main' }).lean(); if (!d) { seen = T; return 0; } const { push } = require('./notify'), tm = ist(now + 864e5).slice(0, 10); let n = 0;
    if (await once('pull', T)) await Promise.all(Object.keys(APPS).map(a => pull(a)));
    const due = (d.loans || []).filter(l => l.k !== 'od' && n0(l.emi) && n0(l.day) && nowOf(l, T).next === tm);
    if (due.length && await once('emi', T)) n += await push(['admin-1'], `🏦 कल किस्त कटेगी: ${inr(sum(due, l => l.emi))}`, `${due.map(l => `${l.n} ${inr(l.emi)}${l.ac ? `, ${l.ac.replace(/खाता$/, 'खाते')} से` : ''}`).join(' · ')}। खाते में पैसा रखें, नहीं तो bounce charge लगेगा।`, '/my-business?tab=loan', 'vph-emi');
    const last = mon(ix(T.slice(0, 7)) - 1); if (+T.slice(8, 10) >= 2 && +T.slice(8, 10) <= 8 && await once('mon', last)) n += await push(['admin-1'], `💼 ${monL(last)} का पूरा हिसाब`, 'VP Honda, MD Automobile, फ़ाइनेंस, लोन, पेंशन: मुनाफ़ा हुआ या घाटा, दबाकर देखें।', `/my-business?m=${last}`, 'vph-mon');
    // 🆕 🧾 तिमाही पूरी हुई पर उसका GST CA को नहीं गया (1 से 10 तारीख़) · 📘 ITR की आख़िरी तारीख़ पास है पर भरी हुई ITR ऐप में नहीं. दोनों एक-एक बार
    const Y = +T.slice(0, 4), M = +T.slice(5, 7), D = +T.slice(8, 10);
    if (M % 3 === 1 && D <= 10) { const q = M === 1 ? `${Y - 1}-4` : `${Y}-${(M - 1) / 3}`, sent = (await require('../models/ShopSettings').findOne({ key: 'ca' }).select('ca').lean())?.ca?.sent || []; if (!sent.some(x => x.q === q) && await once('gstq', q)) n += await push(['admin-1'], `🧾 ${['जनवरी से मार्च', 'अप्रैल से जून', 'जुलाई से सितंबर', 'अक्टूबर से दिसंबर'][+q.slice(5) - 1]} का GST CA को भेजना है`, 'हिसाब तैयार है। MD Automobile की file और पक्के बिल डाल दें, फिर वहीं से भेजें।', `/gst?q=${q}&go=send`, 'vph-gst'); }
    if ((M === 8 || M === 12) && D >= 20) { const y = Y - 1; if (!(await require('../models/GstFiling').findOne({ q: `FY${y}`, kind: 'ret' }).select('q').lean()) && await once('itr', `${y}-${M}`)) n += await push(['admin-1'], `📘 ${y}-${String(Y).slice(2)} की ITR: ${M === 8 ? '31 अगस्त तक भरनी है' : 'न भरी हो तो 31 दिसंबर आख़िरी दिन है'}`, 'भर चुके हों तो उसकी file ऐप में डाल दें, दिखेगा कि CA ने कितना business और कमाई दिखाई।', `/itr?fy=${y}&go=filed`, 'vph-itr'); }
    seen = T; return n;
  } catch (e) { console.error('[my-book] morning', e.message); return 0; }
}
/** 🆕 शुरू से अब तक, हर साल का हर महीना (छोटे रूप में): "हर महीने का मुनाफ़ा-घाटा" में सारे साल का जोड़ */
function years() { if (every && Date.now() - every.t < 60000) return every.p; const y = fyOf(ist()), mine = { t: Date.now(), p: (async () => { const out = []; for (let f = 2024; f <= y; f++) { const o = f === y ? await build(f) : await load(f); out.push({ fy: f, rows: o.rows.filter(r => r.vp || r.md || r.fin || r.int).map(r => ({ m: r.m, live: r.live, vp: r.vp, md: r.md, fin: r.fin, int: r.int, noted: r.noted, biz: r.biz, pen: r.pen, home: r.home, once: r.once })) }); } return out; })() }; every = mine; mine.p.catch(() => { if (every === mine) every = null; }); return mine.p; }
module.exports = { APPS, build, years, forYear, compute, plan, nowOf, restOf, saveLoan, dropLoan, saveProp, dropProp, spend, saveAcc, dropAcc, learn, assign, txOf, savePens, saveHand, savePick, join, part, pull, readCode, morning, clear, fyOf };
