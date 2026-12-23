// ════════════════════════════════════════════════════════════════════════════
// routes/messages.js — 💬 Team Chat 🆕 (पूरा नया)
// ════════════════════════════════════════════════════════════════════════════
//   GET    /home              मेरे ग्रुप और लोग: आख़िरी संदेश, कितने नए
//   GET    /unread            { n }   ऊपर के 💬 पर गिनती
//   GET    /r/:room           ?since=  ?before=     (पहली बार: सबसे नए 40)
//   POST   /r/:room           संदेश     · POST /r/:room/read
//   GET    /file/:id          फ़ोटो / आवाज़ / फ़ाइल — दबाने पर ही आती है
//   PATCH  /m/:id             { text } | { emoji } | { star }      · DELETE /m/:id
//   GET    /search?q=  /starred      · PUT /groups/:id { ids }  ग्रुप में कौन (मालिक)
//
// पहले की ग़लतियाँ जो अब नहीं हैं: 200 संदेश के बाद नए दिखते ही नहीं थे (सबसे पुराने 200 आते थे); दो लोगों की
// निजी बात कोई भी पढ़ सकता था और उसकी notification सबके फ़ोन पर जाती थी; दूसरे के नाम से संदेश जा सकता था.
// भेजने वाला अब login से तय होता है, और हर ग्रुप / निजी बात सिर्फ़ उसके लोगों को दिखती है.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const Message = require('../models/Message'), { MessageFile } = Message, Shop = require('../models/ShopSettings'), N = require('../utils/notify');

const GROUPS = [['general', '🏢 पूरी दुकान'], ['sales', '🏍️ सेल्स'], ['service', '🔧 सर्विस'], ['accounts', '💰 हिसाब'], ['manager', '👔 मैनेजर']];
const OWNER = 'Admin', MAX = 4 * 1024 * 1024, ROOM_CAP = 40 * 1024 * 1024, LEAN = '-fileData -photo';
const fail = (http, m) => { throw Object.assign(new Error(m), { http }); };
const people = async () => { const S = mongoose.models.Staff; return S ? (await S.find({ active: { $ne: false } }).select('staffId name position').lean()).filter(s => String(s.name || '').trim()).map(s => ({ id: String(s.staffId ?? s._id), name: String(s.name).trim(), pos: s.position || '' })) : []; };
const dm = (a, b) => `dm_${[a, b].sort().join('_')}`;
async function who(req) {
  const a = req.auth || { role: 'admin' }, [st, shop] = await Promise.all([people(), Shop.findOne({ key: 'main' }).select('chatGroups').lean()]), owner = a.role === 'admin', s = owner ? null : st.find(x => x.id === String(a.staffId));
  if (!owner && !s) fail(403, 'आपका नाम चालू स्टाफ़ सूची में नहीं है।');
  const set = shop?.chatGroups || {}, inG = (g, x) => { const l = Array.isArray(set[g]) && set[g].length ? set[g] : null; return l ? l.includes(x.id) : g === 'manager' ? /manager|मैनेजर/i.test(x.pos) : true; };
  const me = { id: owner ? 'admin-1' : s.id, name: owner ? OWNER : s.name, owner }, groups = GROUPS.filter(([g]) => owner || inG(g, s)).map(([g, l]) => ({ id: g, room: `group_${g}`, name: l, ids: st.filter(x => inG(g, x)).map(x => x.id), set: !!set[g]?.length }));
  const others = [...(owner ? [] : [{ id: 'admin-1', name: OWNER, pos: 'मालिक' }]), ...st.filter(x => x.id !== me.id)].map(x => ({ ...x, room: dm(me.name, x.name) }));
  const rooms = new Map([...groups.map(g => [g.room, { label: g.name, to: [...g.ids, 'admin-1'] }]), ...others.map(o => [o.room, { label: '', to: [o.id] }])]);
  return { me, groups, others, rooms };
}
const wrap = fn => async (req, res) => {
  try { await fn(req, res, await who(req), req.body || {}); }
  catch (e) { if (!e.http) console.error('[chat]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); }
};
const roomOf = (w, r) => w.rooms.get(String(r)) || fail(403, '🔒 इस बातचीत में आप नहीं हैं।');
async function one(w, id) { const m = mongoose.isValidObjectId(id) ? await Message.findById(id).select(LEAN).lean() : null; if (!m) fail(404, 'यह संदेश नहीं मिला।'); roomOf(w, m.room); return m; }
const slim = m => { const o = { ...m, hasFile: m.hasFile || (!m.deleted && ['image', 'video', 'audio', 'document'].includes(m.fileType)) }; delete o.fileData; delete o.photo; delete o.__v; delete o.senderRole; for (const k of Object.keys(o)) if (o[k] === null || o[k] === '' || o[k] === false || o[k] === 0 || (Array.isArray(o[k]) && !o[k].length)) delete o[k]; return o; };
const KIND = { image: '📷 फ़ोटो', audio: '🎤 आवाज़', document: '📄 फ़ाइल', location: '📍 जगह', video: '🎥 वीडियो' }, brief = m => (m.deleted ? '🚫 हटाया गया' : m.text ? String(m.text).slice(0, 80) : KIND[m.fileType] || 'संदेश');
const newOnes = w => ({ room: { $in: [...w.rooms.keys()] }, sender: { $ne: w.me.name }, readBy: { $ne: w.me.name }, deleted: { $ne: true } });

router.get('/home', wrap(async (_q, res, w) => {
  const rooms = [...w.rooms.keys()], [last, fresh] = await Promise.all([Promise.all(rooms.map(r => Message.find({ room: r }).sort({ createdAt: -1 }).limit(1).select('room sender text fileType deleted createdAt').lean())), Message.find(newOnes(w)).select('room').limit(500).lean()]);
  const L = {}, U = {}; last.flat().forEach(m => { L[m.room] = { t: brief(m), by: m.sender, at: m.createdAt }; }); fresh.forEach(m => { U[m.room] = (U[m.room] || 0) + 1; });
  const add = x => ({ ...x, last: L[x.room] || null, un: U[x.room] || 0 });
  res.json({ me: w.me, groups: w.groups.map(add), people: w.others.map(add) });
}));
router.get('/unread', wrap(async (_q, res, w) => res.json({ n: await Message.countDocuments(newOnes(w)) })));
router.get('/search', wrap(async (req, res, w) => { const q = String(req.query.q || '').trim().slice(0, 60); if (q.length < 2) return res.json([]); res.json((await Message.find({ room: { $in: [...w.rooms.keys()] }, text: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }, deleted: { $ne: true } }).sort({ createdAt: -1 }).limit(40).select(LEAN).lean()).map(slim)); }));
router.get('/starred', wrap(async (_q, res, w) => res.json((await Message.find({ room: { $in: [...w.rooms.keys()] }, starredBy: w.me.name, deleted: { $ne: true } }).sort({ createdAt: -1 }).limit(60).select(LEAN).lean()).map(slim))));
router.get('/file/:id', wrap(async (req, res, w) => {
  const m = await one(w, req.params.id); if (m.deleted) fail(404, 'यह फ़ाइल हटा दी गई है।');
  const f = m.hasFile ? (await MessageFile.findById(String(m._id)).lean())?.data : await Message.findById(m._id).select('fileData photo').lean().then(x => x?.fileData || x?.photo); if (!f) fail(404, 'फ़ाइल नहीं मिली (90 दिन बाद अपने-आप मिट जाती है)।');
  res.set('Cache-Control', 'private, max-age=604800').json({ data: f, name: m.fileName || '', type: m.fileType });
}));
router.put('/groups/:id', wrap(async (req, res, w, b) => {
  if (!w.me.owner) fail(403, '🔒 ग्रुप के लोग सिर्फ़ मालिक चुन सकते हैं।'); if (!GROUPS.some(g => g[0] === req.params.id)) fail(404, 'यह ग्रुप नहीं मिला।');
  const ok = new Set(w.others.map(o => o.id)), ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))].filter(i => ok.has(i));
  const s = await Shop.findOne({ key: 'main' }).select('chatGroups').lean(); await Shop.updateOne({ key: 'main' }, { $set: { chatGroups: { ...(s?.chatGroups || {}), [req.params.id]: ids } } }, { upsert: true }); res.json({ ok: true });
}));

router.get('/r/:room', wrap(async (req, res, w) => {
  const room = req.params.room, r = roomOf(w, room), at = v => { const d = new Date(String(v)); return Number.isNaN(+d) ? null : d; }, since = at(req.query.since), before = at(req.query.before);
  if (since) return res.json({ now: new Date(), list: (await Message.find({ room, updatedAt: { $gt: since } }).sort({ createdAt: 1 }).limit(200).select(LEAN).lean()).map(slim) });
  const now = new Date(), l = await Message.find({ room, ...(before ? { createdAt: { $lt: before } } : {}) }).sort({ createdAt: -1 }).limit(41).select(LEAN).lean();
  res.json({ now, more: l.length > 40, n: r.to.length, list: l.slice(0, 40).reverse().map(slim) });
}));
let size = { at: 0, n: 0 };
async function room4(bytes) { if (Date.now() - size.at > 10 * 60000) size = { at: Date.now(), n: (await Message.find({ fileSize: { $gt: 0 }, deleted: { $ne: true } }).select('fileSize').lean()).reduce((s, m) => s + (Number(m.fileSize) || 0), 0) }; if (size.n + bytes > ROOM_CAP) fail(413, 'चैट की फ़ाइलों की जगह (40 MB) भर गई है। यह फ़ाइल WhatsApp पर भेजें; पुरानी फ़ाइलें 90 दिन बाद अपने-आप हटती हैं।'); size.n += bytes; }
router.post('/r/:room', wrap(async (req, res, w, b) => {
  const room = req.params.room, r = roomOf(w, room), text = String(b.text || '').trim().slice(0, 4000), type = ['image', 'audio', 'document', 'location'].includes(b.fileType) ? b.fileType : 'text', cid = String(b.cid || '').slice(0, 40);
  const lat = Number(b.location?.lat), lng = Number(b.location?.lng), loc = type === 'location' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng, address: String(b.location.address || '').slice(0, 120) } : undefined;
  let data = ['image', 'audio', 'document'].includes(type) ? String(b.fileData || '') : '', from = null;
  if (!data && b.from) { from = await one(w, String(b.from)); if (from.deleted) fail(400, 'यह संदेश हटाया जा चुका है।'); data = from.hasFile ? (await MessageFile.findById(String(from._id)).lean())?.data || '' : (await Message.findById(from._id).select('fileData photo').lean().then(x => x?.fileData || x?.photo || '')); }
  if (data && !/^data:[\w.+/;= -]{3,100};base64,[A-Za-z0-9+/]/.test(data.slice(0, 140))) fail(400, 'यह फ़ाइल पढ़ी नहीं गई।');
  const bytes = Math.round(data.length * 0.75); if (bytes > MAX) fail(413, 'फ़ाइल 4 MB से बड़ी है। इसे WhatsApp पर भेजें।');
  if (!text && !data && !loc && !from) fail(400, 'संदेश ख़ाली है।');
  if (cid) { const had = await Message.findOne({ room, sender: w.me.name, cid }).select(LEAN).lean(); if (had) return res.json(slim(had)); }
  if (data) await room4(bytes);
  const rp = b.replyTo?.id ? { id: String(b.replyTo.id), sender: String(b.replyTo.sender || '').slice(0, 60), text: String(b.replyTo.text || '').slice(0, 80), fileType: String(b.replyTo.fileType || '').slice(0, 12) } : undefined, thumb = type === 'image' && /^data:image\/jpeg;base64,/.test(b.thumb || '') && b.thumb.length < 40000 ? b.thumb : from?.thumb;
  const m = await Message.create({ room, sender: w.me.name, senderRole: w.me.owner ? 'admin' : 'staff', text: from ? from.text : text, fileType: from ? from.fileType : type, hasFile: !!data, thumb, fileName: String(from?.fileName || b.fileName || '').slice(0, 120) || null, fileSize: bytes, duration: Math.min(600, Math.round(Number(from?.duration || b.duration) || 0)), location: from?.location?.lat ? from.location : loc, replyTo: rp, forwarded: !!from, readBy: [], cid: cid || undefined }), d = m.toObject ? m.toObject() : m;
  if (data) await MessageFile.create({ _id: String(d._id), data }).catch(async e => { await Message.deleteOne({ _id: d._id }); throw e; });
  const name = w.me.owner ? 'मालिक' : w.me.name; N.push(r.to.filter(i => i !== w.me.id), r.label ? `${name} · ${r.label.replace(/^\S+\s/, '')}` : `💬 ${name}`, brief(d), `/chat?room=${encodeURIComponent(room)}`, `vph-chat-${room}`, { chat: room });
  res.status(201).json(slim(d));
}));
router.post('/r/:room/read', wrap(async (req, res, w) => { roomOf(w, req.params.room); const r = await Message.updateMany({ room: req.params.room, sender: { $ne: w.me.name }, readBy: { $ne: w.me.name } }, { $addToSet: { readBy: w.me.name } }); res.json({ ok: true, n: r?.modifiedCount || 0 }); }));

router.patch('/m/:id', wrap(async (req, res, w, b) => {
  const m = await one(w, req.params.id), me = w.me.name, set = {}; if (m.deleted) fail(400, 'यह संदेश हटाया जा चुका है।');
  if (b.text !== undefined) { const t = String(b.text).trim().slice(0, 4000); if (m.sender !== me) fail(403, '🔒 सिर्फ़ अपना संदेश बदल सकते हैं।'); if (!t) fail(400, 'संदेश ख़ाली है।'); set.text = t; set.edited = true; }
  else if (b.emoji) { const e = String(b.emoji); if (!['👍', '❤️', '😂', '🙏', '✅'].includes(e)) fail(400, 'यह निशान नहीं चलता।'); const r = { ...(m.reactions || {}) }, was = (r[e] || []).includes(me); for (const k of Object.keys(r)) { r[k] = r[k].filter(n => n !== me); if (!r[k].length) delete r[k]; } if (!was) r[e] = [...(r[e] || []), me]; set.reactions = r; }
  else if (b.star !== undefined) set.starredBy = b.star ? [...new Set([...(m.starredBy || []), me])] : (m.starredBy || []).filter(n => n !== me);
  else fail(400, 'क्या बदलना है, नहीं पहचाना।');
  await Message.updateOne({ _id: m._id }, { $set: set }); res.json(slim({ ...m, ...set }));
}));
router.delete('/m/:id', wrap(async (req, res, w) => {
  const m = await one(w, req.params.id); if (m.sender !== w.me.name && !w.me.owner) fail(403, '🔒 सिर्फ़ अपना संदेश हटा सकते हैं।');
  await Message.updateOne({ _id: m._id }, { $set: { deleted: true, text: '', fileType: 'text', fileData: null, photo: null, hasFile: false, fileSize: 0 }, $unset: { thumb: 1, reactions: 1, location: 1 } }); await MessageFile.deleteOne({ _id: String(m._id) }); size.at = 0; res.json({ ok: true });
}));
module.exports = router;
