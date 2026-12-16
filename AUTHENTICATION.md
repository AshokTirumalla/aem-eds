# Authentication (Auth0): login, registration and account

This document explains how login, registration and the account page work on
`aem-eds`, how to set them up and author them, and what they protect.

- [1. Overview](#1-overview)
- [2. Files](#2-files)
- [3. Configuration](#3-configuration)
- [4. Core module: `scripts/auth.js`](#4-core-module-scriptsauthjs)
- [5. Login block](#5-login-block)
- [6. Account block](#6-account-block)
- [7. Page gate (`Auth: required`)](#7-page-gate-auth-required)
- [8. Header link](#8-header-link)
- [9. End-to-end flow](#9-end-to-end-flow)
- [10. Security model](#10-security-model)
- [11. Performance](#11-performance)
- [12. Auth0 setup](#12-auth0-setup)
- [13. Content authoring](#13-content-authoring)
- [14. Common changes](#14-common-changes)
- [15. Troubleshooting](#15-troubleshooting)

## 1. Overview

Edge Delivery Services only serves static files. It has no server to check
passwords or keep sessions, so **Auth0 does all the account work**: sign-up,
login, password storage, MFA and password reset. The site sends the visitor to
Auth0's own login page. When they come back, the site swaps a one-time code for
tokens that say who the user is, and uses those tokens to show the right UI.

The method is the standard browser login flow, **OAuth 2.0 Authorization Code
with PKCE**, run by Auth0's official browser SDK (`@auth0/auth0-spa-js`).

```
Your site (aem.page / aem.live)              Auth0 tenant
─────────────────────────────────            ──────────────────────────────────
login / register / account pages   ──────▶   Hosted login and sign-up pages
scripts/auth.js (uses the SDK)     ◀──────   one-time code, then tokens
```

## 2. Files

| File | Role |
|---|---|
| [`scripts/auth-config.js`](./scripts/auth-config.js) | Settings: Auth0 domain, client ID and page paths |
| [`scripts/auth.js`](./scripts/auth.js) | The core: every other file calls this for anything login-related |
| [`scripts/vendor/auth0-spa-js.min.js`](./scripts/vendor/auth0-spa-js.min.js) | Auth0's browser SDK v2.31.0, stored in the repo |
| [`blocks/login/`](./blocks/login/) | Draws the Log in / Create account buttons and finishes the login when the user returns |
| [`blocks/account/`](./blocks/account/) | Shows the user's profile; sends logged-out visitors to `/login` |
| [`scripts/scripts.js`](./scripts/scripts.js) | Page-level gate for `Auth: required` pages, plus form pre-fill |
| [`blocks/header/header.js`](./blocks/header/header.js) | The "Log in" / "My account" link in the header |

## 3. Configuration

[`scripts/auth-config.js`](./scripts/auth-config.js):

| Key | Purpose |
|---|---|
| `domain` | Auth0 tenant domain, e.g. `dev-xxxx.us.auth0.com` |
| `clientId` | Client ID of the Auth0 *Single Page Application* |
| `audience` | Optional. Identifier of your own Auth0 API; only needed when calling a backend with access tokens |
| `loginPath` | `/login`: where Auth0 sends users back to |
| `accountPath` | `/account`: default page after login |
| `registerReturnPath` | `/user-details`: where new users go after sign-up |

The domain and client ID are **public by design**. A browser app can't keep
secrets, because anyone can read its JavaScript. That's why the SPA flow uses
PKCE instead of a client secret.

> Never commit a client secret or Management API token. Every committed file is
> publicly served.

## 4. Core module: `scripts/auth.js`

### 4.1 Loading the SDK only when needed: `getAuthClient()`

```js
clientPromise = loadScript(SDK_PATH).then(() => window.auth0.createAuth0Client({ ... }));
```

- The SDK file is about 237 KB, so it's **not loaded on every page**. It's only
  fetched the first time something calls `getAuthClient()`: the login, register
  and account pages, and pages with `Auth: required`.
- `clientPromise` is stored at module level, so the SDK and client are created
  **once per page** however many functions ask for them.
- If loading fails, `clientPromise` is reset so the next call can try again.

The client is created with these settings:

| Setting | Value | Why |
|---|---|---|
| `redirect_uri` | `origin + '/login'` | Auth0 always sends the user back to `/login`, which finishes the login. The `origin` part means the same code works on localhost, `aem.page` and `aem.live`. |
| `scope` | `openid profile email` | Asks Auth0 for the user's ID, name and email |
| `cacheLocation` | `'localstorage'` | The site reloads on every page change, so tokens kept only in memory would vanish on each click |
| `useRefreshTokens` | `true` | Renews expired tokens with a refresh token, instead of a hidden Auth0 page in an iframe, which modern browsers block |
| `useRefreshTokensFallback` | `false` | Never falls back to that hidden-iframe method |

### 4.2 Starting login or sign-up: `login({ returnTo, signup })`

```js
client.loginWithRedirect({
  appState: { returnTo: safeReturnTo(returnTo) },
  authorizationParams: signup ? { screen_hint: 'signup' } : {},
});
```

Behind the scenes, the SDK:

1. Creates a random **code_verifier** and its SHA-256 hash, the
   **code_challenge**. This pair is PKCE.
2. Creates a random **state** (protects against forged login responses) and a
   **nonce** (protects against a token being replayed).
3. Saves the verifier, state, nonce and the `appState` (the page to return to)
   in sessionStorage.
4. Sends the browser to:

   ```
   https://<tenant>/authorize?client_id=…&redirect_uri=…/login&response_type=code
     &code_challenge=…&code_challenge_method=S256&state=…&nonce=…&screen_hint=signup
   ```

`screen_hint: 'signup'` is the only difference between "Log in" and "Create
account": Auth0 opens its sign-up tab instead of the login tab.

### 4.3 Finishing the login: `handleRedirectCallback()`

After the user logs in, Auth0 sends them to `/login?code=XYZ&state=ABC`. This
function:

1. If the URL has `?error=…` (for example, the user cancelled), returns the
   error message so it can be shown.
2. If there's no `code` and `state`, returns `{ handled: false }`. This is a
   normal visit to `/login`.
3. Otherwise it calls the SDK's `handleRedirectCallback()`, which:
   - checks that `state` matches the stored one;
   - sends the code **plus the code_verifier** to `https://<tenant>/oauth/token`.
     Auth0 checks the verifier against the challenge from 4.2, so a stolen code
     is useless without it;
   - receives an **ID token** (who the user is), an **access token** and a
     **refresh token**;
   - checks the ID token's issuer, audience, nonce and expiry;
   - stores the tokens in localStorage.
4. Sets the session hint (4.6) and returns the saved `returnTo`.
5. In `finally`, **removes `code` and `state` from the address bar** with
   `history.replaceState`, so they don't stay in the history or get shared.

### 4.4 Checking who's logged in: `isAuthenticated()` and `getUser()`

- `isAuthenticated()` asks the SDK whether valid tokens are cached. If the
  access token has expired, the SDK quietly uses the refresh token. It also
  updates the session hint.
- `getUser()` returns the profile from the ID token: `sub` (the unique user ID,
  such as `auth0|abc123`), `email`, `email_verified`, `name`, `given_name`,
  `family_name` and `picture`.

### 4.5 Logging out: `logout()`

1. Clears the session hint.
2. `client.logout()` deletes the tokens from localStorage, then sends the
   browser to `https://<tenant>/v2/logout?returnTo=<origin>/`. That ends the
   user's session on Auth0 too, so the next login asks for a password again.
3. Auth0 sends the user back to the home page. The address must be in
   **Allowed Logout URLs**.

### 4.6 The session hint: `hasSessionHint()`

```js
localStorage['auth:signed-in'] = 'true'
```

The header needs to choose "Log in" or "My account" on **every** page, but
loading the SDK on every page would slow the site. So after a successful login
check, the code stores a small flag that the header reads instantly.

- This flag is **only a display hint, never a security check**.
- If someone changes it by hand, the header says "My account", but `/account`
  still runs a real `isAuthenticated()` check and sends them to login.
- If a session expires, the flag is corrected the next time any page calls
  `isAuthenticated()`.

### 4.7 Blocking unsafe redirects: `safeReturnTo(path, fallback)`

`/login?returnTo=…` decides where the user goes after login. Without a check, an
attacker could send people a link like `/login?returnTo=https://evil.com`. They
would log in on the real site and then land on a fake page (an "open
redirect"). This function only allows paths on the same site:

| Input | Result |
|---|---|
| `/user-details?x=1#a` | allowed as-is |
| `//evil.com` | rejected: a browser treats `//` as another site |
| `https://evil.com` | rejected: doesn't start with `/` |
| `/\evil.com` | rejected: some browsers read `\` as `/` |
| `javascript:alert(1)` | rejected |
| empty | the fallback page (`/account`, or `/user-details` on register) |

It also re-parses the path with `new URL()` and checks the domain still matches
the site, as a second safeguard.

### 4.8 Sending logged-out visitors to login: `requireAuth()`

```js
if (await isAuthenticated()) return true;
window.location.replace(`/login?returnTo=${encodeURIComponent(currentPath)}`);
return false;
```

- `replace` (not `assign`) is used, so the protected page doesn't stay in the
  back-button history.
- It **fails closed**: if the check itself breaks (SDK can't load, Auth0
  unreachable, config missing), the visitor is still sent to login rather than
  let through.

### 4.9 Form pre-fill: `prefillForms(container)`

| Form field `name` | Source | Behaviour |
|---|---|---|
| `email` | `user.email` | filled and locked |
| `firstname` | `user.given_name` | filled only if the field is empty |
| `lastname` | `user.family_name` | filled only if the field is empty |
| `userid` | `user.sub` | filled and locked; used by a hidden field |

Fields are found by their `name` attribute, which comes from the **Name** column
in the form's sheet (e.g. `enquiry`). Email and user ID are locked so the form
matches the logged-in account. Name fields are only filled when empty, so the
user's own edits are kept.

### 4.10 `getAccessToken()` (for later)

Not used yet. When you build your own API, set `audience` in the config. Then
call `getAccessToken()` and send the token as `Authorization: Bearer <token>`.
The API checks the token's signature against Auth0's public keys. That's how you
get *real* protection for private data.

## 5. Login block

[`blocks/login/login.js`](./blocks/login/login.js). EDS turns the `Login`
table into `<div class="login">` and runs `decorate(block)`. The variant
`Login (register)` adds the class `register`. In order, the block:

1. **Checks for the variant:** `isRegister = block.classList.contains('register')`.
2. **Keeps the intro text:** moves anything typed in the table cells into
   `.login-intro`. Empty cells are ignored, so the table can have any number of
   rows.
3. **Builds the layout:** a status line with `role="status"` and
   `aria-live="polite"` so screen readers announce messages, plus an empty area
   for buttons.
4. **Stops if not configured:** if `isAuthConfigured()` is false, shows
   "Sign-in is not available yet" and stops.
5. **Works out the return page:** from `?returnTo=`, checked by `safeReturnTo`.
   The default is `/user-details` on register and `/account` on login.
6. **Finishes a login if one is in progress:** `handleRedirectCallback()`.
   - Success → "Signing you in…", then go to `returnTo`.
   - Error → show "Sign-in failed: …" and continue.
7. **Already logged in?** Shows "You are signed in as …" with **Go to my
   account** and **Log out**.
8. **Otherwise** shows the two buttons:
   - Login page: **Log in** (main), **Create account** (secondary).
   - Register page: **Create account** (main), **Log in** (secondary).
   - "Create account" on the login page still sends new users to
     `/user-details` afterwards.

`createButton()` disables the button on click to stop double submits, and
re-enables it if something fails.

Every user-supplied value (name, email, error messages) is written with
`textContent`, never `innerHTML`. A name like `<script>` is shown as plain text
and can't run.

## 6. Account block

[`blocks/account/account.js`](./blocks/account/account.js):

1. Keeps any intro text from the table.
2. `await requireAuth()`: if not logged in, the visitor is sent to
   `/login?returnTo=/account` and the block stops.
3. Builds the profile:
   - **Avatar** from `user.picture`, with `referrerPolicy = 'no-referrer'` so
     the image host (for example Gravatar) doesn't see which page you were on.
   - **"Welcome, {first name}"** heading.
   - A list of **Name**, **Email** and **Email verified**; empty values are
     skipped.
4. Adds the buttons: **Update my details** (goes to `registerReturnPath`) and
   **Log out**.

## 7. Page gate (`Auth: required`)

In [`scripts/scripts.js`](./scripts/scripts.js), `loadPage()`:

```js
const authRequired = getMetadata('auth').toLowerCase() === 'required';
if (authRequired) {
  const { requireAuth } = await import('./auth.js');
  if (!(await requireAuth())) return; // stop: nothing is drawn
}
await loadEager(document);
await loadLazy(document);
if (authRequired) prefillForms(main); // after the form block has loaded
loadDelayed();
```

- The page's `Metadata` table row `Auth | required` becomes
  `<meta name="auth" content="required">`. The comparison ignores case.
- The check runs **before anything is drawn**. EDS keeps the page hidden until
  it adds the `appear` class, so logged-out visitors see a blank page while
  they're redirected, never a flash of the content.
- Pre-fill runs **after** `loadLazy`, because the form block builds its fields
  asynchronously from its sheet.
- Pages without the metadata aren't affected at all: no extra import and no
  SDK.

## 8. Header link

`decorateAuthLink()` in [`blocks/header/header.js`](./blocks/header/header.js):

- If login isn't configured, it does nothing.
- It finds the third nav section (`.nav-tools`), or creates it if missing, and
  adds:
  - **My account** → `/account`, if the session hint is set;
  - **Log in** → `/login`, otherwise.
- It reads only the localStorage flag, so it costs nothing and **never loads the
  SDK**, keeping Lighthouse scores intact.

## 9. End-to-end flow

Example: a new user registers.

```mermaid
sequenceDiagram
    participant U as User
    participant R as /register (login block)
    participant A as Auth0
    participant L as /login (login block)
    participant D as /user-details
    U->>R: opens /register
    R->>R: loads SDK, not logged in → shows "Create account"
    U->>R: clicks Create account
    R->>A: redirect /authorize (PKCE challenge, state, nonce, screen_hint=signup)
    U->>A: enters email + password
    A->>L: redirect /login?code=…&state=…
    L->>A: POST /oauth/token (code + code_verifier)
    A-->>L: ID token, access token, refresh token
    L->>L: check tokens, save them, set hint, clean the URL
    L->>D: location.replace('/user-details')
    D->>D: Auth: required → requireAuth() passes
    D->>D: form loads → prefillForms fills name/email, locks email
```

Later visits: the header shows "My account" straight away from the hint.
`/account` loads the SDK, finds the cached tokens (renewing them if needed) and
shows the profile without asking Auth0 to log in again.

## 10. Security model

**Handled well:**

- **Passwords** never reach the site or the form's sheet; only Auth0 sees them.
- **PKCE**: an intercepted login code is useless without the verifier.
- **`state` and `nonce`** block forged or replayed login responses.
- **Exact redirect addresses**: Auth0 only sends codes to the allowed URLs.
- **Rotating refresh tokens**: each refresh token works once, and if an old one
  is reused Auth0 cancels the whole set.
- **No open redirects**, thanks to `safeReturnTo`.
- **No XSS from profile data**: everything is written with `textContent`.
- **The SDK is served from the site's own domain**, so a compromised outside
  CDN can't inject code. The existing Content-Security-Policy in
  [`head.html`](./head.html) (`strict-dynamic` with a nonce) still applies.

**Limits to know about:**

| Limit | What it means |
|---|---|
| `Auth: required` only redirects in the browser | The page's HTML, including `.plain.html`, can still be fetched directly. Don't put secret content in pages; serve private data from an API that checks the token. |
| Tokens are stored in localStorage | If someone managed to inject a script into the site (XSS), it could read them. That's why the code avoids `innerHTML` with user data, and why the CSP matters. |
| Form submissions go to a Google Sheet | The sheet doesn't check who submitted. The locked email and user ID can still be changed by a determined user with browser tools. For data you must trust, post to an API that checks the access token. |

## 11. Performance

| Page | Extra cost |
|---|---|
| Ordinary pages | about 0: only `auth.js` (small) for the header flag; no SDK |
| `/login`, `/register`, `/account`, `Auth: required` pages | +237 KB for the SDK (much less over the network, since it's compressed); loaded once, then cached by the browser |

## 12. Auth0 setup

1. Create a tenant at auth0.com (the free plan is enough).
2. **Applications → Create Application → Single Page Application.** Put its
   **Domain** and **Client ID** in [`scripts/auth-config.js`](./scripts/auth-config.js).
3. On the application's **URLs** tab, add one entry per environment
   (localhost, `main` on `aem.page` and `aem.live`, any feature branch), then
   click **Save**:

   | Field | Format | Example |
   |---|---|---|
   | Allowed Callback URLs | `<origin>/login` | `https://main--aem-eds--ashoktirumalla.aem.page/login` |
   | Allowed Logout URLs | `<origin>/` | `https://main--aem-eds--ashoktirumalla.aem.page/` |
   | Allowed Web Origins | `<origin>` | `https://main--aem-eds--ashoktirumalla.aem.page` |
   | Allowed Origins (CORS) | `<origin>` | `https://main--aem-eds--ashoktirumalla.aem.page` |

4. **Settings** tab → turn on **Allow Refresh Token Rotation**, then **Save**.
   Without it, users are logged out on every page load.
5. **Authentication → Database → Username-Password-Authentication:**
   - **Disable Sign Ups** must be off, so people can register.
   - **Requires Username:** off (recommended), so users sign up with email
     only.
   - **Applications** tab: the site's application must be toggled on.
   - **Authentication Methods → Password:** use a strong password policy, and
     turn on password history and dictionary checks.
6. **Security → Attack Protection:** turn on brute-force protection, suspicious
   IP throttling, breached password detection and bot detection, as available
   on the plan. Turn on two-step login (MFA) if wanted.
7. Leave **Non-Verifiable Callback URI End-User Confirmation** on (it adds a
   consent prompt for localhost logins). **Quickstart** and **Publish To Okta**
   aren't needed.

## 13. Content authoring

Content comes from Google Drive. Each block is a table whose first row holds the
block name. The code adds all buttons and profile details, so don't add links or
buttons inside these tables. Preview each document with **Sidekick → Preview**,
then publish it with **Sidekick → Publish**.

| Document | Table | Notes |
|---|---|---|
| `login` | `Login` + optional intro row | Log in (main) and Create account buttons |
| `register` | `Login (register)` + optional intro row | Must be `Login (register)`, not `Register`; a `Register` block doesn't exist |
| `account` | `Account` + optional intro row | Redirects logged-out visitors to `/login` |
| `user-details` (or any protected page) | `Metadata` with the row `Auth \| required` | Put the Metadata table at the very bottom of the document |

Optional changes to the form's sheet (`enquiry`):

- Add the row `userid | hidden` above `submit`, so submissions record the Auth0
  user ID.
- Keep the field names `firstname`, `lastname` and `email`; pre-fill depends on
  them.

To check what was previewed, open
`https://main--aem-eds--ashoktirumalla.aem.page/<page>.plain.html`. You should
see `class="login"`, `class="login register"` or `class="account"`.

## 14. Common changes

| You want to… | Change |
|---|---|
| Protect another page | Add `Auth \| required` to its Metadata table and preview it |
| Change where new users land | `registerReturnPath` in [`scripts/auth-config.js`](./scripts/auth-config.js) |
| Pre-fill another field | Add a line to `PREFILL_FIELDS` in [`scripts/auth.js`](./scripts/auth.js), e.g. `phone: (u) => u.phone_number`, and use the same Name in the sheet |
| Add "Continue with Google" | Turn on `google-oauth2` under the app's **Connections** in Auth0; no code change |
| Call your own secure API | Set `audience`, call `getAccessToken()`, and have the API check the token's signature against Auth0's public keys |
| Add a new environment or branch | Add its URLs to Auth0 (section 12, step 3) |
| Upgrade the SDK | Replace `scripts/vendor/auth0-spa-js.min.js` with the new `auth0-spa-js.production.js` from `cdn.auth0.com`, keeping the licence header |

## 15. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Sign-in is not available yet" | `domain` or `clientId` in `auth-config.js` are still placeholders |
| Page looks empty, no buttons | The table's first row is misspelled (e.g. `Register`); use `Login`, `Login (register)` or `Account`, then preview again |
| Auth0 shows "Callback URL mismatch" | The current site's `<origin>/login` isn't in **Allowed Callback URLs** |
| Auth0 shows "no connections enabled for the client" | Turn on the application under the database connection's **Applications** tab |
| Logged out after every page change | Turn on **Refresh Token Rotation**, and add the site to **Allowed Web Origins** and **Allowed Origins (CORS)** |
| Log out errors on Auth0 | `<origin>/` is missing from **Allowed Logout URLs** |
| Protected page isn't redirecting | The `Auth \| required` metadata is missing or wasn't previewed; check the page source for `<meta name="auth">` |
| Form fields aren't pre-filled | The field names in the sheet must be `email`, `firstname`, `lastname` or `userid` |
