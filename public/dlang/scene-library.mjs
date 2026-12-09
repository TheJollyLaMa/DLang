// Weekly scene photo library: draft AI-generated photos per scene concept,
// kept for later recall. Nothing here approves an image for lessons; lesson
// use still goes through the reviewed artwork import (artwork-catalog.json).
export const SCENE_LIBRARY_POLICY = Object.freeze({
  weeklyCreditCap: 60, creditsPerImage: 5, reserveBalance: 150,
  model: 'gen4_image', ratio: '1280:720', schedule: 'Mondays 14:17 UTC'
});
const NATURAL = new Set(['cat', 'bird', 'tree', 'flower']);
const SUBJECT = { clock: 'analog wall clock with plain tick marks instead of numerals' };
const BACKDROPS = ['plain warm ivory', 'soft pale sage green', 'soft pale sky blue', 'light warm sand', 'soft pale lavender', 'light dove grey'];
const VIEWS = ['seen from the front', 'in a gentle three-quarter view', 'seen from the side', 'seen from slightly above'];
const PATH = /^(scene-library\/\d{4}-w\d{2}\/[a-z0-9-]+\.(jpg|webp)|sensory\/\d{4}-\d{2}\/[a-z0-9-]+\.(png|webp))$/;

export function isoWeek(date = new Date()) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((day - yearStart) / 86400000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function scenePrompt(concept, version) {
  const backdrop = BACKDROPS[(version - 1) % BACKDROPS.length];
  const view = VIEWS[(version - 1) % VIEWS.length];
  return `One clearly recognizable ${SUBJECT[concept] || concept}, entirely visible, ${view}, centered with generous empty space on a ${backdrop} background. ${
    NATURAL.has(concept) ? 'Realistic natural photograph' : 'Realistic product photograph'
  }. Educational vocabulary illustration. No text, letters, numbers, logos, extra objects, people or dramatic shadows.`;
}

const liveVersions = (library, concept) => (library.concepts[concept] || []).filter(item => item.status !== 'withdrawn');

export function libraryCounts(library, concepts) {
  return Object.fromEntries(concepts.map(concept => [concept, liveVersions(library, concept).length]));
}

// Deterministic round-robin: fewest saved photos first, then the concept whose
// newest photo is oldest, then scene order.
export function selectConcepts(library, concepts, limit, exclude = []) {
  const skip = new Set(exclude);
  return concepts.filter(concept => !skip.has(concept)).map((concept, index) => {
    const versions = liveVersions(library, concept);
    return { concept, index, count: versions.length,
      newest: versions.map(item => item.generatedAt).sort().at(-1) || '' };
  }).sort((a, b) => a.count - b.count || a.newest.localeCompare(b.newest) || a.index - b.index)
    .slice(0, Math.max(0, limit)).map(item => item.concept);
}

export function validateSceneLibrary(library) {
  if (library?.version !== 1 || !library.concepts || typeof library.concepts !== 'object' || !library.runs || typeof library.runs !== 'object') {
    throw Error('Scene library is invalid.');
  }
  const ids = new Set();
  for (const [concept, versions] of Object.entries(library.concepts)) {
    if (!/^[a-z][a-z0-9-]*$/.test(concept) || !Array.isArray(versions) || versions.length > 520) throw Error('Scene library concept is invalid.');
    for (const item of versions) {
      if (!item || !/^[a-z0-9-]+$/.test(item.id) || ids.has(item.id) || item.concept !== concept
        || !Number.isInteger(item.version) || item.version < 1 || !['draft', 'withdrawn'].includes(item.status)
        || !PATH.test(item.image?.path || '') || !PATH.test(item.preview?.path || '')
        || !/^[a-f0-9]{64}$/.test(item.image.sha256) || !Number.isInteger(item.image.bytes) || item.image.bytes < 1 || item.image.bytes > 2 * 1024 * 1024
        || !/^[a-f0-9]{64}$/.test(item.preview.sha256) || !Number.isInteger(item.preview.bytes) || item.preview.bytes > 100000
        || item.source?.provider !== 'Runway' || !item.source.model || !item.source.prompt || typeof item.source.taskId !== 'string'
        || Number.isNaN(Date.parse(item.generatedAt))) {
        throw Error(`Scene library entry ${item?.id || concept} has invalid provenance or media metadata.`);
      }
      ids.add(item.id);
    }
  }
  return library;
}

export async function mountSceneLibrary({ root, fetchImpl = globalThis.fetch, base = './dlang/' }) {
  root.innerHTML = `<h3>Scene photo library</h3>
    <p>Weekly AI-generated draft photos for each scene object, saved for later choice. Drafts are not shown in lessons until a human reviews and imports one.</p>
    <label>Scene object <select data-scene-library-concept aria-label="Scene object"></select></label>
    <p data-scene-library-status role="status">Loading saved scene photos...</p>
    <div data-scene-library-gallery></div>`;
  const select = root.querySelector('[data-scene-library-concept]'), gallery = root.querySelector('[data-scene-library-gallery]');
  const status = text => { root.querySelector('[data-scene-library-status]').textContent = text; };
  let library;
  function show(concept) {
    gallery.replaceChildren();
    const versions = liveVersions(library, concept).slice().sort((a, b) => b.version - a.version);
    for (const item of versions) {
      const figure = document.createElement('figure'), link = document.createElement('a'), image = document.createElement('img'), caption = document.createElement('figcaption');
      link.href = `${base}${item.image.path}`; link.target = '_blank'; link.rel = 'noopener';
      image.src = `${base}${item.preview.path}`; image.alt = `${concept}, version ${item.version}: AI-generated draft photo, review pending`;
      image.loading = 'lazy'; image.width = 240; image.height = 135; image.style.maxWidth = '100%';
      caption.textContent = `v${item.version} · ${item.week || item.month} · ${item.status} · ${item.id}`;
      link.append(image); figure.append(link, caption); gallery.append(figure);
    }
    status(`${concept}: ${versions.length} saved photo${versions.length === 1 ? '' : 's'}. Open one to view full size; none are in lesson rotation.`);
  }
  try {
    const response = await fetchImpl(`${base}scene-library.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`Scene library HTTP ${response.status}`);
    library = validateSceneLibrary(await response.json());
    for (const concept of Object.keys(library.concepts)) {
      select.add(new Option(`${concept} (${liveVersions(library, concept).length})`, concept));
    }
    select.onchange = () => show(select.value);
    if (select.value) show(select.value); else status('No scene photos saved yet.');
  } catch (error) { status(`Scene photo library unavailable: ${error.message}`); }
  return { show: concept => { select.value = concept; show(concept); } };
}
