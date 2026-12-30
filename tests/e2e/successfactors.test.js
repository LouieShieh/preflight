import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ROOT } from './chrome.js';
import { install } from './setup.js';

const HOST = 'career4.successfactors.com';
const page = () => readFile(path.join(ROOT, 'tests/e2e/pages/successfactors.html'), 'utf8');
const routes = {
  '/job/Leeds-Tooling-Intern/77/': page,
  '/career': page,
  '/recaptcha/api2/anchor': () => '<!doctype html><p>I am not a robot</p>',
};
const settings = { accept_terms: true, create_accounts: true, autopilot: true };
/** What the application holds: texts and lists by label, one list for each part of the form. */
const shown = `(() => { const parts = {}; for (const part of document.querySelectorAll('.rcmFormSection')) parts[part.querySelector('h2').textContent] = [...part.querySelectorAll('.RCMFormField')].map(field => {
  const input = field.querySelector('input:not([type=file])'), picker = field.querySelector('acme-date'), radio = field.querySelector('[aria-checked=true]');
  return input ? input.value : picker ? picker.getAttribute('value') ?? '' : radio ? document.getElementById(radio.getAttribute('aria-labelledby')).textContent : field.querySelector('[id$=_attachDownloadLabelLink]')?.textContent ?? ''; }); return parts; })()`;

describe('SuccessFactors', () => {
  let world;
  before(async () => { world = await install({ routes, secure: true, settings }); });
  after(() => world?.close());

  test('from the job to the button that sends it', { timeout: 100_000 }, async () => {
    const page = await world.open(world.url('acme.jobs.hr.cloud.sap', '/job/Leeds-Tooling-Intern/77/'));
    await world.start(page);
    await page.waitFor(`document.querySelector('.rcmFormSection')`, 25_000);
    assert.deepEqual(JSON.parse(await page.evaluate('localStorage.account')).slice(0, 6), ['Ada', 'Lovelace', 'United States (+1)', '240-555-0100', 'United States', '2']);
    const ready = await world.rest(page, ['ready', 'needs_you'], 60_000);
    assert.equal(ready.message, 'Everything is filled in. Read it once more, then press Apply.', JSON.stringify(ready.items.filter(item => !['filled', 'skipped'].includes(item.status))));
    assert.deepEqual(await page.evaluate(shown), {
      'My Documents': ['Ada_Resume.pdf', 'Ada_Lovelace_Cover_Letter_Acme_Tools.pdf'],
      'Profile Information': ['Ada', 'Lovelace', 'ada@example.edu', '240-555-0100', 'College Park', 'United States', 'Maryland'],
      'Outside Work Experience': ['Analytical Engines', 'Programmer', 'London', '10/01/2026', '', 'Punch Cards Inc.', 'Intern', '', '06/01/2025', '08/01/2025'],
      'Education History': ['State University', "Bachelor's Degree", 'Mathematics', '12/01/2028'],
      'Job-Specific Information': ['Yes', 'Yes', 'Yes', 'I choose not to disclose'],
    });
    assert.deepEqual(await page.evaluate('[window.sent, window.headings, window.uploads]'), [0, 0, 2]);
    const accounts = await world.json('accounts.json');
    assert.deepEqual(Object.keys(accounts), [`${new URL(world.url(HOST, '/')).host}/acmetools`], 'an account for this employer, not for everyone on this address');
    assert.equal(Object.values(accounts)[0].state, 'active');
    const [job] = await world.json('applications.json');
    assert.deepEqual([job.company, job.title, job.location, job.released, new URL(job.url).pathname], ['Acme Tools', 'Tooling Intern', 'Leeds', '2026-12-20', '/job/Leeds-Tooling-Intern/77']);
    await page.click('[id$="_submitBtn"]');
    assert.match((await world.rest(page, ['done'], 15_000)).message, /Submitted/);
    assert.deepEqual(page.errors, []);
  });

  test('signs in the next time, also in a tab nobody looks at, and leaves an old letter to the user', { timeout: 100_000 }, async () => {
    const page = await world.open(world.url(HOST, '/career?step=signin&company=AcmeTools'), { hidden: true });
    await world.start(page);
    await page.waitFor(`document.querySelector('.rcmFormSection')`, 25_000);
    await world.rest(page, ['ready'], 70_000);
    assert.equal((await page.evaluate(shown))['Profile Information'].at(-1), 'Maryland');
    await world.send({ type: 'stop', tabId: page.tab });
  });

  test('leaves Apply on a Quick Apply page to the user: it makes the account and sends everything', { timeout: 40_000 }, async () => {
    const page = await world.open(world.url(HOST, '/career?step=quick&company=QuickTools'));
    await world.start(page);
    const run = await world.rest(page, ['ready', 'needs_you'], 20_000);
    assert.match(run.message, /press Apply/, JSON.stringify(run.items.filter(item => !['filled', 'skipped'].includes(item.status))));
    assert.deepEqual(await page.evaluate('[window.sent, window.accepted, document.getElementById("fbqa_email").value, document.getElementById("fbqa_pwd").value.length > 11]'), [0, true, 'ada@example.edu', true]);
  });

  test('leaves the last press to the user where the site checks for humans', { timeout: 60_000 }, async () => {
    const page = await world.open(world.url(HOST, '/career?step=signup&captcha=1&company=OtherTools'));
    await page.evaluate('localStorage.removeItem("account")');   // from the test above
    await world.start(page);
    const run = await world.rest(page, ['needs_you'], 30_000);
    assert.match(run.message, /Everything is filled in and the password is saved\. This site wants to check that you are human: do that, then press Create Account/);
    assert.deepEqual(await page.evaluate('[localStorage.account ?? null, window.accepted, document.getElementById("fbclc_phoneNumber").value]'), [null, true, '240-555-0100']);
  });
});
