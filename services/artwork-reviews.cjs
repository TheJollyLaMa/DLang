'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { verifyMessage, getAddress } = require('ethers');
const { writeDurableJSON } = require('./durable-json.cjs');

async function createArtworkReviews({ storePath, library, admins }) {
  if (!path.isAbsolute(storePath)) throw Error('A durable absolute artwork review store path is required.');
  const { validateSceneLibrary } = await import('../public/dlang/scene-library.mjs');
  const { visualApprovalMessage, visualBatchMessage } = await import('../public/dlang/art-review.mjs');
  const candidates = Object.values(validateSceneLibrary(library).concepts).flat().filter(item => item.status === 'draft');
  admins = admins.map(getAddress);
  let reviews;
  try { reviews = JSON.parse(await fs.readFile(storePath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; reviews = []; }
  if (!Array.isArray(reviews)) throw Error('Invalid visual approval journal.');
  function reviewer({ origin, id, sha256, items, concept, signature }) {
    return verifyMessage(items ? visualBatchMessage(origin, concept, items) : visualApprovalMessage(origin, id, sha256), signature);
  }
  for (const row of reviews) if (reviewer(row) !== row.reviewer) throw Error('Visual approval signature mismatch.');
  await writeDurableJSON(storePath, reviews);
  const approved = (id, sha256) => reviews.some(row => (row.items || [row]).some(item => item.id === id && item.sha256 === sha256));
  const list = address => {
    const canReview = admins.includes(getAddress(address));
    return { canReview, pending: canReview ? candidates.filter(item => !approved(item.id, item.image.sha256))
      .map(({ id, concept, version, image }) => ({ id, concept, version, image })) : [] };
  };
  let queue = Promise.resolve();
  return { list, approve(body, origin) {
    const operation = queue.then(async () => {
      if ('items' in body) {
        const { concept, items, signature } = body;
        visualBatchMessage(origin, concept, items);
        if (items.some(({ id, sha256 }) => !candidates.some(row => row.concept === concept && row.id === id && row.image.sha256 === sha256))) throw Error('Unknown, changed or withdrawn artwork.');
        const row = { concept, items: items.map(({ id, sha256 }) => ({ id, sha256 })), origin, signature };
        row.reviewer = reviewer(row);
        if (!admins.includes(row.reviewer)) throw Error('Artwork admin signature required.');
        if (!items.every(({ id, sha256 }) => approved(id, sha256))) {
          const next = [...reviews, { ...row, reviewedAt: new Date().toISOString() }];
          await writeDurableJSON(storePath, next); reviews = next;
        }
        return { approved: true, concept, items: row.items };
      }
      const { id, sha256, signature } = body;
      const item = candidates.find(row => row.id === id && row.image.sha256 === sha256);
      if (!item) throw Error('Unknown, changed or withdrawn artwork.');
      const row = { id, sha256, origin, signature };
      row.reviewer = reviewer(row);
      if (!admins.includes(row.reviewer)) throw Error('Artwork admin signature required.');
      if (!approved(id, sha256)) {
        const next = [...reviews, { ...row, reviewedAt: new Date().toISOString() }];
        await writeDurableJSON(storePath, next); reviews = next;
      }
      return { approved: true, id, sha256 };
    });
    queue = operation.catch(() => {});
    return operation;
  } };
}

async function handleArtworkReviews(req, res, service, origins) {
  if (new URL(req.url, 'http://localhost').pathname !== '/api/artwork-reviews') return false;
  const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (!service) send(503, { error: 'Visual review storage unavailable.' });
  else if (req.method === 'GET') {
    try { send(200, service.list(new URL(req.url, 'http://localhost').searchParams.get('address'))); }
    catch { send(400, { error: 'Valid admin address required.' }); }
  }
  else if (req.method !== 'POST') send(405, { error: 'Unsupported review operation.' });
  else if (!origins.includes(req.headers.origin) || req.headers['content-type'] !== 'application/json') send(403, { error: 'Allowed-origin JSON required.' });
  else try {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 8192) throw Error('Approval exceeds size limit.'); chunks.push(chunk); }
    send(200, await service.approve(JSON.parse(Buffer.concat(chunks).toString()), req.headers.origin));
  } catch (error) { send(400, { error: error.message }); }
  return true;
}
module.exports = { createArtworkReviews, handleArtworkReviews };
