// ════════════════════════════════════════════════════════════════════════════
// utils/billImport.js — 🆕 bill कहाँ जाएगा, कौन-सा पुराना है, नंबर टकराए तो क्या
//
// 🏍️ गाड़ी का Tax Invoice — एक गाड़ी एक ही बार बिकती है
//     पहचान = CHASSIS. उसी chassis की PDF दोबारा आए (या दूसरे नंबर से छपी हो) → वही bill, दूसरा नहीं.
//     नंबर का सच Excel (cost_detl) का S No है:  मार्च 2025 तक 1–88, फिर SMH/25-26 001…
//     (पुराना import "SMH/25-26 088" को सिर्फ़ "88" लिख देता था — इसी से असली #88 टकराता था)
//
// 🔧 पार्ट्स / सर्विस का Tax Invoice — एक गाड़ी के कितने भी (1st, 2nd, 3rd सर्विस…)
//     पहचान = bill नंबर. नंबर का सच Excel की Data_Backup sheet है.
//     एक ही नंबर दो अलग bill पर छपा हो → दोनों रहते हैं, दूसरा "111-2" बनकर. कोई bill छूटता नहीं.
//
// एक batch में सारे bill एक ही बार database से आते हैं (हर bill पर अलग खोज नहीं) — इसलिए तेज़.
// ════════════════════════════════════════════════════════════════════════════
const mongoose        = require('mongoose');
const Invoice         = require('../models/Invoice');
const InvoiceTrash    = require('../models/InvoiceTrash');
const PartConsumption = require('../models/PartConsumption');
const K               = require('./billKey');
const { applyInvoice, revertBills, loadParts } = require('./partStock');

const brief = (i) => ({ id: String(i._id), number: String(i.invoiceNumber || ''), type: K.typeOf(i), customer: i.customerName || '', date: K.ymd(i.invoiceDate), total: K.amountOf(i), file: K.isPdf(i) ? i.importedFrom : '', items: K.itemsOf(i).length });
const score = (i) => (K.isJunkNo(i) ? 0 : 1000) + (i.editedAt ? 500 : 0) + (i.xl ? 300 : 0) + Number(i.parserV || 0) * 50 + (K.sane(i) > 0 ? 50 : 0) + Math.min(40, K.itemsOf(i).length * 4) + (i.frameNo ? 5 : 0) + (i.regNo ? 5 : 0) + (K.phoneOf(i) ? 5 : 0);
const obj = (d) => (d && d.toObject ? d.toObject() : d);

// ── एक बार की तैयारी ────────────────────────────────────────────────────────────
// 1) database में "invoiceNumber एक ही बार" वाला पुराना नियम (unique index) पड़ा था. गाड़ी #62 और पार्ट्स #62 दोनों हो
//    सकते हैं, इसलिए वह हटता है (E11000 duplicate key की जड़ यही थी).   2) पुराने bills में type + नंबर वाली पहचान भरो.
let ready = null;
const ensureKeys = () => (ready = ready || (async () => {
  const c = Invoice.collection;
  if (c && c.indexes) {
    const list = await c.indexes().catch(() => []);
    for (const i of list) if (i.unique && i.key && Object.keys(i.key).join() === 'invoiceNumber') {
      await c.dropIndex(i.name);
      await Promise.resolve(c.createIndex({ invoiceNumber: 1 })).catch(() => {});
      console.log('🔧 invoices: पुराना unique index हटाया —', i.name);
    }
  }
  const old = await Invoice.find({ invKey: { $exists: false } }).select('invoiceNumber invoiceType totals totalAmount amount total grandTotal items.partNo parts.partNo').lean();
  const ops = old.map(i => ({ i, k: K.invKeyOf(i) })).filter(o => o.k)
    .map(({ i, k }) => ({ updateOne: { filter: { _id: i._id }, update: { $set: { invKey: k, invoiceType: K.typeOf(i) } } } }));
  for (let n = 0; n < ops.length; n += 500) await Invoice.bulkWrite(ops.slice(n, n + 500), { ordered: false, timestamps: false });
})().catch(e => { ready = null; throw e; }));
const forgetKeys = () => { ready = null; };
// server चालू होते ही — पहला bill आने का इंतज़ार नहीं
if (mongoose.connection && mongoose.connection.once) mongoose.connection.once('open', () => ensureKeys().catch(e => console.error('invoices index:', e.message)));

// ── एक batch का काग़ज़ ───────────────────────────────────────────────────────────
// ⚠️ Mongoose की query एक ही बार चलती है. इसलिए उसे promise बनाकर याद रखो — query को ही याद रखा था, दूसरे bill पर
//    "Query was already executed" आता था और 25 में से 24 bill गिर जाते थे.
const once = (fn) => { let p = null; return () => (p = p || Promise.resolve().then(fn).then(x => x)); };
// bills की सूची एक मिनट याद रहती है — एक के बाद एक आते batch में 1,200 bill बार-बार न मँगाने पड़ें.
// import के अलावा कहीं और से bill बदले तो cool() — अगली बार ताज़ा सूची
let warm = null;
const cool = () => { warm = null; };
const importCtx = ({ xlNos = null } = {}) => {
  let parts = once(loadParts);
  const ctx = { bills: [], xlNos: xlNos && new Set(xlNos.map(n => `service:${K.noKey(n)}`)), trash: [], batch: String(Date.now()) };
  ctx.load = once(async () => {
    await ensureKeys();
    if (warm && Date.now() - warm.at < 60000) { Object.assign(ctx, { bills: warm.ctx.bills, saleFrame: warm.ctx.saleFrame, saleNo: warm.ctx.saleNo, sales: warm.ctx.sales }); warm = { at: Date.now(), ctx }; return; }
    ctx.bills = await Invoice.find({}).select('-rawText').lean();
    const Customer = require('../models/Customer');
    const cs = await Customer.find({}).select('sNo chassisNo engineNo customerName name price onRoad vehicleModel registrationNo phone mobileNo invoiceDate').lean(); ctx.sales = cs;
    ctx.saleFrame = new Map(); ctx.saleNo = new Map();
    for (const c of cs) {
      const f = K.frameKey(c.chassisNo); if (f) ctx.saleFrame.set(f, [...(ctx.saleFrame.get(f) || []), c]);
      const n = K.noKey(c.sNo); if (n) ctx.saleNo.set(n, c);
    }
    warm = { at: Date.now(), ctx };
  });
  ctx.maps = () => parts();
  ctx.freshParts = () => { parts = once(loadParts); };
  /** Excel / फ़ॉर्म की बिक्री, chassis से */
  ctx.sale = (frame) => {
    const l = (ctx.saleFrame.get(K.frameKey(frame)) || []).filter(c => c.sNo && K.sameFrame({ frameNo: c.chassisNo }, { frameNo: frame }));
    return l.length && new Set(l.map(c => K.noKey(c.sNo))).size === 1 ? l[0] : null;
  };
  ctx.holder = (key, not) => ctx.bills.find(i => (i.invKey || K.invKeyOf(i)) === key && String(i._id) !== String(not?._id || ''));
  ctx.put = (d) => { const k = ctx.bills.findIndex(i => String(i._id) === String(d._id)); if (k >= 0) ctx.bills[k] = d; else ctx.bills.push(d); return d; };
  ctx.save = async (id, set, unset) => ctx.put(obj(await Invoice.findByIdAndUpdate(id, unset ? { $set: set, $unset: unset } : { $set: set }, { new: true }).lean()));
  /** हटाओ मत — 60 दिन तक "वापस लाएँ" में रहे */
  ctx.drop = async (l, why) => {
    if (!l.length) return;
    await InvoiceTrash.insertMany(l.map(doc => ({ batch: ctx.batch, why, doc })));
    await Invoice.deleteMany({ _id: { $in: l.map(i => i._id) } });
    const ids = new Set(l.map(i => String(i._id)));
    ctx.bills = ctx.bills.filter(i => !ids.has(String(i._id)));
    const back = await revertBills([...ids]); if (back.items.length) ctx.freshParts();
    ctx.trash.push(...l.map(i => String(i.invoiceNumber)));
  };
  return ctx;
};

const isOld   = (i, b) => K.isPdf(i) && !i.editedAt && !i.xl && Number(i.parserV || 0) < Number(b.parserV || 0);
const isOurs  = (i) => !!i.editedAt || i.grandTotal !== undefined || (!K.isPdf(i) && i.source !== 'excel');      // ऐप में बना / हाथ से सुधारा — मत छुओ
const freeNo  = (ctx, type, no) => { for (let n = 2; ; n++) { const x = `${no}-${n}`; if (!ctx.holder(`${type}:${K.noKey(x)}`)) return x; } };
const setNo   = (b, no) => { b.invoiceNumber = String(no); b.invKey = K.invKeyOf(b); return b; };
const moveTo  = async (ctx, i, no, more = {}) => {
  const d = await ctx.save(i._id, { invoiceNumber: String(no), invKey: `${K.typeOf(i)}:${K.noKey(no)}`, ...more });
  if (K.typeOf(i) === 'service') await PartConsumption.updateMany({ invoiceId: String(i._id) }, { $set: { invoiceNumber: String(no) } });
  return d;
};

/** नंबर किसी और bill के पास है. वह ग़लत पढ़ा गया था → उसे सही नंबर दो / हटाकर जगह बनाओ. लौटाता है: जगह बनी? */
async function giveWay(ctx, h, b) {
  if (h.editedAt || h.grandTotal !== undefined) return false;
  if (K.typeOf(h) === 'vehicle') {
    const s = ctx.sale(h.frameNo), right = s ? `vehicle:${K.noKey(s.sNo)}` : '';
    if (right && right !== b.invKey) {                                 // Excel बता रहा है कि उसका असली नंबर क्या है
      const other = ctx.holder(right, h);
      if (!other) { await moveTo(ctx, h, s.sNo); return true; }
      if (K.sameFrame(other, h) && K.isPdf(h)) { await ctx.drop([h], `यही गाड़ी bill #${other.invoiceNumber} में है`); return true; }
    }
  }
  const weak = isOld(h, b);
  if (!weak && !(b.xl && !h.xl && (K.isPdf(h) || h.source === 'excel'))) return false;
  await moveTo(ctx, h, freeNo(ctx, K.typeOf(h), h.invoiceNumber), weak ? { needsNo: true } : {});       // इसकी PDF आते ही सही नंबर मिल जाएगा
  return true;
}

const sig = (i) => JSON.stringify([i.invKey, i.customerName, i.customerPhone, i.regNo, i.frameNo, i.engineNo, i.vehicle, i.color, K.ymd(i.invoiceDate), i.serviceNumber, i.serviceKm, K.amountOf(i), K.itemsOf(i).map(x => [x.partNo, Number(x.quantity ?? x.qty) || 0])].map(v => v || ''));
const reply = (status, d, ex, more = {}) => ({ status, id: String(d._id), type: K.typeOf(d), number: d.invoiceNumber, was: status === 'updated' && ex ? String(ex.invoiceNumber || '') : '', ...more });

// ── 🏍️ गाड़ी ───────────────────────────────────────────────────────────────────
async function vehicleBill(b, ctx) {
  const sale = ctx.sale(b.frameNo), notes = [];
  if (sale && K.noKey(sale.sNo) !== K.noKey(b.invoiceNumber)) {          // छपा नंबर Excel से अलग → Excel वाला ही चलेगा
    b.printedNo = b.invoiceNumber; notes.push(`PDF पर #${b.invoiceNumber} छपा है, Excel में इस गाड़ी का नंबर ${sale.sNo} है — वही रखा`);
    setNo(b, sale.sNo);
  }
  const list = ctx.bills.filter(i => K.typeOf(i) === 'vehicle');
  let mine = list.filter(i => K.sameFrame(i, b));
  if (!mine.length) mine = list.filter(i => (!K.frameKey(i.frameNo) || !K.frameKey(b.frameNo) || isOld(i, b)) && !ctx.sale(i.frameNo)
    && (K.isSamePdf(i, b) || (i.invKey === b.invKey && ((K.nameOf(i) && K.nameOf(i) === K.nameOf(b)) || (K.phoneOf(i) && K.phoneOf(i) === K.phoneOf(b))))));
  const ex = mine.sort((x, y) => score(y) - score(x))[0] || null;
  await ctx.drop(mine.filter(i => i !== ex && K.isPdf(i) && !i.editedAt), `एक गाड़ी = एक bill (#${b.invoiceNumber})`);

  if (ex && isOurs(ex)) return reply('exists', ex, ex);
  const h = ctx.holder(b.invKey, ex);
  if (h && !(await giveWay(ctx, h, b))) {
    const no = b.invoiceNumber; setNo(b, freeNo(ctx, 'vehicle', no));
    notes.push(`नंबर ${no} पहले से ${h.customerName || 'दूसरी गाड़ी'} के bill पर है, इसलिए इसे ${b.invoiceNumber} रखा`);
  }
  if (!ex) { const d = ctx.put(obj(await Invoice.create(b))); return reply('added', d, null, { notes }); }
  if (!K.isJunkNo(ex) && Number(ex.parserV || 0) >= Number(b.parserV || 0)) {
    if (sale && ex.invKey !== b.invKey) { const d = await moveTo(ctx, ex, b.invoiceNumber); return reply('updated', d, ex); }
    return reply('exists', ex, ex);
  }
  const was = sig(ex), d = await ctx.save(ex._id, { ...b, parts: [], importError: '' }, { needsNo: 1 });
  if (K.typeOf(ex) !== 'vehicle' || K.itemsOf(ex).length) { await revertBills([d._id]); ctx.freshParts(); }
  return reply(sig(d) === was ? 'exists' : 'updated', d, ex, { notes });
}

// ── 🔧 पार्ट्स / सर्विस ────────────────────────────────────────────────────────────
const day = (i) => Date.parse(K.ymd(i.invoiceDate) || '') || 0;
/** नंबर अलग, पर bill वही: एक ही दिन, एक ही रक़म, एक ही ग्राहक/गाड़ी */
const sameBill = (a, b) => {
  const ta = K.amountOf(a), tb = K.amountOf(b), da = K.sureDate(a), db = K.sureDate(b);
  if (!(ta > 0 && tb > 0 && Math.abs(ta - tb) <= 2 && da && db && Math.abs(Date.parse(da) - Date.parse(db)) <= 864e5)) return false;
  return (K.frameKey(a.frameNo) && K.sameFrame(a, b)) || (!!K.nameOf(a) && K.nameOf(a) === K.nameOf(b)) || (!!K.phoneOf(a) && K.phoneOf(a) === K.phoneOf(b));
};
const sameService = (a, b) => sameBill(a, b) || K.isSamePdf(a, b);

async function serviceBill(b, ctx) {
  const notes = [], svc = () => ctx.bills.filter(i => K.typeOf(i) === 'service');
  // गाड़ी नंबर की जगह बिक्री का S No लिखा है → chassis/गाड़ी वहीं से (सर्विस का इतिहास एक गाड़ी पर जुड़े)
  const s = b.saleNo && ctx.saleNo.get(K.noKey(b.saleNo));
  if (s && !K.frameKey(b.frameNo)) { b.frameNo = String(s.chassisNo || '').toUpperCase(); if (!b.engineNo) b.engineNo = String(s.engineNo || '').toUpperCase(); }

  let ex = ctx.holder(b.invKey);
  if (ex && !ex.needsNo && !K.isDifferentBill(ex, b)) { /* वही bill */ }
  else if (ex) {
    const twin = svc().filter(i => i !== ex && sameService(i, b)).sort((x, y) => score(y) - score(x))[0];
    if (twin && (twin.xl || !b.xl)) {                                    // यही bill Excel में दूसरे नंबर से है (छपने के बाद नंबर आगे बढ़ा)
      if (K.noKey(twin.invoiceNumber) !== K.noKey(b.invoiceNumber)) { b.printedNo = b.invoiceNumber; notes.push(`PDF पर #${b.invoiceNumber} छपा है, पर यह bill #${twin.invoiceNumber} के नाम से दर्ज है — वही रखा`); }
      ex = twin; setNo(b, twin.invoiceNumber);
    } else {
      const h = ex, no = b.invoiceNumber; ex = twin || null;
      if (!(await giveWay(ctx, h, b))) { setNo(b, freeNo(ctx, 'service', no)); b.dupNo = no; notes.push(`नंबर ${no} दो bill पर छपा है (पहला ${h.customerName || '—'} का) — इसे #${b.invoiceNumber} रखा, दोनों सुरक्षित`); }
    }
  }
  if (!ex) {
    // पहले ग़लत / बिना नंबर के आ चुका? या "🔧 सर्विस फ़ॉर्म" से (APP-…)? → उसी को ठीक करो, दूसरा मत बनाओ
    const weak = (i) => K.isJunkNo(i) || isOld(i, b) || (b.xl && !i.xl && !(ctx.xlNos && ctx.xlNos.has(i.invKey)));
    ex = svc().filter(i => !isOurs(i) && weak(i) && sameService(i, b)).sort((x, y) => score(y) - score(x))[0] || null;
    if (!ex) {
      const reg = K.regKey(b.regNo), ph = K.phoneOf(b);
      const near = svc().filter(i => i.source === 'service-form' && /^service:APP /.test(i.invKey || '') && day(i) && Math.abs(day(i) - day(b)) <= 3 * 864e5
        && ((reg && K.regKey(i.regNo) === reg) || (ph && K.phoneOf(i) === ph && (!reg || !i.regNo))));
      if (near.length === 1) {
        const f = near[0], keep = { serviceNumber: b.serviceNumber || f.serviceNumber || null, serviceKm: b.serviceKm || f.serviceKm || 0, regNo: b.regNo || f.regNo, customerId: f.customerId || '' };
        const d = await ctx.save(f._id, { ...b, ...keep, parts: [], source: b.xl ? 'excel' : 'pdf', formNo: f.invoiceNumber });
        return reply('updated', d, f, { stock: await applyInvoice(d, { force: true, maps: await ctx.maps() }) });
      }
    }
  }

  let status, d, touched = false;
  if (!ex) { d = ctx.put(obj(await Invoice.create(b))); status = 'added'; }
  else if (isOurs(ex)) { d = ex; status = 'exists'; }
  else {
    const was = sig(ex), exPdf = K.isPdf(ex), exGood = exPdf && Number(ex.parserV || 0) >= 4 && ex.partsOk !== false && K.itemsOf(ex).length;
    let set = null;
    if (b.xl) {
      // Excel: नंबर पक्का. PDF में जो पहले से सही पढ़ा है वह रहे; अधूरा/पुराना हो तो parts और रक़म Excel से
      set = { invoiceNumber: b.invoiceNumber, invKey: b.invKey, xl: true };
      if (!exPdf) Object.assign(set, b);
      else {
        if (!exGood) Object.assign(set, { items: b.items, parts: [], totals: b.totals, invoiceDate: b.invoiceDate, dateGuessed: false, importError: '', customerName: b.customerName, partsOk: true });
        for (const f of ['customerPhone', 'regNo', 'frameNo', 'engineNo', 'vehicle', 'serviceType', 'saleNo', 'address']) if (b[f] && !String(ex[f] || '').trim()) set[f] = b[f];
      }
    } else if (ex.needsNo || K.isJunkNo(ex) || !exPdf || Number(ex.parserV || 0) < Number(b.parserV || 0)) {
      // PDF: सर्विस नंबर, KM, payment वही देती है. Excel वाले parts तभी बदलो जब PDF पूरी पढ़ी गई
      set = { ...b, parts: [], importError: '' };
      if (ex.xl && (b.partsOk === false || !b.items?.length)) { delete set.items; delete set.totals; }
      if (ex.xl) for (const f of ['frameNo', 'engineNo', 'customerPhone', 'regNo', 'vehicle', 'saleNo']) if (!b[f] && ex[f]) set[f] = ex[f];
    }
    if (!set) { d = ex; status = 'exists'; }
    else {
      const moved = ex.invKey !== b.invKey;
      d = await ctx.save(ex._id, set, { needsNo: 1 }); touched = true;
      if (moved) await PartConsumption.updateMany({ invoiceId: String(d._id) }, { $set: { invoiceNumber: d.invoiceNumber } });
      status = sig(d) === was ? 'exists' : 'updated';
    }
  }
  // वही PDF पहले random नंबर (533761 जैसा) से भी आई पड़ी हो → वह फ़ालतू copy हटाओ
  if (K.isPdf(d)) await ctx.drop(svc().filter(i => String(i._id) !== String(d._id) && K.isJunkNo(i) && !i.editedAt && !i.xl && (K.isSamePdf(i, d) || K.isSamePdf(i, b))), `यही bill #${d.invoiceNumber} में है`);

  let stock = null;
  if (K.isPdf(d) || d.source === 'excel') stock = await applyInvoice(d, { maps: await ctx.maps(), fresh: status === 'added' });
  if (status === 'exists' && touched && stock?.changed) status = 'updated';
  return reply(status, d, ex, { stock, notes });
}

/** एक bill लो और सही जगह रखो */
async function importOne(raw, ctx) {
  const b = { ...(raw || {}) };
  for (const f of ['_id', '__v', 'createdAt', 'updatedAt', 'editedAt', 'rawText', 'customerId', 'needsNo', 'invKey']) delete b[f];
  b.invoiceType = K.typeOf(b);
  setNo(b, String(b.invoiceNumber || '').replace(/\s+/g, ' ').trim());
  if (!b.invKey || K.isJunkNo(b)) return { code: 400, error: 'invoice नंबर नहीं मिला' };
  await ctx.load();
  return b.invoiceType === 'vehicle' ? vehicleBill(b, ctx) : serviceBill(b, ctx);
}

/** 🆕 जिस गाड़ी bill में चेसिस भी नहीं पढ़ा गया: ग्राहक के फ़ोन, नाम या PDF के नाम से उसकी बिक्री. एक ही पक्की मिले तभी, नहीं तो null */
function saleByPerson(ctx, i) {
  const ph = K.phoneOf(i), nm = K.nameOf(i), file = K.fileKey(i.importedFrom).toUpperCase().replace(/[^A-Z\u0900-\u097F]/g, ''), d = K.sureDate(i), gap = c => (d && /^\d{4}-\d\d-\d\d/.test(c.invoiceDate || '') ? Math.abs(Date.parse(d) - Date.parse(String(c.invoiceDate).slice(0, 10))) / 864e5 : null);
  const l = (ctx.sales || []).filter(c => c.sNo && K.frameKey(c.chassisNo)).map(c => { const n = K.nameOf({ customerName: c.customerName || c.name }), g = gap(c), p = !!ph && String(`${c.phone || ''} ${c.mobileNo || ''}`).replace(/\D+/g, ' ').includes(ph), same = n.length >= 5 && n === nm, f = n.length >= 6 && file.includes(n); return { c, pt: (p ? 4 : 0) + (same ? 2 : 0) + (f ? 2 : 0) + (g !== null && g <= 3 ? 1 : 0), hit: p || same || f, far: g !== null && g > 45 }; }).filter(x => x.hit && !x.far).sort((a, b) => b.pt - a.pt);
  return l.length && (l.length === 1 || l[0].pt > l[1].pt) ? l[0].c : null;                   // दो बराबर के दावेदार → अंदाज़ा नहीं
}

/** पुराने import से पड़े गाड़ी के bill — PDF दोबारा चुने बिना जितना Excel से ठीक हो सके: सही नंबर, एक गाड़ी एक bill, ₹0.02 जैसी रक़म */
async function healVehicles(ctx) {
  await ctx.load();
  const out = { renumbered: 0, removed: 0, priced: 0, left: 0 };
  const byFrame = new Map();
  for (const i of ctx.bills) if (K.typeOf(i) === 'vehicle' && K.frameKey(i.frameNo)) byFrame.set(K.frameKey(i.frameNo), [...(byFrame.get(K.frameKey(i.frameNo)) || []), i]);
  for (const l of byFrame.values()) {
    if (l.length < 2) continue;
    const keep = [...l].sort((a, b) => score(b) - score(a))[0], extra = l.filter(i => i !== keep && K.isPdf(i) && !i.editedAt && K.sameFrame(i, keep));
    out.removed += extra.length; await ctx.drop(extra, `एक गाड़ी = एक bill (#${keep.invoiceNumber})`);
  }
  for (const i of ctx.bills.filter(x => K.typeOf(x) === 'vehicle' && K.isPdf(x) && !x.editedAt)) {
    const sick = K.isJunkNo(i) || !K.sane(i), byName = !K.frameKey(i.frameNo) && sick, s = byName ? saleByPerson(ctx, i) : ctx.sale(i.frameNo); if (!s) { if (sick) out.left++; continue; }
    const key = `vehicle:${K.noKey(s.sNo)}`;
    if (i.invKey !== key) {
      const h = ctx.holder(key, i);
      // 🆕 चेसिस नहीं था, और इसी बिक्री का ठीक bill पहले से है → यह उसी की टूटी हुई नक़ल है (60 दिन तक वापस ला सकते हैं)
      if (h && byName && !K.isJunkNo(h) && K.sane(h)) { await ctx.drop([i], `इसी गाड़ी का bill #${h.invoiceNumber} पहले से है`); out.removed++; continue; }
      if (!h || await giveWay(ctx, h, { invKey: key, parserV: 99 })) { await moveTo(ctx, i, s.sNo); out.renumbered++; } else if (sick) { out.left++; continue; }
    }
    // 🆕 नंबर Excel ने पक्का कर दिया → "नंबर नहीं पढ़ा गया" का निशान हटे; चेसिस, इंजन, ग्राहक ख़ाली हों तो भरें
    const fill = {}; for (const [f, v] of [['frameNo', s.chassisNo], ['engineNo', s.engineNo], ['customerName', s.customerName || s.name], ['vehicle', s.vehicleModel], ['regNo', s.registrationNo]]) if (v && !String(i[f] || '').trim()) fill[f] = v;
    if (byName && s.chassisNo) fill.frameNo = s.chassisNo; if (byName && !K.sureDate(i) && /^\d{4}-\d\d-\d\d/.test(s.invoiceDate || '')) { fill.invoiceDate = new Date(`${String(s.invoiceDate).slice(0, 10)}T00:00:00+05:30`); fill.dateGuessed = false; }
    if (Object.keys(fill).length || i.needsNo) await ctx.save(i._id, { ...fill, numberFrom: 'excel' }, i.needsNo ? { needsNo: 1 } : undefined);
    if (!K.sane(i) && Number(s.price) > 1000) { await ctx.save(i._id, { totals: { ...(i.totals || {}), totalAmount: Number(s.price) }, amountFrom: 'excel' }); out.priced++; }
  }
  return out;
}

/** 🆕 इनमें से किन-किन को healVehicles सच में ठीक कर पाएगा (कुछ बदलता नहीं): Set(_id) */
async function healable(list) {
  const ctx = importCtx(), ok = new Set(); await ctx.load();
  for (const i of list) {
    const byName = !K.frameKey(i.frameNo), s = byName ? saleByPerson(ctx, i) : ctx.sale(i.frameNo); if (!s) continue;
    const key = `vehicle:${K.noKey(s.sNo)}`, h = i.invKey === key ? null : ctx.holder(key, i), hs = h && ctx.sale(h.frameNo);
    const room = !h || (byName && !K.isJunkNo(h) && K.sane(h)) || (!h.editedAt && h.grandTotal === undefined && ((hs && `vehicle:${K.noKey(hs.sNo)}` !== key) || isOld(h, { parserV: 99 })));
    if (room && (K.isJunkNo(i) || Number(s.price) > 1000)) ok.add(String(i._id));
  }
  cool(); return ok;
}
module.exports = { healable, cool, brief, score, ensureKeys, forgetKeys, importCtx, importOne, healVehicles, sameService };
