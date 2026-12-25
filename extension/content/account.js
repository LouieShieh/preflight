// Signing up and signing in on sites that want an account before they show the form.

import { all, oneLine, settled, textOf, until, visible } from './dom.js';
import { buttonText, pressNext } from './guard.js';
import { clickable, pageErrors } from './steps.js';
import { plain } from './text.js';
import { fill } from './widgets.js';

const CREATE = /^(create( an| my| your)? account|create( your)? (login|profile)|sign up|register|join)$/;
const SIGN_IN = /^(sign|log) ?in$/;
const TO_SIGN_UP = /^(create( an| a new| new)? account|sign up|register|new user\??|don'?t have an account( yet)?\?( sign up| create.*)?|create (a )?profile)$/;
const TO_SIGN_IN = /^(sign|log) ?in$|already have an account/;
const REFUSED = /(wrong|incorrect|invalid|not match|doesn'?t match|not recogni[sz]ed|locked|try again).{0,60}|(password|e-?mail|account).{0,40}(wrong|incorrect|invalid|not found)/i;
const EXISTS = /already (exists|registered|in use|have an account|been (used|registered))|account exists/i;

/** Workday covers its buttons with a transparent layer that takes the clicks. */
function button(pattern) {
  const matching = clickable().filter(item => pattern.test(plain(buttonText(item))) || pattern.test(plain(item.getAttribute('aria-label'))));
  return matching.find(item => item.getAttribute('data-automation-id') === 'click_filter') ?? matching.find(item => item.nodeName !== 'A') ?? matching[0] ?? null;
}

const emailField = fields => fields.find(field => field.kind === 'text' && /e-?mail|user ?name|login/i.test(`${field.label} ${field.element.name} ${field.element.type} ${field.element.autocomplete}`));
const complaints = () => pageErrors().join(' ') || oneLine(all('[class*="error" i], [role="alert"]').filter(visible).map(element => textOf(element)).join(' ')).slice(0, 300);

/** Press a button and wait until the password fields are gone or the page complains. */
async function send(target, scan) {
  const before = complaints();
  pressNext(target);
  await until(() => !scan().some(field => field.kind === 'password') || (complaints() && complaints() !== before), 15_000, 150);
  await settled();
  return { gone: !scan().some(field => field.kind === 'password'), error: complaints() };
}

/** Note what was tried, also for the pages that follow. Repeated wrong passwords can lock an account, so there is no second try. */
const tried = (run, what) => { run.tries = { ...run.tries, ...what }; run.report({ tries: run.tries, leaving: true }); };

/** Why the user probably has an account here already, or ''. A second one would hide their earlier applications. */
async function known(run, password) {
  if (run.tries.newHere) return '';
  if (password?.element.matches(':autofill') || password?.element.value) return 'Your browser knows a password for this site.';
  const count = await run.call('account.known');
  return count ? `You have applied through this site ${count === 1 ? 'once' : `${count} times`} before, so you probably have an account here.` : '';
}
const GO_ON = 'Sign in, and Preflight goes on after that. If you have no account, press Continue and I create one.';

/** Deal with a sign-in page. Returns null when it is done, or {ask} with what the user has to do. */
export async function signIn(run, scan) {
  const { call, settings } = run;
  const saved = await call('account.find');
  let refusal = '';
  if (saved && !run.tries.signIn) {
    const fields = scan(), email = emailField(fields), password = fields.find(field => field.kind === 'password'), submit = button(SIGN_IN);
    if (!password || !submit) return { ask: 'I could not work out this sign-in page. Sign in, and Preflight goes on after that.' };
    if (email) await fill(email, { text: saved.email });
    await fill(password, { text: saved.password });
    tried(run, { signIn: true });
    const { gone, error } = await send(submit, scan);
    if (gone) return null;
    refusal = error;
  }
  // An account that was never confirmed may not exist after all
  if (saved?.state === 'active' || run.tries.signUp) {
    return { ask: `The site did not accept the saved password for ${saved?.email ?? 'this site'}${refusal ? ` ("${refusal}")` : ''}. Sign in or reset it, and Preflight goes on after that.` };
  }
  const reason = saved ? '' : await known(run, scan().find(field => field.kind === 'password'));
  if (reason) {
    tried(run, { asked: true });
    return { ask: `${reason} ${settings.create_accounts ? GO_ON : 'Sign in, and Preflight goes on after that.'}` };
  }
  if (!settings.create_accounts) return { ask: 'Sign in or create an account. Preflight goes on after that.' };
  const link = button(TO_SIGN_UP);
  if (!link) return { ask: 'This site wants you to sign in, and I found no way to create an account. Sign in, and Preflight goes on after that.' };
  pressNext(link);
  await until(() => scan().filter(field => field.kind === 'password').length !== 1, 8000);
  return null;
}

/** There already is an account. A password that is brand new or has just been refused is not the one of that account. */
async function taken(run, account) {
  if (run.tries.fresh || run.tries.signIn) await run.call('account.delete');
  return { ask: `You already have an account here${account ? ` with ${account.email}` : ''}. Sign in or reset the password, and Preflight goes on after that. To have it signed in next time, add it under Accounts in the settings.` };
}

/** Create an account with a new random password. It is stored before it is typed. */
export async function signUp(run, scan) {
  const { call, settings } = run;
  const saved = await call('account.find');
  if (run.tries.signUp && EXISTS.test(complaints())) return taken(run, saved);   // the site answered with a new page
  const reason = saved ? '' : await known(run);
  if ((saved && !run.tries.signIn) || reason) {
    const link = button(TO_SIGN_IN);
    if (link) { pressNext(link); await until(() => scan().filter(field => field.kind === 'password').length === 1, 8000); return null; }
  }
  if (reason) {
    tried(run, { asked: true });
    return { ask: `${reason} ${settings.create_accounts ? GO_ON : 'Sign in, and Preflight goes on after that.'}` };
  }
  if (!settings.create_accounts) return { ask: 'Create an account or sign in. Preflight goes on after that.' };
  if (run.tries.signUp) return { ask: 'The site did not take the new account. Please finish this page yourself, and Preflight goes on after that.' };
  const account = await call('account.create');
  const fields = scan(), email = emailField(fields);
  if (email) await fill(email, { text: account.email });
  for (const field of fields.filter(field => field.kind === 'password')) await fill(field, { text: account.password });
  tried(run, { signUp: true, fresh: !saved });

  const terms = fields.filter(field => field.kind === 'checkbox' || field.kind === 'checkboxes');
  if (terms.some(field => field.required || terms.length === 1) && !settings.accept_terms) {
    return { ask: 'The account is filled in and its password is saved. Read the terms, tick them if you agree, and press the button to create the account.' };
  }
  for (const field of terms.filter(field => field.required || terms.length === 1)) await fill(field, field.kind === 'checkbox' ? { checked: true } : { choices: field.options });
  const submit = button(CREATE);
  if (!submit) return { ask: 'Everything is filled in, but I could not find the button that creates the account. Please press it.' };
  const { gone, error } = await send(submit, scan);
  if (gone) return null;
  if (EXISTS.test(error)) return taken(run, account);
  // Some sites answer a new account with their sign-in page
  if (scan().filter(field => field.kind === 'password').length === 1 && !REFUSED.test(error)) return null;
  return { ask: `The site did not create the account${error ? `: "${error}"` : ''}. Please check the page.` };
}
