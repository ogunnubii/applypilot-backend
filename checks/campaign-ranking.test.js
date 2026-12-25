import test from 'node:test';
import assert from 'node:assert/strict';
import {rankAutomaticJobs} from '../campaign-ranking.js';

test('rank eligible role matches by configured preferences, fit and comparable published pay', () => {
  const row = (id, priority, score, min, currency = 'CAD') => ({
    id, title: 'Cloud Engineer', match_score: score,
    job_metadata_json: JSON.stringify({searchPriority: priority, pay: min ? [{annualMin: min, currency}] : []})
  });
  const jobs = [row('weaker',0,59,190000), row('hybrid',100,98,210000), row('undisclosed',0,89),
    row('higher',0,84,160000), row('lower',0,88,120000), row('other-currency',0,84,250000,'USD')];
  assert.deepEqual(rankAutomaticJobs(jobs,['Cloud Engineer']).map(j=>j.id),
    ['higher','lower','undisclosed','other-currency','weaker','hybrid']);
});
