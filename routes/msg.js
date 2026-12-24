// ════════════════════════════════════════════════════════════════════════════
// routes/msg.js — 📨 ग्राहक संदेश और 📇 नंबर-ईमेल की सूची 🆕     server.js: app.use('/api/msg', require('./routes/msg'))
// ════════════════════════════════════════════════════════════════════════════
//   सब (जिन्हें ग्राहक दिखते हैं):
//     GET  /contacts           हर जगह के मोबाइल और ईमेल, एक सूची
//     POST /contact            { p, email } ईमेल भरना · { id, nomPhone } नॉमिनी का मोबाइल. भरा हुआ बदलना: मालिक
//     GET  /texts              सारे template (पढ़ने के लिए), कौन सा रास्ता चालू है
//     POST /one                { p, t, ch:'email'|'sms'|'wa', v, k?, id } एक आदमी को template वाला संदेश. अपना लिखा (text): मालिक
//     POST /stop               { p, on } "मुझे न भेजें". वापस चालू: मालिक
//   मालिक (utils/apiLock.js):
//     GET /all · PUT /set · PUT|POST|DELETE /tpl · GET /people · POST /camp · GET|POST /camp/:id… · GET /log · POST /ai · POST /test · GET /check
//   बिना login: GET /off — ईमेल का "अब न भेजें"
// नियम और भेजना: utils/msgEngine.js · संदेश: utils/msgTemplates.js · सूची: utils/contacts.js
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const E = require('../utils/msgEngine'), X = require('../utils/msgTemplates'), CT = require('../utils/contacts'), C = require('../utils/assistantCore'), A = require('../utils/accounts'), H = require('../utils/homeData'), RD = require('../utils/reminderData'), Log = require('../models/MsgLog'), Camp = require('../models/MsgCamp'), Shop = require('../models/ShopSettings');

const fail = (http, m) => { throw Object.assign(new Error(m), { http }); }, txt = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n), isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const wrap = fn => async (req, res) => {
  try { const auth = req.auth || { role: 'admin', name: '' }, me = await H.meOf(auth); if (!me.can('customers')) fail(403, '🔒 ग्राहकों की जानकारी आपकी भूमिका में नहीं है।'); await fn(req, res, me, req.body || {}); }
  catch (e) { if (!e.http) console.error('[msg]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); }
};
const by = me => (me.owner ? 'मालिक' : me.name || 'स्टाफ़'), ownerOnly = me => { if (!me.owner) fail(403, '🔒 यह काम सिर्फ़ मालिक कर सकते हैं।'); };
const put = async (set, unset) => { await Shop.updateOne({ key: 'msg' }, { ...(set ? { $set: set } : {}), ...(unset ? { $unset: unset } : {}) }, { upsert: true }); RD.clear(); };

// ── बिना login: अब न भेजें ───────────────────────────────────────────────────────
router.get('/off', async (req, res) => {
  const page = (h, b) => res.set('Content-Type', 'text/html; charset=utf-8').send(`<!DOCTYPE html><html lang="hi"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>V P HONDA</title></head><body style="font-family:Arial,sans-serif;background:#f1f5f9;margin:0;padding:24px 14px"><div style="max-width:460px;margin:0 auto;background:#fff;border-radius:14px;padding:24px;text-align:center;font-size:17px;line-height:1.6"><h2 style="margin:0 0 10px;color:#cc0000">V P HONDA</h2><b>${h}</b>${b}</div></body></html>`);
  try {
    const t = String(req.query.t || ''), who = E.offWho(t); if (!who) return page('यह link सही नहीं है।', '<p>हमें 9713394738 पर बता दें, हम रोक देंगे।</p>');
    if (req.query.yes !== '1') return page('बधाई और ऑफ़र के संदेश बंद करें?', `<p><a href="?t=${encodeURIComponent(t)}&yes=1" style="display:inline-block;background:#0f172a;color:#fff;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:bold">हाँ, अब न भेजें</a></p>`);
    await E.setStop(who); return page('हो गया। ✅', '<p>अब आपको ऐसे संदेश नहीं आएँगे।</p>');
  } catch (e) { console.error('[msg off]', e.message); return page('अभी नहीं हो पाया।', '<p>थोड़ी देर बाद फिर दबाएँ।</p>'); }
});

// ── 📇 सूची ──────────────────────────────────────────────────────────────────
router.get('/contacts', wrap(async (_q, res, me) => { const d = await CT.all(); res.json({ today: RD.istToday(), owner: me.owner, list: d.list, bad: d.bad, noNom: d.noNom }); }));
router.post('/contact', wrap(async (_q, res, me, b) => {
  if (b.id) {                                                                             // नॉमिनी का मोबाइल
    const Cu = mongoose.models.Customer, c = mongoose.isValidObjectId(String(b.id)) ? await Cu.findById(b.id).select('nomineePhone phone').lean() : null; if (!c) fail(404, 'यह ग्राहक नहीं मिला।');
    const p = CT.mobs(b.nomPhone)[0] || ''; if (b.nomPhone && !p) fail(400, 'मोबाइल नंबर 10 अंकों का सही भरें।'); if (c.nomineePhone && c.nomineePhone !== p) ownerOnly(me);
    await Cu.updateOne({ _id: c._id }, { $set: { nomineePhone: p } }, { strict: false }); RD.clear(); return res.json({ ok: true, nomPhone: p });
  }
  if (b.who !== undefined) { const p = CT.mobs(b.p)[0], had = p && (await CT.all()).list.find(x => x.p === p); if (!had) fail(400, 'मोबाइल नंबर नहीं पहचाना गया।'); return res.json({ ok: true, ...(await CT.setWho(p, { who: txt(b.who, 8), name: txt(b.name, 40), rel: txt(b.rel, 20), by: by(me) })) }); }      // 🆕 दूसरा नंबर किसका है
  const p = CT.mobs(b.p)[0], e = CT.mailOf(b.email); if (!p) fail(400, 'मोबाइल नंबर नहीं पहचाना गया।'); if (b.email && !e) fail(400, 'ईमेल पता सही लिखें, जैसे ram@gmail.com');
  const had = (await CT.all()).list.find(x => x.p === p)?.e; if (had && had !== e) ownerOnly(me);
  await CT.setMail(p, e, by(me)); res.json({ ok: true, email: e });
}));
router.post('/stop', wrap(async (_q, res, me, b) => { const p = CT.mobs(b.p)[0]; if (!p) fail(400, 'मोबाइल नंबर नहीं पहचाना गया।'); if (b.on === false) ownerOnly(me); await E.setStop(p, b.on !== false); if (b.on === false) { const e = (await CT.all()).list.find(x => x.p === p)?.e; if (e) await E.setStop(e, false); } res.json({ ok: true }); }));

// ── 📝 पढ़ने वाले template और एक आदमी को भेजना ─────────────────────────────────────
const slim = t => ({ id: t.id, i: t.i, name: t.name, kind: t.kind, who: t.who, subj: t.subj, text: t.text, sms: t.sms, ...(t.dlt ? { dlt: t.dlt } : {}), ...(t.own ? { own: 1 } : {}), ...(t.bd ? { bd: 1 } : {}) });
router.get('/texts', wrap(async (_q, res, me) => { const c = await CT.conf(); res.json({ owner: me.owner, email: (await E.mailState()).ok, sms: E.smsState(c).ok, list: (await E.templates(c)).map(t => { const s = slim(t); if (!me.owner) s.dlt = t.dlt ? 1 : undefined; return s; }) }); }));
router.post('/one', wrap(async (_q, res, me, b) => {
  const p = CT.mobs(b.p)[0], ch = String(b.ch || ''); if (!p && !(ch === 'email' && me.owner && CT.mailOf(b.e))) fail(400, 'मोबाइल नंबर नहीं पहचाना गया।'); if (!['email', 'sms', 'wa'].includes(ch)) fail(400, 'भेजने का रास्ता चुनें।');
  const c = await CT.conf(), who = (await CT.all()).list.find(x => x.p === p), t0 = (await E.templates(c)).find(t => t.id === b.t), own = txt(b.text, 1500); if (!t0 && !own) fail(400, 'संदेश चुनें।'); if (own && !me.owner && ch !== 'wa') fail(403, '🔒 अपना लिखा संदेश सिर्फ़ मालिक भेज सकते हैं। तैयार संदेश चुनें।');
  const k = /^[a-z]+:[\w\u0900-\u097F:.\-]{3,120}$/.test(String(b.k || '')) ? String(b.k) : `one:${p || CT.mailOf(b.e)}:${t0?.id || 'x'}:${txt(b.id, 24).replace(/\W/g, '') || Date.now()}`, n = txt(b.n, 60) || who?.n || '';
  if (ch === 'wa') { await Log.create({ key: `${k}|wa`, k, ch, kind: 'one', tpl: t0?.id || '', p, n, by: by(me), ok: true }).catch(e => { if (e?.code !== 11000 && !/E11000/.test(e?.message || '')) throw e; }); const bk = /^bday:(c|n):([0-9a-f]{24}):(\d{4})$/i.exec(k); if (bk) await require('../models/BirthdayWish').create({ key: `${bk[1]}:${bk[2]}:${bk[3]}`, name: n, by: by(me) }).catch(() => {}); return res.json({ ok: true }); }
  if (!C.rateOk(`msg1:${me.uid || me.id || 'x'}`, me.owner ? 200 : 40, 3600000)) fail(429, 'एक घंटे में बहुत सारे संदेश हो गए। थोड़ी देर बाद भेजें।');
  const e = CT.mailOf(b.e) || who?.e || ''; if (ch === 'email' && !e) fail(400, 'इनका ईमेल नहीं है। पहले ईमेल भरें।'); if (ch === 'email' && p && CT.mailOf(b.e) && !who?.e) await CT.setMail(p, e, by(me));
  if (ch === 'sms') { const s = E.smsState(c); if (!s.ok) fail(400, `SMS अभी चालू नहीं: ${s.why}`); if (!t0?.dlt) fail(400, 'इस संदेश का DLT ID नहीं भरा, इसलिए SMS नहीं जा सकता।'); }
  const used = await E.usedToday(), cap = E.capOf(c); if (used[ch] >= cap[ch]) fail(429, `आज की हद (${cap[ch]}) पूरी हो गई। मालिक "अपने-आप" में हद बढ़ा सकते हैं।`);
  const v = {}; for (const [a, x] of Object.entries(b.v && typeof b.v === 'object' ? b.v : {}).slice(0, 12)) v[txt(a, 24)] = txt(x, 200);
  const r = await E.send({ k, ch, kind: 'one', p, e, n, v, by: by(me), force: true, tpl: { ...(t0 || { id: '', kind: 'svc' }), ...(own && ch === 'email' ? { text: own, subj: txt(b.subj, 120) || t0?.subj || 'V P HONDA' } : {}) } }, c);
  if (!r.ok) fail(r.dup ? 409 : 502, r.dup ? 'यह संदेश पहले जा चुका है।' : r.why || 'नहीं गया'); res.json({ ok: true, to: ch === 'email' ? e : p });
}));

/** 📋 Quotation वाले से बात हुई (रिमाइंडर पेज का Follow-up). next = अगली call; नहीं उठाया तो कल फिर */
router.post('/quote', wrap(async (_q, res, me, b) => {
  const Q = mongoose.models.Quotation, q = Q && mongoose.isValidObjectId(String(b.id)) ? await Q.findById(b.id).lean() : null; if (!q) fail(404, 'यह Quotation नहीं मिली।'); const T = RD.istToday(), st = txt(b.status, 20), next = isDay(b.next) && b.next > T ? b.next : ['no_answer', 'busy'].includes(st) ? new Date(Date.parse(T) + 864e5).toISOString().slice(0, 10) : '';
  await Q.updateOne({ _id: q._id }, { $set: { followUpDates: b.later ? q.followUpDates || [] : [...new Set([...(q.followUpDates || []), T])], followupDate: next, ...(st === 'not_int' ? { status: 'Cold' } : st === 'promised' ? { status: 'Hot' } : {}) } }, { strict: false }); RD.clear(); res.json({ ok: true, next });
}));

// ── 👑 मालिक ────────────────────────────────────────────────────────────────────
const campRow = k => { const n = s => k.list.filter(x => x.st === s).length; return { id: String(k._id), title: k.title, tpl: k.tpl, state: k.state, at: k.at || 0, ch: k.ch, note: k.note || '', by: k.by, on: k.createdAt, total: k.list.length, sent: n('s'), left: n('w'), fail: n('f'), wa: n('m'), waDone: n('h'), skip: n('x') }; };
router.get('/all', wrap(async (_q, res) => {
  const c = await CT.conf(), [mail, used, q, tpls, camps] = await Promise.all([E.mailState(), E.usedToday(), E.queue(c), E.templates(c), Camp.find({}).sort({ createdAt: -1 }).limit(25).lean()]), S = E.smsState(c);
  res.json({ today: RD.istToday(), on: !!c.on, hours: E.HOURS, st: { email: { ...mail, last: E.LAST.email || null }, sms: { ...S, last: E.LAST.sms || null, entity: E.entity(c), sender: E.sender() } }, cap: E.capOf(c), used, rules: X.RULES.map(r => ({ ...r, on: !!c.autos?.[r.id]?.on, ch: c.autos?.[r.id]?.ch || 'auto' })), q, fests: E.fests(c), tpls: tpls.map(t => ({ ...slim(t), std: t.std, dltText: X.dltText(t.sms) })), camps: camps.map(campRow), stop: (c.stop || []).length, ai: !!process.env.ANTHROPIC_API_KEY });
}));
router.put('/set', wrap(async (_q, res, me, b) => {
  const s = {};
  if ('on' in b && !b.auto && !b.fest) s['msg.on'] = !!b.on;
  if (b.auto) { if (!X.RULES.some(r => r.id === b.auto)) fail(400, 'यह नियम नहीं मिला।'); if ('on' in b) s[`msg.autos.${b.auto}.on`] = !!b.on; if (b.ch) s[`msg.autos.${b.auto}.ch`] = ['auto', 'both', 'email', 'sms'].includes(b.ch) ? b.ch : 'auto'; }
  if (b.cap) for (const k of ['email', 'sms']) if (b.cap[k] !== undefined) s[`msg.cap.${k}`] = Math.max(0, Math.min(5000, Math.round(Number(b.cap[k]) || 0)));
  if ('entity' in b) { const d = txt(b.entity, 30).replace(/\D/g, ''); if (b.entity && d.length < 10) fail(400, 'Entity ID सिर्फ़ अंकों का, 19 अंक तक होता है।'); s['msg.entity'] = d; }
  if (b.fest) { const c = await CT.conf(), id = txt(b.fest, 30); if (!X.FEST.some(f => f.id === id) && !(c.festOwn || []).some(f => f.id === id)) fail(400, 'यह त्योहार नहीं मिला।'); const P = `msg.fest.${id}`; if ('on' in b) s[`${P}.on`] = !!b.on; if ('offer' in b) s[`${P}.offer`] = txt(b.offer, 200); if ('offerSms' in b) s[`${P}.offerSms`] = txt(b.offerSms, 30); if (b.date) { if (!isDay(b.date) || b.date < RD.istToday()) fail(400, 'आगे की तारीख़ भरें।'); s[`${P}.date`] = b.date; } if (Array.isArray(b.who)) s[`${P}.who`] = b.who.map(x => txt(x, 10)).slice(0, 8); }
  if (b.festNew) { const c = await CT.conf(), name = txt(b.festNew.name, 40); if (!name || !isDay(b.festNew.date) || b.festNew.date < RD.istToday()) fail(400, 'नाम और आगे की तारीख़ भरें।'); s['msg.festOwn'] = [...(c.festOwn || []).filter(f => f.date >= RD.istToday()), { id: `own${Date.now().toString(36)}`, name, date: b.festNew.date }].slice(-20); }
  if (b.festDel) { const c = await CT.conf(); s['msg.festOwn'] = (c.festOwn || []).filter(f => f.id !== b.festDel); }
  if (b.skip) await Log.create({ key: `${txt(b.skip, 150)}|no`, k: txt(b.skip, 150), ch: 'no', kind: 'auto', p: CT.mobs(b.p)[0] || '', n: txt(b.n, 60), by: by(me), ok: true }).catch(() => {});
  if (b.unskip) await Log.deleteOne({ key: `${txt(b.unskip, 150)}|no` });
  if (Object.keys(s).length) await put(s); else RD.clear();
  if (s['msg.on'] || s[`msg.autos.${b.auto}.on`]) setTimeout(() => E.tick(), 1500).unref?.(); res.json({ ok: true });
}));

// 📝 template
const cleanT = b => ({ subj: txt(b.subj, 120), text: txt(b.text, 1500), sms: txt(b.sms, 400).replace(/\s+/g, ' '), dlt: txt(b.dlt, 30).replace(/\D/g, '') });
router.put('/tpl', wrap(async (_q, res, _me, b) => {
  const c = await CT.conf(), t = (await E.templates(c)).find(x => x.id === b.id); if (!t) fail(404, 'यह template नहीं मिला।'); const n = cleanT({ ...t, ...b });
  if (b.dlt && (n.dlt.length < 6 || n.dlt.length > 25)) fail(400, 'DLT Template ID सिर्फ़ अंकों का होता है (अक्सर 19 अंक)।'); if (!n.text) fail(400, 'संदेश ख़ाली न छोड़ें।'); if (t.bd && !n.text.includes('{नाम}')) fail(400, 'जन्मदिन के संदेश में {नाम} रहने दें।');
  if (t.own) await put({ 'msg.own': c.own.map(o => (o.id === t.id ? { ...o, ...n, dlt: undefined, name: txt(b.name, 60) || o.name, kind: b.kind === 'svc' ? 'svc' : b.kind === 'promo' ? 'promo' : o.kind } : o)), [`msg.tpl.${t.id}.dlt`]: n.dlt });
  else {
    const m = { ...(n.subj !== t.std.subj ? { subj: n.subj } : {}), ...(!t.bd && n.text !== t.std.text ? { text: n.text } : {}), ...(n.sms !== t.std.sms ? { sms: n.sms } : {}), ...(n.dlt ? { dlt: n.dlt } : {}) };
    await put({ [`msg.tpl.${t.id}`]: m }); if (t.bd) await Shop.updateOne({ key: 'main' }, n.text === t.std.text ? { $unset: { [`birthday.${t.bd}`]: 1 } } : { $set: { [`birthday.${t.bd}`]: n.text } }, { upsert: true });      // 🎂 जन्मदिन वाला पन्ना भी यही संदेश दिखाता है
  }
  RD.clear(); res.json({ ok: true, dltChanged: !!t.dlt && n.dlt === t.dlt && n.sms !== t.sms });
}));
router.post('/tpl', wrap(async (_q, res, _me, b) => { const c = await CT.conf(), n = cleanT(b), name = txt(b.name, 60); if (!name || !n.text) fail(400, 'नाम और संदेश भरें।'); if ((c.own || []).length >= 40) fail(400, '40 से ज़्यादा अपने template नहीं रख सकते।'); const id = `own${Date.now().toString(36)}`; await put({ 'msg.own': [...(c.own || []), { id, name, kind: b.kind === 'svc' ? 'svc' : 'promo', subj: n.subj || name, text: n.text, sms: n.sms }], ...(n.dlt ? { [`msg.tpl.${id}.dlt`]: n.dlt } : {}) }); res.json({ ok: true, id }); }));
router.delete('/tpl/:id', wrap(async (req, res) => { const c = await CT.conf(), id = String(req.params.id); if (!(c.own || []).some(o => o.id === id)) fail(404, 'यह template नहीं मिला।'); await put({ 'msg.own': c.own.filter(o => o.id !== id) }, { [`msg.tpl.${id}`]: 1 }); res.json({ ok: true }); }));

// 📣 एक साथ
const groupsOf = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => txt(x, 10)).filter(x => /^(all|sale|svc|quote|visit|nom|due|etc|out|open|old|with|vbuy|vsvc|vlook|app|noapp)$/.test(x)), reach = l => ({ n: l.length, email: l.filter(x => x.e).length, noMail: l.filter(x => !x.e).length });
router.get('/people', wrap(async (req, res) => { const l = await E.people(groupsOf(req.query.g), req.query.m); res.json({ ...reach(l), some: l.slice(0, 5).map(x => E.nameOf(x.n)) }); }));
router.post('/camp', wrap(async (_q, res, me, b) => {
  const g = groupsOf(b.g); if (!g.length) fail(400, 'किसे भेजना है, चुनें।'); const only = Array.isArray(b.only) ? new Set(b.only.map(p => CT.mobs(p)[0])) : null, list = (await E.people(g, b.m)).filter(x => !only || only.has(x.p)); if (!list.length) fail(400, 'इसमें कोई ग्राहक नहीं मिला।');
  const text = txt(b.text, 1500), ch = (Array.isArray(b.ch) ? b.ch : []).filter(x => ['email', 'sms'].includes(x)); if (!text) fail(400, 'संदेश लिखें।'); const at = b.at ? Date.parse(b.at) : 0; if (b.at && !(at > Date.now() - 60000)) fail(400, 'आगे का समय चुनें।'); if (at > Date.now() + 120 * 864e5) fail(400, '4 महीने से आगे का समय न चुनें।');
  const vars = {}; for (const [k, v] of Object.entries(b.v && typeof b.v === 'object' ? b.v : {}).slice(0, 12)) if (txt(v, 200)) vars[txt(k, 24)] = txt(v, 200);
  // वही संदेश 10 मिनट में दोबारा (दो बार दबा) → नई सूची नहीं
  const twin = await Camp.findOne({ text, createdAt: { $gte: new Date(Date.now() - 10 * 60000) }, state: { $ne: 'stop' } }).lean(); if (twin && twin.list.length === list.length) fail(409, 'यही संदेश अभी-अभी इन्हीं लोगों के लिए लग चुका है। नीचे "भेजे जा रहे" में देखें।');
  const k = await E.makeCamp({ title: txt(b.title, 80), tpl: txt(b.t, 30), subj: txt(b.subj, 120), text, vars, ch, at, by: by(me), list }); if (!at) setTimeout(() => E.tick(), 1500).unref?.();
  res.json({ ok: true, camp: campRow(k.toObject ? k.toObject() : k) });
}));
router.get('/camp/:id', wrap(async (req, res) => { const k = mongoose.isValidObjectId(req.params.id) ? await Camp.findById(req.params.id).lean() : null; if (!k) fail(404, 'यह सूची नहीं मिली।'); res.json({ ...campRow(k), subj: k.subj, text: k.text, vars: k.vars || {}, list: k.list }); }));
router.post('/camp/:id/state', wrap(async (req, res, _me, b) => { const s = String(b.state); if (!['run', 'pause', 'stop'].includes(s)) fail(400, 'क्या करना है, साफ़ नहीं।'); const k = await Camp.findOneAndUpdate({ _id: req.params.id, state: { $in: s === 'run' ? ['pause'] : ['run', 'pause'] } }, { $set: { state: s, note: '' } }, { new: true }); if (!k) fail(409, 'यह पहले ही पूरा या बंद हो चुका है।'); if (s === 'run') setTimeout(() => E.tick(), 500).unref?.(); res.json({ ok: true }); }));
router.post('/camp/:id/mark', wrap(async (req, res, _me, b) => { const k = await Camp.findById(req.params.id).lean(), i = k ? k.list.findIndex(x => x.p === b.p) : -1; if (i < 0) fail(404, 'यह नाम सूची में नहीं।'); await Camp.updateOne({ _id: k._id }, { $set: { [`list.${i}.st`]: b.undo ? 'm' : 'h' } }); res.json({ ok: true }); }));
router.get('/log', wrap(async (req, res) => { const q = { ch: { $ne: 'no' } }; if (['email', 'sms', 'wa'].includes(req.query.ch)) q.ch = req.query.ch; if (req.query.bad) q.ok = false; const [l, mon] = await Promise.all([Log.find(q).sort({ createdAt: -1 }).limit(300).lean(), Log.find({ ok: true, ch: { $ne: 'no' }, createdAt: { $gte: new Date(Date.now() - 30 * 864e5) } }).select('ch sms createdAt').lean()]); const days = {}; mon.forEach(x => { const d = CT.day(x.createdAt), o = days[d] ||= { email: 0, sms: 0, wa: 0 }; o[x.ch]++; }); res.json({ list: l.map(x => ({ at: x.createdAt, ch: x.ch, kind: x.kind, t: x.tpl, p: x.p, n: E.nameOf(x.n), to: x.to, ok: x.ok, why: x.why || '', by: x.by })), days, sms: mon.reduce((s, x) => s + (x.sms || 0), 0) }); }));

// ✨ लिखवाना: सिर्फ़ मालिक का लिखा विषय जाता है (नंबर हटाकर), ग्राहक का कोई data नहीं
router.post('/ai', wrap(async (_q, res, me, b) => {
  const what = txt(C.scrub(b.what), 400), tone = { short: 'very short, 2 lines', warm: 'warm and respectful', fun: 'cheerful and energetic', firm: 'polite but firm' }[b.tone] || 'warm and respectful'; if (what.length < 3) fail(400, 'किस बारे में लिखना है, दो शब्द लिखें।');
  if (process.env.ANTHROPIC_API_KEY && C.rateOk(`msgai:${me.uid || 'o'}`, 30, 3600000)) {
    const r = await require('./assistant').callClaude(X.AI_SYS, `Occasion / purpose: ${what}\nTone: ${tone}`, 900).catch(() => null), text = txt(r?.text, 900);
    if (text) { const ok = new Set(['नाम', 'गाड़ी', 'तारीख़', 'ऑफ़र', 'त्योहार'].map(X.nk)), keep = s => String(s || '').replace(/\{([^{}\n]{1,24})\}/g, (m, k) => (ok.has(X.nk(k)) ? m : '')); return res.json({ ai: true, subj: keep(txt(r.subj, 100)), text: keep(text.includes('{नाम}') ? text : X.HI + text), sms: keep(txt(r.sms, 200)).replace(/[^\x20-\x7E\u0900-\u097F]/g, '') }); }
  }
  res.json({ ...X.draft(what, Number(b.turn) || 0), noKey: !process.env.ANTHROPIC_API_KEY });
}));
// 🧪 पहले अपने ऊपर
router.post('/test', wrap(async (_q, res, me, b) => {
  const c = await CT.conf(), t = (await E.templates(c)).find(x => x.id === (b.t || 'fest')), v = { 'गाड़ी': 'SP 125', 'नंबर': 'MP04AB1234', 'सर्विस': 'दूसरी', d: RD.istToday(), 'रक़म': '₹1,000', 'त्योहार': 'दिवाली', 'ऑफ़र': b.ch === 'sms' ? 'Test' : 'यह जाँच का संदेश है', 'बात': b.ch === 'sms' ? 'test' : 'यह जाँच का संदेश है', 'समय': '11:00', 'ग्राहक': 'ग्राहक', 'रिश्ता': 'आपके परिवार से' }; if (!t) fail(404, 'template नहीं मिला।');
  const to = b.ch === 'sms' ? CT.mobs(b.to)[0] : CT.mailOf(b.to) || await A.ownerMail(); if (!to) fail(400, b.ch === 'sms' ? 'अपना मोबाइल नंबर लिखें।' : 'अपना ईमेल लिखें।'); if (b.ch === 'sms') { const s = E.smsState(c); if (!s.ok) fail(400, `SMS अभी चालू नहीं: ${s.why}`); if (!t.dlt) fail(400, 'इस template का DLT ID पहले भरें।'); }
  const r = await E.send({ k: `test:${Date.now()}`, ch: b.ch === 'sms' ? 'sms' : 'email', kind: 'one', tpl: t, p: b.ch === 'sms' ? to : '', e: to, n: 'जाँच', v: { ...v, 'नाम': b.ch === 'sms' ? 'Vishnu' : 'विष्णु' }, by: by(me) }, c); if (!r.ok) fail(502, r.why || 'नहीं गया'); res.json({ ok: true, to });
}));
module.exports = router;
