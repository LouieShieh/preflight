// Serves the test pages and the extension's modules on a free local port.

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ROOT } from './chrome.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** A key and certificate for this one server. Chrome is told to accept it. */
async function certificate() {
  const folder = await mkdtemp(path.join(tmpdir(), 'preflight-tls-')), [key, cert] = ['key.pem', 'cert.pem'].map(name => path.join(folder, name));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const pair = { key: await readFile(key), cert: await readFile(cert) };
  await rm(folder, { recursive: true });
  return pair;
}

/**
 * routes: extra answers, {'/path': (url, request) => string or {status, headers, body}}
 * secure: speak https. Chrome has a list of sites it never opens without it, and icims.com is on it.
 */
export async function serve(routes = {}, { pages = path.join(ROOT, 'tests/e2e/pages'), secure = false } = {}) {
  const answer = async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    try {
      const route = routes[url.pathname];
      if (route) {
        const reply = await route(url, request);
        const { status = 200, headers = {}, body = '' } = typeof reply === 'string' ? { body: reply } : reply;
        response.writeHead(status, { 'content-type': TYPES['.html'], ...headers }).end(body);
        return;
      }
      const base = url.pathname.startsWith('/content/') ? path.join(ROOT, 'extension') : pages;
      const file = path.join(base, path.normalize(decodeURIComponent(url.pathname)));
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  };
  const server = secure ? createSecure(await certificate(), answer) : createServer(answer);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http${secure ? 's' : ''}://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
