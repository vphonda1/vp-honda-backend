// ════════════════════════════════════════════════════════════════════════════
// utils/otpSms.js — 📱 code / OTP का SMS (Fast2SMS): सही रास्ता ख़ुद चुनना, और न जाए तो वजह साफ़ बताना 🆕
// ════════════════════════════════════════════════════════════════════════════
// पहले OTP सिर्फ़ Fast2SMS के "Quick" रास्ते से जाता था. वह रास्ता DLT नहीं देखता और Fast2SMS में अलग से चालू करना पड़ता है,
// इसलिए DLT पूरा होने पर भी SMS नहीं जाता था और वजह कहीं दिखती नहीं थी. अब इस क्रम से:
//   1. DLT   — Fast2SMS के DLT Manager में मंज़ूर OTP वाला template. ऐप सूची ख़ुद पढ़कर ढूँढता है; मालिक Message ID भी भर सकते हैं.
//   2. हाथ से — ऐप के "Template" पेज पर OTP वाला अपना template, जिसका DLT ID भरा हो (utils/msgEngine.js वाला रास्ता).
//   3. Quick — ऊपर के दोनों न हों या Fast2SMS साफ़ मना कर दे तो.
// Render: FAST2SMS_API_KEY · DLT_ENTITY_ID · FAST2SMS_SENDER_ID
// ⚠️ code, पूरा नंबर और key कभी log में नहीं.
// ════════════════════════════════════════════════════════════════════════════
const axios = () => require('axios'), CT = require('./contacts'), Shop = require('../models/ShopSettings'), RD = require('./reminderData');
const URL = 'https://www.fast2sms.com/dev/', env = k => String(process.env[k] || '').trim().replace(/^["']|["']$/g, '');
const key = () => env('FAST2SMS_API_KEY'), senderOf = () => env('FAST2SMS_SENDER_ID') || env('SMS_SENDER_ID') || 'VPHNDA', head = () => ({ authorization: key() });
/** DLT पर दर्ज कराने वाला तैयार संदेश (पहले से OTP वाला template न हो तो) */
const ASK = 'Your V P HONDA login OTP is {#var#}. Do not share it with anyone. V P HONDA Bhopal';

// ── जवाब समझना ───────────────────────────────────────────────────────────────
const WHY = {
  416: 'Fast2SMS के wallet में पैसे नहीं हैं। recharge करें।',
  412: 'FAST2SMS_API_KEY ग़लत है। Fast2SMS → Dev API से नई key लेकर Render में डालें।', 413: 'Fast2SMS में यह API key बंद है। Dev API में चालू करें।', 430: 'Fast2SMS में यह API key बंद है। Dev API से नई key लें।', 431: 'Fast2SMS की API key का समय पूरा हो गया। नई key लेकर Render में डालें।',
  432: 'Fast2SMS ने हमारे सर्वर का पता (IP) रोका है। Dev API में उस key पर IP की रोक हटाएँ।', 433: 'इस API key को SMS भेजने की इजाज़त नहीं है। Fast2SMS → Dev API में इजाज़त दें।', 414: 'Fast2SMS ने हमारे सर्वर का पता (IP) रोका है।', 415: 'Fast2SMS का खाता बंद है। उनसे बात करें।',
  428: 'Fast2SMS में "Quick API Access" बंद है और DLT में OTP वाला template नहीं मिला। अभी चालू करने को: Fast2SMS → Account Setting → API Key → "Quick API Access" का बटन चालू करें।', 998: 'Fast2SMS ने Quick रास्ता बंद रखा है। DLT में OTP वाला template चाहिए।', 999: 'Fast2SMS में कम से कम ₹100 का एक recharge पूरा होना चाहिए।', 996: 'Fast2SMS में website की जाँच (verification) बाक़ी है।',
  406: 'Sender ID नहीं मिला। Fast2SMS के DLT Manager वाला ही, उन्हीं बड़े अक्षरों में चाहिए।', 424: 'Message ID नहीं मिला। Fast2SMS के DLT Manager में template के साथ लिखा छोटा नंबर चाहिए, 19 अंकों वाला नहीं।', 425: 'template Fast2SMS से नहीं मिला।', 434: 'template की ख़ाली जगह में अंक नहीं चलते। DLT पर उसका प्रकार बदलें।', 500: 'यह template या Sender ID DLT पर रुका हुआ है।',
  427: 'यह नंबर DND पर है, इसलिए Quick रास्ते का SMS नहीं जाता। DLT template से जाएगा।', 995: 'इसी नंबर पर बार-बार SMS गया, इसलिए Fast2SMS ने रोका। कुछ देर बाद करें।', 411: 'Fast2SMS ने मोबाइल नंबर नहीं माना।',
};
const STOP = new Set([412, 413, 414, 415, 416, 430, 431, 432, 433, 411]);      // दूसरा रास्ता आज़माने से भी यही होगा
const words = m => String([].concat(m || '').join(' ')).replace(/\s+/g, ' ').slice(0, 140);
/** Fast2SMS की गड़बड़ी → { code, why, sure }   sure = Fast2SMS ने साफ़ मना किया (SMS नहीं गया) */
function bad(e) {
  const r = e.response, d = r?.data ?? e.data, m = words(d?.message || (r ? '' : e.message)), c = Number(d?.status_code) || (r?.status === 401 ? 412 : /balance|wallet/i.test(m) ? 416 : /quick api access/i.test(m) ? 428 : 0);
  if (!r && !e.data) return { code: 0, why: 'Fast2SMS तक नहीं पहुँचे। थोड़ी देर बाद फिर देखें।', sure: false };
  return { code: c, why: WHY[c] || `Fast2SMS ने मना किया: ${m || r?.status || ''}`, sure: !(r?.status >= 500), said: m };
}
async function post(body) { const { data } = await axios().post(`${URL}bulkV2`, body, { headers: head(), timeout: 12000 }); if (data?.return !== true) throw Object.assign(new Error('नहीं गया'), { data: data || {} }); }

// ── DLT Manager की सूची ───────────────────────────────────────────────────────
const VAR = /\{#\s*[a-z]+\s*#\}/gi, OTP = /\botp\b|one[\s-]?time|verif|\bcode\b|passcode|ओटीपी|कोड/i;
/** जवाब की शक्ल बदल भी जाए तो चले: जहाँ भी message_id मिले वहीं से शब्द और Sender ID उठाओ */
function readList(x, up = {}, out = []) {
  if (Array.isArray(x)) { x.forEach(y => readList(y, up, out)); return out; } if (!x || typeof x !== 'object') return out;
  const get = re => Object.entries(x).find(([k, v]) => re.test(k) && ['string', 'number'].includes(typeof v) && String(v).trim())?.[1], own = get(/^(sender_?id|header|sender)$/i), S = own ? String(own) : Array.isArray(x.sender_id) ? String(x.sender_id[0]?.sender_id || x.sender_id[0] || '') || up.sender : up.sender, mid = get(/^message_?id$/i);
  if (mid) { const text = Object.entries(x).filter(([k, v]) => typeof v === 'string' && !/id$|date|time|name|status|type/i.test(k)).map(([, v]) => v).sort((a, b) => b.length - a.length)[0] || '', st = String(get(/status/i) || ''); if (text.length > 8) out.push({ mid: String(mid), sender: S || '', text, off: /reject|pending|block|disable|inactive/i.test(st) }); }
  Object.values(x).forEach(v => { if (v && typeof v === 'object') readList(v, { sender: S }, out); }); return out;
}
/** template की ख़ाली जगहें भरो. कौन सी जगह किसकी है, पक्का न हो तो null: ग़लत संदेश नहीं भेजना */
function values(text, code, mins) {
  const ms = [...String(text || '').matchAll(VAR)]; let put = false; const out = [];
  for (const m of ms) { const after = text.slice(m.index + m[0].length); if (/^\s*(min|मिनट)/i.test(after)) out.push(String(mins)); else if (/^\s*(hour|hr|घंट)/i.test(after)) out.push(String(Math.max(1, Math.round(mins / 60)))); else if (!put) { put = true; out.push(code); } else return null; }
  return put ? out.join('|') : null;
}
const fits = t => !t.off && OTP.test(t.text) && !!values(t.text, '123456', 10);
let LIST = { at: 0, l: null };
async function list(fresh) {
  if (!key()) return []; if (!fresh && LIST.l && Date.now() - LIST.at < 10 * 60000) return LIST.l;
  const { data } = await axios().get(`${URL}dlt_manager`, { params: { type: 'template' }, headers: head(), timeout: 9000 }), l = [...new Map(readList(data).map(t => [t.mid, t])).values()].slice(0, 200); LIST = { at: Date.now(), l, odd: !l.length && JSON.stringify(data?.data ?? data ?? '').length > 160 }; return l;
}
const save = async o => { await Shop.updateOne({ key: 'msg' }, o ? { $set: { 'msg.otpSms': o } } : { $unset: { 'msg.otpSms': 1 } }, { upsert: true, strict: false }); RD.clear(); };
/** कौन सा template: मालिक का चुना → पिछली बार मिला → अभी की सूची से */
async function pick(c, fresh) {
  const s = c.otpSms; if (s?.mid && (!fresh || s.by === 'me')) return s;
  const l = (await list(fresh).catch(() => [])).filter(fits), t = l.find(x => x.sender === senderOf()) || l[0]; if (!t) return null;
  const o = { mid: t.mid, sender: t.sender || senderOf(), text: t.text, by: 'auto' }; await save(o).catch(() => {}); return o;
}

// ── भेजना ────────────────────────────────────────────────────────────────────
let LAST = null;                                             // { ok, via, why, at, to }: मालिक को दिखाने के लिए
const VIA = { dlt: 'DLT template', own: 'ऐप का DLT template', q: 'Quick रास्ता' };
/** to पर code भेजो → { ok, via, why }. कभी throw नहीं करता */
async function send(to, code, mins = 10, quickOk = () => true) {
  const done = r => { LAST = { ...r, at: Date.now(), to: `••••••${String(to).slice(-4)}` }; if (!r.ok) console.error('[otp-sms]', r.code || '', r.why); return r; };
  if (!key()) return done({ ok: false, why: 'Render में FAST2SMS_API_KEY नहीं है।' });
  const c = await CT.conf(), first = []; let t = await pick(c);
  for (let i = 0; t && i < 2; i++) {
    try { await post({ route: 'dlt', sender_id: t.sender || senderOf(), message: t.mid, variables_values: values(t.text, code, mins) || code, flash: 0, numbers: to }); return done({ ok: true, via: 'dlt' }); }
    catch (e) { const b = bad(e); first.push(b); if (!b.sure || STOP.has(b.code)) return done({ ok: false, via: 'dlt', ...b }); const n = !i && t.by !== 'me' ? await pick(c, true) : null; if (!n || n.mid === t.mid) break; t = n; }      // template बदल गया हो → सूची ताज़ा करके एक बार और
  }
  const E = require('./msgEngine'), ot = /^\d{10,25}$/.test(E.entity(c)) ? (await E.templates(c).catch(() => [])).find(x => x.own && x.dlt && OTP.test(x.sms) && (x.sms.match(/\{[^{}\n]{1,24}\}/g) || []).length === 1) : null;
  if (ot) { try { await post({ route: 'dlt_manual', sender_id: senderOf(), entity_id: E.entity(c), template_id: ot.dlt, message: ot.sms.replace(/\{[^{}\n]{1,24}\}/, code), flash: 0, numbers: to }); return done({ ok: true, via: 'own' }); } catch (e) { const b = bad(e); first.push(b); if (!b.sure || STOP.has(b.code)) return done({ ok: false, via: 'own', ...b }); } }
  if (!quickOk()) return done({ ok: false, via: 'q', ...(first[0] || { why: 'DLT में OTP वाला template नहीं है, और महँगे Quick SMS की हद (एक नंबर पर घंटे में 1, दिन में 15) पूरी हो गई।' }) });      // 🆕 💰
  try { await post({ route: 'q', language: 'english', flash: 0, numbers: to, message: `VP Honda login OTP: ${code}. Valid ${mins >= 60 ? '1 hour' : `${mins} minutes`}. Do not share.` }); return done({ ok: true, via: 'q' }); }
  catch (e) { const b = bad(e); return done({ ok: false, via: 'q', ...(first[0] && [428, 998, 999, 996].includes(b.code) ? first[0] : b) }); }      // DLT वाला था तो उसी की वजह काम की है
}

// ── 💬 WhatsApp पर OTP (Fast2SMS में WhatsApp Business नंबर जुड़ा और OTP वाला template Meta से मंज़ूर हो तो) 🆕 ─────────
// ऐप ख़ुद ढूँढता है; कुछ भरना नहीं पड़ता. SMS से अलग रास्ता है, इसलिए दोनों साथ जाते हैं.
let WA = { at: 0, t: null, why: '' };
async function waPick(fresh) {
  if (!key()) return null; if (!fresh && Date.now() - WA.at < (WA.t ? 60 : 15) * 60000) return WA.t;
  try {
    const { data } = await axios().get(`${URL}dlt_manager/whatsapp`, { params: { type: 'template' }, headers: head(), timeout: 9000 }), l = (Array.isArray(data?.data) ? data.data : []).flatMap(n => (n.templates || []).map(t => ({ ...t, ph: t.phone_number_id || n.phone_number_id, from: t.sender_number || n.number || '' }))), ok = l.filter(t => t.message_id && t.ph && /approved/i.test(t.status || '') && (/auth/i.test(t.category || '') || OTP.test(JSON.stringify(t.components || t.template_name || ''))) && Number(t.var_count ?? 1) <= 1);
    const t = ok.find(x => /auth/i.test(x.category || '')) || ok[0]; WA = { at: Date.now(), t: t ? { mid: t.message_id, ph: String(t.ph), from: String(t.from), name: t.template_name || '' } : null, why: t ? '' : l.length ? 'OTP वाला मंज़ूर template नहीं मिला' : 'WhatsApp Business नंबर नहीं जुड़ा' };
  } catch (e) { WA = { at: Date.now(), t: null, why: e.response ? 'WhatsApp Business नंबर नहीं जुड़ा' : 'Fast2SMS तक नहीं पहुँचे' }; }
  return WA.t;
}
async function sendWa(to, code) {
  const t = await waPick(); if (!t) return false;
  try { const { data } = await axios().get(`${URL}whatsapp`, { params: { message_id: t.mid, phone_number_id: t.ph, numbers: to, variables_values: code }, headers: head(), timeout: 12000 }); if (data?.return === false || data?.success === false) throw Object.assign(new Error('x'), { data }); WA.last = { ok: true, at: Date.now() }; return true; }
  catch (e) { WA.last = { ok: false, at: Date.now(), why: bad(e).why }; console.error('[otp-wa]', WA.last.why); return false; }
}

// ── मालिक का पन्ना ─────────────────────────────────────────────────────────────
async function state(fresh) {
  if (!key()) return { key: false, last: LAST, ask: ASK, list: [] };
  const c = await CT.conf(); let err = ''; const l = await list(fresh).catch(e => { err = bad(e).why; return []; }), w = await axios().post(`${URL}wallet`, {}, { headers: head(), timeout: 9000 }).then(r => Number(r.data?.wallet), () => NaN), p = await pick(c).catch(() => null);
  const wt = await waPick(fresh);
  return { key: true, wa: { ok: !!wt, from: wt?.from || '', why: WA.why, last: WA.last || null }, sender: senderOf(), last: LAST && { ...LAST, by: VIA[LAST.via] || '' }, wallet: Number.isFinite(w) ? w : null, err, odd: !!LIST.odd, ask: ASK, pick: p, list: l.map(t => ({ ...t, fit: fits(t) })) };
}
/** मालिक ने Message ID भरा या सूची से चुना. ख़ाली = फिर अपने-आप */
async function choose(b) {
  const mid = String(b.mid || '').replace(/\D/g, ''); if (!mid) { await save(null); return; }
  if (mid.length > 12) throw Object.assign(new Error('यह DLT का लंबा Template ID है। Fast2SMS → DLT Manager में template के साथ लिखा छोटा Message ID भरें।'), { http: 400 });
  const t = (await list(true).catch(() => [])).find(x => x.mid === mid); if (t && !fits(t)) throw Object.assign(new Error('इस template में code की जगह पक्की नहीं है। OTP वाला, एक ख़ाली जगह वाला template चुनें।'), { http: 400 });
  await save({ mid, sender: t?.sender || String(b.sender || '').trim().slice(0, 8) || senderOf(), text: t?.text || '', by: 'me' });
}
/** अभी SMS चालू माना जाए? key है और पिछला SMS अटका नहीं */
const on = () => !!key(), good = () => !!key() && LAST?.ok !== false;
module.exports = { send, sendWa, on, state, choose, good, readList, values, fits, bad, ASK, last: () => LAST };
