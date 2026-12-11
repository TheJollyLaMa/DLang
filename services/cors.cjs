'use strict';
// The GitHub Pages build calls the hosted API cross-origin. Only exact,
// credential-free origins are allowed; signed messages still name the origin.
const PAGES_ORIGIN = 'https://thejollylama.github.io';

function exactOrigin(value) {
  const url = new URL(value);
  if (url.origin !== value || !['https:', 'http:'].includes(url.protocol)
    || url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw Error(`Allowed origins must be exact HTTPS origins (localhost for testing): ${value}`);
  }
  return value;
}

function publicOrigins(primary, extra = '') {
  const list = [primary, PAGES_ORIGIN, ...String(extra || '').split(',')].map(value => value?.trim()).filter(Boolean);
  return [...new Set(list.map(exactOrigin))];
}

const CORS_PATHS = ['/api/words', '/api/voice-rewards', '/api/calendar', '/api/artwork-reviews'];

// Returns true when the request was a preflight and has been answered.
function applyCors(req, res, origins = []) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (!CORS_PATHS.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))) return false;
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  const allowed = typeof origin === 'string' && origins.includes(origin);
  if (allowed) res.setHeader('Access-Control-Allow-Origin', origin);
  if (req.method !== 'OPTIONS') return false;
  if (!allowed) { res.writeHead(403, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'Origin not allowed.' })); return true; }
  res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '600' });
  res.end();
  return true;
}

module.exports = { PAGES_ORIGIN, exactOrigin, publicOrigins, applyCors };
