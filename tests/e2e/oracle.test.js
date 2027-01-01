import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ROOT } from './chrome.js';
import { PROFILE, install } from './setup.js';

const HOST = 'acme.fa.us2.oraclecloud.com', FORM = '/hcmUI/CandidateExperience/en/sites/CX_1/job/7/apply/section/1';
const POSTING = `<p>${'Our interns build the tools that our packers use every day, and see them in use the same week. '.repeat(6)}</p>`;
const routes = {
  [FORM]: () => readFile(path.join(ROOT, 'tests/e2e/pages/oracle.html'), 'utf8'),
  '/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ Title: 'Tooling Intern', PrimaryLocation: 'Austin, TX, United States', ExternalPostedStartDate: '2026-12-18T08:00:00+00:00', ExternalDescriptionStr: POSTING }] }) }),
};
const shown = `Object.fromEntries([...document.querySelectorAll('#contact input')].map(input => [input.id.replace(/-\\d+$/, ''), input.value]))`;
const places = ['Baltimore, MD', 'Hangzhou, Zhejiang, China'], experience = PROFILE.experience.map((job, at) => ({ ...job, location: places[at] }));
const jobs = 'saved.map(({ title, company, start, end, box, text, major }) => [title, company, start, end, box, text ?? major])';
const ALL = [['Programmer', 'Analytical Engines', 'October 2026', '', true, 'Wrote the first program.'], ['Intern', 'Punch Cards Inc.', 'June 2025', 'August 2025', false, 'Sorted cards.'], ['BS', 'State University', 'August 2026', 'December 2028', false, 'Mathematics']];

describe('Oracle', () => {
  let world;
  before(async () => { world = await install({ routes, settings: { accept_terms: true, school_start: false }, profile: { experience } }); });
  after(() => world?.close());

  test('from the e-mail address to the signature', { timeout: 90_000 }, async () => {
    const page = await world.open(world.url(HOST, FORM));
    await world.start(page);
    await page.waitFor(() => !!document.getElementById('pin-code-1'), 15_000);   // the terms are ticked and Next is pressed
    const code = await world.rest(page);
    assert.match(code.message, /sent you an email or a code/);
    assert.equal(await page.evaluate(`[...document.querySelectorAll('[id^=pin]')].map(input => input.value).join('')`), '');
    assert.equal(await page.evaluate(`document.querySelector('.oda-chat-user-input').value`), '');
    assert.equal((await world.claudeCalls()).length, 0, 'nobody is asked for the code');
    await page.evaluate(() => { document.querySelectorAll('[id^=pin]').forEach((input, index) => { input.value = index; }); document.getElementById('verify').click(); });

    await page.waitFor('saved.length === 3 && !document.querySelector(".form")', 60_000);
    const run = await world.rest(page);
    assert.equal(run.message, 'Please sign with your name in "Full Name".');
    assert.deepEqual(await page.evaluate(shown), { firstName: 'Ada', lastName: 'Lovelace', Countrycode: '+1', phone: '240-555-0100', Country: 'United States', AddressLine1: '1 ANALYTICAL WAY', addressLine2: '', City: 'College Park', State: 'MD', PostalCode: '20742', longPostalCode: '' });
    assert.deepEqual(await page.evaluate(jobs), ALL);
    assert.equal(await page.evaluate('window.turned'), 1, 'the school was first saved without its start');
    assert.deepEqual(await page.evaluate("saved.slice(0, 2).map(job => [job.country, job.state, job.business, job.family])"), [['United States', 'MD', '', ''], ['China', 'Zhejiang', '', '']]);
    assert.equal(run.job.location, 'Austin, TX, United States', 'read from the posting, which the form does not show');
    assert.equal(run.job.released, '2026-12-18');

    // The last answer is the user's. Then Preflight says what is left, and still presses nothing
    await page.click('#fullName-6');
    await page.type('Ada Lovelace');
    await page.evaluate('document.activeElement.blur()');
    const ready = await world.rest(page, ['ready'], 15_000);
    assert.equal(ready.message, 'Everything is filled in. Read it once more, then press Submit.');
    assert.deepEqual(await page.evaluate('[window.sent, window.reviewed, document.getElementById("fullName-6").value]'), [0, 0, 'Ada Lovelace']);
    assert.deepEqual(page.errors, []);
  });

  test('completes the entries of an import and makes none twice', { timeout: 60_000 }, async () => {
    const page = await world.open(world.url(HOST, `${FORM}?page=form`));
    await page.evaluate(() => { sessionStorage.cards = JSON.stringify([{ kind: 'education', title: 'BS', company: 'State', start: '', end: '', box: false, major: 'Mathematics' }, { kind: 'experience', title: 'Programmer', company: 'Analytical Engines', start: 'October 2026', end: '', box: false, text: 'My own words.' }]); });
    await page.goto(page.url);
    await world.start(page);
    await page.waitFor('saved.length === 3 && window.saves === 3 && !document.querySelector(".form")', 50_000);
    await world.rest(page);
    assert.deepEqual(await page.evaluate(jobs), [ALL[2], [...ALL[0].slice(0, 5), 'My own words.'], ALL[1]]);
    await world.send({ type: 'stop', tabId: page.tab });
  });
});

test('Stop is final, even while Claude is writing', { timeout: 60_000 }, async () => {
  const world = await install({ routes, claude: 'slow' });
  try {
    const page = await world.open(world.url(HOST, `${FORM}?page=form`));
    await world.start(page);
    await world.rest(page, ['writing'], 40_000);
    await world.send({ type: 'stop', tabId: page.tab });
    await new Promise(resolve => setTimeout(resolve, 6000));   // Claude is done by now
    assert.equal(await page.evaluate('document.getElementById("why").value'), '');
    assert.equal(await page.evaluate('saved.length + window.saves'), 0);
    // Changes on the page wake nothing up either
    const before = await page.evaluate(shown);
    await page.evaluate(() => document.getElementById('timeline-add-experience-button').click());
    await page.waitFor(() => !!document.querySelector('.cancel-btn'));
    await page.evaluate(() => document.querySelector('.cancel-btn').click());
    await new Promise(resolve => setTimeout(resolve, 2000));
    assert.deepEqual(await page.evaluate(shown), before);
  } finally { await world.close(); }
});
