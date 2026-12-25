import {rotateTitles} from './preparation-campaign.js';
import {searchPriority} from './search-scope.js';

function ranking(job) {
  let metadata = job.metadata;
  if (!metadata) {
    try { metadata = JSON.parse(job.job_metadata_json || '{}'); } catch { metadata = {}; }
  }
  const score = Number(metadata.score ?? job.match_score) || 0;
  // Compare only like currencies. The lowest applicable published floor avoids
  // promising the top salary from a different location or seniority tier.
  const floors = (metadata.pay || []).filter(range => range.currency === 'CAD')
    .map(range => Number(range.annualMin)).filter(value => value > 0 && Number.isFinite(value));
  return {preference: searchPriority(job), fit: Math.floor(score / 10), floor: floors.length ? Math.min(...floors) : 0};
}

export function rankAutomaticJobs(jobs, roles, history = []) {
  const rotated = rotateTitles(jobs, roles, history);
  return rotated.map(job => ({job, rank: ranking(job)})).sort((a,b) =>
    a.rank.preference - b.rank.preference || b.rank.fit - a.rank.fit || b.rank.floor - a.rank.floor
  ).map(row => row.job);
}
