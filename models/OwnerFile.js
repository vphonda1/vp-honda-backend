// models/OwnerFile.js — 📂 मालिक के अपने काग़ज़, असली file: बैंक स्टेटमेंट, GSTR-1, 3B, लोन के काग़ज़, Form 16, MD Automobile की file 🆕
// file यहीं database में रहती है (Cloudinary पर नहीं, क्योंकि वहाँ का link जिसके पास हो वह खोल सकता है; सिर्फ़ ख़रीद के बिल की फ़ोटो वहाँ जाती है). जगह बचाने के लिए दबाकर. खुलती सिर्फ़ मालिक के login से.
// हिसाब utils/ownerFiles.js में, पता routes/myBook.js में.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:  { type: String, unique: true },             // वही file दोबारा डालें तो पुरानी की जगह
  fys:  { type: [Number], index: true },            // किस-किस साल की (एक स्टेटमेंट दो साल का भी हो सकता है)
  fids: { type: [String], index: true },            // जिस पढ़े हुए हिसाब (GstFiling) की असली file है
  q:    { type: String, default: '' }, kind: { type: String }, ref: { type: String, default: '' },   // ref = किस खाते या लोन की
  name: { type: String }, type: { type: String }, size: { type: Number, default: 0 }, kept: { type: Number, default: 0 }, gz: { type: Boolean, default: false },
  data: { type: Buffer, select: false },
  url:  { type: String, default: '' },              // 🆕 पक्के बिल की फ़ोटो Cloudinary पर (database में जगह न ले), बाक़ी सब काग़ज़ यहीं
}, { timestamps: true });
module.exports = mongoose.models.OwnerFile || mongoose.model('OwnerFile', s);
