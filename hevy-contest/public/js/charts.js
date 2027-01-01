// Tiny dependency-free SVG charts.

function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Bars (left axis) + line (right axis) over shared categorical x.
 * opts: { labels, bars, line, barName, lineName, barFmt, lineFmt, axisFmt, height, compact }
 */
function comboChart(el, opts) {
  const { labels, bars, line = [], barName, lineName, barFmt, lineFmt, axisFmt = String, height = 220, compact = false } = opts;
  const W = Math.max(240, Math.round(el.clientWidth || 300));
  const H = height;
  const pad = { l: compact ? 34 : 42, r: compact ? 32 : 40, t: 10, b: compact ? 18 : 24 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const n = labels.length;
  const step = pw / Math.max(1, n);

  const bMax = niceMax(Math.max(0, ...bars));
  const lv = line.filter((v) => v != null);
  const hasLine = lv.length > 0;
  let lMin = hasLine ? Math.min(...lv) : 0;
  let lMax = hasLine ? Math.max(...lv) : 1;
  const spread = Math.max(lMax - lMin, lMax * 0.1, 1);
  lMin = Math.max(0, Math.floor((lMin - spread * 0.25) / 5) * 5);
  lMax = Math.ceil((lMax + spread * 0.15) / 5) * 5;

  const xC = (i) => pad.l + step * (i + 0.5);
  const yB = (v) => pad.t + ph - (v / bMax) * ph;
  const yL = (v) => pad.t + ph - ((v - lMin) / (lMax - lMin || 1)) * ph;

  const ticks = 4;
  let grid = '';
  for (let i = 0; i <= ticks; i++) {
    const y = pad.t + (ph * i) / ticks;
    grid += `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>`;
    grid += `<text class="axis" x="${pad.l - 6}" y="${y + 3.5}" text-anchor="end">${esc(axisFmt(bMax * (1 - i / ticks)))}</text>`;
    if (hasLine) {
      const lvT = lMax - ((lMax - lMin) * i) / ticks;
      grid += `<text class="axis axis-line" x="${W - pad.r + 6}" y="${y + 3.5}">${Math.round(lvT)}</text>`;
    }
  }

  const bw = Math.max(2, Math.min(28, step * 0.62));
  let barsSvg = '';
  bars.forEach((v, i) => {
    if (!(v > 0)) return;
    const y = yB(v);
    barsSvg += `<rect class="bar" data-i="${i}" x="${xC(i) - bw / 2}" y="${y}" width="${bw}" height="${pad.t + ph - y}" rx="${Math.min(4, bw / 3)}"/>`;
  });

  let lineSvg = '';
  if (hasLine) {
    const pts = line.map((v, i) => (v == null ? null : [xC(i), yL(v)])).filter(Boolean);
    lineSvg = `<path class="line" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('')}"/>`;
    lineSvg += pts.map((p) => `<circle class="dot" cx="${p[0]}" cy="${p[1]}" r="${compact ? 2.5 : 3.2}"/>`).join('');
  }

  const every = Math.max(1, Math.ceil(n / (compact ? 4 : Math.max(4, Math.floor(pw / 64)))));
  let xl = '';
  labels.forEach((lb, i) => {
    if ((n - 1 - i) % every) return; // anchor labels on the most recent bucket
    xl += `<text class="axis" x="${xC(i)}" y="${H - 6}" text-anchor="middle">${esc(lb)}</text>`;
  });

  let hits = '';
  for (let i = 0; i < n; i++) hits += `<rect class="hit" data-i="${i}" x="${pad.l + step * i}" y="${pad.t}" width="${step}" height="${ph}"/>`;

  el.innerHTML = `
    <svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" dir="ltr">
      ${grid}${barsSvg}${lineSvg}
      <line class="cursor" x1="0" x2="0" y1="${pad.t}" y2="${pad.t + ph}" visibility="hidden"/>
      ${xl}${hits}
    </svg>
    <div class="chart-tip" hidden></div>`;

  const svg = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  const cursor = el.querySelector('.cursor');
  const show = (i) => {
    cursor.setAttribute('x1', xC(i));
    cursor.setAttribute('x2', xC(i));
    cursor.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${esc(labels[i])}</b>
      <div><i class="sw sw-bar"></i>${esc(barName)}: ${esc(barFmt(bars[i] || 0))}</div>
      ${hasLine ? `<div><i class="sw sw-line"></i>${esc(lineName)}: ${line[i] != null ? esc(lineFmt(line[i])) : '—'}</div>` : ''}`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    let left = xC(i) + 10;
    if (left + tw > W) left = xC(i) - tw - 10;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${pad.t}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cursor.setAttribute('visibility', 'hidden');
  };
  svg.addEventListener('pointermove', (e) => {
    const i = e.target?.dataset?.i;
    if (i != null) show(+i);
  });
  svg.addEventListener('pointerleave', hide);
}

function sparkline(points, w = 90, h = 24) {
  if (points.length < 2) return `<svg class="spark" width="${w}" height="${h}"></svg>`;
  const t0 = points[0].t, t1 = points.at(-1).t;
  let lo = Math.min(...points.map((p) => p.v)), hi = Math.max(...points.map((p) => p.v));
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (t) => 2 + ((t - t0) / (t1 - t0 || 1)) * (w - 4);
  const y = (v) => h - 3 - ((v - lo) / (hi - lo)) * (h - 6);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
  const last = points.at(-1);
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" dir="ltr"><path d="${d}"/><circle cx="${x(last.t)}" cy="${y(last.v)}" r="2.2"/></svg>`;
}

/**
 * Single-axis daily chart: daily values as bars (kind 'bar') or dots (kind 'line'),
 * plus a smoothed line (e.g. 7-day average) on the same scale.
 * opts: { labels, values, avg, kind, name, avgName, fmt, axisFmt, height, extra(i) -> html }
 */
function dailyChart(el, opts) {
  const { labels, values, avg = [], kind = 'bar', name, avgName, fmt, axisFmt = String, height = 220, extra } = opts;
  const W = Math.max(240, Math.round(el.clientWidth || 300));
  const H = height;
  const pad = { l: 42, r: 12, t: 10, b: 24 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const n = labels.length;
  const step = pw / Math.max(1, n);

  const all = [...values, ...avg].filter((v) => v != null && isFinite(v));
  let lo = 0, hi = niceMax(Math.max(1, ...all));
  if (kind === 'line' && all.length) {
    const mn = Math.min(...all), mx = Math.max(...all);
    const sp = Math.max(mx - mn, mx * 0.08, 1);
    const unit = sp > 40 ? 10 : sp > 8 ? 2 : 1;
    lo = Math.max(0, Math.floor((mn - sp * 0.2) / unit) * unit);
    hi = Math.ceil((mx + sp * 0.15) / unit) * unit;
  }
  const xC = (i) => pad.l + step * (i + 0.5);
  const y = (v) => pad.t + ph - ((v - lo) / (hi - lo || 1)) * ph;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const yy = pad.t + (ph * i) / 4;
    grid += `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}"/>`;
    grid += `<text class="axis" x="${pad.l - 6}" y="${yy + 3.5}" text-anchor="end">${esc(axisFmt(hi - ((hi - lo) * i) / 4))}</text>`;
  }

  let marks = '';
  if (kind === 'bar') {
    const bw = Math.max(1.5, Math.min(18, step * 0.7));
    values.forEach((v, i) => {
      if (!(v > 0)) return;
      marks += `<rect class="bar" x="${xC(i) - bw / 2}" y="${y(v)}" width="${bw}" height="${pad.t + ph - y(v)}" rx="${Math.min(3, bw / 3)}"/>`;
    });
  } else {
    const r = n > 120 ? 1.6 : 2.6;
    values.forEach((v, i) => {
      if (v == null) return;
      marks += `<circle class="pt" cx="${xC(i)}" cy="${y(v)}" r="${r}"/>`;
    });
  }
  const pts = avg.map((v, i) => (v == null ? null : [xC(i), y(v)]));
  let d = '', pen = false;
  for (const p of pts) {
    if (!p) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    pen = true;
  }
  const avgSvg = d ? `<path class="line" d="${d}"/>` : '';

  const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(pw / 64))));
  let xl = '';
  labels.forEach((lb, i) => {
    if ((n - 1 - i) % every) return;
    xl += `<text class="axis" x="${xC(i)}" y="${H - 6}" text-anchor="middle">${esc(lb)}</text>`;
  });
  let hits = '';
  for (let i = 0; i < n; i++) hits += `<rect class="hit" data-i="${i}" x="${pad.l + step * i}" y="${pad.t}" width="${step}" height="${ph}"/>`;

  el.innerHTML = `
    <svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${grid}${marks}${avgSvg}
      <line class="cursor" x1="0" x2="0" y1="${pad.t}" y2="${pad.t + ph}" visibility="hidden"/>
      ${xl}${hits}
    </svg>
    <div class="chart-tip" hidden></div>`;

  const svg = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  const cursor = el.querySelector('.cursor');
  svg.addEventListener('pointermove', (e) => {
    const i = e.target?.dataset?.i;
    if (i == null) return;
    const k = +i;
    cursor.setAttribute('x1', xC(k));
    cursor.setAttribute('x2', xC(k));
    cursor.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${esc(labels[k])}</b>
      <div><i class="sw ${kind === 'bar' ? 'sw-bar' : 'sw-pt'}"></i>${esc(name)}: ${values[k] != null ? esc(fmt(values[k])) : '—'}</div>
      ${avg[k] != null ? `<div><i class="sw sw-line"></i>${esc(avgName)}: ${esc(fmt(avg[k]))}</div>` : ''}
      ${extra ? extra(k) : ''}`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    let left = xC(k) + 10;
    if (left + tw > W) left = xC(k) - tw - 10;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${pad.t}px`;
  });
  svg.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cursor.setAttribute('visibility', 'hidden');
  });
}

export { comboChart, sparkline, dailyChart };
