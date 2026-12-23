// ════════════════════════════════════════════════════════════════════════════
// utils/billKey.js — एक bill की एक ही पहचान 🆕
//
// पहले पहचान सिर्फ़ "नंबर" थी. पर गाड़ी का bill #5 और पार्ट्स का bill #5 दो अलग
// bill हैं — वे एक-दूसरे को मिटा देते थे. अब पहचान = type + नंबर:
//     vehicle:SMH/25-26 257     service:876
//
// 'service' = पार्ट्स / सर्विस Tax Invoice (नाम पुराना रखा है, ताकि Dashboard,
// Reports, Reminders — जो यही नाम पढ़ते हैं — पहले जैसे चलते रहें)
//
// ⚠️ यही नियम frontend की src/utils/invoiceKey.js में भी हैं — दोनों साथ बदलें.
// ════════════════════════════════════════════════════════════════════════════

const amountOf = (i) => Number(i?.totals?.totalAmount || i?.totalAmount || i?.grandTotal || i?.amount || i?.total || 0) || 0;

/** bill की पंक्तियाँ — PDF वाले bill 'items' में रखते हैं, जॉब कार्ड वाले 'parts' में */
const itemsOf = (i) => (Array.isArray(i?.items) && i.items.length ? i.items : Array.isArray(i?.parts) ? i.parts : []);

const typeOf = (i) => {
  const t = String(i?.invoiceType || '').toLowerCase();
  if (t === 'vehicle' || t === 'sales') return 'vehicle';
  if (!itemsOf(i).length && amountOf(i) >= 50000) return 'vehicle';
  return 'service';
};

/** "005" = "5" · "SMH/25-26 063" = "smh/25-26 63" */
const noKey = (no) => {
  let s = String(no ?? '').toUpperCase().replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim().replace(/^#\s*/, '');
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.replace(/^0+(?=\d)/, '');
  s = s.replace(/\s*([/-])\s*/g, '$1');
  return s.replace(/[\s/-]0*(\d+)$/, ' $1');
};

const invKeyOf = (i) => { const n = noKey(i?.invoiceNumber); return n ? `${typeOf(i)}:${n}` : ''; };

const isManual = (i) => !!i?.isManualEntry || i?.importedFrom === 'Manual Entry';
const isPdf    = (i) => !!i?.importedFrom && !isManual(i);

/** पुराना import नंबर न मिलने पर 6 अंकों का random नंबर रख देता था (जैसे 330275) */
const isJunkNo = (i) => !!i?.needsNo || (isPdf(i) && /^\d{6}$/.test(String(i?.invoiceNumber || '').trim()));      // 🆕 needsNo = नंबर ग़लत पढ़ा गया था, असली का इंतज़ार

// दुकान के अपने नंबर — पुराना import इन्हें ग्राहक का नंबर समझ लेता था
const SHOP_PHONES = new Set(['9713394738', '9340985435', '8103476883']);
const phoneOf = (i) => { const p = String(i?.customerPhone || '').replace(/\D/g, '').slice(-10); return p.length === 10 && !SHOP_PHONES.has(p) ? p : ''; };
const nameOf  = (i) => String(i?.customerName || '').toUpperCase().replace(/[^A-Z\u0900-\u097F]/g, '');

const regKey  = (s) => String(s || '').toUpperCase().replace(/[\s-]/g, '');

// ── 🏍️ chassis — गाड़ी की असली पहचान ─────────────────────────────────────────────
const frameCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0');       // chassis में O अक्षर होता ही नहीं
/** आख़िरी 6 अंक. chassis न हो (0 / ख़ाली) तो '' */
const frameKey = (s) => { const m = frameCode(s).match(/(\d{6})$/); return m && +m[1] ? m[1] : ''; };
/** वही गाड़ी? पूरा chassis हो तो पूरा मिलाओ (1–2 अक्षर OCR से बदले हों तो नाम भी मिले), आधा हो तो आख़िरी 6 अंक */
const sameFrame = (a, b) => {
  const x = frameCode(a?.frameNo), y = frameCode(b?.frameNo);
  if (!frameKey(x) && !frameKey(y)) return false;
  if (x.length < 14 || y.length < 14) return !!frameKey(x) && frameKey(x) === frameKey(y);
  if (x === y) return true;
  let d = Math.abs(x.length - y.length);
  for (let i = 1; i <= Math.min(x.length, y.length); i++) if (x[x.length - i] !== y[y.length - i]) d++;
  return d <= 2 && (frameKey(x) === frameKey(y) || (!!nameOf(a) && nameOf(a) === nameOf(b)));
};
/** रक़म, पर गाड़ी के bill में ₹1,000 से कम हो तो "नहीं पता" (पुराना import Round Off वाला ₹0.02 उठा लेता था) */
const sane = (i) => { const n = amountOf(i); return typeOf(i) === 'vehicle' && n < 1000 ? 0 : n; };

/** "522_SANJAY (1).pdf" = "522_sanjay.pdf" */
const fileKey = (f) => String(f || '').toLowerCase().replace(/\.pdf$/, '').replace(/\s*\(\d+\)$/, '').replace(/[\s_-]*copy$/, '').replace(/[\s_-]+/g, ' ').trim();
/** "Tax Invoice.pdf" जैसा नाम हर ग्राहक की file का हो सकता है — इस पर भरोसा नहीं */
const isPlainFile = (f) => !fileKey(f).replace(/tax|invoice|veh(icle)?|bill|document|doc|scan(ned)?|print|parts?|service|new|cust(omer)?|pdf|honda|v ?p/g, '').replace(/[^a-z\u0900-\u097f]/g, '');

const ymd = (d) => {
  if (!d) return '';
  if (typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d)) return d;
  const t = new Date(d);
  return isNaN(t) ? '' : new Date(t.getTime() + 330 * 60000).toISOString().slice(0, 10);   // IST
};
/** 📅 bill किस दिन गिनें — सर्विस की असली तारीख़ (Record sheet से), नहीं तो bill पर छपी तारीख़. चढ़ाने का दिन कभी नहीं */
const countDay = (i) => ymd(i?.svcDate) || ymd(i?.invoiceDate);
/** date पक्की है? पुराना import तारीख़ न मिलने पर उसी दिन की तारीख़ डाल देता था */
const sureDate = (i) => { const d = ymd(i?.invoiceDate); return d && !i.dateGuessed && !(isPdf(i) && !i.parserV && d === ymd(i.importedAt)) ? d : ''; };

/** एक ही नंबर, पर क्या सचमुच दो अलग bill हैं? */
const isDifferentBill = (a, b) => {
  if (frameKey(a.frameNo) && frameKey(b.frameNo) && !sameFrame(a, b)) return true;
  if (isPdf(a) && isPdf(b) && fileKey(a.importedFrom) === fileKey(b.importedFrom) && !isPlainFile(a.importedFrom)) return false;
  const ta = sane(a), tb = sane(b);
  if (!(ta > 0 && tb > 0 && Math.abs(ta - tb) > 2)) return !!nameOf(a) && !!nameOf(b) && nameOf(a) !== nameOf(b) && !!phoneOf(a) && !!phoneOf(b) && phoneOf(a) !== phoneOf(b);
  const pa = phoneOf(a), pb = phoneOf(b), da = sureDate(a), db = sureDate(b), na = nameOf(a), nb = nameOf(b);
  // नंबर वही, ग्राहक/गाड़ी वही, 3 दिन के अंदर → वही bill (बाद में सुधारकर दोबारा छापा)
  if (((!!na && na === nb) || (!!pa && pa === pb) || sameFrame(a, b)) && (!da || !db || Math.abs(Date.parse(da) - Date.parse(db)) <= 3 * 864e5)) return false;
  return (!!pa && !!pb && pa !== pb) || (!!da && !!db && da !== db) || (!!na && !!nb && na !== nb);
};

/** एक ही PDF दो बार आई? (कम से कम एक तरफ़ random नंबर हो तब पूछा जाता है) */
const isSamePdf = (a, b) => {
  if (!isPdf(a) || !isPdf(b)) return false;
  if (isDifferentBill(a, b)) return false;
  if (typeOf(a) !== typeOf(b)) return false;
  if (typeOf(a) === 'vehicle' && sameFrame(a, b)) return true;
  const ta = sane(a), tb = sane(b), da = sureDate(a), db = sureDate(b);
  if (ta > 0 && tb > 0 && Math.abs(ta - tb) > 2) return false;
  if (da && db && da !== db) return false;
  const sameFile = fileKey(a.importedFrom) === fileKey(b.importedFrom);
  if (sameFile && !isPlainFile(a.importedFrom)) return true;
  // file का नाम काम का नहीं / अलग है → तारीख़ + (रक़म या फ़ोन) + नाम मिलें तभी
  const money = ta > 0 && tb > 0;
  const samePhone = !!phoneOf(a) && phoneOf(a) === phoneOf(b);
  const sameName  = !!nameOf(a) && nameOf(a) === nameOf(b);
  return !!da && da === db && (samePhone || sameName) && (money || (samePhone && sameName));
};

module.exports = { regKey, frameKey, sameFrame, sane, amountOf, itemsOf, typeOf, noKey, invKeyOf, isManual, isPdf, isJunkNo, phoneOf, nameOf, fileKey, isPlainFile, ymd, countDay, sureDate, isDifferentBill, isSamePdf, SHOP_PHONES };
