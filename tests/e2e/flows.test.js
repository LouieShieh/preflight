import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { label, routes } from './pages.js';
import { install } from './setup.js';

describe('getting around', () => {
  let world;
  before(async () => { world = await install({ routes }); });
  after(() => world?.close());

  test('a page that submits by itself is stopped', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/eager'));
    await world.start(page);
    await world.rest(page);
    assert.equal(await page.evaluate('window.sent'), 0);
    await page.click('button');
    assert.equal(await page.evaluate('window.sent'), 1, 'the user can still submit');
  });

  test('keeps what the user typed and respects a no-AI request', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/careful'));
    await page.click('#name');
    await page.type('A. A. Lovelace');
    const calls = (await world.claudeCalls()).length;
    await world.start(page);
    const run = await world.rest(page);
    assert.equal(await page.evaluate('document.getElementById("name").value'), 'A. A. Lovelace');
    assert.equal(await page.evaluate('document.getElementById("phone").value'), '240-555-0100');
    assert.match(label(run, 'Why us?').note, /without AI/);
    assert.equal(run.message, '2 answers need you, from "Favorite color" on.');
    assert.equal((await world.claudeCalls()).length, calls);

    // A second run may correct what the first one filled in, but not what the user wrote before it
    await world.send({ type: 'stop', tabId: page.tab });
    await world.send({ type: 'call', method: 'profile.set', params: { path: 'contact.phone', value: '240-555-0199' } });
    await world.start(page);
    await world.rest(page);
    assert.equal(await page.evaluate('document.getElementById("phone").value'), '240-555-0199');
    assert.equal(await page.evaluate('document.getElementById("name").value'), 'A. A. Lovelace');
  });

  test('opens the form and fills it over several page loads', async () => {
    const page = await world.open(world.url('jobs.acme.com', '/job'));
    await world.start(page);
    const run = await world.rest(page);
    assert.equal(run.message, 'Everything is filled in. Read it once more, then press Continue.', 'on the last step, Continue sends the application');
    assert.equal(run.job.title, 'Intern', 'the job is known from the first page');
    assert.deepEqual(run.items.map(item => item.label), ['Full name', 'Email', 'Phone']);

    await page.click('button');
    const done = await world.rest(page, ['done']);
    assert.equal(done.message, 'Submitted and written to your log.');
    assert.ok((await world.json('applications.json')).some(item => item.title === 'Intern' && item.state === 'submitted'));
  });

  test('sees the confirmation that takes the place of the form', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/swap'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /press Submit application/);
    await page.click('button');
    assert.equal((await world.rest(page, ['done'], 12_000)).message, 'Submitted and written to your log.');
  });

  test('does not ask for a second application when the form is gone after Submit', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/vanish'));
    await world.start(page);
    await world.rest(page);
    await page.click('button');
    const message = await world.app.waitFor(async key => { const { message } = (await chrome.storage.session.get(key))[key] ?? {}; return /form is gone/.test(message) ? message : null; }, 12_000, `run:${page.tab}`);
    assert.match(message, /^You pressed Submit .* probably sent/);
  });

  test('moves along when the user opens the form in a new tab', async () => {
    const page = await world.open(world.url('jobs.acme.com', '/popup'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /Press it yourself/);
    await page.click('button');
    const tab = await world.app.waitFor(async () => (await chrome.tabs.query({})).find(tab => tab.url?.endsWith('/vague'))?.id, 5000);
    assert.match((await world.rest({ tab, errors: [] })).message, /"Continue" might already send/);
    assert.equal(await world.run(page.tab), null);
  });

  test('leaves an unclear Continue to the user', async () => {
    const page = await world.open(world.url('jobs.acme.com', '/vague'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /"Continue" might already send the application/);
  });

  test('applies without an account where that is offered', async () => {
    const page = await world.open(world.url('jobs.dayforcehcm.com', '/doors'));
    await world.start(page);
    const run = await world.rest(page, ['ready']);
    assert.deepEqual(['Email', 'Full name'].map(name => label(run, name).value), ['ada@example.edu', 'Ada Lovelace']);
    assert.equal(run.items.filter(item => /newsletter/.test(item.label)).length, 1, 'the drawn checkbox and the real one are one question');
  });

  test('does not press a Submit button to open a form, nor call an empty page ready', async () => {
    const page = await world.open(world.url('acme.teamtailor.com', '/cover'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /If Submit Application opens the form, press it/);
    assert.equal(await page.evaluate('window.pressed ?? 0'), 0);
    await page.click('#box button');
    assert.equal(label(await world.rest(page, ['ready']), 'Full name').value, 'Ada Lovelace');
  });

  test('does not go round in circles when Apply leads back to the posting', async () => {
    const page = await world.open(world.url('acme.eightfold.ai', '/circle'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /Apply now led back to this page/);
  });

  test('gives up on a page that keeps reloading', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/restless'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /keeps reloading itself/);
  });

  test('stops at a wall that checks for humans', async () => {
    const page = await world.open(world.url('jobs.acme.com', '/wall'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /check that you are human/);
  });

  test('pages can not reach the helper outside a run, nor other accounts', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/careful?idle'));
    const tried = await world.app.evaluate(async tabId => {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: async () => Promise.all(
        [['profile.get'], ['account.find', { site: 'other.example' }], ['account.list'], ['file.choose']].map(([method, params = {}]) => chrome.runtime.sendMessage({ type: 'call', method, params }).then(reply => reply.error?.code))) });
      return result;
    }, page.tab);
    assert.deepEqual(tried, ['refused', 'refused', 'refused', 'refused']);
  });
});
