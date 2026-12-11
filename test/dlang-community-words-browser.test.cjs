const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Wallet } = require('ethers');
const { chromium } = require('playwright');
const { createServer } = require('../index');
const { createWordService } = require('../services/community-words.cjs');
const { openTool } = require('./learning-tools.cjs');
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3fu6cqzrzckwl2gfv36qoqzwa';

test('scene hearing exposes compact WORD flow; fixture recording publishes unreviewed, feedback and stop are guarded', async t => {
  const author = Wallet.createRandom(), listener = Wallet.createRandom();
  const storePath = path.join(__dirname, `.word-browser-${author.address}.json`);
  const options = {};
  const server = createServer(options);
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  options.wordOrigin = base;
  options.wordService = createWordService({ storePath, origin: base,
    roster: { format: 'dlang-reviewed-pilot-roster', version: 1, authorization: false, maximumEntrants: 8,
      members: [{ label: 'fixture author', walletAddress: author.address }, { label: 'fixture listener', walletAddress: listener.address }] } });
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close(); await new Promise(resolve => server.close(resolve));
    await fs.rm(storePath, { force: true }); await fs.rm(`${storePath}.pending`, { force: true });
  });
  const context = await browser.newContext({ viewport: { width: 375, height: 900 }, reducedMotion: 'reduce' });
  await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let wallet = author;
  await page.exposeFunction('wordTestAddress', () => wallet.address);
  await page.exposeFunction('wordTestSign', message => wallet.signMessage(message));
  await page.goto(base + '/dlang.html');
  await openTool(page, 'week');
  await page.click('#study-tab');
  await page.getByRole('button', { name: /Flag or record/ }).first().click();
  await page.locator('#voice-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#voice-dialog > details').evaluate(node => node.open), false);
  assert.match(await page.locator('#voice-title').textContent(), /·/);
  await page.keyboard.press('Escape');
  await page.evaluate(async cid => {
    const { mountAudio } = await import('./dlang/audio.mjs');
    const { createWordClient } = await import('./dlang/community-words.mjs');
    const { createVoiceRewardClient } = await import('./dlang/voice-rewards.mjs');
    const { digest } = await import('./dlang/storage.mjs');
    const scene = { sceneId: 'browser-word-scene', sceneVersion: '1', level: 1, title: 'Browser chair', concepts: ['chair'], scene: { chair: true } };
    window.__captures = 0; window.__uploads = 0; window.__paused = 0; window.__blocked = false;
    const bytes = new Blob(['fixture-word-bytes'], { type: 'audio/webm' });
    navigator.mediaDevices.getUserMedia = async () => { window.__captures++; return { getTracks: () => [{ stop() {} }] }; };
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable({ data: bytes }); void this.onstop(); }
    };
    window.AudioContext = class {
      async decodeAudioData() { return { duration: .25 }; }
      async close() {}
    };
    window.Audio = class {
      async play() { window.__played = true; }
      pause() { window.__paused++; }
    };
    const words = createWordClient({ signer: async () => ({ getAddress: window.wordTestAddress, signMessage: window.wordTestSign }) });
    const rewards = createVoiceRewardClient({ signer: async () => ({ getAddress: window.wordTestAddress, signMessage: window.wordTestSign }) });
    window.__wordAudio = mountAudio({ words, rewards, getSceneContext: () => scene, getBlocked: () => window.__blocked,
      openDialog: id => document.getElementById(id).showModal(),
      ipfs: { upload: async blob => { window.__uploads++; return { cid, uri: `ipfs://${cid}`, sha256: await digest(blob) }; }, read: async () => bytes } });
    await window.__wordAudio.openWord('en', 'chair', scene);
  }, CID);
  assert.equal(await page.evaluate(() => window.__captures), 0);
  await page.fill('#voice-speaker', author.address);
  await page.fill('#voice-dialect', 'Fixture dialect');
  await page.click('#voice-record');
  await page.waitForTimeout(250);
  await page.click('#voice-record');
  await page.waitForFunction(() => !document.getElementById('voice-preview').disabled);
  await page.click('#voice-publish');
  assert.match(await page.locator('#voice-status').textContent(), /consent first/);
  assert.equal(await page.evaluate(() => window.__uploads), 0);
  await page.check('#voice-consent');
  await page.click('#voice-publish');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('UNREVIEWED'));
  const saved = (await (await fetch(base + '/api/words')).json()).records[0];
  assert.equal(saved.payload.voice.speaker, author.address);
  assert.equal(saved.payload.profile.nativeSpeakerDeclared, false);
  assert.equal(saved.payload.scene.sceneId, 'browser-word-scene');
  assert.equal(saved.review.status, 'unreviewed');
  assert.equal(saved.feedback.length, 0);
  assert.equal((await (await fetch(base + '/api/words')).json()).flags.length, 0, 'publication never invents a pronunciation flag');
  await page.evaluate(() => new Promise(resolve => {
    const dialog = document.getElementById('voice-dialog');
    dialog.addEventListener('close', resolve, { once: true }); dialog.close();
  }));
  await page.evaluate(() => window.__wordAudio.playWord('en', 'chair', { sceneId: 'browser-word-scene', sceneVersion: '1', level: 1, title: 'Browser chair', concepts: ['chair'], scene: { chair: true } }));
  assert.match(await page.locator('#audio-status').textContent(), /Fixture dialect.*unreviewed.*learner.*no earnings/);
  await page.evaluate(() => window.__wordAudio.stopNarration());
  assert.ok(await page.evaluate(() => window.__paused) > 0);
  wallet = listener;
  await page.evaluate(() => window.__wordAudio.openWord('en', 'chair'));
  await page.click('#voice-up');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('feedback saved'));
  assert.equal((await (await fetch(base + '/api/words')).json()).records[0].feedback.length, 1);
  await page.click('#voice-up');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('feedback saved'));
  assert.equal((await (await fetch(base + '/api/words')).json()).records[0].feedback.length, 1);
  await page.click('#voice-flag');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('flagged'));
  await page.evaluate(() => { window.__blocked = true; });
  const captures = await page.evaluate(() => window.__captures);
  await page.click('#voice-record');
  assert.equal(await page.evaluate(() => window.__captures), captures);
  assert.match(await page.locator('#voice-status').textContent(), /disabled during scored/);
  await page.evaluate(() => window.__wordAudio.playWord('en', 'chair'));
  assert.equal((await (await fetch(base + '/api/words')).json()).payments, false);
  await page.evaluate(() => {
    window.__blocked = false;
    window.dispatchEvent(new CustomEvent('dlang:private-audio', { detail: { active: true } }));
  });
  await page.click('#voice-record');
  assert.equal(await page.evaluate(() => window.__captures), captures);
  await page.evaluate(() => {
    window.__played = false;
    return window.__wordAudio.playWord('en', 'chair');
  });
  assert.equal(await page.evaluate(() => window.__played), false);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('dlang:private-audio', { detail: { active: false } })));
  assert.deepEqual(errors, []);
});

test('GitHub Pages copy: lamp word publishes through the hosted API in 2 signatures, a failed read-back retry reuses the upload, calendars work', async t => {
  const PAGES = 'https://thejollylama.github.io', HOSTED = 'https://dlang-stewards.onrender.com';
  const { createCalendarService } = require('../services/community-calendar.cjs');
  const author = Wallet.createRandom();
  const storePath = path.join(__dirname, `.word-pages-${author.address}.json`), calendarPath = `${storePath}.calendar`;
  const roster = { format: 'dlang-reviewed-pilot-roster', version: 1, authorization: false, maximumEntrants: 8,
    members: [{ label: 'fixture author', walletAddress: author.address }] };
  const seed = JSON.parse(await fs.readFile(path.join(__dirname, '../public/dlang/community-calendar.json'), 'utf8'));
  const server = createServer({ publicOrigins: [HOSTED, PAGES], wordOrigin: HOSTED,
    wordService: createWordService({ storePath, origin: HOSTED, origins: [HOSTED, PAGES], roster }),
    calendarService: createCalendarService({ storePath: calendarPath, admins: [author.address], origins: [HOSTED, PAGES], seed }) });
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close(); await new Promise(resolve => server.close(resolve));
    for (const file of [storePath, `${storePath}.pending`, calendarPath]) await fs.rm(file, { force: true });
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const external = [], signed = [], uploads = [], bytes = Buffer.from('fixture-lamp-bytes');
  let gatewayReady = false;
  const cors = { 'access-control-allow-origin': '*' };
  const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === PAGES && url.pathname.startsWith('/DLang/')) {
      const file = path.join(__dirname, '../public', decodeURIComponent(url.pathname.slice('/DLang/'.length)) || 'index.html');
      try { return await route.fulfill({ body: await fs.readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream' }); }
      catch { return route.fulfill({ status: 404, body: 'missing' }); }
    }
    // The hosted API runs locally; responses carry the real CORS headers of index.js.
    if (url.origin === HOSTED && url.pathname.startsWith('/api/')) {
      return route.fulfill({ response: await route.fetch({ url: base + url.pathname + url.search }) });
    }
    // Existing ENS artwork lookup on wallet connect (personal.mjs): answer "no ENS name".
    if (url.origin === 'https://ethereum-rpc.publicnode.com') return route.fulfill({ headers: cors, json: { jsonrpc: '2.0', id: route.request().postDataJSON()?.id ?? 1, result: '0x' } });
    if (url.origin === 'https://decentbusking.onrender.com' && url.pathname === '/health') return route.fulfill({ headers: cors, json: { ok: true, ipfsProvider: 'pinata' } });
    if (url.origin === 'https://decentbusking.onrender.com' && url.pathname === '/api/ipfs/submission-upload-url') {
      const body = route.request().postDataJSON();
      assert.equal(body.origin, PAGES);
      return route.fulfill({ headers: cors, json: { url: 'https://uploads.pinata.cloud/v3/files/fixture-signed' } });
    }
    if (url.origin === 'https://uploads.pinata.cloud') { uploads.push(url.pathname); return route.fulfill({ headers: cors, json: { data: { cid: CID } } }); }
    if (url.pathname === `/ipfs/${CID}` && ['https://gateway.pinata.cloud', 'https://ipfs.io', 'https://dweb.link'].includes(url.origin)) {
      return gatewayReady && url.origin === 'https://gateway.pinata.cloud'
        ? route.fulfill({ headers: { ...cors, 'content-type': 'audio/webm' }, body: bytes })
        : route.fulfill({ status: 429, headers: cors, body: 'Too Many Requests' });
    }
    external.push(url.href); return route.abort();
  });
  await context.exposeFunction('pagesSign', hex => {
    const message = Buffer.from(hex.slice(2), 'hex').toString('utf8');
    signed.push(message.split('\n')[0]);
    assert.match(message, /Origin: https:\/\/thejollylama\.github\.io/);
    return author.signMessage(message);
  });
  await context.addInitScript(address => {
    const provider = { request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
      if (method === 'eth_chainId') return '0x2105';
      if (method === 'personal_sign') return window.pagesSign(params[0]);
      throw Error(`Forbidden wallet operation: ${method}`);
    }, on() {}, removeListener() {} };
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: {
      info: { uuid: 'pages-fixture', name: 'Pages fixture', rdns: 'org.example.pages', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }, provider } })));
  }, author.address);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${PAGES}/DLang/dlang.html`);
  await page.waitForFunction(() => !document.querySelector('decent-header')?.shadowRoot?.querySelector('wallet-connect')?.shadowRoot?.querySelector('#connect')?.disabled);
  assert.equal(await page.locator('decent-header wallet-connect #status').textContent(), '', 'idle header carries no "Connect only when you choose" line');
  await page.locator('decent-header wallet-connect #connect').click();
  await page.waitForFunction(() => document.getElementById('wallet-state').textContent.includes('Wallet connected'));

  await openTool(page, 'library');
  const lamp = await page.evaluate(async () => {
    const { YEAR_LIBRARY } = await import('./dlang/library.mjs');
    const index = YEAR_LIBRARY.findIndex(scene => scene.targets.some(target => target.concept === 'lamp'));
    return { day: Math.floor(index / 3) + 1, slot: index % 3, id: YEAR_LIBRARY[index].targets.find(target => target.concept === 'lamp').id };
  });
  await page.evaluate(() => {
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['fixture-lamp-bytes'], { type: 'audio/webm' }) }); void this.onstop(); }
    };
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.AudioContext = class { async decodeAudioData() { return { duration: .6 }; } async close() {} };
    window.Audio = class { async play() { window.__played = (window.__played || 0) + 1; } pause() {} };
    speechSynthesis.speak = () => {};
  });
  await page.selectOption('#library-slot', String(lamp.slot));
  await page.fill('#library-day', String(lamp.day));
  await page.locator('#library-day').dispatchEvent('change');
  await page.locator(`#library-preview [data-target="${lamp.id}"]`).click();
  await page.locator('#library-word + button').click();
  await page.locator('#voice-dialog[open]').waitFor();
  assert.match(await page.locator('#voice-title').textContent(), /lamp/i);
  // Opening the studio with a connected wallet runs the live shared-IPFS check and lights the header orb.
  const orbLabel = () => page.locator('decent-header ipfs-status').evaluate(node => node.shadowRoot.querySelector('#label').textContent);
  for (let i = 0; i < 50 && !(await orbLabel()).includes('ready'); i++) await page.waitForTimeout(100);
  assert.equal(await orbLabel(), 'IPFS · Decent shared Pinata · ready');
  await page.waitForFunction(() => /① Record/.test(document.getElementById('voice-status').textContent));

  await page.fill('#voice-speaker', author.address);
  await page.fill('#voice-dialect', 'Midwest US English');
  await page.click('#voice-record'); await page.waitForTimeout(250); await page.click('#voice-record');
  await page.waitForFunction(() => !document.getElementById('voice-preview').disabled);
  await page.click('#voice-preview');
  await page.check('#voice-consent');
  await page.click('#voice-publish');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('Publish incomplete'), null, { timeout: 30000 });
  assert.match(await page.locator('#voice-status').textContent(), /No IPFS gateway returned.*Publish again to finish without re-uploading/);
  assert.deepEqual(signed, ['DecentBusking artist media upload authorization']);
  assert.equal(uploads.length, 1);

  gatewayReady = true;
  await page.click('#voice-publish');
  await page.waitForFunction(() => document.getElementById('voice-status').textContent.includes('UNREVIEWED'), null, { timeout: 30000 });
  assert.equal(uploads.length, 1, 'retry reuses the pinned upload');
  assert.deepEqual(signed, ['DecentBusking artist media upload authorization', 'DLang community WORD authorization — no payment or cloning consent']);
  const saved = (await (await fetch(`${base}/api/words`)).json()).records;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].payload.voice.concept, 'lamp');
  assert.equal(saved[0].payload.voice.cid, CID);
  assert.equal(saved[0].pilotEligible, true);

  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__played = 0; });
  await page.click('#library-word');
  await page.waitForFunction(() => /Midwest US English.*unreviewed/.test(document.getElementById('audio-status').textContent));
  assert.ok(await page.evaluate(() => window.__played) > 0, 'the community lamp plays before older voices');

  // Admin DCal (left ankh) publishes to the hosted calendar from Pages; the right ankh shows it.
  await page.locator('decent-header ankh-menu[side="left"] summary').click();
  await page.locator('decent-header ankh-menu[side="left"] button[data-item="admin-calendar"]').click();
  await page.waitForFunction(() => /Calendar admin wallet connected/.test(document.getElementById('dcal-admin-gate').textContent));
  await page.click('#calendar-admin-dialog [data-preset="ipfs-pinning"]');
  await page.locator('#dcal-admin-grid .dcal-day:not(.outside)').last().click();
  await page.locator('#dcal-editor').waitFor({ state: 'visible' });
  await page.fill('#dcal-editor [name="title"]', 'Pin the lamp voices');
  await page.selectOption('#dcal-editor [name="status"]', 'published');
  await page.fill('#dcal-editor [name="cids"]', CID);
  await page.click('#dcal-editor button[type="submit"]');
  await page.click('#dcal-publish');
  await page.waitForFunction(() => /✓ Published/.test(document.getElementById('dcal-admin-status').textContent));
  assert.equal(signed.at(-1), 'DLang community calendar publish — no payment');
  await page.keyboard.press('Escape');
  await page.locator('decent-header ankh-menu[side="right"] summary').click();
  await page.locator('decent-header ankh-menu[side="right"] button[data-item="calendar"]').click();
  await page.waitForFunction(() => /Live community calendar/.test(document.getElementById('dcal-public-status').textContent));
  assert.match(await page.locator('#dcal-public-agenda').textContent(), /Pin the lamp voices/);
  assert.equal(signed.length, 3);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
});
