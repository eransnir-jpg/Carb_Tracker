// Monthly calendar; each workout day is colored by its routine.
import { startOfDay, workoutVolume, durationMin, fmtKg, getWeekStart } from './model.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function monthTitle(month) {
  return `${MONTHS[month.getMonth()]} ${month.getFullYear()}`;
}

/** styleOf(workout) -> { key, name, color } */
function renderCalendar(el, { month, workouts, styleOf, prDays = new Set() }) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const byDay = new Map();
  for (const w of workouts) {
    const d = new Date(w.start);
    if (d < first || d > new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59, 59)) continue;
    const k = dayKey(d);
    (byDay.get(k) || byDay.set(k, []).get(k)).push(w);
  }

  const today = startOfDay(new Date());
  const ws0 = getWeekStart();
  let cells = [...DOW.slice(ws0), ...DOW.slice(0, ws0)].map((d) => `<div class="cal-dow">${d}</div>`).join('');
  for (let i = 0; i < (first.getDay() - ws0 + 7) % 7; i++) cells += '<div class="cal-cell pad"></div>';

  const legend = new Map();
  for (let day = 1; day <= last.getDate(); day++) {
    const date = new Date(month.getFullYear(), month.getMonth(), day);
    const ws = (byDay.get(dayKey(date)) || []).sort((a, b) => new Date(a.start) - new Date(b.start));
    const cls = ['cal-cell'];
    if (+date === +today) cls.push('today');
    if (date > today) cls.push('future');
    let inner = `<span class="cal-num">${day}</span>`;
    let style = '';
    let tip = '';
    if (ws.length) {
      cls.push('has');
      const styles = ws.map(styleOf);
      for (const s of styles) {
        const l = legend.get(s.key) || { ...s, count: 0 };
        l.count++;
        legend.set(s.key, l);
      }
      // One workout → solid tint; several → split diagonally.
      style = styles.length === 1
        ? `--c:${styles[0].color}`
        : `--c:${styles[0].color};--c2:${styles[1].color}`;
      if (styles.length > 1) cls.push('multi');
      if (prDays.has(dayKey(date))) inner += '<span class="cal-pr" title="New personal record">PR</span>';
      inner += `<span class="cal-label">${esc(styles[0].name)}${styles.length > 1 ? ` +${styles.length - 1}` : ''}</span>`;
      tip = ws
        .map((w) => {
          const { volume, sets } = workoutVolume(w);
          const dur = durationMin(w);
          return `${w.title}${dur ? ` · ${dur} min` : ''} · ${sets} sets · ${fmtKg(volume)}`;
        })
        .join('\n');
    }
    cells += `<div class="${cls.join(' ')}" style="${style}" ${tip ? `data-tip="${esc(tip)}" tabindex="0"` : ''}>${inner}</div>`;
  }

  const legendHtml = [...legend.values()]
    .sort((a, b) => b.count - a.count)
    .map((l) => `<span class="legend-item"><i style="background:${l.color}"></i>${esc(l.name)} <b>${l.count}</b></span>`)
    .join('');

  el.innerHTML = `
    <div class="cal-grid">${cells}</div>
    <div class="cal-legend">${legendHtml || '<span class="muted">No workouts this month</span>'}</div>`;
}

export { dayKey, monthTitle, renderCalendar };
