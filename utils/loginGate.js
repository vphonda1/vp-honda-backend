// ════════════════════════════════════════════════════════════════════════════
// utils/loginGate.js — 🔓 login के ताले: कितनी देर रुकना है, किस पर लगा है, और मालिक का उसे हटाना 🆕
// ════════════════════════════════════════════════════════════════════════════
// ग्राहक का code: एक घंटे में पहली 4 बार बिना रुके → उसके बाद हर बार सिर्फ़ 1 मिनट का अंतर → 10 बार पर ताला, जब तक घंटा पूरा न हो.
//   (पहले 4 बार के बाद सीधे 1 घंटे का ताला था.) पूरी तरह खुला नहीं छोड़ते: वरना कोई भी किसी के नंबर पर लगातार SMS भिजवा सकता है.
// स्टाफ़: 5 बार ग़लत password → 15 मिनट (utils/accounts.js, वही नियम). यहाँ सिर्फ़ मालिक के हटाने का रास्ता.
// ग्राहक वाली गिनती memory में है: server नया चालू हो तो अपने-आप साफ़.
// ════════════════════════════════════════════════════════════════════════════
const C = require('./assistantCore'), MIN = 60000, HOUR = 60 * MIN, FREE = 4, GAP = MIN, MAX = 10;
const M = new Map();                                          // मोबाइल → { t: [समय…], ips: Set, name, ip: { till, why } }
const WHO = new Map();                                        // internet पता → उससे आख़िरी माँगा गया मोबाइल ("code भरें" में नंबर नहीं आता)
const rec = p => { let r = M.get(p); if (!r) { if (M.size > 3000) for (const [k, x] of M) if (!x.t.length || Date.now() - x.t[x.t.length - 1] > HOUR) M.delete(k); r = { t: [], ips: new Set(), name: '', ip: null }; M.set(p, r); } r.t = r.t.filter(x => Date.now() - x < HOUR); return r; };
const seen = (p, ip) => { if (!ip) return; const r = rec(p); if (r.ips.size < 20) r.ips.add(ip); if (WHO.size > 3000) WHO.clear(); WHO.set(ip, p); };
/** कितना रुकना है: 0 = अभी माँग सकते हैं */
function waitOf(r) { const now = Date.now(), n = r.t.length; return n >= MAX ? r.t[n - MAX] + HOUR - now : n >= FREE ? Math.max(0, r.t[n - 1] + GAP - now) : 0; }
/** code माँगा → { ok } या { ok:false, wait, full, first }.  first = ताला अभी-अभी लगा (मालिक को एक बार बताना है) */
function ask(p, ip, name) {
  seen(p, ip); const r = rec(p), wait = waitOf(r); if (name) r.name = name; if (wait <= 0) { r.t.push(Date.now()); r.told = false; return { ok: true }; }
  const full = r.t.length >= MAX, first = full && !r.told; if (full) r.told = true; return { ok: false, wait, full, first };
}
/** एक ही internet से बहुत कोशिश (routes/my.js का limit) → सूची में दिखे */
function ipFull(ip, p, ms) { const who = /^[6-9]\d{9}$/.test(p || '') ? p : WHO.get(ip); if (!who) return; seen(who, ip); rec(who).ip = { till: Date.now() + ms }; }
/** अभी किस-किस ग्राहक पर ताला है */
function locked() {
  const now = Date.now(), out = []; for (const [p] of M) { const r = rec(p), w = waitOf(r), full = r.t.length >= MAX, i = r.ip && r.ip.till > now ? r.ip.till - now : 0; if (w > 0 || i) out.push({ p, name: r.name, left: Math.max(w, i), why: full || i ? 'बहुत बार कोशिश की' : 'अभी-अभी code माँगा, 1 मिनट का अंतर' }); }
  return out.sort((a, b) => b.left - a.left).slice(0, 50);
}
/** मालिक ने हटाया: उस नंबर की गिनती और जिस internet से कोशिश हुई उसकी भी */
function unlock(p) { const r = M.get(p); if (!r) return false; for (const ip of r.ips) for (const n of ['start', 'verify', 'open', 'cap']) C.rateDrop(`my:${n}:${ip}`); M.delete(p); return true; }
const mins = ms => (ms < MIN ? `${Math.max(1, Math.ceil(ms / 1000))} सेकंड` : `${Math.ceil(ms / MIN)} मिनट`);
module.exports = { ask, ipFull, locked, unlock, mins, FREE, MAX };
