import assert from 'node:assert/strict';
import test from 'node:test';

import { answer, countriesIn, mayAskClaude, assign, placeOf } from '../../extension/content/answer.js';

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

test('a place that a list does not have is said to be missing there, not in the profile', () => {
  const job = { ...profile, experience: [{ company: 'Punch Cards Inc.', location: 'Hangzhou, Zhejiang, China' }] };
  const state = required => answer({ label: 'Employer State or Province', kind: 'select', options: ['Shanghai', 'Shenzhen'], required, section: { kind: 'experience', index: 0 } }, { profile: job, job: {}, today: '2026-12-23', index: 0 });
  assert.deepEqual([state(false), state(true)], [{ skip: '"Zhejiang" is not in the list.' }, { ask: '"Zhejiang" is not in the list.' }]);
});

test('when school started is left out where the form allows it, if the user wants that', () => {
  const from = (kind, required, settings) => answer({ label: 'From', kind: 'text', format: 'YYYY', required, section: { kind, index: 0 } }, { profile: { ...profile, settings }, job: {}, today: '2026-12-23' });
  assert.match(from('education', false, { school_start: false }).skip, /^Left out/);
  for (const asked of [['education', true, { school_start: false }], ['education', false, {}], ['education', false, undefined], ['experience', false, { school_start: false }]]) assert.match(from(...asked).value, /2026/);
  const to = answer({ label: 'To (Actual or Expected)', kind: 'text', required: false, section: { kind: 'education', index: 0 } }, { profile: { ...profile, settings: { school_start: false } }, job: {}, today: '2026-12-23' });
  assert.match(to.value, /2028/);
});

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
  assert.deepEqual(answer({ label: 'Company', kind: 'text', section: { kind: 'experience', index: 0 } }, { profile, order: { experience: [1, 0] } }), { value: 'Punch Cards Inc.' });
  assert.equal(answer({ label: 'Company', kind: 'text', section: { kind: 'experience', index: 2 } }, { profile, order: { experience: [1, 0, null] } })?.value, undefined);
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

test('questions that only look like another one', () => {
  // Each of these was once answered wrongly on a real form
  const decline = ['Yes', 'No', 'Prefer not to say'];
  assert.ok(ask('Do you require any reasonable adjustments to take part in the recruitment process (wheelchair access in the office)?', YES_NO).ask);
  assert.deepEqual(ask('Were you eligible for free school meals?', decline), { choice: 'Prefer not to say' });
  assert.deepEqual(ask('Graduate Transcript', undefined, { kind: 'file' }), { skip: 'You have no graduate transcript' });
  assert.deepEqual(ask('Undergraduate Transcript', undefined, { kind: 'file' }), { file: 'transcript' });
  assert.ok(ask('How long have you been at your current address?').ask);
  assert.equal(ask('Briefly describe a Python project you worked on. Please also give your available start date.', undefined, { kind: 'textarea' }), null);
  assert.equal(ask('Field of Study in your Postgraduate degree', ['STEM', 'Law', 'None']), null);
  assert.deepEqual(ask('Current year of study and expected graduation date?'), { value: 'Freshman, graduating December 2028' });
  assert.equal(ask('What are your ideal internship dates?').value, '05/20/2027 to 09/01/2027');
});

test('being based there is not the same as moving there', () => {
  assert.deepEqual(ask('Are you based in, or open to relocating to, Boston?', ["Yes, I'm based there", 'Open to relocating', 'No']), { choice: 'Open to relocating' });
  assert.deepEqual(ask('Are you able to commute to Seattle for an in-person internship?', ['Yes', 'No - willing to relocate'], {}), { choice: 'No - willing to relocate' });
  assert.deepEqual(ask('Are you willing to relocate?', ['Yes, I am willing to relocate', 'No, I am not willing to relocate']), { choice: 'Yes, I am willing to relocate' });
});

test('sponsorship for the internship itself is a question about now', () => {
  for (const label of ['Will you now require immigration sponsorship by our company to attain or maintain your employment eligibility?', 'Would you need us to sponsor a visa for this internship?']) assert.match(ask(label, YES_NO).ask, /right now/, label);
  assert.deepEqual(ask('Will you require sponsorship to continue working in the United States?', YES_NO), { choice: 'Yes' });
});

test('citizenship and residence settle the lists of countries', () => {
  const label = 'Are you a citizen or resident of Cuba, Iran, North Korea or Syria?';
  assert.deepEqual(ask(label, YES_NO), { choice: 'No' });
  assert.ok(ask('Does your family do business in Cuba, Iran or Syria?', YES_NO).ask);
  assert.ok(ask('Are you a citizen of Canada, Cuba or Iran?', YES_NO).ask);
  assert.deepEqual(ask('Are you a U.S. citizen? Note: this is required by Federal, State, or local government contracts.', YES_NO), { choice: 'No' });
});

test('one address field takes the whole address', () => {
  const home = { ...profile, address: { ...profile.address, line1: '1 Main St', postal: '20740' } };
  const field = { label: 'Home Address', kind: 'text', required: true };
  assert.equal(answer(field, { profile: home, wholeAddress: true }).value, '1 Main St, College Park, Maryland 20740');
  assert.equal(answer(field, { profile: home, wholeAddress: false }).value, '1 Main St');
});

test('a date in three boxes gets one part in each', () => {
  const parts = ['month', 'day', 'year'].map(part => answer({ label: 'Date', kind: 'text', part, required: true, hint: '' }, { profile, job: {}, today: '2026-12-05' }));
  assert.deepEqual(parts, [{ value: '12' }, { value: '05' }, { value: '2026' }]);
});

test('a box that stands alone is not answered with a word', () => {
  const box = required => answer({ label: 'White (Not Hispanic or Latino)', kind: 'checkbox', required }, { profile: { ...profile, eeo: { hispanic: 'No', race: 'Asian' } }, job: {} });
  assert.match(box(true).ask, /Tick this one yourself/);
  assert.deepEqual(box(false), { skip: 'Voluntary' });
});

test('a voluntary answer you did give is never dropped quietly', () => {
  const context = { profile: { ...profile, eeo: { race: 'East Asian / Asian' } }, job: {} };
  const ask = options => answer({ label: 'Please identify your race', kind: 'combobox', options, required: false }, context);
  assert.deepEqual(ask(['Asian', 'White', 'Decline To Self Identify']), { choice: 'Asian' });
  assert.match(ask(['Welsh', 'Scottish', 'Prefer not to say']).ask, /not one of the choices/);
  assert.deepEqual(answer({ label: 'Please identify your race', kind: 'combobox', options: ['Asian', 'Prefer not to say'], required: false }, { profile, job: {} }), { choice: 'Prefer not to say' });
});

test('a block that names a company keeps the entry for it', () => {
  const jobs = [{ company: 'Lab', title: 'Assistant' }, { company: 'Acme Capital', title: 'Fellow' }, { company: 'Acme Capital', title: 'Intern' }, { company: 'Fair', title: 'Developer' }];
  assert.deepEqual(assign(jobs, [{}, {}, {}, {}]), [0, 1, 2, 3]);
  assert.deepEqual(assign(jobs, [{ name: 'Acme Capital', title: 'Intern' }, { name: 'Fair' }, {}, {}]), [2, 3, 0, 1]);
  assert.deepEqual(assign(jobs.slice(0, 2), [{ name: 'Bakery' }, { name: 'Acme Capital' }, { name: '' }]), [null, 1, 0]);
  assert.deepEqual(assign(jobs.slice(0, 1), [{ name: 'Bakery' }]), [0]);
  assert.deepEqual(assign([], [{}]), [null]);
});

test('a questionnaire about work authorization, contacts and messages', () => {
  const YN = ['Select One', 'Yes', 'No'], ask = (label, options, more = {}, kind = options ? 'combobox' : 'textarea') =>
    answer({ kind, label, options, required: true }, { profile: { ...profile, auth: { ...profile.auth, ...more.auth }, history: { ...profile.history, ...more.history } }, job: { company: 'Acme', location: 'Austin, United States of America' } });
  const details = 'If the answer to the above question is No, please provide details regarding your requirement for work authorization.';
  assert.deepEqual(ask('Do you have the unrestricted legal authorization to work in the country for which you are applying?', YN), { choice: 'No' });
  assert.match(ask(details).ask, /no text about your work authorization/);
  assert.deepEqual(ask(details, null, { auth: { details: 'F-1, CPT for the summer.' } }), { value: 'F-1, CPT for the summer.' });
  // Nobody of the family works there, but that says nothing about friends
  assert.match(ask('Do you know anyone that currently works for Acme?', YN, { history: { relatives: false } }).ask, /someone at Acme/);
  assert.deepEqual(ask('Do you know anyone that currently works for Acme?', YN, { history: { relatives: true } }), { choice: 'Yes' });
  assert.deepEqual(ask('Do you know anyone that currently works for Acme?', YN, { history: { relatives: false, knows: false } }), { choice: 'No' });
  const updates = 'How would you like to receive updates about your application? SMS only available in: Canada.', ways = ['Select One', 'Email only', 'Email & SMS'];
  assert.deepEqual(ask(updates, ways, { history: { sms: false } }), { choice: 'Email only' });
  assert.ok(ask(updates, ways, { history: { sms: undefined } }).ask);
});

test('where to work follows the places of the posting', () => {
  const cities = ['Select One', 'New York City, NY, USA', 'Redwood City, CA, USA', 'Sunnyvale, CA, USA', 'Chicago, IL, USA', 'Amsterdam, Netherlands'];
  const job = { location: 'Redwood City, United States of America', places: ['Redwood City', 'Chicago', 'Amsterdam'] };
  const first = '4. Please provide up to 3 location preferences for the internship, and a potential full time offer. You must have proper authorization to work from the locations selected. a. Location preference 1';
  assert.deepEqual(ask(first, cities, {}, job), { choice: 'Redwood City, CA, USA' });
  assert.deepEqual(ask('b. Location preference 2 (optional)', cities, { required: false }, job), { choice: 'Chicago, IL, USA' });
  // Amsterdam is in the posting, but not a place where this user may work
  assert.deepEqual(ask('c. Location preference 3 (optional)', cities, { required: false }, job), { skip: 'The posting names no further place.' });
  assert.deepEqual(ask('If the location is not listed above, please enter the preferred location', undefined, { kind: 'textarea', required: false }, job), { skip: 'Only if the answer above needs it' });
  assert.deepEqual(ask('Second Preferred Location', undefined, {}, job), { value: 'Chicago' });

  assert.deepEqual(ask('Which office are you applying to?', ['San Francisco', 'New York', 'London']), { choice: 'New York' });
  assert.deepEqual(ask('Select all locations you would be open to being placed', ['SF', 'NYC', 'Austin'], { kind: 'checkboxes' }, { location: 'San Francisco, CA; New York, NY' }), { choices: ['SF', 'NYC'] });
  assert.deepEqual(ask('What is your preferred work location?', undefined, {}, { location: 'San Francisco, CA | New York, NY' }), { value: 'San Francisco, CA; New York, NY' });
  assert.match(ask('What is your location preference?', ['Boston, MA', 'Denver, CO']).ask, /None of the choices is a place the posting names \(New York, NY\)/);
  assert.match(ask('What is your location preference?', ['Boston, MA'], {}, { location: '' }).ask, /does not say where/);
  assert.match(ask('Preferred location', ['Portland, ME', 'Seattle, Washington'], {}, { location: 'Portland, OR; Washington, DC' }).ask, /None of the choices/);
  assert.equal(ask('What is your current location?').value, 'College Park, Maryland');
  assert.deepEqual(ask('Are you legally authorized to work in the location of this job?', YES_NO), { choice: 'Yes' });
  assert.equal(ask('Do you have a location preference?', YES_NO), null);
});

test('terms are ticked if the profile says so, and a signature never is', () => {
  const terms = { label: 'I agree with the terms and conditions', kind: 'checkbox', required: true }, given = (field, accept) => answer(field, { profile: { ...profile, settings: { accept_terms: accept } }, job: {}, today: '2026-12-23' });
  assert.ok(given(terms, false).ask);
  assert.deepEqual(given(terms, true), { checked: true });
  assert.deepEqual(given({ label: 'Privacy Notice', kind: 'select', options: ['I acknowledge', 'I do not acknowledge'], required: true }, true), { choice: 'I acknowledge' });
  assert.deepEqual(given({ label: 'Privacy policy', kind: 'checkboxes', options: ['I agree to the privacy policy'], required: true }, true), { choices: ['I agree to the privacy policy'] });
  assert.ok(given({ label: 'I certify that everything is true and agree to the terms', kind: 'checkbox', required: true }, true).ask);
  assert.match(given({ label: 'Full Name', kind: 'text', signature: true, required: true }, true).ask, /your signature/);
});

test('a school that is still going on is not graduated from', () => {
  const box = { label: 'Graduated', kind: 'checkbox', section: { kind: 'education', index: 0 } };
  assert.deepEqual(ask('Graduated', undefined, box), { checked: false });
  assert.deepEqual(answer(box, { profile, job: {}, today: '2029-02-01' }), { checked: true });
});

test('where a school or job is does not come from your home address', () => {
  assert.deepEqual(placeOf('Baltimore, MD'), { city: 'Baltimore', state: 'Maryland', country: 'United States' });
  assert.deepEqual(placeOf('Toronto, Canada'), { city: 'Toronto', state: undefined, country: 'Canada' });
  assert.deepEqual(placeOf('Hangzhou, Zhejiang, China'), { city: 'Hangzhou', state: 'Zhejiang', country: 'China' });
  assert.deepEqual([placeOf('Remote'), placeOf(''), placeOf(undefined)], [{}, {}, {}]);
  const job = { ...profile, experience: [{ company: 'Analytical Engines', location: 'Baltimore, MD' }] }, block = { kind: 'experience', index: 0 };
  const there = (label, options, required = true) => answer({ label, kind: options ? 'select' : 'text', options, required, section: block }, { profile: job, job: {}, today: '2026-12-23' });
  assert.deepEqual(there('City'), { value: 'Baltimore' });
  assert.deepEqual(there('State/Province', ['Maine', 'Maryland']), { choice: 'Maryland' });
  assert.deepEqual(there('Country', ['Canada', 'United States']), { choice: 'United States' });
  assert.deepEqual(there('Employer Country', ['Canada', 'United States']), { choice: 'United States' });
  assert.deepEqual(there('Employer State or Province'), { value: 'Maryland', search: ['Maryland', 'MD'] });
  assert.deepEqual(there('Employer State or Province', ['MA', 'MD']), { choice: 'MD' });
  assert.ok(ask('City', undefined, { section: block }).ask, 'the profile does not say where it was');
  assert.ok(ask('City', undefined, { section: block, required: false }).skip);
});

test('a phone number with its country code, where the label wants one', () => {
  const abroad = { ...profile, contact: { ...profile.contact, phone_country: 'United States' } };
  assert.deepEqual(answer({ label: 'Phone number (country code & 10 digits)', kind: 'text', required: true }, { profile: abroad, job: {}, today: '2026-12-23' }), { value: '+1 240-555-0100' });
  assert.deepEqual(ask('Phone'), { value: '240-555-0100' });
});

test('a second major is not the first one again', () => {
  const school = (label, required) => ask(label, undefined, { section: { kind: 'education', index: 0 }, required });
  assert.deepEqual(school('Branch of Study 1', true), { value: 'Mathematics' });
  assert.equal(school('Branch of Study 2', true), null);
});

test('a profile is shown to other recruiters only if the user wants to hear of other jobs', () => {
  const options = ['Any company recruiter worldwide', 'Only recruiters managing jobs I apply to'], asked = pool => answer({ label: 'Make My Profile Visible to:', kind: 'radio', options, required: true }, { profile: { ...profile, history: { ...profile.history, talent_pool: pool } }, job: {} });
  assert.equal(asked(false).choice, options[1]);
  assert.equal(asked(undefined).choice, options[1]);
  assert.equal(asked(true).choice, options[0]);
  const news = (pool, kind = 'checkbox') => answer({ label: 'Hear more about career opportunities', kind }, { profile: { ...profile, history: { ...profile.history, talent_pool: pool } }, job: {} });
  assert.deepEqual([news(false), news(true)], [{ checked: false }, { checked: true }]);
  assert.ok(news(undefined).ask, 'nothing in the profile: the box stays as the site has it');
});
