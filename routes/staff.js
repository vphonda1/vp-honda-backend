const router = require('express').Router();
const mongoose = require('mongoose');

let Staff;
try {
  const staffSchema = new mongoose.Schema({
    staffId: { type: Number },
    name: { type: String, default: '' },
    father: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    aadharNo: { type: String, default: '' },
    panNo: { type: String, default: '' },
    position: { type: String, default: 'Mechanic' },
    monthlySalary: { type: Number, default: 0 },
    joinDate: { type: String, default: '' },
    bankAccount: { type: String, default: '' },
    ifscCode: { type: String, default: '' },
    bankName: { type: String, default: '' },
    bankBranch: { type: String, default: '' },
    pin: { type: String, default: '1234' },
    active: { type: Boolean, default: true },
  }, { timestamps: true, strict: false });
  Staff = mongoose.models.Staff || mongoose.model('Staff', staffSchema);
} catch(e) { console.error('Staff model error:', e.message); }

// 🆕 सैलरी खाते में जिसे "काम छोड़ा" / "हटाया" किया है, वह Staff सूची में भी बंद हो —
//    (बशर्ते उसी नाम का कोई चालू खाता न हो). इससे हाज़िरी, पॉप-अप, सहायक — हर जगह से हटता है.
async function closeLeftStaff() {
  try {
    const SE = mongoose.models.SalaryEntity;
    if (!SE || !Staff) return;
    const ents = await SE.find({ type: 'staff' }).select('name endDate hidden active staffRef').lean();
    const key = n => String(n || '').trim().toLowerCase();
    const live = new Set(ents.filter(e => !e.endDate && !e.hidden && e.active !== false).map(e => key(e.name)));
    const gone = ents.filter(e => (e.endDate || e.hidden || e.active === false) && !live.has(key(e.name)));
    if (!gone.length) return;
    const or = [];
    for (const e of gone) {
      or.push({ name: { $regex: `^\\s*${key(e.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, $options: 'i' } });
      if (e.staffRef && !isNaN(Number(e.staffRef))) or.push({ staffId: Number(e.staffRef) });
    }
    await Staff.updateMany({ active: { $ne: false }, $or: or }, { $set: { active: false } });
  } catch (e) { console.error('closeLeftStaff:', e.message); }
}

router.get('/', async (req, res) => {
  try {
    if (!Staff) return res.json([]);
    await closeLeftStaff();
    const all = req.query.all === '1';                    // ?all=1 → बंद कर्मचारी भी (active:false के साथ)
    const staff = await Staff.find(all ? {} : { active: { $ne: false } }).sort({ createdAt: -1 });
    res.json(staff.map(s => ({
      active: s.active !== false,
      id: s.staffId || s._id,
      name: s.name,
      father: s.father,
      phone: s.phone,
      email: s.email,
      position: s.position,
      monthlySalary: s.monthlySalary,
      joinDate: s.joinDate,
      pin: s.pin || '1234',
      aadharNo: s.aadharNo,
      panNo: s.panNo,
      bankAccount: s.bankAccount,
      ifscCode: s.ifscCode,
      bankName: s.bankName,
      bankBranch: s.bankBranch,
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/sync', async (req, res) => {
  try {
    if (!Staff) return res.status(500).json({ error: 'DB not available' });
    const staffList = req.body.staffList || req.body;
    if (!Array.isArray(staffList)) return res.status(400).json({ error: 'staffList array required' });

    // 🆕 जिन्हें "काम छोड़ा" से बंद किया है वे बंद ही रहें — किसी पुराने फ़ोन की
    //    सूची से sync होकर फिर से चालू न हो जाएँ
    const off = await Staff.find({ active: false }).select('staffId name').lean();
    const offIds = new Set(off.map(o => String(o.staffId)));
    const offNames = new Set(off.map(o => String(o.name || '').trim().toLowerCase()));
    await Staff.deleteMany({ active: { $ne: false } });
    const docs = staffList.filter(s => !offIds.has(String(s.id)) && !offNames.has(String(s.name || '').trim().toLowerCase())).map(s => ({
      staffId: s.id,
      name: s.name || '',
      father: s.father || '',
      phone: s.phone || '',
      email: s.email || '',
      aadharNo: s.aadharNo || '',
      panNo: s.panNo || '',
      position: s.position || 'Mechanic',
      department: s.department || '',         // 🆕 पहले यह sync में छूट जाता था
      monthlySalary: s.monthlySalary || 0,
      joinDate: s.joinDate || '',
      bankAccount: s.bankAccount || '',
      ifscCode: s.ifscCode || '',
      bankName: s.bankName || '',
      bankBranch: s.bankBranch || '',
      pin: s.pin || '1234',
      active: true,
    }));
    await Staff.insertMany(docs);
    res.json({ success: true, count: docs.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/change-pin', async (req, res) => {
  try {
    if (!Staff) return res.status(500).json({ error: 'DB not available' });
    const { staffId, oldPin, newPin } = req.body;
    const staff = await Staff.findOne({ staffId: staffId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (staff.pin !== oldPin) return res.status(403).json({ error: 'Wrong old PIN' });
    staff.pin = newPin;
    await staff.save();
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/reset-pin', async (req, res) => {
  try {
    if (!Staff) return res.status(500).json({ error: 'DB not available' });
    const { staffId, newPin } = req.body;
    const staff = await Staff.findOne({ staffId: staffId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    staff.pin = newPin || '1234';
    await staff.save();
    res.json({ success: true, newPin: staff.pin });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 🆕 कर्मचारी बंद / चालू — { staffId, active }
router.put('/active', async (req, res) => {
  try {
    if (!Staff) return res.status(500).json({ error: 'DB not available' });
    const { staffId, active } = req.body || {};
    const or = [{ staffId: Number(staffId) }];
    if (mongoose.isValidObjectId(String(staffId))) or.push({ _id: String(staffId) });
    const r = await Staff.updateMany({ $or: or }, { $set: { active: active !== false } });
    res.json({ success: true, changed: r.modifiedCount || 0 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
module.exports.closeLeftStaff = closeLeftStaff;