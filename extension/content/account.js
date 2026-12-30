// Signing up and signing in on sites that want an account before they show the form.

import { all, closest, oneLine, settled, textOf, until, visible } from './dom.js';
import { buttonText, pressNext } from './guard.js';
import { botCheck, clickable, pageErrors } from './steps.js';
import { plain } from './text.js';
import { current } from './scan.js';
import { fill } from './widgets.js';

const CREATE = /^(create( an| my| your)? account|create( your)? (login|profile)|sign up|register|join)$/;
const SIGN_IN = /^(sign|log) ?in$/;
const TO_SIGN_UP = /^(create( an| a new| new)? account|sign up|register|new user\??|don'?t have an account( yet)?\?( sign up| create.*)?|create (a )?profile)$/;
const TO_SIGN_IN = /^(sign|log) ?in$|already have an account/;
const REFUSED = /(wrong|incorrect|invalid|not match|doesn'?t match|not recogni[sz]ed|locked|try again).{0,60}|(password|e-?mail|account).{0,40}(wrong|incorrect|invalid|not found)/i;
const CONFIRM = /(verif|confirm|activat)\w*.{0,40}(e-?mail|account|address)|(e-?mail|account|address).{0,40}(verif|confirm|activat)/i;
export const EXISTS = /already (exists|registered|in use|have an account|been (used|registered))|account exists/i;

/**
 * Workday covers the buttons that create an account or sign in with a layer that only lets a person through: it takes our
 * click without an error, and nothing is sent. That is the site's decision, so those two presses are left to the user.
 * The layer over "Sign In" may be called "Submit", so it is found by its place.
 */
function layerOf(item) {
  if (!item) return null;
  const { x, y, width, height } = item.getBoundingClientRect(), at = [x + width / 2, y + height / 2];
  return all('[data-automation-id="click_filter"]').find(layer => {
    const box = layer.getBoundingClientRect();
    return layer === item || (box.left <= at[0] && at[0] <= box.right && box.top <= at[1] && at[1] <= box.bottom);
  }) ?? null;
}

function button(pattern) {
  const matching = clickable().filter(item => pattern.test(plain(buttonText(item))) || pattern.test(plain(item.getAttribute('aria-label'))));
  // "Sign In" at the top of the site is not the one that belongs to this form
  const own = matching.filter(item => !closest(item, 'header, nav, [role="banner"], [role="navigation"]'));
  const list = own.length ? own : matching;
  return list.find(layerOf) ?? list.find(item => item.nodeName !== 'A') ?? list[0] ?? null;
}

const emailField = fields => fields.find(field => field.kind === 'text' && /e-?mail|user ?name|login/i.test(`${field.label} ${field.element.name} ${field.element.type} ${field.element.autocomplete}`));
export const complaints = () => pageErrors().join(' ') || oneLine(all('[class*="error" i], [role="alert"]').filter(visible).map(element => textOf(element)).join(' ')).slice(0, 300);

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

/** Everything is typed in, and the last press is the user's. */
function handOver(run, submit, { first = '', onPress } = {}) {
  if (onPress) (layerOf(submit) ?? submit).addEventListener('click', event => { if (event.isTrusted && !run.stopped) onPress(); }, { capture: true });
  submit.scrollIntoView({ block: 'center', behavior: 'instant' });
  tried(run, { handed: true });
  if (!layerOf(submit)) return { ask: `${first}Everything is filled in and the password is saved. This site wants to check that you are human: do that, then press ${buttonText(submit)}. Preflight goes on after that.` };
  return { ask: `${first}Everything is filled in and the password is saved. This site only accepts a click from a person here, so please press ${buttonText(submit)} yourself. Preflight goes on after that.` };
}

/** Go from signing in to signing up or back. A link that does nothing is pressed once, not again and again. */
async function swap(link, scan, arrived) {
  pressNext(link);
  if (await until(() => arrived(scan().filter(field => field.kind === 'password').length), 8000)) return null;
  return { ask: `I pressed ${buttonText(link)}, but the page stayed as it was. Press it yourself, and Preflight goes on after that.` };
}

/** Why the user probably has an account here already, or ''. A second one would hide their earlier applications. */
async function known(run, password) {
  if (run.tries.newHere) return '';
  if (password?.element.matches(':autofill') || password?.element.value) return 'Your browser knows a password for this site.';
  if (await run.call('account.refused').catch(() => false)) return 'You seem to have an account here that your own password does not open.';
  const count = await run.call('account.known');
  return count ? `You have applied through this site ${count === 1 ? 'once' : `${count} times`} before, so you probably have an account here.` : '';
}
/** The saved account of this site, or else a guess: an account from before Preflight, with the password the user has everywhere. */
async function find({ call, tries }) {
  return await call('account.find') ?? (tries.signIn || tries.signUp || tries.newHere ? null : await call('account.guess').catch(() => null));
}
const GO_ON = 'Sign in, and Preflight goes on after that. If you have no account, press Continue and I create one.';

/** Deal with a sign-in page. Returns null when it is done, or {ask} with what the user has to do. */
export async function signIn(run, scan) {
  const { call, settings } = run;
  const saved = await find(run), submit = button(SIGN_IN);
  let refusal = run.tries.handed || run.tries.signIn ? complaints() : '';
  // Where the user presses the button, an unconfirmed account may never have been sent. Signing up finds out without a wrong password.
  const unsent = saved?.state === 'pending' && layerOf(submit) && !run.tries.signUp;
  if (saved && !run.tries.signIn && !unsent) {
    const fields = scan(), email = emailField(fields), password = fields.find(field => field.kind === 'password');
    if (!password || !submit) return { ask: 'I could not work out this sign-in page. Sign in, and Preflight goes on after that.' };
    if (email) await fill(email, { text: saved.email });
    await fill(password, { text: saved.password });
    if (run.stopped) return null;
    tried(run, { signIn: true });
    if (layerOf(submit)) return handOver(run, submit, { first: saved.state === 'sent' ? 'If the site has sent you an email, open the link in it first. ' : '' });
    const { gone, error } = await send(submit, scan);
    if (gone) return null;
    refusal = error;
  }
  if (saved && CONFIRM.test(refusal)) return { ask: `The site wants you to confirm your email address first ("${refusal}"). Open the link it sent you, then press ${submit ? buttonText(submit) : 'Sign In'} here again.` };
  // The user's own password was only a guess here, and a wrong one is not kept
  if (saved?.own && (saved.state === 'guess' || (saved.state === 'pending' && refusal))) {
    await call('account.refuse');
    return { ask: `Your own password does not open the account of ${saved.email} here${refusal ? ` ("${refusal}")` : ''}. Sign in or reset the password, and Preflight goes on after that.` };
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
  return swap(link, scan, passwords => passwords !== 1);
}

const STATEMENT = /\bread and (accept|agree|acknowledge)\b.*\b(privacy|terms)|\baccept (the |our )?(data )?(privacy|terms)/i;
const ACCEPT = /^(i )?(accept|agree|acknowledge)( all)?$/;

/** A link that opens the privacy statement in a window, where it has to be accepted. True if there is nothing left to accept. */
export async function acceptStatement(run) {
  const link = clickable().find(item => STATEMENT.test(buttonText(item)) && (item.getAttribute('aria-haspopup') === 'dialog' || item.id === 'dataPrivacyId'));
  if (!link || run.accepted) return true;
  if (!run.settings.accept_terms) return false;
  const buttons = () => clickable().filter(item => ACCEPT.test(plain(buttonText(item)))), before = new Set(buttons());
  pressNext(link);
  const accept = await until(() => buttons().find(item => !before.has(item)), 8000);
  if (!accept) return false;
  pressNext(accept);
  run.accepted = true;
  await until(() => !visible(accept), 5000);
  await settled();
  return true;
}
const UNREAD = 'Read the privacy statement and accept it if you agree';

/** For a form that makes the account together with the application: {password} or {ask}. */
export async function loginFor(run) {
  if (!run.settings.create_accounts) return { ask: 'This form makes an account for you. Choose a password for it.' };
  const saved = await find(run);
  if (saved?.state === 'active') return { ask: `You already have an account here with ${saved.email}. Sign in with it, and Preflight goes on after that.` };
  const { password } = saved ?? await run.call('account.create');
  tried(run, { signUp: true, fresh: !saved });
  return { password };
}

/** There already is an account. A password that is brand new or has just been refused is not the one of that account. */
async function taken(run, account) {
  if (run.tries.fresh || run.tries.signIn) await run.call('account.delete');
  return { ask: `You already have an account here${account ? ` with ${account.email}` : ''}. Sign in or reset the password, and Preflight goes on after that. To have it signed in next time, add it under Accounts in the settings.` };
}

/** Create an account, with the user's own password or a new random one. It is stored before it is typed. */
export async function signUp(run, scan) {
  const { call, settings } = run;
  const saved = await find(run);
  const submit = button(CREATE), exists = run.tries.signUp && EXISTS.test(complaints());   // the site answered with a new page
  // With the user's own password an account that already exists is worth one try
  if (exists && (run.tries.signIn || (run.tries.fresh && !saved?.own))) return taken(run, saved);
  const reason = saved && saved.state !== 'guess' ? '' : await known(run);
  if ((saved && !run.tries.signIn && (exists || !(saved.state === 'pending' && layerOf(submit)))) || reason) {
    const link = button(TO_SIGN_IN);
    if (link) return swap(link, scan, passwords => passwords === 1);
  }
  if (reason) {
    tried(run, { asked: true });
    return { ask: `${reason} ${settings.create_accounts ? GO_ON : 'Sign in, and Preflight goes on after that.'}` };
  }
  if (!settings.create_accounts) return { ask: 'Create an account or sign in. Preflight goes on after that.' };
  if (run.tries.signUp) {
    const complaint = complaints();
    return { ask: `The site did not take the new account${complaint ? `: "${complaint}"` : ''}. Please finish this page yourself, and Preflight goes on after that.` };
  }
  const account = await call('account.create');
  const fields = scan(), email = emailField(fields);
  if (email) await fill(email, { text: account.email });
  for (const field of fields.filter(field => field.kind === 'password')) await fill(field, { text: account.password });
  if (run.stopped) return null;
  tried(run, { signUp: true, fresh: !saved });

  const terms = fields.filter(field => (field.kind === 'checkbox' || field.kind === 'checkboxes') && !current(field));
  const open = await run.answerRest(fields.filter(field => field !== email && field.kind !== 'password' && !terms.some(term => term.required || terms.length === 1 ? term === field : false)));
  if (run.stopped) return null;
  if (open.length) return { ask: `The account is filled in and its password is saved. ${open.length === 1 ? `"${open[0]}" needs` : `${open.length} fields, from "${open[0]}" on, need`} your answer. Then press ${submit ? buttonText(submit) : 'the button'}, and Preflight goes on after that.` };
  if (!await acceptStatement(run)) return { ask: `The account is filled in and its password is saved. ${UNREAD}, then press ${submit ? buttonText(submit) : 'the button that creates the account'}.` };
  if (terms.some(field => field.required || terms.length === 1) && !settings.accept_terms) {
    return { ask: 'The account is filled in and its password is saved. Read the terms, tick them if you agree, and press the button to create the account.' };
  }
  for (const field of terms.filter(field => field.required || terms.length === 1)) await fill(field, field.kind === 'checkbox' ? { checked: true } : { choices: field.options });
  if (!submit) return { ask: 'Everything is filled in, but I could not find the button that creates the account. Please press it.' };
  // From here on the account may exist: a page that comes next has to sign in, not sign up again
  if (layerOf(submit) || botCheck()) return handOver(run, submit, { onPress: () => call('account.sent').catch(() => {}) });
  const { gone, error } = await send(submit, scan);
  if (gone) return null;
  if (EXISTS.test(error)) return account.own && button(TO_SIGN_IN) ? null : taken(run, account);
  // Some sites answer a new account with their sign-in page
  if (scan().filter(field => field.kind === 'password').length === 1 && !REFUSED.test(error)) return null;
  return { ask: `The site did not create the account${error ? `: "${error}"` : ''}. Please check the page.` };
}
