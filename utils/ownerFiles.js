// ════════════════════════════════════════════════════════════════════════════
// utils/ownerFiles.js — 📂 मालिक के काग़ज़: रखना, खोलना, हटाना, CA के ईमेल में जोड़ना 🆕
// ════════════════════════════════════════════════════════════════════════════
//   list(fy)    उस साल का पढ़ा हुआ हिसाब (GSTR-1, 3B, 2B, MD की file) छोटे रूप में, और सारी असली file के नाम
//   save(b)     { fys, fids, q, kind, ref, name, type, b64 }   ·   read(id) → { name, type, buf }   ·   edit, drop
//   dropOf(fid) पढ़ा हुआ हिसाब हटे तो उसकी असली file भी जाए (routes/caReport.js)
//   attach(ids) ईमेल के लिए
// ════════════════════════════════════════════════════════════════════════════
const zlib = require('zlib'), { promisify } = require('util');
const Doc = require('../models/OwnerFile'), Filing = require('../models/GstFiling');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip), CLOUD = /^https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/[\w./-]+$/;
const KINDS = ['bank', 'r1', 'r3b', 'r2b', 'reg', 'other', 'oyear', 'mdrep', 'loancert', 'loandoc', 'pens', 'ais', 'tds', 'save', 'asset', 'last', 'prop', 'pbill', 'ret', 'chal', 'misc'];
const TYPES = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12', xls: 'application/vnd.ms-excel', csv: 'text/csv', txt: 'text/plain', json: 'application/json', zip: 'application/zip', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const MAX = 6 * 1048576, YEAR_MAX = 80 * 1048576;
const fail = (http, m) => Object.assign(new Error(m), { http }), n0 = v => Number(v) || 0, r2 = v => Math.round(n0(v) * 100) / 100, isId = v => /^[0-9a-f]{24}$/i.test(String(v || '')), extOf = n => (/\.([a-z0-9]{2,5})$/i.exec(n || '')?.[1] || '').toLowerCase();
/** database से आया Buffer: कभी Buffer, कभी Binary */
const bufOf = d => (Buffer.isBuffer(d) ? d : d?.buffer ? Buffer.from(d.buffer).subarray(0, d.position ?? undefined) : Buffer.from(d?.data || []));
const qsOf = fy => [`${fy}-2`, `${fy}-3`, `${fy}-4`, `${fy + 1}-1`], fyOfQ = q => (/^FY20\d\d$/.test(q) ? +q.slice(2) : +q.slice(5) === 1 ? +q.slice(0, 4) - 1 : +q.slice(0, 4));
const show = f => ({ id: String(f._id), fids: f.fids || [], q: f.q || '', kind: f.kind, ref: f.ref || '', name: f.name, type: f.type, size: n0(f.size), at: f.createdAt || f.updatedAt || null });

/** स्क्रीन पर दिखाने के लिए सिर्फ़ मुख्य आँकड़े */
function brief(kind, d = {}) {
  const tax = x => r2(n0(x?.i) + n0(x?.c) + n0(x?.s)), same = { arn: d.arn || '', filedOn: d.filedOn || '', draft: !!d.draft, from: d.from || '' };
  if (kind === 'r1') return { ...same, t: n0(d.taxed?.t || d.pdfT?.t), g: tax(d.taxed?.t ? d.taxed : d.pdfT), nil: n0(d.nil), docs: d.docN ?? null, b2b: (d.b2b || []).length };
  if (kind === 'r3b') return { ...same, t: n0(d.taxed?.t), g: tax(d.taxed), nil: n0(d.nil), itc: tax(d.net) || tax(d.itc), cash: d.cash ? tax(d.cash) : null, late: n0(d.late) };
  if (kind === 'chal') return { d: d.d || '', cpin: d.cpin || '', tot: n0(d.tot), i: n0(d.i), c: n0(d.c), s: n0(d.s), paid: !!d.paid, on: d.on || '', brn: d.brn || '' };      // 🆕 GST की challan
  if (kind === 'r2b') { const l = d.list || []; return { n: l.length, sup: new Set(l.map(x => x.gstin)).size, t: r2(l.reduce((s, x) => s + n0(x.t), 0)), g: r2(l.reduce((s, x) => s + tax(x), 0)) }; }
  if (kind === 'ret') return { form: d.form || '', ack: d.ack || '', on: d.on || '', F: d.F || {}, det: d.det || null, src: d.src || '', rev: !!d.rev, hand: d.src === 'hand' };      // 🆕 भरी हुई ITR
  if (kind === 'oyear') return { t: n0(d.turnover), p: n0(d.profit), fin: d.finance === undefined ? null : n0(d.finance), rows: (d.rows || []).slice(0, 40) };
  if (d.manual) return { n: n0(d.manual.n), t: r2(Object.values(d.manual.R || {}).reduce((s, x) => s + n0(x.t), 0)), g: r2(Object.values(d.manual.R || {}).reduce((s, x) => s + tax(x), 0)), hand: true };
  const l = d.bills || []; return { n: l.length, t: r2(l.reduce((s, x) => s + n0(x.t), 0)), g: r2(l.reduce((s, x) => s + tax(x), 0)) };
}
async function list(fy) {
  const [fl, docs] = await Promise.all([Filing.find({ q: { $in: [...qsOf(fy), `FY${fy}`] }, kind: { $in: ['r1', 'r3b', 'r2b', 'reg', 'other', 'oyear', 'ret', 'chal'] } }).lean(), Doc.find({ fys: fy }).lean()]);
  const L = docs.map(show).sort((a, b) => (String(a.at) < String(b.at) ? 1 : -1));
  return { fy, filed: fl.map(f => ({ id: String(f._id), q: f.q, kind: f.kind, fp: f.fp || '', name: f.name, at: f.updatedAt || null, sum: brief(f.kind, f.data) })), files: L, size: docs.reduce((s, f) => s + n0(f.kept || f.size), 0) };
}
async function save(b) {
  const name = String(b.name || '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(-110), ext = extOf(name), kind = KINDS.includes(b.kind) ? b.kind : 'misc', fys = [...new Set((Array.isArray(b.fys) ? b.fys : []).map(Number))].filter(y => y > 2015 && y < 2100).slice(0, 4), fids = [...new Set((Array.isArray(b.fids) ? b.fids : []).map(String))].filter(isId).slice(0, 4);
  if (!TYPES[ext]) throw fail(400, 'PDF, Excel, CSV, JSON या फ़ोटो ही रख सकते हैं।'); if (!fys.length) throw fail(400, 'साल चुनें।');
  if (kind === 'pbill' && CLOUD.test(b.url || '')) { const key = ['u', b.url].join('|').slice(0, 900); await Doc.updateOne({ key }, { $set: { key, fys, fids: [], q: '', kind, ref: '', name, type: TYPES[ext], size: Math.max(0, Math.round(n0(b.size))), kept: 0, gz: false, url: b.url } }, { upsert: true }); return show(await Doc.findOne({ key }).lean()); }      // 🆕 फ़ोटो Cloudinary पर चढ़ चुकी है
  if (!/^[A-Za-z0-9+/]+=*$/.test(b.b64 || '')) throw fail(400, 'file ख़ाली है।');
  const buf = Buffer.from(b.b64, 'base64'); if (!buf.length) throw fail(400, 'file ख़ाली है।'); if (buf.length > MAX) throw fail(413, 'file 6 MB से बड़ी है। छोटी करके डालें।');
  const used = (await Doc.find({ fys: fys[0] }).lean()).reduce((s, f) => s + n0(f.kept || f.size), 0); if (used + buf.length > YEAR_MAX) throw fail(413, 'इस साल के काग़ज़ों की जगह (80 MB) भर गई। पुराने, बेकार काग़ज़ हटाएँ।');
  const z = await gzip(buf, { level: 9 }), gz = z.length < buf.length * 0.95, data = gz ? z : buf, ref = String(b.ref || '').replace(/\W/g, '').slice(0, 24), q = /^(20\d\d-[1-4]|FY20\d\d)$/.test(b.q || '') ? b.q : '';
  const key = fids.length ? ['f', kind, fids[0], ext, ...(/^\w{1,8}$/.test(b.tag || '') ? [b.tag] : [])].join('|') : ['n', fys[0], kind, q, ref, name.toLowerCase(), ...(kind === 'pbill' ? [buf.length, buf.subarray(-24).toString('hex')] : [])].join('|');      // कैमरे की हर फ़ोटो का नाम एक जैसा होता है
  await Doc.updateOne({ key }, { $set: { key, fys, fids, q, kind, ref, name, type: TYPES[ext], size: buf.length, kept: data.length, gz, data } }, { upsert: true });
  // 🆕 वही file पहले "दूसरा काग़ज़" में या बिना पहचान रखी थी: अब सही जगह आ गई, पुरानी copy हटाओ
  if (kind !== 'pbill' && (kind !== 'misc' || ref)) for (const x of await Doc.find({ name, size: buf.length }).lean()) if (x.key !== key && ((x.kind === 'misc' && !x.ref) || (fids.length && x.key === ['f', kind, fids[0], ext].join('|')))) await Doc.deleteOne({ _id: x._id });
  return show(await Doc.findOne({ key }).lean());
}
async function read(id) {
  if (!isId(id)) throw fail(404, 'file नहीं मिली।'); const f = await Doc.findOne({ _id: id }).select('+data').lean(); if (f?.url) { const r = await fetch(f.url, { signal: AbortSignal.timeout(30000) }).catch(() => null); if (!r?.ok) throw fail(502, 'फ़ोटो अभी नहीं खुली। थोड़ी देर बाद देखें।'); return { name: f.name, type: f.type, buf: Buffer.from(await r.arrayBuffer()) }; } if (!f?.data) throw fail(404, 'यह file अब नहीं है।');
  const raw = bufOf(f.data); return { name: f.name, type: f.type, buf: f.gz ? await gunzip(raw) : raw };
}
/** किस तरह का काग़ज़ है, या किस खाते का: बाद में बदलना */
async function edit(id, b) {
  if (!isId(id)) throw fail(404, 'file नहीं मिली।'); const set = {}; if (KINDS.includes(b.kind)) set.kind = b.kind; if (b.ref !== undefined) set.ref = String(b.ref || '').replace(/\W/g, '').slice(0, 24); if (b.q !== undefined && /^(20\d\d-[1-4]|)$/.test(b.q)) set.q = b.q;
  if (Object.keys(set).length) await Doc.updateOne({ _id: id }, { $set: set });
}
const drop = async id => { if (!isId(id)) return; const f = await Doc.findOne({ _id: id }).lean(); await Doc.deleteOne({ _id: id }); if (f?.url) await require('../routes/documents').destroyAsset?.(f.url).catch(() => {}); };
async function dropOf(fid) { for (const f of await Doc.find({ fids: String(fid) }).lean()) { const left = (f.fids || []).filter(x => x !== String(fid)); if (left.length) await Doc.updateOne({ _id: f._id }, { $set: { fids: left } }); else await Doc.deleteOne({ _id: f._id }); } }
/** ईमेल: कुल 10 MB तक */
async function attach(ids) {
  const out = []; let size = 0; for (const id of (Array.isArray(ids) ? ids : []).slice(0, 40)) { const f = await read(String(id)); size += f.buf.length; if (size > 10 * 1048576) throw fail(413, 'सारी file मिलाकर ईमेल के लिए बड़ी हैं (10 MB से ज़्यादा)। कुछ हटाकर भेजें या ZIP बनाएँ।'); out.push({ name: f.name.replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, '_'), content: f.buf.toString('base64') }); }
  const seen = new Map(); for (const f of out) { const n = seen.get(f.name) || 0; seen.set(f.name, n + 1); if (n) f.name = f.name.replace(/(\.\w+)$/, `_${n + 1}$1`); } return out;
}
module.exports = { KINDS, list, save, read, edit, drop, dropOf, attach, brief, fyOfQ };
