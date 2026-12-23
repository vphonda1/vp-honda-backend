// ════════════════════════════════════════════════════════════════════════════
// routes/reminderPush.js — 🔔 रिमाइंडर का सहारा और जाँच 🆕
// server.js:  app.use('/api/reminder-push', reminderPush.router);  +  reminderPush.start();
//
//   POST /run?slot=N       — Vercel कहे तो भेजो (दोहराव database रोकता है)
//   GET  /status?deviceId= — आज कौन-सा रिमाइंडर कब गया, कितने फ़ोन जुड़े
//   POST /test {deviceId}  — सिर्फ़ उसी फ़ोन पर एक जाँच notification
//
// start(): server जागा हो तो हर 10 मिनट देखता है कि कोई समय छूटा तो नहीं.
//          server को जगाता नहीं — मुफ़्त घंटे नहीं कटते.
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const mongoose = require('mongoose');
const webpush  = require('web-push');              // VAPID server.js में set है
const S        = require('../utils/reminderSender');

const db = () => { const d = mongoose.connection.db; if (!d || mongoose.connection.readyState !== 1) throw new Error('database अभी नहीं खुला'); return d; };
let busy = null;
function run(opts) {                                // एक साथ दो बार नहीं
  if (!busy) busy = S.runReminders(db(), webpush, { source: 'render', ...opts }).finally(() => { busy = null; });
  return busy;
}
const leaves = () => require('./leaves').nudge();       // 🆕 🌴 छुट्टी पर फ़ैसला बाक़ी → जिसके पास रुकी है उसे याद
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('[reminder-push]', e.message); res.status(503).json({ ok: false, error: 'सर्वर अभी तैयार नहीं — 1 मिनट बाद देखें' }); } };

router.post('/run', wrap(async (req, res) => {
  leaves();
  res.json(await run({ slot: Number(req.query.slot) || null, note: req.query.note === 'vercel-db' ? 'vercel-db' : '' }));
}));
router.get('/status', wrap(async (req, res) => res.json(await S.statusOf(db(), String(req.query.deviceId || '')))));
router.post('/test', wrap(async (req, res) => {
  const deviceId = String(req.body?.deviceId || '');
  if (!deviceId) return res.status(400).json({ error: 'deviceId ज़रूरी है' });
  const subs = (await S.activeSubs(db())).filter(s => s.deviceId === deviceId);
  if (!subs.length) return res.status(404).json({ error: 'यह फ़ोन जुड़ा नहीं है — पहले "चालू करें" दबाएँ' });
  const out = await S.pushTo(db(), webpush, subs, { title: '✅ रिमाइंडर इस फ़ोन पर चालू हैं', body: 'यह server से आई है — app बंद हो तब भी ऐसे ही आएगी।', url: '/reminders', tag: `vph-test-${Date.now()}` });
  res.json({ ok: out.sent > 0, ...out });
}));

function start() {
  const tick = async () => {
    if (mongoose.connection.readyState !== 1) return;
    leaves();
    try { const r = await run({}); if (r.mode === 'sent') console.log('[reminders] छूटे हुए भेजे:', r.slots, r.sent); }
    catch (e) { console.error('[reminders]', e.message); }
  };
  setTimeout(tick, 20000).unref?.();
  setInterval(tick, 10 * 60000).unref?.();
}
module.exports = { router, start, run };
