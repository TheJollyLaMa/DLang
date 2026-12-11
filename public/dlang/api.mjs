// The hosted DLang service keeps the shared word library and calendar. Pages
// and other static copies call it cross-origin; the hosted page and local
// development servers use their own origin.
export const HOSTED_API = 'https://dlang-stewards.onrender.com';
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export function apiBase(location = globalThis.location) {
  if (!location?.hostname || LOCAL.includes(location.hostname) || location.hostname.endsWith('.onrender.com')) return '';
  return HOSTED_API;
}
export const apiURL = (path, location) => `${apiBase(location)}${path}`;
// Private conversation only runs on the page that serves its API.
export const sameOriginAPI = location => apiBase(location) === '';
