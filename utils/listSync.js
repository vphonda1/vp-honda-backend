// ════════════════════════════════════════════════════════════════════════════
// utils/listSync.js — 🆕 पूरी सूची भेजने वाले पेज (Quotation, पुरानी गाड़ियाँ): मिटाकर नहीं, मिलाकर
// ════════════════════════════════════════════════════════════════════════════
// पहले: सब मिटाओ → भेजी हुई सूची डालो. किसी फ़ोन की पुरानी सूची दूसरे फ़ोन की नई entry मिटा देती थी.
// अब:   स्टाफ़  → सिर्फ़ नई entry जुड़ती है; पुरानी न बदलती है, न हटती है (extra: वह खाना जो स्टाफ़ बढ़ा सकता है)
//       मालिक → बदली हुई बदलती है, `gone` में भेजी हुई ही हटती है
// ════════════════════════════════════════════════════════════════════════════
const HEX = /^[0-9a-f]{24}$/i;
const SKIP = new Set(['_id', '__v', 'createdAt', 'updatedAt']);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** likeOf(row) → वही entry पहचानने की चाबी (पुराने record जिनमें id नहीं बची) ; extra(old, row) → स्टाफ़ का बदलाव या null */
async function mergeList(Model, rows, { staff = false, gone = [], likeOf = () => '', extra = null } = {}) {
  const old = await Model.find({}).lean(), byOid = new Map(), byId = new Map(), byLike = new Map(), used = new Set();
  for (const o of old) {
    byOid.set(String(o._id), o);
    if (o.id !== undefined && o.id !== null && o.id !== '') byId.set(String(o.id), o);
    const k = likeOf(o); if (k && !byLike.has(k)) byLike.set(k, o);
  }
  const has = v => v !== undefined && v !== null && v !== '';
  const find = r => (has(r._id) && byOid.get(String(r._id))) || (has(r.id) && (byId.get(String(r.id)) || byOid.get(String(r.id)))) || null;
  const fresh = [], ops = []; let kept = 0;
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    let o = find(r);
    if (!o && has(r._id) && HEX.test(String(r._id))) continue;                       // सर्वर से आई थी, अब वहाँ नहीं — किसी ने हटा दी; वापस मत लाओ
    if (!o) { const l = byLike.get(likeOf(r)); if (l && !used.has(String(l._id))) o = l; }
    if (!o) { const { _id, __v, ...b } = r; fresh.push(b); continue; }
    if (used.has(String(o._id))) continue;
    used.add(String(o._id));
    let set = {};
    if (staff) { set = (extra && extra(o, r)) || {}; } else for (const [k, v] of Object.entries(r)) if (!SKIP.has(k) && !same(o[k], v)) set[k] = v;
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: o._id }, update: { $set: set } } }); else kept++;
  }
  if (fresh.length) await Model.insertMany(fresh);
  if (ops.length) await Model.bulkWrite(ops, { ordered: false });
  let removed = 0;
  if (!staff) {
    const ids = (Array.isArray(gone) ? gone : []).map(g => byOid.get(String(g)) || byId.get(String(g))).filter(Boolean).map(o => o._id);
    if (ids.length) { await Model.deleteMany({ _id: { $in: ids } }); removed = ids.length; }
  }
  return { added: fresh.length, updated: ops.length, removed, kept };
}
module.exports = { mergeList };
