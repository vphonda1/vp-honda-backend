// ════════════════════════════════════════════════════════════════════════════
// utils/salaryCalc.js — सैलरी का हिसाब (backend की copy) 🆕
// ⚠️ हाथ से मत बदलें — यह frontend की src/utils/salaryLedger.js से अपने-आप बनी है,
//    ताकि सैलरी पेज, Dashboard, Reports और "कुछ भी मदद" चारों एक ही आँकड़ा दिखाएँ.
// ════════════════════════════════════════════════════════════════════════════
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
var salaryLedger_exports = {};
__export(salaryLedger_exports, {
  ESI_EMP: () => ESI_EMP,
  ESI_ER: () => ESI_ER,
  ESI_LIMIT: () => ESI_LIMIT,
  LEAVE_RULES_FROM: () => LEAVE_RULES_FROM,
  MON: () => MON,
  MON_FULL: () => MON_FULL,
  NEW_CYCLE: () => NEW_CYCLE,
  PF_RATE: () => PF_RATE,
  STD_DEDUCTION: () => STD_DEDUCTION,
  addDays: () => addDays,
  addMonths: () => addMonths,
  attendanceOf: () => attendanceOf,
  daysBetween: () => daysBetween,
  fmtD: () => fmtD,
  fmtFull: () => fmtFull,
  fmtMonth: () => fmtMonth,
  fmtRange: () => fmtRange,
  historyOf: () => historyOf,
  istToday: () => istToday,
  khataText: () => khataText,
  leavesOf: () => leavesOf,
  ledger: () => ledger,
  monthEnd: () => monthEnd,
  monthStart: () => monthStart,
  nextMonth: () => nextMonth,
  paymentsOf: () => paymentsOf,
  pfCeiling: () => pfCeiling,
  ptMP: () => ptMP,
  rateForMonth: () => rateForMonth,
  rateOn: () => rateOn,
  rs: () => rs,
  showSwitch: () => showSwitch,
  structOf: () => structOf,
  switchRow: () => switchRow,
  taxNewRegime: () => taxNewRegime,
  yearSummary: () => yearSummary
});
module.exports = __toCommonJS(salaryLedger_exports);
const DAY = 864e5;
const toN = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
const fromN = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const addDays = (s, n) => fromN(toN(s) + n);
const daysBetween = (a, b) => toN(b) - toN(a);
const istToday = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, "0");
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const monthKey = (y, m) => `${y}-${pad(m)}`;
const monthStart = (mk) => `${mk}-01`;
const monthEnd = (mk) => {
  const [y, m] = mk.split("-").map(Number);
  return `${mk}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
};
const nextMonth = (mk) => {
  const [y, m] = mk.split("-").map(Number);
  return m === 12 ? monthKey(y + 1, 1) : monthKey(y, m + 1);
};
function addMonths(s, k) {
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + k, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, dim))}`;
}
const dayOf = (v) => {
  if (!v) return "";
  const s = String(v);
  if (isDay(s.slice(0, 10))) return s.slice(0, 10);
  const d = new Date(v);
  return isNaN(d) ? "" : new Date(d.getTime() + 330 * 6e4).toISOString().slice(0, 10);
};
const isSunday = (s) => (/* @__PURE__ */ new Date(`${s}T12:00:00Z`)).getUTCDay() === 0;
function countWork(a, b) {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) if (!isSunday(d)) n++;
  return n;
}
function countSun(a, b) {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) if (isSunday(d)) n++;
  return n;
}
const MON = ["जन", "फ़र", "मार्च", "अप्रै", "मई", "जून", "जुला", "अग", "सित", "अक्टू", "नव", "दिस"];
const MON_FULL = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"];
const fmtD = (s) => s ? `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}${s.slice(0, 4) !== istToday().slice(0, 4) ? ` ${s.slice(2, 4)}` : ""}` : "—";
const fmtFull = (s) => s ? `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : "—";
const fmtMonth = (mk) => `${MON_FULL[Number(mk.slice(5, 7)) - 1]} ${mk.slice(0, 4)}`;
const fmtRange = (m) => {
  const a = Number(m.start.slice(8, 10)), b = Number(m.end.slice(8, 10));
  return `${a === b ? a : `${a}–${b}`} ${fmtMonth(m.mk)}`;
};
const rs = (n) => `${n < 0 ? "−" : ""}₹${Math.abs(Math.round(Number(n) || 0)).toLocaleString("en-IN")}`;
function historyOf(e) {
  const h = (e.salaryHistory || []).filter((x) => isDay(x.from)).map((x) => ({ amount: Number(x.amount) || 0, from: x.from, note: x.note || "" }));
  if (!h.length) return [{ amount: Number(e.monthlyAmount) || 0, from: e.startDate || istToday(), note: "शुरुआती वेतन" }];
  return h.sort((a, b) => a.from.localeCompare(b.from));
}
const rateForMonth = (hist, mk) => {
  let r = hist[0]?.amount || 0;
  for (const h of hist) if (h.from.slice(0, 7) <= mk) r = h.amount;
  return r;
};
const rateOn = (hist, day) => rateForMonth(hist, String(day).slice(0, 7));
const norm = (s) => String(s || "").trim().toLowerCase();
const paymentsOf = (e, payments) => payments.filter((p) => !p.cancelled && (norm(p.staffName) === norm(e.name) || e.staffRef && String(p.staffId) === String(e.staffRef)));
const attendanceOf = (e, att) => (att || []).filter((a) => norm(a.staffName) === norm(e.name) || e.staffRef && String(a.staffId) === String(e.staffRef));
function overrideOf(leaves, mk) {
  const L = leaves || {};
  let v = L[mk];
  if (v === void 0) {
    const k = Object.keys(L).find((x) => x.length === 10 && x.slice(0, 7) === mk);
    if (k) v = L[k];
  }
  if (v === void 0 || v === null) return {};
  if (typeof v === "number") return { absent: v };
  return { absent: v.absent ?? void 0, late: v.late ?? void 0, pen: v.pen ?? void 0 };
}
const LEAVE_RANK = { approved: 3, manager_ok: 2, pending: 2, rejected: 1 };
const LEAVE_RULES_FROM = "2027-01-01";
const leavesOf = (e, list) => (list || []).filter((l) => l.staffId && e.staffRef && String(l.staffId) === String(e.staffRef) || norm(l.staffName) === norm(e.name));
function leaveDays(e, list) {
  const by = {};
  for (const l of leavesOf(e, list)) {
    const r = LEAVE_RANK[l.status];
    if (!r || !isDay(l.from) || !isDay(l.to)) continue;
    for (let d = l.from, i = 0; d <= l.to && i < 400; d = addDays(d, 1), i++) if (!by[d] || r > LEAVE_RANK[by[d].status]) by[d] = l;
  }
  return by;
}
function ledger(e, payments, attendance, today = istToday(), shop = {}, leaves = []) {
  const hist = historyOf(e);
  const isStaff = e.type !== "rent";
  const pays = paymentsOf(e, payments).map((p) => ({ ...p, day: dayOf(p.paymentDate) || dayOf(p.createdAt) })).sort((a, b) => a.day.localeCompare(b.day));
  const att = isStaff ? attendanceOf(e, attendance) : [];
  const attByDay = {};
  for (const a of att) {
    const d = String(a.date || "").slice(0, 10);
    if (!isDay(d)) continue;
    const v = a.status === "Half Day" ? 0.5 : (a.status === "Absent" || a.status === "Leave") && !a.checkInTime ? 0 : 1;
    const late = !!a.isLate || a.checkInTime && String(a.checkInTime).slice(0, 5) > String(shop.lateAfter || "09:30").slice(0, 5);
    if (!attByDay[d] || v > attByDay[d].v) attByDay[d] = { v, late, in: a.checkInTime || "", out: a.checkOutTime || "", status: a.status };
  }
  const rulesFrom = isDay(shop.attendanceRulesStartDate) ? shop.attendanceRulesStartDate.slice(0, 7) : null;
  const latePenalty = Number(shop.latePenalty ?? 50) || 0;
  const leavePenalty = Number(shop.leavePenalty ?? 50) || 0;
  const leaveFrom = isDay(shop.leaveRulesStartDate) ? shop.leaveRulesStartDate : LEAVE_RULES_FROM;
  const lvByDay = isStaff ? leaveDays(e, leaves) : {};
  const start = isDay(e.startDate) ? e.startDate : today;
  const stopAt = e.endDate && isDay(e.endDate) && e.endDate < today ? e.endDate : today;
  const months = [];
  for (let mk = start.slice(0, 7), i = 0; mk <= stopAt.slice(0, 7) && i < 600; mk = nextMonth(mk), i++) {
    const ms = monthStart(mk), me = monthEnd(mk);
    const from = start > ms ? start : ms;
    const to = e.endDate && e.endDate < me ? e.endDate : me;
    const running = mk === today.slice(0, 7) && !(e.endDate && e.endDate <= today);
    const rate = rateForMonth(hist, mk);
    const dim = daysBetween(ms, me) + 1;
    const active = daysBetween(from, to) + 1;
    const base = Math.round(rate * active / dim);
    const workMonth = countWork(ms, me);
    const perDay = workMonth ? rate / workMonth : 0;
    const attTo = to < today ? to : today;
    const elapsed = from <= attTo ? countWork(from, attTo) : 0;
    const rulesOn = isStaff && !!rulesFrom && mk >= rulesFrom;
    let present = 0, half = 0, late = 0;
    let leavePaid = 0, leaveCut = 0, noLeave = 0, autoPen = 0;
    const days = [];
    if (isStaff && from <= attTo) {
      for (let d = from; d <= attTo; d = addDays(d, 1)) {
        const a = attByDay[d];
        if (a) {
          present += a.v;
          if (a.v === 0.5) half++;
          if (a.late && a.v > 0) late++;
        }
        const sun = isSunday(d), row = { d, sun, a: a || null };
        const miss = sun ? 0 : 1 - (a ? a.v : 0);
        if (miss > 0) {
          const lv = lvByDay[d] || null, ok = !!lv && lv.status === "approved";
          const cover = ok ? Math.min(miss, lv.half ? 0.5 : 1) : 0, rest = miss - cover;
          if (cover && lv.pay === "paid") leavePaid += cover;
          else leaveCut += cover;
          noLeave += rest;
          const pen = d < today && d >= leaveFrom && (rest === 1 ? rulesOn || !!lv : ok && !!lv.penalty);
          if (pen) autoPen++;
          Object.assign(row, {
            miss,
            lv,
            pen,
            st: ok ? lv.pay === "paid" ? "paid" : "cut" : lv ? lv.status : "none",
            cut: rulesOn ? ok && lv.pay === "paid" ? rest : miss : ok ? lv.pay === "paid" ? 0 : cover : lv && d >= leaveFrom && d < today ? miss : 0
          });
        }
        days.push(row);
      }
    }
    const ov = overrideOf(e.leaves, mk);
    const autoAbsent = Math.max(0, elapsed - present);
    const cutAuto = rulesOn ? Math.max(0, autoAbsent - leavePaid) : days.reduce((t, x) => t + (x.cut || 0), 0);
    const absent = ov.absent !== void 0 ? Number(ov.absent) || 0 : cutAuto;
    const penCount = ov.pen !== void 0 ? Number(ov.pen) || 0 : ov.absent !== void 0 ? Math.min(autoPen, Math.ceil(absent)) : autoPen;
    const lateCount = ov.late !== void 0 ? Number(ov.late) || 0 : rulesOn ? late : 0;
    const absentCut = Math.min(base, Math.round(absent * perDay));
    const lateCut = Math.min(base - absentCut, lateCount * latePenalty);
    const penCut = Math.min(base - absentCut - lateCut, penCount * leavePenalty);
    months.push({
      mk,
      start: from,
      end: to,
      monthEnd: me,
      running,
      rate,
      base,
      dim,
      active,
      partial: active < dim,
      workMonth,
      perDay,
      elapsed,
      present,
      half,
      late,
      autoAbsent,
      absent,
      lateCount,
      absentCut,
      lateCut,
      leavePaid,
      leaveCut,
      noLeave,
      cutAuto,
      autoPen,
      penCount,
      penCut,
      rulesOn,
      overridden: ov.absent !== void 0 || ov.late !== void 0 || ov.pen !== void 0,
      days,
      incentive: 0,
      bonus: 0,
      insurance: 0,
      fine: 0,
      paySalary: 0,
      payAdvance: 0,
      tds: 0,
      depGiven: 0,
      depBack: 0,
      depAdjust: 0,
      items: [],
      extras: []
    });
  }
  if (!months.length) {
    const mk = start.slice(0, 7);
    months.push({
      mk,
      start,
      end: monthEnd(mk),
      monthEnd: monthEnd(mk),
      running: true,
      notStarted: true,
      rate: rateForMonth(hist, mk),
      base: 0,
      dim: 30,
      active: 0,
      workMonth: 0,
      perDay: 0,
      elapsed: 0,
      present: 0,
      half: 0,
      late: 0,
      autoAbsent: 0,
      absent: 0,
      lateCount: 0,
      absentCut: 0,
      lateCut: 0,
      leavePaid: 0,
      leaveCut: 0,
      noLeave: 0,
      cutAuto: 0,
      autoPen: 0,
      penCount: 0,
      penCut: 0,
      rulesOn: false,
      days: [],
      incentive: 0,
      bonus: 0,
      insurance: 0,
      fine: 0,
      paySalary: 0,
      payAdvance: 0,
      tds: 0,
      depGiven: 0,
      depBack: 0,
      depAdjust: 0,
      items: [],
      extras: []
    });
  }
  const byMk = Object.fromEntries(months.map((m) => [m.mk, m]));
  const clampMk = (mk) => byMk[mk] || (mk < months[0].mk ? months[0] : months[months.length - 1]);
  for (const p of pays) {
    const amt = Number(p.amount) || 0;
    const t = p.type || "salary";
    if (["incentive", "bonus", "insurance", "deduction"].includes(t)) {
      const mk = p.forYear && p.forMonth ? monthKey(p.forYear, p.forMonth) : p.day.slice(0, 7);
      const m = clampMk(mk);
      if (t === "incentive") m.incentive += amt;
      else if (t === "bonus") m.bonus += amt;
      else if (t === "insurance") m.insurance += amt;
      else m.fine += amt;
      m.extras.push(p);
    } else {
      const m = clampMk(p.day.slice(0, 7));
      if (t === "advance") m.payAdvance += amt;
      else if (t === "tds") m.tds += amt;
      else if (t === "deposit") m.depGiven += amt;
      else if (t === "deposit_back") m.depBack += amt;
      else if (t === "deposit_adjust") m.depAdjust += amt;
      else m.paySalary += amt;
      m.items.push(p);
    }
  }
  let cum = 0;
  const STR = structOf(e);
  for (const m of months) {
    applyStructure(m, STR, isStaff);
    m.gross = m.fixed + m.incentive + m.bonus;
    m.earned = m.notStarted ? 0 : m.gross - m.insurance - m.fine - m.statutory;
    m.paid = m.paySalary + m.payAdvance + m.tds + m.depAdjust;
    m.opening = cum;
    cum += m.earned - m.paid;
    m.closing = cum;
  }
  const run = months.find((m) => m.running) || null;
  const done = months.filter((m) => !m.running && !m.notStarted);
  const S = (arr, f) => arr.reduce((t, m) => t + m[f], 0);
  const earnedDone = S(done, "earned");
  const paid = S(months, "paid");
  const due = earnedDone - paid;
  const live = run && !run.notStarted ? run : null;
  if (live) {
    live.daysTill = Math.max(0, daysBetween(live.start, today < live.end ? today : live.end) + 1);
    const part = live.active ? live.daysTill / live.active : 0;
    live.earnedTill = Math.max(0, Math.round(live.base * part) - live.absentCut - live.lateCut - live.penCut) + live.incentive + live.bonus - live.insurance - live.fine - Math.round(live.statutory * part);
  }
  const held = S(months, "depGiven") - S(months, "depBack") - S(months, "depAdjust");
  const dueToday = due + (live ? live.earnedTill : 0);
  const dueMonthEnd = due + (live ? live.earned : 0);
  return {
    src: { attendance, shop, leaves },
    leavePenalty,
    leaveFrom,
    e,
    hist,
    months,
    cycles: months,
    run,
    pays,
    rateNow: rateOn(hist, today),
    rulesFrom,
    latePenalty,
    totals: {
      earnedDone,
      paid,
      due,
      dueWithRun: due + (run && !run.notStarted ? run.earned : 0),
      runEarned: run && !run.notStarted ? run.earned : 0,
      salaryPaid: S(months, "paySalary"),
      advance: S(months, "payAdvance"),
      tds: S(months, "tds"),
      incentive: S(months, "incentive") + S(months, "bonus"),
      cuts: S(done, "absentCut") + S(done, "lateCut") + S(done, "penCut") + S(months, "insurance") + S(months, "fine"),
      months: done.length,
      lastPay: pays.length ? pays[pays.length - 1].day : "",
      // 🔐 जमा (security deposit): दी − वापस मिली − किराये में काटी = अभी सामने वाले के पास
      pf: S(months, "pf"),
      pfEr: S(months, "pfEr"),
      esi: S(months, "esi"),
      esiEr: S(months, "esiEr"),
      pt: S(months, "pt"),
      depositGiven: S(months, "depGiven"),
      depositBack: S(months, "depBack"),
      depositAdjusted: S(months, "depAdjust"),
      depositHeld: S(months, "depGiven") - S(months, "depBack") - S(months, "depAdjust"),
      // अंतिम हिसाब: + = मुझे देना है, − = मुझे लेना है (जमा गिनकर)
      net: due - held,
      // 📅 तारीख़ के साथ तीन आँकड़े: पिछले पूरे महीने तक · आज तक · चालू महीने के आख़िरी दिन तक
      doneTo: done.length ? done[done.length - 1].end : "",
      todayTo: live ? today : done.length ? done[done.length - 1].end : today,
      monthTo: live ? live.end : done.length ? done[done.length - 1].end : today,
      dueToday,
      dueMonthEnd,
      netToday: dueToday - held,
      netMonthEnd: dueMonthEnd - held
    }
  };
}
const STD_DEDUCTION = 75e3;
const SLABS = [[4e5, 0], [8e5, 0.05], [12e5, 0.1], [16e5, 0.15], [2e6, 0.2], [24e5, 0.25], [Infinity, 0.3]];
function taxNewRegime(taxable) {
  let tax = 0, prev = 0;
  for (const [lim, r] of SLABS) {
    if (taxable > prev) tax += (Math.min(taxable, lim) - prev) * r;
    prev = lim;
  }
  let rebate = taxable <= 12e5 ? Math.min(tax, 6e4) : 0;
  if (taxable > 12e5 && tax > taxable - 12e5) rebate = tax - (taxable - 12e5);
  const after = tax - rebate;
  const cess = Math.round(after * 0.04);
  return { tax: Math.round(tax), rebate: Math.round(rebate), cess, total: Math.round(after) + cess };
}
const PF_RATE = 0.12, ESI_EMP = 75e-4, ESI_ER = 0.0325, ESI_LIMIT = 21e3;
const pfCeiling = (mk) => mk >= "2026-10" ? 25e3 : 15e3;
function structOf(e) {
  const st = e && e.structure;
  if (!st) return null;
  const a = ["basic", "da", "hra", "other"].map((k) => Math.max(0, Number(st[k]) || 0));
  const sum = a[0] + a[1] + a[2] + a[3];
  if (!(sum > 0)) return null;
  return {
    r: { basic: a[0] / sum, da: a[1] / sum, hra: a[2] / sum, other: a[3] / sum },
    pf: !!st.pf,
    esi: !!st.esi,
    pt: st.pt === "off" ? "off" : st.pt || "auto",
    from: /^\d{4}-\d{2}$/.test(st.dedFrom || "") ? st.dedFrom : String(st.at || "").slice(0, 7)
  };
}
function ptMP(annual, mk) {
  const march = String(mk).slice(5, 7) === "03";
  if (annual <= 225e3) return 0;
  if (annual <= 3e5) return 125;
  if (annual <= 4e5) return march ? 174 : 166;
  return march ? 212 : 208;
}
function applyStructure(m, S, isStaff) {
  const r = S ? S.r : { basic: 1, da: 0, hra: 0, other: 0 };
  const b = m.notStarted ? 0 : m.base;
  const comp = { basic: Math.round(b * r.basic), da: Math.round(b * r.da), hra: Math.round(b * r.hra), other: 0 };
  comp.other = b - comp.basic - comp.da - comp.hra;
  m.comp = comp;
  m.fixed = m.notStarted ? 0 : Math.max(0, m.base - m.absentCut - m.lateCut - m.penCut);
  m.pf = m.pfEr = m.esi = m.esiEr = m.pt = 0;
  if (isStaff && S && m.fixed > 0 && m.mk >= S.from) {
    const lopBase = Math.max(0, m.base - m.absentCut);
    const pfWage = Math.min(lopBase * Math.max(r.basic + r.da, 0.5), pfCeiling(m.mk));
    if (S.pf) {
      m.pf = Math.round(pfWage * PF_RATE);
      m.pfEr = m.pf;
      m.pfWage = Math.round(pfWage);
    }
    if (S.esi && m.rate <= ESI_LIMIT) {
      m.esi = Math.ceil(m.fixed * ESI_EMP);
      m.esiEr = Math.ceil(m.fixed * ESI_ER);
    }
    if (S.pt !== "off") m.pt = ptMP(m.rate * 12, m.mk);
  }
  m.statutory = m.pf + m.esi + m.pt;
}
function yearSummary(L, fyStart) {
  const keys = [];
  for (let i = 0; i < 12; i++) {
    const m = (3 + i) % 12 + 1;
    keys.push(monthKey(m >= 4 ? fyStart : fyStart + 1, m));
  }
  const rows = keys.map((mk) => L.months.find((m) => m.mk === mk && !m.running && !m.notStarted) || null);
  const got = rows.filter(Boolean);
  const partialYear = istToday() <= monthEnd(keys[11]);
  const S = (f) => rows.reduce((t, m) => t + (m ? m[f] : 0), 0);
  const gross = S("gross");
  const taxable = Math.max(0, gross - STD_DEDUCTION);
  const C = (k) => rows.reduce((t, m) => t + (m && m.comp ? m.comp[k] : 0), 0);
  return {
    keys,
    rows,
    gross,
    base: S("base"),
    basic: C("basic"),
    da: C("da"),
    hra: C("hra"),
    other: C("other"),
    lop: S("base") - S("fixed"),
    partialYear,
    from: got.length ? got[0].start : "",
    to: got.length ? got[got.length - 1].end : "",
    pf: S("pf"),
    pfEr: S("pfEr"),
    esi: S("esi"),
    pt: S("pt"),
    net: S("earned"),
    cuts: S("absentCut") + S("lateCut") + S("penCut") + S("insurance") + S("fine"),
    incentive: S("incentive") + S("bonus"),
    paid: S("paySalary") + S("payAdvance"),
    tds: S("tds"),
    taxable,
    tax: taxNewRegime(taxable),
    formName: fyStart >= 2026 ? "Form 130" : "Form 16",
    part: fyStart >= 2026 ? "Part C" : "Part B",
    yearWord: fyStart >= 2026 ? "Tax Year" : "वित्त-वर्ष",
    label: `${fyStart}-${String(fyStart + 1).slice(2)}`
  };
}
function khataText(L) {
  const { e, totals: t } = L;
  const lines = [
    `*VP Honda — ${e.type === "rent" ? "किराया" : "वेतन"} हिसाब*`,
    `👤 ${e.name}`,
    `💰 अभी का ${e.type === "rent" ? "किराया" : "वेतन"}: ${rs(L.rateNow)}/महीना`,
    `📅 काम शुरू: ${fmtFull(e.startDate)}${e.endDate ? ` · आख़िरी दिन: ${fmtFull(e.endDate)}` : ""}`,
    ...t.doneTo ? [`✅ ${fmtFull(t.doneTo)} तक बना: ${rs(t.earnedDone)}`] : [],
    `💵 अब तक दिया: ${rs(t.paid)}${t.advance ? ` (एडवांस ${rs(t.advance)} सहित)` : ""}`,
    `👉 *${fmtFull(t.todayTo)} तक: ${t.dueToday >= 0 ? `${rs(t.dueToday)} देना है` : `${rs(-t.dueToday)} ज़्यादा दिया`}*`,
    ...t.monthTo !== t.todayTo ? [`📌 *${fmtFull(t.monthTo)} तक: ${t.dueMonthEnd >= 0 ? `${rs(t.dueMonthEnd)} देना होगा` : `${rs(-t.dueMonthEnd)} ज़्यादा दिया`}*`] : []
  ];
  if (t.depositGiven) lines.push(
    `🔐 सिक्योरिटी जमा: ${rs(t.depositGiven)} दी${t.depositAdjusted ? ` · ${rs(t.depositAdjusted)} किराये में कटी` : ""}${t.depositBack ? ` · ${rs(t.depositBack)} वापस मिली` : ""} · अभी जमा: ${rs(t.depositHeld)}`,
    t.netToday > 0 ? `🧮 *जमा गिनकर — देना है: ${rs(t.netToday)}*` : t.netToday < 0 ? `🧮 *जमा गिनकर — वापस लेना है: ${rs(-t.netToday)}*` : "🧮 *जमा गिनकर — हिसाब बराबर ✅*"
  );
  return lines.join("\n");
}
const NEW_CYCLE = "2027-01-01";
const showSwitch = (today) => today < "2027-02-01";
function switchRow(L) {
  const { e, months } = L;
  const dec = months.find((m) => m.mk === "2026-12" && !m.notStarted);
  if (!dec || e.endDate || e.hidden) return null;
  const startDay = Number(e.startDate.slice(8, 10));
  const old = `2026-12-${pad(startDay)}`;
  const from = old > dec.start ? old : dec.start;
  const days = daysBetween(from, dec.end) + 1;
  const amount = Math.round(dec.rate * days / 31);
  const total = dec.closing;
  const cut = dec.absentCut + dec.lateCut + dec.penCut;
  const jan = months.find((m) => m.mk === "2027-01");
  const paidAfter = jan ? jan.paid : 0;
  return {
    e,
    from,
    to: dec.end,
    days,
    rate: dec.rate,
    amount,
    cut,
    before: total - amount + cut,
    beforeTo: addDays(from, -1),
    total,
    paidAfter,
    left: total - paidAfter,
    oldCycle: startDay === 1 ? "" : `${startDay} से ${startDay - 1} तारीख़`
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ESI_EMP,
  ESI_ER,
  ESI_LIMIT,
  LEAVE_RULES_FROM,
  MON,
  MON_FULL,
  NEW_CYCLE,
  PF_RATE,
  STD_DEDUCTION,
  addDays,
  addMonths,
  attendanceOf,
  daysBetween,
  fmtD,
  fmtFull,
  fmtMonth,
  fmtRange,
  historyOf,
  istToday,
  khataText,
  leavesOf,
  ledger,
  monthEnd,
  monthStart,
  nextMonth,
  paymentsOf,
  pfCeiling,
  ptMP,
  rateForMonth,
  rateOn,
  rs,
  showSwitch,
  structOf,
  switchRow,
  taxNewRegime,
  yearSummary
});
