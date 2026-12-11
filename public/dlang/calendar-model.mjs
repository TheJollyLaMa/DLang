// DLang community calendar data, shared by the browser and the hosted service.
// Entry shape and validation follow DecentCanopy scripts/canopy-dcal.mjs
// normalizeEntry (ba97ff75, Apache-2.0; see ./vendor/dcal/NOTICE), with DLang
// templates and optional IPFS CIDs for pinning campaigns.
export const TEMPLATES = Object.freeze({
  'ipfs-pinning': { kind: 'campaign', icon: '📌', label: 'IPFS pinning campaign', hours: 7 * 24 },
  'voice-week': { kind: 'event', icon: '🎙', label: 'Word voice week', hours: 7 * 24 },
  'community-event': { kind: 'event', icon: '🤝', label: 'Community event', hours: 2 },
});
export const STATUSES = Object.freeze({ draft: 'Draft · admin only', tentative: 'Tentative · dates may move', published: 'Scheduled', cancelled: 'Cancelled' });
export const MAX_ENTRIES = 500;
export const MAX_CIDS = 50;
const ID = /^[a-z0-9][a-z0-9:-]{0,99}$/;
const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const CID = /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|bafy[a-z2-7]{20,120}|bafk[a-z2-7]{20,120})$/;

export function normalizeEntry(raw) {
  const entry = raw || {};
  if (!ID.test(entry.id || '')) throw Error('Calendar entries need a lowercase id');
  const template = TEMPLATES[entry.template] ? entry.template : entry.kind === 'campaign' ? 'ipfs-pinning' : 'community-event';
  const kind = TEMPLATES[template].kind;
  if (entry.kind && entry.kind !== kind) throw Error('Entry kind does not match its template');
  const title = String(entry.title || '').trim();
  if (!title || title.length > 100) throw Error('Give the entry a title of up to 100 characters');
  if (!STATUSES[entry.status]) throw Error('Choose draft, tentative, scheduled or cancelled');
  for (const key of ['startUtc', 'endUtc']) {
    if (!UTC_ISO.test(entry[key] || '') || !Number.isFinite(Date.parse(entry[key]))) throw Error('Use explicit UTC dates');
  }
  const startUtc = new Date(entry.startUtc).toISOString(), endUtc = new Date(entry.endUtc).toISOString();
  if (Date.parse(endUtc) <= Date.parse(startUtc)) throw Error('The entry must end after it starts');
  const description = String(entry.description || '').trim();
  if (description.length > 1200) throw Error('Keep the description under 1,200 characters');
  const link = String(entry.link || '').trim();
  if (link) {
    let url;
    try { url = new URL(link); } catch { throw Error('Links must be full HTTPS URLs'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Links must be credential-free HTTPS URLs');
  }
  const result = { id: entry.id, kind, template, title, status: entry.status, startUtc, endUtc, description, link };
  if (template === 'ipfs-pinning') {
    const cids = [...new Set((Array.isArray(entry.cids) ? entry.cids : []).map(value => String(value).trim()).filter(Boolean))];
    if (cids.length > MAX_CIDS || cids.some(value => !CID.test(value))) throw Error(`Pinning campaigns take up to ${MAX_CIDS} valid IPFS CIDs`);
    result.cids = cids;
  }
  return result;
}

export function parseCalendar(data, { allowDrafts = false } = {}) {
  if (data?.version !== 1 || data.timeZone !== 'UTC' || !Array.isArray(data.entries) || data.entries.length > MAX_ENTRIES) {
    throw Error('Calendar must be version 1, UTC, with up to 500 entries');
  }
  const seen = new Set();
  const entries = data.entries.map(normalizeEntry);
  for (const entry of entries) {
    if (seen.has(entry.id)) throw Error(`Duplicate calendar entry: ${entry.id}`);
    if (entry.status === 'draft' && !allowDrafts) throw Error('Drafts stay with the admin; publish tentative, scheduled or cancelled entries');
    seen.add(entry.id);
  }
  return { version: 1, timeZone: 'UTC', entries: entries.sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc)) };
}

export const publicEntries = entries => entries.filter(entry => entry.status !== 'draft');

export function presetEntry(template, date, suffix = Math.random().toString(36).slice(2, 7)) {
  const preset = TEMPLATES[template];
  if (!preset || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw Error('Choose a preset and a day');
  const startUtc = `${date}T15:00:00.000Z`;
  return normalizeEntry({ id: `dlang-${template}-${date}-${suffix}`, template, title: preset.label, status: 'draft',
    startUtc, endUtc: new Date(Date.parse(startUtc) + preset.hours * 3600000).toISOString(),
    description: '', link: '', cids: [] });
}

export function isCalendarAdmin(admins, address) {
  return typeof address === 'string' && admins.some(admin => admin.toLowerCase() === address.toLowerCase());
}

// Local admin edits win over the published copy of the same id.
export function mergeEntries(published = [], local = []) {
  const byId = new Map(published.map(entry => [entry.id, entry]));
  for (const entry of local) byId.set(entry.id, { ...entry, localEdit: true });
  return [...byId.values()].sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

export function upcoming(entries, now = Date.now(), limit = 8) {
  return entries.filter(entry => Date.parse(entry.endUtc) > now).slice(0, limit);
}
