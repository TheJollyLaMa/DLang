'use strict';
const fs = require('node:fs/promises');
const { getAddress } = require('ethers');
const { writeDurableJSON } = require('./durable-json.cjs');

const WINDOW = 5 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function createWordUsage({ storePath, words, now = Date.now }) {
  if (!words) throw Error('A shared WORD library is required for playback counts.');
  let state;
  try { state = JSON.parse(await fs.readFile(storePath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { since: new Date(now()).toISOString(), counts: {}, recent: [] };
  }
  if (!Number.isFinite(Date.parse(state.since)) || !state.counts || Array.isArray(state.counts)
    || typeof state.counts !== 'object' || Object.entries(state.counts).some(([id, n]) => !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(n) || n < 1)
    || !Array.isArray(state.recent) || state.recent.some(row => !uuid.test(row.eventId) || !state.counts[row.recordId] || !Number.isSafeInteger(row.at))) {
    throw Error('Invalid durable playback counts.');
  }
  await writeDurableJSON(storePath, state);
  let queue = Promise.resolve(), queued = 0;
  function profile(address) {
    const author = getAddress(address).toLowerCase();
    return { author, since: state.since, recordings: words.list().records.filter(row => row.authorId === author)
      .map(({ id, payload, publishedAt }) => ({ id, concept: payload.voice.concept, language: payload.voice.language,
        publishedAt, completions: state.counts[id] || 0 })) };
  }
  function complete({ recordId, eventId, at }) {
    if (queued >= 64) throw Error('Playback counter is busy.');
    queued++;
    const result = queue.then(async () => {
      if (!uuid.test(eventId) || !Number.isSafeInteger(at) || at < now() - WINDOW || at > now() + WINDOW
        || !words.list().records.some(row => row.id === recordId)) throw Error('Unknown recording or expired playback report.');
      const recent = state.recent.filter(row => row.at >= now() - WINDOW);
      const seen = recent.find(row => row.eventId === eventId);
      if (seen) {
        if (seen.at !== at || seen.recordId !== recordId) throw Error('Conflicting playback report.');
      } else {
        if (recent.length >= 4096) throw Error('Playback counter is at capacity.');
        const n = (state.counts[recordId] || 0) + 1;
        if (!Number.isSafeInteger(n)) throw Error('Playback counter limit reached.');
        const next = { ...state, counts: { ...state.counts, [recordId]: n }, recent: [...recent, { eventId, recordId, at }] };
        await writeDurableJSON(storePath, next); state = next;
      }
      return { counted: true };
    }).finally(() => { queued--; });
    queue = result.catch(() => {});
    return result;
  }
  return { profile, complete };
}
module.exports = { createWordUsage };
