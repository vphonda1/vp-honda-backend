// ════════════════════════════════════════════════════════════════════════════
// utils/partStock.js — पार्ट्स का हिसाब, एक ही जगह 🆕
//
// नियम:
//   • एक bill का एक ही हिसाब. वही bill दोबारा आए तो सिर्फ़ फ़र्क़ लगता है — stock दो बार नहीं कटता.
//   • part का नंबर मिलाते समय खाली जगह, '-' और छोटे-बड़े अक्षर का फ़र्क़ नहीं देखते.
//     (पहले server सिर्फ़ 'partNumber' देखता था, जबकि Parts पेज 'partNo' में रखता है)
//   • आपने stock जिस दिन गिनकर भरा, उससे पुराने bill से stock नहीं कटता — वे parts तो
//     गिनती से पहले ही जा चुके थे. वे सिर्फ़ "कितने लगे" में जुड़ते हैं.
//   • bill हटे तो उतना ही stock वापस, जितना सचमुच कटा था.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const Part = require('../models/Part');
const PartConsumption = require('../models/PartConsumption');
const { itemsOf, ymd } = require('./billKey');

/** "15412-K0N-DO1" = "15412-K0N-D01" = "15412K0ND01" — O और 0 का फ़र्क़ नहीं देखते, ताकि एक ही part दो जगह न बँटे */
const partKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0');
/** 🧽 काम के पैसे (धुलाई, मज़दूरी, consumable, free service) — इनका stock होता ही नहीं */
const isWork = (no, name = '') => /^(CON?SU?|COSU|CONSE)|^SERVICE ?CH|^LABOU?R|^WS ?\(|^CHN$/i.test(String(no || '').trim()) || /^(CONSU|CONSE|LABOU?R|WASHING|FREE SERVICE|SERVICE CHARGE|CHN ?CLEAN|CHAIN CLEANING)/i.test(String(name || '').trim());
const stockOf = (p) => Number(p.stock ?? p.quantity ?? 0) || 0;
const r2 = (n) => Math.round(n * 100) / 100;

// एक समय में एक ही काम — दो फ़ोन एक साथ bill डालें तो भी गिनती न बिगड़े
let queue = Promise.resolve();
const fresh = () => { try { require('./reminderData').clear(); } catch { /* server अभी चालू हो रहा है */ } };                // 🆕 stock बदला → याद रखा हिसाब हटाओ
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.then(fresh, fresh); return run; };

/** पुराना PDF-parser कभी-कभी "Service KM" (जैसे 7648) को मात्रा समझ लेता था */
const saneQty = (it) => {
  const q = Number(it.quantity ?? it.qty ?? 1) || 0;
  const unit = Number(it.unitPrice) || 0, tot = Number(it.total || it.taxableAmount) || 0;
  if (q > 50 && unit > 0 && tot > 0 && unit * q > tot * 4) return Math.max(1, Math.round(tot / unit));
  return q;
};

/**
 * 🆕 🔓 database में parts पर एक पुराना नियम (unique index) पड़ा था: "एक part नंबर एक ही बार". जिन parts का नंबर ही नहीं है
 * (Akash, AcS SAHU sheet) उन सबका नंबर "ख़ाली" गिना जाता था, इसलिए दूसरा part बनते ही पूरा import E11000 से गिर जाता था.
 * Part के model में ऐसा कोई नियम नहीं है और एक जैसे parts utils/inventory.js जोड़ देता है — इसलिए वह index हटता है. data नहीं छुआ जाता.
 */
let free = null;
const freeIndex = () => (free = free || (async () => {
  const c = Part.collection; if (!c || !c.indexes) return;
  for (const i of await c.indexes().catch(() => [])) if (i.unique && i.name !== '_id_') { await c.dropIndex(i.name); console.log('🔧 parts: पुराना unique index हटाया —', i.name); }
})().catch(e => { free = null; console.error('parts index:', e.message); }));
if (mongoose.connection && mongoose.connection.once) mongoose.connection.once('open', () => freeIndex());

const loadParts = async () => {
  await freeIndex();
  const list = await Part.find().select('partNo partNumber description partName stock quantity minStock stockSetAt stockAsOf est aliases category updatedAt createdAt unitPrice salePrice').lean();
  const byId = new Map(), byNo = new Map(), byName = new Map();
  for (const p of list) {
    byId.set(String(p._id), p);
    for (const n of [p.partNo, p.partNumber]) { const k = partKey(n); if (k && !byNo.has(k)) byNo.set(k, p); }
    for (const k of new Set([p.description, p.partName].map(partKey))) if (k) byName.set(k, byName.has(k) ? null : p);   // एक नाम के दो part → नाम से मत जोड़ो
  }
  for (const p of list) for (const n of p.aliases || []) { const k = partKey(n); if (k) { byName.set(k, p); if (!byNo.has(k)) byNo.set(k, p); } }              // मालिक ने पक्का किया हुआ नाम
  return { byId, byNo, byName };
};
const findPart = (M, { partId, partNo, name }) =>
  (partId && M.byId.get(String(partId))) || (partKey(partNo) && M.byNo.get(partKey(partNo))) || (!partKey(partNo) && M.byName.get(partKey(name))) || null;

const linesOf = (inv) => itemsOf(inv).map(it => ({
  partId: it.partId, partNo: it.partNo || it.partNumber || '', name: it.description || it.partName || '',
  qty: saneQty(it), unitPrice: Number(it.unitPrice) || 0,
}));

const rowDeducted = (r) => (r.deducted != null ? Number(r.deducted) : Math.max(0, Number(r.stockBefore || 0) - Number(r.stockAfter || 0)));

const saveStock = async (p, stock) => {
  const set = { stock, quantity: stock };
  // पुराने parts में "stock कब भरा" लिखा नहीं है — आख़िरी बदलाव की तारीख़ को वही मानो (एक बार)
  if (!p.stockSetAt && !p.stockAsOf) { set.stockAsOf = p.updatedAt || p.createdAt || new Date(); p.stockAsOf = set.stockAsOf; }
  await Part.updateOne({ _id: p._id }, { $set: set });
  p.stock = stock; p.quantity = stock;
};

/**
 * bill के parts का हिसाब लगाओ (बार-बार चलाना सुरक्षित है).
 * bill = { invoiceId, invoiceNumber, customerId, customerName, regNo, invoiceDate, consumedBy }
 * force = जॉब कार्ड: bill अभी बना है, इसलिए stock हमेशा कटे
 */
const applyBill = async (bill, lines, { force = false, maps = null, fresh = false } = {}) => {
  const M = maps || await loadParts();
  const out = { deducted: [], alerts: [], errors: [], notFound: [], counted: 0, oldBill: 0, zeroStock: [], short: [], changed: 0 }, add = [];
  const billDay = ymd(bill.invoiceDate) || ymd(new Date());

  const want = new Map();
  for (const l of lines) {
    if (!(l.qty > 0)) continue;
    const work = isWork(l.partNo, l.name), p = work ? null : findPart(M, l);
    const k = p ? `P:${p._id}` : `N:${partKey(l.partNo || l.name)}`;
    if (k === 'N:') continue;
    const e = want.get(k);
    if (e) { e.qty += l.qty; e.value += l.qty * l.unitPrice; } else want.set(k, { ...l, p, work, qty: l.qty, value: l.qty * l.unitPrice });
  }

  const have = new Map();
  const rows = bill.invoiceId && !fresh ? await PartConsumption.find({ invoiceId: String(bill.invoiceId), reverted: { $ne: true } }).lean() : [];
  for (const r of rows) {
    const p = isWork(r.partNumber, r.partName) && !rowDeducted(r) ? null : findPart(M, { partId: r.partId, partNo: r.partNumber, name: r.partName });
    const k = p ? `P:${p._id}` : `N:${partKey(r.partNumber || r.partName)}`;
    if (!have.has(k)) have.set(k, { p, rows: [] });
    have.get(k).rows.push(r);
  }

  for (const k of new Set([...want.keys(), ...have.keys()])) {
    const w = want.get(k), h = have.get(k), p = w?.p || h?.p || null;
    const hadQty = h ? h.rows.reduce((s, r) => s + Number(r.quantity || 0), 0) : 0;
    const hadDed = h ? h.rows.reduce((s, r) => s + rowDeducted(r), 0) : 0;
    const wantQty = w ? w.qty : 0;
    out.counted += wantQty;
    if (w && !p && !w.work) { out.notFound.push(w.partNo || w.name); out.errors.push(`Part not found: ${w.name || w.partNo}`); }
    if (h && h.rows.length === 1 && hadQty === wantQty) continue;             // पहले से सही — कुछ मत छुओ

    let before = null, after = null, ded = 0, countOnly = !p;
    if (p) {
      const setDay = ymd(p.stockSetAt || p.stockAsOf || p.updatedAt || p.createdAt);
      countOnly = h ? h.rows.every(r => r.countOnly) : (!force && !(p.est && !p.stockSetAt) && !!setDay && billDay < setDay);      // est = stock 'ख़रीदा − लगा' से निकला है, तो हर नया bill घटेगा
      before = stockOf(p) + hadDed;
      ded = countOnly ? 0 : Math.min(before, wantQty);
      after = before - ded;
      if (after !== stockOf(p)) await saveStock(p, after);
      if (w && countOnly) out.oldBill += wantQty;
      if (w && !countOnly) {
        if (before <= 0) out.zeroStock.push(p.partNo || p.partNumber || w.partNo);
        else if (ded < wantQty) out.short.push(p.partNo || p.partNumber || w.partNo);
        out.deducted.push({ partName: p.description || p.partName, partNumber: p.partNo || p.partNumber, qty: wantQty, stockBefore: before, stockAfter: after });
        const min = Number(p.minStock || 0);
        if (min > 0 && after <= min) out.alerts.push({ partName: p.description || p.partName, partNumber: p.partNo || p.partNumber, currentStock: after, minStock: min, severity: after === 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK' });
      }
    }
    out.changed++;

    // पुरानी पंक्तियाँ: पहली को ठीक करो, बाक़ी (दो बार कटी हुई) बंद
    const [first, ...extra] = h ? h.rows : [];
    for (const x of extra) await PartConsumption.updateOne({ _id: x._id }, { $set: { reverted: true } });
    if (!w) { if (first) await PartConsumption.updateOne({ _id: first._id }, { $set: { reverted: true } }); continue; }
    const unit = w.value / w.qty || Number(p?.salePrice || p?.unitPrice || 0);
    const set = {
      partId: p ? String(p._id) : '', partNumber: p?.partNo || p?.partNumber || w.partNo || '', partName: p?.description || p?.partName || w.name || w.partNo || '',
      quantity: wantQty, deducted: ded, countOnly, ...(w.work ? { work: true } : {}), unitPrice: r2(unit), totalValue: r2(unit * wantQty), stockBefore: before ?? 0, stockAfter: after ?? 0,
    };
    if (first) await PartConsumption.updateOne({ _id: first._id }, { $set: set });
    else add.push({
      ...set, invoiceId: String(bill.invoiceId || ''), invoiceNumber: String(bill.invoiceNumber || ''), customerId: String(bill.customerId || ''),
      customerName: bill.customerName || '', regNo: bill.regNo || '', consumedBy: bill.consumedBy || 'System',
      ...(force ? {} : { consumedAt: `${billDay}T06:30:00.000Z` }),            // गिनती bill के महीने में जाए, import के महीने में नहीं
    });
  }
  if (add.length) await PartConsumption.insertMany(add);                    // एक bill की सब पंक्तियाँ एक साथ (तेज़)
  return out;
};

const applyInvoice = (inv, opt) => applyBill({
  invoiceId: inv._id, invoiceNumber: inv.invoiceNumber, customerId: inv.customerId, customerName: inv.customerName,
  regNo: inv.regNo || inv.vehicleDetails?.regNo, invoiceDate: inv.svcDate || inv.invoiceDate, consumedBy: inv.importedFrom ? 'PDF import' : inv.source === 'excel' ? 'Excel' : 'System',
}, linesOf(inv), opt);

/** bill हटे → उनका stock वापस, गिनती से बाहर */
const revertBills = async (invoiceIds) => {
  const ids = invoiceIds.map(String).filter(Boolean);
  if (!ids.length) return { restored: 0, items: [] };
  const rows = await PartConsumption.find({ invoiceId: { $in: ids }, reverted: { $ne: true } }).lean();
  if (!rows.length) return { restored: 0, items: [] };
  const M = await loadParts();
  const add = new Map();
  for (const r of rows) {
    const p = findPart(M, { partId: r.partId, partNo: r.partNumber, name: r.partName });
    if (!p) continue;
    // इस bill के बाद आपने stock हाथ से गिनकर भरा है → वही सच है, उसमें मत जोड़ो
    if (p.stockSetAt && r.createdAt && new Date(r.createdAt) < new Date(p.stockSetAt)) continue;
    const e = add.get(String(p._id)) || { p, n: 0 };
    e.n += rowDeducted(r); add.set(String(p._id), e);
  }
  const items = [];
  for (const { p, n } of add.values()) {
    if (n <= 0) continue;
    await saveStock(p, stockOf(p) + n);
    items.push({ partName: p.description || p.partName, qty: n, newStock: p.stock });
  }
  await PartConsumption.updateMany({ _id: { $in: rows.map(r => r._id) } }, { $set: { reverted: true } });
  return { restored: rows.length, items };
};

/** जिन bills के parts कभी गिने ही नहीं गए — उन्हें सिर्फ़ गिनती में जोड़ो (stock नहीं छूते) */
const countMissing = async (invoices) => {
  const done = new Set((await PartConsumption.distinct('invoiceId')).map(String));
  const todo = invoices.filter(i => !done.has(String(i._id)) && linesOf(i).some(l => l.qty > 0));
  if (!todo.length) return 0;
  const M = await loadParts();
  const docs = [];
  for (const inv of todo) {
    const day = ymd(inv.svcDate) || ymd(inv.invoiceDate) || ymd(inv.createdAt) || ymd(new Date());
    const g = new Map();
    for (const l of linesOf(inv)) {
      if (!(l.qty > 0)) continue;
      const work = isWork(l.partNo, l.name), p = work ? null : findPart(M, l), k = p ? `P:${p._id}` : `N:${partKey(l.partNo || l.name)}`;
      if (k === 'N:') continue;
      const e = g.get(k); if (e) { e.qty += l.qty; e.value += l.qty * l.unitPrice; } else g.set(k, { ...l, p, work, value: l.qty * l.unitPrice });
    }
    for (const w of g.values()) docs.push({
      partId: w.p ? String(w.p._id) : '', partNumber: w.p?.partNo || w.p?.partNumber || w.partNo, partName: w.p?.description || w.p?.partName || w.name || w.partNo,
      quantity: w.qty, deducted: 0, countOnly: true, ...(w.work ? { work: true } : {}), unitPrice: r2(w.value / w.qty), totalValue: r2(w.value),
      invoiceId: String(inv._id), invoiceNumber: String(inv.invoiceNumber || ''), customerId: String(inv.customerId || ''), customerName: inv.customerName || '',
      regNo: inv.regNo || inv.vehicleDetails?.regNo || '', consumedBy: 'गिनती मिलान', consumedAt: `${day}T06:30:00.000Z`,
    });
  }
  for (let i = 0; i < docs.length; i += 500) await PartConsumption.insertMany(docs.slice(i, i + 500), { ordered: false });
  return todo.length;
};

module.exports = { freeIndex, isWork, rowDeducted, findPart, saveStock, serial, partKey, stockOf, saneQty, linesOf, applyBill, applyInvoice, revertBills, countMissing, loadParts };
