// Shared Runway API client, extracted from the November sensory pilot.
// The secret is only ever sent as a bearer header; errors never include it.
export const RUNWAY_API = 'https://api.dev.runwayml.com/v1';
export const RUNWAY_VERSION = '2024-11-06';

export function createRunway({ secret = process.env.RUNWAYML_API_SECRET, fetchImpl = globalThis.fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  async function request(endpoint, body) {
    if (!secret) throw Error('RUNWAYML_API_SECRET is required.');
    const response = await fetchImpl(`${RUNWAY_API}/${endpoint}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${secret}`, 'X-Runway-Version': RUNWAY_VERSION, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) throw Error(`Runway ${endpoint.split('/')[0]} HTTP ${response.status}; inspect journal before retrying.`);
    return response.json();
  }
  return {
    request,
    async balance() {
      const account = await request('organization');
      if (!Number.isFinite(account?.creditBalance)) throw Error('Runway organization returned no credit balance.');
      return account.creditBalance;
    },
    async textToImage({ model = 'gen4_image', promptText, ratio = '1280:720' }) {
      const task = await request('text_to_image', { model, promptText, ratio });
      if (typeof task?.id !== 'string') throw Error('Runway returned no task ID; inspect ambiguous request.');
      return task.id;
    },
    // Resolves { status: 'SUCCEEDED', output } | { status: 'FAILED'|'CANCELLED' } | { status: 'PENDING' } (timed out).
    async waitForTask(taskId, { polls = 90, intervalMs = 5000 } = {}) {
      for (let poll = 0; poll < polls; poll++) {
        const task = await request(`tasks/${taskId}`);
        if (task.status === 'SUCCEEDED') return { status: task.status, output: task.output?.[0] };
        if (['FAILED', 'CANCELLED'].includes(task.status)) return { status: task.status, failure: task.failure };
        await sleep(intervalMs);
      }
      return { status: 'PENDING' };
    },
    async download(url) {
      if (!url || new URL(url).protocol !== 'https:') throw Error('Runway output unavailable; task can be polled later.');
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw Error(`Image download HTTP ${response.status}; task retained.`);
      return Buffer.from(await response.arrayBuffer());
    }
  };
}
