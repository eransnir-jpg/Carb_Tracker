// Runs the sign-in worker against a fake Hevy token endpoint that follows
// https://developers.hevy.com/authentication: codes and refresh tokens work once.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const ORIGIN = 'https://app.example';
const env = { HEVY_CLIENT_ID: 'test-client', HEVY_CLIENT_SECRET: 'test-secret' };
let calls, respond, jar;

globalThis.fetch = async (url, init) => {
  const body = Object.fromEntries(init.body);
  calls.push({ url, body });
  return respond(body);
};
const json = (status, body) => new Response(JSON.stringify(body), { status });
const tokens = (n, extra = {}) => json(200, { access_token: `access-${n}`, token_type: 'Bearer', expires_in: 3600, refresh_token: `refresh-${n}`, ...extra });

async function call(method, path, { origin = ORIGIN, e = env } = {}) {
  const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
  if (method === 'POST' && origin) headers.origin = origin;
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers }), e);
  for (const c of res.headers.getSetCookie()) {
    const [, k, v, age] = c.match(/^([^=]+)=([^;]*);.*Max-Age=(\d+)/);
    assert.match(c, /HttpOnly/);
    assert.match(c, /Secure/);
    if (age === '0') jar.delete(k); else jar.set(k, v);
  }
  return res;
}
async function signIn() {
  const res = await call('GET', '/auth/login');
  const to = new URL(res.headers.get('location'));
  respond = () => tokens(1, { user_id: 'u1', username: 'jane_lifts' });
  const back = await call('GET', `/auth/callback?code=CODE&state=${to.searchParams.get('state')}`);
  return { to, back };
}
beforeEach(() => { calls = []; jar = new Map(); respond = () => assert.fail('unexpected call to Hevy'); });

test('login sends the documented parameters', async () => {
  const { to } = await signIn();
  assert.equal(to.origin + to.pathname, 'https://hevy.com/oauth/authorize');
  assert.deepEqual([...to.searchParams.keys()].sort(), ['client_id', 'redirect_uri', 'state']);
  assert.equal(to.searchParams.get('redirect_uri'), `${ORIGIN}/auth/callback`);
});

test('callback exchanges the code and never exposes the secret', async () => {
  const { back } = await signIn();
  assert.equal(back.headers.get('location'), '/?signin=ok');
  assert.deepEqual(calls, [{
    url: 'https://hevy.com/api/token',
    body: { grant_type: 'authorization_code', code: 'CODE', client_id: 'test-client', client_secret: 'test-secret' },
  }]);
  const s = await (await call('GET', '/auth/session')).json();
  assert.deepEqual(s, { configured: true, connected: true, user: { id: 'u1', name: 'jane_lifts' } });
  assert.ok(![...jar.values()].join().includes('test-secret'));
});

test('callback rejects a wrong or missing state without calling Hevy', async () => {
  await call('GET', '/auth/login');
  assert.equal((await call('GET', '/auth/callback?code=CODE&state=bad')).headers.get('location'), '/?signin=state');
  assert.equal((await call('GET', '/auth/callback?code=CODE')).headers.get('location'), '/?signin=state');
  assert.equal(calls.length, 0);
});

test('callback reports a declined request', async () => {
  const state = new URL((await call('GET', '/auth/login')).headers.get('location')).searchParams.get('state');
  const res = await call('GET', `/auth/callback?error=access_denied&state=${state}`);
  assert.equal(res.headers.get('location'), '/?signin=denied');
});

test('a valid access token is reused; an expired one is refreshed and rotated', async () => {
  await signIn();
  calls = [];
  assert.equal((await (await call('POST', '/auth/token')).json()).access_token, 'access-1');
  assert.equal(calls.length, 0);
  jar.set('hcd_access', '1.access-1');
  respond = () => tokens(2);
  const body = await (await call('POST', '/auth/token')).json();
  assert.equal(body.access_token, 'access-2');
  assert.equal(body.user.name, 'jane_lifts'); // refreshes don't return the user
  assert.equal(calls[0].body.refresh_token, 'refresh-1');
  assert.equal(jar.get('hcd_refresh'), 'refresh-2');
  respond = () => tokens(3);
  assert.equal((await (await call('POST', '/auth/token?force=1')).json()).access_token, 'access-3');
  assert.equal(calls[1].body.refresh_token, 'refresh-2');
});

test('a rejected refresh ends the session; an outage or a wrong secret does not', async () => {
  await signIn();
  jar.delete('hcd_access');
  const temporary = [
    [() => new Response('', { status: 429 }), 502, 'unreachable'],
    [() => { throw new Error('down'); }, 502, 'unreachable'],
    [() => json(401, { error: 'invalid_client' }), 500, 'config'],
  ];
  for (const [res, status, error] of temporary) {
    respond = res;
    const r = await call('POST', '/auth/token');
    assert.equal(r.status, status);
    assert.equal((await r.json()).error, error);
    assert.ok(jar.has('hcd_refresh'));
  }
  respond = () => json(400, { error: 'invalid_grant' });
  assert.equal((await call('POST', '/auth/token')).status, 401);
  assert.equal(jar.size, 0);
});

test('tokens and logout are refused to other sites', async () => {
  await signIn();
  for (const origin of [null, 'https://evil.example']) {
    assert.equal((await call('POST', '/auth/token', { origin })).status, 403);
    assert.equal((await call('POST', '/auth/logout', { origin })).status, 403);
  }
  assert.ok(jar.has('hcd_refresh'));
});

test('logout clears every session cookie', async () => {
  await signIn();
  await call('POST', '/auth/logout');
  assert.equal(jar.size, 0);
  assert.equal((await call('POST', '/auth/token')).status, 401);
});

test('without credentials, sign-in reports that it is not set up', async () => {
  const e = { HEVY_CLIENT_ID: '' };
  assert.equal((await (await call('GET', '/auth/session', { e })).json()).configured, false);
  assert.equal((await call('GET', '/auth/login', { e })).headers.get('location'), '/?signin=config');
});
