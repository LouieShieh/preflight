// A company site that is not on the built-in list: Chrome hides even its address until the user presses the toolbar button.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { routes } from './pages.js';
import { install } from './setup.js';

let world;
before(async () => { world = await install({ routes, secure: true }); });   // the test copy may run on http pages only
after(() => world?.close());

test('the panel says what to do on a site that Preflight does not know yet', { timeout: 40_000 }, async () => {
  const url = world.url('careers.example.com', '/form');
  const page = await world.chrome.page(url);
  const tab = await world.app.evaluate(async () => (await chrome.tabs.query({})).find(tab => !tab.url)?.id);
  const panel = await world.chrome.page(`chrome-extension://${world.chrome.extensionId}/panel/panel.html?tab=${tab}`);
  await panel.waitFor(() => document.body.innerText.includes('Press the button once'), 5000);
  assert.ok(!(await panel.evaluate('document.body.innerText')).includes('Start on'));
  await page.run('Page.bringToFront');   // the button acts on the tab in front
  const { targetInfos } = await world.chrome.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  await world.chrome.send('Extensions.triggerAction', { id: world.chrome.extensionId, targetId: targetInfos.find(target => target.url === url).targetId });
  await panel.waitFor(() => document.body.innerText.includes('Start on careers.example.com'), 5000);
  assert.deepEqual([...page.errors, ...panel.errors], []);
});
