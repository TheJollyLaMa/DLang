'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { verifyMessage, getAddress } = require('ethers');
const { writeDurableJSON } = require('./durable-json.cjs');
const { exactOrigin } = require('./cors.cjs');

// Public community calendar. Reads are open; one admin signature publishes the
// whole public calendar document (no payment, no contract call).
async function createCalendarService({ storePath, admins, origins, seed = null, now = Date.now }) {
  const { parseCalendar, isCalendarAdmin } = await import('../public/dlang/calendar-model.mjs');
  const { hashJSON } = await import('../public/dlang/steward.mjs');
  if (!storePath || !path.isAbsolute(storePath)) throw Error('Calendar service needs an absolute store path.');
  if (!Array.isArray(origins) || !origins.length) throw Error('Calendar service needs allowed origins.');
  origins.forEach(exactOrigin);
  admins = [...new Set(admins.map(value => getAddress(value)))];
  if (!admins.length) throw Error('Calendar service needs at least one admin wallet.');
  let state;
  try { state = JSON.parse(await fs.readFile(storePath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { ...parseCalendar(seed || { version: 1, timeZone: 'UTC', entries: [] }), updatedAt: null, updatedBy: null };
  }
  state = { ...parseCalendar(state), updatedAt: state.updatedAt || null, updatedBy: state.updatedBy || null };
  await writeDurableJSON(storePath, state);
  const nonces = new Map();
  let queue = Promise.resolve();
  const list = () => ({ ...structuredClone(state), persistence: 'operator-store', admins });
  function challenge({ address, origin, bodyHash }, requestOrigin = origin) {
    if (!origins.includes(origin) || origin !== requestOrigin || !isCalendarAdmin(admins, address)
      || !/^[a-f0-9]{64}$/.test(bodyHash || '')) throw Error('Only a calendar admin wallet can publish the community calendar.');
    for (const [key, value] of nonces) if (value.expires <= now()) nonces.delete(key);
    if (nonces.size >= 100) throw Error('Calendar authorization queue is full; retry later.');
    const nonce = randomBytes(24).toString('hex'), expires = now() + 120000;
    const message = ['DLang community calendar publish — no payment',
      `Wallet: ${address.toLowerCase()}`, `Origin: ${origin}`,
      `Calendar SHA-256: ${bodyHash}`, `Nonce: ${nonce}`, `Expires: ${new Date(expires).toISOString()}`].join('\n');
    nonces.set(nonce, { address: address.toLowerCase(), bodyHash, expires, message });
    return { nonce, message };
  }
  async function publish({ nonce, signature, calendar }) {
    const auth = nonces.get(nonce);
    if (!auth || auth.expires <= now()) throw Error('Calendar authorization expired or was already used.');
    const parsed = parseCalendar(calendar);
    if (await hashJSON(parsed) !== auth.bodyHash || verifyMessage(auth.message, signature).toLowerCase() !== auth.address) {
      throw Error('Signature does not match this exact calendar.');
    }
    nonces.delete(nonce);
    const next = { ...parsed, updatedAt: new Date(now()).toISOString(), updatedBy: auth.address };
    await writeDurableJSON(storePath, next);
    state = next;
    return list();
  }
  return { list, challenge, submit(body) {
    const result = queue.then(() => publish(body));
    queue = result.catch(() => {});
    return result;
  } };
}

async function handleCalendarRequest(req, res, service, origins = []) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname !== '/api/calendar' && !pathname.startsWith('/api/calendar/')) return false;
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!service) { send(503, { error: 'The hosted community calendar is not configured here; showing the published file instead.' }); return true; }
  try {
    if (pathname === '/api/calendar' && req.method === 'GET') { send(200, service.list()); return true; }
    if (req.method !== 'POST' || !['/api/calendar/challenge', '/api/calendar/publish'].includes(pathname)) { send(405, { error: 'Unsupported calendar endpoint.' }); return true; }
    if (!origins.includes(req.headers.origin) || req.headers['content-type'] !== 'application/json') throw Error('Allowed-origin JSON request required.');
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 512 * 1024) throw Error('Calendar request exceeds limit.'); chunks.push(chunk); }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    send(200, pathname.endsWith('/challenge') ? service.challenge(body, req.headers.origin) : await service.submit(body));
  } catch (error) { send(400, { error: error.message }); }
  return true;
}

module.exports = { createCalendarService, handleCalendarRequest };
