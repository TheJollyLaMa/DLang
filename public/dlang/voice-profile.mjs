import { validateOmmmDeployment } from './ommm.mjs';

// Each award from this verified pool follows a successful Ommm.reward call in the same transaction.
export async function confirmedVoiceAwards({ provider, address }, config, ethers) {
  validateOmmmDeployment(config);
  const pool = config.pools?.voice, start = config.transactions?.['deploy-voice']?.blockNumber;
  if (config.format !== 'dlang-ommm-v1' || !Number.isSafeInteger(start) || start < 0
    || await provider.send('eth_chainId', []) !== '0x2105') throw Error('Verified Base voice deployment required.');
  const end = (await provider.getBlockNumber()) - 2;
  if (start > end) throw Error('Voice deployment not yet confirmed.');
  for (const deployment of [pool, config]) {
    if (ethers.keccak256(await provider.getCode(deployment.contract, end)) !== deployment.runtimeCodeHash) throw Error('Unexpected Base contract code.');
  }
  const token = new ethers.Contract(config.contract, ['function pools(address) view returns(uint256 budget,uint256 minted,bool open,string label)'], provider);
  const voice = new ethers.Contract(pool.contract, ['function reservedBudget() view returns(uint256)',
    'event VoiceAward(bytes32 indexed weekId,address indexed contributor,uint256 units,bytes32 evidence)'], provider);
  const minted = async blockTag => (await token.pools(pool.contract, { blockTag })).minted;
  const receipts = [];
  async function collect(from, to, before, after) {
    if (before === after) return;
    // Skip empty history rather than requesting millions of blocks of logs from a wallet RPC.
    if (to - from >= 2000) {
      const mid = Math.floor((from + to) / 2), checkpoint = await minted(mid);
      await collect(from, mid, before, checkpoint);
      await collect(mid + 1, to, checkpoint, after);
      return;
    }
    const awards = await voice.queryFilter(voice.filters.VoiceAward(), from, to);
    if (awards.reduce((total, log) => total + log.args.units, 0n) !== after - before) throw Error('Incomplete voice award history.');
    for (const { args, transactionHash } of awards) if (args.contributor.toLowerCase() === address.toLowerCase()) {
      receipts.push({ weekId: args.weekId, units: args.units, transactionHash });
    }
  }
  const [totalMinted, reserved] = await Promise.all([minted(end), voice.reservedBudget({ blockTag: end })]);
  await collect(start, end, 0n, totalMinted);
  if (await provider.send('eth_chainId', []) !== '0x2105') throw Error('Wallet network changed.');
  return { block: end, unsettled: reserved > 0n, receipts, total: receipts.reduce((sum, row) => sum + row.units, 0n) };
}

async function loadAwards(wallet) {
  const response = await fetch('./dlang/ommm-deployment.json', { cache: 'no-store' });
  if (!response.ok) throw Error('Deployment evidence unavailable.');
  const { loadEthers } = await import('../vendor/decent-head/2.0.0/js/wallet.js');
  const ethers = await loadEthers();
  const { block, unsettled, receipts, total } = await confirmedVoiceAwards(wallet, await response.json(), ethers);
  return { block, unsettled, paid: ethers.formatUnits(total, 18), receipts: receipts.map(row => ({ ...row, paid: ethers.formatUnits(row.units, 18) })) };
}

export function mountVoiceProfile({ root, words, rewards, getWallet, awards = loadAwards }) {
  const $ = name => root.querySelector(`[data-voice-profile="${name}"]`);
  let version = 0;
  async function refresh() {
    const own = ++version, wallet = getWallet();
    $('records').replaceChildren(); $('receipts').replaceChildren();
    const initial = wallet.connected ? 'Checking…' : 'Connect your contributor wallet.';
    for (const name of ['plays', 'credits', 'due', 'paid']) $(name).textContent = initial;
    if (!wallet.connected || !root.closest('dialog').open) return;
    const author = wallet.address.toLowerCase();
    const current = () => version === own && getWallet().address?.toLowerCase() === author && root.closest('dialog').open;
    let recordings = [], counts = null;
    function renderWords() {
      $('records').replaceChildren(...recordings.map(record => {
        const li = document.createElement('li'), when = new Date(record.publishedAt).toISOString().slice(0, 10);
        li.textContent = `${record.concept} (${record.language}) · ${when} · ${record.id.slice(0, 8)} · ${record.completions} completed${counts ? ` · ${counts[record.id] || 0} pilot credits` : ''}`;
        return li;
      }));
    }
    async function read(name, load) {
      try { await load(); }
      catch (error) {
        if (!current()) return;
        $(name).textContent = `Unavailable: ${error.shortMessage || error.message}`;
        if (name === 'paid') $('due').textContent = 'Unavailable: scheduled voice pool state not confirmed.';
      }
    }
    await Promise.all([read('plays', async () => {
      const data = await words.usage(author);
      if (!current()) return;
      if (data.author !== author || !Array.isArray(data.recordings)) throw Error('Contributor counts not verified.');
      recordings = data.recordings;
      const total = recordings.reduce((sum, row) => sum + row.completions, 0);
      $('plays').textContent = `${total} completed across ${recordings.length} published recordings since ${new Date(data.since).toISOString().slice(0, 10)}.`;
      renderWords();
    }), read('credits', async () => {
      const data = await rewards.credits(author);
      if (!current()) return;
      if (data.author !== author || !data.counts || !data.week?.start) throw Error('Contributor receipts not verified.');
      counts = data.counts;
      $('credits').textContent = `${Object.values(counts).reduce((sum, n) => sum + n, 0)} signed pilot credits · week of ${data.week.start.slice(0, 10)}.`;
      renderWords();
    }), read('paid', async () => {
      const result = await awards(wallet);
      if (!current()) return;
      $('due').textContent = result.unsettled ? 'Pending review · a week is reserved, but no verified individual amount is published.'
        : `0 Ommm from unsettled weeks · no week reserved at Base block ${result.block}.`;
      $('paid').textContent = `${result.paid} Ommm through Base block ${result.block}.`;
      for (const receipt of result.receipts) {
        const li = document.createElement('li'), a = document.createElement('a');
        a.href = `https://basescan.org/tx/${receipt.transactionHash}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = `${receipt.paid} Ommm · weekly award receipt ↗`; li.append(a); $('receipts').append(li);
      }
    })]);
  }
  $('refresh').onclick = refresh;
  return refresh;
}
