// Apple Health data via Health Auto Export (iOS app) — JSON or CSV export, imported as a file.
// Stored per day: { steps, active, basal, rhr, hrv, sleep, deep, rem, core, awake, sleepScore }

const KEY = 'hcd:health:v1';
const DAY = 86400000;

const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

const fmtInt = (v) => Math.round(v).toLocaleString('en-US');
const fmtHours = (h) => `${Math.floor(h)}:${pad2(Math.round((h % 1) * 60) % 60)}`;

const METRICS = {
  steps: { name: 'Steps', unit: '', kind: 'bar', better: 'up', fmt: fmtInt, axis: (v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(Math.round(v))) },
  calories: { name: 'Daily calories', unit: 'kcal', kind: 'bar', better: null, fmt: fmtInt, axis: (v) => String(Math.round(v)) },
  rhr: { name: 'Resting HR', unit: 'bpm', kind: 'line', better: 'down', fmt: (v) => String(Math.round(v)), axis: (v) => String(Math.round(v)) },
  hrv: { name: 'HRV', unit: 'ms', kind: 'line', better: 'up', fmt: (v) => String(Math.round(v)), axis: (v) => String(Math.round(v)) },
  sleep: { name: 'Sleep', unit: 'h', kind: 'bar', better: 'up', fmt: fmtHours, axis: (v) => String(+v.toFixed(1)) },
  sleepScore: { name: 'Sleep score', unit: '', kind: 'line', better: 'up', fmt: (v) => String(Math.round(v)), axis: (v) => String(Math.round(v)) },
};

// ---------- storage ----------
function loadHealth() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
}
function saveHealth(h) {
  try {
    localStorage.setItem(KEY, JSON.stringify(h));
    return true;
  } catch {
    return false;
  }
}
function clearHealth() {
  try { localStorage.removeItem(KEY); } catch {}
}

// ---------- parsing ----------
// Accumulator: day -> field -> { sum, n }. Summed fields add up (hourly exports); averaged fields average.
const SUM = new Set(['steps', 'active', 'basal', 'sleep', 'deep', 'rem', 'core', 'awake']);

function makeAcc() {
  const acc = {};
  return {
    add(day, field, v) {
      if (v == null || v === '' || !isFinite(+v)) return;
      const d = (acc[day] ||= {});
      const o = (d[field] ||= { sum: 0, n: 0 });
      o.sum += +v;
      o.n++;
    },
    result() {
      const out = {};
      for (const [day, fields] of Object.entries(acc)) {
        out[day] = {};
        for (const [f, { sum, n }] of Object.entries(fields)) out[day][f] = SUM.has(f) ? sum : sum / n;
      }
      return out;
    },
  };
}

// Health Auto Export metric name -> our field.
function fieldFor(name) {
  const n = name.toLowerCase().replace(/[\s-]+/g, '_');
  if (n === 'step_count' || n === 'steps') return 'steps';
  if (n === 'active_energy' || n === 'active_energy_burned') return 'active';
  if (n === 'basal_energy_burned' || n === 'resting_energy' || n === 'basal_energy') return 'basal';
  if (n === 'resting_heart_rate') return 'rhr';
  if (n.startsWith('heart_rate_variability')) return 'hrv';
  if (n.includes('sleep') && n.includes('score')) return 'sleepScore';
  if (n === 'sleep_analysis' || n === 'sleep') return 'sleep';
  return null;
}

const toKcal = (v, units) => (/kj/i.test(units || '') ? v / 4.184 : v);
const toHours = (v, units) => (/min/i.test(units || '') ? v / 60 : v);
// "2025-11-12 00:00:00 +0200" / ISO → local calendar day as written by the export.
const dayOf = (s) => String(s).trim().slice(0, 10);

function parseJSON(json) {
  const metrics = json?.data?.metrics || json?.metrics || [];
  if (!Array.isArray(metrics) || !metrics.length) throw new Error('No metrics found in the file (expected a Health Auto Export JSON export)');
  const acc = makeAcc();
  const found = new Set();
  for (const m of metrics) {
    const field = fieldFor(m.name || '');
    if (!field) continue;
    found.add(field);
    for (const d of m.data || []) {
      const day = dayOf(d.date || d.sleepEnd || d.endDate || '');
      if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
      if (field === 'sleep') {
        const parts = ['core', 'deep', 'rem'].map((k) => +d[k] || 0);
        const total = d.totalSleep ?? d.asleep ?? (parts.some(Boolean) ? parts.reduce((a, b) => a + b, 0) : d.qty);
        acc.add(day, 'sleep', toHours(+total, m.units));
        for (const k of ['deep', 'rem', 'core', 'awake']) if (d[k] != null) acc.add(day, k, toHours(+d[k], m.units));
      } else {
        const v = d.qty ?? d.Avg ?? d.avg;
        acc.add(day, field, field === 'active' || field === 'basal' ? toKcal(+v, m.units) : v);
      }
    }
  }
  return { days: acc.result(), found };
}

function splitCSV(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// Health Auto Export CSV: "Date/Time, Step Count (count), Active Energy (kcal), ..."
const CSV_COLS = [
  [/^step count/i, 'steps'],
  [/^active energy/i, 'active'],
  [/^(resting|basal) energy/i, 'basal'],
  [/^resting heart rate/i, 'rhr'],
  [/^heart rate variability/i, 'hrv'],
  [/sleep.*score/i, 'sleepScore'],
  [/^sleep analysis \[(total|asleep)\]|^total sleep/i, 'sleep'],
  [/^sleep analysis \[deep\]/i, 'deep'],
  [/^sleep analysis \[rem\]/i, 'rem'],
  [/^sleep analysis \[core\]/i, 'core'],
  [/^sleep analysis \[awake\]/i, 'awake'],
];

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('The CSV file is empty');
  const head = splitCSV(lines[0]).map((h) => h.trim());
  const cols = [];
  head.forEach((h, i) => {
    if (i === 0) return;
    const hit = CSV_COLS.find(([re]) => re.test(h));
    if (hit) cols.push({ i, field: hit[1], units: (h.match(/\(([^)]+)\)\s*$/) || [])[1] || '' });
  });
  if (!cols.length) throw new Error('No known columns found in the CSV file');
  const acc = makeAcc();
  const found = new Set(cols.map((c) => c.field));
  for (const line of lines.slice(1)) {
    const cells = splitCSV(line);
    const day = dayOf(cells[0]);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
    for (const c of cols) {
      const raw = cells[c.i];
      if (raw == null || raw.trim() === '') continue;
      let v = +raw;
      if (c.field === 'active' || c.field === 'basal') v = toKcal(v, c.units);
      if (['sleep', 'deep', 'rem', 'core', 'awake'].includes(c.field)) v = toHours(v, c.units);
      acc.add(day, c.field, v);
    }
  }
  return { days: acc.result(), found };
}

function parseHealthFile(text, filename = '') {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) return parseJSON(JSON.parse(t));
  if (/\.json$/i.test(filename)) throw new Error('Invalid JSON file');
  return parseCSV(t);
}

// New import wins per day+field; older days are kept.
function mergeHealth(prev, parsed, source = 'import') {
  const days = { ...(prev?.source === source ? prev.days : {}) };
  for (const [day, f] of Object.entries(parsed.days)) days[day] = { ...(days[day] || {}), ...f };
  return { source, days, importedAt: new Date().toISOString() };
}

// ---------- derived metrics ----------
// Rough 0–100 estimate when the export carries no native sleep score:
// duration vs 8h (50), deep+REM share vs ~40% (30), time awake (20).
function estimateSleepScore(d) {
  if (!(d.sleep > 0)) return null;
  const dur = Math.min(1, d.sleep / 8) * 50 - Math.max(0, d.sleep - 9.5) * 5;
  const hasStages = d.deep != null || d.rem != null;
  const quality = hasStages ? Math.min(1, ((d.deep || 0) + (d.rem || 0)) / d.sleep / 0.4) * 30 : 22;
  const awake = d.awake != null ? 20 - Math.min(1, d.awake / 1) * 20 : 15;
  return Math.max(0, Math.min(100, Math.round(dur + quality + awake)));
}

function value(d, metric) {
  if (!d) return null;
  switch (metric) {
    case 'calories':
      if (d.active == null && d.basal == null) return null;
      return (d.active || 0) + (d.basal || 0);
    case 'sleepScore':
      return d.sleepScore ?? estimateSleepScore(d);
    default:
      return d[metric] ?? null;
  }
}

const scoreIsEstimated = (health) =>
  !Object.values(health?.days || {}).some((d) => d.sleepScore != null);

const caloriesPartial = (health) =>
  !Object.values(health?.days || {}).some((d) => d.basal != null);

// Daily series for the last `days` days ending today, plus a trailing 7-day average.
function series(health, metric, days, now = new Date()) {
  const labels = [], keys = [], values = [];
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(+end - i * DAY);
    const k = dayKey(d);
    keys.push(k);
    labels.push(`${d.getDate()}/${d.getMonth() + 1}`);
    values.push(value(health.days[k], metric));
  }
  const avg = values.map((_, i) => {
    const win = values.slice(Math.max(0, i - 6), i + 1).filter((v) => v != null);
    return win.length >= 3 ? win.reduce((a, b) => a + b, 0) / win.length : null;
  });
  return { labels, keys, values, avg };
}

// Latest value, 7-day average, and its change vs the 28 days before that.
function summary(health, metric, now = new Date()) {
  const s = series(health, metric, 35, now);
  const vals = s.values;
  let lastIdx = -1;
  for (let i = vals.length - 1; i >= 0; i--) if (vals[i] != null) { lastIdx = i; break; }
  const mean = (a) => {
    const f = a.filter((v) => v != null);
    return f.length ? f.reduce((x, y) => x + y, 0) / f.length : null;
  };
  // Steps/calories for today are partial — keep today out of the averages.
  const recent = mean(vals.slice(-8, -1).concat(METRICS[metric].kind === 'bar' ? [] : [vals.at(-1)]));
  const base = mean(vals.slice(0, 27));
  return {
    last: lastIdx >= 0 ? vals[lastIdx] : null,
    lastDay: lastIdx >= 0 ? s.keys[lastIdx] : null,
    avg7: recent,
    change: recent != null && base ? (recent - base) / base : null,
  };
}

// ---------- demo ----------
function demoHealth(now = new Date(), workoutDays = new Set()) {
  let s = 7;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const days = {};
  for (let i = 400; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const k = dayKey(d);
    const trained = workoutDays.has(k);
    const weekend = d.getDay() === 5 || d.getDay() === 6;
    const fit = (400 - i) / 400; // slow fitness trend over the year
    const sleep = Math.max(4.8, 6.9 + (weekend ? 0.7 : 0) + (rand() - 0.5) * 1.6);
    days[k] = {
      steps: Math.round((weekend ? 11000 : 7800) + (rand() - 0.4) * 5000),
      active: Math.round((trained ? 720 : 460) + (rand() - 0.5) * 220),
      basal: Math.round(1760 + (rand() - 0.5) * 40),
      rhr: Math.round(62 - fit * 4 + (sleep < 6 ? 3 : 0) + (rand() - 0.5) * 4),
      hrv: Math.round(42 + fit * 9 - (sleep < 6 ? 7 : 0) + (rand() - 0.5) * 14),
      sleep,
      deep: sleep * (0.13 + rand() * 0.06),
      rem: sleep * (0.2 + rand() * 0.06),
      awake: 0.2 + rand() * 0.6,
    };
  }
  return { source: 'demo', days, importedAt: now.toISOString() };
}

export { dayKey, METRICS, loadHealth, saveHealth, clearHealth, parseHealthFile, mergeHealth, estimateSleepScore, value, scoreIsEstimated, caloriesPartial, series, summary, demoHealth };
