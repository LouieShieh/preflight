import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { label, routes } from './pages.js';
import { install } from './setup.js';

describe('the list of jobs and what was sent before', () => {
  let world, port;
  const badge = tabId => world.app.evaluate(tabId => chrome.action.getBadgeText({ tabId }), tabId);
  const button = (page, text) => page.waitFor(text => { const found = [...document.querySelectorAll('button')].find(item => item.textContent === text && !item.disabled); found?.click(); return !!found; }, 4000, text);
  const shows = (page, text) => page.waitFor(text => document.body.innerText.includes(text), 8000, text).catch(async () => { throw new Error(`no "${text}" in: ${await page.evaluate('document.body.innerText')}`); });
  before(async () => {
    world = await install({ routes });
    port = new URL(world.server.url).port;
    const table = path.join(world.home, 'mine.csv');
    await writeFile(table, `Company,Title,URL,Applied\nAcme,Sorter,https://acme.example/userHome,2026-12-01\nAcme,Counter,,2026-11-20\nOther,Clerk,http://seen.example.com:${port}/userHome,2026-12-02\n`);
    for (const [key, value] of [['documents.tracker', table], ['settings.create_accounts', true]]) await world.send({ type: 'call', method: 'profile.set', params: { path: key, value } });
  });
  after(() => world?.close());

  test('says what the posting asks for and what you sent there before', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/strict'));
    await world.start(page);
    const run = await world.rest(page, ['ready']);
    assert.deepEqual(run.notices.map(item => item.about), ['sponsorship', 'graduation date']);
    assert.deepEqual(run.before.map(item => item.title), ['Sorter', 'Counter']);
    assert.equal(run.job.pay, '$40–55/hr');
    assert.equal(run.job.released, '2026-12-20');
    assert.equal(label(run, 'Have you applied to Acme before?').value, 'Yes');
    assert.equal(await badge(page.tab), '✓');
    const [saved] = await world.json('applications.json');
    assert.deepEqual(saved.answers.map(item => item.question), ['Full name', 'Have you applied to Acme before?'], 'voluntary questions are not kept');
  });

  test('leaves the boxes of other extensions alone', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/crowded'));
    await world.start(page);
    const run = await world.rest(page, ['ready']);
    assert.deepEqual(run.items.map(item => item.label), ['Full name', 'Email']);
    assert.equal(await page.evaluate('window.pressed ?? 0'), 0);
  });

  test('waits when you already applied to the job', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/sorter'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /You already applied to this job on 2026-12-01/);
    assert.equal(await page.evaluate('document.getElementById("name").value'), '');
    assert.equal(await badge(page.tab), '!');
    await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
    assert.equal(label(await world.rest(page, ['ready']), 'Full name').value, 'Ada Lovelace');
  });

  test('asks for your old account before it makes a second one', async () => {
    const page = await world.open(world.url('seen.example.com', '/account'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /applied through this site once before/);
    assert.equal(await page.evaluate('localStorage.users ?? ""'), '');
    await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
    assert.match((await world.rest(page, ['ready'])).message, /Everything is filled in/);
    assert.deepEqual(await page.evaluate('Object.keys(JSON.parse(localStorage.users))'), ['ada@example.edu']);
  });

  test('works through a list from the side panel', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/careful?list'));
    const panel = await world.chrome.page(`chrome-extension://${world.chrome.extensionId}/panel/panel.html?tab=${page.tab}`);
    const first = world.url('jobs.lever.co', '/crowded?job=1');
    await panel.waitFor(() => !!document.querySelector('#links'));
    await panel.evaluate(text => { const box = document.getElementById('links'); box.value = text; box.dispatchEvent(new Event('input')); document.getElementById('add-jobs').open = true; },
      `### 1. Acme — Packer\n${first}\n### 2. Acme — Sorter\nhttps://elsewhere.example/4\n### 3. Bolt — Driver\n${world.url('jobs.lever.co', '/crowded?job=2')}`);
    await button(panel, 'Add');
    await shows(panel, '2 added. Left out because you already applied: Acme, Sorter.');
    await shows(panel, 'Next on your list (2 left)');
    await button(panel, 'Open and start');
    const tab = await world.app.waitFor(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, 8000, first);
    assert.equal(label(await world.rest({ tab, errors: [] }, ['ready']), 'Email').value, 'ada@example.edu');
    await shows(panel, 'Next on your list (1 left)');
    await button(panel, 'Take it off the list');
    await panel.waitFor(() => !document.body.innerText.includes('Next on your list'));
    assert.deepEqual([...panel.errors, ...page.errors], []);
  });

  test('shows the answers again on the Applications page', async () => {
    const page = await world.chrome.page(`chrome-extension://${world.chrome.extensionId}/app/app.html#applications`);
    await page.waitFor(() => { const all = [...document.querySelectorAll('details')]; all.forEach(item => { item.open = true; }); return all.length > 0; });
    await shows(page, 'Have you applied to Acme before?');
    assert.deepEqual(page.errors, []);
  });
});
