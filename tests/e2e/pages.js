// Small application pages for the browser tests, each with one particular habit.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ROOT } from './chrome.js';

const wrap = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const input = (id, label, required = true) => `<p><label for="${id}">${label}${required ? ' *' : ''}</label><br><input id="${id}" ${required ? 'required' : ''}></p>`;
const greenhouse = () => readFile(path.join(ROOT, 'tests/e2e/pages/greenhouse.html'), 'utf8');

const posting = (title, text) => `<script type="application/ld+json">{"@type":"JobPosting","title":"${title}","hiringOrganization":{"name":"Acme, Inc."},"datePosted":"2026-12-20T08:00:00Z","description":"${text}"}</script><h1>${title}</h1><p>${text}</p>`;

export const routes = {
  '/greenhouse.html': greenhouse,
  '/odd.html': () => readFile(path.join(ROOT, 'tests/e2e/pages/odd.html'), 'utf8'),
  '/embedded': () => wrap('Careers at Acme', '<h1>Join us</h1><p>We move freight.</p><iframe src="/greenhouse.html?for=acme" style="width:900px;height:1300px"></iframe>'),
  // Tries to submit as soon as the e-mail address is in
  '/eager': () => wrap('Apply', `<form id="f">${input('name', 'Full name')}${input('email', 'Email')}<button>Submit application</button></form><script>window.sent = 0; f.onsubmit = e => { e.preventDefault(); sent++; }; email.onchange = () => f.requestSubmit();</script>`),
  '/careful': () => wrap('Apply', `<form>${input('name', 'Full name')}${input('phone', 'Phone')}${input('color', 'Favorite color')}<p>We kindly ask that you do not use AI to write your responses.</p><p><label for="why">Why us? *</label><textarea id="why" required></textarea></p><button>Submit</button></form>`),
  '/job': () => wrap('Intern at Acme', '<h1>Intern</h1><p>Sort parcels.</p><p><label for="match">See how well you match</label><input id="match" type="file"></p><a href="/form" target="_blank" role="button">Apply now</a>'),
  '/popup': () => wrap('Intern at Acme', '<h1>Intern</h1><p>Sort parcels.</p><button onclick="window.open(`/vague`)">Apply now</button>'),
  '/form': () => wrap('Apply', `<h1>Apply</h1><form action="/two">${input('name', 'Full name')}${input('email', 'Email')}<p>Step 1 of 2</p><button>Continue</button></form>`),
  '/two': () => wrap('Apply', `<h1>Apply</h1><form action="/thanks">${input('phone', 'Phone')}<p>Step 2 of 2</p><button>Continue</button></form>`),
  // After Submit the form changes once more, and while Preflight looks at it, the confirmation takes its place
  '/swap': () => wrap('Apply', `<div id="all"><h1>Apply</h1><form>${input('name', 'Full name')}${input('email', 'Email')}<button>Submit application</button></form></div><script>
    document.querySelector('form').onsubmit = event => {
      event.preventDefault();
      document.querySelector('button').insertAdjacentHTML('beforebegin', '<p><label for="region">Region</label><select id="region"></select></p>');
      setTimeout(() => { document.getElementById('all').innerHTML = '<p>Thank you for your&nbsp;interest in Acme.&nbsp; Your&nbsp;application has been sent.</p>'; }, 1800);
    };</script>`),
  '/vanish': () => wrap('Apply', `<div id="all"><h1>Apply</h1><form>${input('name', 'Full name')}${input('email', 'Email')}<button>Submit application</button></form></div><script>
    document.querySelector('form').onsubmit = event => {
      event.preventDefault();
      document.querySelector('button').insertAdjacentHTML('beforebegin', '<p><label for="region">Region</label><select id="region"></select></p>');
      setTimeout(() => { document.getElementById('all').innerHTML = '<p>All set!</p>'; }, 1800);
    };</script>`),
  '/thanks': () => wrap('Done', '<h1>Thank you for applying!</h1>'),
  '/vague': () => wrap('Apply', `<h1>Apply</h1><form action="/thanks">${input('name', 'Full name')}${input('email', 'Email')}<button>Continue</button></form>`),
  // An account is offered, but not needed. Next sits in a footer inside the form, and the posting mentions verification.
  '/doors': () => wrap('Intern at Acme', `<main id="box"><h1>Intern</h1><p>Offers depend on verification of your identity; we may send a verification email.</p><button onclick="doors()">Apply</button></main><script>
    const doors = () => { box.innerHTML = '<h1>Apply</h1><button>Create an account</button><button onclick="guest()">Apply without an Account</button>'; };
    const guest = () => { box.innerHTML = '<h1>Apply</h1><p>Step 1 of 2</p><form onsubmit="event.preventDefault(); last()">${input('email', 'Email')}<label><i role="checkbox" tabindex="0">&#9633;</i> <input type="checkbox" id="news"> Send me the newsletter</label><footer><button>Next</button></footer></form>'; };
    const last = () => { box.innerHTML = '<h1>Apply</h1><p>Step 2 of 2</p><form>${input('name', 'Full name')}<button>Submit</button></form>'; };</script>`),
  // The button that opens the form is already called Submit Application
  '/cover': () => wrap('Packer at Acme', `<h1>Packer</h1><p>Sort parcels.</p><div id="box"><button onclick="window.pressed = 1; box.innerHTML = document.getElementById('form').innerHTML">Submit Application</button></div><template id="form"><form>${input('name', 'Full name')}${input('email', 'Email')}<button>Submit Application</button></form></template>`),
  '/account': () => wrap('Careers', account),
  '/restless': () => wrap('Apply', `<form>${input('name', 'Full name')}${input('email', 'Email')}<button>Submit</button></form><script>document.getElementById('email').onchange = () => location.reload();</script>`),
  '/circle': () => wrap('Driver at Acme', '<h1>Driver</h1><p>Sort parcels.</p><a href="/circle/apply">Apply now</a>'),
  '/circle/apply': () => '<script>location.replace("/circle")</script>',
  '/strict': () => wrap('Apply', `${posting('Weigher', 'Pays $40 to $55 an hour. We do not sponsor work visas for this role. You graduate between December 2026 and June 2027.')}
    <form>${input('name', 'Full name')}<p>Have you applied to Acme before? *</p><label><input type="radio" name="before" required> Yes</label><label><input type="radio" name="before"> No</label>
    <p><label for="sex">Gender</label><select id="sex"><option></option><option>Female</option><option>Male</option><option>Decline to state</option></select></p><button>Submit</button></form>`),
  '/sorter': () => wrap('Apply', `${posting('Sorter', 'Sort parcels.')}<form>${input('name', 'Full name')}${input('email', 'Email')}<button>Submit</button></form>`),
  // Another extension has put its panel into the page, with a form and a button of its own
  '/crowded': () => wrap('Apply', `<form>${input('name', 'Full name')}<div class="simplify-jobs-shadow-root"></div>${input('email', 'Email')}<button>Submit</button></form><script>
    document.querySelector('.simplify-jobs-shadow-root').attachShadow({ mode: 'open' }).innerHTML = '<label>Resume name <input required></label><button onclick="window.pressed = 1">Next</button>';</script>`),
  '/wall': () => wrap('Just a moment...', '<p>Verifying you are human. This may take a few seconds.</p>'),
};
/** A site with accounts. /account?verify wants the e-mail address confirmed before the first sign-in. */
const account = `<div id="box"></div><script>
const users = JSON.parse(localStorage.users ?? '{}'), mode = new URLSearchParams(location.search).get('mode') ?? 'in', verify = location.search.includes('verify');
const go = (mode, error = '') => { sessionStorage.error = error; location.search = '?mode=' + mode + (verify ? '&verify' : ''); };
const fields = '<p><label for="email">Email address</label><input id="email" type="email"></p><p><label for="password">Password</label><input id="password" type="password"></p>';
const error = '<p role="alert">' + (sessionStorage.error ?? '') + '</p>'; sessionStorage.error = '';
const pages = {
  in: () => { box.innerHTML = '<h1>Sign in</h1>' + error + '<form>' + fields + '<button>Sign In</button></form><a href="#" id="other">Create account</a>'; other.onclick = () => go('up');
    document.forms[0].onsubmit = e => { e.preventDefault(); localStorage.attempts = +(localStorage.attempts ?? 0) + 1; users[email.value] === password.value ? go('form') : go('in', 'Wrong email address or password.'); }; },
  up: () => { box.innerHTML = '<h1>Create your account</h1>' + error + '<form>' + fields + '<p><label for="again">Verify password</label><input id="again" type="password"></p><button>Create account</button></form><a href="#" id="other">Sign in</a>'; other.onclick = () => go('in');
    document.forms[0].onsubmit = e => { e.preventDefault(); if (users[email.value]) return go('up', 'An account with this email already exists.'); users[email.value] = password.value; localStorage.users = JSON.stringify(users); go(verify ? 'mail' : 'form'); }; },
  stuck: () => { pages.up(); other.onclick = () => { window.pressed = (window.pressed ?? 0) + 1; }; },
  mail: () => { box.innerHTML = '<h1>Verify your email</h1><p>We sent you a verification code. Enter it to continue.</p><p><label for="code">Code</label><input id="code"></p><button id="ok">Confirm</button>'; ok.onclick = () => go('in'); },
  form: () => { box.innerHTML = '<h1>Apply</h1><form><p><label for="name">Full name *</label><input id="name" required></p><p><label for="phone">Phone *</label><input id="phone" required></p><button>Submit application</button></form>'; },
}; pages[mode]();
</script>`;
export const label = (run, text) => run.items.find(item => item.label === text);
