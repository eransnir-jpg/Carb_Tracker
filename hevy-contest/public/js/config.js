// App configuration. Nothing here is secret.
// Hevy's OAuth flow needs a client secret for the token exchange, so sign-in runs in worker/index.js.
// The client ID and secret are set there, never in this folder.
export const CONFIG = {
  apiBase: 'https://api.hevyapp.com',
  authBase: 'auth', // relative: served by the worker next to this page
};
