// Serves the test pages and the extension's modules on a free local port.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ROOT } from './chrome.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** routes: extra answers, {'/path': (url, request) => string or {status, headers, body}} */
export async function serve(routes = {}, pages = path.join(ROOT, 'tests/e2e/pages')) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    try {
      const route = routes[url.pathname];
      if (route) {
        const answer = await route(url, request);
        const { status = 200, headers = {}, body = '' } = typeof answer === 'string' ? { body: answer } : answer;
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
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
