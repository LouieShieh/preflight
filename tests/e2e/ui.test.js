import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { routes } from './pages.js';
import { install } from './setup.js';

describe('settings and side panel', () => {
  let world;
  before(async () => { world = await install({ routes }); });
  after(() => world?.close());
  const settings = where => world.chrome.page(`chrome-extension://${world.chrome.extensionId}/app/app.html#${where}`);
  const button = (page, text) => page.waitFor(text => { const found = [...document.querySelectorAll('button')].find(item => item.textContent === text && !item.disabled); found?.click(); return !!found; }, 4000, text);
  /** Type into a field the way the browser reports it. */
  const enter = async (page, css, text) => {
    await page.waitFor(css => !!document.querySelector(css), 5000, css);
    await page.evaluate(css => { const field = document.querySelector(css); field.focus(); field.select?.(); }, css);
    await page.type(text);
    await page.evaluate(() => document.activeElement.blur());
  };
  const shows = (page, text) => page.waitFor(text => document.body.innerText.includes(text), 5000, text);

  test('edits the profile', async () => {
    const page = await settings('profile');
    await enter(page, '[id="name.preferred"]', 'Countess');
    await enter(page, '[id="availability.start"]', 'next summer');
    await shows(page, 'use YYYY-MM-DD');
    await page.evaluate(() => document.querySelector('[name="auth.needs_sponsorship_now"]').click());   // the first choice is Yes
    await button(page, 'Add education');
    await enter(page, '[id="education-1-school"]', 'Night School');
    await page.waitFor(async () => (await chrome.runtime.sendMessage({ type: 'call', method: 'profile.get' })).result.education.length === 2);
    const profile = await world.json('profile.json');
    assert.deepEqual([profile.name.preferred, profile.availability.start, profile.auth.needs_sponsorship_now], ['Countess', '2027-05-20', true]);
    assert.deepEqual(profile.education.map(item => item.school), ['State University', 'Night School']);
    assert.deepEqual(page.errors, []);
  });

  test('keeps answers and accounts', async () => {
    const page = await settings('answers');
    await enter(page, '#question', 'What is your favorite engine?');
    await enter(page, '#answer', 'The Analytical one.');
    await button(page, 'Save');
    await page.waitFor(() => document.querySelector('td textarea')?.value === 'The Analytical one.');

    const accounts = await settings('accounts');
    await enter(accounts, '#site', 'https://acme.example.com/login?next=1');
    await enter(accounts, '#email', 'ada@example.edu');
    await enter(accounts, '#password', 'by hand');
    await button(accounts, 'Save to keychain');
    await shows(accounts, 'acme.example.com');
    assert.ok(!(await accounts.evaluate('document.body.innerHTML')).includes('by hand'));
    await button(accounts, 'Forget');
    await button(accounts, 'Really forget it?');
    await shows(accounts, 'No accounts yet.');
    await enter(accounts, '#own', 'My-0wn-Password');
    await button(accounts, 'Use this password');
    await shows(accounts, 'New accounts get your own password.');
    assert.ok(!(await accounts.evaluate('document.body.innerHTML')).includes('My-0wn-Password'));
    await button(accounts, 'Go back to random passwords');
    await shows(accounts, 'Each job site gets its own random password.');
    for (const where of ['applications', 'setup']) assert.deepEqual((await settings(where)).errors, []);
  });

  test('answers a question from the side panel and remembers it', async () => {
    const page = await world.open(world.url('jobs.lever.co', '/careful'));
    const panel = await world.chrome.page(`chrome-extension://${world.chrome.extensionId}/panel/panel.html?tab=${page.tab}`);
    await button(panel, 'Start on jobs.lever.co:' + new URL(world.server.url).port);
    await shows(panel, '2 answers need you, from "Favorite color" on.');
    await enter(panel, '.item:has(textarea) textarea', 'You sort parcels <b>well</b>.');
    await panel.evaluate(() => document.querySelector('.item:has(textarea) button').click());
    await shows(panel, '"Favorite color" needs your answer.');
    assert.equal(await page.evaluate('document.getElementById("why").value'), 'You sort parcels <b>well</b>.');
    assert.ok((await world.json('answers.json')).some(item => item.question === 'Why us?'));
    await enter(panel, '.item input', 'Green');
    await panel.evaluate(() => document.querySelector('.item button').click());
    await shows(panel, 'Everything is filled in.');
    await button(panel, 'Stop');
    await shows(panel, 'Ready when you are');
    assert.deepEqual([...panel.errors, ...page.errors], []);
  });
});
