// Hevy API client: Hevy sign-in (through worker/index.js), or a personal API key (Hevy Pro) as a fallback.
// Incremental sync via /v1/workouts/events, local cache in localStorage.
import { CONFIG } from './config.js';

const CACHE_KEY = 'hcd:data:v1';
const SETTINGS_KEY = 'hcd:settings:v1';
const TEMPLATE_TTL = 7 * 86400000;
const SYNC_OVERLAP = 10 * 60000; // re-check a little history in case this device's clock runs ahead

const DEFAULT_SETTINGS = {
  mode: 'oauth', // 'oauth' | 'apikey'
  apiKey: '',
  weeklyTarget: 3,
  setLow: 10,
  setHigh: 20,
  unit: 'kg',
  weekStart: 1,
};

function readJSON(key, store = localStorage) {
  try { const raw = store.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function writeJSON(key, val, store = localStorage) {
  try { store.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}

const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...(readJSON(SETTINGS_KEY) || {}) });
const saveSettings = (s) => writeJSON(SETTINGS_KEY, s);
const loadCache = () => readJSON(CACHE_KEY);
const saveCache = (d) => writeJSON(CACHE_KEY, d);
const clearCache = () => { try { localStorage.removeItem(CACHE_KEY); } catch {} };
// What the worker says about sign-in. Stays { configured: false } on a plain static host, where only the demo
// and a personal API key work.
let session = { configured: false, connected: false, user: null };
const getSession = () => session;

function isConfigured(s) {
  return s.mode === 'apikey' ? !!s.apiKey : session.connected;
}

class HevyError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; } // 'auth' | 'network' | 'http' | 'config'
}

// ---------- Sign-in ----------
const SIGNIN_ERRORS = {
  denied: 'You declined the Hevy connection, so nothing was connected. You can keep using the demo.',
  state: 'The sign-in took too long or was started in another browser. Please connect again.',
  failed: 'Hevy did not accept the sign-in. Please connect again.',
  unreachable: 'Hevy did not answer while signing in. Please try again in a few minutes.',
  config: 'Hevy sign-in is not set up correctly in this copy of the app. The demo still works.',
};

async function loadSession() {
  try {
    const res = await fetch(`${CONFIG.authBase}/session`, { cache: 'no-store' });
    session = res.ok ? await res.json() : { configured: false, connected: false, user: null };
  } catch {
    session = { configured: false, connected: false, user: null }; // no worker here, or offline
  }
  return session;
}

function startSignIn() {
  if (!session.configured) throw new HevyError('Hevy sign-in is not set up in this copy of the app yet. Use a personal API key, or the demo.', 'config');
  location.assign(`${CONFIG.authBase}/login`);
}

/** Call on boot, after loadSession(): true right after a successful sign-in, throws if it failed. */
function finishSignIn() {
  const result = new URLSearchParams(location.search).get('signin');
  if (!result) return false;
  history.replaceState(null, '', location.pathname);
  if (result !== 'ok') throw new HevyError(SIGNIN_ERRORS[result] || SIGNIN_ERRORS.failed, 'auth');
  if (!session.connected) throw new HevyError('Signed in, but this browser did not keep the session. Allow cookies for this site and connect again.', 'auth');
  return true;
}

let access = null; // { token, expiresAt } - memory only, never stored by the page

async function post(path) {
  try {
    return await fetch(`${CONFIG.authBase}/${path}`, { method: 'POST', cache: 'no-store' });
  } catch {
    throw new HevyError('Could not reach the sign-in service. Check your connection.', 'network');
  }
}

async function fetchAccess(force) {
  const res = await post(`token${force ? '?force=1' : ''}`);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    access = null;
    session = { ...session, connected: false, user: null };
    throw new HevyError('Your Hevy connection has ended. Connect again to keep syncing.', 'auth');
  }
  if (body.error === 'config') throw new HevyError(SIGNIN_ERRORS.config, 'config');
  if (!res.ok || !body.access_token) throw new HevyError('Hevy did not answer. Please try again in a few minutes.', 'network');
  access = { token: body.access_token, expiresAt: body.expires_at * 1000 };
  session = { ...session, connected: true, user: body.user };
  return access.token;
}

// Hevy's refresh tokens work once, so only one tab may refresh at a time.
function accessToken(force = false) {
  if (!force && access && access.expiresAt - 60000 > Date.now()) return access.token;
  const run = () => fetchAccess(force);
  return navigator.locks ? navigator.locks.request('hcd-token', run) : run();
}

async function signOut() {
  const res = await post('logout');
  if (!res.ok) throw new HevyError('Could not disconnect. Please try again.', 'http');
  access = null;
  session = { ...session, connected: false, user: null };
}

// ---------- REST ----------
function client(settings) {
  const oauth = settings.mode !== 'apikey';

  async function request(url, force) {
    const auth = oauth ? { authorization: `Bearer ${await accessToken(force)}` } : { 'api-key': settings.apiKey.trim() };
    try {
      return await fetch(url, { headers: { accept: 'application/json', ...auth } });
    } catch {
      throw new HevyError('Could not reach the Hevy API. Check your connection.', 'network');
    }
  }

  async function get(path, params = {}) {
    const qs = new URLSearchParams(params).toString();
    const url = `${CONFIG.apiBase}${path}${qs ? `?${qs}` : ''}`;
    let res = await request(url, false);
    if (res.status === 401 && oauth) res = await request(url, true); // ended early: refresh once and retry
    if (res.status === 401) throw new HevyError(oauth ? 'Hevy rejected the connection. Connect again.' : 'Hevy rejected the API key.', 'auth');
    if (res.status === 403) throw new HevyError(oauth ? 'Hevy did not allow this app to read your workouts. Connect again and approve the request.' : 'Hevy rejected the API key.', 'auth');
    if (res.status === 404) return null; // pages past the end
    if (res.status === 429) throw new HevyError('Hevy is limiting requests right now. Try again in 5 minutes.', 'http');
    if (!res.ok) throw new HevyError(`Hevy had a problem (${res.status}). Try again in a few minutes.`, 'http');
    try { return await res.json(); } catch { throw new HevyError('Hevy sent an answer this app could not read.', 'http'); }
  }

  async function all(path, key, pageSize, extra = {}, onPage) {
    const out = [];
    let page = 1, pageCount = 1;
    do {
      const body = await get(path, { page, pageSize, ...extra });
      if (!body) break;
      out.push(...(body[key] || []));
      pageCount = body.page_count || 1;
      onPage?.(page, pageCount);
      page++;
    } while (page <= pageCount);
    return out;
  }

  return { get, all };
}

function compactWorkout(w) {
  return {
    id: w.id,
    title: w.title || '',
    routineId: w.routine_id || null,
    start: w.start_time,
    end: w.end_time || null,
    exercises: (w.exercises || []).map((ex) => ({
      templateId: ex.exercise_template_id,
      title: ex.title,
      sets: (ex.sets || []).map((s) => ({ type: s.type || 'normal', kg: s.weight_kg || 0, reps: s.reps || 0, rpe: s.rpe ?? null })),
    })),
  };
}

const compactTemplate = (t) => ({ title: t.title, primary: t.primary_muscle_group, secondary: t.secondary_muscle_groups || [] });
const byStartDesc = (a, b) => new Date(b.start) - new Date(a.start);

// Routines are read off the workouts themselves, so the app doesn't need permission to read routines.
// Most-used first: those get the distinct calendar colours.
function routinesOf(workouts) {
  const seen = new Map();
  for (const w of workouts) { // newest first, so the latest title wins
    if (!w.routineId) continue;
    const r = seen.get(w.routineId) || { id: w.routineId, title: w.title, n: 0 };
    r.n++;
    seen.set(w.routineId, r);
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).map(({ id, title }) => ({ id, title }));
}

/** isCurrent() turns false if the user disconnects or clears data mid-sync; the result is then thrown away. */
async function sync(settings, cache, onProgress = () => {}, isCurrent = () => true) {
  const api = client(settings);
  const syncStartedAt = Date.now();
  let user = null;
  if (settings.mode === 'apikey') {
    try {
      const d = (await api.get('/v1/user/info'))?.data;
      if (d) user = { id: d.id, name: d.name || d.username || '' };
    } catch (e) { if (e.kind !== 'http') throw e; }
  } else {
    await accessToken();
    user = session.user;
  }

  // Never mix two accounts: a different user starts from scratch.
  const sameUser = !user?.id || cache?.user?.id === user.id;
  const usable = cache?.source === 'hevy' && cache.lastSync && sameUser;
  const data = usable ? structuredClone(cache) : { source: 'hevy', workouts: [], routines: [], templates: {}, templatesAt: 0, lastSync: null, user: null };
  if (user) data.user = user;

  if (!usable) {
    onProgress('Fetching all workouts…');
    const list = await api.all('/v1/workouts', 'workouts', 10, {}, (p, n) => onProgress(`Fetching workouts ${p}/${n}`));
    data.workouts = [...new Map(list.map((w) => [w.id, compactWorkout(w)])).values()];
  } else {
    onProgress('Checking for new workouts…');
    const since = new Date(new Date(data.lastSync) - SYNC_OVERLAP).toISOString();
    const events = await api.all('/v1/workouts/events', 'events', 10, { since });
    const byId = new Map(data.workouts.map((w) => [w.id, w]));
    const when = (ev) => +new Date(ev.workout?.updated_at || ev.deleted_at || 0);
    for (const ev of events.sort((a, b) => when(a) - when(b))) { // oldest first, so the latest change wins
      if (ev.type === 'deleted') byId.delete(ev.id);
      else if (ev.workout) byId.set(ev.workout.id, compactWorkout(ev.workout));
    }
    data.workouts = [...byId.values()];
  }
  data.workouts.sort(byStartDesc);
  data.routines = routinesOf(data.workouts);

  const unknown = data.workouts.some((w) => w.exercises.some((ex) => !data.templates[ex.templateId]));
  if (unknown || Date.now() - (data.templatesAt || 0) > TEMPLATE_TTL) {
    const tpls = await api.all('/v1/exercise_templates', 'exercise_templates', 100, {}, (p, n) => onProgress(`Fetching exercises ${p}/${n}`));
    data.templates = Object.fromEntries(tpls.map((t) => [t.id, compactTemplate(t)]));
    data.templatesAt = Date.now();
  }

  data.lastSync = new Date(syncStartedAt).toISOString();
  if (!isCurrent()) return null;
  return { data, saved: saveCache(data) };
}

export { loadSettings, saveSettings, loadCache, clearCache, isConfigured, HevyError, getSession, loadSession, startSignIn, finishSignIn, signOut, sync };
