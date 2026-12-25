import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { routes } from './pages.js';
import { install } from './setup.js';

const READY = 'Everything is filled in. Read it once more, then press Submit application.';

describe('accounts', () => {
  let world;
  before(async () => { world = await install({ routes, settings: { create_accounts: true } }); });
  after(() => world?.close());
  const stored = async host => (await world.json('accounts.json').catch(() => ({})))[host];
  const port = () => new URL(world.server.url).port;

  test('signs up, then signs in with the same password next time', async () => {
    const site = `new.example.com:${port()}`;
    const page = await world.open(world.url('new.example.com', '/account'));
    await world.start(page);
    assert.equal((await world.rest(page)).message, READY);
    assert.equal((await stored(site)).state, 'active');

    const again = await world.open(world.url('new.example.com', '/account?mode=in'));
    await world.start(again);
    assert.equal((await world.rest(again)).message, READY);
    assert.equal(await again.evaluate('Object.keys(JSON.parse(localStorage.users)).length'), 1);
    assert.equal(await again.evaluate('localStorage.attempts'), '1');
  });

  test('leaves the code from the email to the user, then signs in', async () => {
    const page = await world.open(world.url('mail.example.com', '/account?mode=in&verify'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /sent you an email or a code/);
    assert.equal(await page.evaluate('document.getElementById("code").value'), '');
    await page.click('#ok');
    assert.equal((await world.rest(page, ['ready'])).message, READY);
    assert.equal((await stored(`mail.example.com:${port()}`)).state, 'active');
  });

  test('an account made earlier by hand: one try, no lock-out, no password kept that does not work', async () => {
    const page = await world.open(world.url('old.example.com', '/account?mode=form'));
    await page.evaluate('localStorage.users = JSON.stringify({ "ada@example.edu": "by hand" })');
    await page.goto(world.url('old.example.com', '/account?mode=in'));
    page.url = world.url('old.example.com', '/account?mode=in');
    await world.start(page);
    assert.match((await world.rest(page)).message, /already have an account here with ada@example.edu/);
    assert.equal(await stored(`old.example.com:${port()}`), undefined);

    // With the right password from the settings page it signs in. A wrong one is tried once.
    const save = password => world.send({ type: 'call', method: 'account.save', params: { site: `old.example.com:${port()}`, email: 'ada@example.edu', password } });
    await save('wrong');
    await world.send({ type: 'stop', tabId: page.tab });
    await page.goto(page.url);
    await world.start(page);
    assert.match((await world.rest(page)).message, /did not accept the saved password/);
    assert.equal(await page.evaluate('localStorage.attempts'), '1');
    await save('by hand');
    await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
    assert.equal((await world.rest(page, ['ready'])).message, READY);
  });

  test('presses a link that does nothing once, not for ever', { timeout: 40_000 }, async () => {
    const page = await world.open(world.url('stuck.example.com', '/account?mode=stuck'));
    await world.send({ type: 'call', method: 'account.save', params: { site: `stuck.example.com:${port()}`, email: 'ada@example.edu', password: 'by hand' } });
    await world.start(page);
    assert.match((await world.rest(page)).message, /pressed Sign in, but the page stayed as it was/);
    await new Promise(resolve => setTimeout(resolve, 2500));
    assert.equal(await page.evaluate('window.pressed'), 1);
  });

  test('creates nothing when the user has turned that off', async () => {
    await world.send({ type: 'call', method: 'profile.set', params: { path: 'settings.create_accounts', value: false } });
    const page = await world.open(world.url('off.example.com', '/account'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /Sign in or create an account/);
    assert.equal(await stored(`off.example.com:${port()}`), undefined);
  });
});
