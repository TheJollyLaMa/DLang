#!/usr/bin/env node
// Weekly scene photo job. Generates at most SCENE_LIBRARY_POLICY.weeklyCreditCap
// credits of draft Runway stills per ISO week into public/dlang/scene-library/.
// Idempotent per week: the catalog's runs[week].tasks journal is written before
// each paid request, so re-runs poll saved task IDs instead of regenerating.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRunway } from './runway-client.mjs';
import { CONCEPTS } from '../public/dlang/scenes.mjs';
import { SCENE_LIBRARY_POLICY, isoWeek, scenePrompt, selectConcepts, libraryCounts, validateSceneLibrary } from '../public/dlang/scene-library.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const RIGHTS = 'Provider account terms; operator visual, recognition and rights review pending before lesson use.';

export function ffmpegProcessor(source) {
  const run = args => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', ...args, 'pipe:1'],
    { input: source, maxBuffer: 20 * 1024 * 1024 });
  return {
    image: run(['-vf', 'scale=1280:720:force_original_aspect_ratio=decrease', '-q:v', '3', '-f', 'image2pipe', '-c:v', 'mjpeg']),
    preview: run(['-vf', 'scale=360:216:force_original_aspect_ratio=decrease,pad=360:216:(ow-iw)/2:(oh-ih)/2:white',
      '-c:v', 'libwebp', '-quality', '75', '-f', 'webp'])
  };
}

function imageType(data) {
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (data[0] === 0xff && data[1] === 0xd8) return 'jpeg';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Seeds the library with the November pilot stills already served from sensory/.
export function seedFromSensory(sensory, concepts) {
  const library = { version: 1, policy: { ...SCENE_LIBRARY_POLICY }, concepts: Object.fromEntries(concepts.map(c => [c, []])), runs: {} };
  for (const asset of sensory.assets) {
    if (asset.kind !== 'image' || !concepts.includes(asset.concept) || !asset.preview) continue;
    library.concepts[asset.concept].push({
      id: `${asset.concept}-${asset.id}`, concept: asset.concept, version: library.concepts[asset.concept].length + 1,
      status: asset.status === 'withdrawn' ? 'withdrawn' : 'draft', month: asset.batch?.month, generatedAt: asset.source.generatedAt,
      image: { path: asset.path, bytes: asset.bytes, sha256: asset.sha256 },
      preview: { path: asset.preview.path, bytes: asset.preview.bytes, sha256: asset.preview.sha256 },
      source: { provider: asset.source.provider, model: asset.source.model, prompt: asset.source.prompt, taskId: asset.source.taskId, sha256: asset.source.sha256 },
      credits: 5, review: null, rights: RIGHTS, origin: `sensory-catalog ${asset.id}`
    });
  }
  return library;
}

export async function runWeekly({ publicDir = path.join(ROOT, 'public/dlang'), week = isoWeek(), concepts = CONCEPTS,
  runway = createRunway(), processImage = ffmpegProcessor, now = () => new Date(), pollOptions, log = console.log } = {}) {
  if (!/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(week)) throw Error('Week must look like 2026-W50.');
  const currentWeek = isoWeek(now());
  // Future weeks would silently pre-empt that week's scheduled run.
  if (week > currentWeek) throw Error(`Week ${week} is after the current week ${currentWeek}.`);
  const policy = SCENE_LIBRARY_POLICY, catalogFile = path.join(publicDir, 'scene-library.json');
  let library;
  try { library = JSON.parse(await fs.readFile(catalogFile, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    library = seedFromSensory(JSON.parse(await fs.readFile(path.join(publicDir, 'sensory-catalog.json'), 'utf8')), concepts);
  }
  validateSceneLibrary(library);
  for (const concept of concepts) library.concepts[concept] ??= [];
  const save = async () => {
    validateSceneLibrary(library);
    await fs.writeFile(`${catalogFile}.tmp`, JSON.stringify(library, null, 2) + '\n');
    await fs.rename(`${catalogFile}.tmp`, catalogFile);
  };
  const run = library.runs[week] ??= { status: 'pending', startedAt: now().toISOString(), creditCap: policy.weeklyCreditCap,
    reserveBalance: policy.reserveBalance, creditsReserved: 0, tasks: [], ...(week < currentWeek ? { backfill: true } : {}) };
  const dirName = week.toLowerCase(), folder = path.join(publicDir, 'scene-library', dirName);

  async function finish(task) {
    const result = await runway.waitForTask(task.taskId, pollOptions);
    if (result.status === 'PENDING') { log(`${task.concept}: task still running; will poll on the next run.`); return; }
    if (result.status !== 'SUCCEEDED') { Object.assign(task, { state: 'failed', providerStatus: result.status }); await save(); return; }
    const original = await runway.download(result.output);
    if (!original.length || original.length > 15 * 1024 * 1024 || !imageType(original)) throw Error(`${task.concept}: downloaded output is not a bounded image.`);
    const { image, preview } = await processImage(original);
    if (imageType(image) !== 'jpeg' || imageType(preview) !== 'webp' || image.length > 1024 * 1024) throw Error(`${task.concept}: derivative image invalid or over 1 MB.`);
    await fs.mkdir(folder, { recursive: true });
    const versions = library.concepts[task.concept];
    const version = Math.max(0, ...versions.map(item => item.version)) + 1;
    const id = `${task.concept}-${dirName}`;
    const files = { image: `${id}.jpg`, preview: `${id}-preview.webp` };
    await fs.writeFile(path.join(folder, files.image), image);
    await fs.writeFile(path.join(folder, files.preview), preview);
    versions.push({ id, concept: task.concept, version, status: 'draft', week, generatedAt: task.requestedAt,
      image: { path: `scene-library/${dirName}/${files.image}`, bytes: image.length, sha256: sha256(image), width: 1280, height: 720 },
      preview: { path: `scene-library/${dirName}/${files.preview}`, bytes: preview.length, sha256: sha256(preview) },
      source: { provider: 'Runway', model: task.model, prompt: task.prompt, taskId: task.taskId, sha256: sha256(original), bytes: original.length },
      credits: policy.creditsPerImage, review: null, rights: RIGHTS });
    Object.assign(task, { state: 'saved', savedAt: now().toISOString(), libraryId: id });
    await save();
    log(JSON.stringify({ saved: id, version, bytes: image.length, review: 'pending' }));
  }

  let touched = false;
  // 1. Resume: never repeat a request; poll anything that has a task ID.
  for (const task of run.tasks) {
    if (task.state === 'requested') touched = true;
    if (task.state === 'requested' && !task.taskId) { task.state = 'ambiguous'; await save(); log(`${task.concept}: ambiguous request kept, not repeated.`); }
    if (task.state === 'requested') await finish(task);
  }
  const plannedImages = Math.floor(policy.weeklyCreditCap / policy.creditsPerImage);
  const remaining = plannedImages - run.tasks.length;
  if (remaining > 0 && run.status !== 'complete') {
    // 2. Budget gates before any new paid request.
    touched = true;
    if (run.status === 'refused-reserve') run.status = 'pending';
    let balance = await runway.balance();
    run.initialBalance ??= balance;
    if (balance < policy.reserveBalance) {
      run.status = 'refused-reserve'; run.refusedAt = now().toISOString(); run.observedBalance = balance; await save();
      throw Error(`Runway balance ${balance} is below the ${policy.reserveBalance}-credit reserve; no generation started.`);
    }
    for (const concept of selectConcepts(library, concepts, remaining, run.tasks.map(task => task.concept))) {
      const cost = policy.creditsPerImage;
      const spent = Math.max(run.creditsReserved, run.initialBalance - balance);
      if (spent + cost > policy.weeklyCreditCap) { log('Weekly credit cap reached.'); break; }
      if (balance - cost < policy.reserveBalance) { log('Reserve balance reached; stopping.'); break; }
      const version = Math.max(0, ...library.concepts[concept].map(item => item.version)) + 1;
      const task = { concept, model: policy.model, prompt: scenePrompt(concept, version), state: 'requested', requestedAt: now().toISOString() };
      run.tasks.push(task); run.creditsReserved += cost;
      await save();
      task.taskId = await runway.textToImage({ model: task.model, promptText: task.prompt, ratio: policy.ratio });
      await save();
      await finish(task);
      balance = await runway.balance();
    }
  }
  const pending = run.tasks.some(task => task.state === 'requested');
  if (run.status !== 'refused-reserve') run.status = pending ? 'pending' : 'complete';
  if (touched && run.initialBalance !== undefined) {
    run.finalBalance = await runway.balance();
    run.observedBalanceDrop = run.initialBalance - run.finalBalance;
  }
  if (!pending) run.completedAt ??= now().toISOString();
  await save();
  log(JSON.stringify({ week, status: run.status, saved: run.tasks.filter(t => t.state === 'saved').length,
    creditsReserved: run.creditsReserved, balance: run.finalBalance, counts: libraryCounts(library, concepts) }));
  return library;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const weekArg = process.argv.indexOf('--week');
  runWeekly(weekArg > 0 ? { week: process.argv[weekArg + 1] } : {})
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
