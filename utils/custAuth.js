// ════════════════════════════════════════════════════════════════════════════
// utils/custAuth.js — 📱🔒 ग्राहक ऐप का अपना ताला 🆕
// ════════════════════════════════════════════════════════════════════════════
// • ग्राहक की पहचान (token) अलग चाबी से बनती है. वह स्टाफ़ वाले किसी पते पर नहीं चलती, और स्टाफ़ की यहाँ नहीं चलती.
// • पहचान = मोबाइल नंबर. data हमेशा उसी नंबर का निकलता है; ग्राहक कोई id या नंबर भेजकर दूसरे का नहीं देख सकता.
// • अंदर आने के दो रास्ते:
//     link  — दुकान ने उसी नंबर पर WhatsApp किया. link में गुप्त शब्द है; खोलने पर अपना पूरा नंबर और तस्वीर के अंक भरने पड़ते हैं.
//             7 दिन और 3 बार चलता है. किसी और को भेज दिया तो नंबर न जानने पर नहीं खुलता.
//     code  — नंबर + तस्वीर के अंक → 6 अंकों का code. SMS चालू हो तो SMS से, ईमेल दर्ज हो तो ईमेल से, नहीं तो दुकान के ऐप में आता है
//             और वहाँ से एक बटन में उसी नंबर के WhatsApp पर जाता है.
// • नंबर हमारे यहाँ है या नहीं, यह बाहर वाले को कभी नहीं बताते. 5 ग़लत कोशिश पर code बेकार.
// ════════════════════════════════════════════════════════════════════════════
const crypto = require('crypto');
const C = require('./assistantCore'), { Acc, Code } = require('../models/CustApp');

const key = what => crypto.createHash('sha256').update(`vp-cust:${what}:${C.secret()}`).digest();
const mac = (what, s) => crypto.createHmac('sha256', key(what)).update(s);
const b64 = s => Buffer.from(s).toString('base64url'), DAYS = 120;

const sign = p => { const body = b64(JSON.stringify({ c: 1, p, iat: Date.now(), exp: Date.now() + DAYS * C.DAY })); return `${body}.${mac('token', body).digest('base64url')}`; };
function verify(t) {
  if (typeof t !== 'string' || t.length > 600) return null; const [body, sig] = t.split('.'); if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac('token', body).digest('base64url')); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const x = JSON.parse(Buffer.from(body, 'base64url').toString()); return x?.c === 1 && /^[6-9]\d{9}$/.test(x.p) && x.exp > Date.now() ? x : null; } catch { return null; }
}
/** request → खाता (1 मिनट याद; मालिक ने बंद किया या "सब फ़ोन से बाहर" → नहीं) */
const mem = new Map();
const forget = p => (p ? mem.delete(p) : mem.clear());
async function who(req) {
  const h = String(req.headers.authorization || ''), t = verify(h.startsWith('Bearer ') ? h.slice(7) : ''); if (!t) return null;
  let m = mem.get(t.p); if (!m || Date.now() - m.at > 60000) { if (mem.size > 3000) mem.clear(); m = { at: Date.now(), a: await Acc.findOne({ p: t.p }).select('p name on minIat').lean() }; mem.set(t.p, m); }
  return m.a && m.a.on !== false && t.iat >= (m.a.minIat || 0) ? { p: t.p, name: m.a.name || '', iat: t.iat } : null;
}
const need = async (req, res, next) => { try { req.cust = await who(req); } catch (e) { console.error('[my]', e.message); return res.status(503).json({ error: 'सर्वर अभी तैयार नहीं, 1 मिनट बाद देखें।' }); } if (!req.cust) return res.status(401).json({ error: 'दोबारा login करें।', needLogin: true }); next(); };

// ── code और link ──────────────────────────────────────────────────────────────
/** 6 अंक: record में नहीं लिखे जाते, record की _id से सर्वर ही बना सकता है */
const digitsOf = c => String(100000 + (parseInt(mac('code', `${c._id}|${c.p}|${c.why}`).digest('hex').slice(0, 12), 16) % 900000));
const LIFE = { login: 60 * 60000, link: 7 * C.DAY, visit: 2 * C.DAY };
const newCode = (p, why, o = {}) => Code.create({ _id: o.id || crypto.randomBytes(why === 'link' ? 12 : 9).toString('base64url'), p, why, exp: new Date(Date.now() + LIFE[why]), name: o.name || '', by: o.by || '', tries: 0, used: 0, sent: '' }).then(d => (d.toObject ? d.toObject() : d));
const live = (c, why) => !!c && c.why === why && +new Date(c.exp) > Date.now();
/** code सही? सही हो तो record, नहीं तो null. हर ग़लत कोशिश गिनी जाती है */
async function checkCode(id, code, why) {
  const c = await Code.findOne({ _id: String(id || '').slice(0, 40) }).lean(); if (!live(c, why) || c.used || c.tries >= 5) return null;
  if (!C.safeEqual(digitsOf(c), String(code || '').replace(/\D/g, ''))) { await Code.updateOne({ _id: c._id }, { $inc: { tries: 1 } }); return null; }
  const r = await Code.updateOne({ _id: c._id, used: 0 }, { $set: { used: 1 } }); return (r.modifiedCount ?? r.matchedCount ?? 1) ? c : null;
}
/** link: गुप्त शब्द + वही मोबाइल. 3 बार तक (फ़ोन के browser और install किए ऐप में अलग-अलग login लगता है) */
async function checkLink(id, p) {
  const c = await Code.findOne({ _id: String(id || '').slice(0, 40) }).lean(); if (!live(c, 'link') || c.used >= 3 || c.tries >= 8) return null;
  if (c.p !== p) { await Code.updateOne({ _id: c._id }, { $inc: { tries: 1 } }); return null; }
  await Code.updateOne({ _id: c._id }, { $inc: { used: 1 } }); return c;
}
/** खाता बनाओ या ताज़ा करो, और पहचान दो */
async function enter(p, { via, name = '', dev = '', ua = '' }) {
  const a = await Acc.findOne({ p }).lean(); if (a?.on === false) return null;
  await Acc.updateOne({ p }, { $set: { via, seen: new Date(), ...(name && !a?.name ? { name } : {}), ...(a ? {} : { on: true }) } }, { upsert: true }); forget(p);
  if (dev) await device(p, dev, ua);
  return { token: sign(p), p };
}
/** इस फ़ोन को खाते से जोड़ो (ज़्यादा से ज़्यादा 5 फ़ोन); push दिया हो तो वही */
async function device(p, dev, ua, push) {
  const k = crypto.createHash('sha256').update(String(dev)).digest('hex').slice(0, 24), a = await Acc.findOne({ p }).select('devices').lean(), l = (a?.devices || []).filter(d => d.k !== k), was = (a?.devices || []).find(d => d.k === k);
  l.unshift({ k, ua: String(ua || was?.ua || '').slice(0, 60), at: new Date(), push: push === undefined ? was?.push || null : push }); await Acc.updateOne({ p }, { $set: { devices: l.slice(0, 5) } });
}
module.exports = { sign, verify, who, need, forget, digitsOf, newCode, checkCode, checkLink, enter, device, live };
