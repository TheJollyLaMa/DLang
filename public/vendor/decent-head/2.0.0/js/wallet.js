import { config } from './config.js';
import { discoverProvider, switchChain } from './wallet-logic.js';
let ethersPromise;
export function loadEthers() {
  if (globalThis.ethers) return Promise.resolve(globalThis.ethers);
  return ethersPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/ethers.umd.min.js', import.meta.url).href;
    script.onload = () => resolve(globalThis.ethers);
    script.onerror = () => { ethersPromise = null; reject(new Error('Could not load ethers')); };
    document.head.append(script);
  });
}
const emit = detail => window.dispatchEvent(new CustomEvent('decenthead:wallet', { detail }));
// Remembers only which wallet app was used, never accounts or keys; restore uses eth_accounts (no prompt).
export const REMEMBER_KEY = 'decenthead:wallet-remembered-v1';
const remembering = () => config.wallet?.remember !== false;
const readRemembered = () => { try { return JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null'); } catch { return null; } };
export class WalletSession {
  constructor({ lookupName } = {}) {
    this.lookupName = lookupName || (async address => (await import('./ens.js')).lookupWalletName(address));
    this.identityRequest = 0;
    this.providers = [];
    this.state = { connected: false, address: null, chainId: null, provider: null, ensName: null, ensStatus: 'idle' };
    this.generation = 0;
    this.announce = event => {
      this.providers = discoverProvider(this.providers, event.detail);
      window.dispatchEvent(new CustomEvent('decenthead:providers'));
    };
    window.addEventListener('eip6963:announceProvider', this.announce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }
  available() {
    if (this.providers.length) return this.providers;
    return window.ethereum ? [{ info: { name: window.ethereum.isMetaMask ? 'MetaMask' : 'Browser wallet', uuid: 'fallback' }, provider: window.ethereum }] : [];
  }
  snapshot() { return { ...this.state }; }
  async connect(provider = this.available()[0]?.provider) {
    if (!provider) throw new Error('No injected wallet. Open this page in a wallet browser.');
    this.forget();
    const generation = this.generation;
    const accounts = await provider.request({ method: 'eth_requestAccounts' });
    if (!accounts?.length) throw new Error('Wallet returned no accounts');
    await switchChain(provider, config.chain);
    const chainId = await provider.request({ method: 'eth_chainId' });
    if (generation !== this.generation) return;
    const snapshot = await this.attach(provider, accounts, chainId, generation);
    if (snapshot && remembering()) {
      const info = this.available().find(item => item.provider === provider)?.info || {};
      try { localStorage.setItem(REMEMBER_KEY, JSON.stringify({ rdns: info.rdns || '', name: info.name || '' })); } catch { /* storage blocked: no restore */ }
    }
    return snapshot;
  }
  // Silent reconnect for a wallet this site connected before; never prompts or switches chains.
  async restore({ wait = 1000 } = {}) {
    const saved = remembering() ? readRemembered() : null;
    if (!saved || this.state.connected) return null;
    if (!this.providers.length) await new Promise(resolve => {
      const done = () => { clearTimeout(timer); window.removeEventListener('decenthead:providers', done); resolve(); };
      const timer = setTimeout(done, wait);
      window.addEventListener('decenthead:providers', done);
    });
    const list = this.available();
    const match = list.find(item => saved.rdns && item.info.rdns === saved.rdns)
      || list.find(item => saved.name && item.info.name === saved.name) || list[0];
    if (!match) return null;
    const generation = this.generation;
    try {
      const accounts = await match.provider.request({ method: 'eth_accounts' });
      const chainId = await match.provider.request({ method: 'eth_chainId' });
      if (!accounts?.length || BigInt(chainId) !== BigInt(config.chain.chainId)) return null;
      if (generation !== this.generation || this.state.connected) return null;
      return await this.attach(match.provider, accounts, chainId, generation);
    } catch { return null; }
  }
  disconnect() {
    try { localStorage.removeItem(REMEMBER_KEY); } catch { /* nothing remembered */ }
    this.forget();
  }
  async attach(provider, accounts, chainId, generation) {
    const ethers = await loadEthers();
    if (generation !== this.generation) return;
    this.rawProvider = provider;
    this.browserProvider = new ethers.BrowserProvider(provider, 'any');
    this.state = { connected: true, address: accounts[0], chainId, provider: this.browserProvider, ensName: null, ensStatus: 'idle' };
    this.handlers = {
      accountsChanged: accounts => {
        if (!accounts.length) { this.forget(); return; }
        this.state = { ...this.state, address: accounts[0], ensName: null, ensStatus: 'idle' };
        emit(this.snapshot());
        void this.resolveIdentity();
      },
      chainChanged: chainId => {
        this.browserProvider = new ethers.BrowserProvider(provider, 'any');
        this.state = { ...this.state, chainId, provider: this.browserProvider };
        emit(this.snapshot());
      },
      disconnect: () => this.forget(),
    };
    for (const [event, handler] of Object.entries(this.handlers)) provider.on?.(event, handler);
    emit(this.snapshot());
    void this.resolveIdentity();
    return this.snapshot();
  }
  async resolveIdentity() {
    const request = ++this.identityRequest, address = this.state.address;
    if (!address || !config.ens.enabled) return;
    this.state = { ...this.state, ensStatus: 'loading' };
    emit(this.snapshot());
    try {
      const ensName = await this.lookupName(address);
      if (request !== this.identityRequest || address !== this.state.address) return;
      this.state = { ...this.state, ensName, ensStatus: ensName ? 'resolved' : 'not-found' };
    } catch (error) {
      if (request !== this.identityRequest || address !== this.state.address) return;
      this.state = { ...this.state, ensName: null, ensStatus: 'unavailable' };
      console.warn('[DecentHead ENS] Name lookup failed:', error.message);
    }
    emit(this.snapshot());
  }
  async ensureChain(chain = config.chain) {
    if (!this.rawProvider) throw new Error('Connect a wallet first');
    const provider = this.rawProvider, generation = this.generation;
    await switchChain(provider, chain);
    const ethers = await loadEthers();
    const chainId = await provider.request({ method: 'eth_chainId' });
    if (generation !== this.generation) throw new Error('Wallet session changed; retry the action');
    this.browserProvider = new ethers.BrowserProvider(provider, 'any');
    this.state = { ...this.state, chainId, provider: this.browserProvider };
    emit(this.snapshot());
    return this.browserProvider;
  }
  forget(notify = true) {
    this.generation++;
    this.identityRequest++;
    for (const [event, handler] of Object.entries(this.handlers || {})) this.rawProvider?.removeListener?.(event, handler);
    this.handlers = null;
    this.rawProvider = null;
    this.browserProvider = null;
    this.state = { connected: false, address: null, chainId: null, provider: null, ensName: null, ensStatus: 'idle' };
    if (notify) emit(this.snapshot());
  }
}
export const wallet = typeof window === 'undefined' ? null : new WalletSession();
