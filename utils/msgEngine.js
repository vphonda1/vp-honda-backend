// ════════════════════════════════════════════════════════════════════════════
// utils/msgEngine.js — 📨 ग्राहक को ईमेल और SMS: अपने-आप, एक साथ, या एक-एक 🆕
// ════════════════════════════════════════════════════════════════════════════
// ईमेल = Brevo (BREVO_API_KEY — वही जो OTP में है)      SMS = Fast2SMS का "DLT Manual" रास्ता
//   Render में: FAST2SMS_API_KEY, DLT_ENTITY_ID, FAST2SMS_SENDER_ID (न लिखें तो VPHNDA). हर template का DLT ID मालिक ऐप में भरते हैं.
//   WhatsApp अपने-आप नहीं जाता (उसके लिए Meta की मंज़ूरी चाहिए): ऐप सूची और संदेश तैयार रखता है, बटन दबाकर भेजते हैं.
//
// 🛑 सुरक्षा के नियम (सब यहीं):
//   • शुरू में सब बंद. मालिक चालू करें तभी कुछ जाता है; हर नियम, हर आदमी और हर भेजी जा रही सूची अलग से रुकती है.
//   • सुबह 10 से शाम 8 के बीच ही. एक बात का संदेश एक रास्ते एक ही बार (MsgLog.key अनोखी). एक आदमी को दिन में अपने-आप वाले ज़्यादा से ज़्यादा 2.
//   • रोज़ की हद: ईमेल 200 (Brevo मुफ़्त में 300 देता है, उसी में से login का OTP भी जाता है), SMS 100. मालिक बदल सकते हैं.
//   • बधाई और ऑफ़र के हर ईमेल में "अब न भेजें" का link. जिसने मना किया उसे अपने-आप कुछ नहीं जाता.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose'), crypto = require('crypto');
const A = require('./accounts'), C = require('./assistantCore'), RD = require('./reminderData'), CT = require('./contacts'), X = require('./msgTemplates'), Log = require('../models/MsgLog'), Camp = require('../models/MsgCamp'), Shop = require('../models/ShopSettings');

const M = n => mongoose.models[n], DAY = 864e5, HOURS = [10, 20], num = d => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY), plus = (d, n) => new Date((num(d) + n) * DAY).toISOString().slice(0, 10), T = RD.istToday, hour = () => +new Date(Date.now() + 330 * 60000).toISOString().slice(11, 13);
const MON = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'], ME = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDay = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : ''), engDay = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? `${+d.slice(8, 10)} ${ME[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : '');
const rs = n => Math.round(Number(n) || 0).toLocaleString('en-IN'), NTH = ['', 'पहली', 'दूसरी', 'तीसरी', 'चौथी', 'पाँचवीं', 'छठी', 'सातवीं'];
const nameOf = s => CT.nice(s).toLowerCase().replace(/(^|[\s.])([a-z])/g, (_, a, b) => a + b.toUpperCase()).slice(0, 30), carOf = v => String(v || '').replace(/[-\s]*OBD\s*2?B?/i, '').replace(/\s+/g, ' ').trim().slice(0, 28);

// ── रास्ते चालू हैं? ─────────────────────────────────────────────────────────────
const env = k => String(process.env[k] || '').trim().replace(/^["']|["']$/g, ''), entity = c => env('DLT_ENTITY_ID') || env('FAST2SMS_ENTITY_ID') || String(c.entity || ''), sender = () => env('FAST2SMS_SENDER_ID') || env('SMS_SENDER_ID') || 'VPHNDA';
function smsState(c) {
  if (!env('FAST2SMS_API_KEY')) return { ok: false, why: 'Render में FAST2SMS_API_KEY नहीं है', step: 'key' };
  if (!/^\d{10,25}$/.test(entity(c))) return { ok: false, why: 'DLT का Entity ID नहीं भरा', step: 'entity' };
  if (!Object.values(c.tpl || {}).some(t => t?.dlt)) return { ok: false, why: 'किसी template का DLT ID नहीं भरा', step: 'dlt' };
  return { ok: true, from: sender() };
}
let MAIL = { at: 0, v: null };                        // 5 मिनट याद, ताकि हर बार Brevo से न पूछें
async function mailState() { if (MAIL.v && Date.now() - MAIL.at < 5 * 60000) return MAIL.v; const s = await A.mailState().catch(() => ({ ok: false, why: 'Brevo से जवाब नहीं आया' })); MAIL = { at: Date.now(), v: { ok: !!s.ok, from: s.from || '', why: s.ok ? '' : s.why || 'Render में BREVO_API_KEY नहीं है' } }; return MAIL.v; }
const capOf = c => ({ email: Math.min(5000, Math.max(0, Number(c.cap?.email ?? 200))), sms: Math.min(5000, Math.max(0, Number(c.cap?.sms ?? 100))) });
const dayStart = () => new Date(Date.parse(`${T()}T00:00:00+05:30`));
async function usedToday() { const [email, sms] = await Promise.all(['email', 'sms'].map(ch => Log.countDocuments({ ch, ok: true, createdAt: { $gte: dayStart() } }))); return { email, sms }; }

// ── template: मालिक का बदला हुआ, नहीं तो तैयार वाला ──────────────────────────────────
async function templates(c) {
  const bd = await require('./birthday').messages().catch(() => ({ std: {} })), own = (Array.isArray(c.own) ? c.own : []).map(o => ({ ...o, own: 1, i: o.i || '✍️', who: o.who || 'all', kind: o.kind === 'svc' ? 'svc' : 'promo' }));
  return [...X.T, ...own].map(t => { const m = c.tpl?.[t.id] || {}, std = t.bd ? bd.std?.[t.bd] || '' : t.text; return { ...t, std: { subj: t.subj, text: std, sms: t.sms || '' }, subj: m.subj || t.subj || '', text: t.bd ? bd[t.bd] || std : m.text || t.text || '', sms: m.sms || t.sms || '', dlt: m.dlt || '', off: !!m.off }; });
}
/** हर जगह (पन्ने का "देखें", ईमेल, WhatsApp) एक ही तरह भरे */
const varsOf = v => { const o = { ...v }; if (o.d) { o['तारीख़'] = longDay(o.d); o._d = engDay(o.d); } delete o.d; return o; };
const smsVars = v => { const o = varsOf(v), f = X.FEST.find(z => X.nk(z.name) === X.nk(o['त्योहार'])); if (o._d) o['तारीख़'] = o._d; if (o['रक़म']) o['रक़म'] = String(o['रक़म']).replace('₹', 'Rs '); if (f) o['त्योहार'] = X.ROMAN[f.id]; if (o['त्योहारSMS']) o['त्योहार'] = o['त्योहारSMS']; if (o['ऑफ़रSMS']) o['ऑफ़र'] = o['ऑफ़रSMS']; return o; };

// ── "अब न भेजें" ────────────────────────────────────────────────────────────────
const sig = p => crypto.createHmac('sha256', C.secret()).update(`msgoff|${p}`).digest('base64url').slice(0, 22), offToken = p => `${Buffer.from(String(p)).toString('base64url')}.${sig(p)}`;
const offWho = t => { const [a, b] = String(t || '').split('.'); if (!a || !b) return ''; const p = Buffer.from(a, 'base64url').toString(); return C.safeEqual(b, sig(p)) ? p : ''; };
const base = () => env('RENDER_EXTERNAL_URL') || env('BACKEND_URL') || 'https://vp-honda-backend.onrender.com';
async function setStop(who, on = true) { const w = String(who || '').trim().toLowerCase(); if (!w) return; await Shop.updateOne({ key: 'msg' }, on ? { $addToSet: { 'msg.stop': w } } : { $pull: { 'msg.stop': w } }, { upsert: true, strict: false }); RD.clear(); }

// ── भेजना ────────────────────────────────────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function mailHtml(text, { promo, off } = {}) {
  const body = esc(text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').split(/\n{2,}/).map(p => `<p style="margin:0 0 14px">${p.replace(/\n/g, '<br>')}</p>`).join('');
  return `<div style="background:#f1f5f9;padding:16px 8px;font-family:Arial,'Noto Sans Devanagari',sans-serif"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0"><div style="background:#cc0000;color:#fff;padding:14px 18px;font-size:19px;font-weight:bold">V P HONDA<div style="font-size:12px;font-weight:normal">नरसिंहगढ़ रोड, परवलिया सड़क, भोपाल</div></div><div style="padding:18px;font-size:16px;line-height:1.6;color:#0f172a">${body}</div><div style="padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.6;color:#475569">📞 <a href="tel:+919713394738" style="color:#0f172a">9713394738</a>${promo && off ? `<br>ऐसे संदेश नहीं चाहिए? <a href="${esc(off)}" style="color:#475569">अब न भेजें</a>` : ''}</div></div></div>`;
}
const plain = t => String(t || '').replace(/\*([^*\n]+)\*/g, '$1');
async function email({ to, name, subj, text, promo, who }) {
  const off = promo ? `${base()}/api/msg/off?t=${offToken(who || to)}` : '';
  await A.sendCustom({ to, name, subject: plain(subj).slice(0, 120) || 'V P HONDA', html: mailHtml(text, { promo, off }), text: `${plain(text)}\n\nV P HONDA, भोपाल · 9713394738${off ? `\n\nअब न भेजें: ${off}` : ''}`, headers: off ? { 'List-Unsubscribe': `<${off}>` } : undefined });
}
async function sms({ to, text, dlt }, c) {
  try {
    const { data } = await require('axios').post('https://www.fast2sms.com/dev/bulkV2', { route: 'dlt_manual', sender_id: sender(), entity_id: entity(c), template_id: dlt, message: text, flash: 0, numbers: to }, { headers: { authorization: env('FAST2SMS_API_KEY') }, timeout: 15000 });
    if (data?.return !== true) throw Object.assign(new Error(String([].concat(data?.message || 'नहीं गया').join(' ')).slice(0, 140)), { said: 1 });
  } catch (e) {
    const s = e.response?.status, m = String([].concat(e.response?.data?.message || e.message || '').join(' ')).slice(0, 140);
    const why = /balance|wallet|recharge/i.test(m) ? 'Fast2SMS में पैसे ख़त्म हैं' : s === 401 || /authoriz|api key/i.test(m) ? 'FAST2SMS_API_KEY ग़लत है' : /template|entity|sender|header|dlt/i.test(m) ? `DLT से नहीं मिला: ${m}` : s || e.said ? `Fast2SMS: ${m}` : 'Fast2SMS तक नहीं पहुँचे';
    throw Object.assign(new Error(why), { why, temp: !e.said && (!s || s >= 500 || s === 429), stop: /पैसे ख़त्म|KEY ग़लत/.test(why) });
  }
}
/**
 * एक संदेश, एक रास्ता. पहले key पक्की करो, फिर भेजो: दो जगह से एक साथ चले तो भी एक ही जाए.
 * लौटाता है: { ok, why, dup, stop }   stop = यह रास्ता अभी सबके लिए बंद है (सीमा, key, पैसे)
 */
const LAST = {};                                      // पिछली बार ईमेल / SMS क्यों नहीं गया
async function send(o, c) {
  const { k, ch, kind, tpl, p, e, n, v = {}, by = '', force } = o, key = `${k}|${ch}`, row = { key, k, ch, kind, tpl: tpl.id || '', p: p || '', n: n || '', to: ch === 'email' ? e : '', by, ok: null };
  const vars = { नाम: nameOf(n), ...v }, smsText = ch === 'sms' ? X.fillSms(tpl.sms, smsVars(vars)) : '';
  if (ch === 'sms' && !smsText) return { ok: false, why: 'SMS की कोई जगह ख़ाली है' };
  try { await Log.create(row); } catch (x) {
    if (x?.code !== 11000 && !/E11000/.test(x?.message || '')) throw x;
    const old = await Log.findOne({ key }).lean(); if (!old || old.ok !== false || !(force || (old.temp && old.try < 3))) return { ok: false, dup: 1, why: old?.ok ? 'पहले जा चुका है' : old?.why || 'पहले कोशिश हो चुकी है' };
    if (!await Log.findOneAndUpdate({ key, ok: false, try: old.try }, { $set: { ok: null, why: '', to: row.to }, $inc: { try: 1 } })) return { ok: false, dup: 1 };
  }
  try {
    if (ch === 'email') await email({ to: e, name: nameOf(n), subj: X.fill(tpl.subj, varsOf(vars)), text: X.fill(tpl.text, varsOf(vars)), promo: tpl.kind === 'promo', who: p || e });
    else await sms({ to: p, text: smsText, dlt: tpl.dlt }, c);
    await Log.updateOne({ key }, { $set: { ok: true, ...(ch === 'sms' ? { sms: X.smsParts(smsText) } : {}) } });
    if (tpl.bd && o.bk) await require('../models/BirthdayWish').create({ key: o.bk, name: n, by: 'अपने-आप' }).catch(() => {});
    return { ok: true };
  } catch (x) {
    const why = String(x.why || x.message || 'नहीं गया').slice(0, 160); LAST[ch] = { why, at: Date.now() };
    if (x.stop) await Log.deleteOne({ key }); else await Log.updateOne({ key }, { $set: { ok: false, why, temp: !!x.temp } });       // रास्ता ही बंद था (सीमा, key, पैसे) → इसका गिनना नहीं, बाद में फिर जाए
    return { ok: false, why, stop: !!x.stop, temp: !!x.temp };
  }
}

// ── ⚡ आज किसे क्या जाना है ───────────────────────────────────────────────────────
/** एक पंक्ति: { k (अनोखी), r नियम, t template, p, n, v, bk } */
async function dueList(c, today = T()) {
  const out = [], on = id => !!c.autos?.[id]?.on, [{ reminders, map }, ct] = await Promise.all([RD.full(), CT.all()]), L = new Map(ct.list.map(x => [x.p, x])), one = v => CT.mobs(v)[0] || '';
  const add = (r, t, k, raw, n, v, o = {}) => { const p = one(raw); if (!p || ct.ours.includes(p) || out.some(z => z.k === k)) return; out.push({ k, r, t, p, n: CT.nice(n) || L.get(p)?.n || '', v, on: on(r), ...o }); };
  const live = reminders.filter(r => !r.closed && !r.snoozed && !r.lapsed && (r.source === 'auto' || r.source === 'tracker')), dd = r => (r.dueDate ? new Date(+new Date(r.dueDate) + 330 * 60000).toISOString().slice(0, 10) : '');
  for (const r of live) {
    const d = r.daysRemaining, due = dd(r), reg = /^[A-Z]{2}\d/.test(r.regNo || '') ? r.regNo : '', v = { 'गाड़ी': carOf(r.vehicle), 'नंबर': reg, d: due }; if (d === null || d === undefined || !due) continue;
    if (r.type === 'service') { const s = { ...v, 'सर्विस': NTH[r.serviceNo] || 'अगली' }; if (d <= 3 && d >= 1) add('svc', 'svcdue', `svc:${r.id}:${due}:a`, r.customerPhone, r.customerName, s); else if (d <= -7 && d >= -10) add('svc', 'svclate', `svc:${r.id}:${due}:b`, r.customerPhone, r.customerName, s); }
    else if (r.type === 'insurance-renewal') { if (d <= 15 && d >= 13) add('ins', 'ins', `ins:${r.id}:${due}:a`, r.customerPhone, r.customerName, v); else if (d <= 3 && d >= 1) add('ins', 'ins', `ins:${r.id}:${due}:b`, r.customerPhone, r.customerName, v); }
    else if (r.type === 'payment' && r.amount > 0) { const s = { ...v, 'रक़म': `₹${rs(r.amount)}` }; if (d === 0) add('due', 'due', `due:${r.id}:${due}:0`, r.customerPhone, r.customerName, s); else if (d <= -7 && d > -35 && -d % 7 <= 2) add('due', 'duelate', `due:${r.id}:${due}:${Math.floor(-d / 7)}`, r.customerPhone, r.customerName, s); }
  }
  for (const r of Object.values(map)) {
    const l = r.lastVisit?.date, reg = /^[A-Z]{2}\d/.test(r.regNo || '') ? r.regNo : ''; if (l && num(today) - num(l) >= 2 && num(today) - num(l) <= 4) add('after', 'after', `after:${r.regNo}:${l}`, r.phone, r.customerName, { 'गाड़ी': carOf(r.vehicle), 'नंबर': reg, d: l });
    const s = r.ours && r.purchaseDate; if (s && num(today) - num(s) >= 1 && num(today) - num(s) <= 3) add('thanks', 'thanks', `thanks:${r.customerId || r.regNo}`, r.phone, r.customerName, { 'गाड़ी': carOf(r.vehicle), d: r.next?.date || '' });
  }
  const get = (n, q, sel) => (M(n) ? M(n).find(q).select(sel).lean().catch(() => []) : []), back = n => new Date(Date.parse(`${plus(today, -n)}T00:00:00+05:30`));
  const [rto, pay, book, quotes] = await Promise.all([get('RtoRecord', { rtoDate: { $gte: plus(today, -3), $lte: today }, regNo: { $nin: ['', null] } }, 'name phone model regNo rtoDate'), get('PaymentReceipt', { createdAt: { $gte: back(1) } }, 'customerName customerPhone amount receiptDate receiptNumber'), get('Appointment', { date: plus(today, 1), status: 'scheduled' }, 'customerName customerPhone date time'), get('Quotation', {}, 'customerName mobile phone model date createdAt status followUpDates')]);
  for (const x of rto) add('reg', 'reg', `reg:${x._id}`, x.phone, x.name, { 'गाड़ी': carOf(x.model), 'नंबर': x.regNo });
  for (const x of pay) { const d = CT.day(x.receiptDate); if (d && num(today) - num(d) <= 1 && num(today) >= num(d)) add('paid', 'paid', `paid:${x._id}`, x.customerPhone, x.customerName, { 'रक़म': `₹${rs(x.amount)}`, d, 'बात': x.receiptNumber }); }
  for (const x of book) add('book', 'book', `book:${x._id}:${x.date}`, x.customerPhone, x.customerName, { d: x.date, 'समय': x.time });
  for (const x of quotes) { const d = CT.day(x.date || x.createdAt), p = one(x.mobile || x.phone), g = d ? num(today) - num(d) : 0; if (!p || g < 2 || g > 9 || (L.get(p)?.g.sale || '') >= d) continue; const v = { 'गाड़ी': carOf(x.model) }; if (g <= 3) add('quote', 'quote', `quote:${x._id}:a`, p, x.customerName, v); else if (g >= 7 && x.status !== 'Cold') add('quote', 'quote2', `quote:${x._id}:b`, p, x.customerName, v); }
  for (const x of ct.list) if (x.g.visit && !x.g.sale && !x.g.quote) { const g = num(today) - num(x.g.visit); if (g >= 1 && g <= 2) add('visit', 'visit', `visit:${x.p}:${x.g.visit}`, x.p, x.n, { 'गाड़ी': carOf(x.veh) || 'नई Honda' }); }
  for (const x of await require('./birthday').todays().catch(() => [])) if (!x.done) add(x.of ? 'nom' : 'bday', x.of && !x.own ? 'nom' : 'bday', `bday:${x.k}:${today.slice(0, 4)}`, x.ph, x.of ? (x.own ? x.name : x.of) : x.name, { 'नाम': nameOf(x.name), 'ग्राहक': nameOf(x.of || x.name), 'रिश्ता': x.say || '' }, { bk: `${x.k}:${today.slice(0, 4)}` });
  return out;
}
/** हर पंक्ति के साथ: किस रास्ते जाएगी, या क्यों नहीं */
async function queue(c) {
  const [l, ct, tpl, mail, log] = await Promise.all([dueList(c), CT.all(), templates(c), mailState(), Log.find({ createdAt: { $gte: new Date(Date.now() - 45 * DAY) }, kind: { $ne: 'camp' } }).select('k ch ok why kind by updatedAt').lean()]), L = new Map(ct.list.map(x => [x.p, x])), TP = new Map(tpl.map(t => [t.id, t])), S = smsState(c), byK = new Map(); log.forEach(x => byK.set(x.k, [...(byK.get(x.k) || []), x]));
  return l.map(x => {
    const t = TP.get(x.t), a = L.get(x.p) || {}, mode = c.autos?.[x.r]?.ch || 'auto', lg = byK.get(x.k) || [], can = { email: mail.ok && !!a.e, sms: S.ok && !!t.dlt }; let ch = [];
    if (mode === 'email') ch = can.email ? ['email'] : []; else if (mode === 'sms') ch = can.sms ? ['sms'] : []; else if (mode === 'both') ch = ['email', 'sms'].filter(z => can[z]); else ch = can.email ? ['email'] : can.sms ? ['sms'] : [];
    const done = lg.find(z => z.ok && z.ch !== 'no'), no = lg.find(z => z.ch === 'no'), bad = lg.find(z => z.ok === false);
    const st = done ? 'sent' : no ? 'no' : a.stop ? 'stop' : bad && !(bad.temp && bad.try < 3) && !ch.some(z => !lg.some(y => y.ch === z)) ? 'bad' : ch.length ? 'go' : 'wa';
    return { ...x, name: nameOf(x.n), e: a.e || '', ch, st, ...(done ? { via: done.ch, at: done.updatedAt, by: done.by } : {}), ...(bad && !done ? { why: bad.why } : {}) };
  });
}
/** दिन में एक आदमी को अपने-आप वाले 2 से ज़्यादा नहीं */
async function runAutos(c) {
  if (!c.on) return 0; const l = (await queue(c)).filter(x => x.on && x.st === 'go'); if (!l.length) return 0;
  const cap = capOf(c), used = await usedToday(), tpl = new Map((await templates(c)).map(t => [t.id, t])), day = await Log.find({ kind: 'auto', ok: true, createdAt: { $gte: dayStart() } }).select('p').lean(), per = new Map(), off = new Set(); day.forEach(x => per.set(x.p, (per.get(x.p) || 0) + 1)); let n = 0;
  for (const x of l) {
    if ((per.get(x.p) || 0) >= 2 && x.r !== 'paid' && x.r !== 'book') continue;
    for (const ch of x.ch) { if (off.has(ch) || used[ch] >= cap[ch]) continue; const r = await send({ k: x.k, ch, kind: 'auto', tpl: tpl.get(x.t), p: x.p, e: x.e, n: x.n, v: x.v, bk: x.bk }, c); if (r.ok) { used[ch]++; n++; per.set(x.p, (per.get(x.p) || 0) + 1); } if (r.stop) off.add(ch); }
  }
  return n;
}

// ── 🪔 त्योहार और 📣 एक साथ भेजना ─────────────────────────────────────────────────
const festDate = (f, c, y) => { const s = c.fest?.[f.id]?.date; if (s && s.startsWith(String(y))) return s; const d = typeof f.on === 'string' ? f.on : f.on[y]; return d ? `${y}-${d}` : ''; };
/** आने वाले त्योहार: अगली तारीख़ (एक साल के अंदर), चालू है या नहीं */
function fests(c, today = T()) {
  const y = +today.slice(0, 4), own = (Array.isArray(c.festOwn) ? c.festOwn : []).map(f => ({ ...f, i: '🎉', on: {}, own: 1 }));
  return [...X.FEST, ...own].map(f => { const d = f.own ? (f.date >= today ? f.date : '') : [festDate(f, c, y), festDate(f, c, y + 1)].find(z => z && z >= today) || '', s = c.fest?.[f.id] || {}; return { id: f.id, i: f.i, name: f.name, d, on: !!s.on, offer: s.offer || '', offerSms: s.offerSms || '', who: s.who || ['sale', 'svc'], fixed: typeof f.on === 'string', ...(f.own ? { own: 1 } : {}) }; }).sort((a, b) => (a.d || '9') < (b.d || '9') ? -1 : 1);
}
const inGroups = (x, g) => g.includes('all') || g.some(k => k in x.g) || (g.includes('out') && 'svc' in x.g && !('sale' in x.g)) || (g.includes('open') && ('quote' in x.g || 'visit' in x.g) && !('sale' in x.g)) || (g.includes('old') && 'svc' in x.g && x.g.svc < plus(T(), -180))
  || (g.includes('vbuy') && 'visit' in x.g && x.why === 'Purchase' && !('sale' in x.g)) || (g.includes('vsvc') && 'visit' in x.g && ['Service', 'Spare Parts', 'Insurance'].includes(x.why)) || (g.includes('vlook') && 'visit' in x.g && ['Look', 'General Inquiry'].includes(x.why)) || (g.includes('app') && x.app) || (g.includes('noapp') && 'sale' in x.g && !x.app && !x.two);      // 🆕 showroom में किसलिए आए · ऐप जुड़ा / नहीं जुड़ा
/** किन लोगों को: groups + मॉडल; जिन्होंने मना किया वे नहीं */
async function people(groups, model = '') { const g = (Array.isArray(groups) ? groups : []).map(String), m = String(model || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); const l = (await CT.all()).list.filter(x => !x.stop && x.who !== 'bad' && inGroups(x, g) && (!m || String(x.veh || '').toUpperCase().replace(/[^A-Z0-9]/g, '').includes(m))), ps = new Set(l.map(x => x.p)), mails = new Set();
  // एक आदमी को एक ही बार: दूसरा नंबर छोड़ो, और एक ही ईमेल दो नामों पर हो तो पहली बार ही
  return l.filter(x => !(x.two && ps.has(x.two) && x.two !== x.p)).map(x => { if (!x.e) return x; if (mails.has(x.e)) return { ...x, e: '' }; mails.add(x.e); return x; });
}
async function makeCamp({ key, title, tpl, subj, text, vars, ch, at = 0, by = '', list }) {
  const c = await CT.conf(), t = (await templates(c)).find(x => x.id === tpl) || null, S = smsState(c), mail = await mailState(), chs = ch.filter(z => z === 'email' || z === 'sms');
  const rows = list.map(x => { const can = [chs.includes('email') && mail.ok && x.e ? 'email' : '', chs.includes('sms') && S.ok && t?.dlt ? 'sms' : ''].filter(Boolean); return { p: x.p, e: x.e || '', n: x.n, v: carOf(x.veh), r: x.reg || '', st: can.length ? 'w' : 'm' }; });
  try { return await Camp.create({ ...(key ? { key } : {}), title: String(title || t?.name || 'संदेश').slice(0, 80), tpl: tpl || '', subj: subj || t?.subj || '', text: text || t?.text || '', vars: vars || {}, ch: chs, at, by, list: rows, state: rows.some(r => r.st === 'w') ? 'run' : 'done' }); }
  catch (e) { if (key && (e?.code === 11000 || /E11000/.test(e?.message || ''))) return null; throw e; }
}
async function runFests(c) {
  if (!c.on) return; const today = T();
  for (const f of fests(c, today)) { if (!f.on || f.d !== today) continue; const key = `fest:${f.id}:${today.slice(0, 4)}`; if (await Camp.findOne({ key }).select('_id').lean()) continue; await makeCamp({ key, title: `${f.name} की बधाई`, tpl: 'fest', vars: { 'त्योहार': f.name, 'ऑफ़र': f.offer, 'ऑफ़रSMS': f.offerSms }, ch: ['email', 'sms'], by: 'अपने-आप', list: await people(f.who) }); }
}
let busy = false, again = false;
/** चालू सूचियाँ आगे बढ़ाओ. एक साथ दो बार नहीं; रोकें दबते ही अगले आदमी से पहले रुक जाता है */
async function runCamps(c) {
  const h = hour(); if (h < HOURS[0] || h >= HOURS[1]) return 0; let n = 0; const cap = capOf(c), tpls = await templates(c);
  for (const { _id } of await Camp.find({ state: 'run', at: { $lte: Date.now() } }).select('_id').lean()) {
    const K = await Camp.findById(_id).lean(), t0 = tpls.find(t => t.id === K.tpl) || { id: '', kind: 'promo', sms: '', dlt: '' }, tpl = { ...t0, subj: K.subj, text: K.text }, used = await usedToday(), off = new Set(), stop = CT.stopSet(await CT.conf()); let note = '', left = 0;
    for (const [i, x] of K.list.entries()) {
      if (x.st !== 'w') continue; if ((await Camp.findById(_id).select('state').lean())?.state !== 'run') { note = 'रोका'; break; }
      if (stop.has(x.p) || (x.e && stop.has(x.e))) { await Camp.updateOne({ _id }, { $set: { [`list.${i}.st`]: 'x', [`list.${i}.why`]: 'मना किया है' } }); continue; }
      const ways = K.ch.filter(z => (z === 'email' ? x.e : t0.dlt && smsState(c).ok)), open = ways.filter(z => !off.has(z) && used[z] < cap[z]);
      if (!open.length && ways.length) { left++; note = [...off].length ? note : 'आज की हद पूरी, बाक़ी कल सुबह 10 बजे से'; continue; }
      let ok = false, why = ''; for (const ch of open.length ? (K.ch.length > 1 ? [open[0]] : open) : []) { const r = await send({ k: `camp:${_id}:${x.p}`, ch, kind: 'camp', tpl, p: x.p, e: x.e, n: x.n, by: K.by, v: { ...K.vars, 'गाड़ी': x.v, 'नंबर': x.r } }, c); if (r.ok || (r.dup && r.why === 'पहले जा चुका है')) { ok = true; if (r.ok) { used[ch]++; n++; } } else { why = r.why; if (r.stop) { off.add(ch); note = r.why; left++; } } }
      if (!ok && [...off].length && !open.some(z => !off.has(z))) continue;                    // रास्ता ही बंद है: यह आदमी बाक़ी रहे
      await Camp.updateOne({ _id }, { $set: { [`list.${i}.st`]: ok ? 's' : 'f', ...(why ? { [`list.${i}.why`]: why } : {}) } });
    }
    if (note === 'रोका') continue; const now = await Camp.findById(_id).select('list.st').lean(); await Camp.updateOne({ _id, state: 'run' }, { $set: { note, ...(now.list.some(x => x.st === 'w') ? {} : { state: 'done' }) } });
  }
  return n;
}
/** हर 10 मिनट (routes/reminderPush.js) और "भेजें" दबाते ही */
async function tick() {
  if (busy) { again = true; return; } if (mongoose.connection.readyState !== 1) return; busy = true;
  try { do { again = false; const c = await CT.conf(), h = hour(); if (h >= HOURS[0] && h < HOURS[1]) { await runFests(c); await runCamps(c); await runAutos(c); } } while (again); } catch (e) { console.error('[msg]', e.message); } finally { busy = false; }
}
/** Dashboard: आज अपने-आप कितने गए, कितने WhatsApp से भेजने हैं */
const brief = () => RD.keep('msgbrief', async () => { const c = await CT.conf(); if (!c.on) return { on: false }; const q = (await queue(c)).filter(x => x.on), u = await usedToday(); return { on: true, sent: u.email + u.sms, go: q.filter(x => x.st === 'go').length, wa: q.filter(x => x.st === 'wa').length, bad: q.filter(x => x.st === 'bad').length }; });

module.exports = { LAST, smsState, mailState, capOf, usedToday, templates, varsOf, smsVars, queue, dueList, fests, people, inGroups, makeCamp, send, email, sms, tick, brief, offToken, offWho, setStop, entity, sender, nameOf, carOf, longDay, mailHtml, plain, HOURS };
