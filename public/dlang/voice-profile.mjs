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
    const initial = wallet.connected ? '…' : '—';
    for (const name of ['plays', 'credits', 'due', 'paid']) $(name).textContent = initial;
    for (const name of ['usage-note', 'credit-note', 'money-note']) $(name).textContent = '';
    $('state').textContent = wallet.connected ? '' : 'Connect your contributor wallet.';
    if (!wallet.connected || !root.closest('dialog').open) return;
    const author = wallet.address.toLowerCase();
    const current = () => version === own && getWallet().address?.toLowerCase() === author && root.closest('dialog').open;
    let recordings = [], counts = null;
    function renderWords() {
      $('records').replaceChildren(...recordings.map(record => {
        const li = document.createElement('li'), value = document.createElement('strong');
        li.title = `${record.id} · ${record.publishedAt}${counts ? ` · ${counts[record.id] || 0} week credits` : ''}`;
        value.textContent = `▶ ${record.completions}`;
        li.append(`${record.concept} · ${record.language}`, value);
        li.setAttribute('aria-label', `${record.concept} (${record.language}): ${record.completions} completed plays`);
        return li;
      }));
    }
    async function read(name, load) {
      try { await load(); }
      catch (error) {
        if (!current()) return;
        $(name).textContent = 'Unavailable';
        $({ plays: 'usage-note', credits: 'credit-note', paid: 'money-note' }[name]).textContent = error.shortMessage || error.message;
        if (name === 'paid') $('due').textContent = 'Unavailable';
        if (name === 'credits') $('state').textContent = 'Week verification unavailable.';
      }
    }
    await Promise.all([read('plays', async () => {
      const data = await words.usage(author);
      if (!current()) return;
      if (data.author !== author || !Array.isArray(data.recordings)) throw Error('Contributor counts not verified.');
      recordings = data.recordings;
      const total = recordings.reduce((sum, row) => sum + row.completions, 0);
      $('plays').textContent = String(total);
      $('usage-note').textContent = `Counting since ${new Date(data.since).toISOString().slice(0, 10)} · ${recordings.length} published recordings.`;
      renderWords();
    }), read('credits', async () => {
      const data = await rewards.credits(author);
      if (!current()) return;
      if (data.author !== author) throw Error('Contributor receipts not verified.');
      if (data.kind === 'shared-v1') {
        const labels = { unscheduled: 'Funded · no week scheduled', 'select-week': 'Week reserved · awaiting host configuration',
          'pool-unavailable': 'Pool not available for credits', upcoming: 'Week scheduled · not yet open', active: 'Reward week open',
          closed: 'Week closed · awaiting settlement', settled: 'Week settled' };
        $('state').textContent = labels[data.state] || 'Unknown reward week';
        if (!data.week) { $('credits').textContent = '—'; return; }
      }
      if (!data.counts || !data.week?.start) throw Error('Contributor receipts not verified.');
      counts = data.counts;
      $('credits').textContent = String(Object.values(counts).reduce((sum, n) => sum + n, 0));
      $('credit-note').textContent = `Signed credits for the ${data.kind === 'shared-v1' ? 'shared voice' : 'historical pilot'} week of ${data.week.start.slice(0, 10)}.`;
      renderWords();
    }), read('paid', async () => {
      const result = await awards(wallet);
      if (!current()) return;
      $('due').textContent = result.unsettled ? 'Pending' : '0';
      $('paid').textContent = result.paid.replace(/\.0$/, '');
      $('money-note').textContent = `Base block ${result.block}. ${result.unsettled ? 'A week is reserved; no verified individual amount is due yet.' : 'No unsettled week is reserved.'}`;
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
