import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSearchScope, scopedWorkEligibility} from '../search-scope.js';

const scope = normalizeSearchScope({
  roles: ['Platform Engineer'],
  remotePlaces: ['Canada'],
  remoteWorldwide: true,
  remoteFromCountry: 'canada',
  authorizedCountries: ['canada'],
  allowEmploymentFallback: true,
  foreignSponsorship: true,
  foreignWorkplaces: ['remote']
});

function eligibility(location, description) {
  return scopedWorkEligibility({title: 'Platform Engineer', location, remote: true, description}, scope);
}

test('a sponsorship offer does not override required existing foreign work authorization', () => {
  const result = eligibility('Remote, United States', 'We offer visa sponsorship. Candidates must already be authorized to work in the United States.');
  assert.equal(result.eligible, false);
  assert.equal(result.restriction, 'foreign-work-authorization');
  assert.equal(eligibility('Remote, United States', 'We offer visa sponsorship.').kind, 'foreign-sponsorship');
});

test('mandatory foreign residence overrides a worldwide label or a sponsorship offer', () => {
  for (const description of [
    'Only applicants residing in the United States will be considered.',
    'Candidates must reside within the United States.',
    'Only candidates currently living in the U.S. will be considered.'
  ]) {
    assert.equal(eligibility('Remote worldwide', description).eligible, false, description);
    assert.equal(eligibility('Remote, United States', 'We offer visa sponsorship. ' + description).eligible, false, description);
  }
  for (const description of [
    'Only applicants residing in Canada will be considered.',
    'Only applicants residing in the United States or Canada will be considered.',
    'Our customers reside within the United States.'
  ]) {
    assert.equal(eligibility('Remote worldwide', description).eligible, true, description);
  }
});
