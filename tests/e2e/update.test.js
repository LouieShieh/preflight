import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { routes } from './pages.js';
import { install } from './setup.js';

let world;
before(async () => { world = await install({ routes }); });
after(() => world?.close());

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Change the code on the disk. Chrome reads the manifest only when it loads the extension, so its name tells which code runs. */
async function release(name, sites = []) {
  const file = path.join(world.chrome.folder, 'extension/manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...manifest, name, host_permissions: [...manifest.host_permissions, ...sites] }));
}
/** The settings page that opens after the installation counts as somebody looking. */
const closeOwn = async () => {
  for (const { targetId, url } of await world.chrome.targets()) if (url.startsWith(own('')) && !url.endsWith('.js')) await world.chrome.send('Target.closeTarget', { targetId });
};
const own = where => `chrome-extension://${world.chrome.extensionId}/${where}`;
const name = page => page.evaluate('chrome.runtime.getManifest().name');
/** The reload closes the extension's own pages, and for a moment there is no extension at all. */
async function settings() {
  for (let tries = 0; ; tries++) {
    const page = await world.chrome.page(own('app/app.html'));
    if (await page.evaluate('!!globalThis.chrome?.runtime?.id').catch(() => false)) return page;
    await page.close().catch(() => {});
    assert.ok(tries < 40, 'the extension did not come back');
    await sleep(150);
  }
}
const start = (app, tab) => app.evaluate(tabId => chrome.runtime.sendMessage({ type: 'start', tabId }), tab);
const phase = (app, tab) => app.evaluate(async key => (await chrome.storage.session.get(key))[key]?.phase ?? null, `run:${tab}`);

test('new code on the disk is loaded without the user, but never during a run', { timeout: 60_000 }, async () => {
  const waiting = await world.open(world.url('jobs.lever.co', '/careful'));
  await world.start(waiting);
  await world.rest(waiting);
  await release('Second', ['https://*.example.org/*']);
  await closeOwn();
  await world.open(world.url('jobs.lever.co', '/vague')).catch(() => {});
  await sleep(1200);
  let app = await settings();
  assert.equal(await name(app), 'Preflight', 'a run is waiting for the user');
  await app.evaluate(tabId => chrome.runtime.sendMessage({ type: 'stop', tabId }), waiting.tab);
  await closeOwn();

  // The next page with a form is a good moment
  await world.chrome.page(world.url('jobs.lever.co', '/form'));
  await sleep(1500);
  app = await settings();
  assert.equal(await name(app), 'Second');
  assert.equal(await app.evaluate(() => chrome.permissions.contains({ origins: ['https://*.example.org/*'] })), true, 'a site that is new on the list needs no word from the user');

  // A page from before the reload works as well, without loading it again
  await start(app, waiting.tab);
  await app.waitFor(async key => (await chrome.storage.session.get(key))[key]?.phase === 'needs_you', 15_000, `run:${waiting.tab}`);
  assert.equal(await waiting.evaluate('document.getElementById("name").value'), 'Ada Lovelace');
  await app.evaluate(tabId => chrome.runtime.sendMessage({ type: 'stop', tabId }), waiting.tab);
  assert.equal(await phase(app, waiting.tab), null);

  // Opening the panel does it too
  await release('Third');
  const panel = await world.chrome.page(own('panel/panel.html'));
  await panel.waitFor(() => document.body.innerText.includes('Loading the new version'), 5000);
  await sleep(2600);
  app = await settings();
  assert.equal(await name(app), 'Third');
  const calm = await world.chrome.page(own('panel/panel.html'));
  await calm.waitFor(() => document.body.innerText.includes('Ready when you are'), 5000);
  await sleep(500);
  assert.ok(!(await calm.evaluate('document.body.innerText')).includes('new version'));

  // While the panel stays open it only offers the new version
  await release('Fourth');
  await calm.evaluate(() => chrome.tabs.create({ url: 'about:blank', active: true }).then(() => null));
  await calm.waitFor(() => document.body.innerText.includes('There is a new version'), 5000);
  assert.equal(await name(calm), 'Third');
});
