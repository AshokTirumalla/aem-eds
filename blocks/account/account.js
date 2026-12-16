import {
  authConfig,
  getUser,
  logout,
  requireAuth,
} from '../../scripts/auth.js';

function addRow(list, label, value) {
  if (!value) return;
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  list.append(dt, dd);
}

/**
 * Account block: shows the signed-in user's profile and sends anonymous visitors to log in.
 * Authored cells become intro content.
 * @param {Element} block the block element
 */
export default async function decorate(block) {
  const intro = document.createElement('div');
  intro.className = 'account-intro';
  block.querySelectorAll(':scope > div > div').forEach((cell) => {
    if (cell.textContent.trim()) intro.append(...cell.childNodes);
  });
  block.replaceChildren();

  if (!(await requireAuth())) return;
  const user = await getUser();

  const profile = document.createElement('div');
  profile.className = 'account-profile';

  if (user.picture) {
    const avatar = document.createElement('img');
    avatar.src = user.picture;
    avatar.alt = '';
    avatar.width = 72;
    avatar.height = 72;
    avatar.referrerPolicy = 'no-referrer';
    avatar.className = 'account-avatar';
    profile.append(avatar);
  }

  const heading = document.createElement('h2');
  heading.textContent = `Welcome, ${user.given_name || user.nickname || user.email}`;
  profile.append(heading);

  const details = document.createElement('dl');
  addRow(details, 'Nick Name', user.nickname);
  addRow(details, 'Email', user.email);
  if (user.email) addRow(details, 'Email verified', user.email_verified ? 'Yes' : 'No – check your inbox');
  profile.append(details);

  const actions = document.createElement('div');
  actions.className = 'account-actions';
  const edit = document.createElement('a');
  edit.className = 'button primary';
  edit.href = authConfig.registerReturnPath;
  edit.textContent = 'User details';
  const logoutButton = document.createElement('button');
  logoutButton.type = 'button';
  logoutButton.className = 'button secondary';
  logoutButton.textContent = 'Log out';
  logoutButton.addEventListener('click', () => {
    logoutButton.disabled = true;
    logout();
  });
  actions.append(edit, logoutButton);

  block.append(...(intro.childNodes.length ? [intro] : []), profile, actions);
}
