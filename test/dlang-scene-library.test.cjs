const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(32, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16, 3)]);
const CONCEPTS = ['chair', 'table', 'cat', 'clock'];

function mockRunway({ balance = 940, cost = 5, statuses = {} } = {}) {
  const state = { credits: balance, created: [], polled: [] };
  return Object.assign(state, {
    async balance() { return state.credits; },
    async textToImage({ promptText }) {
      assert.doesNotMatch(promptText, /\$\{/);
      state.credits -= cost;
      const id = `task-${state.created.length + 1}`;
      state.created.push({ id, promptText });
      return id;
    },
    async waitForTask(id) {
      state.polled.push(id);
      return statuses[id] ? { status: statuses[id] } : { status: 'SUCCEEDED', output: `https://runway.example/${id}.png` };
    },
    async download() { return PNG; }
  });
}

async function setup(t, seed) {
  const dir = fs.mkdtempSync(path.join(__dirname, '.scene-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'sensory-catalog.json'), JSON.stringify({ version: 1, assets: [] }));
  if (seed) fs.writeFileSync(path.join(dir, 'scene-library.json'), JSON.stringify(seed));
  const { runWeekly } = await import('../scripts/weekly-scenes.mjs');
  const run = (runway, extra = {}) => runWeekly({ publicDir: dir, week: '2026-W50', concepts: CONCEPTS, runway,
    processImage: () => ({ image: JPEG, preview: WEBP }), log: () => {}, ...extra });
  return { dir, run };
}

const version = (concept, n, generatedAt) => ({ id: `${concept}-v${n}`, concept, version: n, status: 'draft', generatedAt,
  image: { path: `scene-library/2026-w01/${concept}-v${n}.jpg`, bytes: 1, sha256: 'a'.repeat(64) },
  preview: { path: `scene-library/2026-w01/${concept}-v${n}-preview.webp`, bytes: 1, sha256: 'a'.repeat(64) },
  source: { provider: 'Runway', model: 'gen4_image', prompt: 'p', taskId: 't' } });

test('selection is a deterministic round-robin favouring scenes with the fewest photos', async () => {
  const { selectConcepts, isoWeek, scenePrompt } = await import('../public/dlang/scene-library.mjs');
  const library = { version: 1, runs: {}, concepts: {
    chair: [version('chair', 1, '2026-11-13T00:00:00.000Z'), version('chair', 2, '2026-12-01T00:00:00.000Z')],
    table: [version('table', 1, '2026-11-14T00:00:00.000Z')], cat: [version('cat', 1, '2026-11-13T00:00:00.000Z')], clock: [] } };
  assert.deepEqual(selectConcepts(library, CONCEPTS, 3), ['clock', 'cat', 'table']);
  assert.deepEqual(selectConcepts(library, CONCEPTS, 10, ['clock']), ['cat', 'table', 'chair']);
  assert.equal(isoWeek(new Date('2026-12-09T19:49:00Z')), '2026-W50');
  assert.equal(isoWeek(new Date('2027-01-01T12:00:00Z')), '2026-W53');
  assert.match(scenePrompt('clock', 1), /instead of numerals/);
  assert.notEqual(scenePrompt('cat', 2), scenePrompt('cat', 3));
  assert.match(scenePrompt('cup', 4), /No text, letters, numbers, logos/);
});

test('weekly run saves draft versions, honours the 60-credit cap and is idempotent', async t => {
  const { run, dir } = await setup(t);
  const runway = mockRunway();
  const library = await run(runway);
  assert.equal(runway.created.length, 4, 'one photo per scene concept when fewer than the cap');
  const record = library.runs['2026-W50'];
  assert.equal(record.status, 'complete');
  assert.equal(record.creditsReserved, 20);
  assert.equal(record.observedBalanceDrop, 20);
  for (const concept of CONCEPTS) {
    const [item] = library.concepts[concept];
    assert.equal(item.status, 'draft');
    assert.equal(item.review, null);
    assert.equal(item.source.taskId.startsWith('task-'), true);
    const data = fs.readFileSync(path.join(dir, item.image.path));
    assert.equal(createHash('sha256').update(data).digest('hex'), item.image.sha256);
  }
  const again = await run(runway);
  assert.equal(runway.created.length, 4, 're-run in the same week must not spend again');
  assert.deepEqual(again.runs['2026-W50'], library.runs['2026-W50']);

  const { run: runMany } = await setup(t);
  const many = mockRunway();
  const big = await runMany(many, { concepts: Array.from({ length: 20 }, (_, i) => `scene${String.fromCharCode(97 + i)}`) });
  assert.equal(many.created.length, 12, 'cap of 60 credits allows at most twelve 5-credit stills');
  assert.ok(big.runs['2026-W50'].observedBalanceDrop <= 60);
  const overspend = mockRunway({ cost: 20 });
  const { run: runCostly } = await setup(t);
  await runCostly(overspend);
  assert.equal(overspend.created.length, 3, 'observed provider spend also stops the run at the cap');
});

test('past weeks can be backfilled under their own cap and are marked; future weeks are refused', async t => {
  const { run } = await setup(t);
  const runway = mockRunway();
  const now = () => new Date('2026-12-09T20:00:00Z');
  await assert.rejects(run(runway, { week: '2026-W51', now }), /after the current week/);
  assert.equal(runway.created.length, 0);
  const library = await run(runway, { week: '2026-W49', now });
  assert.equal(library.runs['2026-W49'].backfill, true);
  assert.equal(library.concepts.clock[0].week, '2026-W49');
  const current = await run(runway, { now });
  assert.equal(current.runs['2026-W50'].backfill, undefined);
  assert.equal(runway.created.length, 8, 'each week spends under its own cap');
  assert.deepEqual(Object.values(current.concepts).map(items => items.length), [2, 2, 2, 2]);
});

test('reserve balance is enforced before any paid request', async t => {
  const { run } = await setup(t);
  const low = mockRunway({ balance: 149 });
  await assert.rejects(run(low), /reserve/);
  assert.equal(low.created.length, 0);
  const edge = mockRunway({ balance: 160 });
  const { run: runEdge } = await setup(t);
  await runEdge(edge);
  assert.equal(edge.created.length, 2, 'stops before dipping below 150 credits');
});

test('interrupted runs resume by polling journalled task IDs instead of regenerating', async t => {
  const { run } = await setup(t);
  const first = mockRunway({ statuses: { 'task-2': 'FAILED' } });
  first.download = async url => { if (url.includes('task-3')) throw Error('network dropped'); return PNG; };
  await assert.rejects(run(first), /network dropped/);
  const resumed = mockRunway({ balance: first.credits });
  resumed.created = first.created.slice();
  const library = await run(resumed);
  const record = library.runs['2026-W50'];
  assert.deepEqual(resumed.polled.slice(0, 1), ['task-3'], 'resumes the journalled task first');
  assert.equal(resumed.created.length, 4, 'only the never-requested concept is newly generated');
  assert.equal(record.tasks.find(task => task.taskId === 'task-2').state, 'failed', 'failed tasks are not regenerated');
  assert.equal(record.creditsReserved, 20);

  const { run: runAmbiguous } = await setup(t, { version: 1, concepts: {}, runs: { '2026-W50': { status: 'pending', creditsReserved: 5,
    initialBalance: 940, tasks: [{ concept: 'cat', state: 'requested', prompt: 'p', model: 'gen4_image', requestedAt: '2026-12-09T00:00:00.000Z' }] } } });
  const ambiguous = mockRunway();
  const after = await runAmbiguous(ambiguous);
  assert.equal(after.runs['2026-W50'].tasks[0].state, 'ambiguous');
  assert.ok(!ambiguous.created.some(task => /recognizable cat/.test(task.promptText)), 'ambiguous request is never repeated');
});

test('committed scene library is valid, hash-checked and keeps every photo as a draft', async () => {
  const { validateSceneLibrary } = await import('../public/dlang/scene-library.mjs');
  const { CONCEPTS: SCENE_CONCEPTS } = await import('../public/dlang/scenes.mjs');
  const library = validateSceneLibrary(JSON.parse(fs.readFileSync(path.join(__dirname, '../public/dlang/scene-library.json'))));
  assert.deepEqual(Object.keys(library.concepts).sort(), [...SCENE_CONCEPTS].sort());
  for (const item of Object.values(library.concepts).flat()) {
    assert.equal(item.status, 'draft');
    for (const file of [item.image, item.preview]) {
      const data = fs.readFileSync(path.join(__dirname, '../public/dlang', file.path));
      assert.equal(data.length, file.bytes);
      assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256);
    }
  }
  for (const record of Object.values(library.runs)) {
    assert.ok(record.creditsReserved <= 60);
    if (record.observedBalanceDrop !== undefined) assert.ok(record.finalBalance >= 0);
  }
});
