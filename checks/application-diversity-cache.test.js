import test from 'node:test';
import assert from 'node:assert/strict';
import {diversifyApplications} from '../application-diversity.js';

test('ranking reads serialized ATS metadata once per candidate and preserves stable ties', () => {
  const ids = Array.from({length: 80}, (_, index) => 'role-' + String(index).padStart(2, '0'));
  let reads = 0;
  const jobs = ids.map(id => ({
    id,
    company: 'Sample',
    title: 'Platform Engineer',
    url: 'https://jobs.ashbyhq.com/Sample/' + id,
    get job_metadata_json() {
      reads++;
      return '{"searchPriority":0}';
    }
  })).reverse();
  const ordered = diversifyApplications(jobs);
  assert.deepEqual(ordered.map(job => job.id), ids);
  assert.equal(reads, jobs.length);
  assert.equal(jobs[0].id, ids.at(-1));
});

test('recomputes company and platform counts after every pick', () => {
  const job = (company, id, platform, score) => ({
    company, id, title: 'Site Reliability Engineer', match_score: score,
    url: 'https://' + platform + '/' + company + '/' + id
  });
  const jobs = [
    job('A','a1','jobs.ashbyhq.com',95), job('A','a2','jobs.ashbyhq.com',93),
    job('B','b1','jobs.ashbyhq.com',85), job('C','c1','jobs.lever.co',75)
  ];
  assert.deepEqual(diversifyApplications(jobs).map(j => j.id), ['a1','c1','b1','a2']);
  assert.deepEqual(diversifyApplications(jobs, [{
    ...jobs[2], id:'previous', status:'submitted', title:'Infrastructure engineer'
  }]).map(j => j.id), ['c1','a1','a2','b1']);
});
