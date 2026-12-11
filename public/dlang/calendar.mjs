// DLang community calendar UI: a public view (right ankh) and the admin DCal
// (left ankh). Month grid and interval helpers come from the DecentCanopy DCal
// core (./vendor/dcal); entries follow ./calendar-model.mjs.
import { TEMPLATES, STATUSES, parseCalendar, publicEntries, presetEntry, isCalendarAdmin, mergeEntries, upcoming, normalizeEntry } from './calendar-model.mjs';
import { calendarRange, overlaps, utcDate, addDays } from './vendor/dcal/dcal-core.mjs';
import { hashJSON } from './steward.mjs';
import { apiBase } from './api.mjs';

export const LOCAL_KEY = 'dlang:dcal-admin-v1';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATIC = { calendar: './dlang/community-calendar.json', admins: './dlang/calendar-admins.json' };

export function createCalendarClient({ request = globalThis.fetch, base = apiBase(), origin = globalThis.location?.origin } = {}) {
  const json = async (url, options = {}) => {
    const response = await request(url, { ...options, credentials: 'omit', signal: AbortSignal.timeout(15000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(body.error || `HTTP ${response.status}`);
    return body;
  };
  const post = (path, body) => json(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return {
    // Hosted calendar first; the reviewed static file keeps the calendar readable when the host sleeps.
    async load() {
      try {
        const body = await json(`${base}/api/calendar`);
        return { ...parseCalendar(body), admins: body.admins || [], updatedAt: body.updatedAt || null, source: 'hosted' };
      } catch (error) {
        const [calendar, admins] = await Promise.all([json(STATIC.calendar), json(STATIC.admins).catch(() => ({ admins: [] }))]);
        return { ...parseCalendar(calendar), admins: admins.admins || [], updatedAt: null, source: 'static', error: error.message };
      }
    },
    async publish(signer, entries) {
      const calendar = parseCalendar({ version: 1, timeZone: 'UTC', entries: publicEntries(entries) });
      const account = await signer(), address = await account.getAddress();
      const auth = await post('/api/calendar/challenge', { address, origin, bodyHash: await hashJSON(calendar) });
      return post('/api/calendar/publish', { nonce: auth.nonce, signature: await account.signMessage(auth.message), calendar });
    }
  };
}

const when = entry => {
  const start = new Date(entry.startUtc), end = new Date(entry.endUtc);
  const day = date => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const time = date => date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return utcDate(start) === utcDate(end - 1) ? `${day(start)} · ${time(start)}–${time(end)} UTC` : `${day(start)} → ${day(new Date(end - 1))} UTC`;
};
const icon = entry => TEMPLATES[entry.template]?.icon || '📅';
const el = (tag, props = {}, ...children) => {
  const { attrs = {}, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

export function mountCalendar({ client = createCalendarClient(), openDialog, storage = globalThis.localStorage, getAddress = () => '', getSigner, ipfs, openStorage = () => {}, now = () => Date.now() }) {
  const $ = id => document.getElementById(id);
  let data = null, loading = null, selectedPreset = '', editingId = '';
  const anchors = { public: utcDate(now()).slice(0, 7), admin: utcDate(now()).slice(0, 7) };
  const readLocal = () => {
    try { const saved = JSON.parse(storage.getItem(LOCAL_KEY) || 'null'); if (saved?.version === 1) return saved; } catch { /* fall through */ }
    return { version: 1, entries: [], deleted: [] };
  };
  const writeLocal = local => storage.setItem(LOCAL_KEY, JSON.stringify(local));
  async function load(force = false) {
    if (!force && data) return data;
    loading ||= client.load().then(result => { data = result; return result; }).finally(() => { loading = null; });
    return loading;
  }
  const admin = () => isCalendarAdmin(data?.admins || [], getAddress());
  function adminEntries() {
    const local = readLocal();
    return mergeEntries(data?.entries || [], local.entries).filter(entry => !local.deleted.includes(entry.id));
  }
  function status(view, text) { const node = $(`${view === 'admin' ? 'dcal-admin' : 'dcal-public'}-status`); if (node) node.textContent = text; }

  function renderGrid(view, entries) {
    const range = calendarRange(anchors[view], 'month'), month = anchors[view];
    $(`dcal-${view}-month`).textContent = new Date(`${month}-01T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const grid = $(`dcal-${view}-grid`), today = utcDate(now());
    grid.replaceChildren(...WEEKDAYS.map(day => el('div', { className: 'dcal-weekday', textContent: day, attrs: { 'aria-hidden': 'true' } })));
    for (const date of range.dates) {
      const cell = el('div', { className: 'dcal-day' });
      cell.dataset.date = date;
      if (date.slice(0, 7) !== month) cell.classList.add('outside');
      if (date === today) cell.classList.add('today');
      cell.append(el('span', { className: 'dcal-num', textContent: String(Number(date.slice(8))) }));
      const dayRange = { start: `${date}T00:00:00.000Z`, end: `${addDays(date, 1)}T00:00:00.000Z` };
      for (const entry of entries.filter(item => overlaps(item, dayRange)).slice(0, 3)) {
        const chip = el('button', { type: 'button', className: `dcal-chip ${entry.status}${entry.localEdit ? ' local' : ''}`,
          title: `${entry.title} · ${STATUSES[entry.status]}`, textContent: `${icon(entry)} ${entry.title}` });
        chip.dataset.entry = entry.id;
        chip.onclick = event => { event.stopPropagation(); view === 'admin' ? edit(entry.id) : show(entry.id); };
        cell.append(chip);
      }
      if (view === 'admin') {
        cell.tabIndex = 0;
        cell.setAttribute('aria-label', `${date}${selectedPreset ? ` · add ${TEMPLATES[selectedPreset].label}` : ''}`);
        const place = template => { if (template && admin()) addPreset(template, date); };
        cell.onclick = () => place(selectedPreset);
        cell.onkeydown = event => { if (event.key === 'Enter') place(selectedPreset); };
        cell.ondragover = event => { if (admin()) { event.preventDefault(); cell.classList.add('drop'); } };
        cell.ondragleave = () => cell.classList.remove('drop');
        cell.ondrop = event => { event.preventDefault(); cell.classList.remove('drop'); place(event.dataTransfer.getData('text/plain')); };
      }
      grid.append(cell);
    }
  }

  function renderPublic() {
    const entries = publicEntries(data.entries);
    renderGrid('public', entries);
    const soon = upcoming(entries, now());
    $('dcal-public-agenda').replaceChildren(...(soon.length ? soon.map(entry => {
      const item = el('li');
      const button = el('button', { type: 'button', className: 'dcal-agenda-item', textContent: `${icon(entry)} ${entry.title} · ${when(entry)} · ${STATUSES[entry.status]}` });
      button.onclick = () => show(entry.id);
      item.append(button); return item;
    }) : [el('li', { className: 'quiet', textContent: 'Nothing scheduled yet. Check back soon.' })]));
    status('public', data.source === 'hosted'
      ? `Live community calendar${data.updatedAt ? ` · updated ${new Date(data.updatedAt).toLocaleDateString()}` : ''}.`
      : `Showing the published calendar file (live calendar unreachable: ${data.error}).`);
  }

  function show(id) {
    const entry = data.entries.find(item => item.id === id), panel = $('dcal-public-detail');
    if (!entry) return;
    const parts = [el('h3', { textContent: `${icon(entry)} ${entry.title}` }),
      el('p', { className: 'dcal-when', textContent: `${when(entry)} · ${STATUSES[entry.status]}` })];
    if (entry.description) parts.push(el('p', { textContent: entry.description }));
    if (entry.link) parts.push(el('p', {}, el('a', { className: 'dcal-link', href: entry.link, target: '_blank', rel: 'noopener noreferrer', textContent: `${new URL(entry.link).hostname} ↗` })));
    if (entry.cids?.length) {
      parts.push(el('p', { className: 'quiet', textContent: '📌 Pin these with your own IPFS (IPFS Desktop / Kubo or your Pinata). DLang never pins with a shared key on your behalf.' }));
      const list = el('ul', { className: 'dcal-cids' });
      for (const cid of entry.cids) {
        const message = el('span', { className: 'quiet', attrs: { role: 'status' } });
        const copy = el('button', { type: 'button', textContent: '⧉ Copy' });
        copy.onclick = async () => { try { await navigator.clipboard.writeText(cid); message.textContent = 'Copied.'; } catch { message.textContent = 'Copy unavailable; select the CID.'; } };
        const pin = el('button', { type: 'button', textContent: '📌 Pin with my IPFS' });
        pin.onclick = async () => {
          pin.disabled = true; message.textContent = 'Asking your IPFS to pin…';
          try { message.textContent = (await ipfs.pin(cid)).detail; }
          catch (error) {
            message.textContent = error.message;
            if (ipfs.settings?.provider === 'shared') {
              const settings = el('button', { type: 'button', textContent: '⚙ IPFS settings' });
              settings.onclick = () => { $('calendar-dialog').close(); openStorage(); };
              message.append(' ', settings);
            }
          } finally { pin.disabled = false; }
        };
        list.append(el('li', {}, el('code', { textContent: cid }), copy, pin, message));
      }
      parts.push(list);
    }
    panel.replaceChildren(...parts); panel.hidden = false;
  }

  function renderAdmin() {
    const isAdmin = admin(), local = readLocal();
    renderGrid('admin', adminEntries());
    $('dcal-admin-gate').textContent = isAdmin
      ? `☥ Calendar admin wallet connected. Drafts stay on this device until you publish.`
      : `View only. Connect a calendar admin wallet to edit (${(data.admins || []).map(address => `${address.slice(0, 6)}…${address.slice(-4)}`).join(', ') || 'none configured'}).`;
    for (const node of document.querySelectorAll('#calendar-admin-dialog [data-preset], #dcal-publish, #dcal-discard')) node.disabled = !isAdmin;
    document.querySelectorAll('#calendar-admin-dialog [data-preset]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.preset === selectedPreset)));
    const pending = local.entries.length + local.deleted.length;
    $('dcal-publish').textContent = `Publish calendar · 1 signature${pending ? ` · ${pending} change${pending === 1 ? '' : 's'}` : ''}`;
    if (!isAdmin) $('dcal-editor').hidden = true;
  }

  function saveLocal(entry) {
    const local = readLocal();
    local.entries = [...local.entries.filter(item => item.id !== entry.id), normalizeEntry(entry)];
    local.deleted = local.deleted.filter(id => id !== entry.id);
    writeLocal(local);
  }
  function addPreset(template, date) {
    const entry = presetEntry(template, date);
    saveLocal(entry); selectedPreset = '';
    renderAdmin(); edit(entry.id);
    status('admin', `${TEMPLATES[template].icon} ${TEMPLATES[template].label} drafted on ${date}. Edit and save; drafts stay private.`);
  }
  const utcInput = iso => iso.slice(0, 16);
  const fromInput = value => `${value}:00.000Z`;
  function edit(id) {
    const entry = adminEntries().find(item => item.id === id), form = $('dcal-editor');
    if (!entry) return;
    editingId = id;
    form.hidden = false;
    form.elements.title.value = entry.title;
    form.elements.status.value = entry.status;
    form.elements.start.value = utcInput(entry.startUtc);
    form.elements.end.value = utcInput(entry.endUtc);
    form.elements.description.value = entry.description;
    form.elements.link.value = entry.link;
    form.elements.cids.value = (entry.cids || []).join('\n');
    $('dcal-cids-field').hidden = entry.template !== 'ipfs-pinning';
    $('dcal-editor-title').textContent = `${icon(entry)} ${TEMPLATES[entry.template].label}`;
    form.elements.title.focus();
  }

  $('dcal-editor').onsubmit = event => {
    event.preventDefault();
    const form = event.currentTarget, entry = adminEntries().find(item => item.id === editingId);
    if (!entry || !admin()) return;
    try {
      saveLocal({ ...entry, title: form.elements.title.value, status: form.elements.status.value,
        startUtc: fromInput(form.elements.start.value), endUtc: fromInput(form.elements.end.value),
        description: form.elements.description.value, link: form.elements.link.value,
        cids: form.elements.cids.value.split(/[\s,]+/).filter(Boolean) });
      form.hidden = true; renderAdmin();
      status('admin', 'Saved on this device. Publish when ready.');
    } catch (error) { status('admin', error.message); }
  };
  $('dcal-delete').onclick = () => {
    if (!editingId || !admin()) return;
    const local = readLocal();
    local.entries = local.entries.filter(item => item.id !== editingId);
    if (data.entries.some(item => item.id === editingId)) local.deleted = [...new Set([...local.deleted, editingId])];
    writeLocal(local); $('dcal-editor').hidden = true; renderAdmin();
    status('admin', 'Removed locally. Publish to remove it from the public calendar.');
  };
  for (const node of document.querySelectorAll('#calendar-admin-dialog [data-preset]')) {
    node.ondragstart = event => event.dataTransfer.setData('text/plain', node.dataset.preset);
    node.onclick = () => { selectedPreset = selectedPreset === node.dataset.preset ? '' : node.dataset.preset; renderAdmin();
      status('admin', selectedPreset ? `Now tap a day for ${TEMPLATES[selectedPreset].label}.` : ''); };
  }
  $('dcal-publish').onclick = async () => {
    if (!admin()) return;
    const button = $('dcal-publish'); button.disabled = true;
    try {
      const entries = adminEntries();
      status('admin', 'Wallet signature: publish the public calendar (drafts stay private, no payment)…');
      const result = await client.publish(getSigner, entries);
      const local = readLocal();
      writeLocal({ version: 1, entries: local.entries.filter(entry => entry.status === 'draft'), deleted: [] });
      data = { ...parseCalendar(result), admins: result.admins || data.admins, updatedAt: result.updatedAt, source: 'hosted' };
      renderAdmin();
      status('admin', `✓ Published ${data.entries.length} entr${data.entries.length === 1 ? 'y' : 'ies'} to the community calendar.`);
    } catch (error) { status('admin', `Not published: ${error.message} Your edits remain on this device.`); }
    finally { button.disabled = !admin(); }
  };
  $('dcal-export').onclick = () => {
    try {
      const calendar = parseCalendar({ version: 1, timeZone: 'UTC', entries: publicEntries(adminEntries()) });
      const link = el('a', { href: URL.createObjectURL(new Blob([`${JSON.stringify(calendar, null, 2)}\n`], { type: 'application/json' })), download: 'community-calendar.json' });
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      status('admin', 'Exported public entries. Commit it as public/dlang/community-calendar.json for the static fallback.');
    } catch (error) { status('admin', error.message); }
  };
  $('dcal-discard').onclick = () => {
    writeLocal({ version: 1, entries: [], deleted: [] }); $('dcal-editor').hidden = true; renderAdmin();
    status('admin', 'Local edits discarded.');
  };
  for (const view of ['public', 'admin']) {
    $(`dcal-${view}-prev`).onclick = () => { anchors[view] = addDays(`${anchors[view]}-01`, -1).slice(0, 7); view === 'admin' ? renderAdmin() : renderPublic(); };
    $(`dcal-${view}-next`).onclick = () => { anchors[view] = addDays(`${anchors[view]}-01`, 32).slice(0, 7); view === 'admin' ? renderAdmin() : renderPublic(); };
  }
  window.addEventListener('dlang:wallet', () => { if ($('calendar-admin-dialog').open) renderAdmin(); });

  async function open(view, focus = '') {
    openDialog(view === 'admin' ? 'calendar-admin-dialog' : 'calendar-dialog');
    status(view, 'Loading calendar…');
    try {
      await load(true);
      if (view === 'admin') { renderAdmin(); status('admin', data.source === 'hosted' ? 'Live calendar loaded.' : `Live calendar unreachable (${data.error}); editing on top of the published file.`); }
      else {
        $('dcal-public-detail').hidden = true; renderPublic();
        const target = focus && upcoming(publicEntries(data.entries), now(), 50).find(entry => entry.template === focus);
        if (target) { anchors.public = utcDate(Math.max(now(), Date.parse(target.startUtc))).slice(0, 7); renderPublic(); show(target.id); }
      }
    } catch (error) { status(view, `Calendar unavailable: ${error.message}`); }
  }
  return {
    openPublic: focus => open('public', focus),
    openAdmin: () => open('admin'),
    async pinningStatus() {
      const result = await load(true);
      const campaigns = upcoming(publicEntries(result.entries), now(), 50).filter(entry => entry.template === 'ipfs-pinning' && entry.status !== 'cancelled');
      const live = campaigns.filter(entry => Date.parse(entry.startUtc) <= now());
      return campaigns.length
        ? { state: 'ready', detail: `${live.length ? `${live.length} pinning campaign${live.length === 1 ? '' : 's'} open now` : 'Next pinning campaign'}: ${campaigns[0].title} · ${when(campaigns[0])}. Pin with your own IPFS.` }
        : { state: 'idle', detail: 'No community pinning campaign scheduled. Watch the community calendar.' };
    }
  };
}
