// The one rule without a setting: Preflight never submits an application. Every click it makes goes through press().

import { closest, oneLine, textOf } from './dom.js';
import { plain } from './text.js';

const FINAL = /\b(submit|finish|send (my |your |the )?application|complete (my |your |the )?application)\b|^(send|done|confirm|complete|confirm and (send|apply|submit)|agree and (send|apply))$/;
const APPLY = /^(easy |quick |1-click )?apply\b/;
// On SuccessFactors "Apply" opens the form on the page of the job, and sends it from the form
const SENDS = '#fbqa_apply, #qaApplyBtnWrapper, #fbja_apply, [id$=":_submitBtn"]';
const CLICKABLE = 'button, a, input[type="submit"], input[type="button"], input[type="image"], [role="button"]';

export const buttonText = button => oneLine(textOf(button) || button.value || button.getAttribute('aria-label') || button.title);

/** Is this the button of a form, whatever it is called? */
export const sends = element => !!closest(element, SENDS);

/** Would clicking this send the application? */
export function isFinal(element) {
  if (sends(element)) return true;
  const button = closest(element, CLICKABLE);
  if (!button) return false;
  const text = plain(buttonText(button));
  // iCIMS calls the "Next" button of its first page enterEmailSubmitButton
  return FINAL.test(text) || APPLY.test(text) || !/^next( step| page)?$/.test(text) && /submit-?(btn|button|application|resume)|btn-submit/i.test(`${button.id} ${button.className}`);
}

export class Refused extends Error {}

let acting = false;     // a click of ours is running; the change events it causes count as trusted, but they are not the user's

const fire = (element, type, Kind, extra) => element.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...extra }));

/** Click like a mouse. opensForm: this is the Apply button of a job page that has no form on it yet. */
export function press(element, { opensForm = false } = {}) {
  if (isFinal(element) && !(opensForm && !sends(element) && APPLY.test(plain(buttonText(closest(element, CLICKABLE)))))) throw new Refused(`"${buttonText(closest(element, CLICKABLE))}" is yours to click.`);
  // Chrome blocks new tabs that no person clicked for, so such a link opens in this tab
  const link = closest(element, 'a[target]');
  if (link && link.target !== '_self') link.target = '_self';
  element.scrollIntoView({ block: 'center', behavior: 'instant' });
  const box = element.getBoundingClientRect();
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, button: 0, view: window };
  fire(element, 'pointerdown', PointerEvent, { ...at, buttons: 1, pointerType: 'mouse', isPrimary: true });
  const focused = document.activeElement;
  fire(element, 'mousedown', MouseEvent, { ...at, buttons: 1 });
  if (document.activeElement === focused) element.focus?.({ preventScroll: true });   // unless the page has put the cursor somewhere itself
  fire(element, 'pointerup', PointerEvent, { ...at, pointerType: 'mouse', isPrimary: true });
  fire(element, 'mouseup', MouseEvent, at);
  acting = true;
  try { element.click(); } finally { acting = false; }
}

// --- While a run is active ---------------------------------------------------------------------------------------------------------

let expected = 0;       // until when a form may submit because we pressed Next or Sign in
let byUser = 0;         // when the user last clicked or typed
let released = false;   // the user pressed Submit, so whatever the page does now is theirs

/** Press a button that moves on inside the application. Such buttons often submit a form behind the scenes. */
export function pressNext(element) {
  expected = Date.now() + 5000;
  press(element);
}

/** Fields the user has filled in themselves. Starts with the page, so it knows about typing before the run. */
export const touched = new WeakSet();

export function noticeTyping() {
  for (const type of ['input', 'change']) {
    window.addEventListener(type, event => { if (event.isTrusted && !acting) touched.add(event.composedPath()[0]); }, true);
  }
}

/**
 * Block form submissions that neither the user nor pressNext() started. Returns a function that ends it.
 * signingIn(): this page is about an account, so what the user sends from it is not the application, even from a button called "Submit".
 */
export function watch({ onSubmit, onBlocked, onTouch, signingIn = () => false }) {
  released = false;
  const click = event => {
    if (!event.isTrusted || acting) return;
    byUser = Date.now();
    const target = event.composedPath()[0];
    if (target instanceof Element && isFinal(target) && !signingIn()) { released = true; onSubmit(); }
    onTouch(event);
  };
  const typed = event => { if (event.isTrusted && !acting) { byUser = Date.now(); onTouch(event); } };
  const submit = event => {
    if (released || Date.now() < expected) return;
    if (Date.now() - byUser < 3000) { if (!signingIn()) { released = true; onSubmit(); } return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    onBlocked();
  };
  const listeners = [['click', click], ['keydown', typed], ['input', typed], ['change', typed], ['submit', submit]];
  for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
  return () => { for (const [type, listener] of listeners) window.removeEventListener(type, listener, true); };
}
