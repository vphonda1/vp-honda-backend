// models/WorkshopJob.js — 🎫 जॉब कार्ड: गाड़ी वर्कशॉप में आई → काम → तैयार → bill 🆕
// (नया नाम जान-बूझकर: database में "jobcards" नाम की एक पुरानी, ख़ाली पड़ी सूची है)
const mongoose = require('mongoose');

const jobSchema = new mongoose.Schema({
  no:         { type: Number, index: true },         // JC-1, JC-2 …
  date:       { type: String, index: true },         // YYYY-MM-DD (जमा होने का दिन)
  status:     { type: String, default: 'open', index: true },      // open | working | ready | done | cancel
  name: String, phone: String, model: String, color: String, regNo: String, chassisNo: String, customerId: String, saleDate: String,
  km:         { type: Number, default: 0 },
  n:          { type: Number, default: 0 },          // कौन सी सर्विस (0 = दूसरा काम)
  type:       { type: String, default: 'FREE' },
  fuel:       { type: String, default: '' },
  work:       { type: [String], default: [] },       // क्या करना है
  note:       { type: String, default: '' },         // ग्राहक ने क्या कहा
  mechanic:   { type: String, default: '' },
  est:        { type: Number, default: 0 },          // अंदाज़न ख़र्च बताया
  promise:    { type: String, default: '' },         // कब देना है (YYYY-MM-DDTHH:MM)
  billId: String, billNo: String, total: Number, doneDate: { type: String, default: '' },
  by: String, log: { type: [{ _id: false, st: String, at: String, by: String }], default: [] },
}, { timestamps: true });

module.exports = mongoose.models.WorkshopJob || mongoose.model('WorkshopJob', jobSchema);
