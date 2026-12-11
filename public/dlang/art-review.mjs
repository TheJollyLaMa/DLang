import { apiBase } from './api.mjs';
import { digest } from './storage.mjs';

export function visualApprovalMessage(origin, id, sha256) {
  return `DLang visual approval only — no payment or lesson publication\nOrigin: ${origin}\nArtwork: ${id}\nImage SHA-256: ${sha256}`;
}

export function mountArtReview({ root, getWallet, setBadge, request = fetch }) {
  const $ = name => root.querySelector(`[data-review="${name}"]`);
  let version = 0, previewURL, pending = [], current, busy = false;
  const status = text => { $('status').textContent = text; };
  const api = async (suffix, body) => {
    const response = await request(`${apiBase()}/api/artwork-reviews${suffix}`, {
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000)
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || `Artwork review service: HTTP ${response.status}`);
    return result;
  };
  function clearPreview() {
    current = null;
    $('image').hidden = true; $('image').removeAttribute('src'); $('approve').disabled = true;
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = null;
  }
  async function preview() {
    const own = ++version, item = pending.find(row => row.id === $('choice').value);
    clearPreview();
    if (!item) return;
    status('Checking full-size image…');
    try {
      const response = await request(`./dlang/${item.image.path}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Error(`Image HTTP ${response.status}`);
      const blob = await response.blob();
      if (blob.size !== item.image.bytes || await digest(blob) !== item.image.sha256) throw Error('Image does not match the review task.');
      if (own !== version) return;
      previewURL = URL.createObjectURL(blob);
      $('image').src = previewURL; $('image').alt = `${item.concept}, version ${item.version}`;
      await $('image').decode();
      if (own !== version) return;
      current = item; $('image').hidden = false; $('approve').disabled = false;
      status('Inspect this image before signing. Language, recognition, rights and batch import remain separate.');
    } catch (error) { if (own === version) { clearPreview(); status(`Preview unavailable: ${error.message}`); } }
  }
  async function refresh() {
    const own = ++version, wallet = getWallet();
    clearPreview(); setBadge(0); $('receipt').textContent = ''; $('count').hidden = true; $('work').hidden = true; pending = [];
    if (!wallet.connected) { status('Connect an artwork admin wallet to review candidates.'); return; }
    status('Checking review tasks…');
    try {
      const data = await api(`?address=${encodeURIComponent(wallet.address)}`);
      if (own !== version) return;
      if (data.canReview !== true) {
        status('Artwork review is available to admin wallets.'); return;
      }
      pending = data.pending;
      setBadge(pending.length); $('count').textContent = String(pending.length); $('count').hidden = !pending.length;
      $('work').hidden = !pending.length;
      $('choice').replaceChildren(...pending.map(item => new Option(`${item.concept} · v${item.version}`, item.id)));
      status(pending.length ? `${pending.length} awaiting visual review.` : 'No pending visual reviews.');
      if (pending.length && root.closest('dialog').open) await preview();
    } catch (error) { if (own === version) status(`Tasks unavailable: ${error.message}`); }
  }
  $('choice').onchange = preview;
  $('approve').onclick = async () => {
    if (!current || busy) return;
    const item = current, own = version, wallet = getWallet();
    busy = true; $('approve').disabled = true; $('choice').disabled = true;
    try {
      const signer = await wallet.provider.getSigner(wallet.address);
      const signature = await signer.signMessage(visualApprovalMessage(location.origin, item.id, item.image.sha256));
      if (version !== own || !root.closest('dialog').open || getWallet().address !== wallet.address) return;
      const receipt = await api('', { id: item.id, sha256: item.image.sha256, signature });
      if (receipt.approved !== true || receipt.id !== item.id || receipt.sha256 !== item.image.sha256) throw Error('Approval receipt does not match the image.');
      if (getWallet().address === wallet.address) {
        await refresh();
        if (getWallet().address === wallet.address && root.closest('dialog').open) {
          $('receipt').textContent = `Visual approval saved: ${item.concept} · v${item.version}. Not released to lessons.`;
        }
      }
    } catch (error) { if (own === version) status(`Approval not confirmed: ${error.message}`); }
    finally { busy = false; $('choice').disabled = false; $('approve').disabled = !current; }
  };
  root.closest('dialog').addEventListener('close', () => { void refresh(); });
  return refresh;
}
