import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
    '/wday/cxs/acme/External/job/Austin-TX/Software-Engineer-Intern_R1': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobPostingInfo: { title: 'Software Engineer Intern', location: 'Austin, TX', country: { descriptor: 'United States of America' }, jobDescription: '<p>Acme Robotics builds arms that sort parcels.</p><p>You will write Python.</p>' }, hiringOrganization: { name: '100 Acme Robotics' } }) }),
  } });
});
after(() => world?.close());

const byLabel = run => Object.fromEntries(run.items.map(item => [item.label, item]));

test('a Workday application, from the job page to the Submit button', { timeout: 90_000 }, async () => {
  const page = await world.open(world.url('acme.wd5.myworkdayjobs.com', JOB));
  await world.start(page);

  // Stops at the consent box, which only the user may tick
  let run = await world.rest(page, undefined, 45_000);
  assert.equal(run.message, 'One answer needs you. Then press Save and Continue.', JSON.stringify(run.items.filter(item => !['filled', 'skipped', 'kept'].includes(item.status)), null, 1));
  assert.equal(run.step.name, 'Voluntary Disclosures', JSON.stringify(run.items.filter(item => run.open.includes(item.id))));
  assert.deepEqual(run.open.map(id => run.items.find(item => item.id === id).label), ['Yes, I have read and consent to the terms and conditions']);
  const data = await page.evaluate('window.data');
  assert.deepEqual([data.source, data.before, data.country, data.state, data.phoneType, data.phoneCode], [['Other Job Board'], 'No', 'United States of America', 'Maryland', 'Home Cellular', ['United States of America (+1)']]);
  assert.deepEqual([data.title1, data.now1, data['from1-m'], data['from1-y'], data['till1-m']], ['Programmer', true, '10', '2026', undefined]);
  assert.deepEqual([data.company2, data['till2-m'], data['till2-y']], ['Punch Cards Inc.', '08', '2025']);
  assert.deepEqual([data.school1, data.degree1, data.field1, data.skills], [['State University'], 'Bachelors', ['Mathematics'], ['Python (Programming Language)', 'TypeScript']]);
  assert.match(data.files, /Ada_Resume\.pdf/);
  assert.ok(data.fileSize > 1_500_000, 'the whole file arrived');
  assert.deepEqual([data.q1, data.q2, data.q4, data.gender, data.race], ['Yes', 'Yes', 'December 2028', 'I do not wish to answer', 'I do not wish to answer']);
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
  await world.start(page);
  const run = await world.rest(page);
  assert.match(run.message, /^You already applied to this job/);
  await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
  await page.waitFor(() => location.pathname.endsWith('/applyManually') && !!document.getElementById('first')?.value, 20_000);
  await world.send({ type: 'stop', tabId: page.tab });
});
