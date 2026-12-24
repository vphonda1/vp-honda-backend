// ════════════════════════════════════════════════════════════════════════════
// utils/dayPlan.js — 📄 आज के काम: सबके साझे बड़े काम + हर एक के अपने 🆕
// ════════════════════════════════════════════════════════════════════════════
// सुबह एक सूचना सबको जाती है (utils/reminderSender.js), दबाने पर यही योजना खुलती है और उसी की PDF बनती है.
//   GET /api/home/day            अपनी योजना      ?for=स्टाफ़ का id  (मालिक किसी की भी देख सकते हैं)
// किसका कौन सा काम: SOP वाला पद (utils/popup.js जैसा ही). जिनके फ़ोन पर एक-एक रिमाइंडर जाते हैं (प्रिया), फ़ोन वाले सारे काम उन्हीं के.
// हिसाब Reminders पेज और Dashboard वाला ही: utils/reminderData.js, utils/homeData.js
//   एक पंक्ति = { n नाम, p फ़ोन, s गाड़ी / किस बारे में, d ब्योरा, w कब / हाल, bad }
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const H = require('./homeData'), C = require('./assistantCore'), RD = require('./reminderData'), S = require('./reminderSender'), PU = require('./popup');

const T10 = p => C.phone10(p), day = d => (d ? new Date(+new Date(d) + 330 * 60000).toISOString().slice(0, 10) : ''), rs = v => C.rs(v), dm = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');
const plate = r => (/^[A-Z]{2}\s*\d/i.test(String(r || '')) ? String(r).toUpperCase() : ''), car = r => [String(r.vehicle || '').replace(/[-\s]*OBD\s*2?B?/i, ''), plate(r.regNo)].filter(Boolean).join(' · ');
const when = d => (d === null || d === undefined ? 'तारीख़ नहीं' : d === 0 ? 'आज' : d === 1 ? 'कल' : d > 0 ? `${d} दिन बाद` : `${-d} दिन निकले`), NTH = ['', 'पहली', 'दूसरी', 'तीसरी', 'चौथी', 'पाँचवीं', 'छठी', 'सातवीं'];

/** हिस्से: [निशान, नाम, क्या करना है] */
const PART = {
  task: ['📌', 'आपको दिया काम', 'पूरा होते ही रिमाइंडर पेज पर "✅ हो गया" दबाएँ'], book: ['📅', 'बुकिंग, Pickup और Drop', 'समय पर तैयार रहें'], svc: ['🔧', 'सर्विस: आज और कल', 'फ़ोन करके आने का समय पक्का करें'], job: ['🎫', 'वर्कशॉप में खड़ी गाड़ियाँ', 'जो समय दिया है उस पर तैयार करें'],
  aft: ['⭐', 'सर्विस के बाद हाल-चाल', 'गाड़ी ठीक चल रही है, पूछें'], quote: ['📋', 'Quotation वालों को फ़ोन', 'कब ले रहे हैं, पूछें और अगली तारीख़ लिखें'], lead: ['👁️', 'Showroom आए थे, उन्हें फ़ोन', 'अगली तारीख़ लिखें'], late: ['📞', 'सर्विस का समय निकल गया', 'फ़ोन करके बुलाएँ'],
  ins: ['🛡️', 'बीमा ख़त्म या होने वाला', 'नया बीमा कराने को कहें'], rto: ['🚗', 'RTO और बीमा बाक़ी', 'पेनल्टी से पहले कटवाएँ'], pay: ['💳', 'पैसे लेने हैं', 'फ़ोन करें, पैसा मिले तो उसी समय जमा करके रसीद दें'], bday: ['🎂', 'आज के जन्मदिन', 'WhatsApp पर बधाई भेजें'],
  kit: ['🔩', 'सर्विस में कम पड़ने वाले parts', 'आज ही मँगाएँ'], order: ['📦', 'चलने वाले parts ख़त्म या कम', 'मँगाने की सूची में डालें'], dem: ['📝', 'ग्राहकों के parts', 'आ गया तो फ़ोन करके बताएँ, नहीं आया तो आज मँगाएँ'], stock: ['🏍️', 'पुरानी खड़ी गाड़ियाँ', 'ग्राहक को पहले यही दिखाएँ'], ok: ['🌴', 'छुट्टी पर फ़ैसला बाक़ी', 'छुट्टी पेज पर मंज़ूर करें या लौटाएँ'],
};
const CALLS = ['book', 'dem', 'svc', 'aft', 'quote', 'lead', 'late', 'ins', 'rto', 'pay', 'bday'];
const ROLE = { reception: CALLS, sales: ['quote', 'lead', 'stock', 'rto', 'bday'], service: ['book', 'svc', 'job', 'dem', 'kit', 'late'], parts: ['dem', 'kit', 'order'], mechanic: ['job', 'svc', 'kit'], other: [] };
const ORDER = ['task', 'ok', ...CALLS.slice(0, 3), 'job', ...CALLS.slice(3), 'kit', 'order', 'stock'], CAP = 15;

/** पूरी दुकान के आज के काम, एक ही बार (3 मिनट याद) */
const all = () => RD.keep('dayplan', async () => {
  const [B, L] = await Promise.all([H.base(), RD.full()]), T = B.today, tom = C.isoDay(Date.now() + C.DAY), live = L.reminders.filter(r => !r.closed && !r.snoozed && !r.lapsed), d = r => r.daysRemaining, near = (a, b) => Math.abs(d(a) ?? 99) - Math.abs(d(b) ?? 99), up = (a, b) => (d(a) ?? 99) - (d(b) ?? 99);
  const row = (r, s, x, w) => ({ n: r.customerName || r.title || '—', p: T10(r.customerPhone), s, d: x || '', w: w ?? when(d(r)), bad: d(r) !== null && d(r) < 0 }), auto = r => r.source !== 'manual', svcD = r => [`${NTH[r.serviceNo] || (r.serviceNo ? `${r.serviceNo}वीं` : 'अगली')} सर्विस${r.kind === 'FREE' ? ' (मुफ़्त)' : ''}`, r.dueKm ? `${Number(r.dueKm).toLocaleString('en-IN')} KM पर` : ''].filter(Boolean).join(', ');
  const svc = live.filter(r => r.type === 'service' && auto(r)), out = {}, put = (k, l) => { if (l.length) out[k] = { rows: l.slice(0, CAP), n: l.length }; };
  put('svc', svc.filter(r => d(r) === 0 || d(r) === 1).sort(up).map(r => row(r, car(r), svcD(r)))); put('late', svc.filter(r => d(r) < 0).sort(near).map(r => row(r, car(r), svcD(r))));
  put('aft', live.filter(r => r.after).sort(near).map(r => row(r, car(r), `सर्विस ${dm(r.after)} को हुई`))); put('quote', live.filter(r => r.source === 'quote' && d(r) <= 0).sort(up).map(r => row(r, car(r), { Hot: 'पक्का मन है', Warm: 'सोच रहे हैं', Cold: 'अभी मन नहीं' }[r.heat] || '')));
  put('lead', live.filter(r => r.source === 'lead' && d(r) <= 0).sort(up).map(r => row(r, r.vehicle || '', String(r.leadFollowUps?.at(-1)?.note || '').slice(0, 60)))); put('ins', live.filter(r => r.type === 'insurance-renewal' && auto(r) && d(r) >= -30 && d(r) <= 7).sort(near).map(r => row(r, car(r), `${dm(day(r.dueDate))} को ${d(r) < 0 ? 'ख़त्म हुआ' : 'ख़त्म होगा'}`)));
  put('rto', B.rto.rows.filter(x => ['penalty', 'last', 'due', 'noins'].includes(x.stage)).map(x => ({ n: x.name || '—', p: T10(x.phone), s: x.model || '', d: x.stage === 'noins' ? 'बीमा ही नहीं हुआ, पहले बीमा' : x.deadline ? `आख़िरी दिन ${dm(x.deadline)}` : '', w: x.msg || (x.stage === 'penalty' ? 'पेनल्टी' : ''), bad: ['penalty', 'noins'].includes(x.stage) })));
  put('pay', live.filter(r => r.type === 'payment' && auto(r) && (d(r) === null || d(r) === undefined || d(r) <= 0)).sort((a, b) => (b.amount || 0) - (a.amount || 0)).map(r => ({ ...row(r, car(r), rs(r.amount)), amt: Math.round(r.amount || 0) })));
  put('book', [...B.book.filter(x => x.date === T || x.date === tom).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)).map(x => ({ n: x.customerName || x.title || '—', p: T10(x.customerPhone), s: x.title || x.type || '', d: x.time || '', w: x.date === T ? 'आज' : 'कल' })), ...B.pick.map(x => ({ n: x.customerName || '—', p: T10(x.customerPhone), s: [x.vehicleModel, x.vehicleRegNo].filter(Boolean).join(' · '), d: x.type === 'drop' ? 'गाड़ी छोड़नी है' : 'गाड़ी लानी है', w: x.status === 'in-transit' ? 'रास्ते में' : 'जाना है' }))]);
  const now = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16); put('job', B.jobs.map(j => ({ n: j.name || '—', p: '', s: j.model || '', d: j.promise ? `देनी है ${dm(j.promise)} ${j.promise.slice(11, 16)}` : '', w: j.status === 'ready' ? 'तैयार, देनी है' : j.promise && j.promise < now ? 'समय निकल गया' : 'काम चालू', bad: j.status !== 'ready' && !!j.promise && j.promise < now })));
  put('bday', (await require('./birthday').todays().catch(() => [])).filter(x => !x.done).map(x => ({ n: x.name, p: x.ph, s: x.of ? `${x.rel || 'नॉमिनी'}, ग्राहक ${x.of}` : x.veh || '', d: '', w: 'आज' })));
  const DD = await require('./demand').brief().catch(() => null); if (DD) { const l = [...DD.got.map(x => ({ n: x.name, p: x.phone, s: `${x.part}${x.qty > 1 ? ` × ${x.qty}` : ''}`, d: x.code, w: 'आ गया, बताएँ', bad: false })), ...DD.top.filter(x => x.st === 'new').map(x => ({ n: x.name, p: x.phone, s: `${x.part}${x.qty > 1 ? ` × ${x.qty}` : ''}`, d: x.code, w: x.late ? 'तारीख़ निकल गई' : 'मँगाना है', bad: x.late }))]; put('dem', l); }      // 🆕 📝
  put('kit', (L.need?.parts || []).filter(p => p.short > 0).map(p => ({ n: p.name, p: '', s: p.code, d: `चाहिए ${p.need}, stock में ${p.stock ?? 0}`, w: `${p.short} कम`, bad: true }))); const pt = H.SEC.parts(B, H.period('month'), { owner: false, can: () => true }); put('order', pt.order.map(p => ({ n: p.name, p: '', s: p.no, d: `90 दिन में ${p.use} लगे`, w: p.left > 0 ? `${p.left} बचे` : 'ख़त्म', bad: p.left <= 0 })));
  put('stock', (B.stock?.models || []).filter(m => m.inStock && m.ageDays > 60).sort((a, b) => b.ageDays - a.ageDays).map(m => ({ n: m.model, p: '', s: `${m.inStock} गाड़ी`, d: '', w: `${m.ageDays} दिन से खड़ी`, bad: m.ageDays > 90 })));
  put('ok', B.leaves.filter(l => l.status === 'pending' || l.status === 'manager_ok').map(l => ({ n: l.staffName, p: '', s: `${dm(l.from)}${l.to !== l.from ? ` से ${dm(l.to)}` : ''}`, d: l.category || '', w: l.status === 'manager_ok' ? 'मैनेजर ने मंज़ूर की' : 'नई', st: l.status })));
  const tasks = B.tasks.filter(t => t.type !== 'feedback' && (!t.dueDate || String(t.dueDate).slice(0, 10) <= T)).map(t => ({ to: String(t.assignedTo ?? ''), who: t.assignedToName || '', n: t.title || 'काम', p: T10(t.phone), s: t.customerName || '', d: String(t.notes || '').slice(0, 80), w: !t.dueDate ? '' : String(t.dueDate).slice(0, 10) < T ? `${Math.round((Date.parse(T) - Date.parse(String(t.dueDate).slice(0, 10))) / 864e5)} दिन निकले` : 'आज', bad: !!t.dueDate && String(t.dueDate).slice(0, 10) < T }));
  const g = H.SEC.sales(B, H.period('month'), { owner: true, can: () => true }).goal, off = B.leaves.filter(l => l.status === 'approved' && l.from <= T && l.to >= T).map(l => l.staffName);
  return { T, out, tasks, goal: g, off, pop: B.shop?.popup || {}, single: S.singleIds(B.staff, B.shop), staff: B.staff.map(s => ({ id: String(s.staffId ?? s._id), name: s.name, pos: s.position || '' })), needSoon: (out.kit?.n || 0), mgr: String(require('../routes/leaves').managerOf(B.shop || {}, B.staff)?.staffId ?? '') };
});

/** इस आदमी के हिस्से */
async function keysOf(A, id) { const P = require('./perms'), own = await P.of(id).catch(() => null), role = await require('../routes/sop').roleOfStaff(id).catch(() => ''), k = new Set(['task', ...(ROLE[role || 'other'] || [])]); if (A.single.includes(id)) CALLS.forEach(x => k.add(x)); if (A.mgr === id) { k.add('ok'); k.add('pay'); k.add('rto'); } return { role, keys: ORDER.filter(x => k.has(x) && (!own || P.partOk(x, own))), money: !own || own.has('money') }; }      // 🆕 🔐 जो हिस्सा मालिक ने नहीं दिया, उसका काम भी नहीं
const NOBODY = ['', 'undefined', 'null'];
const partOf = (A, k, id) => { const [ic, t, how] = PART[k]; if (k === 'task') { const l = A.tasks.filter(x => (id === null ? true : [id, `staff-${id}`].includes(x.to))); return l.length ? { k, ic, t: id === null ? 'दिए हुए काम' : t, how, n: l.length, rows: l.slice(0, CAP).map(({ to, who, ...x }) => ({ ...x, ...(id === null ? { d: [who || (NOBODY.includes(to) ? 'किसी को नहीं सौंपा' : ''), x.d].filter(Boolean).join(' · ') } : {}) })) } : null; }
  const o = A.out[k]; return o ? { k, ic, t, how, ...o } : null; };

async function plan(auth, forId = '') {
  const owner = auth.role === 'admin', A = await all(), mine = owner && !forId ? null : String(owner ? forId : auth.staffId || ''), st = mine === null ? null : A.staff.find(s => s.id === mine); if (mine !== null && !st) throw Object.assign(new Error('यह कर्मचारी चालू सूची में नहीं है।'), { http: 404 });
  const ppl = []; for (const s of A.staff) { const k = await keysOf(A, s.id); ppl.push({ ...s, ...k, does: k.keys.map(x => partOf(A, x, s.id)).filter(Boolean).map(x => ({ k: x.k, t: x.t, n: x.n })) }); }
  const me = mine === null ? null : ppl.find(s => s.id === mine), seePay = !me || me.money;
  const keys = me ? me.keys.filter(k => k !== 'pay' || seePay) : ORDER, parts = keys.map(k => partOf(A, k, me ? mine : null)).filter(Boolean), who = k => ppl.filter(s => s.keys.includes(k)).map(s => s.name.split(' ')[0]);
  // 🔴 सबके साझे बड़े काम: गिनती और किसके ज़िम्मे
  const n = k => A.out[k]?.n || 0, bad = k => (A.out[k]?.rows || []).filter(x => x.bad).length, big = [], add = (ic, t, k, red) => big.push({ ic, t, who: k ? who(k).join(', ') : 'सब', red: !!red });
  if (n('svc')) { const l = A.out.svc.rows, a = l.filter(x => x.w === 'आज').length; add('🔧', `सर्विस: आज ${a}, कल ${n('svc') - a}`, 'svc'); } if (n('book')) add('📅', `बुकिंग, Pickup और Drop: ${n('book')}`, 'book'); if (n('job')) add('🎫', `वर्कशॉप में ${n('job')} गाड़ियाँ${bad('job') ? `, ${bad('job')} का समय निकल गया` : ''}`, 'job', bad('job'));
  if (n('rto')) add('🚗', `RTO / बीमा बाक़ी: ${n('rto')}${bad('rto') ? `, ${bad('rto')} बहुत ज़रूरी` : ''}`, 'rto', bad('rto')); if (n('dem')) add('📝', `${n('dem')} ग्राहकों के parts: बताना या मँगाना है`, 'dem', bad('dem')); if (n('kit')) add('🔩', `${n('kit')} parts आने वाली सर्विस में कम पड़ेंगे`, 'kit', true); if (n('late')) add('📞', `${n('late')} ग्राहकों की सर्विस का समय निकल गया`, 'late'); if (n('quote') + n('lead')) add('📋', `Quotation और Showroom वाले ${n('quote') + n('lead')} फ़ोन`, 'quote');
  if (n('ins')) add('🛡️', `बीमा: ${n('ins')} को फ़ोन`, 'ins'); if (seePay && n('pay')) add('💳', `${n('pay')} ग्राहकों से ${rs((A.out.pay.rows).reduce((s, x) => s + (x.amt || 0), 0))}${n('pay') > CAP ? ' से ज़्यादा' : ''} लेने हैं`, 'pay', true); if (n('bday')) add('🎂', `${n('bday')} जन्मदिन, बधाई भेजनी है`, 'bday');
  const g = A.goal; if (g?.n) add('🎯', g.done >= g.n ? `महीने का लक्ष्य पूरा: ${g.done} / ${g.n} गाड़ियाँ` : `लक्ष्य: ${g.done} / ${g.n} गाड़ियाँ, ${g.days - g.day + 1} दिन बाक़ी`, '', false);
  const meet = (await require('../routes/meetings').forMe(mine === null ? 'admin-1' : mine, mine === null).catch(() => [])).filter(m => m.day === A.T || m.live).map(m => ({ t: m.title, at: m.t }));
  return { today: A.T, name: me ? st.name : 'मालिक', role: me ? PU.ROLES[me.role] || st.pos || 'स्टाफ़' : '', owner: !me, big, meet, off: A.off, notice: A.pop.notice && (!A.pop.noticeTill || A.pop.noticeTill >= A.T) ? A.pop.notice : '', parts, total: parts.reduce((s, x) => s + x.n, 0), ...(owner ? { team: ppl.map(s => ({ id: s.id, name: s.name, role: PU.ROLES[s.role] || s.pos || '', does: s.does, single: A.single.includes(s.id) })) } : {}) };
}
module.exports = { plan };
