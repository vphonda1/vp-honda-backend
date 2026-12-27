// routes/documents.js — VP Honda Document Vault API
// 🆕 sent-log routes जोड़े (भेजा गया रिकॉर्ड, सभी devices पर)
// 🆕 VERSION-2026-08-17: PUT route जोड़ा (compressed PDF से replace करने के लिए)
//    + पुरानी बड़ी file Cloudinary से अपने-आप delete (storage नहीं भरेगा)
const express  = require('express');
const router   = express.Router();
const VpDoc    = require('../models/VpDocument');
const SentLog  = require('../models/VpDocSentLog');
const DF       = require('../utils/docFolders');       // 🆕 ⚡ सूची याद; काग़ज़ बदलते ही ताज़ा
router.use((req, res, next) => { if (req.method !== 'GET' && !/sent-log/.test(req.path)) res.on('finish', DF.clear); next(); });

// ── Cloudinary (वैकल्पिक) ─────────────────────────────────────────────────────
// अगर cloudinary package install है और env में keys हैं, तभी पुरानी file delete होगी।
// नहीं है तो कुछ नहीं टूटेगा — बस purani file Cloudinary पर पड़ी रहेगी।
let cloudinary = null;
try {
  if (process.env.CLOUDINARY_API_SECRET) {
    cloudinary = require('cloudinary').v2;
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key:    process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });
    console.log('[documents] Cloudinary cleanup ready');
  }
} catch (e) {
  console.log('[documents] Cloudinary cleanup off:', e.message);
}

// Cloudinary URL से public_id निकालें
// जैसे: https://res.cloudinary.com/xx/image/upload/v1712/vp-honda-docs/abc.pdf
//   →   { publicId: 'vp-honda-docs/abc', resourceType: 'image' }
function parseCloudinaryUrl(url) {
  try {
    if (!url || !url.includes('res.cloudinary.com')) return null;
    const m = url.match(/\/(image|raw|video)\/upload\/(.+)$/);
    if (!m) return null;
    let path = m[2]
      .replace(/^v\d+\//, '')            // version हटाएं
      .replace(/^[^/]*[,_][^/]*\//, '')  // transformation हो तो हटाएं
      .replace(/\.[a-zA-Z0-9]+$/, '');   // extension हटाएं
    return { publicId: path, resourceType: m[1] };
  } catch { return null; }
}

async function destroyAsset(url) {
  if (!cloudinary || !url) return false;
  const p = parseCloudinaryUrl(url);
  if (!p) return false;
  try {
    const r = await cloudinary.uploader.destroy(p.publicId, { resource_type: p.resourceType, invalidate: true });
    console.log('[documents] purani file delete:', p.publicId, r.result);
    return r.result === 'ok';
  } catch (e) {
    console.warn('[documents] delete fail:', e.message);
    return false;
  }
}

// ── GET all (fileData के बिना — list तेज़ रहे) ────────────────────────────────
router.get('/', async (req, res) => {
  try {
    res.json(await DF.all());
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── 🆕 "भेजा गया" रिकॉर्ड (Insurance / RTO / SU Tax) ───────────────────────────
// ⚠️ ये routes '/:id' से ऊपर रहने चाहिए, वरना 'sent-log' को id समझ लिया जाएगा।
// GET  /api/documents/sent-log  → { "<fKey>|<kind>": { count, last, files }, ... }
router.get('/sent-log', async (req, res) => {
  try {
    const rows = await SentLog.find({}).lean();
    const out = {};
    for (const r of rows) out[`${r.fKey}|${r.kind}`] = { count: r.count || 0, last: r.last, files: r.files || 0, history: r.history || [] };
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/documents/sent-log  body: { fKey, kind: 'ins'|'rto'|'su'|'disk', inc?: 0|1, files?, count?, history? }
//   inc     → गिनती इतनी बढ़ाओ (डिफ़ॉल्ट 1) और इस पल की तारीख़-समय history में जोड़ो
//   count   → (पुराना local रिकॉर्ड sync करने के लिए) गिनती कम से कम इतनी कर दो
//   history → (उसी sync के साथ) पुरानी तारीख़ें, जो पहले से न हों वही जुड़ेंगी
router.post('/sent-log', async (req, res) => {
  try {
    const { fKey, kind, inc, files, count, last, history } = req.body || {};
    if (!fKey || !['ins', 'rto', 'su', 'disk'].includes(kind)) return res.status(400).json({ error: 'fKey / kind गलत है' });
    const upd = { $set: {}, $setOnInsert: {} };
    if (typeof files === 'number') upd.$set.files = files;
    const when = last ? new Date(last) : new Date();
    upd.$set.last = isNaN(when.getTime()) ? new Date() : when;
    if (typeof count === 'number') {
      upd.$max = { count: Math.max(0, Math.floor(count)) };
      const old = (Array.isArray(history) ? history : []).map(h => new Date(h)).filter(d => !isNaN(d.getTime())).slice(-50);
      if (old.length) upd.$addToSet = { history: { $each: old } };
    } else {
      upd.$inc = { count: inc === 0 ? 0 : 1 };
      if (inc !== 0) upd.$push = { history: { $each: [upd.$set.last], $slice: -50 } };
    }
    if (!Object.keys(upd.$setOnInsert).length) delete upd.$setOnInsert;
    const row = await SentLog.findOneAndUpdate({ fKey, kind }, upd, { new: true, upsert: true }).lean();
    res.json({ count: row.count || 0, last: row.last, files: row.files || 0, history: row.history || [] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── GET single (fileData के साथ) ─────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const doc = await VpDoc.findById(req.params.id).lean();
    if (!doc) return res.status(404).json({ error: 'Not found' });
    if (/^https?:/.test(doc.fileUrl || '')) delete doc.fileData;      // पता है तो भारी copy साथ मत भेजो
    res.json(doc);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── POST save ────────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const doc = new VpDoc(req.body);
    await doc.save();
    const { fileData, ...rest } = doc.toObject();
    res.status(201).json(rest);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── 🆕 PUT update ────────────────────────────────────────────────────────────
// इसी से compressed (छोटी) PDF पुरानी बड़ी file की जगह ले लेती है।
// body में oldFileUrl आए तो वो file Cloudinary से भी हटा दी जाती है।
router.put('/:id', async (req, res) => {
  try {
    const { oldFileUrl, ...updates } = req.body || {};

    // सिर्फ इन्हीं fields को बदलने दें (सुरक्षा)
    const allowed = [
      'fileUrl', 'fileData', 'fileType', 'fileName', 'storageType', 'compressedKB',
      'customerName', 'customerPhone', 'aadharNo', 'vehicleModel', 'chassisNo',
      'nomineeName', 'hypothecation', 'docType', 'docTypeLabel', 'docIcon', 'expiryDate', 'expiryOff', 'expiryOk', 'notes',
    ];
    const $set = {};
    for (const k of allowed) if (updates[k] !== undefined) $set[k] = updates[k];
    if (!Object.keys($set).length) return res.status(400).json({ error: 'कुछ update करने को नहीं मिला' });
    $set.updatedAt = new Date();

    const was = oldFileUrl ? await VpDoc.findById(req.params.id).select('fileUrl').lean() : null;      // 🆕 वही file हटे जो सच में इसी record की थी
    const doc = await VpDoc.findByIdAndUpdate(req.params.id, { $set }, { new: true })
      .select('-fileData')
      .lean();
    if (!doc) return res.status(404).json({ error: 'Not found' });

    // ✅ पुरानी बड़ी file हटाएं — तभी, जब नई file सचमुच अलग हो
    if (oldFileUrl && was?.fileUrl === oldFileUrl && $set.fileUrl && oldFileUrl !== $set.fileUrl) {
      destroyAsset(oldFileUrl).catch(() => {});   // background में, response रोके बिना
    }

    res.json(doc);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── 🆕 📅 बीमे का साल ग़लत भर गया (2027 की जगह 2026) → सिर्फ़ साल बदलता है, दिन-महीना नहीं. इसलिए स्टाफ़ भी कर सकता है ──
router.post('/:id/year', async (req, res) => {
  try {
    const d = await VpDoc.findById(req.params.id).select('expiryDate').lean(), was = String(d?.expiryDate || '').slice(0, 10), to = String(req.body?.expiryDate || '');
    if (!d) return res.status(404).json({ error: 'यह काग़ज़ नहीं मिला।' });
    const md = x => x.slice(5) === '02-29' ? '02-28' : x.slice(5), y = +to.slice(0, 4) - +was.slice(0, 4);
    if (!/^\d{4}-\d\d-\d\d$/.test(to) || Number.isNaN(Date.parse(to)) || md(to) !== md(was) || y < 1 || y > 6) return res.status(400).json({ error: 'यहाँ सिर्फ़ साल आगे हो सकता है। पूरी तारीख़ मालिक बदल सकते हैं।' });
    res.json(await VpDoc.findByIdAndUpdate(req.params.id, { $set: { expiryDate: to, expiryWas: was, updatedAt: new Date() } }, { new: true }).select('-fileData').lean());
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── DELETE ───────────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  try {
    const doc = await VpDoc.findById(req.params.id).select('fileUrl').lean();
    await VpDoc.findByIdAndDelete(req.params.id);
    if (doc?.fileUrl) destroyAsset(doc.fileUrl).catch(() => {});  // Cloudinary से भी हटे
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
module.exports.destroyAsset = destroyAsset;      // 🆕 पक्का बिल हटे तो उसकी फ़ोटो भी (utils/ownerFiles.js)
