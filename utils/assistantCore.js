// ════════════════════════════════════════════════════════════════════════════
// utils/assistantCore.js — 🆕 "कुछ भी मदद" सहायक के शुद्ध (pure) नियम
// ════════════════════════════════════════════════════════════════════════════
// इसमें कोई DB या express नहीं — सिर्फ़ नियम, ताकि अलग से जाँचे जा सकें:
//   • token बनाना / जाँचना (Node का अपना crypto — कोई नया पैकेज नहीं)
//   • भूमिका → tier → कौन सी रिपोर्ट दिखे
//   • IST में दिन/हफ़्ता/महीने की सीमाएँ (सर्वर UTC में चलता है)
//   • नाम-मिलान: देवनागरी → Latin → व्यंजन-ढाँचा ("कामता" = "KAMTA" = kmt)
//   • सर्विस / बीमा / RTO की तारीख़ें (ऐप के reminderEngine वाले ही नियम)
//   • छोटा in-memory cache और rate-limit
// routes/assistant.js इन्हीं को इस्तेमाल करता है.
// ════════════════════════════════════════════════════════════════════════════
const crypto = require('crypto');

const DAY = 86400000;
const IST = 330 * 60000;                       // +05:30

// ════════════════════════════════════════════════════════════════════════════
// 1) Token — "payload.signature" (HMAC-SHA256)
//    secret: Render env ASSISTANT_SECRET; न हो तो MONGODB_URI से बना (वह भी
//    गुप्त है). code में कोई key नहीं.
// ════════════════════════════════════════════════════════════════════════════
function secret() {
  return process.env.ASSISTANT_SECRET
    || crypto.createHash('sha256').update('vp-assistant:' + (process.env.MONGODB_URI || process.env.MONGO_URI || '')).digest('hex');
}
const b64 = (s) => Buffer.from(s).toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url').toString('utf8');

function signToken(payload, days = 30) {
  const body = b64(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + days * DAY }));
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

// 🆕 password बदला / "सब फ़ोन logout" → उस खाते के इससे पुराने token बंद (utils/accounts.js भरता है)
const REVOKED = new Map();
const revoke = (uid, ts) => REVOKED.set(String(uid), Number(ts) || 0);

// 🆕 ⏳ OTP की खिड़की: token में ou = OTP कब तक माना जाए (utils/accounts.js डालता है). बीत गया → token बेकार, दोबारा password + OTP.
//    जिन पुराने token में ou नहीं है वे पहले की तरह चलते हैं. raw = सिर्फ़ यह देखने के लिए कि token किसका था.
//    Render → LOGIN_OTP_TRUST_HOURS: कितने घंटे (न लिखें तो 6; 0 = यह नियम बंद, सब पहले जैसा)
const otpHours = () => { const v = String(process.env.LOGIN_OTP_TRUST_HOURS ?? '').trim(), n = Number(v); return v && n >= 0 ? Math.min(168, n) : 6; };
const otpMsg = () => `सुरक्षा के लिए दोबारा OTP से लॉगिन करें — पिछले OTP का समय${otpHours() ? ` (${otpHours()} घंटे)` : ''} पूरा हो गया`;
const otpOver = token => { const p = verifyToken(token, true); return !!p?.ou && p.ou <= Date.now(); };

function verifyToken(token, raw = false) {
  if (!token || typeof token !== 'string' || token.length > 2000) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(unb64(body));
    if (!p || !p.exp || p.exp < Date.now()) return null;
    if ((p.iat || p.exp - 30 * DAY) < (REVOKED.get(String(p.uid)) || 0)) return null;
    if (!raw && p.ou && p.ou <= Date.now()) return null;
    return p;
  } catch { return null; }
}

/** दो string बराबर? (timing-safe, लंबाई छिपाकर) */
function safeEqual(x, y) {
  const a = crypto.createHash('sha256').update(String(x ?? '')).digest();
  const b = crypto.createHash('sha256').update(String(y ?? '')).digest();
  return crypto.timingSafeEqual(a, b);
}

// ════════════════════════════════════════════════════════════════════════════
// 2) भूमिका → tier → अनुमति (एक ही जगह)
//    ऐप में भूमिकाएँ: admin और staff. staff का position (Mechanic, Helper,
//    Sales Executive, Manager, Receptionist, Accountant …) tier तय करता है.
// ════════════════════════════════════════════════════════════════════════════
function tierOf(user) {
  if (!user) return 'viewer';
  if (user.role === 'admin') return 'owner';
  const p = String(user.position || '').toLowerCase();
  if (/manager|मैनेजर|प्रबंधक/.test(p)) return 'manager';
  if (/mechanic|helper|technician|service|washer|मैकेनिक|हेल्पर/.test(p)) return 'service';
  if (user.role === 'staff') return 'staff';
  return 'viewer';
}

const ALL_TYPES = ['summary', 'sales', 'stock', 'jobcard', 'servicedue', 'pending', 'payments', 'insurance',
  'rto', 'enquiry', 'docs', 'staff', 'salary', 'profit', 'reminders', 'customers', 'parts', 'bills', 'sop', 'leave', 'birthday', 'expense', 'surana', 'ew', 'price', 'quote', 'pickup', 'oldbike', 'area', 'msgs', 'space'];      // expense = सिर्फ़ मालिक

/** हर tier को कौन सी रिपोर्ट. salary: owner = सबकी, बाक़ी = सिर्फ़ अपनी */
const ALLOWED = {
  owner:   ALL_TYPES,
  manager: ['summary', 'sales', 'stock', 'jobcard', 'servicedue', 'pending', 'payments', 'insurance', 'rto',
            'enquiry', 'docs', 'staff', 'salary', 'reminders', 'customers', 'parts', 'bills', 'sop', 'leave', 'birthday', 'ew', 'price', 'quote', 'pickup', 'oldbike', 'area', 'msgs'],
  staff:   ['summary', 'sales', 'stock', 'servicedue', 'pending', 'payments', 'insurance', 'rto', 'enquiry',
            'docs', 'salary', 'reminders', 'customers', 'parts', 'sop', 'leave', 'birthday', 'ew', 'price', 'quote', 'pickup', 'oldbike', 'area'],
  service: ['summary', 'stock', 'jobcard', 'servicedue', 'salary', 'reminders', 'parts', 'sop', 'leave', 'price', 'pickup'],
  viewer:  ['summary'],
};

/** एक ग्राहक के कार्ड में कौन से हिस्से दिखें */
const CARD_PARTS = {
  owner:   ['vehicle', 'info', 'phone', 'due', 'payment', 'service', 'insurance', 'rto', 'docs', 'photo', 'signature'],
  manager: ['vehicle', 'info', 'phone', 'due', 'payment', 'service', 'insurance', 'rto', 'docs', 'photo', 'signature'],
  staff:   ['vehicle', 'info', 'phone', 'due', 'payment', 'service', 'insurance', 'rto', 'docs', 'photo', 'signature'],
  service: ['vehicle', 'phone', 'service'],
  viewer:  [],
};

/** summary में हर tile — कौन सी रिपोर्ट से */
const TIER_LABEL = { owner: 'मालिक', manager: 'मैनेजर', staff: 'स्टाफ़', service: 'सर्विस', viewer: 'देखने वाला' };

// ════════════════════════════════════════════════════════════════════════════
// 3) IST तारीख़ें
// ════════════════════════════════════════════════════════════════════════════
/** किसी पल का IST दिन (आधी रात) — UTC ms में */
function istDay(ms = Date.now()) {
  const d = new Date(ms + IST);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST;
}
function istParts(ms = Date.now()) {
  const d = new Date(ms + IST);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
function istMonthStart(y, m) { return Date.UTC(y, m - 1, 1) - IST; }
/** "2026-12-21" (IST के हिसाब से) */
function isoDay(ms) {
  const d = new Date(ms + IST);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** जिन रिपोर्टों में "कल/हफ़्ता" आगे की ओर गिना जाता है */
const FORWARD = new Set(['servicedue', 'insurance', 'pending', 'reminders', 'rto']);

/**
 * range → { from, to, label } (UTC ms, to = exclusive). all → from/to null.
 * आगे वाली रिपोर्ट में "week" = आज से 7 दिन, पीछे वाली में = पिछले 7 दिन.
 */
const HI_MON = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
function rangeBounds(range, type, now = Date.now()) {
  const d0 = istDay(now);
  const { y, m } = istParts(now);
  const fwd = FORWARD.has(type);
  // 🆕 Dashboard से: एक दिन "2026-12-05", एक महीना "2026-11", एक साल "2025" या 'year' (यह साल)
  const q = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(range === 'year' ? String(y) : String(range || ''));
  if (q && (!q[2] || (+q[2] >= 1 && +q[2] <= 12))) {
    const Y = +q[1], M = +q[2];
    if (q[3]) { const a = Date.UTC(Y, M - 1, +q[3]) - IST; return { from: a, to: a + DAY, label: fmtD(a) }; }
    if (q[2]) return { from: istMonthStart(Y, M), to: istMonthStart(M === 12 ? Y + 1 : Y, M === 12 ? 1 : M + 1), label: `${HI_MON[M - 1]} ${Y} में` };
    return { from: istMonthStart(Y, 1), to: istMonthStart(Y + 1, 1), label: Y === y ? 'इस साल' : `साल ${Y} में` };
  }
  switch (range) {
    case 'today':     return { from: d0, to: d0 + DAY, label: 'आज' };
    case 'yesterday': return { from: d0 - DAY, to: d0, label: 'कल (बीता)' };
    case 'tomorrow':  return { from: d0 + DAY, to: d0 + 2 * DAY, label: 'कल (आने वाला)' };
    case 'week':      return fwd ? { from: d0, to: d0 + 7 * DAY, label: 'अगले 7 दिन' }
                                 : { from: d0 - 6 * DAY, to: d0 + DAY, label: 'इस हफ़्ते (7 दिन)' };
    case 'nextweek':  return { from: d0, to: d0 + 8 * DAY, label: 'अगले हफ़्ते' };
    case 'lastweek':  return { from: d0 - 7 * DAY, to: d0, label: 'पिछले हफ़्ते' };
    case 'month':     return { from: istMonthStart(y, m), to: istMonthStart(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1), label: 'इस महीने' };
    case 'lastmonth': return { from: istMonthStart(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1), to: istMonthStart(y, m), label: 'पिछले महीने' };
    default:          return { from: null, to: null, label: 'अब तक' };
  }
}
const inRange = (ms, b) => ms !== null && (b.from === null || ms >= b.from) && (b.to === null || ms < b.to);

/**
 * तारीख़ पढ़ो — Date, "YYYY-MM-DD", "YYYY-MM-DDTHH…", "DD/MM/YYYY", "DD-MM-YYYY", "DD.MM.YY".
 * लौटाता है उस दिन की IST आधी रात (UTC ms) या null.
 */
function parseD(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return isNaN(v) ? null : istDay(v.getTime());
  if (typeof v === 'number') return istDay(v);
  const s = String(v).trim();
  let mm = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mm) return Date.UTC(+mm[1], +mm[2] - 1, +mm[3]) - IST;
  mm = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (mm) {
    let yr = +mm[3]; if (yr < 100) yr += 2000;
    return Date.UTC(yr, +mm[2] - 1, +mm[1]) - IST;
  }
  const t = Date.parse(s);
  return isNaN(t) ? null : istDay(t);
}
const daysFrom = (ms, now = Date.now()) => (ms === null ? null : Math.round((ms - istDay(now)) / DAY));
function fmtD(ms) {
  if (ms === null || ms === undefined) return '—';
  const d = new Date(ms + IST);
  const M = ['जन', 'फ़र', 'मार्च', 'अप्रै', 'मई', 'जून', 'जुला', 'अग', 'सित', 'अक्टू', 'नव', 'दिस'];
  return `${d.getUTCDate()} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
function dueText(dr) {
  if (dr === null) return '';
  if (dr === 0) return 'आज';
  if (dr === 1) return 'कल';
  if (dr === -1) return 'कल निकल गया';
  return dr > 0 ? `${dr} दिन बाद` : `${-dr} दिन पहले निकल गया`;
}

// ════════════════════════════════════════════════════════════════════════════
// 4) मोबाइल / पैसा
// ════════════════════════════════════════════════════════════════════════════
const phone10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
function maskPhone(p) {
  const d = phone10(p);
  if (d.length < 6) return d ? 'XXXX' : '';
  return d.slice(0, 2) + 'X'.repeat(d.length - 5) + d.slice(-3);
}
const rs = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const last = (s, n = 5) => { const t = String(s || '').trim(); return t ? (t.length > n ? '…' + t.slice(-n) : t) : ''; };
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ════════════════════════════════════════════════════════════════════════════
// 5) नाम-मिलान — देवनागरी → Latin → व्यंजन-ढाँचा
// ════════════════════════════════════════════════════════════════════════════
const DEV = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ं': 'n', 'ँ': 'n', 'ः': '', '्': '', 'ॅ': 'e', 'ॉ': 'o',
};
/** नुक़्ता वाले अक्षर: ड़ → r, ढ़ → rh, ज़ → z (→ j), फ़ → f */
function translit(s) {
  const t = String(s || '').normalize('NFC')
    .replace(/ड़/g, 'r').replace(/ढ़/g, 'rh').replace(/ज़/g, 'z').replace(/फ़/g, 'f')
    .replace(/क़/g, 'k').replace(/ख़/g, 'kh').replace(/ग़/g, 'g')
    .replace(/\u093C/g, '');
  let out = '';
  for (const ch of t) out += (DEV[ch] !== undefined ? DEV[ch] : ch);
  return out.toLowerCase();
}

/** एक शब्द का व्यंजन-ढाँचा: kamta → kmt, prasad → prsd, sharma → srm */
function skelWord(w) {
  let s = translit(w).replace(/[^a-z]/g, '');
  if (!s) return '';
  s = s.replace(/sh/g, 's').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k')
       .replace(/x/g, 'ks').replace(/ck/g, 'k');
  s = s.replace(/([bcdgjkptr])h/g, '$1');                   // महाप्राण h हटाओ (शुरू का h रहे)
  s = s[0] + s.slice(1).replace(/[aeiouy]/g, '');           // पहला अक्षर स्वर हो तो रहे (अमित → amt)
  s = s.replace(/(.)\1+/g, '$1');                           // दोहरे एक
  return s;
}
const NAME_NOISE = new Set(['mr', 'mrs', 'ms', 'shri', 'sri', 'smt', 'kumari', 'ji', 'श्री', 'श्रीमती', 'कुमारी', 'जी', 's/o', 'w/o', 'd/o']);
function skel(name) {
  return String(name || '').toLowerCase().replace(/^\d+\s*/, '').split(/[\s.,/()-]+/)
    .filter(w => w && !NAME_NOISE.has(w)).map(skelWord).filter(Boolean);
}

/** दो ढाँचे-शब्द मिलते हैं? बराबर, या पूछा शब्द prefix, या (दोनों ≥3) एक अक्षर का फ़र्क़ */
function wordMatch(q, c) {
  if (!q || !c) return false;
  if (q === c) return true;
  if (q.length >= 2 && c.startsWith(q)) return true;
  if (q.length >= 3 && c.length >= 3 && Math.abs(q.length - c.length) <= 1) return lev1(q, c);
  return false;
}
function lev1(a, b) {                                       // edit distance ≤ 1?
  if (a.length === b.length) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++d > 1) return false; return true; }
  if (a.length > b.length) [a, b] = [b, a];
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; } else { if (++d > 1) return false; j++; } }
  return true;
}
/**
 * पूछा नाम उम्मीदवार से मिलता है? → score 0..1 (0 = नहीं).
 * 1–2 शब्द: सब मिलें. 3+ शब्द: कम से कम 60%.
 */
function nameScore(query, candidate) {
  const q = skel(query), c = skel(candidate);
  if (!q.length || !c.length) return 0;
  const used = new Set();
  let hit = 0, exact = 0;
  for (const w of q) {
    const i = c.findIndex((x, k) => !used.has(k) && wordMatch(w, x));
    if (i >= 0) { used.add(i); hit++; if (c[i] === w) exact++; }
  }
  const need = q.length >= 3 ? Math.ceil(q.length * 0.6) : q.length;
  if (hit < need) return 0;
  return (hit + exact * 0.5) / (q.length * 1.5) * (c[0] === q[0] ? 1 : 0.9);
}

/** नाम के पहले अक्षर से anchored regex (देवनागरी + Latin दोनों) — Mongo में उम्मीदवार छाँटने को */
const LATIN_TO_DEV = {};
for (const [d, l] of Object.entries(DEV)) {
  if (!l || /[ािीुूृेैोौंँः्ॅॉ]/.test(d)) continue;
  const k = l[0];
  (LATIN_TO_DEV[k] = LATIN_TO_DEV[k] || []).push(d);
}
Object.assign(LATIN_TO_DEV, {
  f: ['फ', 'फ़'], z: ['ज', 'ज़'], w: ['व'], v: ['व'], q: ['क'], x: ['क्', 'ए'],
  c: ['क', 'च', 'स'], y: ['य'], s: ['स', 'श', 'ष'],
});
function firstLetterRegex(name) {
  const w = String(name || '').trim().replace(/^\d+\s*/, '').split(/\s+/).find(x => !NAME_NOISE.has(x.toLowerCase()));
  if (!w) return null;
  const ch = w[0];
  const opts = new Set([escRe(ch)]);
  if (/[\u0900-\u097F]/.test(ch)) {
    const l = translit(w)[0];
    if (l) { opts.add(l); opts.add(l.toUpperCase()); }
    if (l === 'v') { opts.add('w'); opts.add('W'); }
    if (l === 'j') { opts.add('z'); opts.add('Z'); }
    if (l === 'k') { opts.add('c'); opts.add('C'); opts.add('q'); opts.add('Q'); }
    if (l === 's') { opts.add('c'); opts.add('C'); }
    if (l === 'p') { opts.add('f'); opts.add('F'); }   // फ → f
  } else {
    const l = ch.toLowerCase();
    opts.add(l); opts.add(l.toUpperCase());
    (LATIN_TO_DEV[l] || []).forEach(d => opts.add(d));
    if (l === 'f') LATIN_TO_DEV.p.forEach(d => opts.add(d));
  }
  return new RegExp('^\\s*(?:\\d+\\s*)?(?:(?:mr|mrs|smt|shri|श्री|श्रीमती)\\.?\\s+)?(?:' + [...opts].join('|') + ')', 'i');
}

// ════════════════════════════════════════════════════════════════════════════
// 6) सर्विस / बीमा / RTO — ऐप के src/utils/reminderEngine.js वाले ही नियम
// ════════════════════════════════════════════════════════════════════════════
const SERVICE_STEPS = [
  { done: 'firstServiceDate',  next: '2nd', key: 'secondServiceDate',  days: 120 },
  { done: 'secondServiceDate', next: '3rd', key: 'thirdServiceDate',   days: 120 },
  { done: 'thirdServiceDate',  next: '4th', key: 'fourthServiceDate',  days: 120 },
  { done: 'fourthServiceDate', next: '5th', key: 'fifthServiceDate',   days: 120 },
  { done: 'fifthServiceDate',  next: '6th', key: 'sixthServiceDate',   days: 120 },
  { done: 'sixthServiceDate',  next: '7th', key: 'seventhServiceDate', days: 120 },
];
const closedState = (sd, rid) => {
  const st = sd?.reminderState?.[rid];
  return !!(st && st.closedAt);
};

/** अगली सर्विस: { label, due(ms), dr, rid } या null */
function nextService(sd, now = Date.now()) {
  if (!sd) return null;
  const reg = String(sd.regNo || '').toUpperCase();
  const pd = parseD(sd.purchaseDate);
  if (pd !== null && !sd.firstServiceDate) {
    const due = pd + 30 * DAY;
    return { label: '1st Service', no: 1, due, dr: daysFrom(due, now), rid: `svc-1st-${reg}` };
  }
  for (let i = 0; i < SERVICE_STEPS.length; i++) {
    const s = SERVICE_STEPS[i];
    const done = parseD(sd[s.done]);
    if (done !== null && !sd[s.key]) {
      const due = done + s.days * DAY;
      return { label: `${s.next} Service`, no: i + 2, due, dr: daysFrom(due, now), rid: `svc-${s.next}-${reg}` };
    }
  }
  return null;
}
/** आख़िरी हुई सर्विस की तारीख़ */
function lastServiceDate(sd) {
  const keys = ['seventhServiceDate', 'sixthServiceDate', 'fifthServiceDate', 'fourthServiceDate', 'thirdServiceDate', 'secondServiceDate', 'firstServiceDate'];
  for (const k of keys) { const v = parseD(sd?.[k]); if (v !== null) return v; }
  return null;
}
/** बीमा ख़त्म होने की तारीख़ (शुरू + 1 साल, फिर हर साल); renew हो चुका हो तो null */
function insuranceExpiry(sd) {
  if (!sd || sd.insuranceRenewed) return null;
  const start = parseD(sd.insuranceStartDate || sd.insuranceDate);
  if (start === null) return null;
  let k = 1; while (k < 15 && start + (365 * k + Math.floor(k / 4) - 1) * DAY < istDay(Date.now()) - 45 * DAY) k++;      // 🆕 हर साल फिर — दो साल पुरानी गाड़ी में "एक साल पहले ख़त्म" न दिखे
  return start + (365 * k + Math.floor(k / 4) - 1) * DAY;
}
/** RTO बाक़ी? बीमा हुआ पर rtoDoneDate नहीं → deadline = बीमा + 7 दिन */
function rtoPending(sd) {
  if (!sd || !sd.insuranceDate || sd.rtoDoneDate) return null;
  const ins = parseD(sd.insuranceDate);
  return ins === null ? null : ins + 7 * DAY;
}

/** PaymentTracker का बाक़ी (model के virtual जैसा) + अगली EMI */
function trackerDue(t, now = Date.now()) {
  const paid = (t.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const remaining = t.type === 'emi'
    ? Math.max(0, (Number(t.emiAmount) || 0) * (Number(t.totalEmis) || 0) - paid)
    : Math.max(0, (Number(t.pendingAmount) || 0) - paid);
  let nextDue = null;
  if (t.type === 'emi' && t.startDate && remaining > 0) {
    const sd = new Date(t.startDate);
    if (!isNaN(sd)) {
      const paidEmis = (Number(t.emiAmount) || 0) > 0 ? Math.floor(paid / t.emiAmount) : (t.paidEmis || 0);
      const nd = new Date(sd); nd.setMonth(nd.getMonth() + paidEmis);
      nextDue = istDay(nd.getTime());
    }
  }
  const lastPay = (t.entries || []).reduce((mx, e) => Math.max(mx, e.date ? new Date(e.date).getTime() : 0), 0);
  return { paid, remaining, nextDue, nextDr: daysFrom(nextDue, now), lastPay: lastPay || null };
}

// 6½) 🔩 पार्ट ढूँढना — बोला हिंदी में, list में नाम अंग्रेज़ी में ("ब्रेक शू" = "SHOE SET, BRAKE")
const PART_WORDS = [
  ['chain', 'चेन', 'चैन'], ['seat', 'सीट'], ['brake', 'ब्रेक', 'break'], ['shoe', 'शू', 'शूज'], ['clutch', 'क्लच'], ['cable', 'केबल', 'तार'], ['air', 'एयर', 'हवा'],
  ['plug', 'प्लग'], ['filter|element', 'फिल्टर', 'filter'], ['oil', 'ऑयल', 'आयल', 'तेल'], ['mirror', 'शीशा', 'मिरर', 'दर्पण'], ['tyre|tire', 'टायर', 'tyre', 'tire'],
  ['tube', 'ट्यूब'], ['battery', 'बैटरी', 'बैट्री'], ['bulb', 'बल्ब'], ['light|lamp', 'लाइट', 'light'], ['horn', 'हॉर्न', 'हार्न'], ['handle', 'हैंडल', 'हेंडल'],
  ['lever', 'लीवर'], ['lock', 'लॉक', 'ताला'], ['key', 'चाबी'], ['belt', 'बेल्ट', 'पट्टा'], ['piston', 'पिस्टन'], ['ring', 'रिंग'], ['gasket', 'गैसकेट', 'गास्केट'],
  ['bearing|brg', 'बेयरिंग', 'बेरिंग', 'bearing'], ['fender|mudguard', 'मडगार्ड', 'mudguard'], ['muffler|silencer', 'साइलेंसर', 'silencer'], ['winker|indicator', 'इंडिकेटर', 'indicator'],
  ['switch', 'स्विच'], ['kit', 'किट'], ['sprocket', 'स्प्रॉकेट', 'गरारी'], ['disc|disk', 'डिस्क', 'disc', 'disk'], ['pad', 'पैड'], ['cover', 'कवर'], ['grip', 'ग्रिप'],
  ['step|footrest', 'फुटरेस्ट', 'footrest'], ['stand', 'स्टैंड'], ['shock|cushion', 'शॉकर', 'shocker'], ['seal', 'सील'], ['valve', 'वाल्व'], ['bolt', 'बोल्ट'], ['nut', 'नट'],
  ['washer', 'वॉशर'], ['guard', 'गार्ड'], ['helmet', 'हेलमेट'], ['roller', 'रोलर'], ['wheel', 'पहिया', 'व्हील'], ['carburetor', 'कार्बोरेटर'], ['relay', 'रिले'], ['pump', 'पंप'],
];
const plainWord = (w) => String(w || '').toLowerCase().normalize('NFC').replace(/\u093C/g, '');
const PART_ALT = new Map();
PART_WORDS.forEach(([alts, ...ws]) => { const a = alts.split('|'); [...a, ...ws].forEach(w => PART_ALT.set(plainWord(w), a)); });
/** पूछे नाम से मिलने वाला part? (हर शब्द मिले) — partMatcher('ब्रेक शू')('SHOE SET, BRAKE') → true */
function partMatcher(q) {
  const ws = plainWord(q).replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!ws.length) return () => false;
  const need = ws.map(w => PART_ALT.get(w) || [/[\u0900-\u097F]/.test(w) ? translit(w) : w]);
  return (name) => { const n = String(name || '').toLowerCase(); return need.every(a => a.some(x => x.length > 1 && n.includes(x))); };
}

// ════════════════════════════════════════════════════════════════════════════
// 7) cache (अधिकतम 200, पुराना हटे) और rate-limit
// ════════════════════════════════════════════════════════════════════════════
const CACHE = new Map();
/** कुछ सेव हुआ → याद रखी हुई रिपोर्टें (r:…) हटाओ, अगली बार ताज़ा */
function cacheDrop(prefix) { for (const k of [...CACHE.keys()]) if (k.startsWith(prefix)) CACHE.delete(k); }
function cacheGet(key) {
  const e = CACHE.get(key);
  if (!e) return undefined;
  if (e.exp < Date.now()) { CACHE.delete(key); return undefined; }
  CACHE.delete(key); CACHE.set(key, e);                     // LRU — ताज़ा पीछे
  return e.v;
}
function cacheSet(key, v, ms) {
  CACHE.set(key, { v, exp: Date.now() + ms });
  while (CACHE.size > 200) CACHE.delete(CACHE.keys().next().value);
}

const HITS = new Map();                                     // key → [समय…]
function rateOk(key, max, windowMs) {
  const now = Date.now();
  const arr = (HITS.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { HITS.set(key, arr); return false; }
  arr.push(now); HITS.set(key, arr);
  if (HITS.size > 2000) for (const [k, v] of HITS) if (!v.length || now - v[v.length - 1] > windowMs) HITS.delete(k);
  return true;
}
/** 🆕 गिनती मिटाओ (मालिक ने ताला हटाया) · कितना रुकना बाक़ी है (0 = नहीं) */
const rateDrop = key => HITS.delete(key);
function rateLeft(key, max, windowMs) { const now = Date.now(), a = (HITS.get(key) || []).filter(t => now - t < windowMs); return a.length >= max ? a[a.length - max] + windowMs - now : 0; }

// ════════════════════════════════════════════════════════════════════════════
// 8) बाहरी AI — सवाल साफ़ करना और उसका JSON जाँचना
// ════════════════════════════════════════════════════════════════════════════
/** 10–12 अंक के नंबर, ईमेल, PAN हटाओ — बाक़ी सिर्फ़ सवाल का पाठ */
function scrub(q) {
  return String(q || '').slice(0, 300)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[ईमेल]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN]')
    .replace(/(?:\+?91[\s-]?)?\d[\d\s-]{8,13}\d/g, (m) => (m.replace(/\D/g, '').length >= 10 ? '[नंबर]' : m));
}
const AI_ACTIONS = ['report', 'lookup', 'guide', 'unknown'];
const AI_RANGES = ['today', 'yesterday', 'tomorrow', 'week', 'nextweek', 'lastweek', 'month', 'lastmonth', 'all', ''];
const AI_INTENTS = ['vehicle', 'phone', 'due', 'payment', 'service', 'insurance', 'rto', 'docs', 'photo', 'signature', 'salary', 'attendance'];
/** AI के जवाब से सिर्फ़ schema वाले मान — उसका लिखा पाठ कभी नहीं */
function cleanAi(obj, guideKeys = []) {
  if (!obj || typeof obj !== 'object') return null;
  const action = AI_ACTIONS.includes(obj.action) ? obj.action : 'unknown';
  const type = ALL_TYPES.includes(obj.type) ? obj.type : '';
  const range = AI_RANGES.includes(obj.range) ? obj.range : '';
  const name = typeof obj.name === 'string' ? obj.name.replace(/[^\p{L}\s.]/gu, '').trim().slice(0, 40) : '';
  const intents = Array.isArray(obj.intents) ? obj.intents.filter(i => AI_INTENTS.includes(i)).slice(0, 4) : [];
  const guide = typeof obj.guide === 'string' && guideKeys.includes(obj.guide) ? obj.guide : '';
  return { action, type, range, name, intents, guide };
}

/** 🆕 फ़ाइनेंस या नक़द: Excel के "Fin/ Cash" खाने में नक़द वालों पर CASH लिखा होता है, वह फ़ाइनेंस नहीं */
const isFin = c => { const f = String(c?.financerName || c?.financeCompany || '').trim(); return !!f && !/^(0|-|na|n\/a|cash|नक़द|नकद|dd|upi)$/i.test(f); };

module.exports = {
  isFin,
  DAY, IST, secret, signToken, verifyToken, otpHours, otpMsg, otpOver, revoke, safeEqual,
  tierOf, ALL_TYPES, ALLOWED, CARD_PARTS, TIER_LABEL,
  istDay, istParts, istMonthStart, isoDay, rangeBounds, inRange, parseD, daysFrom, fmtD, dueText,
  phone10, maskPhone, rs, last, escRe,
  translit, skel, skelWord, nameScore, firstLetterRegex,
  nextService, lastServiceDate, insuranceExpiry, rtoPending, closedState, trackerDue,
  cacheGet, cacheSet, cacheDrop, rateOk, rateDrop, rateLeft, scrub, cleanAi, AI_INTENTS, partMatcher,
};
