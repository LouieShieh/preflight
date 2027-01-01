import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { ROOT } from './chrome.js';
import { install } from './setup.js';

const JOB = '/en-US/External/job/Austin-TX/Software-Engineer-Intern_R1';
const html = () => readFile(path.join(ROOT, 'tests/e2e/pages/workday.html'), 'utf8');
let world;
before(async () => {
  world = await install({ routes: {
    [JOB]: html, [`${JOB}/apply`]: html, [`${JOB}/apply/applyManually`]: html,
    '/wday/cxs/acme/External/job/Austin-TX/Software-Engineer-Intern_R1': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobPostingInfo: { title: 'Software Engineer Intern', location: 'Austin, TX', additionalLocations: ['Chicago', 'Amsterdam'], country: { descriptor: 'United States of America' }, jobDescription: '<p>Acme Robotics builds arms that sort parcels.</p><p>You will write Python.</p>' }, hiringOrganization: { name: '100 Acme Robotics' } }) }),
  }, settings: { school_start: false } });
  // What the user once picked on a site that calls it "Bachelors"
  await writeFile(path.join(world.home, 'answers.json'), JSON.stringify([{ id: 'a1', question: 'Degree', key: 'degree', answer: 'Bachelors', company: '', saved: '2026-12-01' }]));
});
after(() => world?.close());

const byLabel = run => Object.fromEntries(run.items.map(item => [item.label, item]));

test('a Workday application, from the job page to the Submit button', { timeout: 90_000 }, async () => {
  const page = await world.open(world.url('acme.wd5.myworkdayjobs.com', JOB));
  await world.start(page);

  // Workday takes the press that creates the account only from a person
  let run = await world.rest(page, undefined, 45_000);
  assert.equal(run.message, 'Everything is filled in and the password is saved. This site only accepts a click from a person here, so please press Create Account yourself. Preflight goes on after that.');
  assert.ok(await page.evaluate('password.value.length >= 16 && password.value === verifyPassword.value'));
  assert.match(JSON.stringify(await world.json('accounts.json')), /"pending"/);
  assert.deepEqual(await page.evaluate('[window.ignored, window.header]'), [null, null], 'and Preflight does not try');
  await page.click('[data-automation-id="click_filter"]');
  await page.waitFor(() => !document.getElementById('verifyPassword'));

  // Stops at the consent box, which only the user may tick
  await page.waitFor(() => !!document.querySelector('#terms'), 45_000);
  run = await world.rest(page, undefined, 45_000);
  assert.equal(run.message, 'Please read and tick "Yes, I have read and consent to the terms and conditions" yourself. Preflight goes on after that.', JSON.stringify(run.items.filter(item => !['filled', 'skipped', 'kept'].includes(item.status)), null, 1));
  assert.equal(run.step.name, 'Voluntary Disclosures', JSON.stringify(run.items.filter(item => run.open.includes(item.id))));
  assert.deepEqual(run.open.map(id => run.items.find(item => item.id === id).label), ['Yes, I have read and consent to the terms and conditions']);
  const data = await page.evaluate('window.data');
  assert.deepEqual([data.source, data.before, data.country, data.state, data.phoneType, data.phoneCode], [['Other Job Board'], 'No', 'United States of America', 'Maryland', 'Home Cellular', ['United States of America (+1)']]);
  assert.deepEqual([data.title1, data.now1, data['from1-m'], data['from1-y'], data['till1-m']], ['Programmer', true, '10', '2026', undefined]);
  assert.deepEqual([data.company2, data.now2 ?? false, data['from2-m'], data['till2-m'], data['till2-y']], ['Punch Cards Inc.', false, '6', '8', '2025']);
  assert.deepEqual([data['since1-y'], data['until1-y']], [undefined, '2028'], 'when school started is left out, because it is not required');
  assert.deepEqual([data.school1, data.degree1, data.field1, data.skills], [['State University'], 'Bachelor of Science (B.S.)', ['Mathematics'], ['Python (Programming Language)', 'TypeScript']]);
  assert.match(data.files, /Ada_Resume\.pdf/);
  assert.ok(data.fileSize > 1_500_000, 'the whole file arrived');
  assert.deepEqual([data.q1, data.q2, data.q4, data.gender], ['Yes', 'Yes', 'December 2028', 'I do not wish to answer']);
  assert.deepEqual(Object.keys(data).filter(key => key.startsWith('race')), ['race4'], 'one box of the list, and none was clicked on and off');
  assert.deepEqual(run.items.filter(item => item.step === 'Voluntary Disclosures').map(item => item.label), ['Please select your Gender:', 'Please select your Race/Ethnicity:', 'Veteran Status', 'Yes, I have read and consent to the terms and conditions']);
  assert.deepEqual([data.q0, data.q5, data.q6, data.q7], ['Yes', 'No', 'I am an F-1 student and may work under CPT.', 'Email only']);
  assert.deepEqual(run.items.filter(item => ['TypeScript', 'Unnamed field'].includes(item.label)), [], 'the boxes in the open list of skills are not questions');
  assert.deepEqual([data.p1, data.p2, data.p3, data.p4], ['Austin, TX, USA', 'Chicago, IL, USA', undefined, undefined], 'the places of the posting where the user may work');
  assert.match(data.q3, /Drafted answer/);
  assert.equal(await page.evaluate('window.bee'), '', 'the trap for robots stays empty');
  assert.equal(await page.evaluate('window.strayed'), undefined, 'never signs in with another service');
  assert.deepEqual(run.job, { ...run.job, company: 'Acme Robotics', title: 'Software Engineer Intern', location: 'Austin, TX, United States of America', ats: 'Workday' });

  // The user ticks it and presses Next; Preflight continues on the next page and stops at Submit
  await page.click('#terms');
  await page.click('[data-automation-id="pageFooterNextButton"]');
  run = await world.rest(page, ['ready'], 45_000);
  assert.equal(run.message, 'Everything is filled in. Read it once more, then press Submit.');
  assert.equal(byLabel(run)['Please check one of the boxes below:'].value, 'I do not want to answer');
  const signed = await page.evaluate('window.data'), now = new Date();
  assert.deepEqual([signed['signed-m'], signed['signed-d'], signed['signed-y']], [now.getMonth() + 1, now.getDate(), now.getFullYear()].map(String));
  assert.deepEqual(Object.keys(signed).filter(key => key.startsWith('dis')), ['dis2'], 'no other box was clicked on the way');
  assert.equal(await page.evaluate('window.submitted'), 0);

  await page.click('[data-automation-id="pageFooterNextButton"]');
  run = await world.rest(page, ['done'], 45_000);
  assert.equal(await page.evaluate('window.submitted'), 1);
  const [entry] = await world.json('applications.json');
  assert.deepEqual([entry.company, entry.state], ['Acme Robotics', 'submitted']);
  assert.match(run.row, /Acme Robotics\tSoftware Engineer Intern/);

  // The password is in the keychain and on the sign-up page, and nowhere else
  const password = /"([^"]{16,})"\s*}/.exec(JSON.stringify(await world.json('vault.json')))[1];
  const accounts = JSON.stringify(await world.json('accounts.json'));
  assert.match(accounts, /"active"/);
  assert.ok(!(accounts + JSON.stringify(run)).includes(password));
  assert.deepEqual(page.errors, []);
});

test('goes on with a draft from an earlier visit', { timeout: 60_000 }, async () => {
  const page = await world.open(world.url('acme.wd5.myworkdayjobs.com', JOB));
  // Only the second job is left in it
  await page.waitFor(() => !!window.data && document.readyState === 'complete');
  await page.evaluate(`(() => { const kept = JSON.parse(localStorage.wd); Object.assign(kept.draft, { company1: 'Punch Cards Inc.', title1: 'Intern', exp: 1 }); kept.since = true; localStorage.wd = JSON.stringify(kept); window.data = null; location.reload(); })()`);
  await page.waitFor(() => !!window.data && document.readyState === 'complete');
  await world.start(page);
  const run = await world.rest(page);
  assert.match(run.message, /^You already applied to this job/);
  await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
  await page.waitFor(() => location.pathname.endsWith('/applyManually') && !!document.getElementById('first')?.value, 20_000);
  await page.waitFor(() => !!document.getElementById('q1'), 30_000);
  assert.equal(await page.evaluate('window.uploads ?? 0'), 0, 'the résumé is there already');
  assert.deepEqual(await page.evaluate('window.data.skills'), ['Python (Programming Language)', 'TypeScript'], 'and so are the skills');
  const data = await page.evaluate('window.data');
  assert.deepEqual([data.title1, data.company1, data.now1 ?? false, data['from1-m'], data['from1-y'], data['till1-y']], ['Intern', 'Punch Cards Inc.', false, '6', '2025', '2025'], 'a job stays in its place');
  assert.equal(data['since1-y'], '2026', 'this site turned the page down without it');
  assert.deepEqual([data.title2, data.company2, data.now2, data['from2-m'], data['from2-y'], data['till2-y']], ['Programmer', 'Analytical Engines', true, '10', '2026', undefined]);
  await world.send({ type: 'stop', tabId: page.tab });
});

test('says what a questionnaire was refused for', { timeout: 60_000 }, async () => {
  const site = `acme.wd3.myworkdayjobs.com:${new URL(world.server.url).port}`;
  await world.send({ type: 'call', method: 'account.save', params: { site, email: 'ada@example.edu', password: 'Right-Password-1' } });
  const page = await world.open(world.url('acme.wd3.myworkdayjobs.com', `${JOB}/apply/applyManually`));
  await page.evaluate(`localStorage.wd = '${JSON.stringify({ mode: 'in', users: { 'ada@example.edu': 'Right-Password-1' }, current: 'ada@example.edu', strict: true })}'`);
  await page.goto(page.url);
  await world.start(page);
  assert.match((await world.rest(page)).message, /^You already applied to this job/);
  await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
  await page.waitFor(() => !!document.getElementById('error1-q8'), 45_000);
  const run = await world.rest(page, undefined, 8000);   // a page that says nothing is given 20 seconds
  assert.match(run.message, /^The site did not accept this page: Error: The field Other is required/);
  assert.equal(run.step.name, 'Application Questions');
  await world.send({ type: 'stop', tabId: page.tab });
});

test('signs in or up again where the user presses the button', { timeout: 60_000 }, async () => {
  const FORM = `${JOB}/apply/applyManually`, layer = '[data-automation-id="click_filter"]', press = name => new RegExp(`please press ${name} yourself`);
  const open = async (host, store, more = '') => {
    const page = await world.open(world.url(host, FORM + more));
    await page.evaluate(`localStorage.wd = '${JSON.stringify(store)}'`);
    await page.goto(page.url);
    await world.start(page);
    return page;
  };
  const save = (host, password) => world.send({ type: 'call', method: 'account.save', params: { site: `${host}:${new URL(world.server.url).port}`, email: 'ada@example.edu', password } });

  // A saved account: Preflight fills it in and leaves the press to the user
  await save('beta.wd5.myworkdayjobs.com', 'Right-Password-1');
  const known = await open('beta.wd5.myworkdayjobs.com', { mode: 'in', users: { 'ada@example.edu': 'Right-Password-1' } });
  assert.match((await world.rest(known)).message, press('Sign In'));
  await known.click(layer);
  await known.waitFor(() => !!document.getElementById('first')?.value, 20_000);
  await world.send({ type: 'stop', tabId: known.tab });

  // A wrong password: the answer of the site is passed on, and nothing is tried again
  await save('gamma.wd5.myworkdayjobs.com', 'Wrong-Password-1');
  const wrong = await open('gamma.wd5.myworkdayjobs.com', { mode: 'in', users: { 'ada@example.edu': 'Right-Password-1' } });
  assert.match((await world.rest(wrong)).message, press('Sign In'));
  await wrong.click(layer);
  const run = await world.app.waitFor(async tab => { const run = (await chrome.storage.session.get(`run:${tab}`))[`run:${tab}`]; return /did not accept/.test(run?.message) ? run : null; }, 15_000, wrong.tab);
  assert.match(run.message, /did not accept the saved password .*is incorrect/);
  await world.send({ type: 'stop', tabId: wrong.tab });

  // Stopped before the user pressed Create Account: the next run fills in the same page again instead of signing in with an account that isn't there
  const first = await open('delta.wd5.myworkdayjobs.com', { mode: 'up', users: {} });
  assert.match((await world.rest(first)).message, press('Create Account'));
  await world.send({ type: 'page', tabId: first.tab, command: 'continue' });
  await new Promise(resolve => setTimeout(resolve, 1500));
  assert.match((await world.rest(first)).message, press('Create Account'));
  await world.send({ type: 'stop', tabId: first.tab });
  const second = await open('delta.wd5.myworkdayjobs.com', { mode: 'in', users: {} }, '?again');
  assert.match((await world.rest(second)).message, press('Create Account'));
  assert.equal(await second.evaluate('window.header ?? 0'), 0, 'the Sign In at the top of the site is left alone');
  await second.click(layer);
  await second.waitFor(() => !!document.getElementById('first')?.value, 20_000);
  await world.send({ type: 'stop', tabId: second.tab });
});

test('after the sign-up comes the email, then the sign-in with the same password', { timeout: 60_000 }, async () => {
  const layer = '[data-automation-id="click_filter"]', site = `mail.wd5.myworkdayjobs.com:${new URL(world.server.url).port}`;
  const says = (page, pattern) => world.app.waitFor(async (tab, source) => { const run = (await chrome.storage.session.get(`run:${tab}`))[`run:${tab}`]; return new RegExp(source).test(run?.message) ? run : null; }, 15_000, page.tab, pattern.source);
  const page = await world.open(world.url('mail.wd5.myworkdayjobs.com', `${JOB}/apply/applyManually`));
  await page.evaluate(`localStorage.wd = '{"users":{},"mail":true}'`);
  await page.goto(page.url);
  await world.start(page);
  await says(page, /please press Create Account yourself/);
  assert.equal((await world.json('accounts.json'))[site].state, 'pending');
  await page.click(layer);

  // The button there is called "Submit" by the page, and pressing it is not submitting the application
  await says(page, /open the link in it first.*please press Sign In yourself/);
  assert.equal((await world.json('accounts.json'))[site].state, 'sent');
  await page.click(layer);
  const run = await says(page, /confirm your email address first/);
  assert.equal(run.phase, 'needs_you');

  // A new start signs in and does not sign up again
  await world.send({ type: 'stop', tabId: page.tab });
  await page.evaluate(`localStorage.wd = JSON.stringify({ ...JSON.parse(localStorage.wd), mail: false })`);
  await page.goto(page.url);
  await world.start(page);
  await says(page, /please press Sign In yourself/);
  await page.click(layer);
  await page.waitFor(() => !!document.getElementById('first')?.value, 20_000);
  assert.equal((await world.json('accounts.json'))[site].state, 'active');
  await world.send({ type: 'stop', tabId: page.tab });
});
