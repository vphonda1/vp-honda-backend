// ════════════════════════════════════════════════════════════════════════════
// routes/auth.js — 🆕 🔐 Login: username + password + captcha + OTP
// server.js में:  app.use('/api/auth', require('./routes/auth'));
// ════════════════════════════════════════════════════════════════════════════
//   POST /captcha                      → नई captcha तस्वीर
//   POST /login   {username,password,capId,cap,dev,endpoint}
//   POST /forgot  {username,capId,cap} → OTP भेजो
//   POST /otp/resend {rid} · /otp/verify {rid,code,dev,endpoint}
//   POST /reset   {ticket,password}    → नया password, सीधे login
//   POST /me      {dev,endpoint,role}  → यह login अब भी ठीक है? (ऐप खुलने पर एक बार)
//   POST /account · /account/save · /otp/test · /otp/pending   (login ज़रूरी)
//   POST /staff-list · /staff-reset                      (सिर्फ़ मालिक)
//   POST /owner-check {password} · /staff-check {staffId,secret}   — पन्नों के ताले
// सब POST हैं ताकि फ़ोन का cache (service worker) इन्हें न रखे. नियम: utils/accounts.js
// ⚠️ log में username / password / OTP कभी नहीं.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const C      = require('../utils/assistantCore');
const A      = require('../utils/accounts');

const MIN = 60000;
const ipOf = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip;
const sendErr = (res, code, error, extra) => res.status(code).json({ error, ...extra });
const wrap = fn => async (req, res) => {
  try { await fn(req, res, req.body || {}); }
  catch (e) {
    if (e.http) return sendErr(res, e.http, e.message, e.extra);
    console.error('[auth]', req.path, e.message);
    sendErr(res, 500, 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर कोशिश करें।');
  }
};
const limit = (name, max, ms) => (req, res, next) =>
  (C.rateOk(`auth:${name}:${ipOf(req)}`, max, ms) ? next() : sendErr(res, 429, 'बहुत बार कोशिश हुई — थोड़ी देर बाद करें।'));
const devOf = (req, b) => ({ dev: String(b.dev || '').slice(0, 80), endpoint: String(b.endpoint || '').slice(0, 1000), ua: req.headers['user-agent'] });
const needCap = b => { if (!A.captchaOk(b.capId, b.cap)) throw A.fail(400, 'तस्वीर वाले अंक ग़लत हैं — नई तस्वीर देखकर भरें।', { field: 'cap' }); };

/** 🆕 🔐 स्टाफ़ को कौन से हिस्से दिखें (utils/perms.js). मेनू इसी से बनता है; असली ताला सर्वर पर */
const permsOf = async who => { if (!who.staff) return {}; const P = require('../utils/perms'), k = await P.of(who.staff.staffId ?? who.staff._id).catch(() => null); return k ? { perms: [...k], allowed: P.typesOf(k) } : {}; };
/** login पूरा → token + पहचान. first: मालिक अभी Render वाले password पर है */
async function finish(req, b, who, via) {
  const { acc } = who, d = devOf(req, b);
  await A.trust(acc, d);
  await A.Account.updateOne({ uid: acc.uid }, { $set: { lastLogin: new Date() } });
  return A.sessionOf(who, { must: via === 'pin' || !!acc.mustChange, first: via === 'env', ...(await permsOf(who)) });
}

router.post('/captcha', limit('cap', 60, 10 * MIN), (req, res) => res.json(A.captcha()));

router.post('/login', limit('login', 30, 15 * MIN), wrap(async (req, res, b) => {
  if (!String(b.username || '').trim() || !b.password) throw A.fail(400, 'username और password दोनों भरें।');
  needCap(b);
  const who = await A.lookup(b.username);
  if (!who) { await A.hashPw('x'); throw A.fail(403, '❌ username या password ग़लत है।'); }
  const { via } = await A.verify(who, b.password, { dev: String(b.dev || '') });
  // 🆕 स्टाफ़: ईमेल (Brevo) जुड़ा है तो हर login पर OTP — मालिक "मेरा login" से "सिर्फ़ नए फ़ोन पर" या "बंद" कर सकते हैं.
  // मालिक: नया फ़ोन + स्विच चालू (Render वाला password = बचाव का रास्ता, उस पर OTP नहीं)
  const mode = who.staff ? A.staffOtp(await A.owner()) : who.acc.otpNew && via !== 'env' ? 'new' : 'off';
  if (mode === 'always' || (mode === 'new' && !A.isTrusted(who.acc, b.dev))) return res.json({ needOtp: true, ...(await A.startOtp(who, 'login')) });
  res.json(await finish(req, b, who, via));
}));

router.post('/forgot', limit('forgot', 10, 60 * MIN), wrap(async (req, res, b) => {
  if (!String(b.username || '').trim()) throw A.fail(400, 'username या मोबाइल नंबर भरें।');
  needCap(b);
  const who = await A.lookup(b.username);
  if (!who) throw A.fail(404, 'यह username / मोबाइल नंबर नहीं मिला।');
  res.json(await A.startOtp(who, 'reset'));
}));
router.post('/otp/resend', limit('otp', 20, 60 * MIN), wrap(async (req, res, b) => res.json(await A.resendOtp(b.rid))));
router.post('/otp/verify', limit('otpv', 40, 60 * MIN), wrap(async (req, res, b) => {
  const { who, purpose, ticket } = await A.useOtp(b.rid, b.code, { dev: b.dev });
  if (purpose === 'reset') return res.json({ ticket, username: who.acc.username });
  const legacy = who.staff && !who.acc.passHash;
  res.json(await finish(req, b, who, legacy ? 'pin' : 'pass'));
}));
router.post('/reset', limit('reset', 20, 60 * MIN), wrap(async (req, res, b) => {
  const who = await A.useTicket(b.ticket);
  const bad = A.weakPw(b.password, who.acc, who.staff);
  if (bad) throw A.fail(400, bad);
  who.acc = await A.setPassword(who.acc, b.password, { dev: b.dev });
  res.json(await finish(req, b, who, 'pass'));
}));

// ── login वाले ──────────────────────────────────────────────────────────────
async function me(req) {
  const h = req.headers.authorization || '';
  const t = C.verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '');
  const who = t && await A.byUid(t.uid);
  return who && (t.iat || t.exp - 30 * C.DAY) >= (who.acc.minIat || 0) ? { t, who } : null;
}
const needMe = async (req, role) => {
  const m = await me(req);
  if (!m) throw A.fail(401, 'login पुराना हो गया — logout करके दोबारा login करें।');
  if (role && m.who.acc.role !== role) throw A.fail(403, '🔒 यह सिर्फ़ मालिक के लिए है।');
  return m;
};

router.post('/me', limit('me', 120, 10 * MIN), wrap(async (req, res, b) => {
  const m = await me(req);
  // canLogin: दोबारा login हो सकता है? (मालिक का password Render में न हो तो उन्हें बाहर न करें)
  if (!m) {
    // closed: token असली है पर कर्मचारी अब चालू सूची में नहीं → फ़ोन पर रखा data भी मिटा दो
    const h = String(req.headers.authorization || ''), t = C.verifyToken(h.slice(7));
    const closed = !!t && t.role === 'staff' && !(await A.byUid(t.uid));
    return res.json({ ok: false, closed, canLogin: b.role === 'admin' ? await A.ownerReady() : true });
  }
  await A.trust(m.who.acc, devOf(req, b));
  const old = m.t.exp - Date.now() < 23 * C.DAY;              // रोज़ चलाने वाले का login कभी न टूटे
  const otp = m.who.acc.role === 'admin' ? A.pendingOtps(m.who).length : 0;      // 🆕 स्टाफ़ का OTP मालिक के पास रुका है → ऐप खुलते ही दिखे
  res.json({ ok: true, role: m.who.acc.role, username: m.who.acc.username, ...(await permsOf(m.who)), ...(otp ? { otp } : {}), ...(old ? { renew: A.sessionOf(m.who) } : {}) });
}));

const info = async ({ acc, staff }, dev) => ({
  username: acc.username, role: acc.role, name: staff?.name || 'मालिक', hasPass: !!acc.passHash,
  email: staff ? '' : acc.email || '', phone: staff ? '' : acc.phone || '', otpNew: !!acc.otpNew, senders: A.senders(),
  ...(staff ? { mail: staff.email ? A.maskMail(staff.email) : '' } : { mailState: await A.mailState(), otpStaff: A.staffOtp(acc), noMail: A.senders().email ? (await A.staffAccounts()).filter(x => !x.staff.email).map(x => x.staff.name) : [] }),
  devices: (acc.devices || []).map(d => ({ ua: d.ua, at: d.at, push: !!d.ep, here: !!dev && d.k === A.sha(dev) })),
});
router.post('/account', limit('acc', 60, 10 * MIN), wrap(async (req, res, b) => {
  const { who } = await needMe(req);
  who.acc.devices = await A.trust(who.acc, devOf(req, b));      // notification अभी-अभी चालू की हो तो जुड़ जाए
  res.json(await info(who, b.dev));
}));

/** { old, username?, password?, email?, phone?, otpNew?, logoutAll? } — हर बदलाव पर मौजूदा password */
router.post('/account/save', limit('save', 20, 10 * MIN), wrap(async (req, res, b) => {
  const { who } = await needMe(req), isOwner = who.acc.role === 'admin', dev = String(b.dev || '');
  await A.verify(who, b.old, { dev }).catch(e => { throw e.http === 403 ? A.fail(403, '❌ मौजूदा password ग़लत है।') : e; });
  const set = {};
  if (b.username !== undefined && A.normId(b.username) !== who.acc.username) {
    const u = A.normId(b.username), bad = A.badUsername(u, who.acc.role);
    if (bad) throw A.fail(400, bad);
    if (await A.usernameTaken(u, who.acc.uid)) throw A.fail(409, 'यह username किसी और का है — दूसरा रखें।');
    set.username = u;
  }
  if (isOwner) {
    if (b.email !== undefined) {
      const e = A.normId(b.email);
      if (e && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e)) throw A.fail(400, 'ईमेल सही नहीं लिखा।');
      set.email = e;
    }
    if (b.phone !== undefined) {
      const p = String(b.phone).replace(/\D/g, '');
      if (p && !A.ph10(p)) throw A.fail(400, 'मोबाइल नंबर 10 अंक का लिखें।');
      set.phone = p ? A.ph10(p) : '';
    }
    if (b.otpNew !== undefined) {
      if (b.otpNew && !who.acc.otpNew && !(who.acc.devices || []).some(d => d.ep)
        && !(A.senders().email && (set.email ?? who.acc.email)) && !(A.senders().sms && (set.phone ?? who.acc.phone))) {
        throw A.fail(400, 'पहले OTP आने का एक रास्ता जोड़ें — रिमाइंडर पन्ने पर इस फ़ोन की notification "चालू करें"।');
      }
      set.otpNew = !!b.otpNew;
    }
    if (['always', 'new', 'off'].includes(b.otpStaff)) set.otpStaff = b.otpStaff;
  }
  if (b.password) {
    const bad = A.weakPw(b.password, { ...who.acc, ...set }, who.staff);
    if (bad) throw A.fail(400, bad);
    if (b.password === b.old) throw A.fail(400, 'नया password पुराने से अलग रखें।');
    // 🆕 स्टाफ़ का password बदलना: ईमेल वाला OTP भी. (अभी-अभी OTP से login किया हो — जैसे पहली बार अपना password बनाते समय — तो दोबारा नहीं)
    if (!isOwner && A.staffOtp(await A.owner()) !== 'off' && !A.otpFresh(who.acc, dev)) {
      if (!b.rid || !b.code) return res.json({ needOtp: true, ...(await A.startOtp(who, 'change')) });
      const o = await A.useOtp(b.rid, b.code, { dev, purposes: ['change'] });
      if (o.who.acc.uid !== who.acc.uid) throw A.fail(403, 'यह OTP इस खाते का नहीं है।');
    }
  }
  if (Object.keys(set).length) { await A.Account.updateOne({ uid: who.acc.uid }, { $set: set }); Object.assign(who.acc, set); }
  if (b.password) who.acc = await A.setPassword(who.acc, b.password, { dev });
  else if (b.logoutAll) {
    const now = Date.now(), devices = (who.acc.devices || []).filter(d => d.k === A.sha(dev));
    await A.Account.updateOne({ uid: who.acc.uid }, { $set: { minIat: now, devices } });
    C.revoke(who.acc.uid, now);
    Object.assign(who.acc, { minIat: now, devices });
  }
  if (b.password || b.logoutAll) who.acc.devices = await A.trust(who.acc, devOf(req, b));
  res.json({ ok: true, session: A.sessionOf(who), account: await info(who, dev) });
}));

/** OTP सच में कहाँ आता है — भूलने से पहले ही जाँच लें */
router.post('/otp/test', limit('test', 5, 60 * MIN), wrap(async (req, res) => {
  const { who } = await needMe(req);
  const sent = await A.deliver(who, A.newCode(), { again: true, test: true });
  if (!sent.length) throw A.fail(409, sent.why ? `ईमेल नहीं गया: ${sent.why}।` : 'कहीं नहीं पहुँचा। रिमाइंडर पन्ने पर इस फ़ोन की notification "चालू करें", फिर यहाँ दोबारा आकर जाँचें।');
  res.json({ sent: sent.map(x => x.to), ...(who.staff || !sent.why ? {} : { why: `ईमेल नहीं गया: ${sent.why}` }) });
}));

/** 🆕 notification पर दबाने से खुलने वाला डिब्बा: अभी के OTP */
router.post('/otp/pending', limit('pend', 120, 10 * MIN), wrap(async (req, res) => res.json({ list: A.pendingOtps((await needMe(req)).who) })));

// ── मालिक: कर्मचारियों के login ───────────────────────────────────────────────
router.post('/staff-list', wrap(async (req, res) => {
  await needMe(req, 'admin');
  res.json((await A.staffAccounts()).map(({ staff, acc }) => ({
    staffId: A.sidOf(staff), username: acc.username, state: acc.passHash ? (acc.mustChange ? 'temp' : 'ok') : (staff.pin == null || String(staff.pin) ? 'pin' : 'none'),
    mail: !!staff.email, lastLogin: acc.lastLogin || null, devices: (acc.devices || []).length,
  })));
}));
/** 🔑 नया अस्थायी password — एक ही बार दिखता है; कर्मचारी पहली बार login पर अपना बनाता है */
router.post('/staff-reset', wrap(async (req, res, b) => {
  await needMe(req, 'admin');
  const who = await A.byStaffId(b.staffId);
  if (!who) throw A.fail(404, 'यह कर्मचारी चालू सूची में नहीं है।');
  const temp = A.newCode();
  await A.setPassword(who.acc, temp, { temp: true });
  res.json({ username: who.acc.username, temp, name: who.staff.name });
}));

// ── पन्नों के अपने ताले (पहले password app के code में लिखा था) ────────────────
router.post('/owner-check', limit('own', 30, 15 * MIN), wrap(async (req, res, b) => {
  const who = await A.byUid(A.OWNER_UID);
  await A.verify(who, b.password, { dev: String(b.dev || '') }).catch(e => { throw e.http === 403 ? A.fail(403, e.message.replace('username या ', '')) : e; });
  res.json({ ok: true, session: A.sessionOf(who) });
}));
router.post('/staff-check', limit('stf', 30, 15 * MIN), wrap(async (req, res, b) => {
  const who = await A.byStaffId(b.staffId);
  if (!who) throw A.fail(403, 'आपका नाम स्टाफ़ सूची में नहीं मिला।');
  await A.verify(who, b.secret, { dev: String(b.dev || '') }).catch(e => { throw e.http === 403 ? A.fail(403, e.message.replace('username या ', '')) : e; });
  await A.needKnownPhone(who, String(b.dev || ''));
  res.json({ ok: true, id: who.staff.staffId ?? String(who.staff._id), name: who.staff.name, position: who.staff.position || '', session: A.sessionOf(who) });
}));

module.exports = router;
