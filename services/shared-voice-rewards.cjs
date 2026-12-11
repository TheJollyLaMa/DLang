'use strict';
const path = require('node:path');
const { Contract, getAddress, keccak256 } = require('ethers');
const { createVoiceRewardService, UNITS } = require('./voice-rewards.cjs');
const deployment = require('../public/dlang/ommm-deployment.json');

async function readSharedVoicePool(provider, weekId, config = deployment) {
  if (weekId && !/^0x[0-9a-f]{64}$/.test(weekId)) throw Error('Configure an exact shared voice week ID.');
  if ((await provider.getNetwork()).chainId !== 8453n) throw Error('Expected Base mainnet.');
  const block = await provider.getBlock((await provider.getBlockNumber()) - 2);
  if (!block) throw Error('Confirmed Base block unavailable.');
  const opts = { blockTag: block.number }, pool = config.pools.voice;
  await Promise.all([config, pool].map(async row => {
    if (keccak256(await provider.getCode(row.contract, opts.blockTag)) !== row.runtimeCodeHash) throw Error('Shared voice deployment mismatch.');
  }));
  const token = new Contract(config.contract, ['function asset() view returns(address)', 'function funded() view returns(bool)',
    'function paused() view returns(bool)', 'function pools(address) view returns(uint256 budget,uint256 minted,bool open,string label)'], provider);
  const voice = new Contract(pool.contract, ['function ommm() view returns(address)', 'function weeklyBudget() view returns(uint256)',
    'function reservedBudget() view returns(uint256)', 'function scheduledWeeks(bytes32) view returns(uint64 startAt,uint64 endAt,bytes32 evidence,bool scheduled,bool settled)'], provider);
  const [asset, linked, units, reserved, entry, funded, paused, week] = await Promise.all([
    token.asset(opts), voice.ommm(opts), voice.weeklyBudget(opts), voice.reservedBudget(opts), token.pools(pool.contract, opts),
    token.funded(opts), token.paused(opts), weekId ? voice.scheduledWeeks(weekId, opts) : null
  ]);
  if (getAddress(asset) !== getAddress(config.asset) || getAddress(linked) !== getAddress(config.contract) || units !== UNITS) throw Error('Unexpected shared voice pool wiring or weekly units.');
  if (weekId && !week.scheduled) throw Error('Configured week is not scheduled on Base.');
  const remaining = entry.budget - entry.minted;
  const ready = entry.open && funded && !paused && remaining >= units && remaining >= reserved;
  const funding = week ? { kind: 'shared-v1', chainId: 8453, pool: pool.contract, asset, units: units.toString(), weekId,
    start: Number(week.startAt), end: Number(week.endAt), runtimeHash: pool.runtimeCodeHash } : null;
  const state = week?.settled ? 'settled' : week && block.timestamp >= funding.end ? 'closed'
    : !ready ? 'pool-unavailable' : !week ? (reserved === 0n ? 'unscheduled' : 'select-week')
      : reserved < units ? 'pool-unavailable' : block.timestamp < funding.start ? 'upcoming' : 'active';
  return { state, funding, block: block.number, remainingUnits: remaining.toString(), reservedUnits: reserved.toString() };
}

function createSharedVoiceRewards({ readPool, directory, origin, origins, roster, words, ensProvider, now = Date.now }) {
  let ledger, identity, snapshot, cachedAt;
  const unavailable = message => Object.assign(Error(message), { status: 503 });
  async function check(fresh = false) {
    if (!fresh && snapshot && now() - cachedAt < 10000) return snapshot;
    const read = Promise.resolve().then(readPool).catch(() => {
      if (snapshot === read) snapshot = null;
      throw unavailable('Shared voice pool verification unavailable. Check the Base RPC, deployment and configured week ID.');
    });
    if (!fresh) { snapshot = read; cachedAt = now(); }
    return read;
  }
  async function journal(funding) {
    const fingerprint = JSON.stringify(funding);
    if (ledger && fingerprint !== identity) throw unavailable('Shared voice week identity changed. Check the operator journal.');
    if (!ledger) {
      identity = fingerprint;
      ledger = createVoiceRewardService({ storePath: path.join(directory, `voice-v1-${funding.weekId}.json`), origin, origins, roster,
        words, ensProvider, now, funding, verifyFunding: async () => {
          const current = await check(true);
          return current.state === 'active' && JSON.stringify(current.funding) === fingerprint;
        } }).catch(() => { ledger = null; throw unavailable('Shared voice receipt journal unavailable or invalid.'); });
    }
    return ledger;
  }
  return { origins,
    async list() {
      const { state, funding, block, remainingUnits, reservedUnits } = await check();
      const info = funding ? (await journal(funding)).list() : { week: null };
      return { ...info, kind: 'shared-v1', state, block, remainingUnits, reservedUnits, active: state === 'active' && info.active === true };
    },
    async credits(address) {
      const author = getAddress(address).toLowerCase(), { state, funding } = await check();
      const info = funding ? (await journal(funding)).credits(author) : { author, week: null, counts: null };
      return { ...info, kind: 'shared-v1', state };
    },
    async challenge(body, site) {
      const { state, funding } = await check();
      if (state !== 'active' || !funding || now() < funding.start * 1000 || now() >= funding.end * 1000) throw Error('No active verified shared voice week.');
      return (await journal(funding)).challenge(body, site);
    },
    async submit(body, site) {
      const { funding } = await check();
      if (!funding) throw Error('No active verified shared voice week.');
      return (await journal(funding)).submit(body, site);
    }
  };
}
module.exports = { createSharedVoiceRewards, readSharedVoicePool };
