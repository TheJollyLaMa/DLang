import { apiBase } from './api.mjs';
import { digest } from './storage.mjs';

export function visualApprovalMessage(origin, id, sha256) {
  return `DLang visual approval only — no payment or lesson publication\nOrigin: ${origin}\nArtwork: ${id}\nImage SHA-256: ${sha256}`;
}
export const MAX_VISUAL_BATCH = 12;
export function visualBatchMessage(origin, concept, items) {
  if (!/^[a-z][a-z0-9-]*$/.test(concept) || !Array.isArray(items) || !items.length || items.length > MAX_VISUAL_BATCH
    || items.some(item => !/^[a-z0-9-]+$/.test(item?.id) || !/^[a-f0-9]{64}$/.test(item?.sha256))
    || new Set(items.map(item => item.id)).size !== items.length) throw Error('Invalid visual review selection.');
  return [`DLang visual approval only — selected images; no payment or lesson publication`, `Origin: ${origin}`,
    `Word: ${concept}`, ...items.map(({ id, sha256 }) => `${id}: ${sha256}`)].join('\n');
}

export function mountArtReview({ root, getWallet, setBadge, request = fetch }) {
  const $ = name => root.querySelector(`[data-review="${name}"]`);
  let version = 0, pending = [], busy = false;
  const urls = [];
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
    $('grid').replaceChildren(); urls.splice(0).forEach(url => URL.revokeObjectURL(url)); updateSelection();
  }
  const selected = () => [...$('grid').querySelectorAll('input:checked:not(:disabled)')].map(input => ({ id: input.value, sha256: input.dataset.hash }));
  function updateSelection() {
    const n = selected().length;
    $('approve').disabled = busy || !n; $('approve').textContent = n ? `Approve ${n} selected · 1 signature` : 'Select images to approve';
  }
  async function preview() {
    const own = ++version, concept = $('choice').selectedOptions[0]?.dataset.concept;
    const offset = Number($('choice').selectedOptions[0]?.dataset.offset);
    const items = pending.filter(row => row.concept === concept).slice(offset, offset + MAX_VISUAL_BATCH);
    clearPreview();
    if (!items.length) return;
    status('Checking full-size images…');
    let failed = 0;
    await Promise.all(items.map(async item => {
      const tile = document.createElement('div'), label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox'; box.disabled = true; box.value = item.id; box.dataset.hash = item.image.sha256; box.onchange = updateSelection;
      label.append(box, ` ${concept} · v${item.version}`); tile.append(label); $('grid').append(tile);
      try {
        const response = await request(`./dlang/${item.image.path}`, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw Error(`Image HTTP ${response.status}`);
        const blob = await response.blob();
        if (blob.size !== item.image.bytes || await digest(blob) !== item.image.sha256) throw Error('Image does not match the review task.');
        if (own !== version) return;
        const url = URL.createObjectURL(blob), image = document.createElement('img'), link = document.createElement('a');
        urls.push(url); image.src = url; image.alt = `Inspect ${concept}, version ${item.version} at full size`;
        await image.decode();
        if (own !== version) return;
        link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.append(image); tile.prepend(link);
        box.checked = true;
      } catch (error) { if (own === version) { failed++; tile.append(`Preview unavailable: ${error.message}`); } }
    }));
    if (own !== version) return;
    for (const box of $('grid').querySelectorAll('input:checked')) box.disabled = false;
    updateSelection(); status(`Inspect ${concept}. Uncheck any versions to leave pending.${failed ? ` ${failed} unavailable.` : ''}`);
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
      const concepts = [...new Set(pending.map(row => row.concept))];
      setBadge(concepts.length); $('count').textContent = `${concepts.length} words`; $('count').hidden = !pending.length;
      $('work').hidden = !pending.length;
      $('choice').replaceChildren();
      for (const concept of concepts) {
        const n = pending.filter(row => row.concept === concept).length;
        for (let offset = 0; offset < n; offset += MAX_VISUAL_BATCH) {
          const option = new Option(`${concept} · ${n} pending${n > MAX_VISUAL_BATCH ? ` · page ${1 + offset / MAX_VISUAL_BATCH}` : ''}`);
          option.dataset.concept = concept; option.dataset.offset = String(offset); $('choice').add(option);
        }
      }
      status(pending.length ? `${pending.length} awaiting visual review.` : 'No pending visual reviews.');
      if (pending.length && root.closest('dialog').open) await preview();
    } catch (error) { if (own === version) status(`Tasks unavailable: ${error.message}`); }
  }
  $('choice').onchange = preview;
  $('approve').onclick = async () => {
    const items = selected(), concept = $('choice').selectedOptions[0]?.dataset.concept, own = version, wallet = getWallet();
    if (!items.length || busy) return;
    busy = true; $('grid').inert = true; updateSelection(); $('choice').disabled = true;
    try {
      const signer = await wallet.provider.getSigner(wallet.address);
      const signature = await signer.signMessage(visualBatchMessage(location.origin, concept, items));
      if (version !== own || !root.closest('dialog').open || getWallet().address !== wallet.address) return;
      const receipt = await api('', { concept, items, signature });
      if (receipt.approved !== true || visualBatchMessage(location.origin, receipt.concept, receipt.items) !== visualBatchMessage(location.origin, concept, items)) throw Error('Approval receipt does not match the images.');
      if (getWallet().address === wallet.address) {
        await refresh();
        if (getWallet().address === wallet.address && root.closest('dialog').open) {
          $('receipt').textContent = `Approved ${items.length} ${concept} image${items.length === 1 ? '' : 's'} for visual review only.`;
        }
      }
    } catch (error) { if (own === version) status(`Approval not confirmed: ${error.message}`); }
    finally { busy = false; $('grid').inert = false; $('choice').disabled = false; updateSelection(); }
  };
  root.closest('dialog').addEventListener('close', () => { void refresh(); });
  return refresh;
}
