// utils/reminderSender.js — 🔔 रिमाइंडर भेजने वाला इंजन (अपने-आप बनी copy — हाथ से न बदलें)
// मूल: frontend के api/_reminderSender.js + src/utils/reminderEngine.js + src/utils/vehicleIdentity.js
// Vercel चूके तो Render इसी से वही रिमाइंडर भेजता है.
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../vphonda-frontend/api/_reminderSender.js
var reminderSender_exports = {};
__export(reminderSender_exports, {
  SLOTS: () => SLOTS,
  activeSubs: () => activeSubs,
  collect: () => collect,
  countsOf: () => countsOf,
  pushTo: () => pushTo,
  runReminders: () => runReminders,
  statusOf: () => statusOf
});
module.exports = __toCommonJS(reminderSender_exports);

// ../vphonda-frontend/src/utils/vehicleIdentity.js
var normKey = (k) => String(k || "").trim().toUpperCase();
var REG_RE = /^[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{0,3}[\s-]?\d{1,4}$/;
var OBJECTID_RE = /^[0-9A-F]{24}$/;
var isRealRegNo = (k) => {
  const s = normKey(k);
  if (!s || s === "—" || s === "-" || s === "N/A" || s === "NA") return false;
  if (s.startsWith("IMPORTED-") || s.startsWith("NO_REG_") || s.startsWith("TEMP-") || s.startsWith("AUTO-")) return false;
  if (OBJECTID_RE.test(s)) return false;
  if (/^\d+$/.test(s)) return false;
  return REG_RE.test(s.replace(/[\s-]/g, "").replace(/(.{2})(\d{1,2})/, "$1$2")) || REG_RE.test(s);
};
var phoneKey = (p) => String(p || "").replace(/\D/g, "").slice(-10);
var nameKey = (n) => String(n || "").replace(/^\d+\s*/, "").toLowerCase().replace(/[^a-z\u0900-\u097F]/g, "");
var identityOf = (rec) => {
  const reg = normKey(rec.regNo);
  if (isRealRegNo(reg)) return `REG:${reg}`;
  const ph = phoneKey(rec.phone);
  const vh = String(rec.vehicle || "").toLowerCase().replace(/\s+/g, "");
  if (ph) return `PH:${ph}|${vh}`;
  const nm = nameKey(rec.customerName);
  if (nm) return `NM:${nm}|${vh}`;
  return `KEY:${reg}`;
};
var richness = (rec) => {
  let n = 0;
  for (const [k, v] of Object.entries(rec || {})) {
    if (k === "regNo" || k === "reminderState") continue;
    if (v !== void 0 && v !== null && v !== "" && v !== 0) n++;
  }
  return n;
};
var newerDate = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const da = new Date(a), db = new Date(b);
  if (isNaN(da)) return b;
  if (isNaN(db)) return a;
  return db > da ? b : a;
};
var DATE_FIELDS = /* @__PURE__ */ new Set([
  "purchaseDate",
  "firstServiceDate",
  "secondServiceDate",
  "thirdServiceDate",
  "fourthServiceDate",
  "fifthServiceDate",
  "sixthServiceDate",
  "seventhServiceDate",
  "insuranceDate",
  "rtoDoneDate",
  "insuranceStartDate",
  "insuranceRenewalDate",
  "paymentReceivedDate"
]);
var consolidateServiceData = (sdMap) => {
  const buckets = /* @__PURE__ */ new Map();
  for (const [rawKey, rawRec] of Object.entries(sdMap || {})) {
    const key = normKey(rawKey);
    if (!key || key === "NO_REG_") continue;
    const rec = { ...rawRec, regNo: key };
    const id = identityOf(rec);
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id).push({ key, rec });
  }
  const regBuckets = [...buckets.entries()].filter(([id]) => id.startsWith("REG:"));
  for (const [id, list] of [...buckets.entries()]) {
    if (id.startsWith("REG:")) continue;
    const sample = list[0].rec;
    const ph = phoneKey(sample.phone);
    if (!ph) continue;
    const vh = String(sample.vehicle || "").toLowerCase().replace(/\s+/g, "");
    const hits = regBuckets.filter(([, rl]) => {
      const r = rl[0].rec;
      if (phoneKey(r.phone) !== ph) return false;
      const rv = String(r.vehicle || "").toLowerCase().replace(/\s+/g, "");
      return !vh || !rv || rv === vh;
    });
    if (hits.length === 1) {
      hits[0][1].push(...list);
      buckets.delete(id);
    }
  }
  const clean = {};
  const merges = [];
  const junkKeys = [];
  for (const [, list] of buckets) {
    list.sort((a, b) => {
      const ra = isRealRegNo(a.key) ? 1 : 0, rb = isRealRegNo(b.key) ? 1 : 0;
      if (ra !== rb) return rb - ra;
      return richness(b.rec) - richness(a.rec);
    });
    const primary = list[0];
    const merged = { ...primary.rec, regNo: primary.key };
    for (let i = 1; i < list.length; i++) {
      const other = list[i].rec;
      for (const [f, v] of Object.entries(other)) {
        if (v === void 0 || v === null || v === "") continue;
        if (f === "regNo") continue;
        if (f === "reminderState") {
          merged.reminderState = { ...other.reminderState || {}, ...merged.reminderState || {} };
          continue;
        }
        if (DATE_FIELDS.has(f)) {
          merged[f] = newerDate(merged[f], v);
          continue;
        }
        if (f === "pendingAmount") {
          merged[f] = Math.max(Number(merged[f] || 0), Number(v || 0));
          continue;
        }
        if (merged[f] === void 0 || merged[f] === "" || merged[f] === null) merged[f] = v;
      }
    }
    if (list.length > 1) {
      merges.push({
        keep: primary.key,
        dropped: [...new Set(list.slice(1).map((x) => x.key))],
        name: merged.customerName || "—",
        vehicle: merged.vehicle || "",
        phone: merged.phone || ""
      });
    }
    if (!isRealRegNo(primary.key)) junkKeys.push(primary.key);
    clean[primary.key] = merged;
  }
  return { clean, merges, junkKeys };
};
var dedupeReminders = (list) => {
  const seen = /* @__PURE__ */ new Map();
  for (const r of list) {
    const due = r.dueDate instanceof Date && !isNaN(r.dueDate) ? r.dueDate.toISOString().slice(0, 10) : "nodate";
    const who = phoneKey(r.customerPhone) || nameKey(r.customerName);
    const fp = `${who}|${r.type}|${r.serviceType || ""}|${due}`;
    const prev = seen.get(fp);
    if (!prev) {
      seen.set(fp, r);
      continue;
    }
    const better = isRealRegNo(r.regNo) && !isRealRegNo(prev.regNo) ? r : isRealRegNo(prev.regNo) && !isRealRegNo(r.regNo) ? prev : (r.callCount || 0) > (prev.callCount || 0) ? r : prev;
    const other = better === r ? prev : r;
    better.mergedFrom = [...better.mergedFrom || [], other.regNo].filter(Boolean);
    seen.set(fp, better);
  }
  return [...seen.values()];
};

// ../vphonda-frontend/src/utils/reminderEngine.js
var DAY = 864e5;
function istDay(v) {
  if (!v) return "";
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? "" : new Date(d.getTime() + 330 * 6e4).toISOString().slice(0, 10);
}
var istToday = () => istDay(/* @__PURE__ */ new Date());
var num = (ds) => Math.round(Date.parse(`${ds}T00:00:00Z`) / DAY);
var plus = (ds, n) => new Date((num(ds) + n) * DAY).toISOString().slice(0, 10);
var asDate = (ds) => /* @__PURE__ */ new Date(`${ds}T00:00:00+05:30`);
var NOTIFY_LADDER = [7, 3, 1, 0, -1];
var OVERDUE_LADDER = [1, 3, 7, 15, 30];
function ladderRung(daysRemaining) {
  if (daysRemaining === null || daysRemaining === void 0 || Number.isNaN(daysRemaining)) return null;
  if (daysRemaining < 0) {
    const over = -daysRemaining;
    if (over >= 60) return -30 * Math.floor(over / 30);
    return -[...OVERDUE_LADDER].reverse().find((d) => d <= over);
  }
  const up = NOTIFY_LADDER.filter((d) => d >= daysRemaining);
  return up.length ? Math.min(...up) : null;
}
var PRIORITY = {
  critical: { label: "🔴 अति ज़रूरी", rank: 0, color: "#ef4444" },
  high: { label: "🟠 ज़रूरी", rank: 1, color: "#f97316" },
  normal: { label: "🟡 सामान्य", rank: 2, color: "#eab308" },
  low: { label: "⚪ कम", rank: 3, color: "#64748b" }
};
function autoPriority(type, daysRemaining, amount = 0) {
  if (daysRemaining === null) return "low";
  if (daysRemaining < -7) return "critical";
  if (daysRemaining < 0) return type === "payment" && amount > 1e4 ? "critical" : "high";
  if (daysRemaining === 0) return "critical";
  if (daysRemaining <= 3) return "high";
  if (daysRemaining <= 7) return "normal";
  return "low";
}
var SERVICE_STEPS = [
  { done: "firstServiceDate", next: "2nd", label: "2nd Service", days: 120 },
  { done: "secondServiceDate", next: "3rd", label: "3rd Service", days: 120 },
  { done: "thirdServiceDate", next: "4th", label: "4th Service", days: 120 },
  { done: "fourthServiceDate", next: "5th", label: "5th Service", days: 120 },
  { done: "fifthServiceDate", next: "6th", label: "6th Service", days: 120 },
  { done: "sixthServiceDate", next: "7th", label: "7th Service", days: 120 }
];
var SERVICE_KEY_MAP = {
  "1st": "firstService",
  "2nd": "secondService",
  "3rd": "thirdService",
  "4th": "fourthService",
  "5th": "fifthService",
  "6th": "sixthService",
  "7th": "seventhService"
};
var fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—";
function buildReminders(sdMap, custs = [], followUps = {}, manual = [], leads = [], today = istToday()) {
  const { clean, merges } = consolidateServiceData(sdMap || {});
  const out = [];
  const left = (ds) => num(ds) - num(today);
  const findCust = (reg) => custs.find((c) => normKey(c.registrationNo || c.regNo) === normKey(reg));
  for (const [regNo, data] of Object.entries(clean)) {
    if (!regNo || regNo === "NO_REG_") continue;
    const cust = findCust(regNo);
    const nm = data.customerName || cust?.customerName || cust?.name || "Unknown";
    const ph = data.phone || cust?.phone || "";
    const vh = data.vehicle || cust?.vehicleModel || "";
    const custId = cust?._id || regNo;
    const state = data.reminderState || {};
    const stateOf = (rid, key, due) => {
      const st = state[rid];
      if (!st) return { closed: false, snoozed: false, st: null };
      if (st.closedAt) {
        const old = key && (st.forKey ? st.forKey !== key : rid.startsWith("insr-") && due && num(istDay(st.closedAt)) < num(due) - 90);
        if (!old) return { closed: true, snoozed: false, st };
        return { closed: false, snoozed: false, st: null };
      }
      if (st.snoozeUntil && istDay(st.snoozeUntil) > today) return { closed: false, snoozed: true, st };
      return { closed: false, snoozed: false, st };
    };
    const add = (r) => {
      const ds = r.dueDate ? istDay(r.dueDate) : "";
      const key = ["payment", "insurance-renewal", "followup"].includes(r.type) ? `${ds}|${Math.round(r.amount || 0)}` : "";
      const s = stateOf(r.id, key, ds);
      out.push({
        ...r,
        source: "auto",
        stateKey: key,
        priority: r.priority || autoPriority(r.type, r.daysRemaining, r.amount || 0),
        customerId: custId,
        customerName: nm,
        customerPhone: ph,
        vehicle: vh,
        regNo,
        closed: s.closed,
        snoozed: s.snoozed,
        stateInfo: s.st,
        lastCallStatus: followUps[r.id]?.slice(-1)[0]?.status || null,
        callCount: followUps[r.id]?.length || 0
      });
    };
    const pend = parseFloat(data.pendingAmount || 0);
    if (pend > 0 && !data.paymentReceivedDate) {
      const dueDs = istDay(data.paymentDueDate);
      const hasDue = !!dueDs;
      let dr = null, dd = null;
      if (hasDue) {
        dd = asDate(dueDs);
        dr = left(dueDs);
      }
      add({
        id: `pay-${regNo}`,
        type: "payment",
        serviceType: null,
        title: "💳 Payment बाक़ी",
        description: `बकाया: ₹${pend.toLocaleString("en-IN")}${hasDue ? ` | Due: ${fmtDate(dd)}` : " | तारीख़ तय नहीं"}`,
        daysRemaining: hasDue ? dr : null,
        status: hasDue ? dr <= 3 ? "critical" : "warning" : "info",
        dueDate: dd,
        amount: pend,
        notifiable: hasDue,
        needsDate: !hasDue
      });
    }
    if (istDay(data.insuranceDate) && !data.rtoDoneDate) {
      const rtoDs = plus(istDay(data.insuranceDate), 7);
      const rto = asDate(rtoDs);
      const dr = left(rtoDs);
      if (dr >= -30 && dr <= 7) add({
        id: `ins-${regNo}`,
        type: "insurance",
        serviceType: null,
        title: "🚗 RTO बाक़ी",
        description: `Insurance: ${fmtDate(data.insuranceDate)} | Deadline: ${fmtDate(rto)}`,
        daysRemaining: dr,
        status: dr <= 1 ? "critical" : "warning",
        dueDate: rto,
        notifiable: true
      });
    }
    let lsInsDate = null, lsRenewed = null;
    try {
      lsInsDate = localStorage.getItem(`vp_ins_${regNo}`);
      lsRenewed = localStorage.getItem(`vp_ins_renewed_${regNo}`);
    } catch {
    }
    const realStart = lsInsDate || data.insuranceStartDate || data.insuranceDate;
    const guessStart = !realStart && istDay(data.purchaseDate) ? plus(istDay(data.purchaseDate), 3) : null;
    const insStartRaw = istDay(realStart) || guessStart;
    if (insStartRaw && !data.insuranceRenewed && !lsRenewed) {
      const insStart = asDate(insStartRaw);
      const renewalDs = plus(insStartRaw, 335), expiryDs = plus(insStartRaw, 365);
      const renewalDue = asDate(renewalDs), insExpiry = asDate(expiryDs);
      const dr = left(renewalDs);
      if (dr >= -30 && dr <= 60) {
        const isEstimated = !realStart;
        add({
          id: `insr-${regNo}`,
          type: "insurance-renewal",
          serviceType: null,
          title: left(expiryDs) < 0 ? "🛡️ Insurance Expired!" : "🛡️ Insurance Renewal",
          description: `Start: ${fmtDate(insStart)} | Expiry: ${fmtDate(insExpiry)} | Renewal: ${fmtDate(renewalDue)}${isEstimated ? " — अनुमानित" : ""}`,
          daysRemaining: dr,
          status: dr <= 15 ? "critical" : "warning",
          dueDate: renewalDue,
          insuranceStartDate: insStartRaw,
          insuranceExpiryDate: expiryDs,
          isEstimated,
          notifiable: !isEstimated,
          needsDate: isEstimated
        });
      }
    }
    for (const [rid, entries] of Object.entries(followUps || {})) {
      if (!rid.endsWith(regNo)) continue;
      const last = entries?.[entries.length - 1];
      if (!last?.nextCallDate || last.status === "done") continue;
      const fid = `fu-${regNo}`;
      const fuDs = istDay(last.nextCallDate);
      if (!fuDs) continue;
      const due = asDate(fuDs);
      const dr = left(fuDs);
      if (dr > 30 || dr < -30) continue;
      add({
        id: fid,
        type: "followup",
        serviceType: null,
        title: "📞 Follow-up call",
        description: `${last.note && last.note !== "—" ? `"${last.note}" — ` : ""}call करनी है ${fmtDate(due)}`,
        daysRemaining: dr,
        status: dr <= 0 ? "critical" : "warning",
        dueDate: due,
        notifiable: true
      });
      break;
    }
    if (istDay(data.purchaseDate) && !data.firstServiceDate) {
      const dueDs = plus(istDay(data.purchaseDate), 30);
      const due = asDate(dueDs);
      const dr = left(dueDs);
      if (dr >= -60) add({
        id: `svc-1st-${regNo}`,
        type: "service",
        serviceType: "1st",
        title: "🔧 1st Service",
        description: `खरीद: ${fmtDate(data.purchaseDate)} | Due: ${fmtDate(due)}`,
        daysRemaining: dr,
        status: dr <= 0 ? "critical" : "warning",
        dueDate: due,
        notifiable: true
      });
    } else {
      for (const svc of SERVICE_STEPS) {
        const doneDate = istDay(data[svc.done]);
        const nextKey = (SERVICE_KEY_MAP[svc.next] || "") + "Date";
        if (doneDate && !data[nextKey]) {
          const dueDs = plus(doneDate, svc.days);
          const due = asDate(dueDs);
          const dr = left(dueDs);
          if (dr >= -60) add({
            id: `svc-${svc.next}-${regNo}`,
            type: "service",
            serviceType: svc.next,
            title: `🔧 ${svc.label}`,
            description: `पिछली: ${fmtDate(doneDate)} | Due: ${fmtDate(due)}`,
            daysRemaining: dr,
            status: dr <= 0 ? "critical" : "warning",
            dueDate: due,
            notifiable: true
          });
          break;
        }
      }
    }
  }
  (Array.isArray(manual) ? manual : []).forEach((m) => {
    if (!m || m.status === "cancelled") return;
    const own = istDay(m.dueDate), sn = istDay(m.snoozeUntil);
    const dueDs = sn && (!own || sn > own) ? sn : own;
    const due = dueDs ? asDate(dueDs) : null;
    const dr = dueDs ? left(dueDs) : null;
    const snoozed = sn && sn > today;
    out.push({
      id: `man-${m._id}`,
      mongoId: m._id,
      source: "manual",
      type: m.type && m.type !== "manual" ? m.type : "manual",
      serviceType: null,
      title: m.title || "📌 Reminder",
      description: m.notes || (m.customerName ? `${m.customerName}${m.vehicle ? ` · ${m.vehicle}` : ""}` : "हाथ से जोड़ा गया"),
      daysRemaining: dr,
      status: dr === null ? "info" : dr <= 0 ? "critical" : dr <= 3 ? "critical" : "warning",
      dueDate: due,
      priority: m.priority || autoPriority("manual", dr),
      notifiable: dr !== null,
      needsDate: dr === null,
      customerId: m.customerId || "",
      customerName: m.customerName || m.title || "—",
      customerPhone: m.phone || "",
      vehicle: m.vehicle || "",
      regNo: m.regNo || "",
      assignedTo: m.assignedTo || "",
      assignedToName: m.assignedToName || "",
      notifiedRungs: m.notifiedRungs || [],
      closed: m.status === "completed",
      snoozed: !!snoozed,
      stateInfo: m.status === "completed" ? { closedAt: m.completedAt, reason: "पूरा हुआ" } : snoozed ? { snoozeUntil: m.snoozeUntil, reason: "टाला हुआ" } : null,
      completedAt: m.completedAt || null,
      lastCallStatus: null,
      callCount: 0
    });
  });
  (Array.isArray(leads) ? leads : []).forEach((L) => {
    const ds = istDay(L?.nextFollowUp);
    if (!ds || L.converted || ["won", "lost"].includes(L.stage)) return;
    const dr = left(ds);
    if (dr > 30 || dr < -60) return;
    const lid = String(L.localId || L._id || L.id || "");
    const lastNote = (L.followUps || []).slice(-1)[0]?.note || L.notes || "";
    out.push({
      id: `lead-${lid}`,
      leadId: lid,
      source: "lead",
      type: "followup",
      serviceType: null,
      stateKey: "",
      title: "👤 Lead — call करनी है",
      description: `${L.interestedModel ? `${L.interestedModel} · ` : ""}${lastNote ? `"${String(lastNote).slice(0, 60)}"` : "पूछताछ की थी"}`,
      daysRemaining: dr,
      status: dr <= 0 ? "critical" : "warning",
      dueDate: asDate(ds),
      priority: autoPriority("followup", dr),
      notifiable: true,
      needsDate: false,
      customerId: "",
      customerName: L.name || "Lead",
      customerPhone: L.phone || "",
      vehicle: L.interestedModel || "",
      regNo: "",
      leadFollowUps: L.followUps || [],
      closed: false,
      snoozed: false,
      stateInfo: null,
      lastCallStatus: null,
      callCount: (L.followUps || []).length
    });
  });
  const reminders = [...dedupeReminders(out.filter((r) => r.source === "auto")), ...out.filter((r) => r.source !== "auto")];
  reminders.sort((a, b) => {
    const aN = a.daysRemaining === null, bN = b.daysRemaining === null;
    if (aN !== bN) return aN ? 1 : -1;
    if (aN && bN) return 0;
    const pa = PRIORITY[a.priority]?.rank ?? 2, pb = PRIORITY[b.priority]?.rank ?? 2;
    if (pa !== pb) return pa - pb;
    return a.daysRemaining - b.daysRemaining;
  });
  return { reminders, mergeInfo: merges };
}

// ../vphonda-frontend/api/_reminderSender.js
var DAY2 = 864e5;
var SLOTS = [
  { n: 1, at: "10:00", types: ["service"], label: "🔧 सर्विस" },
  { n: 2, at: "11:00", types: ["payment"], label: "💳 पैसे" },
  { n: 3, at: "12:00", types: ["insurance-renewal"], label: "🛡️ Insurance" },
  { n: 4, at: "14:00", types: ["payment"], label: "💳 पैसे" },
  { n: 5, at: "15:00", types: ["service"], label: "🔧 सर्विस" },
  { n: 6, at: "16:00", types: ["insurance-renewal"], label: "🛡️ Insurance" },
  { n: 7, at: "17:00", types: ["insurance"], label: "🚗 RTO" }
];
var LAST_TIME = "20:30";
var MAX_EACH = 6;
var MAX_OLD = 2;
var ANY_SLOT = ["manual", "followup"];
var istHM = (ms) => new Date(ms + 330 * 6e4).toISOString().slice(11, 16);
var digits = (p) => String(p || "").replace(/\D/g, "").slice(-10);
var money = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
var num2 = (ds) => Math.round(Date.parse(`${ds}T00:00:00Z`) / DAY2);
var isDup = (e) => e?.code === 11e3 || /E11000/.test(e?.message || "");
var rungOf = (r) => {
  const d = r.daysRemaining;
  if (r.type === "insurance" && d !== null && d >= 0) return d <= 4 ? d : null;
  return ladderRung(d);
};
var keyOf = (r) => `${r.id}@${rungOf(r)}@${istDay(r.dueDate) || "x"}`;
function rtoReminders(rows, today) {
  const real = (s) => /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(String(s || "").toUpperCase().replace(/[\s-]/g, ""));
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && s >= "2024-06-01" && num2(s) <= num2(today) + 1;
  return rows.filter((r) => !r.rtoDate && !r.doneInApp && !real(r.regNo)).map((r) => {
    const base = ok(r.insDate) ? r.insDate : ok(r.saleDate) ? r.saleDate : "";
    if (!base) return null;
    const due = new Date((num2(base) + 7) * DAY2).toISOString().slice(0, 10);
    return {
      id: `rto-${r._id}`,
      type: "insurance",
      title: "🚗 RTO बाक़ी",
      customerName: r.name || "—",
      customerPhone: r.phone || "",
      vehicle: r.model || "",
      regNo: "",
      daysRemaining: num2(due) - num2(today),
      dueDate: due,
      notifiable: true,
      url: "/rto"
    };
  }).filter(Boolean);
}
async function collect(db, today) {
  const all = async (name, q = {}, projection) => {
    try {
      return await db.collection(name).find(q, projection ? { projection } : void 0).toArray();
    } catch {
      return [];
    }
  };
  const [sd, custs, manual, leads, fus, rto] = await Promise.all([
    db.collection("servicedatas").find({}).toArray(),
    // यह न मिले तो error ऊपर जाए (slot दोबारा चलेगा)
    all("customers", {}, { customerName: 1, name: 1, phone: 1, registrationNo: 1, regNo: 1, vehicleModel: 1 }),
    all("reminders", { status: { $nin: ["completed", "cancelled"] } }),
    all("visitors", { nextFollowUp: { $nin: ["", null] } }),
    all("followups", {}, { reminderId: 1, date: 1, status: 1, note: 1, nextCallDate: 1 }),
    all("rtorecords", { doneInApp: { $ne: true } }, { name: 1, phone: 1, model: 1, regNo: 1, rtoDate: 1, insDate: 1, saleDate: 1, doneInApp: 1 })
  ]);
  const map = {};
  sd.forEach((r, i) => {
    const k = String(r.regNo || r._id || i);
    map[map[k] ? `${k} ` : k] = r;
  });
  const log = {};
  [...fus].sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((f) => {
    (log[f.reminderId] ||= []).push(f);
  });
  const { reminders } = buildReminders(map, custs, log, manual, leads, today);
  const rtos = rtoReminders(rto, today);
  const rtoPhones = new Set(rtos.map((r) => digits(r.customerPhone)).filter(Boolean));
  return [...reminders.filter((r) => !(r.type === "insurance" && rtoPhones.has(digits(r.customerPhone)))), ...rtos].filter((r) => !r.closed && !r.snoozed && r.notifiable && r.daysRemaining !== null);
}
function countsOf(live) {
  const c = { today: 0, tomorrow: 0, overdue: 0, week: 0 };
  live.forEach((r) => {
    const d = r.daysRemaining;
    if (d < 0) c.overdue++;
    else if (d === 0) c.today++;
    else if (d === 1) c.tomorrow++;
    else if (d <= 7) c.week++;
  });
  return c;
}
async function activeSubs(db) {
  const col = db.collection("pushsubscriptions");
  let subs = (await col.find({}).toArray()).filter((s) => s.endpoint && s.keys?.p256dh && s.keys?.auth);
  try {
    const staff = await db.collection("staffs").find({}, { projection: { staffId: 1, active: 1 } }).toArray();
    const on = new Set(staff.filter((s) => s.active !== false).map((s) => String(s.staffId)));
    const off = new Set(staff.filter((s) => s.active === false).map((s) => String(s.staffId)).filter((x) => !on.has(x)));
    const gone = subs.filter((s) => s.userId && off.has(String(s.userId)));
    if (gone.length) {
      await col.deleteMany({ endpoint: { $in: gone.map((s) => s.endpoint) } });
      subs = subs.filter((s) => !gone.includes(s));
    }
  } catch {
  }
  return subs;
}
async function pushTo(db, webpush, subs, data) {
  const payload = JSON.stringify({ icon: "/icons/icon-192x192.png", badge: "/icons/icon-96x96.png", ...data });
  const res = await Promise.allSettled(subs.map((s) => webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 12 * 3600, urgency: "high", timeout: 1e4 })));
  const out = { sent: 0, fail: {} }, dead = [];
  res.forEach((r, i) => {
    if (r.status === "fulfilled") {
      out.sent++;
      return;
    }
    const code = String(r.reason?.statusCode || "network");
    out.fail[code] = (out.fail[code] || 0) + 1;
    if (code === "404" || code === "410") dead.push(subs[i].endpoint);
  });
  if (dead.length) await db.collection("pushsubscriptions").deleteMany({ endpoint: { $in: dead } }).catch(() => {
  });
  return out;
}
var score = (r) => {
  const d = r.daysRemaining, mine = ANY_SLOT.includes(r.type) || r.source === "manual";
  if (d === 0) return 0;
  if (mine && d < 0) return 1;
  if (d === 1) return 2;
  if (r.type === "insurance") return 3;
  if (d > 1 && d <= 3) return 4;
  if (d < 0 && d >= -7) return 5;
  if (d > 3) return 6;
  return 7;
};
function textOf(r, extra) {
  const d = r.daysRemaining, ph = digits(r.customerPhone);
  const when = d === 0 ? r.type === "insurance" ? "🔴 आज आख़िरी दिन!" : "📅 आज है" : d === 1 ? "⏰ कल है" : d > 1 ? `⏰ ${d} दिन बाक़ी` : r.type === "insurance" ? `🚨 ${-d} दिन से पेनल्टी लग रही` : `🚨 ${-d} दिन ऊपर हो गए`;
  const same = r.source === "manual" && r.customerName === r.title;
  return {
    title: same ? r.title : `${r.customerName} — ${r.title}`,
    body: [when + (r.amount ? ` · ${money(r.amount)}` : ""), [r.vehicle && `🏍 ${r.vehicle}`, ph && `📞 ${ph}`].filter(Boolean).join(" · "), extra ? `➕ इनके ${extra} और काम बाक़ी` : ""].filter(Boolean).join("\n"),
    url: r.url || `/reminders?rid=${encodeURIComponent(r.id)}&focus=${encodeURIComponent(r.customerName)}&phone=${ph}&type=${r.type}`,
    tag: `vph-${r.id}`,
    type: r.type
  };
}
var indexed = false;
async function ensureIndexes(db) {
  if (indexed) return;
  indexed = true;
  await db.collection("reminderpushes").createIndex({ at: 1 }, { expireAfterSeconds: 120 * 86400 }).catch(() => {
  });
  await db.collection("reminderruns").createIndex({ at: 1 }, { expireAfterSeconds: 15 * 86400 }).catch(() => {
  });
}
async function runReminders(db, webpush, { slot = null, source = "vercel", note = "", now = Date.now() } = {}) {
  const today = istDay(new Date(now)), hm = istHM(now);
  if (hm > LAST_TIME) return { ok: true, mode: "too-late" };
  const due = SLOTS.filter((s) => s.n === Number(slot) ? s.at <= hm : istHM(now - 5 * 6e4) >= s.at && s.at <= hm);
  if (!due.length) return { ok: true, mode: "nothing-now" };
  await ensureIndexes(db);
  const runs = db.collection("reminderruns"), sentCol = db.collection("reminderpushes");
  const claim = async (col, _id, extra = {}) => {
    try {
      await col.insertOne({ _id, at: new Date(now), ...extra });
      return true;
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
  };
  const mine = [];
  for (const s of due) if (await claim(runs, `${today}#${s.n}`, { day: today, slot: s.n, source, ...note ? { note } : {} })) mine.push(s);
  if (!mine.length) return { ok: true, mode: "already-done" };
  const ids = mine.map((s) => `${today}#${s.n}`);
  try {
    const [subs, live] = await Promise.all([activeSubs(db), collect(db, today)]);
    const save = async (x) => {
      await runs.updateMany({ _id: { $in: ids } }, { $set: x }).catch(() => {
      });
      return { ok: true, slots: mine.map((s) => s.n), ...x };
    };
    if (!subs.length) return save({ mode: "no-devices", devices: 0, sent: 0, count: 0 });
    const total = { sent: 0, fail: {}, count: 0 };
    const add = (r) => {
      total.sent += r.sent;
      Object.entries(r.fail).forEach(([k, v]) => {
        total.fail[k] = (total.fail[k] || 0) + v;
      });
    };
    const c = countsOf(live);
    if (c.today + c.tomorrow + c.overdue > 0 && await claim(runs, `${today}#सार`, { day: today })) {
      const by = (t) => live.filter((r2) => r2.daysRemaining <= 1 && t.includes(r2.type)).length;
      const parts = [["🔧 सर्विस", ["service"]], ["💳 पैसे", ["payment"]], ["🛡️ Insurance", ["insurance-renewal"]], ["🚗 RTO", ["insurance"]], ["📞 call/काम", ANY_SLOT]].map(([l, t]) => [l, by(t)]).filter((x) => x[1]).map(([l, n]) => `${l} ${n}`).join(" · ");
      const r = await pushTo(db, webpush, subs, { title: "🔔 VP Honda — आज के काम", body: `📅 आज ${c.today} · ⏰ कल ${c.tomorrow} · 🚨 निकल चुके ${c.overdue}
${parts}`, url: "/reminders", tag: `vph-day-${today}` });
      add(r);
      total.count++;
      if (!r.sent) await runs.deleteOne({ _id: `${today}#सार` }).catch(() => {
      });
    }
    const types = new Set(mine.flatMap((s) => s.types));
    const cand = live.filter((r) => rungOf(r) !== null && (types.has(r.type) || ANY_SLOT.includes(r.type) || r.source === "manual" || r.daysRemaining === 0 || r.daysRemaining === 1));
    const gone = new Set((await sentCol.find({ _id: { $in: cand.map(keyOf) } }).toArray()).map((x) => x._id));
    const fresh = cand.filter((r) => !gone.has(keyOf(r))).sort((a, b) => score(a) - score(b) || (b.amount || 0) - (a.amount || 0) || b.daysRemaining - a.daysRemaining);
    const people = /* @__PURE__ */ new Map();
    for (const r of fresh) {
      const k = r.source === "manual" ? r.id : digits(r.customerPhone) || `${r.customerName}|${r.regNo}`;
      if (people.has(k)) people.get(k).extra++;
      else people.set(k, { r, extra: 0 });
    }
    let old = 0;
    const picks = [...people.values()].filter(({ r }) => score(r) < 7 || old++ < MAX_OLD).slice(0, MAX_EACH);
    await Promise.all(picks.map(async ({ r, extra }) => {
      const k = keyOf(r);
      if (!await claim(sentCol, k)) return;
      const own = r.assignedTo ? subs.filter((s) => String(s.userId || "") === String(r.assignedTo)) : [];
      const out = await pushTo(db, webpush, own.length ? own : subs, textOf(r, extra)).catch(() => ({ sent: 0, fail: { error: 1 } }));
      add(out);
      total.count++;
      if (!out.sent) await sentCol.deleteOne({ _id: k }).catch(() => {
      });
    }));
    return await save({ mode: "sent", devices: subs.length, sent: total.sent, count: total.count, waiting: Math.max(0, people.size - picks.length), ...Object.keys(total.fail).length ? { fail: total.fail } : {} });
  } catch (e) {
    await runs.deleteMany({ _id: { $in: ids } }).catch(() => {
    });
    throw e;
  }
}
async function statusOf(db, deviceId = "", now = Date.now()) {
  const today = istDay(new Date(now)), hm = istHM(now);
  const [subs, runs, live] = await Promise.all([
    db.collection("pushsubscriptions").find({}, { projection: { deviceId: 1, userName: 1 } }).toArray(),
    db.collection("reminderruns").find({}).sort({ at: -1 }).limit(30).toArray(),
    collect(db, today)
  ]);
  const byUser = {};
  subs.forEach((s) => {
    const k = s.userName || "बिना नाम";
    byUser[k] = (byUser[k] || 0) + 1;
  });
  const list = runs.filter((r) => r.slot);
  const last = list.find((r) => r.sent > 0);
  return {
    ok: true,
    today,
    devices: subs.length,
    byUser,
    thisDevice: !!deviceId && subs.some((s) => s.deviceId === deviceId),
    counts: countsOf(live),
    slots: SLOTS.map((s) => {
      const r = list.find((x) => x.day === today && x.slot === s.n);
      return { n: s.n, at: s.at, label: s.label, state: r ? "done" : hm > LAST_TIME ? s.at <= hm ? "missed" : "later" : s.at <= hm ? "pending" : "later", sent: r?.sent || 0, count: r?.count || 0, source: r?.source || "", fail: r?.fail || null };
    }),
    lastSentAt: last?.at || null,
    vercelDbError: list.slice(0, 7).some((r) => r.note === "vercel-db") && !list.slice(0, 7).some((r) => r.source === "vercel")
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  SLOTS,
  activeSubs,
  collect,
  countsOf,
  pushTo,
  runReminders,
  statusOf
});
