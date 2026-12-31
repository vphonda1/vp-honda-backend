// ════════════════════════════════════════════════════════════════════════════
// utils/accounts.js — 🆕 🔐 Login खाते: username, password, captcha, OTP
// ════════════════════════════════════════════════════════════════════════════
// यहाँ सिर्फ़ नियम हैं; URL वाले रास्ते routes/auth.js में.
//   • password कभी लिखा नहीं जाता — सिर्फ़ उसका scrypt hash (Node का अपना crypto, नया पैकेज नहीं)
//   • OTP भी hash में; 10 मिनट, 5 कोशिश
//   • captcha सर्वर ख़ुद बनाता है (Google की key नहीं चाहिए), एक बार ही चलता है
//   • 5 ग़लत password → 15 मिनट ताला (जो फ़ोन पहले से जुड़ा है उसका अलग गिनती — कोई बाहर वाला
//     ग़लत password डालकर आपको बाहर नहीं कर सकता)
//
// Render → Environment (सब मालिक ख़ुद डालते हैं, code में कुछ नहीं):
//   ASSISTANT_OWNER_PASSWORD — मालिक का पहला password. ऐप में नया बना लें तो यह बंद हो जाता है.
//                              भूल गए और OTP भी न आए → इसे बदल दें, वही नया password है.
//   BREVO_API_KEY — OTP ईमेल पर (भेजने वाला पता EMAIL_FROM / OTP_FROM_EMAIL से, न हो तो Brevo के verified sender से ख़ुद). डलते ही स्टाफ़ के हर login और password बदलने पर OTP ज़रूरी (मालिक "मेरा login" से बदल सकते हैं)
//   FAST2SMS_API_KEY               — (मर्ज़ी) OTP SMS पर
//   LOGIN_OTP_TRUST_HOURS          — 🆕 (मर्ज़ी) एक OTP कितने घंटे चले. न लिखें तो 6. 0 = यह नियम बंद, सब पहले जैसा
//
// 🆕 ⏳ 6 घंटे वाला नियम (मालिक और स्टाफ़ दोनों): OTP डाला → उसी फ़ोन पर 6 घंटे तक दोबारा OTP नहीं, सिर्फ़ फिंगरप्रिंट / चेहरा
//    (या password). 6 घंटे पूरे → login ख़ुद बंद, फिर password + OTP. फिंगरप्रिंट से समय कभी नहीं बढ़ता.
//    फ़ोन पर trustToken रहता है, यहाँ सिर्फ़ उसका hash (devices[].th) और समय (devices[].ou). password बदलते ही बाक़ी सब फ़ोन के मिट जाते हैं.
// ════════════════════════════════════════════════════════════════════════════
const crypto   = require('crypto');
const mongoose = require('mongoose');
const C        = require('./assistantCore');

const MIN = 60000;
const OWNER_UID = 'admin-1';
const RULE = { fails: 5, lock: 15 * MIN, otpLife: 10 * MIN, otpTries: 5, otpGap: 60000, devices: 8 };

const Account = mongoose.models.AuthAccount || mongoose.model('AuthAccount', new mongoose.Schema({
  uid:        { type: String, unique: true },          // admin-1 | staff-<staffId>
  role:       String,                                  // admin | staff
  staffId:    { type: String, default: '' },
  username:   { type: String, default: '', index: true },
  passHash:   { type: String, default: '' },
  envHash:    { type: String, default: '' },           // मालिक ने password बनाया तब Render वाला क्या था
  mustChange: { type: Boolean, default: false },       // अस्थायी password — पहली बार बदलना ज़रूरी
  email:      { type: String, default: '' },           // मालिक का — OTP के लिए
  phone:      { type: String, default: '' },
  otpNew:     { type: Boolean, default: false },       // नए फ़ोन पर OTP भी (मालिक का स्विच, सब पर)
  otpStaff:   { type: String, default: '' },           // 🆕 स्टाफ़ का login: always | new | off. '' = ईमेल (Brevo) जुड़ा हो तो always. "w:…" = 6 घंटे वाला नियम आने के बाद चुना
  otpOwn:     { type: String, default: '' },           // 🆕 मालिक का अपना login: always | new | off. '' = always
  passkeys:   { type: [Object], default: [], select: false },     // 🆕 👆 {id, pk, alg, count, name, at, last} — pk सिर्फ़ public key. ज़्यादा से ज़्यादा 5 फ़ोन
  pkChal:     { type: Object, default: null, select: false },     // 🆕 अभी की पहेली {h, kind, exp, rpId, origin} — 3 मिनट, एक बार
  pkLog:      { type: [Object], default: [], select: false },     // 🆕 कब चालू किया, कब हटाया — पिछले 20
  otpOkAt:    { type: Number, default: 0 },            // 🆕 इस फ़ोन पर OTP अभी-अभी सही डाला — password बदलने में दोबारा न माँगो
  otpOkDev:   { type: String, default: '' },
  fails:      { type: Number, default: 0 },
  lockUntil:  { type: Number, default: 0 },
  minIat:     { type: Number, default: 0 },            // इससे पहले के सब login रद्द
  devices:    { type: [Object], default: [] },         // {k, ep, ua, at, th, ou} — k, ep, th = sha256; 🆕 th/ou = इस फ़ोन पर OTP कब तक माना जाए
  otp:        { type: Object, default: null },
  lastLogin:  Date,
}, { timestamps: true }));

const Staff = () => mongoose.models.Staff || null;
const sha   = s => crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 40);
const envPw = () => String(process.env.ASSISTANT_OWNER_PASSWORD || '').trim();
const ph10  = p => { const d = C.phone10(p); return d.length === 10 ? d : ''; };
const sidOf = s => String(s.staffId ?? s._id);
const fail  = (code, message, extra) => Object.assign(new Error(message), { http: code, extra });

// ── password hash ───────────────────────────────────────────────────────────
const scrypt = (pw, salt) => new Promise((ok, no) =>
  crypto.scrypt(String(pw).normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? no(e) : ok(k))));
async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return `s1$${salt.toString('base64url')}$${(await scrypt(pw, salt)).toString('base64url')}`;
}
async function checkPw(pw, stored) {
  const [v, salt, want] = String(stored || '').split('$');
  if (v !== 's1' || !salt || !want) return false;
  const a = await scrypt(pw, Buffer.from(salt, 'base64url')), b = Buffer.from(want, 'base64url');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** नया password ठीक है? गड़बड़ी हो तो हिंदी में कारण, ठीक हो तो '' */
const COMMON = /^(password|passw0rd|qwerty|abcdef|abc123|admin|honda|vphonda|vp ?honda|india|bhopal|welcome|iloveyou)[\W\d_]*$/i;
function weakPw(pw, acc, staff) {
  const p = String(pw || ''), low = p.toLowerCase(), min = acc.role === 'admin' ? 8 : 6;
  if (p.length < min) return `password कम से कम ${min} अक्षर का रखें।`;
  if (p.length > 72) return 'password बहुत लंबा है (72 अक्षर तक)।';
  if (p !== p.trim()) return 'password के आगे-पीछे ख़ाली जगह न छोड़ें।';
  if (/^(.)\1+$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p) || COMMON.test(p)) return 'यह password बहुत आसान है — कुछ और रखें।';
  const ph = ph10(staff?.phone || acc.phone);
  if (low === acc.username || (ph && p === ph)) return 'username या मोबाइल नंबर को password न बनाएँ।';
  return '';
}

// ── username ────────────────────────────────────────────────────────────────
const RESERVED = new Set(['admin', 'owner', 'root', 'vphonda', 'staff']);
const normId = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
function badUsername(u, role) {
  if (role !== 'admin' && RESERVED.has(u)) return 'यह username नहीं रख सकते।';
  if (!/^[a-z0-9][a-z0-9._-]{2,19}$/.test(u)) return 'username 3–20 अक्षर का हो — अंग्रेज़ी अक्षर, अंक, . _ - ही चलेंगे।';
  if (!/[a-z]/.test(u)) return 'username में कम से कम एक अक्षर (a–z) हो।';
  return '';
}
/** "Gajender Singh" → gajender · "गजेंद्र" → gajendra */
function latin(name) {
  const t = String(name || '').normalize('NFC').toLowerCase();
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i], n = t[i + 1];
    out += C.translit(ch);
    if (/[\u0915-\u0939]/.test(ch) && n && !/[\u093C\u093E-\u094D\s]/.test(n)) out += 'a';
    else if (/[\u0915-\u0939]/.test(ch) && t[i - 1] === '\u094D' && (!n || /\s/.test(n))) out += 'a';
  }
  return out.replace(/[^a-z0-9 ]/g, '').trim();
}
function freeName(name, taken) {
  const w = latin(name).split(' ').filter(x => x && !/^(mr|mrs|ms|shri|sri|smt|ji)$/.test(x));
  let base = (w[0] || 'staff').slice(0, 14);
  if (base.length < 3) base = (base + (w[1] || 'vph')).slice(0, 14);
  if (!/[a-z]/.test(base)) base = `s${base}`;
  const tries = [base, w[1] ? `${base}.${w[1][0]}` : '', w[1] ? `${base}.${w[1]}`.slice(0, 20) : ''].filter(Boolean);
  for (let i = 2; i < 200; i++) tries.push(`${base}${i}`);
  return tries.find(x => !taken.has(x) && !RESERVED.has(x));
}

// ── खाते ────────────────────────────────────────────────────────────────────
async function owner() {
  const a = await Account.findOne({ uid: OWNER_UID }).lean();
  if (a) return a;
  await Account.findOneAndUpdate({ uid: OWNER_UID }, { $set: { uid: OWNER_UID, role: 'admin', username: 'admin' } }, { upsert: true, new: true });
  return { uid: OWNER_UID, role: 'admin', username: 'admin', devices: [] };
}
const activeStaff = async () => {
  const S = Staff();
  if (!S) throw fail(503, 'स्टाफ़ सूची अभी नहीं खुली — 1 मिनट बाद देखें।');
  return (await S.find({ active: { $ne: false } }).lean()).filter(s => String(s.name || '').trim());
};
/** हर चालू कर्मचारी का खाता हो (username अपने-आप) → [{staff, acc}] */
async function staffAccounts() {
  const [list, accs, own] = [await activeStaff(), await Account.find({ role: 'staff' }).lean(), await owner()];
  const by = new Map(accs.map(a => [a.uid, a]));
  const taken = new Set([own.username, ...accs.map(a => a.username)]);
  const out = [];
  for (const s of list) {
    const uid = `staff-${sidOf(s)}`;
    let acc = by.get(uid);
    if (!acc) {
      const username = freeName(s.name, taken);
      taken.add(username);
      acc = { uid, role: 'staff', staffId: sidOf(s), username, devices: [] };
      await Account.findOneAndUpdate({ uid }, { $set: { uid, role: 'staff', staffId: acc.staffId, username } }, { upsert: true, new: true }).catch(() => {});
      by.set(uid, acc);
    }
    out.push({ staff: s, acc });
  }
  return out;
}
/** username / मोबाइल / ईमेल / पूरा नाम → {acc, staff} | null */
async function lookup(raw) {
  const id = normId(raw), ph = ph10(id.replace(/[^\d]/g, ''));
  if (!id || id.length > 60) return null;
  const own = await owner();
  if (['admin', 'admin@vphonda.com', own.username, normId(own.email)].filter(Boolean).includes(id)
    || (/^[+\d\s-]+$/.test(id) && ph && ph === ph10(own.phone))) return { acc: own, staff: null };
  const all = await staffAccounts();
  const hit = all.find(x => x.acc.username === id);
  if (hit) return hit;
  const byPhone = /^[+\d\s-]+$/.test(id) && ph;
  const m = all.filter(x => (byPhone ? ph10(x.staff.phone) === ph
    : id.includes('@') ? normId(x.staff.email) === id : normId(x.staff.name) === id));
  if (m.length > 1) throw fail(409, 'इस नाम/नंबर पर एक से ज़्यादा लोग हैं — अपना username लिखें।');
  return m[0] || null;
}
async function byStaffId(staffId) {
  return (await staffAccounts()).find(x => sidOf(x.staff) === String(staffId ?? '') || String(x.staff._id) === String(staffId ?? '')) || null;
}
async function byUid(uid) {
  if (uid === OWNER_UID) return { acc: await owner(), staff: null };
  return byStaffId(String(uid || '').replace(/^staff-/, ''));
}

// ── password जाँच (ताले के साथ) ──────────────────────────────────────────────
/** मालिक: ऐप में बनाया password; पर Render वाला बाद में बदला हो तो वही (भूलने पर बचाव) */
let envSame = { key: '', ok: false };
async function envChanged(acc) {
  if (!envPw()) return false;
  if (!acc.passHash) return true;
  const key = sha(`${acc.envHash}|${envPw()}`);
  if (envSame.key !== key) envSame = { key, ok: acc.envHash ? await checkPw(envPw(), acc.envHash) : false };
  return !envSame.ok;
}
const ownerReady = async () => { const a = await owner(); return !!(a.passHash || envPw()); };

/** सही → {via:'pass'|'env'|'pin'}; ग़लत → null */
async function match({ acc, staff }, pw) {
  const p = String(pw || '');
  if (acc.role === 'admin') {
    if (await envChanged(acc)) return C.safeEqual(p, envPw()) ? { via: 'env' } : null;
    return acc.passHash && await checkPw(p, acc.passHash) ? { via: 'pass' } : null;
  }
  if (acc.passHash) return await checkPw(p, acc.passHash) ? { via: 'pass' } : null;
  const pin = staff.pin == null ? '1234' : String(staff.pin);      // पुराना PIN — password बनने तक
  return pin && C.safeEqual(p, pin) ? { via: 'pin' } : null;
}
const isTrusted = (acc, dev) => !!dev && (acc.devices || []).some(d => d.k === sha(dev));

async function verify(who, pw, { dev } = {}) {
  const { acc, staff } = who;
  if (acc.role === 'admin' && !acc.passHash && !envPw()) {
    throw fail(503, 'मालिक का password अभी सेट नहीं है। Render → Environment में ASSISTANT_OWNER_PASSWORD डालें, फिर 1 मिनट बाद login करें।');
  }
  if (staff && !acc.passHash && staff.pin != null && !String(staff.pin)) throw fail(403, 'आपका password अभी नहीं बना — मालिक से पहला password लें।');
  notLocked(acc, dev);
  const ok = await match(who, pw);
  if (ok) { if (acc.fails) await Account.updateOne({ uid: acc.uid }, { $set: { fails: 0, lockUntil: 0 } }); return ok; }
  await strike(who, dev);
  throw fail(403, '❌ username या password ग़लत है।');
}
/** ताला लगा है, या इसी फ़ोन से बहुत बार कोशिश हुई? */
function notLocked(acc, dev) {
  const now = Date.now();
  if (isTrusted(acc, dev)) {
    if (!C.rateOk(`pw:${acc.uid}:${sha(dev)}`, 10, 15 * MIN)) throw fail(429, 'बहुत बार कोशिश हुई — 15 मिनट बाद करें।');
  } else if ((acc.lockUntil || 0) > now) {
    throw fail(429, `🔒 ग़लत कोशिशों के कारण ताला लगा है — ${Math.ceil((acc.lockUntil - now) / MIN)} मिनट बाद करें, या "पासवर्ड भूल गए" दबाएँ।`);
  }
}
/** ग़लत password (या ग़लत चाबी) की गिनती; 5 पर ताला. जुड़े हुए फ़ोन की गिनती अलग है (notLocked) */
async function strike({ acc, staff }, dev) {
  if (isTrusted(acc, dev)) return;
  const now = Date.now(), a = await Account.findOneAndUpdate({ uid: acc.uid }, { $inc: { fails: 1 } }, { new: true }).lean();
  const left = RULE.fails - (a?.fails || 0);
  if (left <= 0) {
    await Account.updateOne({ uid: acc.uid }, { $set: { fails: 0, lockUntil: now + RULE.lock } });
    warnOwner(acc, staff).catch(() => {});
    throw fail(429, '🔒 5 बार ग़लत — 15 मिनट का ताला लगा। "पासवर्ड भूल गए" से नया बना सकते हैं।');
  }
  throw fail(403, `❌ username या password ग़लत है।${left <= 2 ? ` ${left} कोशिश बाक़ी।` : ''}`);
}

/** नया password / username / सेटिंग लिखना. बाक़ी सब फ़ोन logout — मौजूदा फ़ोन छोड़कर */
async function setPassword(acc, pw, { dev, temp = false } = {}) {
  const set = { passHash: await hashPw(pw), mustChange: temp, fails: 0, lockUntil: 0, otp: null, minIat: Date.now(),
    devices: temp ? [] : (acc.devices || []).filter(d => dev && d.k === sha(dev)) };
  if (acc.role === 'admin') { set.envHash = envPw() ? await hashPw(envPw()) : ''; envSame = { key: '', ok: false }; }
  await Account.updateOne({ uid: acc.uid }, { $set: set });
  C.revoke(acc.uid, set.minIat);
  // पुराना PIN मिटाओ — अब password ही चलेगा
  if (acc.role === 'staff' && Staff()) {
    const n = Number(acc.staffId);
    await Staff().updateMany(Number.isFinite(n) ? { staffId: n } : { _id: acc.staffId }, { $set: { pin: '' } }).catch(() => {});
  }
  return { ...acc, ...set };
}
async function usernameTaken(u, uid) {
  if (u === (await owner()).username && uid !== OWNER_UID) return true;
  const a = await Account.findOne({ username: u }).lean();
  return !!a && a.uid !== uid;
}

// ── जुड़े फ़ोन (OTP सिर्फ़ इन्हीं पर) ───────────────────────────────────────────
const uaName = ua => {
  const s = String(ua || '');
  const os = /iPhone|iPad/.test(s) ? 'iPhone' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac/.test(s) ? 'Mac' : 'कंप्यूटर';
  const br = /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/.test(s) ? 'Samsung' : /Firefox/.test(s) ? 'Firefox' : /Chrome|CriOS/.test(s) ? 'Chrome' : /Safari/.test(s) ? 'Safari' : '';
  return [os, br].filter(Boolean).join(' · ');
};
/** win = {th, ou}: 🆕 इसी फ़ोन पर OTP अभी सही डाला — कब तक माना जाए, वह भी साथ लिखो */
async function trust(acc, { dev, endpoint, ua }, win) {
  if (!dev) return acc.devices || [];
  const k = sha(dev), ep = endpoint ? sha(endpoint) : '', list = acc.devices || [];
  const old = list.find(d => d.k === k);
  if (!win && old && (!ep || old.ep === ep) && Date.now() - (old.at || 0) < C.DAY) return list;      // बेवजह लिखना नहीं
  const keep = win || (old?.ou > Date.now() ? { th: old.th, ou: old.ou } : {});
  const devices = [{ k, ep: ep || old?.ep || '', ua: uaName(ua), at: Date.now(), ...keep }, ...list.filter(d => d.k !== k && !(ep && d.ep === ep))].slice(0, RULE.devices);
  await Account.updateOne({ uid: acc.uid }, { $set: { devices } });
  return devices;
}

// ── ⏳ 6 घंटे वाला नियम 🆕 ─────────────────────────────────────────────────────
/** किसका login कैसे: always = हर 6 घंटे में OTP · new = सिर्फ़ नए फ़ोन पर · off. (6 घंटे वाला नियम Render से बंद हो तो सब पहले जैसा) */
async function otpMode({ acc, staff }) {
  if (staff) return staffOtp(await owner());
  if (!C.otpHours()) return acc.otpNew ? 'new' : 'off';
  return ['new', 'off'].includes(acc.otpOwn) ? acc.otpOwn : 'always';
}
/** नई खिड़की. via: otp | otp-skipped (OTP जा ही न सका, या मालिक Render वाले password से आए) */
const newWin = via => (C.otpHours() ? { ou: Date.now() + Math.round(C.otpHours() * 60 * MIN), via } : null);
/** इस फ़ोन पर OTP की खिड़की अभी खुली है? tokens = फ़ोन के trustToken → {ou, via} | null (समय वही रहता है, बढ़ता नहीं) */
function openWin(acc, tokens, via = 'trusted') {
  if (!C.otpHours()) return null;
  const hs = [].concat(tokens || []).filter(t => typeof t === 'string' && t.length > 20 && t.length < 100).slice(0, 8).map(sha);
  const d = (acc.devices || []).find(x => x.th && x.ou > Date.now() && hs.some(h => C.safeEqual(h, x.th)));
  return d ? { ou: d.ou, via } : null;
}
/** अभी वाले token की खिड़की नए token में: न समय बढ़े, न OTP छूटे */
const sameWin = t => (t ? { ou: t.ou || 0, via: t.via || '', exp: t.exp, k: t.k } : null);
// 🆕 👆 इस फ़ोन पर फिंगरप्रिंट चालू है → 6 घंटे वाली सीमा नहीं, logout करने तक (मालिक का नियम, 31 दिसंबर 2026).
//    चाबी OTP वाले login से ही बनती है. हर बार उँगली से खोलने पर 30 दिन आगे बढ़ता है. token में चाबी की मोहर (k) रहती है:
//    चाबी हटी (फ़ोन खोया) या password बदला → वह login 1 मिनट के अंदर बेकार.
const kTag = id => sha(`pk:${id}`).slice(0, 16);
const pkWin = id => (C.otpHours() ? { ou: Date.now() + 30 * C.DAY - MIN, via: 'pk', k: kTag(id), days: 45 } : null);
const KEYS = new Map();                                      // uid → { at, s: Set(मोहरें) }: 1 मिनट याद, हर request पर database नहीं
async function keyLive(uid, k) {
  let m = KEYS.get(uid);
  if (!m || Date.now() - m.at > MIN) { try { m = { at: Date.now(), s: new Set((await keysOf(uid)).map(x => kTag(x.id))) }; } catch (e) { if (!m) throw e; } if (KEYS.size > 500) KEYS.clear(); KEYS.set(uid, m); }
  return m.s.has(k);
}
/** password / OTP से login हुआ और इस फ़ोन की चाबी पहले से है (ids = फ़ोन पर लिखी चाबियाँ) → वही logout तक वाला login */
async function pkHere(uid, ids) { const want = (Array.isArray(ids) ? ids : []).slice(0, 8).map(String), k = want.length ? (await keysOf(uid)).find(x => want.includes(x.id)) : null; return k ? pkWin(k.id) : null; }
/** जहाँ login पन्ने के बाहर सिर्फ़ password से पहचान होती है: खिड़की इसी फ़ोन पर खुली हो तभी */
async function winHere(who, via, dev) {
  await needKnownPhone(who, dev);
  if (await otpMode(who) !== 'always') return null;
  if (via === 'env') return newWin('otp-skipped');
  const d = (who.acc.devices || []).find(x => dev && x.k === sha(dev) && x.ou > Date.now());
  if (!d) throw fail(401, C.otpMsg(), { code: 'OTP_REQUIRED' });
  return { ou: d.ou, via: 'trusted' };
}
/** पन्ने के ताले वाली पहचान (मालिक का password स्टाफ़ के फ़ोन पर): 31 मिनट, इससे आगे का login नहीं बनता */
const TMP = { tmp: 1, days: 31 / 1440 };

// ── 👆 फिंगरप्रिंट की चाबियाँ 🆕 (जाँच utils/webauthn.js में) ────────────────────────
const MAX_KEYS = 5;
const keysOf = async uid => (await Account.findOne({ uid }).select('+passkeys').lean())?.passkeys || [];
const pkNote = (t, name) => ({ $each: [{ t, name, at: Date.now() }], $slice: -20 });
/** नई चाबी. वही चाबी दोबारा आए तो बदलो; 6वाँ फ़ोन आए तो सबसे पुराना हटे */
async function addKey(uid, key) {
  const list = [...(await keysOf(uid)).filter(k => k.id !== key.id), { ...key, at: Date.now(), last: Date.now() }].slice(-MAX_KEYS);
  await Account.updateOne({ uid }, { $set: { passkeys: list }, $push: { pkLog: pkNote('PASSKEY_ADDED', key.name) } }); KEYS.delete(uid);
  return list;
}
async function dropKey(uid, id) {
  const list = await keysOf(uid), gone = list.find(k => k.id === id);
  if (gone) await Account.updateOne({ uid }, { $set: { passkeys: list.filter(k => k !== gone) }, $push: { pkLog: pkNote('PASSKEY_REMOVED', gone.name) } }); KEYS.delete(uid);
  return list.filter(k => k !== gone);
}
const usedKey = (uid, { id, count }) => Account.updateOne({ uid, 'passkeys.id': id }, { $set: { 'passkeys.$.count': count, 'passkeys.$.last': Date.now() } });
const setChal = (uid, rec) => Account.updateOne({ uid }, { $set: { pkChal: rec } });
/** पहेली निकालो और उसी पल मिटाओ — एक ही जवाब दो बार नहीं चल सकता */
const takeChal = async (uid, h) => (await Account.findOneAndUpdate({ uid, 'pkChal.h': String(h) }, { $set: { pkChal: null } }, { new: false }).select('+pkChal').lean())?.pkChal || null;
const pkLogOf = async uid => ((await Account.findOne({ uid }).select('+pkLog').lean())?.pkLog || []).slice(-6).reverse();

/** login का जवाब — token (सहायक, SOP सब इसी से), और फ़ोन पर रखने लायक पहचान. win = OTP की खिड़की (न हो तो पहले जैसा 30 दिन) */
function sessionOf({ acc, staff }, extra = {}, win = null) {
  const user = staff
    ? { uid: acc.uid, name: staff.name, role: 'staff', position: staff.position || '', staffId: staff.staffId ?? String(staff._id) }
    : { uid: OWNER_UID, name: 'मालिक', role: 'admin', position: 'Owner', staffId: null };
  const tier = C.tierOf(user);
  return {
    token: C.signToken({ ...user, ...(win?.ou ? { ou: win.ou, via: win.via, ...(win.k ? { k: win.k } : {}) } : {}), ...(win?.tmp ? { tmp: 1 } : {}) }, win?.days || (win?.exp ? (win.exp - Date.now()) / C.DAY : 30)),
    ...(win?.ou ? { otpUntil: win.ou, via: win.via, now: Date.now(), ...(win.via === 'pk' ? { keep: true } : {}) } : { otpUntil: 0 }), otpHours: C.otpHours(), tier, name: user.name, allowed: C.ALLOWED[tier], username: acc.username,
    user: staff
      ? { id: acc.uid, email: staff.email || '', name: staff.name, role: 'staff', staffId: user.staffId, position: user.position, phone: staff.phone || '', username: acc.username }
      : { id: OWNER_UID, email: acc.email || 'admin@vphonda.com', name: 'Admin User', role: 'admin', staffId: null, username: acc.username },
    ...extra,
  };
}

// ── captcha ─────────────────────────────────────────────────────────────────
// अंक रेखाओं से बनते हैं (SVG में text नहीं). सर्वर कुछ याद नहीं रखता — उत्तर id में बंद है;
// सिर्फ़ इस्तेमाल हो चुके id याद रहते हैं ताकि एक captcha एक ही बार चले.
const GLYPH = {
  2: 'M1 4 Q2 0 5 0 Q9 0 9 4 Q9 7 1 15 L10 15', 3: 'M1 2 Q4 -1 7 1 Q10 5 4 7 Q11 8 8 13 Q5 17 1 13',
  4: 'M7 15 L7 0 L0 10 L10 10', 5: 'M9 0 L2 0 L1 7 Q8 4 9 10 Q9 16 1 14', 6: 'M8 0 Q1 4 1 10 Q1 15 5 15 Q9 15 9 11 Q9 7 5 7 Q2 7 1 10',
  7: 'M0 0 L10 0 L4 15', 8: 'M5 7 Q0 5 2 2 Q5 -2 8 2 Q10 5 5 7 Q-1 9 1 13 Q5 17 9 13 Q11 9 5 7', 9: 'M9 5 Q9 0 5 0 Q1 0 1 4 Q1 8 5 8 Q9 8 9 4 Q10 10 5 15',
};
const USED = new Map();
const capSig = (n, exp, a) => crypto.createHmac('sha256', C.secret()).update(`cap|${n}|${exp}|${a}`).digest('base64url');
function captcha() {
  const code = Array.from({ length: 5 }, () => '23456789'[crypto.randomInt(8)]).join('');
  const r = m => (crypto.randomInt(2001) / 1000 - 1) * m;
  const f = x => x.toFixed(1);
  const paths = [...code].map((ch, i) => {
    const a = r(0.3), s = 1.9 + r(0.25), ox = 18 + i * 30 + r(4), oy = 13 + r(4), sk = r(0.25);
    let n = 0, x = 0;
    const d = GLYPH[ch].replace(/-?\d+(\.\d+)?/g, v => {
      if (n++ % 2 === 0) { x = Number(v) + r(0.5); return '\u0000'; }
      const y = Number(v) + r(0.5), cx = (x - 5) * s + y * sk, cy = (y - 7.5) * s;
      return `${f(ox + 10 + cx * Math.cos(a) - cy * Math.sin(a))},${f(oy + 14 + cx * Math.sin(a) + cy * Math.cos(a))}`;
    }).replace(/\u0000\s/g, '');
    return `<path d="${d}" stroke-width="${f(3 + r(0.5))}"/>`;
  });
  for (let i = 0; i < 4; i++) paths.push(`<path d="M${f(4 + r(3))} ${f(28 + r(22))} Q${f(85 + r(40))} ${f(28 + r(40))} ${f(172 + r(4))} ${f(28 + r(22))}" stroke-width="1.3"/>`);
  for (let i = paths.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [paths[i], paths[j]] = [paths[j], paths[i]]; }   // क्रम छिपाओ
  const nonce = crypto.randomBytes(9).toString('base64url'), exp = Date.now() + 5 * MIN;
  return { id: `${nonce}.${exp}.${capSig(nonce, exp, code)}`,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 56" width="176" height="56"><rect width="176" height="56" fill="#f1f5f9"/><g fill="none" stroke="#334155" stroke-linecap="round" stroke-linejoin="round">${paths.join('')}</g></svg>` };
}
function captchaOk(id, answer) {
  const [n, exp, sig] = String(id || '').split('.'), now = Date.now();
  for (const [k, t] of USED) if (t < now) USED.delete(k);
  if (!n || !sig || !(Number(exp) > now) || USED.has(n)) return false;
  USED.set(n, Number(exp));
  return C.safeEqual(sig, capSig(n, exp, String(answer || '').replace(/\D/g, '')));
}

// ── OTP ─────────────────────────────────────────────────────────────────────
// 📧 Brevo — नाम थोड़ा अलग लिखा हो (EMAIL_FROM, या BREVO_API_KEY में एक अक्षर ज़्यादा) तो भी पहचान ले
const envVal = v => String(v || '').trim().replace(/^["'\s]+|["'\s]+$/g, '');
const brevoKey = () => {
  const k = envVal(process.env.BREVO_API_KEY), all = [k, ...Object.values(process.env)];
  for (const v of all) { const m = /xkeysib-[\w-]+/.exec(v || ''); if (m) return m[0]; }
  return /^xsmtpsib-/i.test(k) ? '' : k;
};
/** key नहीं मिली तो क्यों ('' = किसी ने डाली ही नहीं) */
const keyNote = () => {
  if (brevoKey()) return '';
  const E = Object.entries(process.env);
  if (E.some(([, v]) => /xsmtpsib-/i.test(v || ''))) return 'Render में Brevo की SMTP key (xsmtpsib-…) डली है। Brevo → SMTP & API → API Keys वाली key (xkeysib-…) चाहिए';
  return E.some(([k, v]) => /BREVO|SENDINBLUE/i.test(k) || /^brevo$/i.test(envVal(v))) ? 'Render में BREVO_API_KEY नहीं मिली — नाम ठीक यही लिखें' : '';
};
const mailIn = v => (/[^\s<>"',;]+@[^\s<>"',;]+\.[a-z]{2,}/i.exec(v || '') || [''])[0].toLowerCase();
const envFrom = () => {
  for (const k of ['OTP_FROM_EMAIL', 'EMAIL_FROM', 'BREVO_FROM_EMAIL', 'BREVO_SENDER_EMAIL', 'SENDER_EMAIL', 'FROM_EMAIL', 'MAIL_FROM']) { const m = mailIn(process.env[k]); if (m) return m; }
  const x = Object.entries(process.env).find(([k, v]) => /FROM|SENDER/i.test(k) && mailIn(v));
  return x ? mailIn(x[1]) : '';
};
let FROM = { key: '', at: 0, list: [] };                     // Brevo के verified पते — 6 घंटे याद
async function brevoSenders() {
  const key = brevoKey();
  if (FROM.key === key && FROM.list.length && Date.now() - FROM.at < 360 * MIN) return FROM.list;
  const { data } = await require('axios').get('https://api.brevo.com/v3/senders', { headers: { 'api-key': key }, timeout: 8000 });
  const list = (data?.senders || []).filter(s => s.active).map(s => mailIn(s.email)).filter(Boolean);
  if (list.length) FROM = { key, at: Date.now(), list };
  return list;
}
/** किस पते से भेजें. gmail जैसा पता Brevo में verified न हो तो Brevo "भेज दिया" कहकर भी नहीं भेजता — तब verified वाला लो */
async function mailFrom() {
  const env = envFrom();
  let list;
  try { list = await brevoSenders(); } catch (e) { if (env && e.response?.status !== 401) return env; throw e; }
  if (env && (list.includes(env) || !/@(gmail|yahoo|outlook|hotmail|rediffmail)\./.test(env))) return env;
  if (list.length) return list[0];
  throw Object.assign(new Error('no sender'), { why: 'Brevo में कोई verified भेजने वाला ईमेल नहीं है — Brevo → Senders → Add a sender से अपना ईमेल जोड़कर verify करें' });
}
let LAST = null;                                             // पिछली बार ईमेल नहीं गया तो {why, at}
/** मालिक के "मेरा login" में: ईमेल चालू है? किस पते से जाएगा, या क्यों नहीं जा रहा */
async function mailState() {
  if (!brevoKey()) return { ok: false, why: keyNote() };
  try { return { ok: true, from: await mailFrom(), last: LAST }; } catch (e) { return { ok: false, why: mailWhy(e) }; }
}
const senders = () => ({ email: !!brevoKey(), sms: !!process.env.FAST2SMS_API_KEY });
const maskMail = e => String(e).replace(/^(.{1,2})[^@]*(@.*)$/, '$1•••$2');
const maskPh = p => `••••••${String(p).slice(-4)}`;

async function pushDevices(acc, title, body, url = '/') {
  const eps = new Set((acc.devices || []).map(d => d.ep).filter(Boolean));
  const Sub = mongoose.models.PushSubscription;
  if (!eps.size || !Sub) return 0;
  const webpush = require('web-push');                       // VAPID server.js में set है
  const subs = (await Sub.find({}).lean()).filter(s => eps.has(sha(s.endpoint)));
  const payload = JSON.stringify({ title, body, url, tag: `vph-otp-${Date.now()}`, icon: '/icons/icon-192x192.png', badge: '/icons/icon-96x96.png' });
  const r = await Promise.allSettled(subs.map(s => webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 600, urgency: 'high', timeout: 10000 })));
  return r.filter(x => x.status === 'fulfilled').length;
}
/** 🆕 OTP के अलावा ज़रूरी सूचना का ईमेल (जैसे छुट्टी की मंज़ूरी). गया → true, न जा सका → false (कभी रुकता नहीं) */
async function sendMail(to, name, subject, lines) {
  const e = s => String(s ?? '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  if (!brevoKey() || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(to || '').trim())) return false;
  try {
    await require('axios').post('https://api.brevo.com/v3/smtp/email', {
      sender: { name: 'VP Honda', email: await mailFrom() }, to: [{ email: String(to).trim(), name: String(name || 'VP Honda') }], subject,
      htmlContent: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><p>नमस्ते ${e(name)},</p>${lines.map(l => `<p>${e(l)}</p>`).join('')}<p style="color:#666">VP Honda ऐप</p></div>`,
    }, { headers: { 'api-key': brevoKey() }, timeout: 12000 });
    return true;
  } catch (x) { console.error('[mail]', x.response?.status || '', mailWhy(x)); return false; }
}
/** 🆕 📨 ग्राहक को पूरा बना हुआ ईमेल (utils/msgEngine.js). न जाए तो error: why = हिंदी में वजह, stop = सबके लिए बंद, temp = फिर कोशिश हो सकती है */
async function sendCustom({ to, name, subject, html, text, headers, attachment, timeout = 12000 }) {
  if (!brevoKey()) throw Object.assign(new Error('no key'), { why: keyNote() || 'Render में BREVO_API_KEY नहीं है', stop: true });
  try { await require('axios').post('https://api.brevo.com/v3/smtp/email', { sender: { name: 'V P HONDA', email: await mailFrom() }, to: [{ email: to, ...(name ? { name } : {}) }], subject, htmlContent: html, textContent: text, ...(headers ? { headers } : {}), ...(attachment ? { attachment } : {}) }, { headers: { 'api-key': brevoKey() }, timeout }); }
  catch (x) { const why = mailWhy(x).replace(' — Staff पन्ने पर ठीक करें', ''), s = x.response?.status; throw Object.assign(new Error(why), { why, stop: /सीमा पूरी|KEY ग़लत|IP रोका|चालू नहीं|verified/.test(why), temp: !s || s >= 500 }); }
}
/** मालिक को सूचना किस ईमेल पर: "मेरा login" में लिखा, वरना भेजने वाला पता ही */
async function ownerMail() { try { return (await owner()).email || (brevoKey() ? await mailFrom() : ''); } catch { return ''; } }
async function sendEmail(to, name, code) {
  const { data } = await require('axios').post('https://api.brevo.com/v3/smtp/email', {
    sender: { name: 'VP Honda', email: await mailFrom() }, to: [{ email: to, name }],
    subject: `VP Honda OTP: ${code}`,
    htmlContent: `<p>नमस्ते ${String(name).replace(/[<>&]/g, '')},</p><p>आपका OTP है:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>यह 10 मिनट चलेगा। किसी को न बताएँ। आपने नहीं माँगा तो इसे छोड़ दें।</p>`,
  }, { headers: { 'api-key': brevoKey() }, timeout: 12000 });
  return !!data;
}
/** Brevo ने मना किया तो असली वजह, हिंदी में — सिर्फ़ मालिक को दिखती है */
const mailWhy = e => {
  if (e.why) return e.why;
  const s = e.response?.status, m = String(e.response?.data?.message || e.message || '');
  if (/IP address/i.test(m)) return 'Brevo ने Render का IP रोका — Brevo → Security → Authorised IPs में "Deactivate for API keys" दबाएँ';
  if (s === 401) return 'BREVO_API_KEY ग़लत है या बंद हो चुकी है';
  if (/not.{0,12}activated/i.test(m)) return 'Brevo खाते में ईमेल भेजना अभी चालू नहीं हुआ — Brevo support से transactional email चालू कराएँ';
  if (/sender/i.test(m)) return 'भेजने वाला ईमेल (EMAIL_FROM) Brevo में verified sender नहीं है';
  if (/email.{0,20}not valid|invalid.{0,12}email/i.test(m)) return 'पाने वाले का ईमेल पता सही नहीं लिखा — Staff पन्ने पर ठीक करें';
  if (s === 402 || s === 429 || /limit|quota|credit/i.test(m)) return 'Brevo की आज की सीमा पूरी हो गई';
  return s ? `Brevo का जवाब ${s}: ${m.slice(0, 90)}` : 'Brevo तक पहुँचे नहीं — थोड़ी देर बाद';
};
/** 🆕 रास्ता (DLT / Quick) और न जाने की वजह: utils/otpSms.js */
const sendSms = async (to, code, mins = 10) => (await require('./otpSms').send(to, code, mins)).ok;
// 🆕 जो OTP मालिक के पास गया (ईमेल नहीं जा पाया) वह ऐप खोलने पर भी दिखे. सिर्फ़ memory में, 10 मिनट — database में खुला OTP नहीं
const PEND = new Map();                                      // uid → { name, code, exp, purpose, why, own, boss, test }
const PURPOSE = { login: 'login', reset: 'नया password बनाने', change: 'password बदलने' };
/** मालिक: स्टाफ़ के + अपने · स्टाफ़: सिर्फ़ वह, जो इसी के जुड़े फ़ोन पर भेजा गया */
function pendingOtps({ acc }) {
  const now = Date.now(), out = [];
  for (const [uid, p] of PEND) {
    if (p.exp <= now) { PEND.delete(uid); continue; }
    if (uid === acc.uid ? p.own : acc.role === 'admin' && p.boss) out.push({ name: uid === acc.uid ? '' : p.name, code: p.code, left: Math.round((p.exp - now) / 1000), purpose: PURPOSE[p.purpose] || 'login', why: p.why, test: !!p.test });
  }
  return out.sort((a, b) => b.left - a.left);
}
/**
 * OTP भेजो → जहाँ-जहाँ सच में गया [{type, to}]
 * स्टाफ़: ईमेल पर. ईमेल न जाए (या तीसरी बार माँगे: ask) तभी मालिक की ऐप और जुड़े फ़ोन पर.
 */
async function deliver({ acc, staff }, code, { again = false, ask = false, test = false, purpose = 'login' } = {}) {
  const on = senders(), to = [], name = staff?.name || 'मालिक', ph = ph10(staff?.phone || acc.phone);
  let mail = String(staff?.email || acc.email || '').trim(); to.why = '';
  const safe = p => p.catch(e => { console.error('[otp]', e.response?.status || '', e.message); return 0; });
  const email = async () => {
    if (!on.email) { to.why = keyNote(); return 0; }
    try {
      if (!mail && test && !staff) mail = await mailFrom();    // जाँच: अपना ईमेल न लिखा हो तो भेजने वाले पते पर ही भेजकर देख लो
      if (!mail) { if (staff) to.why = 'Staff पन्ने पर इनका ईमेल नहीं भरा है'; return 0; }
      await sendEmail(mail, name, code); LAST = null; return 1;
    } catch (e) { to.why = mailWhy(e); LAST = { why: to.why, at: Date.now() }; console.error('[otp] email', e.response?.status || '', to.why); return 0; }
  };
  const ring = () => safe(pushDevices(acc, `🔐 OTP: ${code}`, `VP Honda ${PURPOSE[purpose]} का OTP — 10 मिनट चलेगा। किसी को न बताएँ।`, '/dashboard?otp=1'));
  let own = 0, em = 0;
  if (staff) { em = await email(); if (!em || ask) own = await ring(); }
  else [own, em] = await Promise.all([ring(), email()]);
  const boss = !!staff && !test && (!em || ask);
  if (own || boss) PEND.set(acc.uid, { name, code, exp: Date.now() + RULE.otpLife, purpose, why: to.why, own: !!own, boss, test }); else PEND.delete(acc.uid);
  if (boss) await safe(owner().then(o => pushDevices(o, `🔐 ${staff.name} का OTP: ${code}`, `${PURPOSE[purpose]} के लिए माँगा है। ${to.why ? `ईमेल नहीं गया: ${to.why}। ` : ''}पक्का करें कि वही हैं, फिर बताएँ।`, '/dashboard?otp=1')));
  if (own) to.push({ type: 'push', to: 'आपका जुड़ा हुआ फ़ोन (notification)' });
  if (em) to.push({ type: 'email', to: `ईमेल ${maskMail(mail)}` });
  if (boss) to.push({ type: 'owner', to: 'मालिक की ऐप पर — उनसे OTP पूछ लें' });
  // SMS के पैसे लगते हैं — मुफ़्त रास्ता न चले, या "दोबारा भेजें" दबाया हो तभी
  if (on.sms && ph && ((!own && !em) || again) && await safe(sendSms(ph, code))) to.push({ type: 'sms', to: `SMS ${maskPh(ph)}` });
  return to;
}
/** 🆕 🔓 किस कर्मचारी के login पर ताला है: 5 ग़लत password, या एक घंटे में 6 बार OTP */
async function lockedStaff() {
  const now = Date.now();
  return (await staffAccounts()).map(({ acc, staff }) => { const a = (acc.lockUntil || 0) - now, b = C.rateLeft(`otp:${acc.uid}`, 6, 60 * MIN); return { uid: acc.uid, name: staff.name, p: ph10(staff.phone) || '', left: Math.max(a, b, 0), why: a > 0 ? '5 बार ग़लत password' : 'बहुत बार OTP माँगा' }; }).filter(x => x.left > 0);
}
/** मालिक ने हटाया. password वही रहता है */
async function unlockStaff(uid) {
  const who = await byUid(uid); if (!who?.staff) throw fail(404, 'यह कर्मचारी चालू सूची में नहीं है।');
  await Account.updateOne({ uid: who.acc.uid }, { $set: { fails: 0, lockUntil: 0 } }); C.rateDrop(`otp:${who.acc.uid}`); C.rateDrop(`warn:${who.acc.uid}`); return who.staff.name;
}
async function warnOwner(acc, staff) {
  if (!C.rateOk(`warn:${acc.uid}`, 1, 60 * MIN)) return;
  await pushDevices(await owner(), '⚠️ 5 बार ग़लत password', `${staff ? staff.name : 'मालिक'} के खाते में किसी ने 5 बार ग़लत password डाला। 15 मिनट का ताला लगा दिया है।${staff ? ' वही हों तो यहाँ से हटा सकते हैं।' : ''}`, staff ? '/staff-management' : '/');
}

const otpSig = (rid, code) => crypto.createHmac('sha256', C.secret()).update(`otp|${rid}|${code}`).digest('base64url');
const newCode = () => String(crypto.randomInt(100000, 1000000));

const NO_WAY = who => (who.staff
  ? 'OTP भेजने का कोई रास्ता नहीं जुड़ा। मालिक से कहें — Staff पन्ना → आपके नाम पर 🔑 → नया password बन जाएगा।'
  : 'OTP भेजने का कोई रास्ता नहीं जुड़ा। Render → Environment में ASSISTANT_OWNER_PASSWORD बदल दें — 1 मिनट बाद वही आपका password होगा।');

/** स्टाफ़ के login पर OTP कब: always = हर बार password डालने पर · new = सिर्फ़ नए फ़ोन पर · off */
const staffOtp = own => {
  const on = senders();
  if (!on.email && !on.sms) return own.otpNew ? 'new' : 'off';            // भेजने का पक्का रास्ता नहीं → किसी को बाहर मत करो
  const w = /^w:/.test(own.otpStaff || ''), v = String(own.otpStaff || '').replace('w:', '');
  return ['always', 'new', 'off'].includes(v) && (w || !C.otpHours()) ? v : 'always';      // 🆕 6 घंटे वाला नियम आने से पहले चुना हुआ अब नहीं माना जाता — सब पर यही नियम, जब तक मालिक दोबारा न चुनें
};
/** login के अलावा जहाँ सिर्फ़ password से पहचान होती है — वहाँ से OTP न छूटे: वह फ़ोन पहले OTP वाले login से जुड़ा हो */
async function needKnownPhone(who, dev) {
  if (!who.staff || staffOtp(await owner()) === 'off' || isTrusted(who.acc, dev)) return;
  throw fail(403, `इस फ़ोन पर ${who.staff.name} ने अभी login नहीं किया है। पहले logout करके अपने username से एक बार login करें — OTP आएगा।`);
}

/** purpose: 'reset' (पासवर्ड भूल गए) | 'login' | 'change' (password बदलना) */
async function startOtp(who, purpose) {
  const { acc } = who, now = Date.now();
  if (acc.otp?.sentAt && now - acc.otp.sentAt < RULE.otpGap && acc.otp.exp > now) throw fail(429, 'OTP अभी-अभी भेजा है — 1 मिनट बाद दोबारा माँगें।');
  if (!C.rateOk(`otp:${acc.uid}`, 6, 60 * MIN)) throw fail(429, 'बहुत बार OTP माँगा गया — 1 घंटे बाद करें।');
  const rid = crypto.randomBytes(18).toString('base64url'), code = newCode();
  await Account.updateOne({ uid: acc.uid }, { $set: { otp: { rid, h: otpSig(rid, code), exp: now + RULE.otpLife, tries: 0, sends: 1, sentAt: now, purpose } } });
  const sent = await deliver(who, code, { purpose });
  if (!sent.length) {
    await Account.updateOne({ uid: acc.uid }, { $set: { otp: null } });
    throw fail(409, NO_WAY(who), { noChannel: true });
  }
  return { rid, sent: sent.map(x => x.to) };
}
async function byRid(rid, purposes) {
  const acc = rid ? await Account.findOne({ 'otp.rid': String(rid) }).lean() : null;
  if (!acc || !purposes.includes(acc.otp.purpose) || acc.otp.exp < Date.now()) throw fail(410, 'OTP का समय निकल गया — फिर से माँगें।', { expired: true });
  const who = await byUid(acc.uid);
  if (!who) throw fail(403, 'यह खाता बंद है — मालिक से बात करें।');
  return who;
}
async function resendOtp(rid) {
  const who = await byRid(rid, ['reset', 'login', 'change']), o = who.acc.otp, now = Date.now();
  if (now - o.sentAt < RULE.otpGap) throw fail(429, `${Math.ceil((RULE.otpGap - (now - o.sentAt)) / 1000)} सेकंड बाद दोबारा भेजें।`);
  if (o.sends >= 4) throw fail(429, 'बहुत बार भेजा गया — थोड़ी देर बाद शुरू से करें।');
  const code = newCode();
  await Account.updateOne({ uid: who.acc.uid }, { $set: { otp: { ...o, h: otpSig(rid, code), exp: now + RULE.otpLife, tries: 0, sends: o.sends + 1, sentAt: now } } });
  const sent = await deliver(who, code, { again: true, ask: o.sends >= 2, purpose: o.purpose });
  if (!sent.length) throw fail(409, NO_WAY(who), { noChannel: true });
  return { sent: sent.map(x => x.to) };
}
/** सही OTP → who (एक बार ही चलता है) */
async function useOtp(rid, code, { dev, purposes = ['reset', 'login'] } = {}) {
  const who = await byRid(rid, purposes), { uid } = who.acc;
  const a = await Account.findOneAndUpdate({ uid, 'otp.rid': String(rid) }, { $inc: { 'otp.tries': 1 } }, { new: true }).lean();
  const tries = a?.otp?.tries || 99;
  if (tries > RULE.otpTries) { await Account.updateOne({ uid }, { $set: { otp: null } }); throw fail(410, '5 बार ग़लत OTP — फिर से माँगें।', { expired: true }); }
  if (!C.safeEqual(a.otp.h, otpSig(rid, String(code || '').replace(/\D/g, '')))) throw fail(403, `❌ OTP ग़लत है। ${RULE.otpTries - tries} कोशिश बाक़ी।`);
  const purpose = a.otp.purpose;
  PEND.delete(uid);
  let ticket = '';
  if (purpose === 'reset') {                                  // नया password बनाने की पर्ची — 10 मिनट, एक बार
    ticket = crypto.randomBytes(24).toString('base64url');
    await Account.updateOne({ uid }, { $set: { otp: { rid: sha(ticket), purpose: 'ticket', exp: Date.now() + RULE.otpLife, sentAt: 0 } } });
  } else {
    const ok = { otp: null, otpOkAt: Date.now(), otpOkDev: dev ? sha(dev) : '' };
    await Account.updateOne({ uid }, { $set: ok }); Object.assign(who.acc, ok);
  }
  return { who, purpose, ticket };
}
/** इसी फ़ोन पर अभी (15 मिनट) OTP सही डाला जा चुका? */
const otpFresh = (acc, dev) => !!dev && Date.now() - (acc.otpOkAt || 0) < 15 * MIN && acc.otpOkDev === sha(dev);
const useTicket = ticket => byRid(ticket ? sha(ticket) : '', ['ticket']);

/** server शुरू होते ही: जिन खातों ने "सब फ़ोन logout" किया, उनके पुराने token बंद */
async function loadRevoked() {
  try { for (const a of await Account.find({ minIat: { $gt: 0 } }).lean()) C.revoke(a.uid, a.minIat); }
  catch (e) { console.error('[auth] revoke सूची:', e.message); }
}
if (mongoose.connection?.once) mongoose.connection.once('open', loadRevoked);

module.exports = {
  Account, OWNER_UID, RULE, fail, sha, ph10, envPw, sidOf, hashPw, checkPw, weakPw, badUsername, normId, freeName, latin,
  owner, ownerReady, envChanged, staffAccounts, lookup, byStaffId, byUid, verify, setPassword, usernameTaken, isTrusted, trust, uaName, sessionOf,
  staffOtp, needKnownPhone, otpFresh, otpMode, newWin, openWin, sameWin, pkWin, pkHere, keyLive, kTag, winHere, TMP, notLocked, strike, keysOf, addKey, dropKey, usedKey, setChal, takeChal, pkLogOf, MAX_KEYS, maskMail, captcha, captchaOk, senders, sendSms, pushDevices, lockedStaff, unlockStaff, mailState, sendMail, sendCustom, ownerMail, pendingOtps, startOtp, resendOtp, useOtp, useTicket, deliver, newCode, loadRevoked,
};
