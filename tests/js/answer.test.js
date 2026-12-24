import assert from 'node:assert/strict';
import test from 'node:test';

import { answer, countriesIn, mayAskClaude } from '../../extension/content/answer.js';

const profile = {
  name: { first: 'Ada', last: 'Lovelace' }, contact: { email: 'ada@example.edu', phone: '240-555-0100' }, address: { city: 'College Park', state: 'Maryland', country: 'United States' },
  links: { github: 'https://github.com/ada' }, auth: { authorized_in: ['United States'], needs_sponsorship: true, status: 'F-1 student', citizenship: 'Canada', us_person: false },
  availability: { start: '2027-05-20', end: '2027-09-01', relocate: true }, history: { source: ['Company website'], worked_here: false }, eeo: {},
  education: [{ school: 'State University', degree: 'Bachelor of Science', major: 'Mathematics', start: '2026-08', end: '2028-12', year: 'Freshman' }],
  experience: [{ company: 'Analytical Engines', title: 'Programmer', start: '2026-10', end: '' }, { company: 'Punch Cards Inc.', title: 'Intern', start: '2025-06', end: '2025-08' }],
};
const YES_NO = ['Yes', 'No'];
const ask = (label, options, extra = {}, job = {}) => answer(
  { label, kind: options ? 'select' : 'text', options, required: true, ...extra },
  { profile, job: { company: 'Acme', location: 'New York, NY', ...job }, today: '2026-12-23' });

test('simple fields', () => {
  assert.deepEqual(ask('First Name'), { value: 'Ada' });
  assert.deepEqual(ask('Full name'), { value: 'Ada Lovelace' });
  assert.deepEqual(ask('Middle name'), { skip: 'No middle name in your profile' });
  assert.deepEqual(ask('Graduation Date (MM/YYYY)'), { value: '12/2028' });
  assert.deepEqual(ask('What year do you graduate?'), { value: '2028' });
  assert.equal(ask('Where are you currently located?').value, 'College Park, Maryland');
  assert.equal(ask('Why do you want to work here?'), null);
});

test('work authorization follows the country in the question, then the job', () => {
  assert.deepEqual(ask('Are you legally authorized to work in the United States?', YES_NO), { choice: 'Yes' });
  assert.deepEqual(ask('Are you authorized to work in the country where this job is located?', YES_NO), { choice: 'Yes' });
  assert.match(ask('Do you have the right to work in the UK?', YES_NO).ask, /United Kingdom/);
  assert.match(ask('Are you authorized to work in the country where this job is located?', YES_NO, {}, { location: 'Toronto, Canada' }).ask, /Canada/);
  assert.ok(ask('Are you authorized to work in the country where this job is located?', YES_NO, {}, { location: '' }).ask);
});

test('sponsorship: polarity and time', () => {
  assert.deepEqual(ask('Will you now or in the future require sponsorship for an employment visa?', YES_NO), { choice: 'Yes' });
  assert.deepEqual(ask('Are you authorized to work in the United States without sponsorship?', YES_NO), { choice: 'No' });
  assert.match(ask('Do you currently require visa sponsorship for employment?', YES_NO).ask, /right now/);
  const knows = { ...profile, auth: { ...profile.auth, needs_sponsorship_now: false } };
  const field = { label: 'Do you currently require visa sponsorship for employment?', kind: 'select', options: YES_NO };
  assert.deepEqual(answer(field, { profile: knows, job: { location: 'Austin, TX' } }), { choice: 'No' });
});

test('sponsorship when the job names no country', () => {
  const label = 'Will you now or in the future require sponsorship for an employment visa?';
  assert.deepEqual(ask(label, YES_NO, {}, { location: '' }), { choice: 'Yes' });
  assert.match(ask(label, YES_NO, {}, { location: 'Toronto, Canada' }).ask, /Canada/);
  assert.match(ask(label, YES_NO, {}, { location: 'New York or Toronto, Canada' }).ask, /which country/);
  const none = { ...profile, auth: { ...profile.auth, needs_sponsorship: false } };
  assert.match(answer({ label, kind: 'select', options: YES_NO }, { profile: none, job: { location: '' } }).ask, /which country/);
});

test('nothing legal is guessed from an empty profile', () => {
  const context = { profile: { auth: {}, eeo: {}, history: {} }, job: { location: 'Austin, TX' } };
  for (const label of ['Are you legally authorized to work in the United States?', 'Will you require visa sponsorship in the future?', 'Are you a U.S. person?', 'Are you a US Citizen?',
    'Have you ever been convicted of a felony?', 'Are you subject to a non-compete agreement?', 'Do you have any relatives employed by Acme?', 'Privacy Policy', 'Have you ever worked for Acme?']) {
    const field = { label, kind: 'select', options: YES_NO, required: true };
    assert.ok(answer(field, context)?.ask, label);
  }
});

test('voluntary questions: decline, skip, or ask', () => {
  assert.deepEqual(ask('Gender', ['Male', 'Female', 'Decline To Self Identify']), { choice: 'Decline To Self Identify' });
  assert.deepEqual(ask('Gender', ['Male', 'Female'], { required: false }), { skip: 'Voluntary' });
  assert.ok(ask('Have you served in the military?', YES_NO).ask);
});

test('repeated blocks use their own entry', () => {
  const inside = (kind, index, label, field = {}) => answer({ label, kind: 'text', section: { kind, index }, ...field }, { profile });
  assert.deepEqual(inside('experience', 1, 'Company'), { value: 'Punch Cards Inc.' });
  assert.deepEqual(inside('experience', 0, 'I currently work here', { kind: 'checkbox' }), { checked: true });
  assert.deepEqual(inside('experience', 0, 'End Date'), { skip: 'Still there' });
  assert.deepEqual(inside('experience', 1, 'From', { part: 'month' }), { value: '06' });
  assert.deepEqual(inside('education', 0, 'To (Actual or Expected)', { part: 'year' }), { value: '2028' });
  assert.deepEqual(inside('education', 0, 'GPA', { required: true }), { ask: 'Your profile has no GPA yet.' });
});

test('a former employer is recognized', () => {
  assert.deepEqual(ask('Have you ever worked for Acme before?', YES_NO), { choice: 'No' });
  assert.deepEqual(ask('Have you ever worked for us before?', YES_NO, {}, { company: 'Punch Cards' }), { choice: 'Yes' });
});

test('a question that needs words does not get a bare yes or no', () => {
  assert.ok(ask('Export control: please list any countries of which you are a citizen or legal permanent resident, and when you obtained such status.').ask);
  assert.deepEqual(ask('Are you a U.S. person? If not, please explain your status.'), { value: 'No' });
});

test('what Claude may see', () => {
  const may = (label, kind = 'textarea') => mayAskClaude({ label, kind });
  assert.ok(may('Why do you want to join Acme?'));
  assert.ok(may('Is your expected graduation date in 2028 or later?', 'select'));
  for (const label of ['Date of birth', 'Do you require an academic OPT or CPT arrangement?', 'I certify that everything here is true', 'Social Security Number', 'Do you have any relatives here?']) {
    assert.ok(!may(label, 'select'), label);
  }
});

test('places', () => {
  assert.deepEqual(countriesIn('Austin, TX'), ['United States']);
  assert.deepEqual(countriesIn('London, UK or New York'), ['United Kingdom', 'United States']);
  assert.deepEqual(countriesIn('Remote'), []);
  assert.deepEqual(countriesIn('Tell us more'), [], 'the word "us" is not a country');
});
