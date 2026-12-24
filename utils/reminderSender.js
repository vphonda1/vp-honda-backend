// utils/reminderSender.js — 🔔 रिमाइंडर का पूरा हिसाब और भेजने वाला इंजन (अपने-आप बनी copy — हाथ से न बदलें)
// मूल: frontend के api/_reminderSender.js + src/utils/reminderEngine.js + src/utils/serviceBook.js + src/utils/vehicleIdentity.js
// Reminders पेज, सहायक और notification — सबकी गिनती यहीं से; Vercel चूके तो Render इसी से भेजता है.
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

// api/_reminderSender.js
var reminderSender_exports = {};
__export(reminderSender_exports, {
  SLOTS: () => SLOTS,
  activeSubs: () => activeSubs,
  collect: () => collect,
  countsOf: () => countsOf,
  linkRecords: () => linkRecords,
  listAll: () => listAll,
  pushTo: () => pushTo,
  readBook: () => readBook,
  runReminders: () => runReminders,
  sendDay: () => sendDay,
  singleIds: () => singleIds,
  statusOf: () => statusOf
});
module.exports = __toCommonJS(reminderSender_exports);

// src/utils/vehicleIdentity.js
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

// src/utils/reminderEngine.js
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
  const up2 = NOTIFY_LADDER.filter((d) => d >= daysRemaining);
  return up2.length ? Math.min(...up2) : null;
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
var nthName = (n) => n >= 1 && n <= 20 ? `${n}${["st", "nd", "rd"][n - 1] || "th"}` : "";
var DAY_FMT = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
var fmtDate = (d) => {
  if (!d) return "—";
  const x = new Date(d);
  return Number.isNaN(+x) ? "Invalid Date" : DAY_FMT.format(x);
};
function kist(t, today) {
  const e = Number(t.emiAmount) || 0, n = Number(t.totalEmis) || 0, ds = istDay(t.startDate), paid = (t.entries || []).reduce((s, x) => s + (Number(x.amount) || 0), 0), rem = Math.max(0, e * n - paid);
  if (!(e > 0) || !(rem > 0) || !ds) return null;
  const [y, m, d] = ds.split("-").map(Number), on = (k) => new Date(Date.UTC(y, m - 1 + k, d)).toISOString().slice(0, 10), k0 = Math.floor(paid / e);
  let due = 0;
  while (due < n && on(due) <= today) due++;
  return { ...t, left: Math.min(rem, due * e > paid ? due * e - paid : e - paid % e), dueDate: on(k0), emiNo: `${k0 + 1}${due > k0 + 1 ? `–${due}` : ""}/${n}`, notes: `किस्त ${k0 + 1}${due > k0 + 1 ? ` से ${due}` : ""}, कुल ${n}${t.financer ? ` · ${t.financer}` : ""}` };
}
function buildReminders(sdMap, custs = [], followUps = {}, manual = [], leads = [], today = istToday(), opts = {}) {
  const { clean, merges } = opts.book ? { clean: sdMap || {}, merges: [] } : consolidateServiceData(sdMap || {});
  const trackers = (opts.trackers || []).filter((t) => (t.status || "active") === "active").map((t) => t.type === "emi" ? kist(t, today) : { ...t, left: Math.max(0, (Number(t.pendingAmount) || 0) - (t.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0)) }).filter((t) => t && t.left > 0), usedT = /* @__PURE__ */ new Set();
  const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
  const out = [];
  const left = (ds) => num(ds) - num(today);
  const findCust = (reg) => custs.find((c) => normKey(c.registrationNo || c.regNo) === normKey(reg));
  for (const [regNo, data] of Object.entries(clean)) {
    if (!regNo || regNo === "NO_REG_") continue;
    const cust = opts.book ? null : findCust(regNo);
    const nm = data.customerName || cust?.customerName || cust?.name || "Unknown";
    const ph = data.phone || cust?.phone || "";
    const vh = data.vehicle || cust?.vehicleModel || "";
    const custId = data.customerId || cust?._id || (opts.book ? "" : regNo);
    const state = data.reminderState || {};
    const stateOf = (rid, key, due, alt) => {
      const st = state[rid];
      if (!st) return { closed: false, snoozed: false, st: null };
      if (st.closedAt) {
        const old = key && (st.forKey ? st.forKey !== key && st.forKey !== alt : rid.startsWith("insr-") && due && num(istDay(st.closedAt)) < num(due) - 90);
        if (!old) return { closed: true, snoozed: false, st };
        return { closed: false, snoozed: false, st: null };
      }
      if (st.snoozeUntil && istDay(st.snoozeUntil) > today) return { closed: false, snoozed: true, st };
      return { closed: false, snoozed: false, st };
    };
    const add = (r) => {
      const ds = r.dueDate ? istDay(r.dueDate) : "";
      const key = ["payment", "insurance-renewal", "followup"].includes(r.type) ? `${ds}|${Math.round(r.amount || 0)}` : "";
      const s = stateOf(r.id, key, ds, r.altKey);
      out.push({
        ...r,
        altKey: void 0,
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
    const mineT = trackers.filter((t) => t.type !== "emi" && !usedT.has(t) && (t.sdKey && [regNo, ...data.olds || []].includes(normKey(t.sdKey)) || pend > 0 && ten(ph) && ten(t.customerPhone) === ten(ph) && Math.abs(t.left - pend) < 1));
    if (pend > 0 && !data.paymentReceivedDate) {
      mineT.forEach((t) => usedT.add(t));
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
        trackerId: mineT.length === 1 ? String(mineT[0]._id) : "",
        notifiable: hasDue,
        needsDate: !hasDue
      });
    }
    const R = data.rto, rtoOk = (d) => d && d >= "2024-06-01" && num(d) <= num(today) + 1;
    const newSale = opts.book && data.ours && istDay(data.purchaseDate) && left(istDay(data.purchaseDate)) >= -45 ? istDay(data.purchaseDate) : "";
    const rtoBase = R && rtoOk(istDay(R.insDate)) ? istDay(R.insDate) : R ? "" : istDay(data.insuranceDate) || (newSale ? istDay(data.insuranceStartDate) : "");
    const rtoLeft = !data.rtoDoneDate && !isRealRegNo(regNo) && !(R && (R.rtoDate || R.doneInApp || isRealRegNo(R.regNo)));
    const soldOn = R ? rtoOk(istDay(R.saleDate)) ? istDay(R.saleDate) : "" : newSale;
    if (!rtoBase && rtoLeft && soldOn && left(soldOn) >= -120) {
      const ds = plus(soldOn, 1), dr = left(ds);
      add({
        id: R ? `insdo-${R._id}` : `insdo-${regNo}`,
        type: "insurance",
        need: "ins",
        serviceType: null,
        rtoId: R ? String(R._id) : "",
        ...R ? { url: "/rto" } : {},
        soldOn,
        title: "🛡️ बीमा कराना है",
        description: `बिक्री: ${fmtDate(soldOn)} | बीमे की तारीख़ नहीं भरी | RTO बीमे के बाद ही होगा`,
        daysRemaining: dr,
        status: dr <= 0 ? "critical" : "warning",
        dueDate: asDate(ds),
        notifiable: true
      });
    }
    if (rtoBase && rtoLeft) {
      const rtoDs = plus(rtoBase, 7), rto = asDate(rtoDs), dr = left(rtoDs);
      if (dr <= (R ? 4 : 7) && (R || dr >= -30)) add({
        id: R ? `rto-${R._id}` : `ins-${regNo}`,
        type: "insurance",
        serviceType: null,
        rtoId: R ? String(R._id) : "",
        ...R ? { url: "/rto" } : {},
        title: "🚗 RTO बाक़ी",
        description: `बीमा: ${fmtDate(rtoBase)} | आख़िरी दिन: ${fmtDate(rto)}${dr < 0 ? " — पेनल्टी लग रही" : ""}`,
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
    const insStartRaw = istDay(realStart) || (data.ours === false ? "" : istDay(data.purchaseDate));
    if (insStartRaw && !data.insuranceRenewed && !lsRenewed) {
      const yearOn = (k2) => `${Number(insStartRaw.slice(0, 4)) + k2}${insStartRaw.slice(4) === "-02-29" ? "-02-28" : insStartRaw.slice(4)}`;
      let k = 1;
      while (k < 15 && left(plus(yearOn(k), -1)) < -45) k++;
      const expiryDs = plus(yearOn(k), -1), dr = left(expiryDs);
      if (dr <= 45) {
        const isEstimated = !realStart;
        add({
          id: `insr-${regNo}`,
          type: "insurance-renewal",
          serviceType: null,
          altKey: `${plus(insStartRaw, 335)}|0`,
          title: dr < 0 ? "🛡️ बीमा ख़त्म हो गया" : "🛡️ बीमा ख़त्म होने वाला है",
          description: `ख़त्म: ${fmtDate(asDate(expiryDs))}${k > 1 ? ` (${k}वाँ साल)` : ""} | शुरू: ${fmtDate(asDate(insStartRaw))}${isEstimated ? " — बिक्री की तारीख़ से माना" : ""}`,
          daysRemaining: dr,
          status: dr <= 7 ? "critical" : "warning",
          dueDate: asDate(expiryDs),
          insuranceStartDate: insStartRaw,
          insuranceExpiryDate: expiryDs,
          insYear: k,
          isEstimated,
          notifiable: true,
          needsDate: false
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
    if (opts.book && data.lastVisit?.date) {
      const dr = left(plus(istDay(data.lastVisit.date), 2)), fid = `aft-${istDay(data.lastVisit.date).replace(/-/g, "")}-${regNo}`, last = (followUps[fid] || []).at(-1);
      if (dr <= 1 && dr >= -8 && !(last && !["no_answer", "busy", "later"].includes(last.status))) add({
        id: fid,
        type: "followup",
        serviceType: null,
        after: istDay(data.lastVisit.date),
        title: "⭐ सर्विस के बाद हाल-चाल",
        description: `${fmtDate(asDate(istDay(data.lastVisit.date)))} को सर्विस हुई थी। गाड़ी ठीक चल रही है, पूछ लें`,
        daysRemaining: dr,
        status: "warning",
        dueDate: asDate(plus(istDay(data.lastVisit.date), 2)),
        notifiable: dr === 0
      });
    }
    if (opts.book) {
      const x = data.next;
      if (x) {
        const n = x.n, nth = nthName(n), dr = left(x.date), lapsed = dr < -60, km = (v) => Number(v).toLocaleString("en-IN");
        add({
          id: `svc-${nth || "next"}-${regNo}`,
          type: "service",
          serviceType: nth || null,
          serviceNo: n,
          kind: x.kind,
          title: nth ? `🔧 ${nth} Service` : "🔧 अगली सर्विस",
          description: x.last ? `पिछली${x.last.n ? ` (${nthName(x.last.n)})` : ""}: ${fmtDate(asDate(x.last.date))}${x.last.km ? ` · ${km(x.last.km)} KM` : ""} | अगली: ${fmtDate(asDate(x.date))}${x.km ? ` या ${km(x.km)} KM` : ""}` : `बिक्री: ${fmtDate(asDate(istDay(data.purchaseDate)))} | पहली सर्विस: ${fmtDate(asDate(x.date))} या ${km(x.km)} KM`,
          daysRemaining: dr,
          status: dr <= 0 ? "critical" : "warning",
          dueDate: asDate(x.date),
          notifiable: !lapsed,
          lapsed,
          ...lapsed ? { priority: "low" } : {},
          lastDate: x.last?.date || "",
          lastKm: x.last?.km || 0,
          lastNo: x.last?.n || 0,
          dueKm: x.km,
          kmNow: x.kmNow,
          by: x.by,
          kit: x.kit || [],
          saleDate: istDay(data.purchaseDate)
        });
      }
    } else if (istDay(data.purchaseDate) && !data.firstServiceDate) {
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
  const bought = opts.bought || {};
  (opts.quotes || []).forEach((q) => {
    const made = istDay(q.date || q.createdAt), ph = ten(q.mobile || q.phone);
    if (!made || ph && bought[ph] >= made) return;
    const calls = (q.followUpDates || []).map(istDay).filter(Boolean).sort(), lastCall = calls.at(-1) || "", fix = istDay(q.followupDate), ds = fix && fix > lastCall ? fix : calls.length || fix ? "" : plus(made, 2);
    if (!ds) return;
    const dr = left(ds);
    if (dr > 30 || dr < -30) return;
    out.push({
      id: `quo-${q._id}`,
      quoteId: String(q._id),
      source: "quote",
      type: "followup",
      serviceType: null,
      stateKey: "",
      title: "📋 Quotation वाले को call",
      heat: q.status || "",
      description: `${q.quotationNo || "Quotation"} · ${fmtDate(asDate(made))}${q.finalAmount || q.total ? ` · ₹${Number(q.finalAmount || q.total).toLocaleString("en-IN")}` : ""}${calls.length ? ` · ${calls.length} बार बात हुई` : ""}`,
      daysRemaining: dr,
      status: dr <= 0 ? "critical" : "warning",
      dueDate: asDate(ds),
      priority: q.status === "Hot" && dr <= 0 ? "high" : autoPriority("followup", dr),
      notifiable: true,
      needsDate: false,
      customerId: "",
      customerName: q.customerName || "Quotation",
      customerPhone: q.mobile || q.phone || "",
      vehicle: q.model || q.vehicleModel || "",
      regNo: "",
      closed: false,
      snoozed: false,
      stateInfo: null,
      lastCallStatus: null,
      callCount: calls.length
    });
  });
  trackers.filter((t) => !usedT.has(t)).forEach((t) => {
    const ds = istDay(t.dueDate), dr = ds ? left(ds) : null;
    out.push({
      id: `payt-${t._id}`,
      trackerId: String(t._id),
      source: "tracker",
      type: "payment",
      serviceType: null,
      stateKey: "",
      title: t.type === "emi" ? "💳 EMI की किस्त" : "💳 Payment बाक़ी",
      ...t.type === "emi" ? { emi: t.emiNo } : {},
      description: `${t.type === "emi" ? "किस्त" : "बकाया"}: ₹${t.left.toLocaleString("en-IN")}${ds ? ` | Due: ${fmtDate(asDate(ds))}` : " | तारीख़ तय नहीं"}${t.notes ? ` | ${String(t.notes).slice(0, 60)}` : ""}`,
      daysRemaining: dr,
      status: dr !== null && dr <= 3 ? "critical" : "warning",
      dueDate: ds ? asDate(ds) : null,
      amount: t.left,
      priority: autoPriority("payment", dr, t.left),
      notifiable: !!ds,
      needsDate: !ds,
      customerId: /^[0-9a-f]{24}$/i.test(t.customerId || "") && t.source !== "service-form" ? t.customerId : "",
      customerName: t.customerName || "—",
      customerPhone: t.customerPhone || "",
      vehicle: t.vehicleModel || "",
      regNo: t.regNo || "",
      closed: false,
      snoozed: false,
      stateInfo: null,
      lastCallStatus: null,
      callCount: 0
    });
  });
  (opts.bookings || []).forEach((b) => {
    const ds = istDay(b.date);
    if (!ds || (b.status || "scheduled") !== "scheduled") return;
    const dr = left(ds);
    if (dr > 7 || dr < -3) return;
    out.push({
      id: `apt-${b._id}`,
      bookingId: String(b.localId || b._id),
      source: "booking",
      type: "booking",
      serviceType: null,
      stateKey: "",
      title: `📅 ${{ Service: "सर्विस की", Delivery: "डिलीवरी की", Meeting: "मुलाक़ात की" }[b.type] || ""} बुकिंग${b.time ? ` — ${b.time}` : ""}`,
      description: [b.title, b.notes].filter(Boolean).join(" · ").slice(0, 120) || `${fmtDate(asDate(ds))} को आना है`,
      daysRemaining: dr,
      status: dr <= 0 ? "critical" : "warning",
      dueDate: asDate(ds),
      priority: autoPriority("followup", dr),
      notifiable: true,
      needsDate: false,
      customerId: "",
      customerName: b.customerName || b.title || "बुकिंग",
      customerPhone: b.customerPhone || "",
      vehicle: "",
      regNo: "",
      closed: false,
      snoozed: false,
      stateInfo: null,
      lastCallStatus: null,
      callCount: 0
    });
  });
  const auto = out.filter((r) => r.source === "auto"), reminders = [...opts.book ? auto : dedupeReminders(auto), ...out.filter((r) => r.source !== "auto")];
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

// src/utils/serviceBook.js
var GAP_DAYS = 120;
var GAP_KM = 5e3;
var FIRST_DAYS = 30;
var FIRST_KM = 1e3;
var MIN_DAYS = 45;
var DAY2 = 864e5;
var up = (s) => String(s ?? "").toUpperCase().trim();
var digits = (s) => String(s ?? "").replace(/\D/g, "");
var isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
var num2 = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY2);
var plus2 = (d, n) => new Date((num2(d) + n) * DAY2).toISOString().slice(0, 10);
var day = (v) => {
  if (!v) return "";
  const s = String(v);
  if (isDay(s)) return s;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(+d) ? "" : new Date(+d + 330 * 6e4).toISOString().slice(0, 10);
};
var regKey = (s) => up(s).replace(/[\s-]/g, "");
var realReg = (s) => /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(regKey(s));
var tail = (s) => {
  const d = digits(s);
  return d.length >= 6 ? d.slice(-6) : "";
};
var phones = (s) => String(s ?? "").match(/[6-9]\d{9}/g) || (digits(s).length >= 10 ? [digits(s).slice(-10)] : []);
var nameKey2 = (s) => up(s).replace(/^\d+\s*/, "").replace(/[^A-Z\u0900-\u097F]/g, "");
var family = (v) => {
  const s = up(v).replace(/[^A-Z0-9]/g, "");
  if (!s) return "";
  if (/^ACT/.test(s)) return /125/.test(s) ? "ACTIVA125" : "ACTIVA";
  if (/^DIO/.test(s)) return /125/.test(s) ? "DIO125" : "DIO";
  if (/^SP160/.test(s)) return "SP160";
  if (/^SP/.test(s)) return "SP125";
  if (/^(CB)?(SH|SHINE)/.test(s)) return /100/.test(s) ? "SHINE100" : "SHINE125";
  return (/^(UNICORN|HORNET|LIVO|DREAM|NAVI|CBR?\d+|XBLADE|CLIQ|AVIATOR|GRAZIA|TWISTER)/.exec(s) || [s.slice(0, 5)])[0];
};
var NTH = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh"];
function linkRecords(invoices, records) {
  const byNo = /* @__PURE__ */ new Map(), recOf = /* @__PURE__ */ new Map();
  for (const b of invoices) if (b.invoiceType !== "vehicle") {
    const k = up(b.invoiceNumber), l = byNo.get(k);
    if (l) l.push(b);
    else byNo.set(k, [b]);
  }
  for (const r of records) {
    const k = parseInt(r.inv, 10);
    if (!(k > 0) || !day(r.date)) continue;
    const nm = nameKey2(r.name), ph = phones(r.phone);
    let best = null;
    [0, -1, 1, -2].forEach((o, i) => {
      for (const b of byNo.get(String(k + o)) || []) {
        const bn = nameKey2(b.customerName), g = Math.abs(num2(day(b.invoiceDate) || day(r.date)) - num2(day(r.date)));
        if (recOf.has(b) || g > 120 || !(nm && bn && nm.slice(0, 4) === bn.slice(0, 4) || phones(b.customerPhone).some((p) => ph.includes(p)))) continue;
        const s = g + i * 3;
        if (!best || s < best.s) best = { b, s };
      }
    });
    if (best) recOf.set(best.b, r);
  }
  return recOf;
}
var nByKm = (km) => km <= 2200 ? 1 : km <= 7300 ? 2 : km <= 12800 ? 3 : km <= 20800 ? 4 : km <= 30500 ? 5 : km <= 43e3 ? 6 : 7;
var NOT_PART = /^(CONSUM|SERVICE|WS\b|WS ?\(|LABOU?R|P-?\d+|COAT)/i;
var isOil = (i) => /^0823[234]/.test(i.partNo || "") || /ENGINE ?OIL/i.test(i.description || "");
var itemsOf = (b) => b.items?.length ? b.items : b.parts || [];
var gapsOf = (g) => {
  const n = (v, d, lo, hi) => Number(v) >= lo && Number(v) <= hi ? Math.round(Number(v)) : d;
  return { GAP_DAYS: n(g?.gapDays, GAP_DAYS, 45, 365), GAP_KM: n(g?.gapKm, GAP_KM, 1e3, 15e3), FIRST_DAYS: n(g?.firstDays, FIRST_DAYS, 7, 120), FIRST_KM: n(g?.firstKm, FIRST_KM, 300, 5e3) };
};
function buildBook({ sd = [], customers = [], rto = [], invoices = [], records = [], parts = [], gaps = null }, today) {
  const { GAP_DAYS: GAP_DAYS2, GAP_KM: GAP_KM2, FIRST_DAYS: FIRST_DAYS2, FIRST_KM: FIRST_KM2 } = gapsOf(gaps);
  const kitRows = [], cars = [], byReg = /* @__PURE__ */ new Map(), byCh = /* @__PURE__ */ new Map(), byPh = /* @__PURE__ */ new Map(), byCust = /* @__PURE__ */ new Map();
  const put = (v, o) => {
    if (o.reg && !v.reg) {
      v.reg = o.reg;
      if (!byReg.has(o.reg)) byReg.set(o.reg, v);
    }
    if (o.ch && !v.ch) {
      v.ch = o.ch;
      if (!byCh.has(o.ch)) byCh.set(o.ch, v);
    }
    for (const p of o.ph || []) if (!v.ph.includes(p)) {
      v.ph.push(p);
      const l = byPh.get(p);
      if (l) l.push(v);
      else byPh.set(p, [v]);
    }
    if (o.cust && !v.cust) {
      v.cust = o.cust;
      byCust.set(o.cust, v);
    }
    if (o.name && !v.name) v.name = String(o.name).trim();
    if (o.model && !v.model) v.model = String(o.model).trim();
    if (!v.fam) v.fam = family(o.model);
  };
  const make = (o) => {
    const v = { reg: "", ch: "", ph: [], name: "", model: "", fam: "", cust: "", sale: "", ins: "", visits: [], docs: [], rto: null };
    cars.push(v);
    put(v, o);
    return v;
  };
  const absorb = (a, b) => {
    for (const k of ["reg", "ch", "name", "model", "fam", "cust", "sale", "ins"]) if (!a[k]) a[k] = b[k];
    a.ours = a.ours || b.ours;
    a.rto = a.rto || b.rto;
    a.visits.push(...b.visits);
    a.docs.push(...b.docs);
    if (a.reg) byReg.set(a.reg, a);
    if (a.ch) byCh.set(a.ch, a);
    if (a.cust) byCust.set(a.cust, a);
    for (const p of b.ph) {
      const l = byPh.get(p) || [], i = l.indexOf(b);
      if (i >= 0) l.splice(i, 1);
      if (!a.ph.includes(p)) a.ph.push(p);
      if (!l.includes(a)) l.push(a);
      byPh.set(p, l);
    }
    cars.splice(cars.indexOf(b), 1);
    for (const k of kitRows) if (k.v === b) k.v = a;
  };
  const typo = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length <= 2;
  const find = (o, at = "") => {
    if (o.cust && byCust.has(o.cust)) return byCust.get(o.cust);
    const c = o.ch && byCh.get(o.ch), g = o.reg && byReg.get(o.reg);
    if (c && g && c !== g && !c.reg && !g.ch) absorb(c, g);
    if (c || g) return c || g;
    const fam = family(o.model), nm = nameKey2(o.name);
    let l = [...new Set((o.ph || []).flatMap((p) => byPh.get(p) || []))].filter((v) => !(o.reg && v.reg && v.reg !== o.reg && !(at && fam && typo(o.reg, v.reg))) && !(o.ch && v.ch && v.ch !== o.ch) && !(fam && v.fam && v.fam !== fam));
    if (l.length > 1 && nm) {
      const s = l.filter((v) => nameKey2(v.name) === nm);
      if (s.length) l = s;
    }
    if (l.length > 1 && at) {
      const s = l.filter((v) => !v.sale || v.sale <= at);
      if (s.length) l = s;
      l.sort((a, b) => (b.sale || "").localeCompare(a.sale || ""));
    }
    return l[0] || null;
  };
  const near = (o, at) => {
    const v = find(o, at);
    if (v) {
      put(v, o);
      return v;
    }
    return make(o);
  };
  for (const c of customers) {
    const o = { cust: String(c._id || ""), reg: realReg(c.registrationNo || c.regNo) ? regKey(c.registrationNo || c.regNo) : "", ch: tail(c.chassisNo), ph: phones(c.phone || c.mobileNo), name: c.customerName || c.name, model: c.vehicleModel };
    const old = o.ch && byCh.get(o.ch), v = old || make(o);
    if (old) put(v, o);
    v.ours = true;
    if (day(c.invoiceDate)) v.sale = day(c.invoiceDate);
    if (day(c.insDate)) v.ins = day(c.insDate);
    if (c.insurance) v.insAmt = Number(c.insurance) || 0;
  }
  for (const r of rto) {
    const o = { reg: realReg(r.regNo) ? regKey(r.regNo) : "", ch: tail(r.chassisNo), ph: phones(r.phone), name: r.name, model: r.model }, sale = day(r.saleDate);
    let v = r.customerId && byCust.get(String(r.customerId)) || find(o, sale);
    if (!v && nameKey2(r.name)) {
      const l = cars.filter((x) => x.ours && nameKey2(x.name) === nameKey2(r.name) && (!x.fam || !o.model || x.fam === family(o.model)) && !x.rto);
      if (l.length === 1) v = l[0];
    }
    if (v) put(v, o);
    else v = make(o);
    v.ours = true;
    v.rto = r;
    if (!v.sale && sale) v.sale = sale;
    const ins = day(r.insDate);
    if (ins >= "2024-06-01" && ins <= plus2(today, 1)) v.ins = v.ins || ins;
  }
  for (const d of sd) {
    const k = up(d.regNo), pk = /^P-(\d{10})-(.*)$/.exec(k), o = { cust: "", reg: realReg(k) ? regKey(k) : "", ch: /^TEMP-\d{6}$/.test(k) ? k.slice(5) : "", ph: phones(d.phone || pk?.[1]), name: d.customerName, model: d.vehicle || (pk?.[2] !== "X" ? pk?.[2] : "") };
    const known = d.customerId && byCust.get(String(d.customerId)), hit = known || find(o, day(d.purchaseDate));
    const has = day(d.purchaseDate) || NTH.some((w) => d[`${w}ServiceDate`]) || Number(d.pendingAmount) > 0 || d.services?.length || d.insuranceStartDate || d.insuranceDate;
    if (!hit && !has && !Object.keys(d.reminderState || {}).length) continue;
    const v = hit || make(o);
    if (hit) put(v, o);
    v.docs.push({ ...d, regNo: k });
    if (!v.sale && day(d.purchaseDate)) v.sale = day(d.purchaseDate);
    NTH.forEach((w, i) => {
      const t = day(d[`${w}ServiceDate`]);
      if (t) v.visits.push({ date: t, km: Number(d[`${w}ServiceKm`]) || 0, n: i + 1, src: "app" });
    });
    (d.services || []).forEach((s) => {
      if (!s.undone && day(s.date)) v.visits.push({ date: day(s.date), km: Number(s.km) || 0, n: Number(s.n) || 0, type: s.type || "", src: "app", sure: true });
    });
  }
  const recOf = linkRecords(invoices, records), used0 = new Set(recOf.values());
  for (const b of invoices) {
    if (b.invoiceType === "vehicle") continue;
    const R = recOf.get(b), t = day(R?.date) || day(b.invoiceDate);
    if (!t || t > today) continue;
    const V = b.vehicleDetails || {}, S = b.serviceDetails || {}, items = itemsOf(b), reg = realReg(b.regNo || V.regNo) ? b.regNo || V.regNo : R?.regNo;
    const n = Number(R?.n) || Number(b.serviceNumber) || Number((/^(\d)\s*(?:st|nd|rd|th)/i.exec(S.service || "") || [])[1]) || 0, km = Number(b.serviceKm || S.serviceKm || R?.km) || 0;
    const o = { reg: realReg(reg) ? regKey(reg) : "", ch: tail(b.frameNo || V.chassisNo), ph: phones(`${b.customerPhone || ""} ${R?.phone || ""}`), name: b.customerName, model: b.vehicle || V.name };
    const work = R || n || km || items.some(isOil) || items.some((i) => /^SERVICE/i.test(i.partNo || "") || /FREE SERVICE/i.test(i.description || ""));
    if (!work || !o.reg && !o.ch && !o.ph.length) continue;
    const v = near(o, t), x = { date: t, km, n, type: /free/i.test(b.serviceType || S.serviceType || "") ? "FREE" : /paid/i.test(b.serviceType || S.serviceType || "") ? "PAID" : "", bill: b.invoiceNumber || "", src: "bill", sure: !!R?.n };
    v.visits.push(x);
    if (items.length) kitRows.push({ v, x, items });
  }
  for (const r of records) {
    if (used0.has(r)) continue;
    const t = day(r.date);
    if (!t || t > today) continue;
    const o = { reg: realReg(r.regNo) ? regKey(r.regNo) : "", ch: "", ph: phones(r.phone), name: r.name, model: r.vehicle };
    if (!o.reg && !o.ph.length) continue;
    near(o, t).visits.push({ date: t, km: Number(r.km) || 0, n: Number(r.n) || 0, type: r.type || "", bill: "", src: "excel", sure: !!r.n });
  }
  for (const v of cars) {
    v.visits.sort((a, b) => a.date.localeCompare(b.date) || (b.sure ? 1 : 0) - (a.sure ? 1 : 0));
    const out = [];
    for (const x of v.visits) {
      const p = out[out.length - 1];
      if (p && num2(x.date) - num2(p.date) <= 6 && !(p.n && x.n && p.n !== x.n && p.sure && x.sure)) {
        if (x.n && (!p.n || x.sure && !p.sure)) {
          p.n = x.n;
          p.sure = x.sure;
        }
        p.km = Math.max(p.km, x.km);
        p.type = p.type || x.type;
        p.bill = p.bill || x.bill;
        x.into = p;
        continue;
      }
      out.push({ ...x, self: x });
      x.into = out[out.length - 1];
    }
    let cur = 0, prev = null, topKm = 0;
    for (const x of out) {
      const gap = prev ? num2(x.date) - num2(prev.date) : 999;
      if (x.km && x.km < topKm) x.km = 0;
      topKm = Math.max(topKm, x.km);
      if (x.n > cur) cur = x.n;
      else if (!x.n || prev) {
        if (!cur) cur = v.sale && num2(x.date) - num2(v.sale) <= 100 ? 1 : x.km ? nByKm(x.km) : v.sale ? 1 : 0;
        else if (gap >= 40) cur += 1;
      }
      x.n = cur;
      prev = x;
    }
    v.visits = out;
  }
  const kits = /* @__PURE__ */ new Map(), kitOf = (f, n) => kits.get(`${f}|${Math.min(n, 5)}`) || kits.get(`${f}|*`) || null;
  const tally = (k, items) => {
    let g = kits.get(k);
    if (!g) kits.set(k, g = { bills: 0, p: /* @__PURE__ */ new Map() });
    g.bills++;
    const seen = /* @__PURE__ */ new Set();
    for (const i of items) {
      const c = up(i.partNo || i.description), qty = Number(i.quantity ?? i.qty) || 1;
      if (!c || seen.has(c) || NOT_PART.test(c) || NOT_PART.test(up(i.description))) continue;
      seen.add(c);
      const e = g.p.get(c) || { code: c, name: up(i.description || i.partName), n: 0, q: 0 };
      e.n++;
      e.q += qty;
      g.p.set(c, e);
    }
  };
  for (const { v, x, items } of kitRows) {
    const n = x.into?.n || x.n;
    if (v.fam && items.some(isOil)) {
      tally(`${v.fam}|*`, items);
      if (n) tally(`${v.fam}|${Math.min(n, 5)}`, items);
    }
  }
  for (const [k, g] of kits) {
    if (g.bills < 4) {
      kits.delete(k);
      continue;
    }
    g.list = [...g.p.values()].filter((e) => e.n / g.bills >= 0.5 && e.n >= 2).sort((a, b) => b.n - a.n).map((e) => ({ code: e.code, name: e.name, qty: Math.max(1, Math.round(e.q / e.n)) }));
  }
  const stock = /* @__PURE__ */ new Map();
  for (const p of parts) for (const c of [p.partNumber, p.partNo, ...p.aliases || []]) if (up(c) && !stock.has(up(c))) stock.set(up(c), Number(p.stock ?? p.quantity) || 0);
  const used = /* @__PURE__ */ new Set();
  for (const v of cars) {
    const olds = [...new Set(v.docs.map((d) => d.regNo).filter(Boolean))];
    v.key = v.reg || (v.ch ? `TEMP-${v.ch}` : "") || olds[0] || (v.ph[0] ? `P-${v.ph[0]}-${v.fam || "X"}` : `N-${nameKey2(v.name)}`);
    if (used.has(v.key)) v.key = v.ch && !used.has(`TEMP-${v.ch}`) ? `TEMP-${v.ch}` : `${v.key}-2`;
    used.add(v.key);
    v.olds = olds.filter((k) => k !== v.key);
    const L = v.visits[v.visits.length - 1];
    v.next = null;
    if (L) {
      const K = v.visits.filter((x) => x.km > 0), b = K[K.length - 1], a = K.filter((x) => num2(b?.date || today) - num2(x.date) >= 20).pop();
      let rate = 0;
      if (b && a && b.km > a.km) rate = (b.km - a.km) / (num2(b.date) - num2(a.date));
      else if (b && v.sale && num2(b.date) - num2(v.sale) >= 15) rate = b.km / (num2(b.date) - num2(v.sale));
      rate = rate ? Math.min(120, Math.max(4, rate)) : 0;
      const byKm = L.km && rate ? Math.round(GAP_KM2 / rate) : 0, days = byKm ? Math.max(MIN_DAYS, Math.min(GAP_DAYS2, byKm)) : GAP_DAYS2;
      const n = L.n ? L.n + 1 : 0;
      v.next = { n, date: plus2(L.date, days), km: L.km ? Math.round((L.km + GAP_KM2) / 100) * 100 : 0, by: byKm && byKm < GAP_DAYS2 ? "km" : "days", kmNow: L.km && rate ? Math.round((L.km + rate * (num2(today) - num2(L.date))) / 50) * 50 : 0, last: { date: L.date, km: L.km, n: L.n, bill: L.bill } };
    } else if (v.sale) v.next = { n: 1, date: plus2(v.sale, FIRST_DAYS2), km: FIRST_KM2, by: "days", kmNow: 0, last: null };
    if (v.next) {
      v.next.kind = v.next.n ? v.next.n <= 3 ? "FREE" : "PAID" : "";
      const g = v.fam ? kitOf(v.fam, v.next.n || 9) : null;
      v.next.kit = (g?.list || []).slice(0, 8).map((p) => ({ ...p, stock: stock.has(p.code) ? stock.get(p.code) : null }));
    }
  }
  return { cars, kits, stock };
}
function bookToMap(book) {
  const map = {};
  for (const v of book.cars) {
    const r = {}, state = {}, docs = [...v.docs].sort((a, b) => String(day(b.updatedAt) && new Date(b.updatedAt).toISOString()).localeCompare(String(day(a.updatedAt) && new Date(a.updatedAt).toISOString())));
    const pay = docs.find((d) => d.pendingAmount !== void 0 && d.pendingAmount !== null && d.pendingAmount !== "");
    for (const d of docs) {
      for (const [k, x] of Object.entries(d)) {
        if (["_id", "__v", "regNo", "createdAt", "updatedAt", "reminderState", "services"].includes(k) || x === "" || x === null || x === void 0) continue;
        if (["pendingAmount", "paymentDueDate", "paymentReceivedDate"].includes(k) && d !== pay) continue;
        if (r[k] === void 0) r[k] = x;
      }
      if (d.services?.length) r.services = [...r.services || [], ...d.services];
      for (const [rid, s] of Object.entries(d.reminderState || {})) {
        const i = up(rid).lastIndexOf(d.regNo), id = i > 0 ? rid.slice(0, i) + v.key : rid;
        if (!state[id] || String(s?.updatedAt || "") > String(state[id]?.updatedAt || "")) state[id] = s;
      }
    }
    const set = (k, x) => {
      if (x && !r[k]) r[k] = x;
    };
    r.regNo = v.key;
    r.reminderState = state;
    set("customerName", v.name);
    set("phone", v.ph[0]);
    set("vehicle", v.model);
    set("customerId", v.cust);
    set("purchaseDate", v.sale);
    if (v.ins && !r.insuranceStartDate) r.insuranceStartDate = v.ins;
    for (const x of v.visits) {
      const w = NTH[x.n - 1];
      if (!w) continue;
      set(`${w}ServiceDate`, x.date);
      if (x.km && r[`${w}ServiceDate`] === x.date) set(`${w}ServiceKm`, String(x.km));
    }
    r.ours = !!v.ours;
    r.next = v.next;
    r.lastVisit = v.next?.last || null;
    r.reg = v.reg;
    r.chassis = v.ch;
    r.visitCount = v.visits.length;
    r.vd = v.visits.map((x) => [x.date, x.n || 0, x.type || ""]);
    r.olds = v.olds;
    if (v.rto) r.rto = v.rto;
    map[v.key] = r;
  }
  return map;
}
function partsNeed(list, days = 15, past = 15) {
  const need = /* @__PURE__ */ new Map();
  let cars = 0;
  for (const r of list) {
    if (r.type !== "service" || r.closed || !r.kit?.length || r.daysRemaining === null || r.daysRemaining > days || r.daysRemaining < -past) continue;
    cars++;
    for (const p of r.kit) {
      const e = need.get(p.code) || { code: p.code, name: p.name, need: 0, stock: p.stock, cars: 0 };
      e.need += p.qty;
      e.cars++;
      need.set(p.code, e);
    }
  }
  const l = [...need.values()].map((e) => ({ ...e, short: e.stock === null ? 0 : Math.max(0, e.need - Math.max(0, e.stock)) })).sort((a, b) => b.short - a.short || b.need - a.need);
  return { days, cars, parts: l, short: l.filter((e) => e.short > 0).length };
}

// api/_reminderSender.js
var DAY3 = 864e5;
var SLOTS = [
  { n: 8, at: "08:30", types: [], label: "📄 आज के काम की PDF, सबको" },
  // 🆕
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
var ANY_SLOT = ["manual", "followup", "booking"];
var istHM = (ms) => new Date(ms + 330 * 6e4).toISOString().slice(11, 16);
var digits2 = (p) => String(p || "").replace(/\D/g, "").slice(-10);
var money = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
var num3 = (ds) => Math.round(Date.parse(`${ds}T00:00:00Z`) / DAY3);
var isDup = (e) => e?.code === 11e3 || /E11000/.test(e?.message || "");
var rungOf = (r) => {
  const d = r.daysRemaining;
  if (r.type === "insurance" && d !== null && d >= 0) return d <= 4 ? d : null;
  if (r.type === "insurance-renewal" && d !== null && d > 7) return d <= 15 ? 15 : d <= 30 ? 30 : null;
  return ladderRung(d);
};
var keyOf = (r) => `${r.id}@${rungOf(r)}@${istDay(r.dueDate) || "x"}`;
var F = (l) => Object.fromEntries(l.split(" ").map((k) => [k, 1]));
async function readBook(db, today) {
  const all = async (name, q = {}, projection) => {
    try {
      return await db.collection(name).find(q, projection ? { projection } : void 0).toArray();
    } catch {
      return [];
    }
  };
  const [sd, customers, rto, invoices, records, parts, shop] = await Promise.all([
    db.collection("servicedatas").find({}).toArray(),
    // यह न मिले तो error ऊपर जाए (slot दोबारा चलेगा)
    all("customers", {}, F("customerName name phone mobileNo registrationNo regNo vehicleModel chassisNo invoiceDate insDate")),
    all("rtorecords", {}, F("name phone model regNo rtoDate insDate saleDate doneInApp chassisNo customerId")),
    all("invoices", { invoiceType: { $ne: "vehicle" } }, F("invoiceType invoiceNumber invoiceDate customerName customerPhone vehicle regNo frameNo serviceKm serviceNumber serviceType serviceDetails.service serviceDetails.serviceKm serviceDetails.serviceType vehicleDetails.name vehicleDetails.regNo vehicleDetails.chassisNo items.partNo items.description items.quantity items.qty parts.partNo parts.description parts.quantity")),
    all("servicerecords", {}),
    all("parts", {}, F("partNumber partNo aliases stock")),
    all("shopsettings", { key: "main" }, { service: 1 })
    // ⚙️ सर्विस कितने दिन / KM पर
  ]);
  return buildBook({ sd, customers, rto, invoices, records, parts, gaps: shop[0]?.service }, today);
}
async function listAll(db, today) {
  const all = async (name, q = {}, projection) => {
    try {
      return await db.collection(name).find(q, projection ? { projection } : void 0).toArray();
    } catch {
      return [];
    }
  };
  const [book, manual, leads, fus, trackers, bookings, quotes, sold] = await Promise.all([
    readBook(db, today),
    all("reminders", { status: { $ne: "cancelled" } }),
    all("visitors", { nextFollowUp: { $nin: ["", null] } }),
    all("followups", {}, F("reminderId date status note nextCallDate by")),
    all("paymenttrackers", { status: "active" }, F("customerId customerName customerPhone vehicleModel regNo type status pendingAmount dueDate source sdKey entries.amount notes emiAmount totalEmis startDate financer")),
    all("appointments", { date: { $gte: new Date((num3(today) - 3) * DAY3).toISOString().slice(0, 10) } }),
    all("quotations", {}, F("quotationNo customerName mobile phone model vehicleModel date createdAt status followupDate followUpDates finalAmount total")),
    // 🆕 📋
    all("customers", { invoiceDate: { $gte: new Date((num3(today) - 120) * DAY3).toISOString().slice(0, 10) } }, F("phone invoiceDate"))
  ]);
  const bought = {};
  for (const c of sold) for (const p of String(c.phone || "").match(/\d{10}/g) || []) if (!(bought[p] > c.invoiceDate)) bought[p] = String(c.invoiceDate).slice(0, 10);
  const map = bookToMap(book), log = {};
  const now = new Map(Object.values(map).flatMap((r) => (r.olds || []).map((k) => [k, r.regNo])));
  [...fus].sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((f) => {
    let id = String(f.reminderId || "");
    const m = /^([a-z]+(?:-(?:\d+(?:st|nd|rd|th)|next))?-)(.+)$/.exec(id);
    if (m && now.has(m[2])) id = m[1] + now.get(m[2]);
    (log[id] ||= []).push({ date: f.date, status: f.status, note: f.note, nextCallDate: f.nextCallDate, by: f.by });
  });
  const since = Date.now() - 45 * DAY3, mine = manual.filter((m) => m.status !== "completed" || !m.completedAt || +new Date(m.completedAt) > since);
  const { reminders } = buildReminders(map, [], log, mine, leads, today, { book: true, trackers, bookings, quotes, bought });
  return { reminders, log, map, need: partsNeed(reminders) };
}
async function collect(db, today) {
  const { reminders } = await listAll(db, today);
  return reminders.filter((r) => !r.closed && !r.snoozed && r.notifiable && r.daysRemaining !== null);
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
function singleIds(staff = [], shop = null) {
  const on = staff.filter((s) => s.active !== false).map((s) => ({ id: String(s.staffId ?? s._id), name: String(s.name || ""), pos: String(s.position || "") })), set = (Array.isArray(shop?.remind?.single) ? shop.remind.single : []).map(String).filter((id) => id === "admin-1" || on.some((s) => s.id === id));
  if (set.length) return set;
  const byName = on.filter((s) => /\bpr(i|ee)?ya\b|प्रिया|प्रीया/i.test(s.name));
  return (byName.length ? byName : on.filter((s) => /recep|front|रिसेप/i.test(s.pos))).map((s) => s.id);
}
async function singles(db) {
  try {
    const [staff, shop] = await Promise.all([db.collection("staffs").find({}, { projection: { staffId: 1, name: 1, position: 1, active: 1 } }).toArray(), db.collection("shopsettings").find({ key: "main" }, { projection: { remind: 1 } }).toArray()]);
    const ids = singleIds(staff, shop[0]);
    return { ids, names: ids.map((id) => id === "admin-1" ? "मालिक" : staff.find((s) => String(s.staffId ?? s._id) === id)?.name || id) };
  } catch {
    return { ids: [], names: [] };
  }
}
var dayPush = (live, need, today) => {
  const c = countsOf(live), by = (t) => live.filter((r) => r.daysRemaining <= 1 && t.includes(r.type)).length;
  const parts = [["🔧 सर्विस", ["service"]], ["💳 पैसे", ["payment"]], ["🛡️ बीमा", ["insurance-renewal"]], ["🚗 RTO", ["insurance"]], ["📞 call/काम", ANY_SLOT]].map(([l, t]) => [l, by(t)]).filter((x) => x[1]).map(([l, n]) => `${l} ${n}`).concat(need?.short ? [`🔩 ${need.short} parts कम`] : []).join(" · ");
  return { n: c.today + c.tomorrow + c.overdue, data: { title: "📄 आज के आपके काम, PDF तैयार है", body: `📅 आज ${c.today} · ⏰ कल ${c.tomorrow} · 🚨 निकल चुके ${c.overdue}
${parts}
दबाएँ, आपकी पूरी सूची खुलेगी।`, url: "/reminders?v=day", tag: `vph-day-${today}` } };
};
async function sendDay(db, webpush, today) {
  const [subs, L] = await Promise.all([activeSubs(db), listAll(db, today)]), live = L.reminders.filter((r) => !r.closed && !r.snoozed && r.notifiable && r.daysRemaining !== null);
  if (!subs.length) return { sent: 0, devices: 0 };
  return { ...await pushTo(db, webpush, subs, { ...dayPush(live, L.need, today).data, tag: `vph-day-${today}-${Date.now()}` }), devices: subs.length };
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
  const d = r.daysRemaining, ph = digits2(r.customerPhone);
  const when = d === 0 ? r.type.startsWith("insurance") ? "🔴 आज आख़िरी दिन!" : "📅 आज है" : d === 1 ? "⏰ कल है" : d > 1 ? `⏰ ${d} दिन बाक़ी` : r.need === "ins" ? `🚨 बिके ${1 - d} दिन, बीमा नहीं हुआ` : r.type === "insurance" ? `🚨 ${-d} दिन से पेनल्टी लग रही` : `🚨 ${-d} दिन ऊपर हो गए`;
  const same = r.source === "manual" && r.customerName === r.title;
  return {
    title: same ? r.title : `${r.customerName} — ${r.title}`,
    body: [when + (r.amount ? ` · ${money(r.amount)}` : "") + (r.type === "service" && r.dueKm ? ` · ${Number(r.dueKm).toLocaleString("en-IN")} KM` : ""), [r.vehicle && `🏍 ${r.vehicle}`, ph && `📞 ${ph}`].filter(Boolean).join(" · "), extra ? `➕ इनके ${extra} और काम बाक़ी` : ""].filter(Boolean).join("\n"),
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
  for (const s of due) if (await claim(runs, `${today}#${s.n}`, { day: today, slot: s.n, source, v: 2, ...note ? { note } : {} })) mine.push(s);
  if (!mine.length) return { ok: true, mode: "already-done" };
  const ids = mine.map((s) => `${today}#${s.n}`);
  try {
    const [subs, L, one] = await Promise.all([activeSubs(db), listAll(db, today), singles(db)]), live = L.reminders.filter((r) => !r.closed && !r.snoozed && r.notifiable && r.daysRemaining !== null);
    const single = one.ids.length ? subs.filter((s) => one.ids.includes(String(s.userId || ""))) : subs;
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
    const D = dayPush(live, L.need, today);
    if (D.n > 0 && await claim(runs, `${today}#सार`, { day: today })) {
      const r = await pushTo(db, webpush, subs, D.data);
      add(r);
      total.count++;
      if (!r.sent) await runs.deleteOne({ _id: `${today}#सार` }).catch(() => {
      });
    }
    if (mine.every((s) => !s.types.length)) return await save({ mode: "sent", devices: subs.length, sent: total.sent, count: total.count, ...Object.keys(total.fail).length ? { fail: total.fail } : {} });
    const types = new Set(mine.flatMap((s) => s.types));
    const cand = live.filter((r) => rungOf(r) !== null && (types.has(r.type) || ANY_SLOT.includes(r.type) || r.source === "manual" || r.daysRemaining === 0 || r.daysRemaining === 1));
    const gone = new Set((await sentCol.find({ _id: { $in: cand.map(keyOf) } }).toArray()).map((x) => x._id));
    const fresh = cand.filter((r) => !gone.has(keyOf(r))).sort((a, b) => score(a) - score(b) || (b.amount || 0) - (a.amount || 0) || b.daysRemaining - a.daysRemaining);
    const people = /* @__PURE__ */ new Map();
    for (const r of fresh) {
      const k = r.source === "manual" ? r.id : digits2(r.customerPhone) || `${r.customerName}|${r.regNo}`;
      if (people.has(k)) people.get(k).extra++;
      else people.set(k, { r, extra: 0 });
    }
    let old = 0;
    const picks = [...people.values()].filter(({ r }) => score(r) < 7 || old++ < MAX_OLD).slice(0, MAX_EACH);
    await Promise.all(picks.map(async ({ r, extra }) => {
      const k = keyOf(r), own = r.assignedTo ? subs.filter((s) => String(s.userId || "") === String(r.assignedTo)) : [];
      if (!own.length && !single.length) return;
      if (!await claim(sentCol, k)) return;
      const out = await pushTo(db, webpush, own.length ? own : single, textOf(r, extra)).catch(() => ({ sent: 0, fail: { error: 1 } }));
      add(out);
      total.count++;
      if (!out.sent) await sentCol.deleteOne({ _id: k }).catch(() => {
      });
    }));
    return await save({ mode: "sent", devices: subs.length, sent: total.sent, count: total.count, waiting: Math.max(0, people.size - picks.length), ...one.ids.length && !single.length ? { noPhone: one.names.join(", ") } : {}, ...Object.keys(total.fail).length ? { fail: total.fail } : {} });
  } catch (e) {
    await runs.deleteMany({ _id: { $in: ids } }).catch(() => {
    });
    throw e;
  }
}
async function statusOf(db, deviceId = "", now = Date.now()) {
  const today = istDay(new Date(now)), hm = istHM(now);
  const [subs, runs, live, one] = await Promise.all([
    db.collection("pushsubscriptions").find({}, { projection: { deviceId: 1, userName: 1, userId: 1 } }).toArray(),
    db.collection("reminderruns").find({}).sort({ at: -1 }).limit(30).toArray(),
    collect(db, today),
    singles(db)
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
    single: one.ids.map((id, i) => ({ id, name: one.names[i], on: subs.some((s) => String(s.userId || "") === id) })),
    slots: SLOTS.map((s) => {
      const r = list.find((x) => x.day === today && x.slot === s.n);
      return { n: s.n, at: s.at, label: s.label, state: r ? "done" : hm > LAST_TIME ? s.at <= hm ? "missed" : "later" : s.at <= hm ? "pending" : "later", sent: r?.sent || 0, count: r?.count || 0, source: r?.source || "", v: r?.v || 0, fail: r?.fail || null };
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
  linkRecords,
  listAll,
  pushTo,
  readBook,
  runReminders,
  sendDay,
  singleIds,
  statusOf
});
