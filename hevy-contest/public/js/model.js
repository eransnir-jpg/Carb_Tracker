// Data model + analytics for Hevy workouts.
// A workout in the local cache looks like:
//   { id, title, routineId, start, end, exercises: [{ templateId, title, sets: [{ type, kg, reps, rpe }] }] }
// Templates: { [id]: { title, primary, secondary: [] } }

const MUSCLES = {
  chest: 'Chest',
  shoulders: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  abdominals: 'Abs',
  quadriceps: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  calves: 'Calves',
  abductors: 'Abductors',
  adductors: 'Adductors',
  lats: 'Lats',
  upper_back: 'Upper back',
  lower_back: 'Lower back',
  traps: 'Traps',
  neck: 'Neck',
};

const GROUPS = [
  { id: 'chest', name: 'Chest', muscles: ['chest'] },
  { id: 'back', name: 'Back', muscles: ['lats', 'upper_back', 'lower_back', 'traps'] },
  { id: 'shoulders', name: 'Shoulders', muscles: ['shoulders'] },
  { id: 'arms', name: 'Arms', muscles: ['biceps', 'triceps', 'forearms'] },
  { id: 'legs', name: 'Legs', muscles: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'abductors', 'adductors'] },
  { id: 'core', name: 'Core', muscles: ['abdominals'] },
];

const SECONDARY_WEIGHT = 0.5;
const DAY = 86400000;

// Epley estimate; sets above 15 reps are too noisy to estimate a 1RM from.
function e1rm(kg, reps) {
  if (!(kg > 0 && reps > 0) || reps > 15) return 0;
  return reps === 1 ? kg : kg * (1 + reps / 30);
}

const isWorkSet = (s) => s.type !== 'warmup';

// [{ muscle, w }] for a template: primary counts 1, secondary counts 0.5.
function muscleWeights(tpl) {
  if (!tpl) return [];
  const out = [];
  if (MUSCLES[tpl.primary]) out.push({ muscle: tpl.primary, w: 1 });
  for (const m of tpl.secondary || []) {
    if (MUSCLES[m] && m !== tpl.primary) out.push({ muscle: m, w: SECONDARY_WEIGHT });
  }
  return out;
}

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// Week start is configurable: 1 = Monday (default, ISO), 0 = Sunday.
let WEEK_START = 1;
const setWeekStart = (d) => { WEEK_START = d === 0 ? 0 : 1; };
const getWeekStart = () => WEEK_START;
function startOfWeek(d) {
  const x = startOfDay(d);
  x.setDate(x.getDate() - ((x.getDay() - WEEK_START + 7) % 7));
  return x;
}

function startOfMonth(d) {
  const x = startOfDay(d);
  x.setDate(1);
  return x;
}

const workoutTime = (w) => new Date(w.start).getTime();

function inRange(workouts, from, to) {
  const a = +from, b = +to;
  return workouts.filter((w) => {
    const t = workoutTime(w);
    return t >= a && t < b;
  });
}

// Effective sets + volume per muscle over [from, to).
function muscleTotals(workouts, templates, from, to) {
  const out = {};
  for (const w of inRange(workouts, from, to)) {
    for (const ex of w.exercises) {
      const weights = muscleWeights(templates[ex.templateId]);
      if (!weights.length) continue;
      let sets = 0, vol = 0;
      for (const s of ex.sets) {
        if (!isWorkSet(s)) continue;
        sets++;
        vol += (s.kg || 0) * (s.reps || 0);
      }
      for (const { muscle, w: k } of weights) {
        const o = (out[muscle] ||= { sets: 0, volume: 0 });
        o.sets += sets * k;
        o.volume += vol * k;
      }
    }
  }
  return out;
}

// Most recent workout date per muscle (primary or secondary).
function lastTrained(workouts, templates) {
  const out = {};
  for (const w of workouts) {
    const t = workoutTime(w);
    for (const ex of w.exercises) {
      for (const { muscle } of muscleWeights(templates[ex.templateId])) {
        if (!out[muscle] || out[muscle] < t) out[muscle] = t;
      }
    }
  }
  return out;
}

const RANGES = {
  '3m': { label: '3M', months: 3, unit: 'week' },
  '6m': { label: '6M', months: 6, unit: 'week' },
  '1y': { label: '1Y', months: 12, unit: 'month' },
  all: { label: 'All', months: null, unit: 'month' },
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buckets(rangeKey, workouts, now = new Date()) {
  const r = RANGES[rangeKey] || RANGES['6m'];
  let from;
  if (r.months) {
    from = new Date(now);
    from.setMonth(from.getMonth() - r.months);
  } else {
    const first = workouts.reduce((m, w) => Math.min(m, workoutTime(w)), +now);
    from = new Date(first);
  }
  const out = [];
  if (r.unit === 'week') {
    let s = startOfWeek(from);
    while (s <= now) {
      const e = new Date(s);
      e.setDate(e.getDate() + 7);
      out.push({ start: s, end: e, label: `${MONTHS_SHORT[s.getMonth()]} ${s.getDate()}` });
      s = e;
    }
  } else {
    let s = startOfMonth(from);
    while (s <= now) {
      const e = new Date(s);
      e.setMonth(e.getMonth() + 1);
      const yy = String(s.getFullYear()).slice(2);
      out.push({ start: s, end: e, label: `${MONTHS_SHORT[s.getMonth()]} ${yy}` });
      s = e;
    }
  }
  return out;
}

// Per-exercise stats for exercises whose primary muscle is in `muscles`.
function exercisesFor(workouts, templates, muscles, from, to) {
  const set = new Set(muscles);
  const map = new Map();
  for (const w of inRange(workouts, from, to)) {
    const t = workoutTime(w);
    for (const ex of w.exercises) {
      const tpl = templates[ex.templateId];
      if (!tpl || !set.has(tpl.primary)) continue;
      let o = map.get(ex.templateId);
      if (!o) {
        o = { templateId: ex.templateId, title: tpl.title || ex.title, sets: 0, sessions: 0, volume: 0, points: [] };
        map.set(ex.templateId, o);
      }
      let best = 0, any = false;
      for (const s of ex.sets) {
        if (!isWorkSet(s)) continue;
        any = true;
        o.sets++;
        o.volume += (s.kg || 0) * (s.reps || 0);
        best = Math.max(best, e1rm(s.kg, s.reps));
      }
      if (any) o.sessions++;
      if (best > 0) o.points.push({ t, v: best });
    }
  }
  const list = [...map.values()];
  for (const o of list) {
    o.points.sort((a, b) => a.t - b.t);
    o.best = o.points.reduce((m, p) => Math.max(m, p.v), 0);
    o.first = o.points[0]?.v || 0;
    o.last = o.points.at(-1)?.v || 0;
    // Compare the best of the last 3 sessions to the best of the first 3 — less noisy than single points.
    const head = o.points.slice(0, 3).reduce((m, p) => Math.max(m, p.v), 0);
    const tail = o.points.slice(-3).reduce((m, p) => Math.max(m, p.v), 0);
    o.change = head > 0 && o.points.length >= 4 ? (tail - head) / head : null;
  }
  list.sort((a, b) => b.sets - a.sets);
  return list;
}

// Series for a set of muscles over buckets: weighted volume + sets per bucket,
// and the best e1RM per bucket of the most-trained (weighted) exercise.
function muscleSeries(workouts, templates, muscles, bks) {
  const from = bks[0]?.start ?? new Date();
  const to = bks.at(-1)?.end ?? new Date();
  const set = new Set(muscles);
  const volume = bks.map(() => 0);
  const sets = bks.map(() => 0);
  const idx = (t) => {
    // buckets are contiguous — binary search
    let lo = 0, hi = bks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (t < +bks[mid].start) hi = mid - 1;
      else if (t >= +bks[mid].end) lo = mid + 1;
      else return mid;
    }
    return -1;
  };
  for (const w of inRange(workouts, from, to)) {
    const i = idx(workoutTime(w));
    if (i < 0) continue;
    for (const ex of w.exercises) {
      // A muscle hit both as primary and secondary still counts once at the higher weight.
      let k = 0;
      for (const mw of muscleWeights(templates[ex.templateId])) if (set.has(mw.muscle)) k = Math.max(k, mw.w);
      if (!k) continue;
      for (const s of ex.sets) {
        if (!isWorkSet(s)) continue;
        sets[i] += k;
        volume[i] += (s.kg || 0) * (s.reps || 0) * k;
      }
    }
  }
  const exercises = exercisesFor(workouts, templates, muscles, from, to);
  const top = exercises.find((e) => e.best > 0) || null;
  const line = bks.map(() => null);
  if (top) {
    for (const p of top.points) {
      const i = idx(p.t);
      if (i >= 0) line[i] = Math.max(line[i] ?? 0, p.v);
    }
  }
  return { volume, sets, line, top, exercises };
}

// Count of consecutive weeks (ending with the last complete week, or this week if already met)
// with at least `target` workouts.
function weeklyStreak(workouts, target, now = new Date()) {
  const counts = new Map();
  for (const w of workouts) {
    const k = +startOfWeek(new Date(w.start));
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  let wk = startOfWeek(now);
  let streak = 0;
  if ((counts.get(+wk) || 0) >= target) streak++;
  for (;;) {
    wk = new Date(wk);
    wk.setDate(wk.getDate() - 7);
    if ((counts.get(+wk) || 0) >= target) streak++;
    else break;
  }
  return streak;
}

function workoutVolume(w) {
  let v = 0, n = 0;
  for (const ex of w.exercises) for (const s of ex.sets) if (isWorkSet(s)) { v += (s.kg || 0) * (s.reps || 0); n++; }
  return { volume: v, sets: n };
}

function durationMin(w) {
  if (!w.end) return null;
  return Math.round((new Date(w.end) - new Date(w.start)) / 60000);
}

const daysAgo = (t, now = Date.now()) => Math.floor((startOfDay(now) - startOfDay(t)) / DAY);

// Routine resolution: explicit routine id first, then title match (Hevy names a workout after its routine).
function routineOf(w, routines) {
  if (w.routineId) {
    const r = routines.find((x) => x.id === w.routineId);
    if (r) return r;
  }
  const t = (w.title || '').trim().toLowerCase();
  return routines.find((x) => x.title.trim().toLowerCase() === t) || null;
}

// Units: data is always kg internally; display follows the user's Hevy preference.
let UNIT = 'kg';
const setUnit = (u) => { UNIT = u === 'lbs' ? 'lbs' : 'kg'; };
const getUnit = () => UNIT;
const LB = 2.20462;
const toDisp = (kg) => (UNIT === 'lbs' ? kg * LB : kg);
function fmtW(kg, digits = 0) {
  const v = toDisp(kg);
  return `${digits ? v.toFixed(digits) : Math.round(v)} ${UNIT}`;
}
function fmtKg(kgTotal) {
  const v = toDisp(kgTotal);
  if (UNIT === 'lbs') {
    if (v >= 10000) return `${(v / 1000).toFixed(1)}k lbs`;
    return `${Math.round(v).toLocaleString('en-US')} lbs`;
  }
  if (v >= 10000) return `${(v / 1000).toFixed(1)} t`;
  if (v >= 1000) return `${(v / 1000).toFixed(2)} t`;
  return `${Math.round(v)} kg`;
}

function fmtAxis(kg) {
  const v = toDisp(kg);
  if (v >= 1000) return `${+(v / 1000).toFixed(1)}${UNIT === 'lbs' ? 'k' : 't'}`;
  return String(Math.round(v));
}

export { MUSCLES, GROUPS, SECONDARY_WEIGHT, e1rm, isWorkSet, muscleWeights, startOfDay, setWeekStart, getWeekStart, startOfWeek, startOfMonth, inRange, muscleTotals, lastTrained, RANGES, MONTHS_SHORT, buckets, exercisesFor, muscleSeries, weeklyStreak, workoutVolume, durationMin, daysAgo, routineOf, setUnit, getUnit, toDisp, fmtW, fmtKg, fmtAxis };
