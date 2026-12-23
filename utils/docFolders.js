// ════════════════════════════════════════════════════════════════════════════
// utils/docFolders.js — 📁 Document Wallet की सूची और folder, सबके लिए एक ही 🆕
// ════════════════════════════════════════════════════════════════════════════
// ⚠️ folder बनाने के नियम frontend की src/utils/docFolders.js वाले ही हैं — दोनों साथ बदलें.
//   all()      सारे काग़ज़ों की हल्की सूची (फ़ाइल के बिना). 10 मिनट याद; काग़ज़ जुड़े, बदले या हटे तो तुरंत ताज़ा.
//              पहले Wallet, Dashboard और सहायक तीनों हर बार पूरी ~200 MB की collection पढ़ते थे.
//   folders()  ग्राहक-वार. पहले Dashboard पुराने (तारीख़ वाले) folder नाम से गिनता था, इसलिए "अधूरे" ज़्यादा दिखते थे.
// ════════════════════════════════════════════════════════════════════════════
const VpDoc = require('../models/VpDocument');

const HOLD = 10 * 60000;
let memo = null;
const clear = () => { memo = null; };
function all() {
  if (memo && Date.now() - memo.at < HOLD) return memo.p;
  const mine = { at: Date.now(), p: Promise.resolve(VpDoc.find({}).select('-fileData -folder -updatedAt -__v').sort({ createdAt: -1 }).lean()) };
  memo = mine; mine.p.catch(() => { if (memo === mine) memo = null; });
  return mine.p;
}

const nameKey = n => (n || 'unknown').toString().trim().toLowerCase().replace(/\s+/g, '');
const numsOf = phone => {
  const t = String(phone || ''), runs = (t.match(/\d+/g) || []).filter(x => x.length >= 10).map(x => x.slice(-10));
  if (runs.length) return [...new Set(runs)];
  const d = t.replace(/\D/g, ''); return d.length >= 10 ? [d.slice(-10)] : [];
};
/** docs → [{ name, phone, has: Set(docType), n }] */
function folders(docs) {
  const raw = new Map(), byName = new Map(), out = [];
  for (const d of docs) {
    const n = nameKey(d.customerName), p = String(d.customerPhone || '').replace(/\D/g, ''), k = p ? `${n}_${p}` : n; let f = raw.get(k);
    if (!f) { raw.set(k, f = { phone: d.customerPhone || '', nums: numsOf(d.customerPhone), docs: [] }); byName.set(n, [...(byName.get(n) || []), f]); }
    f.docs.push(d);
  }
  for (const l of byName.values()) {
    const sets = [];
    for (const f of l.filter(x => x.nums.length)) {
      const hit = sets.filter(s => f.nums.some(n => s.nums.has(n))), s = { nums: new Set(f.nums), l: [f] };
      hit.forEach(h => { h.nums.forEach(n => s.nums.add(n)); s.l.push(...h.l); sets.splice(sets.indexOf(h), 1); }); sets.push(s);
    }
    const bare = l.filter(x => !x.nums.length);
    if (sets.length === 1) sets[0].l.push(...bare); else bare.forEach(f => sets.push({ l: [f] }));
    for (const s of sets) { const docs2 = s.l.flatMap(f => f.docs); out.push({ name: docs2[0].customerName || '—', phone: s.l.map(f => f.nums[0]).find(Boolean) || '', has: new Set(docs2.map(d => d.docType)), n: docs2.length }); }
  }
  return out;
}
/** काग़ज़ की आख़िरी तारीख़ का हाल → null | { st:'ok'|'soon'|'over'|'typo', left, fix }
 *  typo = साल ग़लत: policy गाड़ी बिकने के 300 दिन के अंदर (या अपलोड के दिन तक) ख़त्म हो ही नहीं सकती. fix = सही साल वाली तारीख़.
 *  sold = गाड़ी बिकने का दिन (मालूम हो तो). expiryOff = याद बंद की, expiryOk = "यही तारीख़ सही है" */
const DAY = 864e5, isDay = s => /^\d{4}-\d\d-\d\d$/.test(s);
function expiryOf(d, T, sold = '') {
  const e = String(d?.expiryDate || '').slice(0, 10); if (!isDay(e) || Number.isNaN(Date.parse(e)) || d.expiryOff) return null;
  const left = Math.round((Date.parse(e) - Date.parse(T)) / DAY), up = String(d.savedAt || '').slice(0, 10), from = isDay(sold) ? Date.parse(sold) + 300 * DAY : isDay(up) ? Date.parse(up) + 7 * DAY : 0;
  if (d.docType === 'insurance' && !d.expiryOk && left <= 30 && from && Date.parse(e) < from) {
    let y = +e.slice(0, 4), md = e.slice(4) === '-02-29' ? '-02-28' : e.slice(4); do y++; while (Date.parse(`${y}${md}`) < from || (Date.parse(`${y}${md}`) - Date.parse(isDay(up) ? up : T)) / DAY < 200); return { st: 'typo', left, fix: `${y}${md}` };
  }
  return { st: left < 0 ? 'over' : left <= 30 ? 'soon' : 'ok', left };
}
module.exports = { all, folders, clear, expiryOf };
