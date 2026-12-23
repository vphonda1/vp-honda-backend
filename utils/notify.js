// utils/notify.js — 🔔 🆕 चुने हुए लोगों के फ़ोन पर notification (जन्मदिन, मीटिंग, चैट)
// ids: ['admin-1', '3', …] — मालिक 'admin-1', स्टाफ़ उनका staffId. VAPID की चाबी server.js लगाता है.
const mongoose = require('mongoose');
async function push(ids, title, body, url, tag, extra = {}) {
  try {
    const Sub = mongoose.models.PushSubscription, want = [...new Set((ids || []).map(String))].filter(Boolean); if (!Sub || !want.length) return 0;
    const subs = await Sub.find({ userId: { $in: want } }).select('endpoint keys').lean(), web = require('web-push');
    const payload = JSON.stringify({ title, body, url, tag: tag || `vph-${Date.now()}`, icon: '/icons/icon-192x192.png', badge: '/icons/icon-96x96.png', ...extra });
    const r = await Promise.allSettled(subs.map(s => web.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 86400, urgency: 'high', timeout: 10000 })));
    const dead = subs.filter((_, i) => r[i].status === 'rejected' && [404, 410].includes(r[i].reason?.statusCode)).map(s => s.endpoint); if (dead.length) await Sub.deleteMany({ endpoint: { $in: dead } }).catch(() => {});
    return r.filter(x => x.status === 'fulfilled').length;
  } catch (e) { console.error('[notify]', e.message); return 0; }
}
/** किस-किस के फ़ोन पर notification चालू है */
async function phones() { const Sub = mongoose.models.PushSubscription; return new Set(Sub ? (await Sub.find({}).select('userId').lean()).map(s => String(s.userId || '')) : []); }
module.exports = { push, phones };
