// ════════════════════════════════════════════════════════════════════════════
// utils/sopDay.js — 📋 शाम का काम: 6:45 पर स्टाफ़ को याद, 7 बजे मालिक को पूरी टीम का पन्ना 🆕
// ════════════════════════════════════════════════════════════════════════════
//   6:45  जिनकी रिपोर्ट जमा नहीं हुई, उन सबको फ़ोन पर सूचना + ईमेल
//   7:00  मालिक को फ़ोन पर सूचना (दबाते ही A4 पन्ना) + ईमेल में पूरी टीम का ब्योरा
//   बाद में कोई जमा करे तो मालिक को उसकी अलग सूचना
// एक दिन में एक ही बार: database में key "sent:remind:<दिन>" / "sent:day:<दिन>" (दो server हों तब भी).
// मुफ़्त Render 15 मिनट में सो जाता है: Vercel cron शाम को जगाता है, फिर 6:10 से 7:05 तक यह ख़ुद को जगाए रखता है.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const Sop = require('../models/SopEntry'), N = require('./notify'), L = require('./sopLabels');

const REMIND = 18 * 60 + 45, REPORT = 19 * 60, REMIND_END = 19 * 60 + 30, REPORT_END = 23 * 60;
const APP = () => 'https://vp-honda-frontend.vercel.app';
const now = (ms = Date.now()) => { const d = new Date(ms + 330 * 60000); return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dmy = d => d.split('-').reverse().join('-');
const isIn = s => s.reports.some(r => r.status === 'submitted');
/** यह काम आज पहली बार? (key unique है, इसलिए दूसरा कोई नहीं कर पाएगा) */
const claim = async (what, day) => { try { await Sop.create({ key: `sent:${what}:${day}`, kind: 'sent', date: day }); return true; } catch (e) { if (e.code === 11000) return false; throw e; } };
const team = day => require('../routes/sop').teamDay(day);
async function mails(ids) { const S = mongoose.models.Staff, l = S ? await S.find({ active: { $ne: false } }).select('staffId email').lean() : []; return new Map(l.filter(s => ids.includes(String(s.staffId ?? s._id)) && s.email).map(s => [String(s.staffId ?? s._id), s.email])); }

async function remind(day) {
  const left = (await team(day)).filter(s => !isIn(s)); if (!left.length) return { left: 0 };
  const to = await mails(left.map(s => s.id)), A = require('./accounts');
  const [push, mail] = await Promise.all([
    N.push(left.map(s => s.id), '📋 आज का काम भर दें', 'दुकान छोड़ने से पहले फ़ॉर्म भरकर "जमा करें" दबाएँ। आज नहीं भरा तो 1 चेतावनी लगेगी और कल हाज़िरी नहीं खुलेगी।', '/sop?tab=report', `vph-sop-${day}`),
    Promise.all(left.filter(s => to.has(s.id)).map(s => A.sendMail(to.get(s.id), s.name, 'आज का काम भर दें, 7 बजे से पहले', ['आपकी आज की दैनिक रिपोर्ट अभी जमा नहीं हुई है।', 'दुकान छोड़ने से पहले ऐप में अपना फ़ॉर्म भरें और "मालिक को जमा करें" दबाएँ। 7 बजे पूरी टीम का काम मालिक के पास पहुँचता है।', `फ़ॉर्म यहाँ खुलेगा: ${APP()}/sop?tab=report`]))),
  ]);
  return { left: left.length, push, mail: mail.filter(Boolean).length };
}

const val = (t, v) => (v === undefined || v === null || String(v).trim() === '' ? '' : t === 'yn' ? (v === 'yes' ? 'हाँ' : 'नहीं') : t === 'money' ? `₹${Number(v).toLocaleString('en-IN')}` : String(v));
function html(day, T, noMail) {
  const one = s => {
    const r = s.reports.find(x => x.formKey === s.role) || s.reports[0], f = L[r?.formKey || s.role], d = r?.data || {}, a = s.attendance, ok = isIn(s), left = s.tasks.filter(t => t.status !== 'completed');
    const rows = (f?.items || []).map(([k, l, t]) => [l, val(t, d.items?.[k]?.v), d.items?.[k]?.note]).filter(x => x[1] !== '');
    return `<div style="border:1px solid #cbd5e1;margin:0 0 12px"><div style="background:#eef2f7;padding:7px 10px"><b>${esc(s.name)}</b> ${esc(f?.label || s.position)} <b style="color:${ok ? '#166534' : '#b91c1c'}">${ok ? 'रिपोर्ट जमा' : r ? 'रिपोर्ट अधूरी' : 'रिपोर्ट नहीं भरी'}</b>${a?.in ? `, आए ${esc(String(a.in).slice(0, 5))}` : ', हाज़िरी नहीं'}</div>
${rows.length ? `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([l, v, n]) => `<tr><td style="padding:4px 10px;border-top:1px solid #e2e8f0;color:#475569;width:50%">${esc(l)}</td><td style="padding:4px 10px;border-top:1px solid #e2e8f0"><b>${esc(v)}</b>${n ? ` ${esc(n)}` : ''}</td></tr>`).join('')}</table>` : ''}
${r || s.tasks.length ? `<div style="padding:6px 10px;font-size:14px;border-top:1px solid #e2e8f0">${d.extra?.work ? `<div><b>काम:</b> ${esc(d.extra.work)}</div>` : ''}${(d.free || []).map(x => `<div><b>${esc(x.l)}</b>${x.v ? `: ${esc(x.v)}` : ''}${x.st ? ` (${L.YN[x.st]})` : ''}</div>`).join('')}${Object.keys(d.feel || {}).length ? `<div>${Object.entries(d.feel).map(([k, v]) => `${esc(L.FEEL[k] || k)}: <b>${L.YN[v]}</b>`).join(' &nbsp; ')}</div>` : ''}${r && f ? `<div>चेकलिस्ट ${Object.values(d.checks || {}).filter(Boolean).length}/${f.checks}</div>` : ''}${s.tasks.length ? `<div>दिए हुए काम: ${s.tasks.length - left.length} पूरे, ${left.length} बाक़ी${left.length ? ` (${left.map(t => esc(t.title)).join(', ')})` : ''}</div>` : ''}</div>` : ''}</div>`;
  };
  return `<div style="font-family:Arial,sans-serif;max-width:680px;color:#0f172a"><h2 style="margin:0 0 4px">V P HONDA: टीम का दिन, ${dmy(day)}</h2><p style="margin:0 0 12px">कुल ${T.length} में से <b>${T.filter(isIn).length}</b> ने रिपोर्ट जमा की। <a href="${APP()}/sop?tab=team&sheet=1&date=${day}">A4 पन्ना (PDF) खोलें</a></p>${T.map(one).join('')}</div>`
    + (noMail.length ? `<p style="font-family:Arial,sans-serif;font-size:13px;color:#475569">इनका ईमेल Staff पेज पर नहीं भरा, इसलिए याद सिर्फ़ फ़ोन पर गई: ${noMail.map(esc).join(', ')}</p>` : '');
}
async function report(day) {
  const T = await team(day); if (!T.length) return { team: 0 };
  const A = require('./accounts'), to = await A.ownerMail(), have = await mails(T.map(s => s.id)), miss = T.filter(s => !isIn(s)), n = T.length - miss.length, url = `/sop?tab=team&sheet=1&date=${day}`;
  const body = miss.length ? `रिपोर्ट नहीं आई: ${miss.map(s => s.name).join(', ')}` : 'सबकी रिपोर्ट आ गई। दबाएँ, पूरा पन्ना खुलेगा।';
  const push = await N.push(['admin-1'], `📄 टीम का दिन: ${n}/${T.length} रिपोर्ट जमा`, body, url, `vph-team-${day}`);
  let mail = false; if (to) try { await A.sendCustom({ to, name: 'VP Honda', subject: `टीम का दिन ${dmy(day)}: ${n}/${T.length} रिपोर्ट जमा`, html: html(day, T, T.filter(s => !have.has(s.id)).map(s => s.name)), text: `${n}/${T.length} रिपोर्ट जमा। ${body} ${APP()}${url}` }); mail = true; } catch (e) { console.error('[sop-day] ईमेल', e.why || e.message); }
  return { team: T.length, n, push, mail };
}

let busy = false;
async function tick(ms) {
  const { day, min } = now(ms); if (busy || min < REMIND || min >= REPORT_END || mongoose.connection.readyState !== 1) return null;
  busy = true; const out = {};
  try {
    if (min < REMIND_END && await claim('remind', day)) { out.remind = await remind(day); console.log('[sop-day] 6:45', out.remind); }
    if (min >= REPORT) {      // याद देर से गई हो (server सोया था) तो स्टाफ़ को भरने के 10 मिनट मिलें
      const r = await Sop.findOne({ key: `sent:remind:${day}` }).select('createdAt').lean(), wait = r && now(+r.createdAt).min > REPORT - 5 && min < now(+r.createdAt).min + 10;
      if (!wait && await claim('day', day)) { out.day = await report(day); console.log('[sop-day] 7:00', out.day); }
    }
  } catch (e) { console.error('[sop-day]', e.message); } finally { busy = false; }
  return out;
}
/** 7 बजे का पन्ना जा चुका और अब किसी ने जमा की */
async function late(date, sid, name) {
  try { const { day } = now(); if (date === day && await Sop.exists({ key: `sent:day:${day}` })) await N.push(['admin-1'], `📋 ${name} ने रिपोर्ट जमा की`, 'दबाएँ, पूरी टीम का ताज़ा पन्ना खुलेगा।', `/sop?tab=team&sheet=1&date=${day}`, `vph-late-${day}-${sid}`); } catch (e) { console.error('[sop-day]', e.message); }
}
function start() {
  setInterval(() => tick(), 60000).unref?.();
  const self = process.env.RENDER_EXTERNAL_URL;
  if (self) setInterval(() => { const { min } = now(); if (min >= 18 * 60 + 10 && min <= 19 * 60 + 5) fetch(`${self}/api/push/health`).catch(() => {}); }, 8 * 60000).unref?.();
}
module.exports = { tick, late, start, html };
