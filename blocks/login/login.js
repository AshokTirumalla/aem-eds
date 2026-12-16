import {
  authConfig,
  getUser,
  handleRedirectCallback,
  isAuthConfigured,
  isAuthenticated,
  login,
  logout,
  safeReturnTo,
} from '../../scripts/auth.js';

function createButton(label, variant, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button ${variant}`;
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await onClick();
    } catch (e) {
      button.disabled = false;
      // eslint-disable-next-line no-console
      console.error('Auth action failed', e);
    }
  });
  return button;
}

function setStatus(status, message, type = 'info') {
  status.textContent = message;
  status.dataset.type = type;
  status.hidden = !message;
}

function renderSignedIn(actions, status, user) {
  setStatus(status, `You are signed in as ${user?.name || user?.email || 'a registered user'}.`, 'success');
  const account = document.createElement('a');
  account.className = 'button primary';
  account.href = authConfig.accountPath;
  account.textContent = 'Go to my account';
  actions.replaceChildren(account, createButton('Log out', 'secondary', logout));
}

function renderSignedOut(actions, returnTo, isRegister) {
  const loginButton = createButton('Log in', isRegister ? 'secondary' : 'primary', () => login({ returnTo }));
  const signupButton = createButton('Create account', isRegister ? 'primary' : 'secondary', () => login({
    returnTo: isRegister ? returnTo : authConfig.registerReturnPath,
    signup: true,
  }));
  const buttons = isRegister ? [signupButton, loginButton] : [loginButton, signupButton];
  actions.replaceChildren(...buttons);
}

/**
 * Login block. Authored cells become intro content; add the `register` variant
 * to make account creation the primary action.
 * @param {Element} block the block element
 */
export default async function decorate(block) {
  const isRegister = block.classList.contains('register');

  const intro = document.createElement('div');
  intro.className = 'login-intro';
  block.querySelectorAll(':scope > div > div').forEach((cell) => {
    if (cell.textContent.trim() || cell.querySelector('picture, img')) intro.append(...cell.childNodes);
  });

  const status = document.createElement('p');
  status.className = 'login-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'login-actions';

  block.replaceChildren(...(intro.childNodes.length ? [intro] : []), status, actions);

  if (!isAuthConfigured()) {
    setStatus(status, 'Sign-in is not available yet. Please try again later.', 'error');
    // eslint-disable-next-line no-console
    console.warn('Auth0 is not configured. Update /scripts/auth-config.js.');
    return;
  }

  const requested = new URLSearchParams(window.location.search).get('returnTo');
  const defaultReturn = isRegister ? authConfig.registerReturnPath : authConfig.accountPath;
  const returnTo = safeReturnTo(requested, defaultReturn);

  try {
    const result = await handleRedirectCallback();
    if (result.handled && !result.error) {
      setStatus(status, 'Signing you in…');
      window.location.replace(result.returnTo);
      return;
    }
    if (result.error) setStatus(status, `Sign-in failed: ${result.error}`, 'error');

    if (await isAuthenticated()) {
      renderSignedIn(actions, status, await getUser());
      return;
    }
  } catch (e) {
    setStatus(status, 'Sign-in is unavailable right now. Please try again later.', 'error');
    // eslint-disable-next-line no-console
    console.error('Auth initialisation failed', e);
  }

  renderSignedOut(actions, returnTo, isRegister);
}
