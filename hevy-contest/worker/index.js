// Hevy sign-in for the contest dashboard (Cloudflare Worker, also serves ../public as static files).
//
// Flow per https://developers.hevy.com/authentication (authorization code + client secret, no PKCE):
//   GET  /auth/login     -> hevy.com/oauth/authorize, with a random state kept in a cookie
//   GET  /auth/callback  -> checks the state, exchanges the code, stores the tokens in HttpOnly cookies
//   POST /auth/token     -> a valid access token for the page, refreshed when needed
//   POST /auth/logout    -> forgets the tokens
//   GET  /auth/session   -> is sign-in set up, and is this browser connected?
//
// The worker stores nothing and logs nothing. Workout requests go straight from the browser to Hevy.

const AUTHORIZE_URL = 'https://hevy.com/oauth/authorize';
const TOKEN_URL = 'https://hevy.com/api/token';
const STATE_TTL = 600; // a code expires after 10 minutes, so an older state is useless
const SESSION_TTL = 90 * 86400; // renewed on every refresh
const EARLY = 60; // refresh this many seconds before the access token expires

const C = { state: 'hcd_state', access: 'hcd_access', refresh: 'hcd_refresh', user: 'hcd_user' };

class AuthError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

const isReady = (env) => !!(env.HEVY_CLIENT_ID && env.HEVY_CLIENT_SECRET);

function readCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* not ours */ }
  }
  return out;
}

function cookie(url, name, value, maxAge, sameSite = 'Strict') {
  // Plain http only happens on localhost, where Safari refuses Secure cookies.
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/auth; Max-Age=${maxAge}; HttpOnly; SameSite=${sameSite}${secure}`;
}

function reply(status, body, cookies = []) {
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

const clearSession = (url) => [C.access, C.refresh, C.user].map((n) => cookie(url, n, '', 0));
const callbackUrl = (url) => `${url.origin}/auth/callback`;

async function requestTokens(env, params) {
  let res;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ ...params, client_id: env.HEVY_CLIENT_ID, client_secret: env.HEVY_CLIENT_SECRET }),
    });
  } catch {
    throw new AuthError('unreachable', 502);
  }
  const text = await res.text();
  if (res.status === 429 || res.status >= 500) throw new AuthError('unreachable', 502);
  // A wrong client ID or secret is our mistake, not a reason to drop the user's session.
  if (!res.ok) throw /invalid_?\s?client/i.test(text) ? new AuthError('config', 500) : new AuthError('rejected', 401);
  let j;
  try { j = JSON.parse(text); } catch { throw new AuthError('unreachable', 502); }
  if (!j.access_token) throw new AuthError('unreachable', 502);
  return j;
}

// The access cookie carries its own expiry, so a page reload doesn't spend a single-use refresh token.
function tokenCookies(url, tok) {
  const life = Number(tok.expires_in) || 3600;
  const expiresAt = Math.floor(Date.now() / 1000) + life;
  const cookies = [cookie(url, C.access, `${expiresAt}.${tok.access_token}`, life)];
  if (tok.refresh_token) cookies.push(cookie(url, C.refresh, tok.refresh_token, SESSION_TTL));
  return { expiresAt, cookies };
}

function readUser(jar) {
  try { return JSON.parse(jar[C.user]); } catch { return null; }
}

function login(url, env) {
  if (!isReady(env)) return redirect('/?signin=config');
  const state = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const q = new URLSearchParams({ client_id: env.HEVY_CLIENT_ID, redirect_uri: callbackUrl(url), state });
  // Lax, because Hevy's redirect back to us is a cross-site navigation.
  return redirect(`${AUTHORIZE_URL}?${q}`, [cookie(url, C.state, state, STATE_TTL, 'Lax')]);
}

async function callback(url, env, jar) {
  const done = (result, cookies = []) => redirect(`/?signin=${result}`, [cookie(url, C.state, '', 0, 'Lax'), ...cookies]);
  const state = url.searchParams.get('state');
  if (!state || state !== jar[C.state]) return done('state');
  if (url.searchParams.has('error')) return done(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed');
  const code = url.searchParams.get('code');
  if (!code) return done('failed');
  if (!isReady(env)) return done('config');
  try {
    const tok = await requestTokens(env, { grant_type: 'authorization_code', code });
    const user = JSON.stringify({ id: tok.user_id || null, name: tok.username || '' });
    return done('ok', [...tokenCookies(url, tok).cookies, cookie(url, C.user, user, SESSION_TTL)]);
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    return done(e.code === 'config' ? 'config' : e.code === 'unreachable' ? 'unreachable' : 'failed');
  }
}

async function token(url, env, jar) {
  const user = readUser(jar);
  const dot = (jar[C.access] || '').indexOf('.');
  const expiresAt = dot > 0 ? Number(jar[C.access].slice(0, dot)) : 0;
  const access = dot > 0 ? jar[C.access].slice(dot + 1) : '';
  const force = url.searchParams.get('force') === '1';
  if (access && !force && expiresAt - EARLY > Date.now() / 1000) return reply(200, { access_token: access, expires_at: expiresAt, user });
  if (!jar[C.refresh]) return reply(401, { error: 'not_connected' }, clearSession(url));
  if (!isReady(env)) return reply(500, { error: 'config' });
  try {
    const tok = await requestTokens(env, { grant_type: 'refresh_token', refresh_token: jar[C.refresh] });
    const t = tokenCookies(url, tok);
    if (user) t.cookies.push(cookie(url, C.user, JSON.stringify(user), SESSION_TTL));
    return reply(200, { access_token: tok.access_token, expires_at: t.expiresAt, user }, t.cookies);
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    return reply(e.status, { error: e.code }, e.code === 'rejected' ? clearSession(url) : []);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const jar = readCookies(request);
    const route = `${request.method} ${url.pathname}`;
    // Only our own page may ask for a token or sign the user out.
    if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return reply(403, { error: 'origin' });
    switch (route) {
      case 'GET /auth/session': return reply(200, { configured: isReady(env), connected: !!(jar[C.refresh] || jar[C.access]), user: readUser(jar) });
      case 'GET /auth/login': return login(url, env);
      case 'GET /auth/callback': return callback(url, env, jar);
      case 'POST /auth/token': return token(url, env, jar);
      case 'POST /auth/logout': return reply(200, { ok: true }, clearSession(url));
      default: return reply(404, { error: 'not_found' });
    }
  },
};
