/**
 * Public Auth0 settings for the "Single Page Application" registered in the Auth0 dashboard.
 * These values are not secrets. Never put a client secret or management API token here:
 * every committed file is publicly served.
 */
export default {
  domain: 'dev-xbyjht67kye3azet.us.auth0.com',
  clientId: 'HW0EMDUWJPRvlwo7pKVgwotRkypt9mto',
  // Optional: identifier of an Auth0 API, only needed when calling your own backend with tokens.
  audience: '',
  loginPath: '/login',
  accountPath: '/account',
  // where new users land after creating an account, to complete their profile
  registerReturnPath: '/user-details',
};
