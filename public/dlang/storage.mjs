export const SHARED_SERVICE = 'https://decentbusking.onrender.com';
// Pinata's gateway serves fresh shared uploads at once and sends CORS headers;
// public gateways are fallbacks because they rate-limit (HTTP 429) under load.
export const DEFAULT_GATEWAY = 'https://gateway.pinata.cloud/ipfs';
export const FALLBACK_GATEWAYS = [DEFAULT_GATEWAY, 'https://ipfs.io/ipfs', 'https://dweb.link/ipfs'];
const KEY = 'dlang-ipfs-settings-v1';
export function endpoint(value, local = false) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash
    || url.protocol !== 'https:' && !(local && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    throw Error('Use HTTPS, or HTTP for your local IPFS node only. No credentials in URLs.');
  return url.href.replace(/\/$/, '');
}
export function cid(value) {
  if (typeof value !== 'string' || !/^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|bafy[a-z2-7]{20,120}|bafk[a-z2-7]{20,120})$/.test(value)) throw Error('Invalid IPFS CID.');
  return value;
}
export async function digest(blob) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(v => v.toString(16).padStart(2, '0')).join('');
}
export function createStorage({ storage, signer, fetchImpl = globalThis.fetch, origin = globalThis.location?.origin,
  onChange = () => {}, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let settings = { provider: 'shared', api: 'http://127.0.0.1:5001', gateway: DEFAULT_GATEWAY }, token = '', status = { state: 'idle', detail: 'IPFS not checked yet.' };
  try {
    const raw = storage.getItem(KEY);
    if (raw) settings = validateSettings(JSON.parse(raw));
    // The earlier default (ipfs.io) now rate-limits fresh uploads; move it to Pinata's gateway.
    if (settings.provider === 'shared' && settings.gateway === 'https://ipfs.io/ipfs') settings.gateway = DEFAULT_GATEWAY;
  } catch (error) { status = { state: 'error', detail: `IPFS settings invalid: ${error.message}` }; }
  const setStatus = next => { status = next; try { onChange(status, { ...settings }); } catch { /* observers never break storage */ } };
  function validateSettings(value) {
    if (!['shared', 'pinata', 'local'].includes(value?.provider)) throw Error('Unknown IPFS provider.');
    return { provider: value.provider, api: endpoint(value.api, true), gateway: endpoint(value.gateway) };
  }
  async function request(url, options = {}, timeout = 20000) {
    const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeout), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Object.assign(Error(`IPFS request failed (${response.status}).`), { status: response.status });
    return response;
  }
  async function check() {
    setStatus({ state: 'pending', detail: 'Checking IPFS…' });
    try {
      if (settings.provider === 'shared') {
        const result = await (await request(`${SHARED_SERVICE}/health`)).json();
        if (result.ok !== true || result.ipfsProvider !== 'pinata') throw Error('Shared pinning service is not ready.');
        setStatus({ state: 'ready', detail: 'Decent shared Pinata service reachable. Word recordings use signed artist uploads after the DLang whitelist check; practice backups still require the mint-owner wallet. No write has been tested by this health check.' });
      } else if (settings.provider === 'pinata') {
        if (!token) throw Error('Enter your Pinata JWT for this tab.');
        await request('https://api.pinata.cloud/data/testAuthentication', { headers: { Authorization: `Bearer ${token}` } });
        setStatus({ state: 'ready', detail: 'Your Pinata credentials work. No content uploaded.' });
      } else {
        const result = await (await request(`${settings.api}/api/v0/version`, { method: 'POST' })).json();
        if (!result.Version) throw Error('Kubo version unavailable.');
        setStatus({ state: 'ready', detail: `Your Kubo ${result.Version} is reachable. Browser CORS must allow this site.` });
      }
      return status;
    } catch (error) { setStatus({ state: 'error', detail: error.message }); throw error; }
  }
  async function upload(blob, name, { purpose = 'owner' } = {}) {
    if (!(blob instanceof Blob) || !blob.size || blob.size > 2 * 1024 * 1024) throw Error('Public upload must be 1 byte to 2 MiB.');
    if (!['owner', 'word'].includes(purpose)) throw Error('Unknown public upload purpose.');
    if (purpose === 'word' && (!['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg'].includes(blob.type)
      || blob.size > 1024 * 1024)) throw Error('Word uploads require supported audio up to 1 MiB.');
    let url, headers = {}, network = false;
    if (settings.provider === 'shared') {
      const wallet = await signer();
      if (!wallet) throw Error('Connect an authorized wallet for shared pinning, or select your own provider.');
      const address = await wallet.getAddress(), issuedAt = new Date().toISOString();
      const body = { address, origin, name, size: blob.size, type: blob.type || 'application/octet-stream', issuedAt };
      const message = [purpose === 'word' ? 'DecentBusking artist media upload authorization' : 'DecentBusking IPFS upload authorization', `Wallet: ${address.toLowerCase()}`, `Origin: ${origin}`, `File: ${name}`, `Size: ${blob.size}`, `Type: ${body.type}`, `Issued At: ${issuedAt}`].join('\n');
      body.signature = await wallet.signMessage(message);
      const route = purpose === 'word' ? 'submission-upload-url' : 'upload-url';
      const result = await (await request(`${SHARED_SERVICE}/api/ipfs/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
      url = result.url;
      const signed = new URL(url);
      if (signed.protocol !== 'https:' || !(signed.hostname === 'uploads.pinata.cloud' || signed.hostname.endsWith('.pinata.cloud')) || signed.username || signed.password) throw Error('Untrusted shared upload destination.');
      network = true;
    } else if (settings.provider === 'pinata') {
      if (!token) throw Error('Enter your Pinata JWT for this tab.');
      url = 'https://api.pinata.cloud/pinning/pinFileToIPFS'; headers.Authorization = `Bearer ${token}`;
    } else url = `${settings.api}/api/v0/add?cid-version=1&pin=true`;
    const form = new FormData(); form.append('file', blob, name); if (network) form.append('network', 'public');
    const result = await (await request(url, { method: 'POST', headers, body: form })).json();
    const value = cid(result.IpfsHash || result.Hash || result.data?.cid || result.cid);
    setStatus({ state: 'ready', detail: `Upload pinned: ipfs://${value}` });
    return { cid: value, sha256: await digest(blob), uri: `ipfs://${value}` };
  }
  async function collect(response, max) {
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try { for (;;) { const { done, value: chunk } = await reader.read(); if (done) break; size += chunk.length; if (size > max) throw Object.assign(Error('IPFS object exceeds the size limit.'), { final: true }); chunks.push(chunk); } }
    finally { await reader.cancel(); }
    return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
  }
  // Try the chosen gateway, then the fallbacks; retry once on rate limits,
  // server errors and network/CORS failures ("Failed to fetch").
  async function read(value, max = 2 * 1024 * 1024) {
    cid(value);
    if (settings.provider === 'local') return collect(await request(`${settings.api}/api/v0/cat?arg=${value}`, { method: 'POST' }), max);
    let failure;
    for (const gateway of [settings.gateway, ...FALLBACK_GATEWAYS.filter(item => item !== settings.gateway)]) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try { return await collect(await request(`${gateway}/${value}`, {}, 15000), max); }
        catch (error) {
          if (error.final) throw error;
          failure = error;
          if (error.status && error.status !== 429 && error.status < 500) break;
          if (attempt === 0) await sleep(1200);
        }
      }
    }
    throw Error(`No IPFS gateway returned ${value.slice(0, 12)}… yet (${failure?.message || 'unavailable'}). Retry in a minute.`);
  }
  // Community pinning campaigns use the visitor's own provider, never a shared key.
  async function pin(value) {
    cid(value);
    if (settings.provider === 'shared') throw Error('Pinning campaigns use your own IPFS: choose My Kubo / IPFS Desktop or My Pinata in IPFS settings.');
    if (settings.provider === 'pinata') {
      if (!token) throw Error('Enter your Pinata JWT for this tab.');
      await request('https://api.pinata.cloud/pinning/pinByHash', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ hashToPin: value, pinataMetadata: { name: `dlang-campaign-${value.slice(0, 16)}` } }) }, 60000);
      return { cid: value, detail: 'Pinata accepted the pin request. Pinata fetches the content in the background.' };
    }
    await request(`${settings.api}/api/v0/pin/add?arg=${value}`, { method: 'POST' }, 120000);
    return { cid: value, detail: 'Pinned on your IPFS node.' };
  }
  return { get settings() { return { ...settings }; }, get status() { return status; }, check, upload, read, pin,
    configure(value, jwt = '') {
      const next = validateSettings(value);
      if (jwt && !/^[A-Za-z0-9._-]{20,4096}$/.test(jwt)) throw Error('Invalid JWT format.');
      storage.setItem(KEY, JSON.stringify(next)); settings = next; token = jwt; setStatus({ state: 'idle', detail: 'Provider changed; check connection.' });
    }
  };
}
