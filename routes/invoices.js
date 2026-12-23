const router  = require('express').Router();
const multer  = require('multer');
const upload  = multer({ storage: multer.memoryStorage() });
const path    = require('path');
const fs      = require('fs');
const Invoice = require('../models/Invoice');
const InvoiceTrash = require('../models/InvoiceTrash');
const K = require('../utils/billKey');        // 🆕 bill की पहचान = type + नंबर
const { serial, applyInvoice, revertBills, countMissing, loadParts } = require('../utils/partStock');

// ════════════════════════════════════════════════════════════
// LocalCMapReader — reads .bcmap files from pdfjs-dist package
// Required for Excel PDF Identity-H font decoding
// ════════════════════════════════════════════════════════════
class LocalCMapReader {
  constructor({ baseUrl, isCompressed }) {
    this._dir        = baseUrl;
    this._compressed = isCompressed;
  }
  async fetch({ name }) {
    const file = path.join(this._dir, name + (this._compressed ? '.bcmap' : ''));
    const data = fs.readFileSync(file);
    return {
      cMapData:        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      compressionType: this._compressed ? 1 : 0,
    };
  }
}

// ════════════════════════════════════════════════════════════
// Garbled text detector — pdf-parse often returns garbage
// for Excel PDFs with Identity-H font encoding
// ════════════════════════════════════════════════════════════
const isGarbled = (text) => {
  if (!text || text.trim().length < 30) return true;
  // Must contain recognizable invoice keywords
  const keywords = /invoice|hsn|part|honda|total|gst|cgst|sgst|customer|vehicle|narsinghgarh|vphonda|bhopal|₹/i;
  if (keywords.test(text)) return false;
  // Check Latin character ratio — garbled text has very low ratio
  const latin = (text.match(/[a-zA-Z0-9]/g) || []).length;
  return (latin / text.length) < 0.25;
};

// ════════════════════════════════════════════════════════════
// PDF TEXT EXTRACTION — 3 methods, best to worst
// Method 1: pdfjs-dist + LocalCMapReader (best for Excel PDFs)
// Method 2: pdf-parse (fallback, works for simple PDFs)
// Method 3: OCR via ocr.space API (last resort)
// ════════════════════════════════════════════════════════════
const extractTextFromPDF = async (pdfBuffer, filename) => {

  // ── Method 1: pdfjs-dist with LocalCMapReader ─────────────────────────────
  try {
    const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
    const pdfjsDir  = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const cmapDir   = path.join(pdfjsDir, 'cmaps');

    const uint8 = new Uint8Array(pdfBuffer);
    const pdf   = await pdfjsLib.getDocument({
      data:              uint8,
      CMapReaderFactory: LocalCMapReader,
      cMapUrl:           cmapDir,
      cMapPacked:        true,
      verbosity:         0,
    }).promise;

    let text = '';
    const cells = [];                       // 🆕 हर शब्द की जगह — parts की तालिका सही पढ़ने के लिए
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc   = await page.getTextContent();
      text += tc.items.map(i => i.str).join(' ') + '\n';
      for (const i of tc.items) {
        if (i.str && i.str.trim() && i.transform) cells.push({ p, x: Math.round(i.transform[4] * 10) / 10, y: Math.round(i.transform[5] * 10) / 10, w: Math.round((i.width || 0) * 10) / 10, s: i.str });
      }
    }

    if (text.trim().length > 50 && !isGarbled(text)) {
      console.log(`✅ pdfjs-dist: ${text.length} chars from ${filename}`);
      return { text, cells };
    }
    console.log(`⚠️ pdfjs-dist returned garbled/short text, trying pdf-parse...`);
  } catch (e1) {
    console.warn('⚠️ pdfjs-dist failed:', e1.message);
  }

  // ── Method 2: pdf-parse ───────────────────────────────────────────────────
  // ⚠️ package.json में pdf-parse v2 है, जिसे बुलाने का तरीका बदल चुका है (class PDFParse). यहाँ v1 वाला
  //    तरीका लिखा था, इसलिए यह हर बार फेल होता था. अब दोनों चलते हैं.
  try {
    const lib = require('pdf-parse');
    let got = '';
    if (typeof lib === 'function') got = (await lib(pdfBuffer)).text;
    else {
      const parser = new lib.PDFParse({ data: new Uint8Array(pdfBuffer) });
      try { got = (await parser.getText()).text; } finally { await parser.destroy?.(); }
    }
    if (got && got.trim().length > 50 && !isGarbled(got)) {
      console.log(`✅ pdf-parse: ${got.length} chars from ${filename}`);
      return { text: got };
    }
    console.log(`⚠️ pdf-parse returned garbled/short text, trying OCR...`);
  } catch (e2) {
    console.warn('⚠️ pdf-parse failed:', e2.message);
  }

  // ── Method 3: OCR via ocr.space (सिर्फ़ scan/फ़ोटो वाली PDF यहाँ तक आती है) ──────────
  let why = '';
  try {
    const axios    = require('axios');
    const FormData = require('form-data');
    const form = new FormData();
    form.append('file', pdfBuffer, { filename });
    form.append('apikey', 'K85340860888957');
    form.append('language', 'eng');
    form.append('isOverlayRequired', 'false');
    form.append('detectOrientation', 'true');
    form.append('scale', 'true');

    const res = await axios.post('https://api.ocr.space/parse/image', form, {
      headers: form.getHeaders(),
      timeout: 60000,
    });

    if (res.data && !res.data.IsErroredOnProcessing) {
      const ocrText = (res.data.ParsedResults || []).map(r => r.ParsedText).join('\n');
      if (ocrText && ocrText.trim().length > 50) {
        console.log(`✅ OCR: ${ocrText.length} chars from ${filename}`);
        return { text: ocrText, ocr: true };
      }
    } else why = String(typeof res.data === 'string' ? res.data : [].concat(res.data?.ErrorMessage || '').join(' '));
  } catch (e3) {
    why = String(typeof e3.response?.data === 'string' ? e3.response.data : e3.message);
    console.warn('⚠️ OCR failed:', e3.message);
  }

  // असली वजह बताओ ("all 3 methods failed" से कुछ पता नहीं चलता था)
  const limit = /limit|quota|maximum|\b(403|429)\b/i.test(why);
  const err = new Error(limit ? 'scan/फ़ोटो वाली PDF है, और इन्हें पढ़ने (OCR) की आज की मुफ़्त सीमा ख़त्म हो गई — कल दोबारा चुनें' : 'scan/फ़ोटो वाली PDF है, साफ़ नहीं पढ़ी गई — Excel से दोबारा PDF बनाकर चुनें');
  err.code = limit ? 'ocr-limit' : 'scan';
  throw err;
};

// ════════════════════════════════════════════════════════════
// ROUTES
// ════════════════════════════════════════════════════════════


const isId = (v) => /^[0-9a-fA-F]{24}$/.test(String(v || ''));
const brief = (i) => ({ id: String(i._id), number: String(i.invoiceNumber || ''), type: K.typeOf(i), customer: i.customerName || '', date: K.ymd(i.invoiceDate), total: K.amountOf(i), file: K.isPdf(i) ? i.importedFrom : '', items: K.itemsOf(i).length });

// पुराने bills में invKey नहीं है — server चालू होने के बाद एक बार भर दो (फिर सब खोज index से)
let keysReady = null;
const ensureKeys = () => (keysReady = keysReady || (async () => {
  const old = await Invoice.find({ invKey: { $exists: false } }).select('invoiceNumber invoiceType totals totalAmount amount total grandTotal items.partNo parts.partNo').lean();
  const ops = old.map(i => ({ i, k: K.invKeyOf(i) })).filter(o => o.k)
    .map(({ i, k }) => ({ updateOne: { filter: { _id: i._id }, update: { $set: { invKey: k, invoiceType: K.typeOf(i) } } } }));
  for (let n = 0; n < ops.length; n += 500) await Invoice.bulkWrite(ops.slice(n, n + 500), { ordered: false, timestamps: false });
})().catch(e => { keysReady = null; throw e; }));

/** id या नंबर से bill. एक ही नंबर गाड़ी और पार्ट्स दोनों में हो तो ?type= देखो; न दिया हो तो पार्ट्स वाला */
const findBill = async (id, type) => {
  if (isId(id)) { const d = await Invoice.findById(id); if (d) return d; }
  await ensureKeys();
  const n = K.noKey(id);
  const get = (t) => Invoice.findOne({ invKey: `${t}:${n}` });
  if (type === 'vehicle' || type === 'service') return get(type);
  return (await get('service')) || (await get('vehicle')) || Invoice.findOne({ invoiceNumber: String(id) });
};

router.get('/', async (req, res) => {
  try {
    // ?type=vehicle&lite=1 → सिर्फ़ उसी type के, हल्के रूप में (Veh Sales / Admin के लिए)
    const type = ['vehicle', 'service'].includes(req.query.type) ? req.query.type : '';
    if (type) await ensureKeys();
    let q = Invoice.find(type ? { invoiceType: type } : {}).sort({ createdAt: -1 });
    if (req.query.lite) q = q.select('invoiceNumber invoiceType customerName customerPhone vehicle regNo frameNo invoiceDate totals.totalAmount importedFrom createdAt');
    const list = await q.lean();                                            // lean = तेज़
    if (req.query.lite) return res.json(list);
    res.json(list.map(i => ({ invoiceType: 'service', customerName: '', items: [], totals: {}, ...i })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════
// 🔢 पार्ट्स bill का अगला नंबर — और यह नंबर किसी और के नाम तो नहीं?
//    GET /api/invoices/next-number?no=877&customer=…
//    (random नंबर और गाड़ी के bill इसमें नहीं गिने जाते)
// ════════════════════════════════════════════════════════════
//
// 🆕 गाड़ी के Tax Invoice का नंबर —  ?type=vehicle&frameNo=…&customerId=…
//    1) इस गाड़ी का bill पहले से है → वही नंबर
//    2) Excel (cost_detl) वाला S No, जैसे "SMH/25-26 257"
//    3) नहीं तो सबसे बड़ा नंबर + 1
// ════════════════════════════════════════════════════════════
const SERIAL = /^([A-Z][A-Z0-9/-]*?)[\s/-]*0*(\d+)$/;      // "SMH/25-26 257" → SMH/25-26 , 257
async function nextVehicleNo({ frameNo, customerId }) {
  const list = await Invoice.find({ invKey: /^vehicle:/ }).select('invoiceNumber invKey invoiceType frameNo customerName importedFrom isManualEntry').lean();
  const tail = (f) => String(f || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-6);
  const fr = tail(frameNo);
  const mine = fr.length === 6 && list.find(i => tail(i.frameNo) === fr && !K.isJunkNo(i));
  if (mine) return { next: mine.invoiceNumber, from: 'bill', fromPdf: K.isPdf(mine), id: String(mine._id) };
  const Customer = require('../models/Customer');
  const custs = await Customer.find({ sNo: { $nin: ['', null] } }).select('sNo chassisNo').lean();
  const cu = custs.find(c => String(c._id) === String(customerId || '-')) || (fr.length === 6 && custs.find(c => tail(c.chassisNo) === fr));
  const sNo = String(cu?.sNo || '').trim().toUpperCase();
  if (SERIAL.test(sNo) && !list.some(i => i.invKey === `vehicle:${K.noKey(sNo)}`)) return { next: sNo, from: 'excel' };
  let best = null;
  for (const n of [...list.filter(i => !K.isJunkNo(i)).map(i => i.invoiceNumber), ...custs.map(c => c.sNo)]) {
    const m = String(n || '').trim().toUpperCase().match(SERIAL);
    if (!m) continue;
    // साल वाला prefix (SMH/25-26 → SMH/26-27) बदले तो नए साल का ही गिनो
    const y = m[1].match(/(?:^|\D)(\d{2})-(\d{2})$/), yr = y && Number(y[2]) === Number(y[1]) + 1 ? y[1] : '', num = Number(m[2]);
    if (!best || yr > best.yr || (yr === best.yr && num > best.num)) best = { yr, num, pre: m[1] };
  }
  return { next: best ? `${best.pre} ${best.num + 1}` : '', from: best ? 'next' : 'none' };
}

router.get('/next-number', async (req, res) => {
  try {
    await ensureKeys();
    if (req.query.type === 'vehicle') return res.json(await nextVehicleNo(req.query));
    const list = await Invoice.find({ invKey: /^service:\d+$/ }).select('invoiceNumber invKey importedFrom isManualEntry customerName customerId').lean();
    let max = 0;
    for (const i of list) { if (!K.isJunkNo(i) && !K.isManual(i)) max = Math.max(max, Number(i.invKey.slice(8)) || 0); }
    const k = req.query.no ? `service:${K.noKey(req.query.no)}` : '';
    const t = k && list.find(i => i.invKey === k);
    const mine = t && ((req.query.customerId && String(t.customerId) === String(req.query.customerId)) || (K.nameOf(t) && K.nameOf(t) === K.nameOf({ customerName: req.query.customer })));
    res.json({ next: String(max + 1).padStart(3, '0'), taken: t && !mine ? { customerName: t.customerName || '' } : null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════
// 🧹 दोहरे bill — पहले दिखाओ, फिर मालिक के कहने पर हटाओ (60 दिन वापस ला सकते हैं)
// ════════════════════════════════════════════════════════════
const score = (i) => (K.isJunkNo(i) ? 0 : 1000) + (i.editedAt ? 500 : 0) + (i.parserV ? 200 : 0) + (K.amountOf(i) > 0 ? 50 : 0) + Math.min(40, K.itemsOf(i).length * 4) + (i.frameNo ? 5 : 0) + (i.regNo ? 5 : 0) + (K.phoneOf(i) ? 5 : 0);

const planDuplicates = (all) => {
  const drop = new Map(), clash = [];
  const put = (i, why, keep) => { if (!drop.has(String(i._id))) drop.set(String(i._id), { ...brief(i), why, keep: keep ? `${brief(keep).number}` : '' }); };
  const best = (l) => [...l].sort((a, b) => score(b) - score(a) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0];

  // 1) जिन PDF को पढ़ा ही नहीं जा सका — पुराना import उनका ख़ाली bill बना देता था
  for (const i of all) if (i.importError && !K.amountOf(i) && !K.itemsOf(i).length && !i.editedAt) put(i, 'ख़ाली bill — PDF पढ़ी नहीं गई थी');
  const live = () => all.filter(i => !drop.has(String(i._id)));

  // 2) वही type, वही नंबर दो बार
  const byKey = new Map();
  for (const i of live()) { const k = !K.isJunkNo(i) && K.invKeyOf(i); if (k) byKey.set(k, [...(byKey.get(k) || []), i]); }
  for (const l of byKey.values()) {
    if (l.length < 2) continue;
    const b = best(l);
    for (const i of l) if (i !== b) { if (K.isDifferentBill(b, i)) clash.push([brief(b), brief(i)]); else put(i, 'यही नंबर दो बार', b); }
  }

  // (एक ही गाड़ी के दो bill, नंबर अलग — हटाओ मत, मालिक को दिखाओ)
  const byFrame = new Map();
  for (const i of live()) { const f = !K.isJunkNo(i) && K.typeOf(i) === 'vehicle' && String(i.frameNo || '').toUpperCase(); if (f) byFrame.set(f, [...(byFrame.get(f) || []), i]); }
  for (const l of byFrame.values()) if (l.length > 1 && new Set(l.map(K.invKeyOf)).size > 1) clash.push([brief(l[0]), { ...brief(l[1]), why: 'chassis' }]);

  // 3) random नंबर वाले — जिनका असली bill मौजूद है, या वही PDF कई बार
  //    एक जैसी PDF को पहले छाँट लो (file का नाम / तारीख़ / chassis) ताकि हर bill को हर bill से न मिलाना पड़े
  const bucket = new Map();
  const bKeys = (i) => [`f:${K.fileKey(i.importedFrom)}`, `d:${K.sureDate(i)}`, `c:${i.frameNo || ''}`].filter(k => k.length > 2);
  const pdfs = live().filter(K.isPdf);
  for (const i of pdfs) for (const k of bKeys(i)) bucket.set(k, [...(bucket.get(k) || []), i]);
  const near = (i) => [...new Set(bKeys(i).flatMap(k => bucket.get(k) || []))].filter(o => o !== i && !drop.has(String(o._id)));
  const junk = pdfs.filter(K.isJunkNo).sort((a, b) => score(b) - score(a) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  for (const j of junk) { const g = near(j).find(o => !K.isJunkNo(o) && K.isSamePdf(j, o)); if (g) put(j, `यही bill #${g.invoiceNumber} में है`, g); }
  for (const j of junk) {
    if (drop.has(String(j._id))) continue;
    for (const o of near(j)) if (K.isJunkNo(o) && K.isSamePdf(j, o)) put(o, 'वही PDF दोबारा', j);
  }
  const left = live();
  return {
    drop: [...drop.values()], clash,
    noNumber: left.filter(K.isJunkNo).map(brief),                                     // असली नंबर नहीं पढ़ा गया
    oldRead: left.filter(i => K.isPdf(i) && !i.parserV && !i.editedAt).length,        // पुराने तरीके से पढ़े
  };
};

router.get('/duplicates', async (req, res) => {
  try {
    const all = await Invoice.find().lean();
    const plan = planDuplicates(all);
    const n = (t) => all.filter(i => K.typeOf(i) === t).length;
    res.json({ ...plan, total: all.length, vehicle: n('vehicle'), service: n('service') });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/duplicates/clean', async (req, res) => {
  try {
    const out = await serial(async () => {
      await ensureKeys();
      const ask = new Set((req.body.ids || []).map(String));
      const all = await Invoice.find().lean();
      // screen पुरानी हो सकती है — server फिर से जाँचता है; सिर्फ़ वही हटेगा जो अब भी दोहरा है
      const why = new Map(planDuplicates(all).drop.filter(d => ask.has(d.id)).map(d => [d.id, d.why]));
      const gone = all.filter(i => why.has(String(i._id)));
      const batch = String(Date.now());
      let restored = { items: [] };
      if (gone.length) {
        await InvoiceTrash.insertMany(gone.map(doc => ({ batch, why: why.get(String(doc._id)), doc })));   // पहले सहेजो, फिर हटाओ
        await Invoice.deleteMany({ _id: { $in: gone.map(i => i._id) } });
        restored = await revertBills(gone.map(i => i._id));
      }
      // जो पार्ट्स bill कभी गिने नहीं गए, वे अब गिनती में (stock नहीं छूता)
      const counted = await countMissing(all.filter(i => !why.has(String(i._id)) && K.typeOf(i) === 'service' && !K.isJunkNo(i)));
      return { success: true, removed: gone.length, batch: gone.length ? batch : '', stockBack: restored.items.length, counted };
    });
    res.json(out);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/duplicates/undo', async (req, res) => {
  try {
    const out = await serial(async () => {
      const rows = await InvoiceTrash.find({ batch: String(req.body.batch || '') }).lean();
      let back = 0;
      for (const r of rows) {
        if (await Invoice.findById(r.doc._id).lean()) continue;
        await Invoice.create(r.doc); back++;
      }
      if (rows.length) await InvoiceTrash.deleteMany({ batch: String(req.body.batch) });
      return { success: true, back };
    });
    res.json(out);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════
// 📥 PDF से bill — POST /api/invoices/import   { invoice }
//   added    = नया bill
//   updated  = पहले से था पर ग़लत/अधूरा पढ़ा गया था — उसी को ठीक किया (नया नहीं बना)
//   exists   = पहले से सही है — कुछ नहीं किया
//   conflict = नंबर वही, bill किसी और का — बचाया नहीं, बताया
// parts का stock भी यहीं, एक ही बार.
// ════════════════════════════════════════════════════════════
// एक साथ कई bill आएँ तो यही सूचियाँ हर bill के लिए दोबारा न मँगानी पड़ें
const importCtx = () => {
  const once = (fn) => { let p; return () => (p = p || fn()); }, gone = new Set();
  const keep = (fn) => { const get = once(fn); return async () => (await get()).filter(i => !gone.has(String(i._id))); };
  let parts = once(loadParts);
  return {
    used: (id) => gone.add(String(id)),
    maps: () => parts(),
    freshParts: () => { parts = once(loadParts); },            // stock कहीं और से बदला → parts दोबारा पढ़ो
    junk: keep(() => Invoice.find({ importedFrom: { $nin: ['', null] }, invoiceNumber: /^\d{6}$/ }).lean()),
    forms: keep(() => Invoice.find({ source: 'service-form', invKey: /^service:APP / }).lean()),
    oldPdf: keep(() => Invoice.find({ parserV: { $exists: true, $lt: 3 }, editedAt: { $exists: false } }).select('invoiceNumber invoiceType importedFrom invoiceDate importedAt parserV dateGuessed totals frameNo customerName customerPhone items.partNo').lean()),
  };
};
const sig = (i) => JSON.stringify([i.invKey, i.customerName, i.customerPhone, i.regNo, i.frameNo, i.engineNo, i.vehicle, K.ymd(i.invoiceDate), i.serviceNumber, i.serviceKm, K.amountOf(i), K.itemsOf(i).map(x => [x.partNo, x.description, Number(x.quantity ?? x.qty) || 0])].map(v => v || ''));
const importOne = async (raw, ctx) => {
  const b = { ...(raw || {}) };
  for (const f of ['_id', '__v', 'createdAt', 'updatedAt', 'editedAt', 'rawText', 'customerId']) delete b[f];
  b.invoiceType = K.typeOf(b);
  b.invoiceNumber = String(b.invoiceNumber || '').replace(/\s+/g, ' ').trim();
  b.invKey = K.invKeyOf(b);
  if (!b.invKey || K.isJunkNo(b)) return { code: 400, error: 'invoice नंबर नहीं मिला' };
  await ensureKeys();

  let ex = await Invoice.findOne({ invKey: b.invKey }).lean();
  if (ex && K.isDifferentBill(ex, b)) return { status: 'conflict', type: b.invoiceType, number: b.invoiceNumber, existing: brief(ex), incoming: brief(b) };
  if (!ex) {
    // यही PDF पहले random नंबर से आ चुकी है? → नया bill मत बनाओ, उसी को ठीक करो
    const cand = (await ctx.junk()).filter(i => K.isJunkNo(i) && K.isSamePdf(i, b));
    ex = cand.sort((x, y) => score(y) - score(x))[0] || null;
    // 🆕 यही PDF पहले OCR से पढ़ी गई थी और उसका नंबर ग़लत पढ़ा गया? → उसी bill को सही नंबर दो, दूसरा मत बनाओ
    if (!ex) ex = (await ctx.oldPdf()).find(i => K.typeOf(i) === b.invoiceType && Number(i.parserV) < Number(b.parserV || 0) && K.fileKey(i.importedFrom) === K.fileKey(b.importedFrom) && !K.isPlainFile(b.importedFrom)
      && K.sureDate(i) && K.sureDate(i) === K.sureDate(b) && (!K.amountOf(i) || Math.abs(K.amountOf(i) - K.amountOf(b)) <= 2)) || null;
    // एक गाड़ी एक ही बार बिकती है — वही chassis किसी और नंबर के bill पर है तो दूसरा bill मत बनाओ
    if (!ex && b.invoiceType === 'vehicle' && b.frameNo) {
      const same = await Invoice.findOne({ invKey: /^vehicle:/, frameNo: b.frameNo }).lean();
      if (same) return { status: 'conflict', why: 'chassis', type: b.invoiceType, number: b.invoiceNumber, existing: brief(same), incoming: brief(b) };
    }
  }

  // 🆕 यही सर्विस पहले "🔧 सर्विस फ़ॉर्म" से दर्ज हो चुकी (APP-…)? → उसी bill को असली PDF वाला बनाओ, दूसरा मत जोड़ो
  if (!ex && b.invoiceType === 'service') {
    const day = K.ymd(b.invoiceDate), reg = String(b.regNo || '').toUpperCase().replace(/[\s-]/g, ''), ph = K.phoneOf(b);
    const near = day && (reg || ph) ? (await ctx.forms()).filter(i => Math.abs(Date.parse(K.ymd(i.invoiceDate)) - Date.parse(day)) <= 3 * 864e5
      && ((reg && String(i.regNo || '').toUpperCase().replace(/[\s-]/g, '') === reg) || (ph && K.phoneOf(i) === ph && (!reg || !i.regNo)))) : [];
    if (near.length === 1) {
      const f = near[0], keep = { serviceNumber: b.serviceNumber || f.serviceNumber || null, serviceKm: b.serviceKm || f.serviceKm || 0, regNo: b.regNo || f.regNo, customerId: f.customerId || '' };
      ctx.used(f._id);
      const d = await Invoice.findByIdAndUpdate(f._id, { $set: { ...b, ...keep, parts: [], source: 'pdf', formNo: f.invoiceNumber } }, { new: true }), o = d.toObject ? d.toObject() : d;
      return { status: 'updated', id: String(o._id), type: 'service', number: o.invoiceNumber, was: f.invoiceNumber, stock: await applyInvoice(o, { force: true, maps: await ctx.maps() }) };
    }
  }

  let status, doc;
  const was = ex ? sig(ex) : '';
  if (!ex) { doc = await Invoice.create(b); status = 'added'; }
  else if (!K.isPdf(ex) || ex.editedAt || ex.grandTotal !== undefined) { doc = ex; status = 'exists'; }                 // app में बना / हाथ से सुधारा — मत छुओ
  else if (!K.isJunkNo(ex) && Number(ex.parserV || 0) >= Number(b.parserV || 0)) { doc = ex; status = 'exists'; }
  else {
    ctx.used(ex._id);
    doc = await Invoice.findByIdAndUpdate(ex._id, { $set: { ...b, parts: [], importError: '' } }, { new: true });
    status = 'updated';
  }
  const o = doc.toObject ? doc.toObject() : doc;
  // stock: सिर्फ़ पार्ट्स bill. जॉब कार्ड वाला bill अपना stock ख़ुद काट चुका है.
  let stock = null;
  if (K.typeOf(o) === 'service' && K.isPdf(o)) stock = await applyInvoice(o, { maps: await ctx.maps() });
  else if (K.typeOf(o) === 'vehicle' && status === 'updated') { await revertBills([o._id]); ctx.freshParts(); }
  // नए parser से दोबारा पढ़ा पर कुछ बदला नहीं → "ठीक हुआ" मत गिनो
  if (status === 'updated' && !stock?.changed && sig(o) === was) status = 'exists';
  return { status, id: String(o._id), type: K.typeOf(o), number: o.invoiceNumber, was: status === 'updated' ? brief(ex).number : '', stock };
};

router.post('/import', async (req, res) => {
  try {
    const out = await serial(() => importOne(req.body.invoice, importCtx()));
    if (out.code) return res.status(out.code).json({ error: out.error });
    res.status(out.status === 'added' ? 201 : 200).json(out);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 🆕 25-25 bill एक साथ — हर bill पर अलग request नहीं (सैकड़ों PDF मिनटों में).  { invoices: [] } → { results: [] } उसी क्रम में
router.post('/import-batch', async (req, res) => {
  try {
    const list = Array.isArray(req.body.invoices) ? req.body.invoices.slice(0, 50) : [];
    const results = await serial(async () => {
      const ctx = importCtx(), out = [];
      for (const inv of list) {
        try { out.push(await importOne(inv, ctx)); }
        catch (e) { out.push({ code: 500, error: e.message }); }          // एक bill की गड़बड़ से बाक़ी न रुकें
      }
      return out;
    });
    res.json({ results });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/:id', async (req, res) => {
  try {
    const inv = await findBill(req.params.id, req.query.type);
    if (!inv) return res.status(404).json({ error: 'Not found' });
    res.json(inv);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', async (req, res) => {
  try {
    const out = await serial(async () => {
      const body = { ...req.body };
      delete body._id;
      if (!body.invoiceNumber) return { doc: await Invoice.create(body) };
      body.invoiceNumber = String(body.invoiceNumber).trim();
      body.invoiceType = K.typeOf(body);
      body.invKey = K.invKeyOf(body);
      await ensureKeys();
      // किसी फ़ोन में पुराना app खुला हो तो उसका random-नंबर वाला import यहाँ रुकेगा
      if (K.isPdf(body) && !body.parserV) {
        if (K.isJunkNo(body)) return { err: 'invoice नंबर नहीं मिला — app refresh करके दोबारा import करें' };
        const ex = await Invoice.findOne({ invKey: body.invKey });
        if (ex) return { doc: ex };
      }
      // 🏍️ app से बना गाड़ी का bill: एक गाड़ी = एक bill, एक नंबर = एक गाड़ी
      if (body.invoiceType === 'vehicle' && !K.isPdf(body) && body.frameNo) {
        const same = (a, b) => String(a || '').toUpperCase().slice(-6) === String(b || '').toUpperCase().slice(-6);
        const ex = await Invoice.findOne({ invKey: body.invKey }).lean();
        if (ex && ex.frameNo && !same(ex.frameNo, body.frameNo)) return { code: 409, err: `bill #${body.invoiceNumber} पहले से ${ex.customerName || 'किसी और'} के नाम है — दूसरा नंबर डालें` };
        if (ex && K.isPdf(ex)) return { doc: ex };                             // आपकी असली PDF वाला bill है — उसे मत बदलो
        if (!ex) {
          const mine = await Invoice.findOne({ invKey: /^vehicle:/, frameNo: new RegExp(String(body.frameNo).slice(-6).replace(/[^A-Za-z0-9]/g, '.') + '$', 'i') }).lean();
          if (mine) return { code: 409, err: `इस गाड़ी का bill पहले से #${mine.invoiceNumber} है — वही नंबर रखें` };
        }
      }
      const doc = await Invoice.findOneAndUpdate({ invKey: body.invKey }, { $set: body }, { upsert: true, new: true, setDefaultsOnInsert: true });
      if (K.isManual(body)) await applyInvoice(doc.toObject ? doc.toObject() : doc, { force: true });     // हाथ से बना bill भी stock से कटे
      return { doc };
    });
    if (out.err) return res.status(out.code || 422).json({ error: out.err });
    res.status(201).json(out.doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.put('/:id', async (req, res) => {
  try {
    const out = await serial(async () => {
      const old = await findBill(req.params.id, req.query.type);
      if (!old) return { code: 404, error: 'Not found' };
      const o = old.toObject ? old.toObject() : old;
      const body = { ...req.body };
      for (const f of ['_id', '__v', 'createdAt', 'updatedAt', 'invKey']) delete body[f];
      const next = { ...o, ...body };
      body.invoiceType = K.typeOf(next);
      body.invKey = K.invKeyOf({ ...next, invoiceType: body.invoiceType });
      body.editedAt = new Date().toISOString();                              // हाथ से सुधारा — import इसे नहीं बदलेगा
      if (body.invKey && body.invKey !== (o.invKey || K.invKeyOf(o))) {
        const clash = await Invoice.findOne({ invKey: body.invKey }).lean();
        if (clash && String(clash._id) !== String(o._id)) return { code: 409, error: `इस type में bill #${next.invoiceNumber} पहले से है (${clash.customerName || '—'})` };
      }
      if (!body.invKey) delete body.invKey;
      const doc = await Invoice.findByIdAndUpdate(o._id, { $set: body }, { new: true });
      if (body.invoiceType === 'vehicle') await revertBills([o._id]);
      else if (Array.isArray(body.items)) await applyInvoice(doc.toObject ? doc.toObject() : doc, { force: !K.isPdf(o) });   // मात्रा बदली → stock में सिर्फ़ फ़र्क़
      return { doc };
    });
    if (out.code) return res.status(out.code).json({ error: out.error });
    res.json(out.doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const out = await serial(async () => {
      const inv = await findBill(req.params.id, req.query.type);
      if (!inv) return null;
      await Invoice.findByIdAndDelete(inv._id);
      return revertBills([inv._id]);                                         // उसके parts stock में वापस
    });
    if (!out) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true, stockBack: out.items });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clear', async (req, res) => {
  try {
    const { type } = req.body;
    const n = await serial(async () => {
      const all = await Invoice.find().select('invoiceType totals totalAmount amount total grandTotal items.partNo parts.partNo').lean();
      const ids = all.filter(i => (type === 'vehicle' || type === 'service' ? K.typeOf(i) === type : true)).map(i => i._id);
      if (!ids.length) return 0;
      await Invoice.deleteMany({ _id: { $in: ids } });
      await revertBills(ids);
      return ids.length;
    });
    res.json({ success: true, deleted: n });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/sync', async (req, res) => {
  try {
    const list = req.body.invoices || req.body;
    if (!Array.isArray(list)) return res.status(400).json({ error: 'Array required' });
    await Invoice.deleteMany({});
    if (list.length) await Invoice.insertMany(list, { ordered: false });
    keysReady = null;                                                        // नए bills की पहचान फिर से भरो
    res.json({ success: true, count: list.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ════════════════════════════════════════════════════════════
// POST /api/invoices/parse-pdf
// Returns full raw text → frontend parseVPHondaInvoice() parses it
// ════════════════════════════════════════════════════════════
router.post('/parse-pdf', upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No PDF uploaded' });
    console.log(`\n📄 ${req.file.originalname} (${req.file.size} bytes)`);

    const { text, cells, ocr } = await extractTextFromPDF(req.file.buffer, req.file.originalname);
    res.json({ success: true, text, cells, ocr: !!ocr, filename: req.file.originalname });

  } catch (err) {
    console.error('❌ parse-pdf:', err.message);
    res.status(err.code ? 422 : 500).json({ error: err.message, code: err.code || '' });
  }
});

module.exports = router;
module.exports.nextVehicleNo = nextVehicleNo;        // 🆕 बिक्री फ़ॉर्म का अगला S No
module.exports.planDuplicates = planDuplicates;      // सहायक भी यही गिनती बताए