// Starts a private Chrome with an empty profile and talks to it over the DevTools protocol. No dependencies.

import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PLACES = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

export async function launch({ extension = false, hosts = [], env = {} } = {}) {
  const binary = PLACES.find(place => place && existsSync(place));
  if (!binary) throw new Error('Chrome not found; set CHROME to its path');
  const folder = await mkdtemp(path.join(tmpdir(), 'preflight-e2e-'));
  const chrome = spawn(binary, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
    '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic',
    '--host-resolver-rules=MAP * 127.0.0.1',   // every address leads to the test server, none to the internet
    '--ignore-certificate-errors',             // which makes its own certificate
    '--window-size=1200,1400',
    ...(process.env.CI ? ['--no-sandbox'] : []), `--user-data-dir=${path.join(folder, 'profile')}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  const waiting = new Map(), listeners = new Set();
  let next = 1, buffer = '';
  chrome.stdio[4].on('data', chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\0')) >= 0; buffer = buffer.slice(end + 1)) {
      const message = JSON.parse(buffer.slice(0, end));
      if (message.id) {
        const { resolve, reject } = waiting.get(message.id);
        waiting.delete(message.id);
        message.error ? reject(new Error(message.error.message)) : resolve(message.result);
      } else listeners.forEach(listener => listener(message));
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(next, { resolve, reject });
    chrome.stdio[3].write(JSON.stringify({ id: next++, method, params, sessionId }) + '\0');
  });

  let extensionId = null;
  if (extension) {
    // The test copy may also run on the local test pages
    const copy = path.join(folder, 'extension');
    await cp(path.join(ROOT, 'extension'), copy, { recursive: true });
    const file = path.join(copy, 'manifest.json');
    const manifest = JSON.parse(await readFile(file, 'utf8'));
    manifest.host_permissions.push(...hosts);
    manifest.content_scripts[0].matches.push(...hosts);
    await writeFile(file, JSON.stringify(manifest));
    // As in a real browser. Without developer mode, an extension that reloads itself does not come back
    const { targetId } = await send('Target.createTarget', { url: 'chrome://extensions/' });
    const page = await attach(targetId);
    await page.waitFor('!!globalThis.chrome?.developerPrivate && document.readyState === "complete"');
    await page.evaluate('new Promise(done => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => done(null)))');
    ({ id: extensionId } = await send('Extensions.loadUnpacked', { path: copy }));
    await page.close();
    // It opens its settings once after the installation. Later that would push the page under test into the background, where Chrome slows it down
    for (let tries = 0; tries < 60 && !(await send('Target.getTargets')).targetInfos.some(target => target.type === 'page' && target.url.startsWith(`chrome-extension://${extensionId}/`)); tries++) await new Promise(resolve => setTimeout(resolve, 50));
  }

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = (method, params) => send(method, params, sessionId);
    await Promise.all([run('Page.enable'), run('Runtime.enable')]);
    const errors = [];
    listeners.add(message => {
      if (message.sessionId === sessionId && message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    });
    return {
      targetId, sessionId, run, errors,
      async goto(url) {
        const loaded = new Promise(resolve => {
          const listener = message => { if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') { listeners.delete(listener); resolve(); } };
          listeners.add(listener);
        });
        await run('Page.navigate', { url });
        await loaded;
      },
      /** Run a function (or expression) in the page and return its JSON value. */
      async evaluate(code, ...args) {
        const expression = typeof code === 'function' ? `(${code})(...${JSON.stringify(args)})` : code;
        const { result, exceptionDetails } = await run('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      async waitFor(code, ms = 10_000, ...args) {
        for (const end = Date.now() + ms; ; await new Promise(resolve => setTimeout(resolve, 80))) {
          const value = await this.evaluate(code, ...args).catch(error => { if (Date.now() > end) throw error; });
          if (value) return value;
          if (Date.now() > end) throw new Error(`timed out waiting for ${code}`);
        }
      },
      /** A real click, as from a mouse. */
      async click(selector) {
        const at = await this.evaluate(css => { const e = document.querySelector(css); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, selector);
        for (const type of ['mousePressed', 'mouseReleased']) await run('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      },
      async type(text) { await run('Input.insertText', { text }); },
      async screenshot(file) {
        const { data } = await run('Page.captureScreenshot', { format: 'png' });
        await writeFile(file, Buffer.from(data, 'base64'));
      },
      close: () => send('Target.closeTarget', { targetId }),
    };
  }

  return {
    folder, extensionId, send, attach, onMessage: listener => listeners.add(listener),
    async page(url) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const page = await attach(targetId);
      if (url) await page.goto(url);
      return page;
    },
    targets: async () => (await send('Target.getTargets')).targetInfos,
    async close() {
      const gone = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill();
      await gone;
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
