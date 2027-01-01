// Shareable summary card (1080×1350, Instagram portrait) drawn on a canvas.
import * as M from './model.js';
import * as I from './insights.js';

const DAY = 86400000;
const HEAT_HEX = ['#3a3f49', '#fde68a', '#fbbf24', '#f97316', '#ef4444'];

function heatHex(perWeek) {
  if (perWeek >= 16) return HEAT_HEX[4];
  if (perWeek >= 10) return HEAT_HEX[3];
  if (perWeek >= 4) return HEAT_HEX[2];
  if (perWeek > 0) return HEAT_HEX[1];
  return HEAT_HEX[0];
}

function bodyImages(bodyEl, colorFor) {
  return [...bodyEl.querySelectorAll('svg')].map((svg) => {
    const c = svg.cloneNode(true);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    c.setAttribute('width', '240');
    c.setAttribute('height', String(Math.round((240 * 362) / 120)));
    c.querySelector('.body-base')?.setAttribute('fill', '#2b2f37');
    for (const g of c.querySelectorAll('.muscle')) {
      g.setAttribute('fill', colorFor(g.dataset.muscle));
      g.setAttribute('stroke', '#15171c');
      g.setAttribute('stroke-width', '1');
      g.removeAttribute('style');
    }
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(c))}`;
    return new Promise((res) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => res(null); img.src = url; });
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

async function drawShareCard(canvas, { data, prs, days, bodyEl }) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const now = new Date();
  const from = new Date(+now - days * DAY);
  const ws = M.inRange(data.workouts, from, new Date(+now + 1));
  let volume = 0, sets = 0, minutes = 0;
  for (const w of ws) {
    const v = M.workoutVolume(w);
    volume += v.volume; sets += v.sets;
    minutes += M.durationMin(w) || 0;
  }
  const periodPrs = prs.filter((p) => p.t >= +from);
  const totals = M.muscleTotals(data.workouts, data.templates, from, new Date(+now + 1));
  const weeks = days / 7;
  const status = I.exerciseStatus(data.workouts, data.templates, now);
  const climbing = status.filter((e) => e.status === 'progressing').sort((a, b) => b.slope - a.slope).slice(0, 3);
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Arial, sans-serif';

  // Background
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#151821');
  g.addColorStop(1, '#0d0f14');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(91,141,239,.12)';
  ctx.beginPath(); ctx.arc(W - 120, 140, 320, 0, Math.PI * 2); ctx.fill();

  // Header
  ctx.fillStyle = '#8fa8e8';
  ctx.font = `600 34px ${font}`;
  ctx.fillText(days <= 31 ? 'MY LAST 30 DAYS' : 'MY LAST 12 MONTHS', 72, 110);
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 76px ${font}`;
  ctx.fillText(`${ws.length} workouts`, 72, 196);

  // Stat tiles
  const tiles = [
    ['Volume', M.fmtKg(volume)],
    ['Sets', sets.toLocaleString('en-US')],
    ['Hours', String(Math.round(minutes / 60))],
    ['Records', String(periodPrs.length)],
  ];
  const tw = (W - 72 * 2 - 24 * 3) / 4;
  tiles.forEach(([label, val], i) => {
    const x = 72 + i * (tw + 24), y = 240;
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    roundRect(ctx, x, y, tw, 150, 24); ctx.fill();
    ctx.fillStyle = '#9aa3b2'; ctx.font = `500 26px ${font}`;
    ctx.fillText(label, x + 24, y + 48);
    ctx.fillStyle = '#ffffff'; ctx.font = `700 46px ${font}`;
    ctx.fillText(fit(ctx, val, tw - 40), x + 24, y + 112);
  });

  // Body heat map
  const imgs = await Promise.all(bodyImages(bodyEl, (m) => heatHex((totals[m]?.sets || 0) / weeks)));
  const bx = 72, by = 440;
  ctx.fillStyle = 'rgba(255,255,255,.04)';
  roundRect(ctx, bx, by, 500, 820, 28); ctx.fill();
  ctx.fillStyle = '#9aa3b2'; ctx.font = `500 26px ${font}`;
  ctx.fillText('Sets per week by muscle', bx + 28, by + 52);
  imgs.forEach((img, i) => { if (img) ctx.drawImage(img, bx + 18 + i * 236, by + 80, 228, 688); });
  const legend = [['1–3', HEAT_HEX[1]], ['4–9', HEAT_HEX[2]], ['10–15', HEAT_HEX[3]], ['16+', HEAT_HEX[4]]];
  legend.forEach(([l, c], i) => {
    const x = bx + 40 + i * 112, y = by + 790;
    ctx.fillStyle = c; roundRect(ctx, x, y - 18, 22, 22, 5); ctx.fill();
    ctx.fillStyle = '#9aa3b2'; ctx.font = `500 22px ${font}`; ctx.fillText(l, x + 30, y);
  });

  // Right column: records and climbing lifts
  const rx = 600, rw = W - rx - 72;
  let y = by;
  ctx.fillStyle = 'rgba(255,255,255,.04)';
  roundRect(ctx, rx, y, rw, 820, 28); ctx.fill();
  ctx.fillStyle = '#9aa3b2'; ctx.font = `500 26px ${font}`;
  ctx.fillText('Latest records', rx + 28, y + 52);
  y += 100;
  const U = M.getUnit();
  const latest = periodPrs.slice(0, 4);
  if (!latest.length) { ctx.fillStyle = '#6b7383'; ctx.font = `500 26px ${font}`; ctx.fillText('No new records yet', rx + 28, y); y += 60; }
  for (const p of latest) {
    ctx.fillStyle = '#fbbf24'; ctx.font = `700 26px ${font}`; ctx.fillText('PR', rx + 28, y);
    ctx.fillStyle = '#ffffff'; ctx.font = `600 28px ${font}`;
    ctx.fillText(fit(ctx, p.title, rw - 110), rx + 80, y);
    ctx.fillStyle = '#9aa3b2'; ctx.font = `500 24px ${font}`;
    ctx.fillText(`${M.fmtW(p.set.kg)} × ${p.set.reps}`, rx + 80, y + 34);
    y += 92;
  }
  y = Math.max(y, by + 470);
  ctx.fillStyle = '#9aa3b2'; ctx.font = `500 26px ${font}`;
  ctx.fillText('Still climbing', rx + 28, y);
  y += 50;
  if (!climbing.length) { ctx.fillStyle = '#6b7383'; ctx.font = `500 26px ${font}`; ctx.fillText('Keep logging to see trends', rx + 28, y); }
  for (const e of climbing) {
    ctx.fillStyle = '#4ade80'; ctx.font = `700 26px ${font}`;
    ctx.fillText(`+${e.slope.toFixed(1)}%/wk`, rx + 28, y);
    ctx.fillStyle = '#ffffff'; ctx.font = `600 26px ${font}`;
    ctx.fillText(fit(ctx, e.title, rw - 210), rx + 180, y);
    y += 58;
  }
  void U;

  // Footer
  ctx.fillStyle = '#6b7383'; ctx.font = `500 24px ${font}`;
  ctx.fillText('Logged with Hevy · Hevy Contest Dashboard', 72, H - 50);
}

export { drawShareCard };
