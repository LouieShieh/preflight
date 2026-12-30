import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ROOT } from './chrome.js';
import { install } from './setup.js';

const page = () => readFile(path.join(ROOT, 'tests/e2e/pages/taleo.html'), 'utf8');
const routes = Object.fromEntries(['ex/jobdetail.ftl', 'ex/jobapply.ftl', 'ex/flow.jsf', 'iam/accessmanagement/login.jsf', 'iam/accessmanagement/register.jsf', 'iam/accessmanagement/changeQuestionsAnswers.jsf'].map(where => [`/careersection/${where}`, page]));

describe('Taleo', () => {
  let world;
  before(async () => { world = await install({ routes, secure: true, settings: { accept_terms: true, create_accounts: true, autopilot: true } }); });
  after(() => world?.close());

  test('from the job through every page to the one that sends it', { timeout: 100_000 }, async () => {
    const page = await world.open(world.url('acme.taleo.net', '/careersection/ex/jobdetail.ftl?job=77'));
    await world.start(page);
    // The signature is the user's
    const sign = await world.rest(page, ['needs_you', 'ready'], 60_000);
    assert.match(sign.message, /full name/i, JSON.stringify(sign.items.slice(-4)));
    assert.equal(await page.evaluate('document.querySelector("h1").textContent + document.getElementById("sign").value'), 'eSignature');
    const { saved, files, user } = JSON.parse(await page.evaluate('localStorage.state'));
    assert.equal(user, 'ada@example.edu');
    assert.deepEqual(files, ['Ada_Resume.pdf'], 'attached once, although the page was loaded again');
    assert.deepEqual(saved, {
      'Personal Information': ['Ada', 'Lovelace', '(240)555-0100', 'United States', 'Maryland', 'Company Website'],
      'Work Experience': ['Analytical Engines', 'Programmer', true, 'Oct', '2026', 'Month', 'Year', 'Punch Cards Inc.', 'Intern', false, 'Jun', '2025', 'Aug', '2025'],
      'Application Questionnaire': ['No'],
      Attachments: [],
      Diversity: ['Not Specified', 'I do not wish to provide this information', false],
    });
    await page.click('#sign');
    await page.run('Input.insertText', { text: 'Ada Lovelace' });
    await page.click('#et-ef-content-ftf-saveContinueCmdBottom');
    const ready = await world.rest(page, ['ready'], 20_000);
    assert.match(ready.message, /press Submit/);
    assert.equal(await page.evaluate('localStorage.sent ?? "0"'), '0');
    const [job] = await world.json('applications.json');
    assert.deepEqual([job.company, job.title, job.location, job.released], ['Ac Me', 'Tooling Intern', 'Bangor, Maine', '2026-12-14']);
    await page.click('#submitCmdBottom');
    assert.match((await world.rest(page, ['done'], 15_000)).message, /Submitted/);
    assert.deepEqual(page.errors, []);
  });

  test('security questions are left to the user', { timeout: 30_000 }, async () => {
    const page = await world.open(world.url('third.taleo.net', '/careersection/iam/accessmanagement/changeQuestionsAnswers.jsf'));
    await world.start(page);
    assert.match((await world.rest(page, ['needs_you'], 15_000)).message, /security questions/);
    assert.equal(await page.evaluate('document.getElementById("a1").value'), '');
  });

  test('a statement that also certifies the answers is not accepted for the user', { timeout: 30_000 }, async () => {
    const page = await world.open(world.url('other.taleo.net', '/careersection/ex/jobapply.ftl?certify=1'));
    await world.start(page);
    assert.match((await world.rest(page, ['needs_you'], 15_000)).message, /Read the statement on this page and press I Accept if you agree/);
  });
});
