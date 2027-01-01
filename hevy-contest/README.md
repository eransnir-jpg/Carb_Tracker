# Hevy Contest Dashboard

An independent companion for [Hevy](https://www.hevyapp.com/), made for Hevy Labs. It turns a workout log into answers: weekly sets per muscle, stuck lifts and what to try, records, balance, consistency and recovery. It opens on demo data, so no account is needed to look around.

This folder stands alone. It shares nothing with the app at the root of this repository.

## How it works

- `public/` is the dashboard: plain HTML, CSS and JavaScript modules, no build step. Workouts go straight from Hevy to the browser and are saved only there.
- `worker/index.js` is a small Cloudflare Worker that signs people in. [Hevy's sign-in](https://developers.hevy.com/authentication) needs a client secret, which must not reach a browser. The worker keeps tokens in HttpOnly cookies, renews them (Hevy's refresh tokens work once) and stores nothing itself.

On a plain static host the demo and a personal API key still work; only "Connect Hevy" needs the worker.

## Run it

Needs Node 22 or later.

```sh
npm install
npm run dev    # http://localhost:8787
npm test
```

To try the real sign-in, copy `.dev.vars.example` to `.dev.vars` and fill in the client secret. Git ignores that file.

## Hevy app settings

At [developers.hevy.com/apps](https://developers.hevy.com/apps):

| Field | Value |
| --- | --- |
| Redirect URIs | `http://localhost:8787/auth/callback`, plus `https://<public address>/auth/callback` once hosted |
| Scopes | `read-workout`, `read-exercise` |

The app works for 10 Hevy accounts straight away. More than that needs Hevy's review.

## Put it online

```sh
npx wrangler login
npx wrangler secret put HEVY_CLIENT_SECRET
npm run deploy
```

Then add the address it prints, followed by `/auth/callback`, to the redirect URIs.
