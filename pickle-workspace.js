const MAX_SAVED_SEARCHES = 64;
const PREVIEW_LIFETIME_MS = 15 * 60 * 1000;

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

// Keep search results scoped to the account that saw them. Only the existing
// intake pipeline can turn a previewed URL into an application.
export function createPickleWorkspace({ employers, upstream, search, addOpening, clock = Date.now }) {
  const previews = new Map();
  const running = new Set();
  const options = employers.map(({ id, name }) => ({ key: id, name }));
  const defaultEmployer = options.find(option => option.key === 'docker')?.key ?? options[0]?.key;
  const defaultQuery = defaultEmployer === 'docker' ? 'Infrastructure' : 'DevOps';
  const config = {
    employers: options, defaultEmployer, defaultQuery,
    upstream: { name: 'Pickle-Pixel/ApplyPilot', version: upstream.version, revision: upstream.revision, url: upstream.sourceUrl }
  };

  function inputs(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(400, 'Choose an employer and enter a job search.');
    const { employer = defaultEmployer, query = defaultQuery } = data;
    if (!options.some(option => option.key === employer)) throw fail(400, 'Choose an employer from the list.');
    if (typeof query !== 'string' || !query.trim() || query.trim().length > 64 || /[\u0000-\u001f]/.test(query)) {
      throw fail(400, 'Enter a search of 1 to 64 characters.');
    }
    return { employer, query: query.trim() };
  }

  function current(uid, employer, query) {
    const previous = previews.get(uid);
    return previous && previous.expires > clock() && previous.employer === employer && previous.query === query ? previous : null;
  }

  async function preview(uid, data) {
    const { employer, query } = inputs(data);
    const saved = current(uid, employer, query);
    if (saved) return saved.result;
    if (running.has(uid) || running.size >= 2) throw fail(429, 'Another search is running. Try again in a moment.');
    running.add(uid);
    try {
      const found = await search({ employer, query });
      const result = { ...found, upstream: config.upstream, employers: options };
      previews.delete(uid);
      if (previews.size >= MAX_SAVED_SEARCHES) previews.delete(previews.keys().next().value);
      previews.set(uid, { employer, query, result, expires: clock() + PREVIEW_LIFETIME_MS });
      return result;
    } finally {
      running.delete(uid);
    }
  }

  function add(uid, data) {
    const { employer, query } = inputs(data);
    const saved = current(uid, employer, query);
    const job = saved?.result.jobs.find(job => job.url === data.url);
    if (!job) throw fail(409, 'Search again and choose a current result.');
    return addOpening(uid, job);
  }

  return { config, preview, add };
}

