// ════════════════════════════════════════════════════════════════════════════
// utils/popup.js — 👋 स्टाफ़ के popup में "आज आपके लिए": किस पद को क्या दिखे 🆕
// ════════════════════════════════════════════════════════════════════════════
// हर पद को वही दिखता है जिस पर उसे आज काम करना है. मालिक इसे ⚙️ सेटिंग्स → "स्टाफ़ का popup" से बदल सकते हैं (ShopSettings.popup).
// हाज़िरी, मालिक का दिया काम, छुट्टी और SOP रिपोर्ट हमेशा रहते हैं — वे इस सूची में नहीं हैं.
// आँकड़े utils/homeData.js से (Dashboard वाले ही). इस्तेमाल: routes/assistant.js GET /brief
// ════════════════════════════════════════════════════════════════════════════
const H = require('./homeData');
const C = require('./assistantCore');

/** हिस्से: चाबी → नाम (सेटिंग में यही दिखता है) */
const PARTS = {
  month: ['🗓️', 'मेरा महीना', 'कितने दिन आया, छुट्टी, देर'],
  team:  ['👥', 'आज की टीम', 'कौन आया, कौन नहीं'],
  goal:  ['🎯', 'महीने का लक्ष्य', 'कितनी गाड़ियाँ बिकीं, कितनी बाक़ी'],
  svc:   ['🔧', 'आज-कल की सर्विस', 'जिनकी सर्विस आज या कल है, और बुकिंग'],
  kit:   ['🔩', 'सर्विस में कम पड़ने वाले parts', 'आने वाली सर्विस के लिए क्या मँगाना है'],
  order: ['📦', 'मँगाने वाले parts', 'जो चलते हैं और ख़त्म या कम हैं'],
  dem:   ['📝', 'ग्राहकों के parts', 'किसका part आ गया और बताना है, किसका मँगाना है'],
  call:  ['📞', 'सर्विस के लिए फ़ोन', 'जिनकी सर्विस का समय निकल गया'],
  lead:  ['👁️', 'इंक्वायरी पर फ़ोन', 'आज का फ़ॉलो-अप'],
  stock: ['🏍️', 'गाड़ी स्टॉक', 'कौन-सी गाड़ी है, पहले कौन-सी बेचें'],
  pay:   ['💳', 'किससे पैसे लेने हैं', 'जिनकी तारीख़ आज है या निकल गई'],
  ins:   ['🛡️', 'बीमा ख़त्म', 'नया बीमा बेचने के लिए फ़ोन'],
  rto:   ['🚗', 'RTO कटवाना', 'पेनल्टी से पहले'],
  pick:  ['🛵', 'Pickup / Drop', 'गाड़ी लानी या छोड़नी है'],
  capp:  ['📱', 'ग्राहक ऐप के संदेश', 'बुकिंग, शिकायत और चैट, जिनका जवाब बाक़ी है'],
  bday:  ['🎂', 'आज के जन्मदिन', 'ग्राहक और नॉमिनी को WhatsApp पर बधाई'],
};
/** पद वही जो SOP में हैं; '' = पद नहीं पहचाना गया */
const ROLES = { sales: 'सेल्स', reception: 'रिसेप्शन / कॉलिंग', service: 'सर्विस मैनेजर', parts: 'पार्ट्स', mechanic: 'मैकेनिक', other: 'बाक़ी स्टाफ़' };
const DEFAULT = {
  sales:     ['capp', 'goal', 'lead', 'bday', 'stock', 'rto', 'month'],
  reception: ['capp', 'dem', 'bday', 'svc', 'call', 'lead', 'ins', 'rto', 'pick', 'month'],
  service:   ['capp', 'svc', 'dem', 'kit', 'call', 'pick', 'month'],
  parts:     ['dem', 'kit', 'order', 'month'],
  mechanic:  ['svc', 'kit', 'month'],
  other:     ['month', 'pick'],
};
const MANAGER = ['team', 'goal', 'pay'];                                   // छुट्टी मंज़ूर करने वाले मैनेजर को अपने पद के साथ ये भी
const known = l => (Array.isArray(l) ? [...new Set(l)].filter(k => PARTS[k]) : null);
const listFor = (popup, role, isMgr) => { const saved = known(popup?.roles?.[role || 'other']); return saved || [...(isMgr ? MANAGER : []), ...DEFAULT[role || 'other'] || DEFAULT.other].filter((k, i, a) => a.indexOf(k) === i); };

const left = n => (n === null || n === undefined ? '' : n === 0 ? 'आज' : n === 1 ? 'कल' : n > 0 ? `${n} दिन में` : `${-n} दिन निकले`);
const who = x => ({ name: x.name, sub: [x.what, x.vehicle].filter(Boolean).join(' · '), right: left(x.left), bad: x.left < 0, phone: x.phone });
const MAKE = {
  month: d => (d.me.m ? { line: `${d.me.m.came} दिन आए (${d.me.m.of} काम के दिन) · छुट्टी ${d.me.m.off} · देर ${d.me.m.late}`, m: d.me.m, to: '/staff-management' } : null),
  team: d => { const s = d.staff, no = s.rows.filter(r => r.st === 'no'); return { n: `${s.here}/${s.total}`, line: no.length ? `नहीं आए: ${no.map(r => r.name).join(', ')}` : s.leave ? `बाक़ी ${s.leave} छुट्टी पर` : 'सब आ गए ✅', bad: no.length > 0, to: '/staff-management' }; },
  goal: d => { const g = d.sales.goal; return g ? { n: g.n ? `${g.done}/${g.n}` : g.done, line: g.n ? (g.done >= g.n ? 'लक्ष्य पूरा 🎉' : `${g.n - g.done} गाड़ियाँ और, ${g.days - g.day + 1} दिन में`) : `इस महीने बिकीं। पिछले 6 महीने का औसत ${g.avg}`, bar: g.n ? Math.min(100, Math.round(g.done / g.n * 100)) : null, to: '/sale-form' } : null; },
  svc: d => { const u = d.service.due || {}, b = d.work.book.top.filter(x => x.d <= d.tomorrow); return { n: (u.today || 0) + (u.tomorrow || 0) + b.length, line: `आज ${u.today || 0} · कल ${u.tomorrow || 0}${b.length ? ` · बुकिंग ${b.length}` : ''}`, rows: [...b.map(x => ({ name: x.name, sub: x.sub, right: x.d === d.today ? 'आज बुकिंग' : 'कल बुकिंग', phone: x.phone })), ...(u.top || []).filter(x => x.left >= 0 && x.left <= 1).map(who)].slice(0, 5), to: '/reminders?type=service' }; },
  kit: d => { const l = d.need; return { n: l.length, line: l.length ? 'आने वाली सर्विस में कम पड़ेंगे' : 'सब parts हैं ✅', bad: l.length > 0, rows: l.slice(0, 5).map(p => ({ name: p.name, sub: `चाहिए ${p.need} · बचे ${p.stock}`, right: `${p.short} कम`, bad: true })), to: '/reminders?type=parts' }; },
  order: d => { const l = d.parts.order; return { n: l.length, line: l.length ? 'हाल में लगे और अब ख़त्म या कम' : 'सब चलने वाले parts हैं ✅', bad: l.length > 0, rows: l.slice(0, 5).map(p => ({ name: p.name, sub: p.no, right: p.left > 0 ? `${p.left} बचे` : 'ख़त्म', bad: p.left <= 0 })), to: '/parts' }; },
  dem: d => { const x = d.dem; return x && x.n ? { n: x.call + x.ask, line: [x.call && `${x.call} का part आ गया, उन्हें बताएँ`, x.ask && `${x.ask} का मँगाना है`, x.late && `${x.late} की तारीख़ निकल गई`].filter(Boolean).join(' · ') || `${x.wait} का मँगा लिया है, आना बाक़ी`, bad: x.call + x.late > 0, rows: [...x.got.map(r => ({ name: r.name, sub: r.part, right: 'आ गया', phone: r.phone })), ...x.top.filter(r => r.st === 'new').map(r => ({ name: r.name, sub: r.part, right: r.late ? 'देर हुई' : r.days ? `${r.days} दिन से` : 'आज', bad: r.late, phone: r.phone }))].slice(0, 5), to: '/parts?tab=demand' } : null; },
  call: d => { const u = d.service.due || {}; return { n: u.overdue || 0, line: u.overdue ? 'सर्विस का समय निकल गया, फ़ोन करें' : 'कोई बाक़ी नहीं ✅', rows: (u.late || []).slice(0, 5).map(who), to: '/reminders?type=service' }; },
  lead: d => { const f = d.cust.follow; return { n: f.n, line: f.n ? 'आज फ़ोन करना है' : 'आज कोई फ़ॉलो-अप नहीं ✅', rows: f.top.slice(0, 5).map(x => ({ name: x.name, sub: x.sub, phone: x.phone })), to: '/visitors' }; },
  stock: d => { const s = d.sales.stock; return s ? { n: s.n, line: s.aged ? `${s.aged} गाड़ियाँ 60 दिन से ज़्यादा पुरानी, पहले इन्हें दिखाएँ` : 'सब नई हैं', rows: s.models.slice().sort((a, b) => b.age - a.age).slice(0, 5).map(m => ({ name: m.m, right: `${m.n} गाड़ी`, sub: m.age > 60 ? `${m.age} दिन से खड़ी` : '' })), to: '/vehicle-stock' } : null; },
  pay: d => { const p = d.brief?.payment; return p ? { n: p.overdue + p.today, line: p.overdue + p.today ? `आज ${p.today} · तारीख़ निकली ${p.overdue}` : 'आज किसी से नहीं लेना ✅', bad: p.overdue > 0, rows: [...p.top, ...p.late].filter((x, i, a) => a.findIndex(y => y.id === x.id) === i).slice(0, 5).map(x => ({ ...who(x), right: C.rs(x.amount) })), to: '/reminders?type=payment' } : null; },
  ins: d => { const i = d.brief?.insurance; return i ? { n: i.overdue + i.week, line: `ख़त्म हो चुके ${i.overdue} · 7 दिन में ${i.week}`, rows: (i.top.length ? i.top : i.late).slice(0, 5).map(who), to: '/reminders?type=insurance-renewal' } : null; },
  rto: d => { const r = d.legal.rto; return r?.has ? { n: r.penalty + r.last + (r.noins || 0), line: r.penalty ? `${r.penalty} पर पेनल्टी लग रही है` : r.noins ? `${r.noins} का बीमा ही नहीं हुआ` : r.last ? 'जल्दी कराने हैं' : 'कोई जल्दी वाला नहीं ✅', bad: r.penalty > 0, rows: r.top.filter(x => x.stage === 'penalty' || x.stage === 'last' || x.stage === 'due' || x.stage === 'noins').slice(0, 5).map(x => ({ name: x.name, sub: x.sub, right: x.stage === 'penalty' ? 'पेनल्टी' : x.stage === 'noins' ? 'बीमा बाक़ी' : x.left <= 0 ? 'आज ही' : `${x.left} दिन बचे`, bad: x.stage === 'penalty', phone: x.phone })), to: '/rto' } : null; },
  bday: d => { const l = d.bday, w = l.filter(x => !x.done); return l.length ? { n: w.length, line: w.length ? 'WhatsApp पर बधाई भेजें' : 'सबको बधाई भेज दी ✅', rows: w.slice(0, 5).map(x => ({ name: x.name, sub: x.of ? `${x.rel || 'नॉमिनी'} · ग्राहक ${x.of}` : x.veh, phone: x.ph })), to: '/birthdays' } : null; },
  capp: d => { const c = d.capp; return c && (c.n || c.codes) ? { n: c.n + c.codes, line: [c.n && `${c.n} का जवाब बाक़ी`, c.codes && `${c.codes} को ऐप का code भेजना है`].filter(Boolean).join(' · '), bad: c.bad > 0, rows: c.top.map(x => ({ name: x.name, sub: x.what })), to: c.n ? '/cust-app' : '/cust-app?tab=code' } : null; },
  pick: d => { const p = d.work.pick; return { n: p.n, line: p.n ? 'गाड़ी लानी या छोड़नी है' : 'आज कोई नहीं ✅', rows: p.top.slice(0, 5).map(x => ({ name: x.name, sub: x.sub, right: x.st === 'in-transit' ? 'रास्ते में' : 'जाना है', phone: x.phone })), to: '/pickup-drop' }; },
};
/** इस कर्मचारी के popup के हिस्से, तैयार */
async function cardsFor(auth, role, isMgr) {
  const B = await H.base(), P = H.period('month'), me = await H.meOf(auth), keys = listFor(B.shop?.popup, role, isMgr).filter(k => !me.keys || require('./perms').partOk(k, me.keys)), S = H.SEC, all = { ...me, owner: false, tier: 'manager', can: () => true }, memo = {};
  const lazy = (k, run) => ({ configurable: true, get() { if (!(k in memo)) memo[k] = run(); return memo[k]; } });
  const d = Object.defineProperties({ today: B.today, tomorrow: C.isoDay(Date.now() + C.DAY), brief: B.brief, need: B.brief?.parts || [] }, {
    me: lazy('me', () => S.me(B, P, me)), staff: lazy('staff', () => S.staff(B, P, all)), sales: lazy('sales', () => S.sales(B, P, { ...all, owner: true })), service: lazy('service', () => S.service(B, P, all)),
    parts: lazy('parts', () => S.parts(B, P, all)), cust: lazy('cust', () => S.cust(B, P, all)), legal: lazy('legal', () => S.legal(B, P, all)), work: lazy('work', () => S.work(B, P, all)),
  });
  d.capp = keys.includes('capp') ? await require('./custApp').brief().catch(() => null) : null;      // 🆕 📱
  d.dem = keys.includes('dem') ? await require('./demand').brief().catch(() => null) : null;      // 🆕 📝
  d.bday = keys.includes('bday') ? await require('./birthday').todays().catch(() => []) : [];
  const out = (await require('../routes/meetings').forMe(me.id, false).catch(() => [])).filter(m => m.live || m.day === B.today).map(m => ({ k: 'meet', ic: '🎥', t: m.live ? 'मीटिंग चल रही है' : `आज ${m.t} मीटिंग`, line: `${m.title}${m.by ? ` · ${m.by}` : ''}`, bad: m.live, to: `/meeting?id=${m.id}` }));      // 🆕 बुलाई गई मीटिंग हमेशा सबसे ऊपर
  for (const k of keys) { try { const c = MAKE[k](d); if (c) out.push({ k, ic: PARTS[k][0], t: PARTS[k][1], ...c }); } catch (e) { console.error('[popup]', k, e.message); } }
  const n = B.shop?.popup || {}, notice = n.notice && (!n.noticeTill || n.noticeTill >= B.today) ? n.notice : '';
  return { cards: out, notice };
}
module.exports = { PARTS, ROLES, DEFAULT, MANAGER, listFor, known, cardsFor };
