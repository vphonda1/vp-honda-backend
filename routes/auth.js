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
//   🆕 👆 फिंगरप्रिंट / चेहरा (login ज़रूरी): /passkey · /passkey/register/options · /passkey/register · /passkey/remove {id}
//        /passkey/unlock/options · /passkey/unlock   (ऐप का ताला — नया login नहीं बनता)
//   🆕 login पन्ने से: /passkey/login/options {uid,trustToken} · /passkey/login {uid,trustToken,credential}
// सब POST हैं ताकि फ़ोन का cache (service worker) इन्हें न रखे. नियम: utils/accounts.js
// ⚠️ log में username / password / OTP कभी नहीं.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const crypto = require('crypto');
const C      = require('../utils/assistantCore');
const A      = require('../utils/accounts');
const W      = require('../utils/webauthn');      // 🆕 👆

const MIN = 60000;
const ipOf = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip;
const sendErr = (res, code, error, extra) => res.status(code).json({ error, ...extra });
const wrap = fn => async (req, res) => {
  try { await fn(req, res, req.body || {}); }
  catch (e) {
    if (e.why) console.warn('[auth]', req.path, 'चाबी मना:', e.why);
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
// 🆕 win = OTP की खिड़की {ou, via}. OTP अभी डाला हो तो फ़ोन को trustToken भी — 6 घंटे तक इसी फ़ोन पर दोबारा OTP नहीं
async function finish(req, b, who, via, win = null) {
  const { acc } = who, d = devOf(req, b), trustToken = win?.via === 'otp' && d.dev ? crypto.randomBytes(32).toString('base64url') : '';
  await A.trust(acc, d, trustToken ? { th: A.sha(trustToken), ou: win.ou } : null);
  await A.Account.updateOne({ uid: acc.uid }, { $set: { lastLogin: new Date() } });
  const long = win && ['otp', 'trusted'].includes(win.via) && !acc.mustChange && via === 'pass' ? await A.pkHere(acc.uid, b.pks) : null;      // 🆕 👆 इस फ़ोन पर फिंगरप्रिंट पहले से चालू → logout तक
  return A.sessionOf(who, { must: via === 'pin' || !!acc.mustChange, first: via === 'env', ...(trustToken ? { trustToken } : {}), ...(await permsOf(who)) }, long || win);
}

router.post('/captcha', limit('cap', 60, 10 * MIN), (req, res) => res.json(A.captcha()));

router.post('/login', limit('login', 30, 15 * MIN), wrap(async (req, res, b) => {
  if (!String(b.username || '').trim() || !b.password) throw A.fail(400, 'username और password दोनों भरें।');
  needCap(b);
  const who = await A.lookup(b.username);
  if (!who) { await A.hashPw('x'); throw A.fail(403, '❌ username या password ग़लत है।'); }
  const { via } = await A.verify(who, b.password, { dev: String(b.dev || '') });
  // 🆕 login पन्ने पर Admin / स्टाफ़ अलग-अलग: दूसरे वाले से आए तो अंदर नहीं. जाँच password सही होने के बाद ही, ताकि बाहर वाले को पता न चले कि खाता किसका है.
  const role = who.acc.role === 'admin' ? 'admin' : 'staff';
  if (['admin', 'staff'].includes(b.as) && b.as !== role) throw A.fail(403, role === 'admin' ? 'यह मालिक का खाता है। ऊपर "Admin" चुनकर login करें।' : 'यह स्टाफ़ का खाता है। ऊपर "स्टाफ़" चुनकर login करें।', { as: role });
  // 🆕 मालिक और स्टाफ़ दोनों: password के बाद OTP, फिर 6 घंटे तक इसी फ़ोन पर दोबारा OTP नहीं (LOGIN_OTP_TRUST_HOURS).
  // मालिक "मेरा login" से "सिर्फ़ नए फ़ोन पर" या "बंद" कर सकते हैं. Render वाला password = मालिक का बचाव का रास्ता, उस पर OTP नहीं.
  const mode = await A.otpMode(who);
  if (via === 'env') return res.json(await finish(req, b, who, via, mode === 'always' ? A.newWin('otp-skipped') : null));
  if (mode === 'always') {
    const win = via === 'pin' || who.acc.mustChange ? null : A.openWin(who.acc, b.trust);      // पहला password बनाना हो तो ताज़ा OTP ही
    if (win) return res.json(await finish(req, b, who, via, win));
  }
  if (mode === 'always' || (mode === 'new' && !A.isTrusted(who.acc, b.dev))) {
    let o;
    try { o = await A.startOtp(who, 'login'); }
    catch (e) {      // OTP भेजने का कोई रास्ता ही नहीं (मालिक का ईमेल नहीं भरा, notification बंद): पहले जैसा अंदर, पर 6 घंटे के लिए
      if (mode !== 'always' || !e.extra?.noChannel) throw e;
      return res.json(await finish(req, b, who, via, A.newWin('otp-skipped')));
    }
    return res.json({ needOtp: true, ...o, hours: mode === 'always' ? C.otpHours() : 0 });
  }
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
  res.json(await finish(req, b, who, legacy ? 'pin' : 'pass', await A.otpMode(who) === 'always' ? A.newWin('otp') : null));
}));
router.post('/reset', limit('reset', 20, 60 * MIN), wrap(async (req, res, b) => {
  const who = await A.useTicket(b.ticket);
  const bad = A.weakPw(b.password, who.acc, who.staff);
  if (bad) throw A.fail(400, bad);
  who.acc = await A.setPassword(who.acc, b.password, { dev: b.dev });
  res.json(await finish(req, b, who, 'pass', await A.otpMode(who) === 'always' ? A.newWin('otp') : null));      // पर्ची OTP डालने पर ही मिलती है
}));

// ── login वाले ──────────────────────────────────────────────────────────────
const bearer = req => { const h = String(req.headers.authorization || ''); return h.startsWith('Bearer ') ? h.slice(7) : ''; };
async function me(req) {
  const t = C.verifyToken(bearer(req));
  if (t?.k && !(await A.keyLive(t.uid, t.k))) { req.keyGone = true; return null; }      // 🆕 उस फ़ोन की चाबी हटा दी गई
  const who = t && await A.byUid(t.uid);
  return who && (t.iat || t.exp - 30 * C.DAY) >= (who.acc.minIat || 0) ? { t, who } : null;
}
const KEY_GONE = 'इस फ़ोन की चाबी हटा दी गई है — पासवर्ड से लॉगिन करें';
const needMe = async (req, role) => {
  const m = await me(req);
  if (!m && req.keyGone) throw A.fail(401, KEY_GONE, { code: 'OTP_REQUIRED', gone: true });
  if (!m) throw C.otpOver(bearer(req)) ? A.fail(401, C.otpMsg(), { code: 'OTP_REQUIRED' }) : A.fail(401, 'login पुराना हो गया — logout करके दोबारा login करें।');
  if (m.t.tmp && role !== 'admin') throw A.fail(403, 'यह काम अपने login से करें।');      // 🆕 पन्ने के ताले वाली 31 मिनट की पहचान
  if (role && m.who.acc.role !== role) throw A.fail(403, '🔒 यह सिर्फ़ मालिक के लिए है।');
  return m;
};

router.post('/me', limit('me', 120, 10 * MIN), wrap(async (req, res, b) => {
  const m = await me(req);
  // canLogin: दोबारा login हो सकता है? (मालिक का password Render में न हो तो उन्हें बाहर न करें)
  if (!m) {
    // closed: token असली है पर कर्मचारी अब चालू सूची में नहीं → फ़ोन पर रखा data भी मिटा दो
    const t = C.verifyToken(bearer(req), true);
    const closed = !!t && t.role === 'staff' && !(await A.byUid(t.uid));
    return res.json({ ok: false, closed, canLogin: b.role === 'admin' ? await A.ownerReady() : true, ...(!closed && (req.keyGone || C.otpOver(bearer(req))) ? { code: 'OTP_REQUIRED', error: req.keyGone ? KEY_GONE : C.otpMsg(), ...(req.keyGone ? { gone: true } : {}) } : {}) });
  }
  await A.trust(m.who.acc, devOf(req, b));
  // रोज़ चलाने वाले का login न टूटे. 🆕 पर 6 घंटे वाला नियम चालू हो तो पुराना login आगे नहीं बढ़ता (30 दिन में ख़ुद ख़त्म), और खिड़की वाला कभी नहीं
  const mode = await A.otpMode(m.who), old = m.t.exp - Date.now() < 23 * C.DAY && !m.t.ou && !m.t.tmp && mode !== 'always';
  const otp = m.who.acc.role === 'admin' ? A.pendingOtps(m.who).length : 0;      // 🆕 स्टाफ़ का OTP मालिक के पास रुका है → ऐप खुलते ही दिखे
  res.json({ ok: true, role: m.who.acc.role, username: m.who.acc.username, ...(await permsOf(m.who)), ...(otp ? { otp } : {}), ...(old ? { renew: A.sessionOf(m.who) } : {}),
    otpUntil: m.t.ou || 0, via: m.t.via || '', keep: m.t.via === 'pk', otpHours: C.otpHours(), otpMode: mode });
}));

const info = async ({ acc, staff }, dev) => ({
  username: acc.username, role: acc.role, name: staff?.name || 'मालिक', hasPass: !!acc.passHash,
  email: staff ? '' : acc.email || '', phone: staff ? '' : acc.phone || '', otpNew: !!acc.otpNew, senders: A.senders(), otpHours: C.otpHours(),
  ...(staff ? { mail: staff.email ? A.maskMail(staff.email) : '' } : { mailState: await A.mailState(), otpStaff: A.staffOtp(acc), otpOwn: await A.otpMode({ acc, staff }), noMail: A.senders().email ? (await A.staffAccounts()).filter(x => !x.staff.email).map(x => x.staff.name) : [] }),
  devices: (acc.devices || []).map(d => ({ ua: d.ua, at: d.at, push: !!d.ep, here: !!dev && d.k === A.sha(dev) })),
});
router.post('/account', limit('acc', 60, 10 * MIN), wrap(async (req, res, b) => {
  const { who } = await needMe(req);
  who.acc.devices = await A.trust(who.acc, devOf(req, b));      // notification अभी-अभी चालू की हो तो जुड़ जाए
  res.json(await info(who, b.dev));
}));

/** { old, username?, password?, email?, phone?, otpNew?, logoutAll? } — हर बदलाव पर मौजूदा password */
router.post('/account/save', limit('save', 20, 10 * MIN), wrap(async (req, res, b) => {
  const { who, t } = await needMe(req), isOwner = who.acc.role === 'admin', dev = String(b.dev || '');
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
    if (b.otpNew !== undefined || b.otpOwn === 'new') {
      if ((b.otpNew || b.otpOwn === 'new') && !who.acc.otpNew && !(who.acc.devices || []).some(d => d.ep)
        && !(A.senders().email && (set.email ?? who.acc.email)) && !(A.senders().sms && (set.phone ?? who.acc.phone))) {
        throw A.fail(400, 'पहले OTP आने का एक रास्ता जोड़ें — रिमाइंडर पन्ने पर इस फ़ोन की notification "चालू करें"।');
      }
      if (b.otpNew !== undefined) set.otpNew = !!b.otpNew;
    }
    if (['always', 'new', 'off'].includes(b.otpStaff) && b.otpStaff !== A.staffOtp(who.acc)) set.otpStaff = `${C.otpHours() ? 'w:' : ''}${b.otpStaff}`;
    if (C.otpHours() && ['always', 'new', 'off'].includes(b.otpOwn)) Object.assign(set, { otpOwn: b.otpOwn, otpNew: b.otpOwn === 'new' });      // 🆕 मालिक का अपना login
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
  res.json({ ok: true, session: A.sessionOf(who, {}, A.sameWin(t)), account: await info(who, dev) });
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
// 🆕 ये ताले ऐप के अंदर के पन्नों पर हैं, इसलिए पहले अपना login ज़रूरी. मालिक अपने ही फ़ोन पर हों तो वही login (समय नहीं बढ़ता);
//    किसी और के फ़ोन पर सिर्फ़ 31 मिनट की पहचान — वरना यहाँ से बिना OTP के पूरा login बन जाता.
const inside = async req => { const m = await me(req); if (!m && !require('../utils/apiLock').isOff()) await needMe(req); return m; };
router.post('/owner-check', limit('own', 30, 15 * MIN), wrap(async (req, res, b) => {
  const m = await inside(req), who = await A.byUid(A.OWNER_UID);
  await A.verify(who, b.password, { dev: String(b.dev || '') }).catch(e => { throw e.http === 403 ? A.fail(403, e.message.replace('username या ', '')) : e; });
  res.json({ ok: true, session: A.sessionOf(who, {}, m?.t.uid === A.OWNER_UID && !m.t.tmp ? A.sameWin(m.t) : A.TMP) });
}));
router.post('/staff-check', limit('stf', 30, 15 * MIN), wrap(async (req, res, b) => {
  await inside(req);
  const who = await A.byStaffId(b.staffId);
  if (!who) throw A.fail(403, 'आपका नाम स्टाफ़ सूची में नहीं मिला।');
  await A.verify(who, b.secret, { dev: String(b.dev || '') }).catch(e => { throw e.http === 403 ? A.fail(403, e.message.replace('username या ', '')) : e; });
  await A.needKnownPhone(who, String(b.dev || ''));
  res.json({ ok: true, id: who.staff.staffId ?? String(who.staff._id), name: who.staff.name, position: who.staff.position || '', session: A.sessionOf(who, {}, A.TMP) });
}));

// ════════════════════════════════════════════════════════════════════════════
// 🆕 👆 फिंगरप्रिंट / चेहरे से खोलना — जाँच के नियम utils/webauthn.js में
// ════════════════════════════════════════════════════════════════════════════
const NEED_OTP = { code: 'OTP_REQUIRED' };
const pubKeys = l => [...l].reverse().map(k => ({ id: k.id, name: k.name, at: k.at, last: k.last }));
const pkName = req => A.uaName(req.headers['user-agent']).replace(/^Android/, 'Android फ़ोन').replace(/^Windows/, 'Windows कंप्यूटर');
const NONE = () => A.fail(400, 'इस खाते पर फिंगरप्रिंट वाली कोई चाबी नहीं है — पासवर्ड से लॉगिन करें।', { code: 'PASSKEY_UNAVAILABLE' });
/** पहेली database से निकालकर (और मिटाकर) check चलाओ. पहेली पुरानी/इस्तेमाल हो चुकी हो तो check ख़ुद मना करता है */
const solve = async (uid, cred, check) => check(await A.takeChal(uid, W.chalOf(cred)));
/** चालू करना सिर्फ़ उसी login में जो OTP से खुला हो — फिंगरप्रिंट कभी अकेली सुरक्षा न बने */
const otpMe = async req => {
  const m = await needMe(req);
  if (m.t.ou && m.t.via !== 'otp-skipped') return m;
  if (await A.otpMode(m.who) !== 'always') throw A.fail(409, C.otpHours() ? 'फिंगरप्रिंट तभी चलता है जब "हर 6 घंटे में OTP" चुना हो। मालिक इसे "मेरा login" में बदल सकते हैं।' : 'यह सुविधा अभी बंद है (Render में LOGIN_OTP_TRUST_HOURS = 0)।', { code: 'PASSKEY_OFF' });
  throw A.fail(409, m.t.via === 'otp-skipped'
    ? 'पिछले login पर OTP नहीं लगा था। "मेरा login" में OTP का ईमेल और अपना password भरें, फिर logout करके password और OTP से login करें।'
    : 'पहले एक बार logout करके password और OTP से login करें, फिर यहाँ से चालू करें।', { code: 'PASSKEY_NEED_LOGIN', skipped: m.t.via === 'otp-skipped' });
};

router.post('/passkey', limit('pk', 240, 10 * MIN), wrap(async (req, res) => {
  const { who, t } = await needMe(req), uid = who.acc.uid;
  res.json({ list: pubKeys(await A.keysOf(uid)), log: await A.pkLogOf(uid), otpUntil: t.ou || 0, via: t.via || '', keep: t.via === 'pk', otpHours: C.otpHours(), otpMode: await A.otpMode(who) });
}));
router.post('/passkey/register/options', limit('pkr', 60, 10 * MIN), wrap(async (req, res) => {
  const { who } = await otpMe(req), at = W.place(req.headers.origin), ch = W.challenge('reg', at), { acc, staff } = who;
  await A.setChal(acc.uid, ch.rec);
  res.json(W.options.reg(ch.text, at, { id: acc.uid, username: acc.username, name: staff?.name || 'मालिक' }, await A.keysOf(acc.uid)));
}));
router.post('/passkey/register', limit('pkr', 60, 10 * MIN), wrap(async (req, res, b) => {
  const { who } = await otpMe(req), uid = who.acc.uid;
  W.place(req.headers.origin);
  const key = { ...(await solve(uid, b, rec => W.made(b, rec))), name: pkName(req) };
  const list = await A.addKey(uid, key);
  res.json({ ok: true, id: key.id, name: key.name, list: pubKeys(list), session: A.sessionOf(who, await permsOf(who), A.pkWin(key.id)) });      // 🆕 यहीं से logout तक
}));
router.post('/passkey/remove', limit('pkr', 60, 10 * MIN), wrap(async (req, res, b) => {
  const { who, t } = await needMe(req), id = String(b.id || ''), mine = t.k && t.k === A.kTag(id);
  const list = await A.dropKey(who.acc.uid, id);
  res.json({ ok: true, list: pubKeys(list), ...(mine ? { session: A.sessionOf(who, await permsOf(who), A.newWin('trusted')) } : {}) });      // 🆕 इसी फ़ोन से बंद किया → फिर वही 6 घंटे वाला नियम
}));

// ऐप का ताला (login चालू है, बस पक्का करना है कि वही आदमी है). 🆕 सही उँगली → यह login 30 दिन और, यानी रोज़ चलाने वाले को logout करने तक OTP नहीं
router.post('/passkey/unlock/options', limit('pku', 400, 10 * MIN), wrap(async (req, res) => {
  const { who } = await needMe(req), at = W.place(req.headers.origin), keys = await A.keysOf(who.acc.uid);
  if (!keys.length) throw NONE();
  const ch = W.challenge('auth', at);
  await A.setChal(who.acc.uid, ch.rec);
  res.json(W.options.get(ch.text, at, keys));
}));
router.post('/passkey/unlock', limit('pku', 400, 10 * MIN), wrap(async (req, res, b) => {
  const { who, t } = await needMe(req), uid = who.acc.uid, keys = await A.keysOf(uid);
  const won = await solve(uid, b, rec => W.opened(b, rec, keys, 'auth')); await A.usedKey(uid, won);
  res.json({ ok: true, id: won.id, otpUntil: t.ou || 0, ...(t.ou && !t.tmp && t.via !== 'otp-skipped' ? { session: A.sessionOf(who, await permsOf(who), A.pkWin(won.id)) } : {}) });
}));

/** login पन्ने से: trustToken सही और 6 घंटे के अंदर हो तभी — वरना password + OTP */
async function byTrust(b) {
  const who = await A.byUid(String(b.uid || '').slice(0, 60)), win = who && A.openWin(who.acc, b.trustToken, 'passkey');
  if (!win || who.acc.mustChange || await A.otpMode(who) !== 'always') throw A.fail(401, C.otpMsg(), NEED_OTP);
  const keys = await A.keysOf(who.acc.uid);
  if (!keys.length) throw NONE();
  return { who, win, keys };
}
router.post('/passkey/login/options', limit('pkl', 80, 15 * MIN), wrap(async (req, res, b) => {
  const { who, keys } = await byTrust(b), at = W.place(req.headers.origin), ch = W.challenge('login', at);
  await A.setChal(who.acc.uid, ch.rec);
  res.json(W.options.get(ch.text, at, keys));
}));
router.post('/passkey/login', limit('pkl', 80, 15 * MIN), wrap(async (req, res, b) => {
  const { who, win, keys } = await byTrust(b), { uid } = who.acc, dev = String(b.dev || '');
  A.notLocked(who.acc, dev);
  let won;
  try { won = await solve(uid, b.credential, rec => W.opened(b.credential, rec, keys, 'login')); await A.usedKey(uid, won); }
  catch (e) {      // ग़लत चाबी = ग़लत password जैसी गिनती (पहेली का समय निकला हो तो नहीं)
    if (!e.stale && e.extra?.code === 'PASSKEY_INVALID') await A.strike(who, dev).catch(x => { if (x.http === 429) throw x; });
    throw e;
  }
  res.json(await finish(req, b, who, 'pass', A.pkWin(won.id) || win));      // 🆕 logout के बाद 6 घंटे के अंदर उँगली से लौटे → फिर logout तक
}));

module.exports = router;
