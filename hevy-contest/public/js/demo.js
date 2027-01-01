// Deterministic demo data shaped like the synced Hevy cache — lets the dashboard run without an API key.

const T = (id, title, primary, secondary = []) => [id, { title, primary, secondary }];

const TEMPLATES = Object.fromEntries([
  T('bench', 'Bench Press (Barbell)', 'chest', ['triceps', 'shoulders']),
  T('incline', 'Incline Bench Press (Dumbbell)', 'chest', ['shoulders', 'triceps']),
  T('fly', 'Chest Fly (Cable)', 'chest'),
  T('ohp', 'Overhead Press (Barbell)', 'shoulders', ['triceps']),
  T('lateral', 'Lateral Raise (Dumbbell)', 'shoulders'),
  T('pushdown', 'Triceps Pushdown (Cable)', 'triceps'),
  T('skull', 'Skullcrusher (EZ Bar)', 'triceps'),
  T('deadlift', 'Deadlift (Barbell)', 'hamstrings', ['glutes', 'lower_back', 'traps']),
  T('pulldown', 'Lat Pulldown (Cable)', 'lats', ['biceps']),
  T('row', 'Bent Over Row (Barbell)', 'upper_back', ['lats', 'biceps']),
  T('cablerow', 'Seated Cable Row', 'upper_back', ['lats', 'biceps']),
  T('facepull', 'Face Pull (Cable)', 'shoulders', ['upper_back']),
  T('curl', 'Bicep Curl (Barbell)', 'biceps', ['forearms']),
  T('hammer', 'Hammer Curl (Dumbbell)', 'biceps', ['forearms']),
  T('shrug', 'Shrug (Dumbbell)', 'traps'),
  T('squat', 'Squat (Barbell)', 'quadriceps', ['glutes', 'hamstrings']),
  T('legpress', 'Leg Press (Machine)', 'quadriceps', ['glutes']),
  T('rdl', 'Romanian Deadlift (Barbell)', 'hamstrings', ['glutes', 'lower_back']),
  T('legcurl', 'Lying Leg Curl (Machine)', 'hamstrings'),
  T('hipthrust', 'Hip Thrust (Barbell)', 'glutes', ['hamstrings']),
  T('calf', 'Standing Calf Raise (Machine)', 'calves'),
  T('abduct', 'Hip Abduction (Machine)', 'abductors'),
  T('adduct', 'Hip Adduction (Machine)', 'adductors'),
  T('crunch', 'Cable Crunch', 'abdominals'),
  T('backext', 'Back Extension', 'lower_back', ['glutes', 'hamstrings']),
]);

// [templateId, sets, reps, startKg, kg gained per month]
const ROUTINES = [
  { id: 'r-push', title: 'Push', ex: [['bench', 4, 6, 70, 1.6], ['ohp', 3, 8, 40, 0.8], ['incline', 3, 10, 24, 0.5], ['lateral', 3, 15, 8, 0.3], ['pushdown', 3, 12, 25, 0.6], ['crunch', 3, 15, 30, 0.6]] },
  { id: 'r-pull', title: 'Pull', ex: [['deadlift', 3, 5, 110, 2.2], ['pulldown', 4, 10, 55, 1.0], ['row', 3, 8, 60, 1.1], ['facepull', 3, 15, 20, 0.6], ['curl', 3, 10, 30, 0.5], ['shrug', 3, 12, 28, 0.6]] },
  { id: 'r-legs', title: 'Legs', ex: [['squat', 4, 6, 85, 2.0], ['rdl', 3, 8, 80, 1.5], ['legpress', 3, 12, 140, 3.0], ['legcurl', 3, 12, 40, 0.7], ['calf', 4, 12, 60, 1.0], ['abduct', 2, 15, 50, 0.5]] },
  { id: 'r-upper', title: 'Upper', ex: [['incline', 4, 8, 26, 0.5], ['cablerow', 4, 10, 60, 1.0], ['fly', 3, 12, 15, 0.5], ['lateral', 3, 15, 8, 0.3], ['hammer', 3, 12, 14, 0.25], ['skull', 3, 10, 25, 0.4]] },
];

const EXTRA = { id: null, title: 'Evening extras', ex: [['hipthrust', 3, 10, 80, 2], ['backext', 3, 12, 10, 0.4], ['adduct', 3, 15, 45, 0.5], ['crunch', 3, 15, 30, 0.6]] };

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (kg) => Math.max(0, kg < 30 ? Math.round(kg) : Math.round(kg / 2.5) * 2.5);

function demoData(now = new Date()) {
  const rand = rng(42);
  const start = new Date(now);
  start.setMonth(start.getMonth() - 14);
  start.setHours(0, 0, 0, 0);

  const workouts = [];
  let rot = 0;
  // Typical week: Sun, Mon, Wed, Thu (+ occasional Fri extra).
  const plan = [0, 1, 3, 4];
  for (let d = new Date(start); d <= now; d.setDate(d.getDate() + 1)) {
    const dow = d.getDay();
    const monthsIn = (d - start) / (30.4 * 86400000);
    // Two "life happens" stretches with fewer workouts.
    const slump = (monthsIn > 5.2 && monthsIn < 6.0) || (monthsIn > 10.5 && monthsIn < 10.9);
    let routine = null;
    if (plan.includes(dow) && rand() < (slump ? 0.25 : 0.86)) routine = ROUTINES[rot++ % ROUTINES.length];
    else if (dow === 5 && !slump && rand() < 0.2) routine = EXTRA;
    if (!routine) continue;

    const st = new Date(d);
    st.setHours(rand() < 0.7 ? 18 : 7, Math.floor(rand() * 50), 0, 0);
    if (st > now) continue;
    // Deload every ~8th week.
    const deload = Math.floor(monthsIn * 4.35) % 8 === 7 ? 0.85 : 1;
    const exercises = routine.ex.map(([tid, nSets, reps, kg0, perMonth]) => {
      const base = (kg0 + perMonth * monthsIn * (1 - monthsIn / 60)) * deload;
      const sets = [{ type: 'warmup', kg: round(base * 0.5), reps: 10 }];
      for (let i = 0; i < nSets; i++) {
        const r = Math.max(1, reps + Math.round((rand() - 0.6) * 2) - (i === nSets - 1 ? 1 : 0));
        sets.push({ type: i === nSets - 1 && rand() < 0.15 ? 'failure' : 'normal', kg: round(base * (0.97 + rand() * 0.06)), reps: r, rpe: rand() < 0.5 ? Math.min(10, 7 + Math.round(rand() * 6) / 2) : null });
      }
      return { templateId: tid, title: TEMPLATES[tid].title, sets };
    });
    const end = new Date(st.getTime() + (50 + rand() * 35) * 60000);
    workouts.push({
      id: `demo-${workouts.length}`,
      title: routine.title,
      routineId: routine.id,
      start: st.toISOString(),
      end: end.toISOString(),
      exercises,
    });
  }
  workouts.reverse();
  return {
    source: 'demo',
    workouts,
    routines: ROUTINES.map((r) => ({ id: r.id, title: r.title })),
    templates: TEMPLATES,
    templatesAt: Date.now(),
    lastSync: now.toISOString(),
  };
}

export { demoData };
