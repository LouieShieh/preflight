// Small application pages for the browser tests, each with one particular habit.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ROOT } from './chrome.js';

const wrap = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const input = (id, label, required = true) => `<p><label for="${id}">${label}${required ? ' *' : ''}</label><br><input id="${id}" ${required ? 'required' : ''}></p>`;
const greenhouse = () => readFile(path.join(ROOT, 'tests/e2e/pages/greenhouse.html'), 'utf8');

export const routes = {
  '/greenhouse.html': greenhouse,
  '/embedded': () => wrap('Careers at Acme', '<h1>Join us</h1><p>We move freight.</p><iframe src="/greenhouse.html?for=acme" style="width:900px;height:1300px"></iframe>'),
  // Tries to submit as soon as the e-mail address is in
  '/eager': () => wrap('Apply', `<form id="f">${input('name', 'Full name')}${input('email', 'Email')}<button>Submit application</button></form><script>window.sent = 0; f.onsubmit = e => { e.preventDefault(); sent++; }; email.onchange = () => f.requestSubmit();</script>`),
  '/careful': () => wrap('Apply', `<form>${input('name', 'Full name')}${input('phone', 'Phone')}${input('color', 'Favorite color')}<p>We kindly ask that you do not use AI to write your responses.</p><p><label for="why">Why us? *</label><textarea id="why" required></textarea></p><button>Submit</button></form>`),
  '/job': () => wrap('Intern at Acme', '<h1>Intern</h1><p>Sort parcels.</p><a href="/form" target="_blank" role="button">Apply now</a>'),
  '/popup': () => wrap('Intern at Acme', '<h1>Intern</h1><p>Sort parcels.</p><button onclick="window.open(`/vague`)">Apply now</button>'),
  '/form': () => wrap('Apply', `<h1>Apply</h1><form action="/two">${input('name', 'Full name')}${input('email', 'Email')}<p>Step 1 of 2</p><button>Continue</button></form>`),
  '/two': () => wrap('Apply', `<h1>Apply</h1><form action="/thanks">${input('phone', 'Phone')}<p>Step 2 of 2</p><button>Continue</button></form>`),
  '/thanks': () => wrap('Done', '<h1>Thank you for applying!</h1>'),
  '/vague': () => wrap('Apply', `<h1>Apply</h1><form action="/thanks">${input('name', 'Full name')}${input('email', 'Email')}<button>Continue</button></form>`),
  '/wall': () => wrap('Just a moment...', '<p>Verifying you are human. This may take a few seconds.</p>'),
};
export const label = (run, text) => run.items.find(item => item.label === text);
