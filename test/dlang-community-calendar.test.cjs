const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Wallet } = require('ethers');
const { createCalendarService } = require('../services/community-calendar.cjs');
const { createServer } = require('../index');
const PAGES = 'https://thejollylama.github.io';

test('community calendar: open reads, admin-only signed publish bound to the exact public calendar', async t => {
  const admin = Wallet.createRandom(), stranger = Wallet.createRandom();
  const storePath = path.join(__dirname, `.calendar-test-${admin.address}.json`);
  t.after(() => fs.rm(storePath, { force: true }));
  const seed = JSON.parse(await fs.readFile(path.join(__dirname, '../public/dlang/community-calendar.json'), 'utf8'));
  const service = await createCalendarService({ storePath, admins: [admin.address], origins: ['http://localhost', PAGES], seed });
  const server = createServer({ calendarService: service, publicOrigins: ['http://localhost', PAGES] });
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const initial = await (await fetch(`${base}/api/calendar`, { headers: { origin: PAGES } })).json();
  assert.equal(initial.entries.length, seed.entries.length);
  assert.deepEqual(initial.admins, [admin.address]);

  const { hashJSON } = await import('../public/dlang/steward.mjs');
  const { parseCalendar, presetEntry } = await import('../public/dlang/calendar-model.mjs');
  const pinning = { ...presetEntry('ipfs-pinning', '2026-12-20'), status: 'published',
    cids: ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3fu6cqzrzckwl2gfv36qoqzwa'] };
  const calendar = parseCalendar({ version: 1, timeZone: 'UTC', entries: [...initial.entries, pinning] });
  const post = (route, body) => fetch(`${base}/api/calendar/${route}`, { method: 'POST',
    headers: { origin: PAGES, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const bodyHash = await hashJSON(calendar);
  assert.equal((await post('challenge', { address: stranger.address, origin: PAGES, bodyHash })).status, 400);
  const challenge = await (await post('challenge', { address: admin.address, origin: PAGES, bodyHash })).json();
  assert.match(challenge.message, /^DLang community calendar publish — no payment/);
  const tampered = { ...calendar, entries: calendar.entries.map(entry => ({ ...entry, title: 'Changed' })) };
  assert.equal((await post('publish', { nonce: challenge.nonce, calendar: tampered, signature: await admin.signMessage(challenge.message) })).status, 400);
  const draft = { ...calendar, entries: [{ ...pinning, id: 'draft-1', status: 'draft' }] };
  assert.match((await (await post('publish', { nonce: challenge.nonce, calendar: draft, signature: 'x' })).json()).error, /Drafts stay with the admin/);
  const published = await post('publish', { nonce: challenge.nonce, calendar, signature: await admin.signMessage(challenge.message) });
  assert.equal(published.status, 200);
  assert.equal((await published.json()).updatedBy, admin.address.toLowerCase());
  assert.equal((await post('publish', { nonce: challenge.nonce, calendar, signature: await admin.signMessage(challenge.message) })).status, 400);
  const restarted = await createCalendarService({ storePath, admins: [admin.address], origins: [PAGES] });
  assert.ok(restarted.list().entries.some(entry => entry.id === pinning.id && entry.cids.length === 1));
  const unavailable = createServer();
  unavailable.listen(0, '127.0.0.1'); await new Promise(resolve => unavailable.once('listening', resolve));
  t.after(() => new Promise(resolve => unavailable.close(resolve)));
  assert.equal((await fetch(`http://127.0.0.1:${unavailable.address().port}/api/calendar`)).status, 503);
});
