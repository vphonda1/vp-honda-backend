// ════════════════════════════════════════════════════════════════════════════
// utils/billParty.js — 🆕 Tax Invoice छापने के लिए ग्राहक का पूरा ब्योरा
// ════════════════════════════════════════════════════════════════════════════
// bill में सिर्फ़ नाम, मोबाइल और गाड़ी रहती है. पता, पिता का नाम, ज़िला, आधार, रंग, इंजन नंबर
// बिक्री वाले record (Excel cost_detl) में हैं. bill खोलते समय वहीं से साथ भेज देते हैं —
// bill में दोबारा सेव नहीं होता, इसलिए ग्राहक का पता सुधरे तो bill में भी सुधरा हुआ छपे.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const S        = require('./saleSync');

const WHO = ['customerName', 'fatherName', 'phone', 'mobileNo', 'aadhar', 'pan', 'address', 'district', 'state', 'pinCode', 'dob'];
const CAR = ['sNo', 'vehicleModel', 'variant', 'vehicleColor', 'color', 'engineNo', 'chassisNo', 'registrationNo', 'keyNo', 'batteryNo', 'mfgDate', 'invoiceDate', 'financeCompany', 'financerName', 'price'];
const take = (c, f) => Object.fromEntries(f.filter(k => c[k] !== undefined && c[k] !== null && c[k] !== '').map(k => [k, c[k]]));
const plain = s => String(s || '').toUpperCase().replace(/[^A-Z0-9\u0900-\u097F]/g, '');

async function partyOf(inv) {
  const F = [...WHO, ...CAR].join(' '), one = q => Customer.findOne(q).select(F).lean();
  const t = S.tail(inv.frameNo || inv.vehicleDetails?.chassisNo), reg = plain(inv.regNo || inv.vehicleDetails?.regNo);
  // यही गाड़ी: record का id → chassis → गाड़ी नंबर
  let c = inv.customerId && mongoose.isValidObjectId(String(inv.customerId)) ? await Customer.findById(String(inv.customerId)).select(F).lean() : null;
  if (c && t && S.tail(c.chassisNo) && S.tail(c.chassisNo) !== t) c = null;                     // एक ग्राहक की दूसरी गाड़ी
  if (!c && t) c = await one({ chassisNo: new RegExp(`${t}\\s*$`) });
  if (!c && reg.length > 6) c = await one({ registrationNo: new RegExp(`^\\s*${reg.split('').join('[\\s-]*')}\\s*$`, 'i') });
  if (c) return { ...take(c, WHO), ...take(c, CAR), ours: true, id: String(c._id) };
  // गाड़ी नहीं मिली पर वही आदमी (नाम और मोबाइल दोनों) → सिर्फ़ उसका पता
  const ph = (String(inv.customerPhone || '').match(/[6-9]\d{9}/) || [''])[0];
  c = ph ? await one({ phone: new RegExp(ph) }) : null;
  return c && plain(c.customerName) === plain(inv.customerName) ? take(c, WHO) : null;
}
module.exports = { partyOf };
