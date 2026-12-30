// Puts an answer into a control the way a person would, then checks that the page took it.

import { all, ancestors, closest, inside, onTaleo, oneLine, parent, referenced, settled, sleep, textOf, until, visible, workdayPrompt } from './dom.js';
import { press, pressNext } from './guard.js';
import { pick, pickSimilar, real } from './options.js';
import { chips, current, isOn, uploaded } from './scan.js';
import { plain } from './text.js';

export class FillError extends Error {}

// --- Events ------------------------------------------------------------------------------------------------------------------------

function setValue(element, value) {
  // React replaces the value property on the element, so go through the prototype's setter
  const proto = element.nodeName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : element.nodeName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
}

const fire = (element, type, Kind = Event, extra = {}) => element.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...extra }));

/** Enter could submit the form, so it is only sent to Workday's search boxes, which search on nothing else. */
function key(element, name) {
  if (name === 'Enter' && !workdayPrompt(element)) return;   // elsewhere Enter could send the form
  const keyCode = { Enter: 13, Escape: 27, ArrowDown: 40 }[name];   // Workday's search looks only at this old number
  for (const type of ['keydown', 'keyup']) fire(element, type, KeyboardEvent, { key: name, code: name, keyCode, which: keyCode });
}

function type(element, text) {
  element.focus({ preventScroll: true });
  if (element.isContentEditable) {
    getSelection().selectAllChildren(element);
    if (!document.execCommand('insertText', false, text)) element.textContent = text;
  } else setValue(element, text);
  fire(element, 'input', InputEvent, { inputType: 'insertText', data: text });
}

function leave(element) {
  fire(element, 'change');
  element.blur();
  fire(element, 'focusout', FocusEvent);
}

// --- Text and dates ------------------------------------------------------------------------------------------------------------------

const digits = text => String(text).replace(/\D/g, '');

/** Pages reformat what is typed ("2405550100" becomes "(240) 555-0100"), so compare what is left of it. */
function kept(element, wanted) {
  const now = element.isContentEditable ? textOf(element) : element.value;
  if (plain(now) === plain(wanted)) return true;
  if (element.getAttribute('role') === 'spinbutton' && now !== '' && +now === +wanted) return true;   // "02" becomes "2"
  const [a, b] = [digits(now), digits(wanted)];
  return b.length >= 4 && b.length >= wanted.length / 2 && (a.endsWith(b) || b.endsWith(a)) && a.length >= 4;
}

async function fillText(field, value) {
  const { element } = field;
  let text = String(value);
  if (field.maxLength && text.length > field.maxLength) throw new FillError(`The answer has ${text.length} characters and the field allows ${field.maxLength}.`);
  if (element.type === 'month') text = text.slice(0, 7);
  if (element.type === 'number') text = text.replace(/[^\d.-]/g, '');
  // A phone box that already shows "+1" reads 240-555-0100 as a number in Equatorial Guinea (+240)
  if (/^\+\d{1,3}\s*$/.test(element.value) && /^\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}$/.test(text)) text = `+1${text.replace(/\D/g, '')}`;
  // Taleo turns every other way to write a phone number down, but only after the page is sent
  if (onTaleo() && /Phone|Cell|Mobile/.test(element.id)) text = text.replace(/^(?:\+?1[ .-]?)?\(?(\d{3})\)?[ .-]?(\d{3})[ .-]?(\d{4})$/, '($1)$2-$3');
  type(element, text);
  leave(element);
  await sleep(30);
  if (!kept(element, text)) {
    // Masked inputs that react to single keys
    type(element, '');
    for (const letter of text) {
      fire(element, 'keydown', KeyboardEvent, { key: letter });
      type(element, (element.isContentEditable ? element.textContent : element.value) + letter);
      fire(element, 'keyup', KeyboardEvent, { key: letter });
    }
    leave(element);
    await sleep(30);
  }
  if (!kept(element, text)) throw new FillError('The page did not keep the text.');
}

// --- Choices ----------------------------------------------------------------------------------------------------------------------------

async function fillSelect(field, choice) {
  const { element } = field;
  const wanted = plain(choice);
  const option = [...element.options].find(option => plain(option.textContent) === wanted);
  if (!option) throw new FillError(`There is no option "${choice}".`);
  setValue(element, option.value);
  fire(element, 'input');
  leave(element);
  await sleep(30);
  if (plain(element.selectedOptions[0]?.textContent) !== wanted) throw new FillError('The page did not keep the choice.');
}

/** Click a radio button, checkbox or yes/no button until it is in the wanted state. */
async function toggle(element, wanted) {
  if (typeof wanted !== 'boolean') throw new FillError('This is a box to tick, not a text.');
  if (isOn(element) === wanted) return;
  const targets = [element, ...(element.labels ?? []), parent(element)].filter(Boolean);
  for (const target of targets.filter((target, index) => visible(target) || index === 0)) {
    press(target);
    await until(() => !element.isConnected || isOn(element) === wanted, 250, 25);
    if (!element.isConnected || isOn(element) === wanted) return;
  }
  throw new FillError('The page did not take the click.');
}

async function fillChoices(field, choices) {
  const wanted = new Set(choices.map(plain));
  const known = field.options.map(plain);
  for (const choice of wanted) {
    if (!known.includes(choice)) throw new FillError(`There is no option "${choice}".`);
    if (known.indexOf(choice) !== known.lastIndexOf(choice)) throw new FillError('I can\'t tell the choices apart.');
  }
  // What is wrong goes first: a ticked box can lock the others
  if (field.kind === 'checkboxes') for (const [index, element] of field.elements.entries()) if (!wanted.has(known[index])) await toggle(element, false);
  for (const [index, element] of field.elements.entries()) {
    if (!wanted.has(known[index])) continue;
    await until(() => !element.disabled, 500, 25);
    await toggle(element, true);
  }
}

function fillMultiple(field, choices) {
  const wanted = choices.map(plain);
  for (const option of field.element.options) option.selected = wanted.includes(plain(option.textContent));
  fire(field.element, 'input');
  leave(field.element);
}

// --- Custom dropdowns ------------------------------------------------------------------------------------------------------------------------

const OPTION = '[role="option"], [data-automation-id="promptOption"], [data-automation-id="promptLeafNode"], .select__option, .dropdown-location, .pac-item, li[class*="option" i], div[class*="option" i]';
const BUSY = /^(loading|searching|no (options|results|matches|items|location)|type to search|start typing)\b/i;

/** The options on show for a dropdown. They are often attached to the end of the page, far from the control. */
function shown(field, before) {
  const { element } = field;
  const lists = [...referenced(element, 'aria-controls'), ...referenced(element, 'aria-owns')];
  let options = lists.flatMap(list => all(OPTION, list));
  if (!options.length) options = all(OPTION).filter(option => !before.has(option));
  // What is chosen already looks like an option on Workday
  options = options.filter(option => visible(option) && option.getAttribute('aria-disabled') !== 'true' && !closest(option, '[data-automation-id="selectedItem"]'));
  // A wrapper around the options can match as well; keep the innermost
  return options.filter(option => !options.some(other => other !== option && inside(other, option))).filter(option => !BUSY.test(oneLine(option.textContent)));
}

function openTarget({ element }) {
  return closest(element, '.select__control, [class*="-control"][class*="css-"], [data-automation-id="multiSelectContainer"]') ?? element;
}

async function open(field) {
  const before = new Set(all(OPTION).filter(visible));
  const list = () => { const now = shown(field, before); return now.length ? now : null; };
  press(openTarget(field));
  if (field.searchable && field.element.nodeName === 'INPUT') return { before, options: list() ?? [] };   // known to answer only to typing, so don't wait
  let options = await until(list, 700);
  if (!options && field.element.nodeName !== 'INPUT' && searchBox(field)) options = await until(list, 1500);   // the server is still busy with it
  if (!options && openTarget(field) !== field.element && field.element.nodeName === 'INPUT') {   // some lists open only for a click on the input itself
    press(field.element);
    options = await until(list, 500);
  }
  if (!options && field.element.nodeName === 'INPUT' && !workdayPrompt(field.element)) {
    key(field.element, 'ArrowDown');
    options = await until(list, 500);
  }
  return { before, options: options ?? [] };
}

/** Where to type to search the list: the control itself, or the box that some lists show and focus when they open. */
function searchBox({ element, wrapper }) {
  if (element.nodeName === 'INPUT') return element;
  const active = document.activeElement;
  return active !== element && active?.matches('input:not([type]), input[type="text"], input[type="search"]') && (inside(active, wrapper) || active.getAttribute('role') === 'combobox' || active.hasAttribute('aria-controls')) ? active : null;
}

/** Type into a search box. Some lists look at it only when a key goes up. */
function lookFor(box, text) {
  type(box, text);
  if (workdayPrompt(box)) return key(box, 'Enter');
  fire(box, 'keyup', KeyboardEvent, { key: text.slice(-1) });
}

/** Is the list open? Where the page does not say, assume it is. */
const expanded = ({ element }) => element.getAttribute('aria-expanded') !== 'false';

/** SuccessFactors puts back the old entry, or takes the one next to it, where a choice did not work out. Only the very words count. */
const exact = ({ element }) => element.matches('.rcmpaginatedselectinput');

async function close(field) {
  const { element } = field, box = searchBox(field) ?? element;
  if (expanded(field)) key(box, 'Escape');   // on Oracle, Escape in a closed list takes the choice back
  box.blur();
  await sleep(40);
  if (box !== element && element.getAttribute('aria-expanded') === 'true') { press(element); await sleep(40); }
}

const texts = options => options.map(option => oneLine(option.getAttribute('data-automation-label') ?? textOf(option)) || oneLine(option.getAttribute('aria-label')));

/**
 * Read the options of a closed dropdown by opening it. Long lists that only answer to typing return
 * {searchable: true} instead, because the visible part is just a sample.
 */
export async function readOptions(field) {
  const { options } = await open(field);
  const found = texts(options).filter(Boolean);   // Oracle may offer a blank one for what is typed in
  // A list with a search box of its own (iCIMS) loads 25 at a time
  const most = field.element.nodeName === 'INPUT' ? 60 : searchBox(field) ? 25 : Infinity;
  const typing = field.element.nodeName === 'INPUT' || searchBox(field);
  await close(field);
  return { options: found, searchable: (found.length === 0 && !!typing) || found.length >= most };
}

/** Does it say "No results were found." in the place of the options? */
const nothing = ({ element }) => referenced(element, 'aria-controls').some(list => /^(no (options|results|matches|items|records|data)|nothing) ?(were |was )?(found|match|available|$)/i.test(oneLine(textOf(list))));

/** Wait for the list to answer to what was typed: it changes, then stays the same for a moment. */
async function results(field, before, old) {
  const read = () => texts(shown(field, before)).join('\n'), start = Date.now(), apart = field.element.nodeName !== 'INPUT';
  // A list with a search box of its own is empty for a moment while it asks the server
  await until(() => (read() !== old && (read() || !apart)) || (Date.now() - start > 800 && nothing(field)), 2500);
  for (let last = null, now = read(); last !== now; now = read()) { last = now; await sleep(180); }
  return shown(field, before);
}

/** Fill in as many of the wanted entries as the list knows. What is there from an earlier run stays; Workday refuses the same skill twice. */
async function fillSeveral(field, wanted) {
  let done = 0;
  for (const text of wanted) {
    if (pick(chips(field), text)) { done++; continue; }
    const choose = options => { const choice = pick(options, text); return choice && !chips(field).some(chip => plain(chip) === plain(choice)) ? choice : null; };
    try { await fillCombobox(field, { choose, search: [text] }); done++; } catch (error) { if (!(error instanceof FillError)) throw error; }
  }
  if (!done) throw new FillError('The list knows none of them.');
}

/** Some lists only make suggestions, and what is typed counts as well. True if the page kept it. */
async function typeFreely(field, text) {
  const { element } = field;
  type(element, text);
  await sleep(60);
  leave(element);
  await sleep(250);
  return element.isConnected && plain(element.value) === plain(text) && element.getAttribute('aria-invalid') !== 'true';
}

/** choose(texts) returns the text of the option to click, or null. free: what to type if the list does not have it. */
async function fillCombobox(field, { choose, search = [], free = null }) {
  const { element } = field, old = current(field);
  let { before, options } = await open(field);
  const first = texts(options).slice(0, 5).join(', '), box = searchBox(field);
  let choice = options.length ? choose(texts(options)) : null;
  if (!choice && box) {
    for (const text of search) {
      const old = texts(shown(field, before)).join('\n');
      lookFor(box, text);
      options = await results(field, before, old);
      choice = options.length ? choose(texts(options)) : null;
      // What came may have been the start of the list, asked for before the typing
      if (!choice && box !== element && texts(options).join('\n') !== old) {
        options = await results(field, before, texts(options).join('\n'));
        choice = options.length ? choose(texts(options)) : null;
      }
      // A list that was still loading has missed the typing. Take back a letter and type it again, as a person would
      if (!choice && !workdayPrompt(element) && !nothing(field) && texts(options).join('\n') === old) {
        type(box, text.slice(0, -1));
        await sleep(120);
        lookFor(box, text);
        options = await results(field, before, old);
        choice = options.length ? choose(texts(options)) : null;
      }
      if (choice) break;
    }
  }
  if (!choice && free && element.nodeName === 'INPUT' && await typeFreely(field, free)) return;
  if (!choice) {
    const seen = first || texts(options).slice(0, 5).join(', ');
    if (box) type(box, '');
    await close(field);
    throw new FillError(seen ? `None of the options fits (${seen}…).` : 'The list stayed empty.');
  }
  let took = false;
  for (let level = 0; choice && level < 3; level++) {
    const old = texts(options).join('\n'), option = options[texts(options).indexOf(choice)], typed = plain(current(field));
    const inner = option.querySelector('[data-automation-id="promptOption"], input[type="radio"], input[type="checkbox"], :scope > a');   // where a mouse would hit it
    press(inner && visible(inner) ? inner : option);
    // As long as the list is open, the text in the box may be what was typed to search it
    const kept = () => { const now = plain(current(field)); return !!now && (now !== typed || element.getAttribute('aria-expanded') !== 'true') && (now.includes(plain(choice)) || plain(choice).includes(now)); };
    const deeper = () => { const now = shown(field, before); return now.length > 0 && texts(now).join('\n') !== old; };
    await until(() => kept() || deeper(), 1200);
    took = kept();
    if (took || !deeper()) break;
    // "Job Board" was a group with a list of its own
    options = await results(field, before, old);
    const inside = texts(options);
    choice = choose(inside) ?? inside.find(text => /^other\b/i.test(text)) ?? (inside.length === 1 ? inside[0] : null);
  }
  await close(field);
  if (field.element.isConnected ? !plain(current(field)) : !took) throw new FillError('The page did not keep the choice.');
  if (field.element.isConnected && (exact(field) ? plain(current(field)) !== plain(choice) : !took && current(field) === old)) throw new FillError(`The page shows "${current(field)}" instead of "${choice}".`);
}

// --- Files ----------------------------------------------------------------------------------------------------------------------------------------

function accepts(element, file) {
  const allowed = (element.accept ?? '').toLowerCase().split(',').map(part => part.trim()).filter(Boolean).map(part => (/^\w+$/.test(part) ? `.${part}` : part));   // some write "pdf" for ".pdf"
  if (!allowed.length) return true;
  const extension = `.${file.name.split('.').pop().toLowerCase()}`;
  return allowed.some(part => part === extension || part === file.type || part === '*/*' || (part.endsWith('/*') && file.type.startsWith(part.slice(0, -1))));
}

/** SuccessFactors has an icon for each document. A press on it brings up the input, which is gone again once it has the file. */
async function fillBehindIcon({ element }, file) {
  const here = uploaded(element);
  // On a document that is not required, the icon deletes what is there
  if (/removeAttachments|trash/.test(element.className)) throw new FillError(`"${here.join(', ')}" is still here from before. Delete it on the page, and Preflight attaches the new one.`);
  const old = new Set(all('input[type="file"]'));
  press(element);
  const input = await until(() => all('input[type="file"]').find(input => !old.has(input)), 5000);
  if (!input) throw new FillError('I pressed the icon, but there was no place to put the file.');
  if (!accepts(input, file)) throw new FillError(`This field does not accept ${file.name} (${input.accept}).`);
  const transfer = new DataTransfer(), box = closest(element, '.attachmentField');
  transfer.items.add(file);
  input.files = transfer.files;
  fire(input, 'input');
  fire(input, 'change');
  // The page may be drawn anew after an upload, so look for the name anywhere among the documents
  const named = () => (box.isConnected ? [box] : all('.attachmentField')).some(box => uploaded(box.querySelector('[id$=":_attachIcon"]') ?? box).includes(file.name));
  if (!await until(named, 30_000, 200)) throw new FillError('The site did not take the file.');
  await settled(400, 5000);
}

async function fillFile(field, file) {
  const { element, wrapper } = field;
  if (element.nodeName !== 'INPUT') return fillBehindIcon(field, file);
  if (!accepts(element, file)) throw new FillError(`This field does not accept ${file.name} (${element.accept}).`);
  const transfer = new DataTransfer();
  transfer.items.add(file);
  element.files = transfer.files;
  fire(element, 'input');
  fire(element, 'change');
  // Some pages take the file and empty the input; then its name shows up next to it
  const stem = plain(file.name).slice(0, 20);
  const took = await until(() => element.files?.[0]?.name === file.name || (wrapper.isConnected && plain(textOf(wrapper)).includes(stem)), 3000);
  if (!took) throw new FillError('The page did not keep the file.');
  // On Taleo it is only sent with a press on "Attach"
  const attach = onTaleo() && [...ancestors(element)].slice(0, 12).map(up => all('input[type="button"], button', up).find(button => /^(attach|upload)$/i.test(oneLine(button.value || textOf(button))) && visible(button))).find(Boolean);
  if (attach) {
    pressNext(attach);
    if (!await until(() => (document.body.innerText ?? '').includes(file.name), 20_000, 200)) throw new FillError('The site did not take the file.');
  }
  await settled(300, 4000);
}

// --- Entry point -------------------------------------------------------------------------------------------------------------------------------------

/**
 * Fill one field. value: text, {checked}, {choices: []}, {file: File}, or for a dropdown
 * {choose: texts => text, search: [texts to type]}. Throws FillError when the page refuses.
 */
export async function fill(field, value) {
  const { kind, element } = field;
  if (kind === 'file') return fillFile(field, value.file);
  if (kind === 'checkbox') return toggle(element, value.checked);
  if (kind === 'checkboxes' && element.nodeName === 'SELECT') return fillMultiple(field, value.choices);
  if (['radio', 'checkboxes', 'buttons'].includes(kind)) return fillChoices(field, value.choices);
  if (kind === 'select') return fillSelect(field, value.choices[0]);
  if (kind === 'combobox') return value.choices ? fillSeveral(field, value.choices) : fillCombobox(field, value);
  return fillText(field, value.text);
}

/** How to find the wanted text in a list that may word it differently. */
export const like = wanted => options => pick(options, wanted) ?? pickSimilar(real(options), wanted);
