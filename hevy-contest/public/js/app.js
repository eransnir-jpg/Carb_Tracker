import * as M from './model.js';
import * as I from './insights.js';
import { comboChart, dailyChart, sparkline } from './charts.js';
import * as H from './health.js';
import { renderBodyMap, paintBodyMap } from './bodymap.js';
import { renderCalendar, monthTitle, dayKey as calDayKey } from './calendar.js';
import {
  loadSettings, saveSettings, loadCache, clearCache, isConfigured, sync, HevyError,
  getSession, loadSession, startSignIn, finishSignIn, signOut,
} from './api.js';
import { demoData } from './demo.js';
import { drawShareCard } from './share.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let lastPointer = matchMedia('(hover: none)').matches ? 'touch' : 'mouse';
addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
const isTouch = () => lastPointer !== 'mouse';
const DAY = 86400000;

const ROUTINE_COLORS = ['#3b82f6', '#f97316', '#10b981', '#a855f7', '#e11d48', '#ca8a04', '#0891b2', '#db2777', '#65a30d', '#7c3aed'];
const FREE_COLOR = '#8b93a1';
const HEAT = [
  { min: 0.01, label: '1–3', v: '--heat-1' },
  { min: 4, label: '4–9', v: '--heat-2' },
  { min: 10, label: '10–15', v: '--heat-3' },
  { min: 16, label: '16+', v: '--heat-4' },
];
const FRESH = [
  { max: 100, label: 'Fresh', v: '--fresh-4' },
  { max: 84, label: 'Mostly', v: '--fresh-3' },
  { max: 69, label: 'Recovering', v: '--fresh-2' },
  { max: 49, label: 'Tired', v: '--fresh-1' },
];
const UI_KEY = 'hcd:ui:v1';

const state = {
  settings: loadSettings(),
  data: null,
  ui: Object.assign(
    { bodyDays: 30, bodyMode: 'sets', range: '6m', sel: { kind: 'group', id: 'chest' }, healthMetric: 'hrv', healthDays: 90, setsWeeks: 4, checkFilter: 'attention', shareDays: 30 },
    (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })(),
  ),
  calMonth: M.startOfMonth(new Date()),
  syncing: false,
  epoch: 0, // bumped when the user disconnects or clears data, so a running sync is dropped
  health: null,
  prs: [],
  status: [],
};
const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(state.ui)); } catch {} };
const target = () => ({ low: state.settings.setLow, high: state.settings.setHigh });

function applyPrefs() {
  M.setUnit(state.settings.unit);
  M.setWeekStart(+state.settings.weekStart);
}

// ---------- Helpers ----------
function routineStyle(w) {
  const r = M.routineOf(w, state.data.routines);
  if (!r) return { key: '__free', name: w.title || 'Workout', color: FREE_COLOR };
  const i = state.data.routines.indexOf(r);
  return { key: r.id, name: r.title, color: ROUTINE_COLORS[i % ROUTINE_COLORS.length] };
}

function heatColor(setsPerWeek) {
  let c = null;
  for (const h of HEAT) if (setsPerWeek >= h.min) c = `var(${h.v})`;
  return c;
}
function freshColor(f) {
  let c = `var(${FRESH[0].v})`;
  for (const h of FRESH) if (f <= h.max) c = `var(${h.v})`;
  return c;
}

const selMuscles = (sel) => (sel.kind === 'group' ? M.GROUPS.find((g) => g.id === sel.id)?.muscles || [] : [sel.id]);
const selName = (sel) => (sel.kind === 'group' ? M.GROUPS.find((g) => g.id === sel.id)?.name : M.MUSCLES[sel.id]);

function relDays(t) {
  if (t == null) return 'never';
  const d = M.daysAgo(t);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d} days ago`;
}
const shortDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function pct(v) {
  if (v == null || !isFinite(v)) return '';
  const p = Math.round(v * 100);
  return `<span class="pct ${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '+' : ''}${p}%</span>`;
}

function setBanner(html, kind = 'info') {
  const b = $('#banner');
  if (!html) { b.hidden = true; return; }
  b.className = `banner ${kind === 'error' ? 'error' : ''}`;
  b.innerHTML = html;
  b.hidden = false;
}

function setStatus() {
  const d = state.data;
  if (!d) return;
  const src = d.source === 'demo' ? 'Demo data' : d.user?.name ? `Hevy · ${d.user.name}` : 'Hevy';
  const when = d.lastSync ? new Date(d.lastSync).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  $('#status').textContent = `${src} · ${d.workouts.length} workouts · updated ${when}`;
  $('#hero').hidden = d.source !== 'demo';
}

const ICONS = {
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  flat: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 6h3a3 3 0 0 1-3 4M7 6H4a3 3 0 0 0 3 4"/>',
  up: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  scale: '<path d="M12 3v18M5 7h14M5 7l-3 7a4 4 0 0 0 6 0L5 7zM19 7l-3 7a4 4 0 0 0 6 0l-3-7"/>',
};

// ---------- Headlines ----------
function renderHeadlines() {
  const list = I.headlines({ workouts: state.data.workouts, templates: state.data.templates, target: target() });
  $('#headlines').innerHTML = list.slice(0, 4).map((h) => `
    <div class="headline ${h.tone}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[h.icon] || ''}</svg>
      <span>${esc(h.text)}</span>
    </div>`).join('');
  $('#headlines').hidden = !list.length;
}

// ---------- KPIs ----------
function renderKpis() {
  const ws = state.data.workouts;
  const now = new Date();
  const goal = state.settings.weeklyTarget;
  const thisWeek = M.inRange(ws, M.startOfWeek(now), new Date(+now + 1)).length;
  const last30 = M.inRange(ws, new Date(+now - 30 * DAY), new Date(+now + 1));
  const prev30 = M.inRange(ws, new Date(+now - 60 * DAY), new Date(+now - 30 * DAY));
  const vol30 = last30.reduce((s, w) => s + M.workoutVolume(w).volume, 0);
  const volPrev = prev30.reduce((s, w) => s + M.workoutVolume(w).volume, 0);
  const streak = M.weeklyStreak(ws, goal, now);
  const prs30 = state.prs.filter((p) => +now - p.t < 30 * DAY).length;
  const volChange = volPrev > 0 ? (vol30 - volPrev) / volPrev : null;

  $('#kpis').innerHTML = `
    <div class="kpi">
      <div class="k-label">This week</div>
      <div class="k-val">${thisWeek}<small> / ${goal} workouts</small></div>
      <div class="meter"><i style="width:${Math.min(100, (thisWeek / goal) * 100)}%"></i></div>
    </div>
    <div class="kpi">
      <div class="k-label">Weeks on goal in a row</div>
      <div class="k-val">${streak}<small> ${streak === 1 ? 'week' : 'weeks'}</small></div>
      <div class="k-foot">A week counts at ${goal}+ workouts</div>
    </div>
    <div class="kpi">
      <div class="k-label">Volume, last 30 days</div>
      <div class="k-val">${M.fmtKg(vol30)}</div>
      <div class="k-foot">${volChange != null ? `${pct(volChange)} vs the 30 days before` : `${last30.length} workouts`}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Records, last 30 days</div>
      <div class="k-val">${prs30}<small> ${prs30 === 1 ? 'PR' : 'PRs'}</small></div>
      <div class="k-foot">${state.prs[0] ? `Latest: ${esc(state.prs[0].title)}` : 'Log a few sessions to start'}</div>
    </div>`;
}

// ---------- Body map ----------
let bodyTotals = {};
let lastHit = {};
let fresh = {};

function renderBody() {
  const days = state.ui.bodyDays;
  const now = new Date();
  const from = M.startOfDay(now); from.setDate(from.getDate() - days + 1);
  bodyTotals = M.muscleTotals(state.data.workouts, state.data.templates, from, new Date(+now + 1));
  lastHit = M.lastTrained(state.data.workouts, state.data.templates);
  fresh = I.freshness(state.data.workouts, state.data.templates, now);
  const weeks = days / 7;
  const mode = state.ui.bodyMode;
  for (const b of $('#body-mode').children) b.classList.toggle('on', b.dataset.m === mode);
  for (const b of $('#body-period').children) b.classList.toggle('on', +b.dataset.v === days);
  $('#body-period').hidden = mode !== 'sets';
  if (mode === 'fresh') {
    paintBodyMap($('#bodymap'), (m) => freshColor(fresh[m] ?? 100));
    $('#heat-legend').innerHTML = `<span>Estimated recovery:</span>` +
      [...FRESH].reverse().map((h) => `<span><i style="background:var(${h.v})"></i>${h.label}</span>`).join('');
  } else {
    paintBodyMap($('#bodymap'), (m) => heatColor((bodyTotals[m]?.sets || 0) / weeks));
    $('#heat-legend').innerHTML =
      `<span>Sets per week:</span><span><i style="background:var(--muscle-empty)"></i>0</span>` +
      HEAT.map((h) => `<span><i style="background:var(${h.v})"></i>${h.label}</span>`).join('');
  }
}

// ---------- Popover ----------
const pop = $('#popover');
let popFor = null;

function placePopover(x, y) {
  pop.classList.toggle('sheet', isTouch());
  if (isTouch()) return;
  const r = pop.getBoundingClientRect();
  let left = x + 16, top = y + 12;
  if (left + r.width > innerWidth - 8) left = x - r.width - 16;
  if (top + r.height > innerHeight - 8) top = innerHeight - r.height - 8;
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.top = `${Math.max(8, top)}px`;
}

function showMusclePopover(muscle, x, y) {
  if (popFor === muscle && !pop.hidden) { placePopover(x, y); return; }
  popFor = muscle;
  const weeks = state.ui.bodyDays / 7;
  const tot = bodyTotals[muscle] || { sets: 0, volume: 0 };
  const bks = M.buckets(state.ui.range, state.data.workouts);
  const s = M.muscleSeries(state.data.workouts, state.data.templates, [muscle], bks);
  const spw = tot.sets / weeks;
  const zone = I.ZONES[I.zoneOf(spw, target())];
  pop.innerHTML = `
    <div class="p-head">
      <span class="p-title">${esc(M.MUSCLES[muscle])}</span>
      <span class="p-meta">trained ${relDays(lastHit[muscle])}</span>
    </div>
    <div class="p-stats">
      <span><b>${spw.toFixed(1)}</b> sets/wk <em class="zone ${zone.tone}">${zone.label}</em></span>
      <span><b>${fresh[muscle] ?? 100}%</b> recovered</span>
    </div>
    <div class="chart-wrap" id="pop-chart"></div>
    <div class="p-foot"><i class="sw sw-bar"></i> ${M.RANGES[state.ui.range].unit === 'week' ? 'Weekly' : 'Monthly'} volume · ${M.RANGES[state.ui.range].label}</div>
    <div class="p-foot"><i class="sw sw-line"></i> Estimated 1RM: ${s.top ? esc(s.top.title) : '—'}</div>
    <div class="p-actions">
      <button class="btn primary" type="button" data-act="open">Open full chart</button>
      <button class="btn" type="button" data-act="close">Close</button>
    </div>`;
  pop.hidden = false;
  comboChart($('#pop-chart'), {
    labels: bks.map((b) => b.label), bars: s.volume, line: s.line.map((v) => (v == null ? v : M.toDisp(v))), height: 140, compact: true,
    barName: 'Volume', lineName: '1RM', barFmt: M.fmtKg, lineFmt: (v) => `${Math.round(v)} ${M.getUnit()}`, axisFmt: M.fmtAxis,
  });
  placePopover(x, y);
}

function showTextPopover(html, x, y) {
  popFor = null;
  pop.innerHTML = `${html}<div class="p-actions"><button class="btn" type="button" data-act="close">Close</button></div>`;
  pop.hidden = false;
  placePopover(x, y);
}

function hidePopover() {
  pop.hidden = true;
  popFor = null;
  $('#bodymap').classList.remove('hovering');
  for (const g of document.querySelectorAll('.muscle.active')) g.classList.remove('active');
}

function highlight(muscle) {
  const bm = $('#bodymap');
  bm.classList.add('hovering');
  for (const g of bm.querySelectorAll('.muscle')) g.classList.toggle('active', g.dataset.muscle === muscle);
}

function selectMuscle(muscle) {
  state.ui.sel = { kind: 'muscle', id: muscle };
  saveUi();
  renderProgress();
  $('#card-progress').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function wireBodyMap() {
  const bm = $('#bodymap');
  bm.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const g = e.target.closest('.muscle');
    if (!g) { hidePopover(); return; }
    highlight(g.dataset.muscle);
    showMusclePopover(g.dataset.muscle, e.clientX, e.clientY);
  });
  bm.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hidePopover(); });
  bm.addEventListener('click', (e) => {
    const g = e.target.closest('.muscle');
    if (!g) return;
    if (isTouch()) { highlight(g.dataset.muscle); showMusclePopover(g.dataset.muscle, 0, 0); }
    else { hidePopover(); selectMuscle(g.dataset.muscle); }
  });
  bm.addEventListener('keydown', (e) => {
    const g = e.target.closest('.muscle');
    if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectMuscle(g.dataset.muscle); }
  });
  bm.addEventListener('focusin', (e) => {
    const g = e.target.closest('.muscle');
    if (!g || isTouch()) return;
    const r = g.getBoundingClientRect();
    highlight(g.dataset.muscle);
    showMusclePopover(g.dataset.muscle, r.right, r.top);
  });
  bm.addEventListener('focusout', () => { if (!isTouch()) hidePopover(); });

  pop.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'open' && popFor) { const m = popFor; hidePopover(); selectMuscle(m); }
    if (act === 'close') hidePopover();
  });
  document.addEventListener('click', (e) => {
    if (!isTouch() || pop.hidden) return;
    if (!e.target.closest('#popover, .muscle, .cal-cell.has')) hidePopover();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePopover(); });

  $('#body-mode').addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (!m) return;
    state.ui.bodyMode = m; saveUi(); renderBody();
  });
  $('#body-period').addEventListener('click', (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (!v) return;
    state.ui.bodyDays = +v; saveUi(); renderBody();
  });
}

// ---------- Calendar ----------
function renderCal() {
  $('#cal-title').textContent = monthTitle(state.calMonth);
  const prDays = new Set(state.prs.map((p) => calDayKey(new Date(p.t))));
  renderCalendar($('#calendar'), { month: state.calMonth, workouts: state.data.workouts, styleOf: routineStyle, prDays });
}

function wireCalendar() {
  const shift = (n) => {
    const m = new Date(state.calMonth);
    m.setMonth(m.getMonth() + n);
    state.calMonth = m;
    renderCal();
  };
  $('#cal-prev').onclick = () => shift(-1);
  $('#cal-next').onclick = () => shift(1);
  $('#cal-today').onclick = () => { state.calMonth = M.startOfMonth(new Date()); renderCal(); };

  const cal = $('#calendar');
  const tipHtml = (cell) => cell.dataset.tip.split('\n').map((l) => `<div class="p-meta" style="color:var(--ink);font-size:13px">${esc(l)}</div>`).join('');
  cal.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const c = e.target.closest('.cal-cell.has');
    if (!c) { if (!popFor) pop.hidden = true; return; }
    showTextPopover(tipHtml(c), e.clientX, e.clientY);
  });
  cal.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') pop.hidden = true; });
  cal.addEventListener('click', (e) => {
    const c = e.target.closest('.cal-cell.has');
    if (c && isTouch()) showTextPopover(tipHtml(c), 0, 0);
  });
  let x0 = null;
  cal.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  cal.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 60) shift(dx < 0 ? 1 : -1);
  });
}

// ---------- Weekly sets per muscle ----------
function renderSets() {
  const weeks = state.ui.setsWeeks;
  for (const b of $('#sets-weeks').children) b.classList.toggle('on', +b.dataset.w === weeks);
  const tg = target();
  const list = I.weeklySets(state.data.workouts, state.data.templates, weeks).sort((a, b) => b.sets - a.sets);
  const max = Math.max(tg.high * 1.25, ...list.map((m) => m.sets));
  const x = (v) => `${Math.min(100, (v / max) * 100).toFixed(2)}%`;
  $('#sets-sub').textContent = `Average per week over the last ${weeks} weeks · target ${tg.low}–${tg.high}`;
  $('#sets-chart').innerHTML = list.map((m) => {
    const z = I.zoneOf(m.sets, tg);
    return `
      <button type="button" class="sets-row" data-muscle="${m.muscle}" title="Open ${esc(m.name)} progress">
        <span class="sets-name">${esc(m.name)}</span>
        <span class="sets-track">
          <i class="band" style="left:${x(tg.low)};width:calc(${x(tg.high)} - ${x(tg.low)})"></i>
          <i class="fill ${I.ZONES[z].tone}" style="width:${x(m.sets)}"></i>
        </span>
        <span class="sets-val">${m.sets.toFixed(1)}</span>
        <span class="sets-spark">${miniBars(m.weeks)}</span>
      </button>`;
  }).join('');
  $('#zone-legend').innerHTML = ['low', 'maintain', 'grow', 'high']
    .map((z) => `<span><i class="fill ${I.ZONES[z].tone}"></i>${I.ZONES[z].label}</span>`).join('') +
    `<span><i class="band"></i>Target range</span>`;
}

function miniBars(vals) {
  const mx = Math.max(1, ...vals);
  const w = 6, gap = 2, h = 18;
  return `<svg width="${vals.length * (w + gap)}" height="${h}" aria-hidden="true">${vals.map((v, i) => `<rect x="${i * (w + gap)}" y="${h - Math.max(1, (v / mx) * h)}" width="${w}" height="${Math.max(1, (v / mx) * h)}" rx="1.5"/>`).join('')}</svg>`;
}

function wireSets() {
  $('#sets-weeks').addEventListener('click', (e) => {
    const w = e.target.closest('[data-w]')?.dataset.w;
    if (!w) return;
    state.ui.setsWeeks = +w; saveUi(); renderSets();
  });
  $('#sets-chart').addEventListener('click', (e) => {
    const m = e.target.closest('[data-muscle]')?.dataset.muscle;
    if (m) selectMuscle(m);
  });
}

// ---------- Lift check-up ----------
const STATUS = {
  progressing: { label: 'Climbing', tone: 'good' },
  holding: { label: 'Holding', tone: 'mid' },
  stalled: { label: 'Stuck', tone: 'warn' },
  declining: { label: 'Slipping', tone: 'hot' },
};

function renderCheck() {
  const f = state.ui.checkFilter;
  for (const b of $('#check-filter').children) b.classList.toggle('on', b.dataset.f === f);
  const list = state.status.filter((e) => f === 'all' || e.status === 'stalled' || e.status === 'declining');
  if (!state.status.length) {
    $('#check-list').innerHTML = '<p class="muted">Log at least 6 sessions of a lift, 5 of them in the last 12 weeks, to get a check-up.</p>';
    return;
  }
  if (!list.length) {
    $('#check-list').innerHTML = '<p class="muted ok-msg">No stuck lifts right now. Everything you train regularly is climbing or holding.</p>';
    return;
  }
  $('#check-list').innerHTML = list.slice(0, f === 'all' ? 40 : 6).map((e) => {
    const s = STATUS[e.status];
    return `
      <article class="check ${s.tone}">
        <header>
          <span class="check-title">${esc(e.title)}</span>
          <span class="badge ${s.tone}">${s.label}</span>
        </header>
        <div class="check-body">
          <div class="check-spark">${sparkline(e.recent.map((p) => ({ t: p.t, v: M.toDisp(p.v) })), 120, 34)}</div>
          <ul class="why">${e.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        </div>
        <p class="tip"><b>Try:</b> ${esc(e.suggestion)}</p>
      </article>`;
  }).join('');
}

function wireCheck() {
  $('#check-filter').addEventListener('click', (e) => {
    const f = e.target.closest('[data-f]')?.dataset.f;
    if (!f) return;
    state.ui.checkFilter = f; saveUi(); renderCheck();
  });
}

// ---------- Progress ----------
function renderProgressControls() {
  const sel = state.ui.sel;
  $('#group-chips').innerHTML = M.GROUPS.map(
    (g) => `<button type="button" class="chip ${sel.kind === 'group' && sel.id === g.id ? 'on' : ''}" data-g="${g.id}">${g.name}</button>`,
  ).join('');
  $('#muscle-select').innerHTML =
    `<option value="">A single muscle…</option>` +
    Object.entries(M.MUSCLES).map(([k, v]) => `<option value="${k}" ${sel.kind === 'muscle' && sel.id === k ? 'selected' : ''}>${v}</option>`).join('');
  $('#prog-range').innerHTML = Object.entries(M.RANGES)
    .map(([k, r]) => `<button type="button" data-r="${k}" class="${state.ui.range === k ? 'on' : ''}">${r.label}</button>`)
    .join('');
}

function renderProgress() {
  renderProgressControls();
  const { workouts, templates } = state.data;
  const sel = state.ui.sel;
  const muscles = selMuscles(sel);
  const bks = M.buckets(state.ui.range, workouts);
  const s = M.muscleSeries(workouts, templates, muscles, bks);
  $('#prog-title').textContent = `Progress · ${selName(sel)}`;
  const U = M.getUnit();

  const totalVol = s.volume.reduce((a, b) => a + b, 0);
  const totalSets = s.sets.reduce((a, b) => a + b, 0);
  const weeks = Math.max(1, (bks.at(-1).end - bks[0].start) / (7 * DAY));
  const third = Math.max(1, Math.floor(bks.length / 3));
  const head = s.volume.slice(0, third).reduce((a, b) => a + b, 0);
  const tail = s.volume.slice(-third).reduce((a, b) => a + b, 0);
  const volTrend = head > 0 ? (tail - head) / head : null;
  const last = Math.max(0, ...muscles.map((m) => lastHit[m] || 0)) || null;

  $('#prog-stats').innerHTML = `
    <div class="stat"><div class="s-label">Total volume</div><div class="s-val">${M.fmtKg(totalVol)}</div><div class="s-foot">Trend ${pct(volTrend) || '—'}</div></div>
    <div class="stat"><div class="s-label">Sets per week</div><div class="s-val">${(totalSets / weeks).toFixed(1)}</div><div class="s-foot">${Math.round(totalSets)} sets in range</div></div>
    <div class="stat"><div class="s-label">Best estimated 1RM</div><div class="s-val">${s.top ? `${Math.round(M.toDisp(s.top.best))} ${U}` : '—'}</div><div class="s-foot">${s.top ? esc(s.top.title) : 'No weighted exercise'}</div></div>
    <div class="stat"><div class="s-label">1RM change</div><div class="s-val">${s.top ? pct(s.top.change) || '—' : '—'}</div><div class="s-foot">Last trained ${relDays(last)}</div></div>`;
  $('#line-legend').innerHTML = `<i class="sw sw-line"></i>Estimated 1RM${s.top ? ` · ${esc(s.top.title)}` : ''}`;

  comboChart($('#prog-chart'), {
    labels: bks.map((b) => b.label), bars: s.volume, line: s.line.map((v) => (v == null ? v : M.toDisp(v))), height: 240,
    barName: 'Volume', lineName: 'Estimated 1RM', barFmt: M.fmtKg, lineFmt: (v) => `${Math.round(v)} ${U}`, axisFmt: M.fmtAxis,
  });

  const stById = new Map(state.status.map((e) => [e.templateId, e]));
  const rows = s.exercises.slice(0, 12).map((e) => {
    const st = stById.get(e.templateId);
    const badge = st ? `<span class="badge ${STATUS[st.status].tone}">${STATUS[st.status].label}</span>` : '<span class="muted">—</span>';
    return `
    <div class="ex-row">
      <span class="ex-name" title="${esc(e.title)}">${esc(e.title)}</span>
      <span>${badge}</span>
      <span class="num c-sessions">${e.sessions}×</span>
      <span class="num c-best">${e.best ? `${Math.round(M.toDisp(e.best))} ${U}` : '—'}</span>
      <span class="c-spark">${sparkline(e.points.map((p) => ({ t: p.t, v: M.toDisp(p.v) })))}</span>
      <span class="num">${pct(e.change) || '—'}</span>
    </div>`;
  }).join('');
  $('#ex-list').innerHTML = rows
    ? `<div class="ex-row head"><span>Exercise (main muscle)</span><span>Status</span><span class="c-sessions">Sessions</span><span class="c-best">Best 1RM</span><span class="c-spark">Trend</span><span>Change</span></div>${rows}`
    : '<p class="muted">No exercises with this as the main muscle in the chosen range.</p>';
}

function wireProgress() {
  $('#group-chips').addEventListener('click', (e) => {
    const g = e.target.closest('[data-g]')?.dataset.g;
    if (!g) return;
    state.ui.sel = { kind: 'group', id: g }; saveUi(); renderProgress();
  });
  $('#muscle-select').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.ui.sel = { kind: 'muscle', id: e.target.value }; saveUi(); renderProgress();
  });
  $('#prog-range').addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]')?.dataset.r;
    if (!r) return;
    state.ui.range = r; saveUi(); renderProgress();
  });
  let rw = innerWidth;
  addEventListener('resize', () => {
    if (Math.abs(innerWidth - rw) < 20 || !state.data) return;
    rw = innerWidth;
    renderProgress(); renderPrs(); renderHealth();
  });
}

// ---------- Personal records ----------
function renderPrs() {
  const prs = state.prs;
  const U = M.getUnit();
  const bks = M.buckets('1y', state.data.workouts);
  const counts = bks.map((b) => prs.filter((p) => p.t >= +b.start && p.t < +b.end).length);
  $('#pr-sub').textContent = prs.length ? `${counts.reduce((a, b) => a + b, 0)} in the last 12 months` : 'No records yet';
  comboChart($('#pr-chart'), {
    labels: bks.map((b) => b.label), bars: counts, height: 150, compact: true,
    barName: 'Records', barFmt: (v) => String(v), axisFmt: (v) => String(Math.round(v)),
  });
  $('#pr-list').innerHTML = prs.slice(0, 8).map((p) => {
    const gain = p.prev > 0 ? (p.value - p.prev) / p.prev : null;
    const what = p.kind === 'e1rm' ? `est. 1RM ${Math.round(M.toDisp(p.value))} ${U}` : `heaviest ${M.fmtW(p.value, M.getUnit() === 'kg' ? 0 : 0)}`;
    return `
      <div class="pr-row">
        <span class="pr-date">${shortDate(p.t)}</span>
        <span class="pr-name">${esc(p.title)}</span>
        <span class="pr-what">${what} <small>(${M.fmtW(p.set.kg)} × ${p.set.reps})</small></span>
        <span class="num">${pct(gain)}</span>
      </div>`;
  }).join('') || '<p class="muted">Records show up after the third session of an exercise.</p>';
}

// ---------- Balance + style ----------
function renderBalance() {
  const bal = I.balance(state.data.workouts, state.data.templates);
  $('#bal-list').innerHTML = bal.map((b) => {
    const total = b.A + b.B;
    const share = total ? b.A / total : 0.5;
    const lo = b.ideal[0] / (1 + b.ideal[0]), hi = b.ideal[1] / (1 + b.ideal[1]);
    const verdict = b.verdict === 'none' ? 'Not enough data' : b.verdict === 'ok' ? 'Balanced' : `More ${b.verdict === 'a-heavy' ? b.a : b.b}`;
    const tone = b.verdict === 'ok' ? 'good' : b.verdict === 'none' ? 'muted' : 'warn';
    return `
      <div class="bal">
        <div class="bal-top"><span>${b.a} <b>${Math.round(b.A)}</b></span><span class="badge ${tone}">${verdict}</span><span><b>${Math.round(b.B)}</b> ${b.b}</span></div>
        <div class="bal-track" title="${esc(b.note)}">
          <i class="ideal" style="left:${(lo * 100).toFixed(1)}%;width:${((hi - lo) * 100).toFixed(1)}%"></i>
          <i class="marker" style="left:${(share * 100).toFixed(1)}%"></i>
        </div>
        <div class="bal-note">${esc(b.note)}</div>
      </div>`;
  }).join('');

  const rp = I.repProfile(state.data.workouts);
  const n = Math.max(1, rp.n);
  const bins = Object.entries(rp.bins).map(([k, v]) => `
    <div class="rep"><span>${k} reps</span><span class="rep-track"><i style="width:${((v / n) * 100).toFixed(1)}%"></i></span><b>${Math.round((v / n) * 100)}%</b></div>`).join('');
  const rpeN = Object.values(rp.rpe).reduce((a, b) => a + b, 0);
  const rpeAvg = rpeN ? Object.entries(rp.rpe).reduce((s, [k, v]) => s + +k * v, 0) / rpeN : null;
  $('#style-grid').innerHTML = `
    <div class="reps">${bins}</div>
    <div class="style-facts">
      <div><b>${rp.n}</b><span>work sets</span></div>
      <div><b>${Math.round((rp.types.failure / n) * 100)}%</b><span>to failure</span></div>
      <div><b>${rpeAvg ? rpeAvg.toFixed(1) : '—'}</b><span>${rpeAvg ? `avg RPE (${Math.round((rpeN / n) * 100)}% of sets)` : 'no RPE logged'}</span></div>
    </div>`;
}

// ---------- Consistency ----------
function renderConsistency() {
  const cols = I.consistency(state.data.workouts, 26);
  const total = cols.flat().reduce((s, c) => s + c.n, 0);
  const activeWeeks = cols.filter((c) => c.some((d) => d.n)).length;
  $('#cons-sub').textContent = `${total} workouts in the last 26 weeks · trained in ${activeWeeks} of 26 weeks`;
  const dows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ws0 = M.getWeekStart();
  const labels = [0, 2, 4, 6].map((j) => `<span style="grid-row:${j + 2}">${dows[(ws0 + j) % 7]}</span>`).join('');
  let months = '';
  cols.forEach((c, i) => {
    const d = c[0].d;
    if (i === 0 || d.getDate() <= 7) months += `<span style="grid-column:${i + 2}">${M.MONTHS_SHORT[d.getMonth()]}</span>`;
  });
  const cells = cols.map((c, i) => c.map((d, j) =>
    `<i style="grid-column:${i + 2};grid-row:${j + 2}" class="lv${Math.min(2, d.n)}${d.future ? ' fut' : ''}" title="${d.d.toDateString()}${d.n ? ` · ${d.n} workout${d.n > 1 ? 's' : ''}` : ''}"></i>`).join('')).join('');
  $('#cons').innerHTML = `<div class="cons-grid">${months}${labels}${cells}</div>`;
}

// ---------- Health ----------
function workoutDayMap() {
  const m = new Map();
  for (const w of state.data?.workouts || []) {
    const k = H.dayKey(new Date(w.start));
    m.set(k, [...(m.get(k) || []), w.title]);
  }
  return m;
}

function resolveHealth() {
  const stored = H.loadHealth();
  if (stored) return stored;
  return state.data?.source === 'demo' ? H.demoHealth(new Date(), new Set(workoutDayMap().keys())) : null;
}

function renderHealth() {
  const h = state.health;
  const tiles = $('#health-tiles');
  for (const b of $('#health-range').children) b.classList.toggle('on', +b.dataset.d === state.ui.healthDays);
  if (!h || !Object.keys(h.days).length) {
    $('#health-status').textContent = 'Apple Health via the Health Auto Export app';
    tiles.innerHTML = `<div class="health-empty">No health data yet. Export a JSON file from Health Auto Export and choose "Import file" to see sleep, HRV and resting heart rate next to your training.</div>`;
    $('#health-chart').innerHTML = '';
    $('#health-legend').innerHTML = '';
    $('#health-note').textContent = '';
    return;
  }
  const dayCount = Object.keys(h.days).length;
  const when = new Date(h.importedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  $('#health-status').textContent = h.source === 'demo' ? `Demo data · ${dayCount} days` : `Apple Health · ${dayCount} days · imported ${when}`;

  const metric = state.ui.healthMetric in H.METRICS ? state.ui.healthMetric : 'hrv';
  tiles.innerHTML = Object.entries(H.METRICS).map(([k, m]) => {
    const sm = H.summary(h, k);
    let delta = '';
    if (sm.change != null && isFinite(sm.change)) {
      const p = Math.round(sm.change * 100);
      const good = m.better == null ? '' : (m.better === 'up' ? p > 0 : p < 0) ? 'up' : p === 0 ? '' : 'down';
      delta = `<span class="pct ${good}">${p > 0 ? '+' : ''}${p}%</span>`;
    }
    return `
      <button type="button" class="h-tile ${k === metric ? 'on' : ''}" data-m="${k}">
        <div class="s-label">${m.name}${k === 'sleepScore' && H.scoreIsEstimated(h) ? ' (est.)' : ''}</div>
        <div class="s-val">${sm.last != null ? m.fmt(sm.last) : '—'}${m.unit && sm.last != null ? ` <small>${m.unit}</small>` : ''}</div>
        <div class="s-foot">7-day avg ${sm.avg7 != null ? m.fmt(sm.avg7) : '—'} ${delta}</div>
      </button>`;
  }).join('');

  const m = H.METRICS[metric];
  const s = H.series(h, metric, state.ui.healthDays);
  const wd = workoutDayMap();
  $('#health-legend').innerHTML = `
    <span><i class="sw ${m.kind === 'bar' ? 'sw-bar' : 'sw-pt'}"></i>Daily ${m.name.toLowerCase()}</span>
    <span><i class="sw sw-line"></i>7-day average</span>`;
  dailyChart($('#health-chart'), {
    labels: s.labels, values: s.values, avg: s.avg, kind: m.kind, height: 230,
    name: m.name, avgName: '7-day avg', fmt: (v) => `${m.fmt(v)}${m.unit ? ` ${m.unit}` : ''}`, axisFmt: m.axis,
    extra: (i) => {
      const t = wd.get(s.keys[i]);
      return t ? `<div>Workout: ${esc(t.join(', '))}</div>` : '<div style="opacity:.7">Rest day</div>';
    },
  });
  const notes = [];
  if (metric === 'sleepScore' && H.scoreIsEstimated(h)) notes.push('The sleep score is estimated here from duration, deep and REM sleep, and time awake, because the export had no native score.');
  if (metric === 'calories' && H.caloriesPartial(h)) notes.push('The export has no resting energy, so only active calories are shown.');
  if (m.better === 'down') notes.push('For resting heart rate, lower is better.');
  $('#health-note').textContent = notes.join(' ');
}

async function importHealthFiles(files) {
  let merged = state.health?.source === 'import' ? state.health : null;
  const found = new Set();
  try {
    for (const f of files) {
      const parsed = H.parseHealthFile(await f.text(), f.name);
      parsed.found.forEach((x) => found.add(x));
      merged = H.mergeHealth(merged, parsed, 'import');
    }
  } catch (err) {
    setBanner(`Import failed: ${esc(err.message)}`, 'error');
    return;
  }
  state.health = merged;
  if (!H.saveHealth(merged)) setBanner('Warning: the health data could not be saved in this browser', 'error');
  const names = { steps: 'steps', active: 'active calories', basal: 'resting calories', rhr: 'resting heart rate', hrv: 'HRV', sleep: 'sleep', sleepScore: 'sleep score' };
  const got = [...found].filter((k) => names[k]).map((k) => names[k]);
  const missing = Object.keys(names).filter((k) => !found.has(k) && k !== 'sleepScore').map((k) => names[k]);
  setBanner(`Imported ${Object.keys(merged.days).length} days: ${got.join(', ') || '—'}.${missing.length ? ` Not in the file: ${missing.join(', ')}.` : ''}`);
  renderHealth();
}

function wireHealth() {
  $('#health-tiles').addEventListener('click', (e) => {
    const k = e.target.closest('[data-m]')?.dataset.m;
    if (!k) return;
    state.ui.healthMetric = k; saveUi(); renderHealth();
  });
  $('#health-range').addEventListener('click', (e) => {
    const d = e.target.closest('[data-d]')?.dataset.d;
    if (!d) return;
    state.ui.healthDays = +d; saveUi(); renderHealth();
  });
  $('#health-file').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) importHealthFiles(files);
  });
  $('#btn-clear-health').onclick = () => {
    if (!confirm('Delete the health data saved in this browser?')) return;
    H.clearHealth();
    state.health = resolveHealth();
    $('#settings').close();
    renderHealth();
  };
}

// ---------- Share ----------
function openShare() {
  const dlg = $('#share-dlg');
  const draw = () => {
    for (const b of $('#share-period').children) b.classList.toggle('on', +b.dataset.p === state.ui.shareDays);
    drawShareCard($('#share-canvas'), {
      data: state.data, prs: state.prs, days: state.ui.shareDays, bodyEl: $('#bodymap'),
      heat: (m, perWeek) => heatColor(perWeek), target: target(),
    });
  };
  $('#share-period').onclick = (e) => {
    const p = e.target.closest('[data-p]')?.dataset.p;
    if (!p) return;
    state.ui.shareDays = +p; saveUi(); draw();
  };
  $('#btn-share-save').onclick = () => {
    const a = document.createElement('a');
    a.download = `hevy-${state.ui.shareDays === 30 ? 'month' : 'year'}.png`;
    a.href = $('#share-canvas').toDataURL('image/png');
    a.click();
  };
  const native = $('#btn-share-native');
  native.hidden = !navigator.canShare;
  native.onclick = () => $('#share-canvas').toBlob(async (blob) => {
    const file = new File([blob], 'hevy-progress.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch {} }
  });
  $('#btn-share-close').onclick = () => dlg.close();
  dlg.showModal();
  draw();
}

// ---------- Settings + sync ----------
function openSettings() {
  const f = $('#settings-form');
  const s = state.settings;
  f.elements.mode.value = s.mode;
  f.elements.apiKey.value = s.apiKey;
  f.elements.weeklyTarget.value = s.weeklyTarget;
  f.elements.setLow.value = s.setLow;
  f.elements.setHigh.value = s.setHigh;
  f.elements.unit.value = s.unit;
  f.elements.weekStart.value = String(s.weekStart);
  const { connected, configured, user } = getSession();
  $('#oauth-state').textContent = connected
    ? `Connected to Hevy${user?.name ? ` as ${user.name}` : ''}. The app only reads your workouts and the exercise list.`
    : configured
      ? 'Sign in with Hevy to let this app read your workouts and the exercise list. It never writes to your account.'
      : 'Hevy sign-in is not set up in this copy of the app yet. Use a personal API key, or look around with the demo data.';
  $('#btn-oauth').hidden = connected;
  $('#btn-disconnect').hidden = !connected;
  toggleModeFields();
  $('#settings').showModal();
}

function toggleModeFields() {
  const mode = $('#settings-form').elements.mode.value;
  for (const el of document.querySelectorAll('[data-mode]')) el.hidden = el.dataset.mode !== mode;
}

function connect() {
  try {
    startSignIn();
  } catch (err) {
    setBanner(`${esc(err.message)} <button class="btn sm" data-open-settings>Settings</button>`, 'error');
  }
}

function wireSettings() {
  $('#btn-settings').onclick = openSettings;
  $('#btn-connect').onclick = () => (getSession().configured ? connect() : openSettings());
  $('#btn-oauth').onclick = connect;
  $('#btn-disconnect').onclick = async () => {
    $('#settings').close();
    try {
      await signOut();
    } catch (err) {
      setBanner(esc(err.message), 'error');
      return;
    }
    state.epoch++;
    clearCache();
    state.data = demoData();
    renderAll();
    setBanner('Disconnected. Your workouts were deleted from this browser. To remove the permission on Hevy\'s side too, open your Hevy profile settings and choose Apps and AI plugins.');
  };
  $('#settings-form').addEventListener('change', (e) => { if (e.target.name === 'mode') toggleModeFields(); });
  $('#settings').addEventListener('close', () => {
    if ($('#settings').returnValue !== 'save') return;
    const f = $('#settings-form');
    const prev = state.settings;
    const low = Math.max(1, Math.min(40, +f.elements.setLow.value || 10));
    state.settings = {
      mode: f.elements.mode.value,
      apiKey: f.elements.apiKey.value.trim(),
      weeklyTarget: Math.max(1, Math.min(14, +f.elements.weeklyTarget.value || 3)),
      setLow: low,
      setHigh: Math.max(low + 1, Math.min(60, +f.elements.setHigh.value || 20)),
      unit: f.elements.unit.value,
      weekStart: +f.elements.weekStart.value,
    };
    saveSettings(state.settings);
    applyPrefs();
    const sourceChanged = prev.mode !== state.settings.mode || prev.apiKey !== state.settings.apiKey;
    if (sourceChanged && isConfigured(state.settings)) doSync(true);
    else renderAll();
  });
  $('#btn-demo').onclick = () => {
    state.data = demoData();
    state.health = resolveHealth();
    $('#settings').close();
    renderAll();
  };
  $('#btn-clear').onclick = () => {
    if (!confirm('Delete all workout data saved in this browser?')) return;
    state.epoch++;
    clearCache();
    state.data = demoData();
    state.health = resolveHealth();
    $('#settings').close();
    renderAll();
  };
  $('#banner').addEventListener('click', (e) => { if (e.target.closest('[data-open-settings]')) openSettings(); if (e.target.closest('[data-connect]')) connect(); });
  $('#btn-sync').onclick = async () => {
    if (!isConfigured(state.settings)) await loadSession(); // the first check may have failed while offline
    if (isConfigured(state.settings)) doSync(false); else openSettings();
  };
  $('#btn-share').onclick = openShare;
}

async function doSync(fullReset) {
  if (state.syncing) return;
  state.syncing = true;
  const epoch = state.epoch;
  const isCurrent = () => epoch === state.epoch;
  const btn = $('#btn-sync');
  btn.classList.add('spinning');
  btn.disabled = true;
  try {
    const cache = fullReset ? null : (state.data?.source === 'hevy' ? state.data : loadCache());
    const result = await sync(state.settings, cache, (msg) => { if (isCurrent()) $('#status').textContent = msg; }, isCurrent);
    if (!result) return;
    state.data = result.data;
    if (result.saved) setBanner(null);
    else setBanner('Your workouts are shown, but this browser has no room to save them. They will be downloaded again next time.', 'error');
  } catch (err) {
    if (!isCurrent()) return;
    const msg = err instanceof HevyError ? err.message : `Unexpected error: ${err.message}`;
    const action = err.kind === 'auth' && state.settings.mode === 'oauth' && getSession().configured
      ? '<button class="btn sm" data-connect>Connect Hevy</button>'
      : '<button class="btn sm" data-open-settings>Settings</button>';
    setBanner(`${esc(msg)} ${action}`, 'error');
    if (!state.data) state.data = loadCache() || demoData();
  } finally {
    state.syncing = false;
    btn.classList.remove('spinning');
    btn.disabled = false;
    renderAll();
  }
}

// ---------- Boot ----------
function renderAll() {
  if (!state.data) return;
  if (state.health?.source !== 'import') state.health = resolveHealth();
  state.prs = I.personalRecords(state.data.workouts, state.data.templates);
  state.status = I.exerciseStatus(state.data.workouts, state.data.templates);
  setStatus();
  renderHeadlines();
  renderKpis();
  renderBody();
  renderCal();
  renderSets();
  renderCheck();
  renderProgress();
  renderPrs();
  renderBalance();
  renderConsistency();
  renderHealth();
}

async function boot() {
  applyPrefs();
  renderBodyMap($('#bodymap'));
  wireBodyMap();
  wireCalendar();
  wireSets();
  wireCheck();
  wireProgress();
  wireSettings();
  wireHealth();

  // Show something at once, then find out whether this browser is signed in.
  const cache = loadCache();
  const cached = cache?.source === 'hevy';
  state.data = cached ? cache : demoData();
  renderAll();
  await loadSession();

  let justSignedIn = false;
  try {
    justSignedIn = finishSignIn();
  } catch (err) {
    setBanner(esc(err.message), 'error');
    return;
  }
  if (justSignedIn && state.settings.mode !== 'oauth') {
    state.settings.mode = 'oauth';
    saveSettings(state.settings);
  }
  const stale = !cached || !cache.lastSync || Date.now() - new Date(cache.lastSync) > 15 * 60000;
  if (isConfigured(state.settings) && (justSignedIn || stale)) doSync(false);
}

boot();
