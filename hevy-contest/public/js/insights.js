// Insight engine: deterministic rules over the synced workout log.
// Every verdict carries the numbers it was based on, so the UI can show its reasoning.
import { MUSCLES, GROUPS, e1rm, isWorkSet, muscleWeights, startOfDay, startOfWeek, inRange, getUnit, toDisp } from './model.js';

const DAY = 86400000;
const WEEK = 7 * DAY;
const t = (w) => new Date(w.start).getTime();
const chrono = (ws) => [...ws].sort((a, b) => t(a) - t(b));

// ---------- Weekly sets per muscle vs a target range ----------
// Research on hypertrophy dose-response (e.g. Schoenfeld, Ogborn & Krieger 2017) supports roughly
// 10–20 hard sets per muscle per week for most lifters. Users can change the range in Settings.
const DEFAULT_TARGET = { low: 10, high: 20 };

function zoneOf(sets, target = DEFAULT_TARGET) {
  if (sets < 0.5) return 'none';
  if (sets < target.low * 0.6) return 'low';
  if (sets < target.low) return 'maintain';
  if (sets <= target.high) return 'grow';
  return 'high';
}

const ZONES = {
  none: { label: 'Not trained', tone: 'muted' },
  low: { label: 'Low', tone: 'warn' },
  maintain: { label: 'Maintenance', tone: 'mid' },
  grow: { label: 'In range', tone: 'good' },
  high: { label: 'Above range', tone: 'hot' },
};

/** Average weekly effective sets per muscle over the last `weeks` full+current weeks. */
function weeklySets(workouts, templates, weeks = 4, now = new Date()) {
  const from = new Date(+startOfDay(now) - (weeks * 7 - 1) * DAY);
  const tot = {};
  const perWeek = {}; // muscle -> [w0..wn] for a sparkline
  for (const w of inRange(workouts, from, new Date(+now + 1))) {
    const wi = Math.min(weeks - 1, Math.floor((t(w) - +from) / WEEK));
    for (const ex of w.exercises) {
      const n = ex.sets.filter(isWorkSet).length;
      if (!n) continue;
      for (const { muscle, w: k } of muscleWeights(templates[ex.templateId])) {
        tot[muscle] = (tot[muscle] || 0) + n * k;
        (perWeek[muscle] ||= Array(weeks).fill(0))[wi] += n * k;
      }
    }
  }
  return Object.keys(MUSCLES)
    .filter((m) => m !== 'neck')
    .map((m) => ({ muscle: m, name: MUSCLES[m], sets: (tot[m] || 0) / weeks, weeks: perWeek[m] || Array(weeks).fill(0) }));
}

// ---------- Personal records ----------
// Replays history in order and emits an event whenever an exercise beats its own best
// estimated 1RM or heaviest weight. The first two sessions of an exercise only set a baseline.
function personalRecords(workouts, templates) {
  const best = new Map(); // templateId -> { e1rm, kg, sessions }
  const events = [];
  for (const w of chrono(workouts)) {
    for (const ex of w.exercises) {
      let topE = 0, topKg = 0, topSet = null;
      for (const s of ex.sets) {
        if (!isWorkSet(s) || !(s.kg > 0) || !(s.reps > 0)) continue;
        const e = e1rm(s.kg, s.reps);
        if (e > topE) { topE = e; topSet = s; }
        topKg = Math.max(topKg, s.kg);
      }
      if (!topSet) continue;
      const b = best.get(ex.templateId) || { e1rm: 0, kg: 0, sessions: 0 };
      const title = templates[ex.templateId]?.title || ex.title;
      if (b.sessions >= 2) {
        if (topE > b.e1rm * 1.01) events.push({ t: t(w), templateId: ex.templateId, title, kind: 'e1rm', value: topE, prev: b.e1rm, set: topSet, workout: w.title });
        else if (topKg > b.kg) events.push({ t: t(w), templateId: ex.templateId, title, kind: 'weight', value: topKg, prev: b.kg, set: topSet, workout: w.title });
      }
      best.set(ex.templateId, { e1rm: Math.max(b.e1rm, topE), kg: Math.max(b.kg, topKg), sessions: b.sessions + 1 });
    }
  }
  return events.sort((a, b) => b.t - a.t);
}

// ---------- Plateau detector ----------
// For each exercise trained regularly, look at the best e1RM per session over the last 12 weeks.
// Verdict uses (a) weeks since the last all-time best and (b) the least-squares slope in %/week.
function slopePctPerWeek(points) {
  if (points.length < 3) return 0;
  const x0 = points[0].t;
  const xs = points.map((p) => (p.t - x0) / WEEK);
  const ys = points.map((p) => p.v);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return den ? (num / den / my) * 100 : 0;
}

function exerciseStatus(workouts, templates, now = new Date(), opts = {}) {
  const windowWeeks = opts.windowWeeks ?? 12;
  const from = +now - windowWeeks * WEEK;
  const map = new Map();
  for (const w of chrono(workouts)) {
    for (const ex of w.exercises) {
      let top = 0, sets = 0, repsSum = 0, rpeSum = 0, rpeN = 0;
      for (const s of ex.sets) {
        if (!isWorkSet(s)) continue;
        sets++; repsSum += s.reps || 0;
        if (s.rpe) { rpeSum += s.rpe; rpeN++; }
        top = Math.max(top, e1rm(s.kg, s.reps));
      }
      if (!(top > 0)) continue;
      let o = map.get(ex.templateId);
      if (!o) map.set(ex.templateId, (o = { templateId: ex.templateId, title: templates[ex.templateId]?.title || ex.title, all: [], recent: [], sets: 0, reps: 0, rpe: 0, rpeN: 0, bestT: 0, best: 0 }));
      o.all.push({ t: t(w), v: top });
      if (top > o.best) { o.best = top; o.bestT = t(w); }
      if (t(w) >= from) { o.recent.push({ t: t(w), v: top }); o.sets += sets; o.reps += repsSum; o.rpe += rpeSum; o.rpeN += rpeN; }
    }
  }
  const out = [];
  for (const o of map.values()) {
    if (o.recent.length < 5 || o.all.length < 6) continue; // not enough signal
    const slope = slopePctPerWeek(o.recent);
    const weeksSinceBest = (+now - o.bestT) / WEEK;
    const lastSeen = (+now - o.recent.at(-1).t) / WEEK;
    if (lastSeen > 4) continue; // no longer in the program
    const avgReps = o.reps / Math.max(1, o.sets);
    const perWeek = o.recent.length / windowWeeks;
    const avgRpe = o.rpeN ? o.rpe / o.rpeN : null;
    let status;
    if (weeksSinceBest <= 3 && slope > 0.15) status = 'progressing';
    else if (slope < -0.6 && weeksSinceBest > 4) status = 'declining';
    else if (weeksSinceBest >= 6 && slope <= 0.25) status = 'stalled';
    else status = 'holding';
    const reasons = [
      `Best e1RM ${Math.round(toDisp(o.best))} ${getUnit()}, set ${weeksSinceBest < 1 ? 'this week' : `${Math.round(weeksSinceBest)} wk ago`}`,
      `Trend over ${windowWeeks} wk: ${slope >= 0 ? '+' : ''}${slope.toFixed(1)}% per week (${o.recent.length} sessions)`,
    ];
    if (avgRpe) reasons.push(`Average RPE ${avgRpe.toFixed(1)}`);
    const compound = (templates[o.templateId]?.secondary || []).length > 0;
    out.push({ ...o, slope, weeksSinceBest, avgReps, perWeek, avgRpe, compound, status, reasons, suggestion: suggest(status, { avgReps, perWeek, avgRpe, weeksSinceBest, compound }) });
  }
  const rank = { stalled: 0, declining: 1, holding: 2, progressing: 3 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.recent.length - a.recent.length);
}

function suggest(status, { avgReps, perWeek, avgRpe, weeksSinceBest, compound }) {
  if (status === 'progressing') return 'Keep doing what you are doing. Add weight or a rep when every set feels solid.';
  if (status === 'holding') return 'Still within normal noise. Give it a few more sessions before changing anything.';
  if (avgRpe && avgRpe >= 9) return 'Your sets are already close to failure. A lighter week at about 85–90% usually brings progress back.';
  if (perWeek < 0.9) return 'You train this lift less than once a week. Doing it twice a week is often enough to restart progress.';
  if (!compound) return 'Isolation lifts move in small steps. Add one rep per set each session until you reach the top of your range, then add the smallest weight jump.';
  if (avgReps <= 6) return 'You have stayed in a low rep range. Try a block of 8–12 reps for 4–6 weeks, then test again.';
  if (avgReps >= 12) return 'Mostly high reps here. Try a block of heavier sets in the 5–8 range.';
  if (status === 'declining' || weeksSinceBest > 10) return 'Performance is drifting down. Check sleep and total weekly sets, or take a lighter week.';
  return 'Change one thing for the next 4 weeks: add a set, change the rep range, or swap to a close variation.';
}

// ---------- Balance ----------
const BAL = [
  { id: 'pushpull', a: 'Push', b: 'Pull', am: ['chest', 'shoulders', 'triceps'], bm: ['lats', 'upper_back', 'biceps', 'traps'], ideal: [0.8, 1.25], note: 'Pull at least as much as you push to protect your shoulders.' },
  { id: 'upperlower', a: 'Upper body', b: 'Lower body', am: ['chest', 'shoulders', 'triceps', 'biceps', 'lats', 'upper_back', 'traps', 'forearms'], bm: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'abductors', 'adductors'], ideal: [1, 2.2], note: 'Upper body has more muscles, so about 1.5× the sets is typical.' },
  { id: 'quadham', a: 'Quads', b: 'Hamstrings', am: ['quadriceps'], bm: ['hamstrings'], ideal: [0.8, 1.6], note: 'Weak hamstrings relative to quads are linked to knee and hamstring injuries.' },
  { id: 'chestback', a: 'Chest', b: 'Back', am: ['chest'], bm: ['lats', 'upper_back'], ideal: [0.6, 1.1], note: 'Most coaches like at least as much back work as chest work.' },
];

function balance(workouts, templates, days = 56, now = new Date()) {
  const from = new Date(+startOfDay(now) - (days - 1) * DAY);
  const sets = {};
  for (const w of inRange(workouts, from, new Date(+now + 1))) {
    for (const ex of w.exercises) {
      const n = ex.sets.filter(isWorkSet).length;
      // Primary muscle only, so the ratio isn't inflated by secondary work.
      const p = templates[ex.templateId]?.primary;
      if (p) sets[p] = (sets[p] || 0) + n;
    }
  }
  const sum = (ms) => ms.reduce((s, m) => s + (sets[m] || 0), 0);
  return BAL.map((b) => {
    const A = sum(b.am), B = sum(b.bm);
    const ratio = B > 0 ? A / B : A > 0 ? Infinity : null;
    const verdict = ratio == null ? 'none' : ratio < b.ideal[0] ? 'b-heavy' : ratio > b.ideal[1] ? 'a-heavy' : 'ok';
    return { ...b, A, B, ratio, verdict };
  });
}

// ---------- Freshness (recovery estimate) ----------
// Each set adds load to its muscles; load decays exponentially (half-life ~ 36 h for most
// muscles). Freshness = 100 − load scaled so that ~10 hard sets yesterday ≈ 40% fresh.
const HALF_LIFE_H = 36;
function freshness(workouts, templates, now = new Date()) {
  const from = +now - 7 * DAY;
  const load = {};
  for (const w of workouts) {
    const tw = t(w);
    if (tw < from || tw > +now) continue;
    const decay = 0.5 ** ((+now - tw) / 3600000 / HALF_LIFE_H);
    for (const ex of w.exercises) {
      const n = ex.sets.filter(isWorkSet).length;
      for (const { muscle, w: k } of muscleWeights(templates[ex.templateId])) load[muscle] = (load[muscle] || 0) + n * k * decay;
    }
  }
  const out = {};
  for (const m of Object.keys(MUSCLES)) out[m] = Math.max(0, Math.round(100 - (load[m] || 0) * 9));
  return out;
}

// ---------- Rep ranges & effort ----------
function repProfile(workouts, days = 90, now = new Date()) {
  const from = new Date(+now - days * DAY);
  const bins = { '1–5': 0, '6–12': 0, '13–20': 0, '21+': 0 };
  const types = { normal: 0, failure: 0, dropset: 0 };
  const rpe = {};
  let n = 0;
  for (const w of inRange(workouts, from, new Date(+now + 1))) {
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        if (!isWorkSet(s) || !(s.reps > 0)) continue;
        n++;
        const r = s.reps;
        bins[r <= 5 ? '1–5' : r <= 12 ? '6–12' : r <= 20 ? '13–20' : '21+']++;
        types[s.type in types ? s.type : 'normal']++;
        if (s.rpe) rpe[s.rpe] = (rpe[s.rpe] || 0) + 1;
      }
    }
  }
  return { n, bins, types, rpe };
}

// ---------- Consistency (GitHub-style year grid) ----------
function consistency(workouts, weeks = 26, now = new Date()) {
  const end = startOfWeek(now);
  const start = new Date(+end - (weeks - 1) * WEEK);
  const byDay = new Map();
  for (const w of workouts) {
    const d = +startOfDay(new Date(w.start));
    if (d < +start) continue;
    byDay.set(d, (byDay.get(d) || 0) + 1);
  }
  const cols = [];
  for (let i = 0; i < weeks; i++) {
    const col = [];
    for (let j = 0; j < 7; j++) {
      const d = new Date(+start + i * WEEK + j * DAY);
      d.setHours(0, 0, 0, 0);
      col.push({ d, n: byDay.get(+d) || 0, future: d > now });
    }
    cols.push(col);
  }
  return cols;
}

// ---------- Headline insights ----------
// A short ranked list of plain-language findings for the top of the page.
function headlines({ workouts, templates, target = DEFAULT_TARGET, now = new Date() }) {
  const out = [];
  const ws = weeklySets(workouts, templates, 4, now);
  const low = ws.filter((m) => ['none', 'low'].includes(zoneOf(m.sets, target)) && !['forearms', 'abductors', 'adductors', 'lower_back', 'neck'].includes(m.muscle));
  if (low.length) out.push({ tone: 'warn', icon: 'target', text: `${low.slice(0, 3).map((m) => m.name).join(', ')}${low.length > 3 ? ` and ${low.length - 3} more` : ''} ${low.length === 1 ? 'is' : 'are'} below ${Math.round(target.low * 0.6)} sets a week.` });
  const st = exerciseStatus(workouts, templates, now);
  const stalled = st.filter((e) => e.status === 'stalled' || e.status === 'declining');
  if (stalled.length) out.push({ tone: 'warn', icon: 'flat', text: `${stalled[0].title} hasn't set a new best in ${Math.round(stalled[0].weeksSinceBest)} weeks.${stalled.length > 1 ? ` ${stalled.length - 1} more lift${stalled.length > 2 ? 's are' : ' is'} stuck too.` : ''}` });
  const prs = personalRecords(workouts, templates).filter((p) => +now - p.t < 30 * DAY);
  if (prs.length) out.push({ tone: 'good', icon: 'trophy', text: `${prs.length} new personal record${prs.length > 1 ? 's' : ''} in the last 30 days, most recently ${prs[0].title}.` });
  const prog = st.filter((e) => e.status === 'progressing');
  if (prog.length) out.push({ tone: 'good', icon: 'up', text: `${prog.length} lift${prog.length > 1 ? 's are' : ' is'} still climbing, led by ${[...prog].sort((a, b) => b.slope - a.slope)[0].title}.` });
  const bal = balance(workouts, templates, 56, now).find((b) => b.id === 'pushpull');
  if (bal && bal.verdict === 'a-heavy') out.push({ tone: 'warn', icon: 'scale', text: `You did ${bal.ratio.toFixed(1)}× more pushing than pulling in the last 8 weeks.` });
  return out;
}

export { DEFAULT_TARGET, zoneOf, ZONES, weeklySets, personalRecords, exerciseStatus, balance, freshness, repProfile, consistency, headlines };
