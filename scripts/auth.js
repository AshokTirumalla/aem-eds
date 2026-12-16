import { loadScript } from './aem.js';
import config from './auth-config.js';

const SDK_PATH = '/scripts/vendor/auth0-spa-js.min.js';
// UI hint only (e.g. header link); never trusted for access decisions
const SESSION_HINT_KEY = 'auth:signed-in';

let clientPromise;

export function isAuthConfigured() {
  return Boolean(config.domain && config.clientId)
    && !config.domain.startsWith('YOUR_') && !config.clientId.startsWith('YOUR_');
}

export function hasSessionHint() {
  try {
    return localStorage.getItem(SESSION_HINT_KEY) === 'true';
  } catch (e) {
    return false;
  }
}

function setSessionHint(signedIn) {
  try {
    if (signedIn) localStorage.setItem(SESSION_HINT_KEY, 'true');
    else localStorage.removeItem(SESSION_HINT_KEY);
  } catch (e) {
    // storage unavailable
  }
}

/**
 * Only allows same-origin relative paths, preventing open redirects.
 * @param {string} path candidate return path
 * @param {string} fallback path used when the candidate is unsafe
 * @returns {string} safe path
 */
export function safeReturnTo(path, fallback = config.accountPath) {
  if (!path || typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    return fallback;
  }
  try {
    const url = new URL(path, window.location.origin);
    if (url.origin !== window.location.origin) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch (e) {
    return fallback;
  }
}

export async function getAuthClient() {
  if (!isAuthConfigured()) throw new Error('Auth0 is not configured. Update /scripts/auth-config.js.');
  if (!clientPromise) {
    clientPromise = loadScript(SDK_PATH).then(() => {
      const authorizationParams = {
        redirect_uri: `${window.location.origin}${config.loginPath}`,
        scope: 'openid profile email',
      };
      if (config.audience) authorizationParams.audience = config.audience;
      // An MPA reloads on every navigation, so tokens are cached in localStorage and renewed
      // with rotating refresh tokens (enable "Refresh Token Rotation" in the Auth0 app).
      return window.auth0.createAuth0Client({
        domain: config.domain,
        clientId: config.clientId,
        authorizationParams,
        cacheLocation: 'localstorage',
        useRefreshTokens: true,
        useRefreshTokensFallback: false,
      });
    });
    clientPromise.catch(() => { clientPromise = undefined; });
  }
  return clientPromise;
}

export async function isAuthenticated() {
  const client = await getAuthClient();
  const authenticated = await client.isAuthenticated();
  setSessionHint(authenticated);
  return authenticated;
}

export async function getUser() {
  const client = await getAuthClient();
  return client.getUser();
}

/**
 * Bearer token for calls to your own API (requires `audience` in auth-config.js).
 * The API must validate the token signature, issuer, audience and expiry.
 */
export async function getAccessToken() {
  const client = await getAuthClient();
  return client.getTokenSilently();
}

/**
 * Redirects to the Auth0 Universal Login page.
 * @param {object} [options]
 * @param {string} [options.returnTo] path to return to after login
 * @param {boolean} [options.signup] open the sign-up screen instead of login
 */
export async function login({ returnTo, signup = false } = {}) {
  const client = await getAuthClient();
  const authorizationParams = signup ? { screen_hint: 'signup' } : {};
  await client.loginWithRedirect({
    appState: { returnTo: safeReturnTo(returnTo) },
    authorizationParams,
  });
}

export async function logout() {
  setSessionHint(false);
  const client = await getAuthClient();
  await client.logout({ logoutParams: { returnTo: `${window.location.origin}/` } });
}

/**
 * Completes the login when Auth0 redirects back with `code`/`state` or `error`.
 * @returns {Promise<{handled: boolean, returnTo?: string, error?: string}>}
 */
export async function handleRedirectCallback() {
  const params = new URLSearchParams(window.location.search);
  const cleanUrl = () => window.history.replaceState({}, document.title, window.location.pathname);
  if (params.has('error')) {
    cleanUrl();
    return { handled: true, error: params.get('error_description') || params.get('error') };
  }
  if (!params.has('code') || !params.has('state')) return { handled: false };
  const client = await getAuthClient();
  try {
    const { appState } = await client.handleRedirectCallback();
    setSessionHint(true);
    return { handled: true, returnTo: safeReturnTo(appState?.returnTo) };
  } catch (e) {
    return { handled: true, error: e.message };
  } finally {
    cleanUrl();
  }
}

/**
 * Sends anonymous visitors to the login page. This is a UX gate, not access control:
 * page content is still publicly served, so keep private data behind a token-checked API.
 * @returns {Promise<boolean>} true when the visitor is signed in
 */
export async function requireAuth() {
  const returnTo = `${window.location.pathname}${window.location.search}`;
  try {
    if (await isAuthenticated()) return true;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Auth check failed', e);
  }
  window.location.replace(`${config.loginPath}?returnTo=${encodeURIComponent(returnTo)}`);
  return false;
}

const PREFILL_FIELDS = {
  email: (user) => user.email,
  firstname: (user) => user.given_name,
  lastname: (user) => user.family_name,
  userid: (user) => user.sub,
};

/**
 * Prefills known form fields from the signed-in user's profile.
 * The email and user id are locked to the Auth0 account.
 * @param {Element} container element containing forms
 */
export async function prefillForms(container) {
  const user = await getUser();
  if (!user) return;
  container.querySelectorAll('form').forEach((form) => {
    Object.entries(PREFILL_FIELDS).forEach(([name, getValue]) => {
      const field = form.elements.namedItem(name);
      const value = getValue(user);
      if (!(field instanceof HTMLInputElement) || !value) return;
      if (name === 'email' || name === 'userid') {
        field.value = value;
        field.readOnly = true;
      } else if (!field.value) {
        field.value = value;
      }
    });
  });
}

export { config as authConfig };
