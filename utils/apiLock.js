// ════════════════════════════════════════════════════════════════════════════
// utils/apiLock.js — 🆕 🔒 सर्वर का ताला: बिना login कोई data नहीं
// ════════════════════════════════════════════════════════════════════════════
// server.js में दो जगह:
//   app.use('/api', lock.gate);    — cors के ठीक बाद: पहचान (token) नहीं तो 401
//   app.use('/api', lock.rules);   — routes से पहले: मालिक वाले काम सिर्फ़ मालिक,
//                                     स्टाफ़ को दूसरों का आधार / बैंक / वेतन नहीं
// पूरे सर्वर का नियम इसी एक file में है — routes में कुछ नहीं बदलना पड़ता.
// token वही है जो login पर मिलता है (utils/assistantCore.js). जाँच में database
// नहीं लगता (चालू स्टाफ़ की सूची 1 मिनट याद रहती है) — इसलिए ऐप धीमा नहीं होता.
//
// 🆘 कुछ अटक जाए तो Render → Environment में API_LOCK=off — ताला तुरंत हट जाएगा
//    (जब तक off है, data फिर से बिना login खुला रहेगा).
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C        = require('./assistantCore');
const P        = require('./perms');                       // 🆕 🔐 किसको क्या दिखे

const isOff = () => String(process.env.API_LOCK || '').trim().toLowerCase() === 'off';
const pathOf = req => (req.path || '/').toLowerCase().replace(/\/+$/, '') || '/';

// ── बिना login चलने वाले पते (इनमें से कोई ग्राहक/स्टाफ़ का data नहीं देता) ─────────
const OPEN = [
  ['*',    /^\/auth\//],                                   // login ख़ुद
  ['POST', /^\/assistant\/session$/],                      // password से पहचान
  ['GET',  /^\/assistant\/status$/],                       // सिर्फ़ "AI चालू है?"
  ['GET',  /^\/push\/vapid-public-key$/],
  ['GET',  /^\/push\/health$/],                            // बिना login सिर्फ़ "सर्वर चालू है"
  ['POST', /^\/push\/save-push-subscription$/],            // नीचे saveSub: पुराना पता मालूम हो तभी
  ['POST', /^\/reminder-push\/run$/],                      // Vercel cron — सिर्फ़ गिनती लौटती है
  ['POST', /^\/push\/send-reminder-summary$/],             // GitHub Action — वही
  ['*',    /^\/my\//],                                     // 🆕 📱 ग्राहक ऐप: उसका अपना अलग ताला है (utils/custAuth.js), यहाँ का कोई data नहीं
  ['GET',  /^\/msg\/off$/],                                // 🆕 📨 ईमेल का "अब न भेजें" (link में हस्ताक्षर; नाम-नंबर नहीं दिखता)
];

// ── सिर्फ़ मालिक (पन्नों पर भी ये बटन मालिक को ही दिखते हैं) ─────────────────────
const W = 'POST|PUT|PATCH|DELETE';
const OWNER = [
  ['*',              /^\/(storage|admin|expenses|surana|ca-report|my-book)(\/|$)/],
  ['POST',           /^\/ew\/(excel|stmt)$/],                              // 🆕 🛡️ नाम भरना (/ew/allot) स्टाफ़ भी; भरा हुआ बदलना routes/ew.js में मालिक
  ['PUT',            /^\/(leaves\/rules|invoices\/stamp)$/],
  ['GET',            /^\/entry\/xl$/],                                        // 🆕 📤 Excel में वापस भरने का पूरा data (आधार, PAN)
  ['GET',            /^\/pnl\/(costs|true)$/],                                   // 🆕 🧾 वेतन, किराया, घर का ख़र्च
  ['*',              /^\/msg\/(all|camp|set|tpl|log|ai|test|check|people)(\/|$)/],      // 🆕 📨 सबको भेजना, अपने-आप, template बदलना
  ['*',              /^\/home\/(health|settings|fix|goal|errors)$/],      // 🆕 🩺 Reports पेज और ⚙️ सेटिंग्स
  ['*',              /^\/cust\/(set|news|block|people|sms|locks|unlock)(\/|$)|^\/cust\/thread\/[^/]+\/show$/],                 // 🆕 📱 ग्राहक ऐप की सेटिंग, सबको सूचना, किसी का ऐप बंद करना
  [W,                /^\/(staff|salaries|salary-entities|staff-modules|pnl)(\/|$)/],
  ['GET',            /^\/salary-entities\/(dues|overview)$/],
  ['GET',            /^\/salaries\/(overview$|summary\/)/],
  ['GET',            /^\/staff-modules\/(leaderboard|salary-summary)$/],
  ['PUT',            /^\/(shop-settings|attendance\/shop\/settings)$/],
  ['PUT|DELETE',     /^\/attendance\/[^/]+$/],
  ['*',              /^\/customers\/(backups|restore)(\/|$)/],
  // 🆕 👑 हटाना और पुराना record बदलना — सिर्फ़ मालिक. (स्टाफ़ का रोज़ का काम नीचे STAFF_EDIT में; बटन: frontend utils/owner.js)
  ['DELETE',         /^\/(?!messages\/|service-data\/[^/]+\/reminder-state\/)/],      // chat में अपना संदेश, रिमाइंडर "वापस चालू" — छूट
  ['PUT|PATCH',      /^\/(customers|parts|quotations|reminders|rto|servicecustomers|invoices)\/[^/]+$/],
  ['POST',           /^\/(parts\/(sync|restore|prices)|invoices\/sync|service-data\/sync|rto\/[^/]+\/undo|entry\/insurance|entry\/service\/undo|entry\/stock\/(undo|count|in-excel))$/],
  ['POST',           /^\/invoices\/(clear|import-excel|duplicates\/)/],
  ['POST',           /^\/service-data\/(records\/import|dedupe)$/],
  ['*',              /^\/(import-vehicle-data|export-customer-data)$/],
  ['POST',           /^\/(price-list|vehicle-stock\/import|vehicle-stock\/challan\/import|rto\/import|push\/cleanup)$/],
  ['PATCH|DELETE',   /^\/vehicle-stock\//],
  ['DELETE',         /^\/price-list\//],
];
// 🆕 पुराने record में स्टाफ़ सिर्फ़ इतना बदल सकता है — बाक़ी सब मालिक.  [method, पता, जाँच(body) → ठीक है?]
const only = (...keys) => b => Object.keys(b).every(k => keys.includes(k));
const STAFF_EDIT = [
  ['PATCH', /^\/payment-tracker\/[^/]+$/, only('dueDate')],                                    // रिमाइंडर: "बाद में"
  ['PUT',   /^\/documents\/[^/]+$/, b => only('fileUrl', 'fileData', 'storageType', 'compressedKB', 'oldFileUrl')(b) && Number(b.compressedKB) > 0],      // भेजते समय बनी छोटी file
  ['PUT',   /^\/service-data\/[^/]+$/, only('customerName', 'phone', 'vehicle', 'customerId', 'pendingAmount', 'paymentReceivedDate', 'paymentDueDate', 'rtoDoneDate', 'insuranceStartDate', 'insuranceRenewed')],      // पैसा मिला, RTO हुआ, बीमा renew
  ['POST',  /^\/entry\/sale$/, b => !b._id],
  ['POST',  /^\/customers\/sync$/, b => b.source !== 'excel'],
];
const hit = (list, method, p) => list.some(([m, re]) => (m === '*' || m.split('|').includes(method)) && re.test(p));
const methodOf = req => (req.method === 'HEAD' ? 'GET' : req.method);

// ── चालू स्टाफ़ (काम छोड़ा → 1 मिनट के अंदर उनका login बेकार) ──────────────────────
const live = { at: 0, ids: null };
async function liveIds() {
  if (live.ids && Date.now() - live.at < 60000) return live.ids;
  const S = mongoose.models.Staff;
  try {
    const l = S ? await S.find({ active: { $ne: false } }).select('staffId').lean() : [];
    // sync के बीच सूची एक पल ख़ाली होती है — उसे सच मत मानो
    if (l.length) { live.ids = new Set(l.flatMap(s => [String(s.staffId ?? ''), String(s._id)])); live.at = Date.now(); }
  } catch (e) { console.error('[lock] staff सूची:', e.message); }
  return live.ids;
}

async function whoIs(req) {
  const h = req.headers.authorization || '', tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  const t = C.verifyToken(tok);
  if (!t) req.otpOver = C.otpOver(tok);                             // 🆕 ⏳ login असली है पर OTP के 6 घंटे पूरे
  if (t?.k && !(await require('./accounts').keyLive(t.uid, t.k))) { req.otpOver = 'gone'; return null; }      // 🆕 👆 फिंगरप्रिंट वाला login, पर उस फ़ोन की चाबी हटा दी गई
  if (!t || !['admin', 'staff'].includes(t.role)) return null;      // 🆕 और कोई भूमिका यहाँ चलती ही नहीं
  if (t.role !== 'admin') {
    const ids = await liveIds();
    if (ids && !ids.has(String(t.staffId ?? ''))) return null;
  }
  return { uid: t.uid, role: t.role, staffId: String(t.staffId ?? ''), name: t.name || '' };
}

async function gate(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  try { req.auth = await whoIs(req); } catch { req.auth = null; }
  if (req.auth || isOff() || hit(OPEN, methodOf(req), pathOf(req))) return next();
  res.status(401).json(req.otpOver ? { code: 'OTP_REQUIRED', error: req.otpOver === 'gone' ? 'इस फ़ोन की चाबी हटा दी गई है — पासवर्ड से लॉगिन करें' : C.otpMsg(), needLogin: true, ...(req.otpOver === 'gone' ? { gone: true } : {}) } : { error: '🔒 पहले login करें।', needLogin: true });
}

// ── स्टाफ़ को क्या दिखे ─────────────────────────────────────────────────────────
const plain = d => (d && typeof d.toObject === 'function' ? d.toObject() : d);
const nm = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
const mine = (me, id, name) => (id !== undefined && id !== null && id !== '' && String(id) === me.staffId) || (!!nm(name) && nm(name) === nm(me.name));
const RTYPE = { payment: ['money'], 'insurance-renewal': ['legal'], insurance: ['legal'], service: ['service', 'customers'], parts: ['parts', 'service'], followup: ['enquiry', 'customers'] };      // 🆕 रिमाइंडर → किस हिस्से का
const seesRem = (r, me) => !RTYPE[r.type] || r.source === 'manual' || RTYPE[r.type].some(k => me.keys.has(k));
const list = fn => (d, me) => (Array.isArray(d) ? d.map(plain).map(x => fn(x, me)).filter(Boolean) : d);
const FILTER = [
  // दूसरों का नाम, पद, मोबाइल — बाक़ी (आधार, PAN, बैंक, वेतन) सिर्फ़ अपना
  [/^\/staff$/, list((s, me) => (String(s.id) === me.staffId ? s
    : { active: s.active, id: s.id, name: s.name, phone: s.phone, position: s.position, department: s.department }))],
  [/^\/salaries$/, list((p, me) => (mine(me, p.staffId, p.staffName) ? p : null))],
  [/^\/salary-entities$/, list((e, me) => (e.type === 'staff' && mine(me, e.staffRef, e.name) ? e : null))],
  [/^\/staff-modules\/(penalties|incentives)$/, list((p, me) => (mine(me, p.staffId, p.staffName) ? p : null))],
  // कौन आया — सब देख सकते हैं; GPS की जगह सिर्फ़ अपनी
  [/^\/attendance$/, list((a, me) => {
    if (String(a.staffId) === me.staffId) return a;
    const { checkInLat, checkInLng, checkOutLat, checkOutLng, ...rest } = a; return rest;
  })],
  // 🆕 काग़ज़ देखने का हक़ नहीं → आधार, PAN नहीं; और दाम-मुनाफ़े के खाने कभी नहीं
  [/^\/customers(\/[0-9a-f]{24})?$/, (d, me) => { if (me.keys.has('docs') && me.keys.has('sale')) return d; const f = x => { const { aadhar, aadharNo, pan, panNo, ...o } = plain(x) || {}; return me.keys.has('docs') ? { ...o, aadhar, aadharNo, pan, panNo } : o; }; return Array.isArray(d) ? d.map(f) : d && typeof d === 'object' && !d.error ? f(d) : d; }],
  [/^\/reminder-push\/list$/, (d, me) => (Array.isArray(d?.reminders) ? { ...d, reminders: d.reminders.filter(r => seesRem(r, me)), ...(me.keys.has('service') || me.keys.has('parts') ? {} : { need: [], names: {} }) } : d)],
  [/^\/pnl$/, () => []],                                    // मुनाफ़ा सिर्फ़ मालिक
  [/^\/pnl\/meta$/, () => ({})],
];

async function rules(req, res, next) {
  const me = req.auth;
  if (!me || me.role === 'admin') {
    if (me && methodOf(req) !== 'GET') { live.at = 0; P.clear(); }         // मालिक ने किसी को हटाया/जोड़ा हो तो सूची तुरंत ताज़ा
    return next();
  }
  const p = pathOf(req), m = methodOf(req);
  try { me.keys = await P.of(me.staffId); } catch (e) { console.error('[lock] हक़:', e.message); return res.status(503).json({ error: 'सर्वर अभी तैयार नहीं, 1 मिनट बाद देखें।' }); }      // 🆕 🔐 हक़ न पढ़ पाए तो खुला मत छोड़ो
  if (hit(OWNER, m, p)) return res.status(403).json({ error: '🔒 यह काम सिर्फ़ मालिक कर सकते हैं।' });
  const no = P.block(p, me.keys); if (no) return res.status(403).json({ error: `🔒 "${no}" आपके काम में नहीं है। चाहिए तो मालिक से कहें।`, noPerm: true });
  if (STAFF_EDIT.some(([x, re, ok]) => x === m && re.test(p) && !ok(req.body && typeof req.body === 'object' ? req.body : {}))) return res.status(403).json({ error: '🔒 पुराना record सिर्फ़ मालिक बदल सकते हैं।' });
  // हाज़िरी सिर्फ़ अपनी
  const att = p.match(/^\/attendance\/today\/(.+)$/);
  if ((att && decodeURIComponent(att[1]) !== me.staffId.toLowerCase())
    || (m === 'POST' && /^\/attendance\/check-(in|out)$/.test(p) && String(req.body?.staffId ?? '') !== me.staffId)) {
    return res.status(403).json({ error: 'आप सिर्फ़ अपनी हाज़िरी लगा सकते हैं — अपने नाम से login करें।' });
  }
  if (m === 'GET') {
    const f = FILTER.find(([re]) => re.test(p));
    if (f) {
      const send = res.json.bind(res);
      res.json = d => send(res.statusCode < 400 ? f[1](d, me) : d);
    }
  }
  next();
}

/** push का पता कौन सेव करे: login वाला (अपनी ही पहचान से), या वही फ़ोन जिसका पुराना पता दर्ज है */
async function saveSubAllowed(req, PushSub) {
  if (isOff()) return true;
  const b = req.body || {}, me = req.auth;
  if (me) {
    b.userId = me.role === 'admin' ? 'admin-1' : me.staffId;
    if (me.role !== 'admin') b.userName = me.name;
    return true;
  }
  if (!b.oldEndpoint || !(await PushSub.findOne({ endpoint: String(b.oldEndpoint) }).lean())) return false;
  delete b.userId; delete b.userName; delete b.deviceId;    // पुरानी पहचान ही रहे
  return true;
}

/** 🆕 स्टाफ़ का login? (API_LOCK=off में पहचान नहीं होती → false, सब पहले जैसा) */
const isStaff = req => !!req.auth && req.auth.role !== 'admin';
const sameName = (a, b) => !!nm(a) && nm(a) === nm(b);

module.exports = { isStaff, sameName, gate, rules, saveSubAllowed, isOff, OPEN, OWNER, live };
