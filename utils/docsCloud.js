// ════════════════════════════════════════════════════════════════════════════
// utils/docsCloud.js — ☁️ पुराने दस्तावेज़ database से Cloudinary पर 🆕
// ════════════════════════════════════════════════════════════════════════════
// नए दस्तावेज़ पहले से Cloudinary पर जाते हैं, database में सिर्फ़ उनका पता रहता है. Cloudinary लगने से पहले वाले
// अब भी पूरे-के-पूरे database के अंदर हैं (हर एक ~100 KB) — VP Honda की लगभग सारी जगह यही लेते हैं.
//
// Reports → औज़ार → 💾 जगह का बटन एक-एक टुकड़ी भेजता है (routes/storage.js POST /docs-cloud).
// नियम: फ़ाइल Cloudinary पर पहुँची, वहाँ से वापस उतारी, और byte-byte वही निकली — तभी database वाली copy हटती है.
//       ज़रा भी फ़र्क़ या शक हो तो database वाली वैसी ही रहती है. काम बीच में रुके तो अगली बार वहीं से आगे.
// ════════════════════════════════════════════════════════════════════════════
const crypto = require('crypto');
const VpDoc = require('../models/VpDocument');
const { clear } = require('./docFolders');

const HOST = 'https://res.cloudinary.com/';
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const onCloud = u => String(u || '').startsWith(HOST);
const HEAVY = { fileData: { $type: 'string', $regex: '^data:' } };          // असली फ़ाइल अंदर है (पता या ख़ाली नहीं)

/** "data:image/jpeg;base64,…" → { type, buf } */
function open(data) {
  const m = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[\w=.-]+)*;base64,/.exec(String(data || '').slice(0, 200)); if (!m) return null;
  const buf = Buffer.from(String(data).slice(m[0].length), 'base64');
  return buf.length > 50 ? { type: m[1] || 'application/octet-stream', buf } : null;
}
const timed = ms => ({ signal: AbortSignal.timeout(ms) });
async function pull(url) {
  try { const r = await fetch(url, timed(30000)); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; } catch { return null; }
}
async function push(cloud, preset, kind, f, name) {
  const fd = new FormData();
  fd.append('file', new Blob([f.buf], { type: f.type }), name); fd.append('upload_preset', preset); fd.append('folder', 'vp-honda-docs');
  const r = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${kind}/upload`, { method: 'POST', body: fd, ...timed(60000) }), d = await r.json().catch(() => ({}));
  if (!r.ok || !onCloud(d.secure_url)) throw new Error(d?.error?.message || `Cloudinary ${r.status}`);
  return d.secure_url;
}

async function moveOne(id, cloud, preset) {
  const d = await VpDoc.findById(id).select('fileData fileUrl fileName').lean(), f = open(d?.fileData);
  if (!f) return { why: 'फ़ाइल पढ़ी नहीं गई' };
  const want = md5(f.buf), same = async u => { const b = await pull(u); return !!b && md5(b) === want; };
  let url = '';
  if (onCloud(d.fileUrl)) { const b = await pull(d.fileUrl); if (b && b.length > 50) url = d.fileUrl; }       // पहले से वहाँ है (छोटी की हुई भी चलेगी) और खुल रही है
  let why = '';
  for (const kind of url ? [] : ['auto', 'raw']) {                                                           // कुछ PDF 'auto' में नहीं जातीं → ज्यों-की-त्यों 'raw'
    let u = '';
    try { u = await push(cloud, preset, kind, f, String(d.fileName || 'document').slice(0, 80)); }
    catch (e) { why = String(e.message).slice(0, 120); if (/preset|cloud.?name|disabled|unknown api|quota|limit exceeded|rate limit|Cloudinary (401|403|420)/i.test(why)) return { why, stop: true }; if (/invalid/i.test(why)) continue; break; }
    if (await same(u)) url = u; else why = 'Cloudinary वाली copy हूबहू नहीं निकली';
    break;
  }
  if (!url) return { why };
  await VpDoc.updateOne({ _id: id }, { $set: { fileUrl: url, fileData: null, storageType: 'cloudinary' } });
  return { ok: true, b: f.buf.length };
}

/** एक टुकड़ी. skip = जो इस बार नहीं गए (दोबारा उन्हीं पर न अटके) */
async function moveSome({ cloud, preset, skip = [], n = 8 }) {
  if (!/^[\w-]{1,60}$/.test(String(cloud || '')) || !/^[\w-]{1,80}$/.test(String(preset || ''))) throw Object.assign(new Error('Cloudinary का नाम नहीं मिला'), { http: 400 });
  const no = (Array.isArray(skip) ? skip : []).map(String).filter(x => /^[0-9a-f]{24}$/i.test(x)).slice(0, 3000);
  const l = await VpDoc.find({ ...HEAVY, ...(no.length ? { _id: { $nin: no } } : {}) }).select('_id').limit(Math.min(12, Math.max(1, Number(n) || 8))).lean();
  const out = { done: 0, b: 0, bad: [], why: '', stop: false, end: !l.length };
  for (let i = 0; i < l.length && !out.stop; i += 3) {                                                       // तीन एक साथ
    const r = await Promise.all(l.slice(i, i + 3).map(x => moveOne(x._id, cloud, preset).catch(e => ({ why: String(e.message).slice(0, 120) })).then(o => ({ ...o, id: String(x._id) }))));
    for (const o of r) if (o.ok) { out.done++; out.b += o.b; } else { out.bad.push(o.id); out.why = o.why; if (o.stop) out.stop = true; }
  }
  if (out.done) clear();                                                  // Wallet की सूची में नया पता तुरंत
  return out;
}

/** 🩺 हर काग़ज़ की फ़ाइल सचमुच खुल रही है? एक बार में 60, id के क्रम से. कुछ बदलता नहीं */
async function alive(url) {
  for (let i = 0; i < 2; i++) {
    try { const r = await fetch(url, { method: 'HEAD', ...timed(15000) }); if (r.ok) return ''; if (r.status < 500) return r.status === 404 ? 'फ़ाइल Cloudinary पर नहीं है' : `Cloudinary ने नहीं खोली (${r.status})`; } catch { /* एक बार और */ }
  }
  return 'Cloudinary ने जवाब नहीं दिया';
}
async function checkSome({ after = '' }) {
  const N = 60, ok = /^[0-9a-f]{24}$/i.test(String(after)), l = await VpDoc.find(ok ? { _id: { $gt: String(after) } } : {}).select('fileUrl customerName customerPhone docTypeLabel').sort({ _id: 1 }).limit(N).lean();
  const none = l.filter(d => !/^https?:/.test(d.fileUrl || '')).map(d => d._id), inDb = new Set(none.length ? (await VpDoc.find({ _id: { $in: none }, ...HEAVY }).select('_id').lean()).map(d => String(d._id)) : []);
  const out = { n: l.length, ok: 0, db: 0, bad: [], next: l.length ? String(l[l.length - 1]._id) : '', end: l.length < N };
  for (let i = 0; i < l.length; i += 12) {
    const r = await Promise.all(l.slice(i, i + 12).map(async d => [d, inDb.has(String(d._id)) ? 'db' : onCloud(d.fileUrl) ? await alive(d.fileUrl) : 'इसमें कोई फ़ाइल नहीं है']));
    for (const [d, why] of r) if (!why) out.ok++; else if (why === 'db') out.db++; else out.bad.push({ id: String(d._id), name: d.customerName || 'नाम नहीं', phone: d.customerPhone || '', label: d.docTypeLabel || 'काग़ज़', why });
  }
  return out;
}

/** कितने दस्तावेज़ और कितनी जगह: { n, b } = जो जा सकते हैं */
async function heavy() {
  const [d] = await VpDoc.aggregate([{ $match: HEAVY }, { $group: { _id: null, n: { $sum: 1 }, b: { $sum: { $strLenBytes: '$fileData' } } } }]);
  return d ? { n: d.n, b: d.b } : { n: 0, b: 0 };
}
module.exports = { moveSome, checkSome, heavy, open };
