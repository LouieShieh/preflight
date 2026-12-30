// Finds the questions on the page: which control, what it asks, what the choices are.

import { all, ancestors, closest, inside, onTaleo, oneLine, parent, referenced, textOf, visible, walk, workdayPrompt } from './dom.js';
import { real } from './options.js';
import { plain } from './text.js';

const CONTROL = 'input, select, textarea, [contenteditable="true"], [contenteditable=""], button[aria-haspopup="listbox"], '
  + '[role="combobox"], [role="radio"], [role="checkbox"], [role="switch"]';
const IGNORED_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'range', 'color']);
const NOT_THE_FORM = 'header, nav, footer, [role="search"], [role="navigation"], #onetrust-consent-sdk, [id*="cookie" i], [class*="cookie-" i], '
  + '.iti__country-container, .iti__flag-container, .iti__dropdown-content, .grecaptcha-badge, [data-preflight], '
  + 'input.dropdown-search, '   // the search box in an open list of iCIMS
  + 'input.fileUpload[name^="fileData"], '   // SuccessFactors shows it for a moment, after a press on the icon that stands for the document
  // Chat windows have a text box and a file button of their own
  + '[class*="oda-chat"], [id*="oda-chat"], [id*="chat-widget" i], [class*="chat-widget" i], [id*="chatbot" i], [class*="chatbot" i], #intercom-container, .intercom-lightweight-app, #drift-widget-container';
const TRAP = /\brobots?\b|honey ?pot|leave (this|it|the)?.{0,20}(blank|empty)|if you('| a)re (a )?human|do not (fill|enter)/i;
const GENERIC = /^(select( an?)?( option| one)?|search|type (here|to search).*|choose(?! (a |your )?password).*|please select(?! your (?!answer|choice|option|response|selection)).*|grid|enter .{0,12}|required|toggle.*|open.*|yes|no|attach|upload.*|browse.*|start typing.*|your answer|answer|text)?[.…]*$/i;
const PARTS = { month: /^(month|mm)$/, day: /^(day|dd)$/, year: /^(year|yyyy|yy)$/ };
const LABELISH = 'legend, label, h1, h2, h3, h4, h5, h6, strong, b, [class*="label" i], [class*="question" i], [class*="title" i], [class*="heading" i]';

const cleanLabel = text => oneLine(text).replace(/\s*[*✱]+\s*/g, ' ').replace(/\s*\((required|optional)\)\s*$/i, '').trim();
const usable = text => (text && !GENERIC.test(cleanLabel(text)) ? text : null);

// --- Collecting the controls -----------------------------------------------------------------------------------------------

function kindOf(element) {
  const role = element.getAttribute('role');
  if (element.nodeName === 'SELECT') return element.multiple ? 'checkboxes' : 'select';
  if (element.nodeName === 'BUTTON' && !['radio', 'checkbox', 'switch'].includes(role)) return 'combobox';
  if (role === 'combobox') return 'combobox';
  if (role === 'radio' || element.type === 'radio') return 'radio';
  if (role === 'checkbox' || role === 'switch' || element.type === 'checkbox') return 'checkbox';
  if (element.nodeName === 'TEXTAREA' || element.isContentEditable) return 'textarea';
  if (element.type === 'month') return 'date';
  if (['file', 'password', 'date'].includes(element.type)) return element.type;
  if (workdayPrompt(element)) return 'combobox';
  if (parent(element)?.querySelector(':scope > .dropdown-container .dropdown-results')) return 'combobox';   // Lever's location
  if (element.getAttribute('aria-autocomplete') === 'list' || element.getAttribute('aria-haspopup') === 'listbox') return 'combobox';
  return 'text';
}

/** A checkbox or file input is often invisible itself; what counts is whether the thing drawn around it is there. */
function reachable(element, kind) {
  if (visible(element)) return true;
  // Workday draws "MM/YYYY" itself, and the inputs that take the typing have no size
  const date = closest(element, '[data-automation-id="dateInputWrapper"]');
  if (date) return visible(date);
  if (kind === 'file') return [...ancestors(element)].slice(0, 4).some(visible);
  if (kind !== 'radio' && kind !== 'checkbox') return false;
  if (element.getAttribute('tabindex') === '-1' && element.getAttribute('aria-hidden') === 'true') return false;
  const labels = [...(element.labels ?? [])];
  return labels.some(visible) || (!labels.length && !!parent(element) && visible(parent(element)));
}

/** Jobvite keeps its file inputs in menus at the end of the page, in the order of the buttons that open them. */
function menuButton(input) {
  if (!closest(input, '.jv-add-attachment')) return null;
  return document.querySelectorAll('button[jv-add-attachment]')[[...document.querySelectorAll('.jv-add-attachment input[type="file"]')].indexOf(input)] ?? null;
}

/** Where only one box may be ticked, Workday locks the others. They still belong to the question. */
const lockedByAnother = element => element.type === 'checkbox' && !!closest(element, '[data-automation-id$="CheckboxGroup"]')?.querySelector('input:checked');

function controls(root) {
  const found = [];
  for (const element of all(CONTROL, root)) {
    if (element.nodeName === 'INPUT' && IGNORED_TYPES.has(element.type)) continue;
    if ((element.disabled || element.getAttribute('aria-disabled') === 'true') && !lockedByAnother(element)) continue;
    const kind = kindOf(element);
    if (element.readOnly && kind === 'text') continue;
    if (kind !== 'radio' && kind !== 'checkbox' && kind !== 'file' && element.getAttribute('aria-hidden') === 'true') continue;
    if (closest(element, NOT_THE_FORM) || !reachable(element, kind)) continue;
    if ((kind === 'radio' || kind === 'checkbox') && closest(parent(element) ?? element, '[role="option"], [data-automation-id="promptOption"], [data-automation-id="promptLeafNode"]')) continue;   // in the open list of a dropdown
    if (element.nodeName !== 'INPUT' && found.some(({ element: other }) => other !== element && inside(other, element))) continue;
    // A drawn checkbox with the real one inside it, or next to it in the same label
    if (['radio', 'checkbox'].includes(kind) && element.nodeName !== 'INPUT' && [...(closest(element, 'label') ?? element).querySelectorAll('input')].some(input => input.type === kind && reachable(input, kind))) continue;
    if (kind === 'combobox' && element.nodeName !== 'INPUT' && element.querySelector('input:not([type="hidden"])')) continue;
    found.push({ element, kind });
  }
  for (const box of all('.attachmentField', root)) {
    const icon = [...box.querySelectorAll('[id$=":_attachIcon"]')].find(visible);
    if (icon) found.push({ element: icon, kind: 'file' });
  }
  return found;
}

/** Yes/No drawn as two buttons, with no input a script could set. */
function buttonPairs(root) {
  const pairs = new Map();
  for (const button of all('button, [role="button"]', root)) {
    if (!/^(yes|no)$/i.test(oneLine(button.textContent)) || !visible(button) || closest(button, NOT_THE_FORM)) continue;
    const group = parent(button);
    pairs.set(group, [...(pairs.get(group) ?? []), button]);
  }
  return [...pairs].filter(([, buttons]) => buttons.length === 2);
}

// --- Labels --------------------------------------------------------------------------------------------------------------------

/** The label the page itself ties to a control. without: elements that label something bigger, such as the whole question. */
/** On Taleo the number of a question and a hidden "Required" are part of its label. */
const unspoken = node => node.matches('.questionnaire .index, .hidden-audible') && /^\W*(required|\d+)?\W*$/i.test(node.textContent);

function ownLabel(element, without = []) {
  const skip = node => node === element || node.matches('ul, [role="listbox"], .dropdown-container') || unspoken(node);
  const sources = referenced(element, 'aria-labelledby').filter(node => node !== element);
  const pointed = oneLine((sources.some(node => !without.includes(node)) ? sources.filter(node => !without.includes(node)) : sources).map(node => textOf(node, { skip })).join(' '));
  if (pointed) return pointed;
  const labels = oneLine([...(element.labels ?? [])].map(label => textOf(label, { skip })).join(' '));
  if (labels) return labels;
  const name = oneLine(element.getAttribute('aria-label'));
  if (element.nodeName === 'INPUT' || kindOf(element) !== 'combobox') return name;
  // A dropdown may be called "Country Canada Required": the question, then the value it shows. In the questionnaires of
  // Workday it is just "Select One Required", and the question is somewhere else
  const shown = oneLine(element.textContent), asks = name.replace(/\s+required$/i, '').replace(/&(#0?39|quot|amp);/g, (code, name) => ({ quot: '"', amp: '&' })[name] ?? "'");   // iCIMS writes "Bachelor&#039;s"
  return shown && asks.endsWith(shown) ? asks.slice(0, -shown.length).trim() : asks;
}

function groupLabel(box) {
  const legend = box.matches('fieldset') && box.querySelector(':scope > legend');
  if (legend) return oneLine(textOf(legend, { skip: unspoken }));
  return box.hasAttribute('aria-labelledby') || box.hasAttribute('aria-label') ? ownLabel(box) : null;
}

/** Texts above and around a control, for forms that don't tie labels to controls. */
function nearbyLabel(wrapper, first, isOption = () => false) {
  for (const element of walk(wrapper)) {
    if (element === first || inside(element, first) || (first.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && !inside(first, element))) break;
    if (inside(first, element) || isOption(element) || !element.matches(LABELISH)) continue;
    const text = usable(oneLine(textOf(element)));
    if (text) return text;
  }
  return usable(oneLine(textOf(wrapper, { stop: first, skip: isOption })));
}

const textLength = box => [...box.querySelectorAll('select')].reduce((left, list) => left - list.textContent.length, box.textContent.length);

/** The label right above a control in a box that holds several questions, such as a heading before each input. */
function labelBefore(first, wrapper) {
  for (let node = first; node && node !== wrapper; node = parent(node)) {
    for (let before = node.previousSibling; before; before = before.previousSibling) {
      if (before.nodeType === Node.ELEMENT_NODE && (before.matches(CONTROL) ? before.type !== 'hidden' : before.querySelector(CONTROL))) return null;
      const text = usable(oneLine(before.nodeType === Node.TEXT_NODE ? before.nodeValue : before.nodeType === Node.ELEMENT_NODE ? textOf(before) : ''));
      if (text && text.length < 700) return text;
    }
  }
  return null;
}

/** For each control, the largest box that holds no other question. Its text belongs to that control alone. */
function wrappers(groups) {
  const owner = new Map();
  groups.forEach((group, index) => {
    for (const element of group.elements) {
      for (const up of ancestors(element)) {
        if (!owner.has(up)) owner.set(up, index);
        else if (owner.get(up) !== index) owner.set(up, -1);
      }
    }
  });
  return groups.map((group, index) => {
    let wrapper = group.elements.length > 1 ? common(group.elements) : parent(group.elements[0]);
    for (const up of [...ancestors(wrapper ?? group.elements[0])]) {
      if (owner.get(up) !== index || up.matches('form, main, body, html, [role="main"], [role="dialog"]') || textLength(up) > 4000) break;
      wrapper = up;
    }
    return wrapper;
  });
}

function common(elements) {
  for (const up of ancestors(elements[0])) if (elements.every(element => inside(element, up))) return up;
  return document.body;
}

// --- Repeated blocks ("Work Experience 2") -------------------------------------------------------------------------------------

const BLOCK = [['experience', /^((?:outside|external|prior|work|professional|relevant|current|previous|former) )*(experience|history|employment|employment history|job|position)\s*[#(]?\s*(\d+)?\)?$/i],
  ['education', /^(college |higher |formal )?(education|school|education history)\s*[#(]?\s*(\d+)?\)?$/i]];

// Oracle shows jobs and schools as cards, and one form at a time opens to add or change one of them
const ENTRY_FORM = '.standard-apply-flow-timeline-form, .app-dialog__container-apply-flow';
export const entryForm = () => all(ENTRY_FORM).find(visible) ?? null;

/** "Addresses (1)* required." is the heading of a group on iCIMS. */
const groupName = text => oneLine(text).replace(/\s*[*✱]\s*(required\.?)?\s*$/i, '');

/** Which entry of the profile that form is open for. The page does not say it, so the engine notes it here. */
export const editing = { entry: 0 };

function sectionOf(element) {
  const form = closest(element, ENTRY_FORM);
  if (form) return { kind: /\b(school|degree|major|graduat)/i.test(textOf(form)) ? 'education' : 'experience', index: editing.entry, form: true };
  const numbered = /^(school|degree|discipline|start|end|company|title|current)\b[\w-]*?--?(\d+)$/.exec(element.id ?? '');
  if (numbered) return { kind: /^(company|title|current)/.test(numbered[1]) || /company/.test(element.id) ? 'experience' : 'education', index: +numbered[2] };
  const taleo = /-(\d+)-frm[-:]dv_cs_(experience|education)_/.exec(element.id ?? '');
  if (taleo) return { kind: taleo[2], index: +taleo[1] };
  for (const up of [...ancestors(element)].slice(0, 18)) {
    // <form id="workHistory-1">, one for each job
    const record = /^(work-?history|work-?experience|employment(-?history)?|education(-?history)?)[-_]?(\d+)$/i.exec(up.id ?? '');
    if (record) return { kind: /^education/i.test(record[1]) ? 'education' : 'experience', index: -1, block: up };
    if (up.matches('form, body')) return undefined;
    // SuccessFactors: rows without a name of their own, in a part with a heading
    if (up.matches('.rcmFormSection, .rcmSectionComponent')) {
      const part = closest(up, '.rcmFormSection')?.querySelector('.rcmFormSectionTitle, h2'), name = groupName(textOf(part ?? up).replace(/\bEducation History$/i, 'Education'));
      const [kind] = BLOCK.find(([, pattern]) => pattern.test(name)) ?? [];
      return kind && { kind, index: -1, block: up };
    }
    if (!up.matches('fieldset, section, [role="group"], [role="region"], [aria-labelledby], [data-automation-id*="workExperience" i], [data-automation-id*="education" i]')) continue;
    const heading = referenced(up, 'aria-labelledby')[0] ?? up.querySelector(':scope > legend, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > div > h3, :scope > div > h4');
    const text = groupName(heading ? textOf(heading) : up.getAttribute('aria-label'));
    for (const [kind, pattern] of BLOCK) {
      const match = pattern.exec(text);
      // "Work Experience" around "Work Experience (1)" also holds questions that are about no job in particular
      if (match && !match.at(-1) && [...up.querySelectorAll('legend')].some(legend => /\d/.test(pattern.exec(groupName(textOf(legend)))?.at(-1) ?? ''))) return undefined;
      if (match) return { kind, index: +(match[match.length - 1] ?? 0) - 1, block: up };
    }
  }
  return undefined;
}

// --- Putting it together ------------------------------------------------------------------------------------------------------------

/** What one radio button or checkbox stands for. */
function optionText(element) {
  const question = closest(parent(element), '[role="radiogroup"], [role="group"], fieldset');
  const label = ownLabel(element, question ? referenced(question, 'aria-labelledby') : []);
  if (label) return cleanLabel(label);
  const box = parent(element), alone = [...box.querySelectorAll('input:not([type="hidden"])')].length < 2;
  return cleanLabel(alone ? textOf(box) || textAfter(box) : textAfter(element)) || (/[a-z]{2}/i.test(element.value) ? element.value : '');
}

/** <input type="radio"> I agree<br><input type="radio"> I don't */
function textAfter(element) {
  let text = '';
  for (let node = element.nextSibling; node; node = node.nextSibling) {
    if (node.nodeName === 'BR' ? text.trim() : node.nodeType === Node.ELEMENT_NODE && (node.matches(CONTROL) || node.querySelector(CONTROL))) break;
    text += node.nodeType === Node.TEXT_NODE ? node.nodeValue : node.nodeType === Node.ELEMENT_NODE ? textOf(node) : '';
  }
  return oneLine(text);
}

/** Checkboxes with short names side by side in a plain box, such as "Yes" and "No", each with a name of its own. */
function sideBySide(up, list) {
  const within = list.filter(({ element }) => inside(element, up)).map(({ element }) => element);
  return within.length > 1 && within.every(element => (parent(element) === up || parent(parent(element)) === up) && /^(?!i\b|yes,|subscribe|agree|accept)[^.]{1,40}$/i.test(optionText(element)));
}

/** controls: everything on the page, to tell a list of checkboxes from a section that happens to contain some. */
function choiceGroups(list, controls) {
  const groups = new Map();
  const names = {}, blocks = [null];
  // "I currently work here" has the same name in every job of the list, and is a question of its own in each
  const nameOf = element => {
    const section = sectionOf(element), block = section?.block ?? null;
    if (!blocks.includes(block)) blocks.push(block);
    return `${element.type}${element.name}${section ? `|${section.kind}${section.index}|${blocks.indexOf(block)}` : ''}`;
  };
  for (const { element } of list) if (element.name) names[nameOf(element)] = (names[nameOf(element)] ?? 0) + 1;
  for (const { element, kind } of list) {
    // Radio buttons belong together by name. Checkbox names are used in all sorts of ways, so there the box around them decides.
    const byName = element.name && names[nameOf(element)] > 1 ? nameOf(element) + (element.form?.id ?? '') : null;
    const box = [...ancestors(element)].slice(0, 12).find((up, level) => {
      if (level > 5 && !up.matches('[data-automation-id$="CheckboxGroup"]')) return false;   // Workday draws some lists as a table
      if (!up.matches('fieldset, [role="group"], [role="radiogroup"], ul, ol, [data-field-path]') && !(kind === 'checkbox' && sideBySide(up, list))) return false;
      if (controls.filter(other => !list.includes(other) && inside(other.element, up)).length > 1) return false;   // one: "Other: ____"
      const all = list.filter(other => inside(other.element, up)).map(other => optionText(other.element).length);
      return all.length > 1 && all.reduce((sum, size) => sum + size) / all.length < 90;   // longer: separate statements
    });
    const key = (kind === 'radio' ? byName ?? box : box ?? byName) ?? element;
    groups.set(key, [...(groups.get(key) ?? []), element]);
  }
  return [...groups.values()];
}

/** iCIMS puts the star into an element of its own next to the label. */
const starred = wrapper => [...wrapper.querySelectorAll('[class*="required" i]')].some(mark => /^[*✱]( ?required\.?)?$/i.test(oneLine(mark.textContent)) && visible(mark));

const required = (elements, wrapper, label) => starred(wrapper) || elements.some(element => element.required || element.getAttribute('aria-required') === 'true'
    || (element.nodeName === 'BUTTON' && /\srequired$/i.test(element.getAttribute('aria-label') ?? '')))
  || [...wrapper.querySelectorAll('.hidden-audible')].some(mark => /^\W*required\W*$/i.test(mark.textContent)) || !!wrapper.querySelector('img.requiredimg')
  || /[*✱]|\(required\)/i.test(label) || wrapper.getAttribute('aria-required') === 'true' || !!wrapper.querySelector('[aria-required="true"]')
  || [...wrapper.querySelectorAll('label, legend, [class*="label" i], [class*="title" i]')].slice(0, 4)
    .some(element => /required/i.test(element.className) || getComputedStyle(element, '::after').content.includes('*'));

function partOf(element) {
  const words = [element.getAttribute('aria-label'), element.placeholder, /dateSection(Month|Day|Year)/i.exec(element.getAttribute('data-automation-id') ?? '')?.[1],
    element.nodeName === 'SELECT' ? /\.(month|day|year)$/.exec(element.id)?.[1] : ''];
  for (const [part, pattern] of Object.entries(PARTS)) if (words.some(word => pattern.test(plain(word)))) return part;
  return undefined;
}

const SIGNING = /\be-?sign(ature|ing|ed)?\b|\belectronic(ally)? sign|^signature\b/i;

/** Is this box in the part of the page where the application is signed? There a name is a signature. */
function inSignature(element) {
  // A page for the signature alone: "eSignature" on Taleo, where one form is around everything
  if (all('h1').some(heading => visible(heading) && /^(your )?(e-?signature|electronic signature|signature)( page)?$/i.test(oneLine(textOf(heading))))) return true;
  for (const up of [...ancestors(element)].slice(0, 14)) {
    if (up.matches('form, body, main')) return false;
    if (!up.matches('fieldset, section, [role="region"], [role="group"], [class*="esign" i], [class*="signature" i]')) continue;
    const heading = referenced(up, 'aria-labelledby')[0] ?? up.querySelector('legend, h1, h2, h3, h4, h5');
    if (SIGNING.test(oneLine(up.getAttribute('aria-label'))) || SIGNING.test(oneLine(heading ? textOf(heading) : '')) || /e-?sign(?!in|up)|signature/i.test(up.getAttribute('class') ?? '')) return true;
  }
  return false;
}

function errorNear(elements, wrapper) {
  const pointed = elements.flatMap(element => (element.getAttribute('aria-invalid') === 'true' ? referenced(element, 'aria-errormessage').concat(referenced(element, 'aria-describedby')) : []));
  const shown = [...pointed, ...wrapper.querySelectorAll('[role="alert"], [class*="error" i]:not(input):not(select):not(textarea), [data-automation-id="errorMessage"]')];
  return oneLine(shown.filter(visible).map(element => textOf(element)).find(text => text && text.length < 500 && !/success/i.test(text)) ?? '');
}

/** The questions under root, in reading order. */
export function scan(root = document) {
  const list = controls(root);
  const pairs = buttonPairs(root);
  const inPair = element => pairs.some(([group]) => inside(element, group));
  const choices = list.filter(({ element, kind }) => (kind === 'radio' || kind === 'checkbox') && !inPair(element));
  const groups = [
    ...list.filter(({ element, kind }) => kind !== 'radio' && kind !== 'checkbox' && !inPair(element)).map(({ element, kind }) => ({ kind, elements: [element] })),
    ...choiceGroups(choices.filter(({ kind }) => kind === 'radio'), list).map(elements => ({ kind: 'radio', elements })),
    ...choiceGroups(choices.filter(({ kind }) => kind === 'checkbox'), list).map(elements => ({ kind: 'checkboxes', elements })),
    ...pairs.map(([, elements]) => ({ kind: 'buttons', elements })),
  ].sort((a, b) => (a.elements[0].compareDocumentPosition(b.elements[0]) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1));
  const boxes = wrappers(groups);
  const blocks = { experience: [], education: [] };
  const seen = {};

  return groups.map((group, index) => {
    const { elements } = group;
    let { kind } = group;
    const wrapper = boxes[index], first = elements[0];
    const field = { element: first, elements, wrapper };
    const shared = groups.some((other, at) => at !== index && inside(other.elements[0], wrapper));
    const nearby = isOption => (shared ? labelBefore(elements.length > 1 ? common(elements) : first, wrapper) ?? labelBefore(first, wrapper) : null) ?? nearbyLabel(wrapper, first, isOption);
    let raw;
    if (['radio', 'checkboxes', 'buttons'].includes(kind) && first.nodeName !== 'SELECT') {
      const isOption = node => elements.some(element => node === element || [...(element.labels ?? [])].includes(node)) || (node.matches('label') && elements.some(element => inside(element, node)));
      const box = elements.length > 1 ? common(elements) : parent(first);
      const named = [box, ...ancestors(box)].slice(0, 5).filter(up => inside(up, wrapper))
        .map(up => usable(groupLabel(up))).find(Boolean);
      field.options = kind === 'buttons' ? elements.map(element => oneLine(element.textContent)) : elements.map(optionText);
      raw = named ?? nearby(isOption);
      if (kind === 'checkboxes' && elements.length === 1 && (!raw || cleanLabel(raw) === field.options[0])) {
        kind = 'checkbox';
        raw = ownLabel(first) || textOf(wrapper);
      }
    } else {
      field.part = partOf(first);
      const own = field.part ? null : usable(ownLabel(first));
      // "Month" alone says little: its label is that of the box around month and year
      const group = first.type === 'file' || field.part ? closest(first, '[role="group"][aria-labelledby], [role="group"][aria-label], fieldset') : null;
      // On Workday that box is labeled "current value is MM/YYYY", and some dropdowns have no label at all; the question is the
      // label of the whole field
      const from = field.part ? closest(first, '[data-automation-id="dateInputWrapper"]') : own ? null : first;
      const asked = from && closest(from, '[data-automation-id^="formField"]')?.querySelector('label, legend');
      const outer = asked ? usable(oneLine(textOf(asked))) : group && (field.part || inside(group, wrapper)) ? usable(groupLabel(group)) : null;
      const button = first.type === 'file' ? menuButton(first) : null;
      raw = button ? button.getAttribute('attachment-label') : (first.type === 'file' ? outer ?? nearby() ?? own : own ?? outer ?? (shared && !labelBefore(first, wrapper) ? usable(first.placeholder) : null) ?? nearby())
        ?? usable(first.placeholder) ?? (first.nodeName === 'BUTTON' ? usable(oneLine(first.textContent)) : null) ?? labelBefore(wrapper, parent(wrapper)) ?? oneLine(first.name ?? first.id).replace(/(?<=[a-z])(?=[A-Z])/g, ' ').replace(/^c (?=[A-Z])/, '').replace(/[_\-[\].]+/g, ' ');
      if (first.nodeName === 'SELECT') field.options = optionsOf(first);
    }
    field.kind = kind;
    field.label = cleanLabel(raw).slice(0, 700);
    if (/^(type|number)\b/i.test(field.label) && field.label.length < 60) {
      // "Type" and "Number" in a box that is called "Phones (1)"
      const [, thing] = /^(phone|address|e-?mail)/i.exec(groupName(textOf(closest(first, 'fieldset')?.querySelector('legend') ?? document.createElement('i')))) ?? [];
      if (thing) field.label = `${thing} ${field.label.toLowerCase()}`;
    }
    if (first.type === 'file') field.label = field.label.replace(/(?<=\S)\s+(choose (a )?file|no file (chosen|selected)|browse)\b.*$/i, '');
    if (first.type === 'file' && onTaleo() && !/cover|transcript|portfolio|sample/i.test(field.label)) field.label = 'Resume';   // one box for all documents
    const described = referenced(first, 'aria-describedby').map(node => textOf(node)).join(' ');
    field.hint = oneLine([first.placeholder, described].filter(Boolean).join(' ')).slice(0, 400);
    field.help = oneLine(textOf(wrapper, { skip: node => elements.some(element => node === element || inside(element, node) && node.matches('label')) })).slice(0, 900);
    field.required = required(elements, shared ? first : wrapper, raw ?? '') || (first.type === 'file' && menuButton(first)?.getAttribute('aria-required') === 'true');
    field.maxLength = first.maxLength > 0 ? first.maxLength : undefined;
    field.error = errorNear(elements, wrapper);

    const section = sectionOf(first);
    if (section) {
      const list = blocks[section.kind];
      if (section.block && !list.includes(section.block)) list.push(section.block);
      field.section = { kind: section.kind, index: section.index >= 0 ? section.index : Math.max(0, list.indexOf(section.block)) };
      if (section.form) field.section.form = true;
    }
    if (kind === 'text' && inSignature(first)) field.signature = true;
    const month = /^(.*)\b(month|year|day)$/i.exec(field.label);
    if (!field.part && month && field.section) {
      field.part = month[2].toLowerCase();
      // Oracle loses the "Start Date" in front when a saved entry is opened again. The box around month and year still has it
      field.label = month[1].trim() || cleanLabel(closest(parent(first), '[aria-label]')?.getAttribute('aria-label') ?? '');
    }

    // A React form replaces its elements when it redraws, so fields are recognized by what they ask
    const key = [field.kind, plain(field.label).slice(0, 160), field.part ?? '', field.section ? `${field.section.kind}${field.section.index}` : ''].join('|');
    seen[key] = (seen[key] ?? 0) + 1;
    field.key = seen[key] > 1 ? `${key}|${seen[key]}` : key;
    return field;
  }).filter(field => !TRAP.test(field.label) && !TRAP.test(field.element.name ?? '') && !/captcha/i.test(field.element.name ?? field.element.id) && !/beecatcher/i.test(field.element.getAttribute('data-automation-id') ?? ''));
}

// Some sites take the file, empty the input and show the name of the file somewhere near it
const UPLOADS = [['[data-automation-id="attachments-FileUpload"]', '[data-automation-id="file-upload-item-name"]'], ['[class*="iCIMS_InfoData"]', '[id$="_FileNameLabel"]'], ['.attachmentField', '[id$="_attachDownloadLabelLink"]']];

/** The files the site already has for this field. */
export function uploaded(element) {
  for (const [around, name] of UPLOADS) {
    const box = closest(element, around);
    if (box) return [...box.querySelectorAll(name)].filter(visible).map(name => oneLine(textOf(name))).filter(Boolean);
  }
  return [];
}

/** What the field holds now, as text. Empty when unanswered. */
/** Taleo's lists start with "Not Specified", which is no answer but what they show before there is one. */
const unanswered = option => option?.index === 0 && /^not specified$/i.test(oneLine(option.textContent));
export const optionsOf = select => [...select.options].filter(option => !unanswered(option)).map(option => oneLine(option.textContent));

export function current(field) {
  const { element, elements, kind } = field;
  if (kind === 'file') return (element.files?.length ? [...element.files].map(file => file.name) : uploaded(element)).join(', ');
  if (kind === 'password') return element.value ? '••••••••' : '';   // never the password itself: what this returns is kept and shown
  if (kind === 'checkbox') return isOn(element) ? 'checked' : '';
  if (kind === 'select' && unanswered(element.selectedOptions[0])) return '';
  if (kind === 'select' && field.part && /^(day|month|year)$/i.test(oneLine(element.selectedOptions[0]?.textContent))) return '';
  if (kind === 'select') return element.value === '' ? '' : real([oneLine(element.selectedOptions[0]?.textContent)])[0] ?? '';
  if (element.nodeName === 'SELECT') return [...element.selectedOptions].map(option => oneLine(option.textContent)).join(', ');
  if (['radio', 'checkboxes', 'buttons'].includes(kind)) return real(elements.map((option, index) => (isOn(option) ? field.options[index] : null)).filter(Boolean)).join(', ');
  if (kind === 'combobox') return chosen(field);
  const text = oneLine(element.isContentEditable ? textOf(element) : element.value);
  return /^\+\d{1,3}$/.test(text) ? '' : text;   // the calling code of an empty phone box
}

export function isOn(element) {
  if (element.type === 'checkbox' || element.type === 'radio') return element.checked;
  if (['aria-checked', 'aria-pressed', 'aria-selected'].some(name => element.getAttribute(name) === 'true')) return true;
  return element.dataset.state === 'checked' || element.dataset.state === 'on' || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(element.className);
}

/** The shown value of a custom dropdown: react-select, a listbox button, chips, or plain text in the input. */
function chosen(field) {
  const { element } = field;
  const text = () => real([oneLine(element.textContent)])[0] ?? '';
  if (['BUTTON', 'A'].includes(element.nodeName)) return text();
  const shown = chips(field);
  return shown.length ? shown.join(', ') : element.nodeName === 'INPUT' ? oneLine(element.value) : text();
}

/** The entries a dropdown for one or several answers shows as chosen. */
export function chips({ element, wrapper }) {
  const box = closest(element, '.select__control, [class*="-control"], [data-automation-id="multiSelectContainer"]') ?? wrapper;
  return [...box.querySelectorAll('[class*="single-value" i], [class*="singleValue" i], [class*="multi-value__label" i], [class*="selection-item"]:not([class*="selection-item-"]), [data-automation-id="selectedItem"]')].map(node => oneLine(textOf(node))).filter(Boolean);
}

/** The field as plain data. */
export function describe(field) {
  const { key, kind, label, hint, required, options, section, part, maxLength, error } = field;
  return { key, kind, label, hint, required, options, section, part, maxLength, error, value: kind === 'password' ? '' : current(field) };
}
