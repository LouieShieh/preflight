// Works through an application: read the page, answer, fill, check, go on. Stops at Submit and wherever only the user can decide.

import { EXISTS, acceptStatement, complaints, loginFor, signIn, signUp } from './account.js';
import { LEFT_OUT, answer, assign, mayAskClaude } from './answer.js';
import { notices } from './eligibility.js';
import { inside, oneLine, settled, sleep, textOf, until, workdayPrompt } from './dom.js';
import { Refused, buttonText, press, pressNext, touched, watch } from './guard.js';
import { readJob } from './job.js';
import { classify, forbidsAi, plainStatement } from './match.js';
import { decline, isCallingCode, levelOf, pick, pickDegree, pickSimilar, real } from './options.js';
import { adders, agreement, applyButton, botCheck, cards, emailSignIn, entryButton, expandButton, nextButton, pageErrors, pageKind, pageText, progress, saveButton } from './steps.js';
import { current, editing, entryForm, optionsOf, scan, uploaded } from './scan.js';
import { bare, formatDate, overlap, plain } from './text.js';
import { fill, like, readOptions } from './widgets.js';

const CHOICE = ['select', 'combobox', 'radio', 'checkboxes', 'buttons'];
const MAX_VISITS = 3;
const OPTIONAL_EXTRA = /^(additional (information|comments?)|comments?|anything else|message|notes?|other)\b/i;
const MAX_BLOCKS = 6;
const PRIVATE = /\bssn\b|social security|birth|passport|licen[cs]e|bank|routing number|\bpin\b/i;
const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };

/** Boxes where a list only makes suggestions, so what is typed counts as well. */
const FREE = /^(address\.line1|education(\[\])?\.school|experience\[\]\.(company|title))$/;
const SPARE = /\.(major|minor|city|state|country|location)$/;
const LISTED = /^(education|experience|address)\b.*\.(school|major|minor|company|city|state|country|location)$/;
const NO_THEN_NA = /\bif (no|not|none)\b.{0,40}\bn\/?a\b/;   // "If yes, please give your employee ID. If no, enter N/A"
const POSTING = 400;   // characters. Less than that is not a posting a letter could be about
const clip = text => (text.length > 60 ? `${text.slice(0, 57).trimEnd()}…` : text);

/** Thrown out of whatever is going on when the user presses Stop. */
class Stopped extends Error {}

const ours = new WeakMap();   // field -> what an earlier run on this page put there

/** Workday empties the month as long as the year is missing, so a date starts with its year. */
function yearFirst(fields) {
  const part = field => /dateSection(Month|Day|Year)/.exec(field.element.getAttribute('data-automation-id') ?? '')?.[1];
  for (let start = 0; start < fields.length; start++) {
    let end = start;
    while (/^(Month|Day)$/.test(part(fields[end] ?? fields[start]) ?? '') && end < fields.length) end++;
    if (end > start && end < fields.length && part(fields[end]) === 'Year') fields.splice(start, 0, ...fields.splice(end, 1));
    start = Math.max(start, end);
  }
}

export class Engine {
  /**
   * call(method, params) asks the helper; report(patch) shows progress. saved: what an earlier page of this run left behind.
   * late: this script came to the page only now, so it can't know what the user has typed before.
   */
  constructor({ call, report, saved, late = false }) {
    Object.assign(this, { report, late, job: saved.job, phase: saved.phase, items: new Map((saved.items ?? []).map(item => [item.id, item])) });
    // An answer that Claude was still writing when the user pressed Stop must not end up in the form
    this.call = async (...request) => { const reply = await call(...request); this.go(); return reply; };
    this.moved = !!saved.moved;
    this.tries = saved.tries ?? {};   // sign-ins and sign-ups of this run
    this.touched = touched;
    this.mine = new Set();     // the ids of fields the user changed: some pages draw their fields anew all the time
    this.demanded = new Set();  // what was left out as optional, until the site asked for it after all
    this.stateless = new Set(); // countries a form has no states for
    this.entered = new Set();  // jobs and schools that are done, on pages that take them one by one
    this.waiting = false;      // for the user to answer something on this page
    this.lists = new Map();
    this.stopped = false;
    this.nudge = false;
    this.visits = new Map();   // how often Preflight has led itself to each page
  }

  // --- Life cycle -------------------------------------------------------------------------------------------------------------------

  async start() {
    const unwatch = watch({
      onSubmit: () => {
        this.phase = 'submitting';
        this.report({ phase: 'submitting', message: 'You pressed Submit. Waiting for the site to confirm.', leaving: true });
        if (this.login?.password) this.call('account.sent').catch(() => {});   // the form made an account as well
      },
      onBlocked: () => this.say('needs_you', 'The page tried to submit by itself and Preflight stopped it. Press the button yourself if you want that.'),
      onTouch: event => this.touch(event),
      signingIn: () => ['signin', 'signup'].includes(pageKind(scan())),
    });
    try {
      this.profile = await this.call('profile.get');
      this.settings = this.profile.settings;
      if (this.moved) this.respectEdits(); else if (!this.items.size && this.late) this.respectExisting();
      let seen = null;
      while (!this.stopped) {
        await settled();
        if (this.stopped) break;
        if (seen === null || this.nudge) await this.expand();
        const fields = scan();
        const now = this.signature(fields);
        if (now === seen && !this.nudge) { this.lookAgain(); if (!this.nudge) await sleep(500); continue; }
        // A page that brings Preflight back to where it was would keep it busy for ever, and jump around while the user reads
        const visits = this.nudge ? (this.visits.get(now) ?? 0) + 1 : 0;
        if (visits) this.visits.set(now, visits);
        if (visits > MAX_VISITS) {
          this.nudge = false;
          seen = now;
          this.say('needs_you', 'I am getting nowhere on this page. Do the next step yourself, and Preflight goes on after that.', { problem: 'stuck' });
          continue;
        }
        this.nudge = this.waiting = false;
        try { await this.step(fields); } catch (error) {
          if (this.stopped || error instanceof Stopped) break;
          this.say('needs_you', error instanceof Refused ? error.message : `Something went wrong here: ${error.message}`, { problem: error.code ?? 'error' });
        }
        seen = this.signature(scan());
      }
    } catch (error) { if (!(error instanceof Stopped)) throw error; } finally { unwatch(); }
  }

  stop() { this.stopped = true; }

  /** Open the closed parts of a form, which hide its questions. */
  async expand() {
    const button = expandButton();
    if (!button) return;
    press(button);
    await until(() => !expandButton(), 2000);
    await settled();
  }

  /**
   * This field as it is on the page now, or null. An answer or an upload can make a page draw itself anew, with its parts
   * closed again. The old elements still take a text, but nobody would ever see it.
   */
  async fresh(field) {
    if (field.element.isConnected) return field;
    this.redrawn = true;
    const id = this.id(field);
    if (!this.find(id)) await this.expand();
    const now = this.find(id);
    return now && { ...now, options: now.options ?? field.options, searchable: field.searchable };
  }

  /** Called before anything on the page is changed. */
  go() { if (this.stopped) throw new Stopped(); }

  /** Has the user answered on the page what was left to them? Then go on, without a press of Continue. */
  lookAgain() {
    if (!this.waiting || !this.changed || Date.now() - this.changed < 1200 || document.activeElement?.matches('input:not([type="checkbox"], [type="radio"], [type="file"]), textarea, [contenteditable="true"]')) return;
    this.changed = 0;
    for (const field of scan()) this.check(field);
    this.refresh();
  }

  /** Look at the page again although nothing changed: the user pressed Continue. */
  continue() {
    this.nudge = true;
    this.visits.clear();
    this.tries = { again: true, newHere: !!this.tries.asked, sent: this.tries.sent };
    this.report({ tries: this.tries, leaving: true });   // the next page has to know it too
  }

  say(phase, message, more = {}) {
    if (this.phase === 'submitting' && !['done', 'submitting'].includes(phase)) return;
    this.phase = phase;
    this.report({ phase, message, step: progress(), botCheck: botCheck(), items: [...this.items.values()], job: this.job, problem: null, opening: false, leaving: false, ...more });
  }

  signature(fields) {
    const kind = pageKind(fields), opener = kind === 'job' ? applyButton() : null;   // after Apply may come Apply without an account
    // The user may open and close the form for one more job without Preflight starting over, unless it waits for just that
    const own = fields.filter(field => !field.section?.form), waits = this.unsaved && entryForm() ? 'open' : '';
    return [location.pathname, this.stepName(), kind, opener ? buttonText(opener) : '', waits, ...own.map(field => field.key), this.tries.handed ? complaints() : ''].join('\n');   // the answer to a button the user pressed for us
  }

  stepName() {
    const step = progress();
    return step ? step.name || String(step.index) : location.pathname;
  }

  id(field) { return `${this.stepName()}|${field.key}`; }

  /** Remember what the user changed, so it is never overwritten. */
  touch(event) {
    const target = event.composedPath()[0];
    if (!(target instanceof Element) || event.type === 'keydown') return;
    this.changed = Date.now();
    const field = scan().find(({ elements, wrapper }) => elements.some(element => element === target || inside(target, element)) || (event.type === 'click' && inside(target, wrapper)));
    const own = field ?? (event.type === 'click' ? this.lastOpened : null);
    if (event.type === 'click' && field?.kind === 'combobox') { this.lastOpened = field; return; }
    if (own && (event.type !== 'click' || own.kind !== 'text')) {
      own.elements.forEach(element => this.touched.add(element));
      if (!own.section?.form) this.mine.add(this.id(own));   // the form for one job is the same for the next
    }
  }

  /**
   * Text that is in the form before the run starts was typed by the user, or is a draft of theirs. On most company sites
   * this script is loaded only at the start, so it can't have seen the typing. Something like "+1" doesn't count.
   */
  respectExisting() {
    for (const field of scan()) {
      const now = ['text', 'textarea'].includes(field.kind) ? current(field) : '';
      if (/\p{L}{2}|\d{4}/u.test(now) && ours.get(field.element) !== now) this.touched.add(field.element);
    }
  }

  /** After an update of Preflight its script is new on a page it has filled in before. What differs from its notes was changed by the user. */
  respectEdits() {
    for (const field of scan()) {
      const item = this.items.get(this.id(field)), now = current(field);
      if (item?.status === 'filled' ? plain(item.value) !== plain(now) : now) this.mine.add(this.id(field));
    }
  }

  isTouched(field) { return field.elements.some(element => this.touched.has(element)) || this.mine.has(this.id(field)); }

  // --- One page ----------------------------------------------------------------------------------------------------------------------------

  async step(fields) {
    const kind = pageKind(fields);
    if (kind === 'done') {
      const state = this.phase === 'submitting' || this.tries.sent ? 'submitted' : null;
      const record = state ? await this.call('application.record', { job: this.brief(), state, answers: this.log() }) : null;
      this.say('done', state ? 'Submitted and written to your log.' : 'This page says the application is complete.', { row: record?.row });
      this.stop();
      return;
    }
    if (this.phase === 'submitting') {   // the site sent us back to the form, or it is still there for a moment
      this.phase = 'ready';
      this.tries = { ...this.tries, sent: true };
      this.report({ tries: this.tries });
    }
    if (kind === 'blocked') return this.say('needs_you', 'This site wants to check that you are human. Do that, and Preflight goes on after it.');
    if (kind === 'verify') return this.say('needs_you', 'The site sent you an email or a code. Confirm it, and Preflight goes on after that.');
    if (kind === 'security') return this.say('needs_you', 'Choose the security questions of your account and their answers yourself, and remember them. Preflight goes on after that.');
    if (kind === 'agreement') {
      const accept = agreement(), times = (this.tries.agreed ?? 0) + 1;
      // A statement that also certifies something is a signature
      if (!this.settings.accept_terms || times > 2 || !plainStatement(textOf(accept.form ?? document.body))) return this.say('needs_you', `Read the statement on this page and press ${buttonText(accept)} if you agree. Preflight goes on after that.`);
      this.tries = { ...this.tries, agreed: times };
      this.report({ tries: this.tries, leaving: true });
      pressNext(accept);
      await until(() => !accept.isConnected, 10_000, 200);
      this.nudge = true;
      return;
    }
    if (kind === 'choice') {
      const before = this.signature(fields);
      this.say('working', 'Signing in');
      pressNext(emailSignIn());
      this.nudge = !!await until(() => this.signature(scan()) !== before, 8000, 150);
      if (!this.nudge) this.say('needs_you', 'Choose how to sign in, and Preflight goes on after that.');
      return;
    }
    if (kind === 'signin' || kind === 'signup') {
      this.say('working', kind === 'signin' ? 'Signing in' : 'Creating an account');
      const result = await (kind === 'signin' ? signIn : signUp)(this, scan);
      if (result) this.say('needs_you', result.ask); else this.nudge = true;
      return;
    }
    // Some sites draw their frame first and the form a second later
    if (kind === 'other' && await until(() => pageKind(scan()) !== 'other', 5000, 150)) { this.nudge = true; return; }
    const before = this.signature(fields);
    this.job = await readJob(this.job);
    if (['job', 'form'].includes(kind) && await this.lookFirst()) return;
    if (this.signature(scan()) !== before && (this.moved = (this.moved ?? 0) + 1) < 10) { this.nudge = true; return; }   // the page went on in the meantime
    if (kind === 'job') return this.openForm();
    if (kind === 'other') return this.say('needs_you', 'I see no application form here. Open it, and Preflight starts by itself.');
    const joining = fields.some(field => field.kind === 'password');   // the account is made with this very form
    if (joining && this.settings.create_accounts) await acceptStatement(this);
    if (joining && this.tries.signUp && EXISTS.test(complaints())) return this.say('needs_you', `You already have an account here with ${this.profile.contact?.email}. Sign in, and Preflight goes on after that.`);
    if (!joining && (this.tries.signIn || this.tries.signUp)) { await this.call('account.confirm').catch(() => {}); this.tries = { again: this.tries.again }; this.report({ tries: this.tries }); }
    await this.fillPage();
    this.go();
    if (!this.unsaved) await this.advance();
  }

  /** Before anything is filled in: did the user apply to this already, and does the posting rule them out? True to wait. */
  async lookFirst() {
    if (this.before) return false;
    this.before = await this.call('application.before', { job: this.brief() });
    const { same, company } = this.before;
    this.report({ notices: notices(this.job.text, this.profile), before: company.slice(0, 5) });
    if (!same || this.tries.again) return false;
    this.before = null;
    this.say('needs_you', `You already applied to this job${same.applied ? ` on ${same.applied}` : ''}. Press Continue to fill it in anyway.`, { open: [] });
    return true;
  }

  async openForm() {
    const button = applyButton();
    if (!button) return this.say('needs_you', 'I could not find the Apply button. Press it, and Preflight goes on.', { opening: true });
    // A site that can't open its form may lead back here again and again
    const presses = (this.tries.opened?.[location.href] ?? 0) + 1;
    if (presses > 2) return this.say('needs_you', `${buttonText(button)} led back to this page. Press it yourself, and Preflight goes on.`, { opening: true });
    this.tries = { ...this.tries, opened: { ...this.tries.opened, [location.href]: presses } };
    this.say('working', 'Opening the application', { opening: true, leaving: true, tries: this.tries });
    const before = this.signature(scan());
    press(button, { opensForm: true });
    await until(() => this.signature(scan()) !== before, 8000, 150);
    this.nudge = this.signature(scan()) !== before;
    if (!this.nudge) this.say('needs_you', `I pressed ${buttonText(button)}, but no form opened. Press it yourself, and Preflight goes on, also in a new tab.`, { opening: true });
  }

  brief() { const { text, ...rest } = this.job; return rest; }

  /** What was answered, to read again before an interview. Voluntary and personal questions are not kept. */
  log() {
    return [...this.items.values()]
      .filter(({ status, kind, value }) => ['filled', 'yours', 'kept'].includes(status) && value && !['password', 'file'].includes(kind))
      .filter(item => !/^(eeo|consent)\b/.test(classify(item) ?? '') && !PRIVATE.test(item.label))
      .map(({ label, value, source }) => ({ question: label, answer: value, source: source ?? 'you' }));
  }

  // --- Filling -------------------------------------------------------------------------------------------------------------------------------

  async fillPage() {
    this.say('working', 'Filling in the form');
    if (!this.recorded) {
      this.recorded = true;
      await this.call('application.record', { job: this.brief(), state: 'started' });
    }
    // The résumé goes first: many sites read it and write what they found into the form, or draw the form anew
    const handled = new Set(), papers = scan().filter(field => field.kind === 'file' && !field.section?.form && classify(field) !== 'docs.cover_letter');
    if (papers.length) {
      await this.fillFields(papers, handled);
      await settled();
      await this.expand();
    }
    this.redrawn = this.anew = false;
    await this.addBlocks();
    // Text that was put in again can bring back a list that depends on it
    const unseen = () => scan().filter(field => !field.section?.form && !handled.has(this.id(field)));
    for (let round = 0; round < 3 && !this.stopped && (!round || unseen().length); round++) {
      await this.fillNew(handled);
      if (!round) await this.fillEntries();
      await this.refill();
    }
    for (const field of unseen()) if (field.required && !current(field)) this.note(field, 'ask', { note: 'This question came up at the very end. Please answer it.' });
    for (const field of scan()) this.check(field);
    this.report({ items: [...this.items.values()] });
  }

  /** Answers can reveal more questions, so read the page again until nothing new shows up. */
  async fillNew(handled) {
    for (let pass = 0; pass < 8 && !this.stopped; pass++) {
      if (pass) await this.restore();
      const onPage = scan().filter(field => !field.section?.form), todo = onPage.filter(field => !handled.has(this.id(field)));
      this.wholeAddress = !onPage.some(field => ['address.city', 'address.postal'].includes(classify(field)));
      if (!todo.length) break;
      yearFirst(todo);
      this.order = Object.fromEntries(['experience', 'education'].map(kind => [kind, this.arrange(kind, onPage)]));
      await this.fillFields(todo, handled);
      await settled();
    }
  }

  // --- Jobs and schools that a page takes one by one -------------------------------------------------------------------------------------------

  /** Oracle shows each job and school as a card and has one form for all of them. A card from an import is completed, not doubled. */
  async fillEntries() {
    this.unsaved = null;
    const kinds = ['experience', 'education'].filter(entryButton);
    if (!kinds.length || entryForm()) return;   // an open form is the user's: they are at it
    this.early ??= new Set(kinds.flatMap(kind => cards(kind).map(card => card.id)));
    for (const kind of kinds) {
      const entries = (this.profile[kind] ?? []).slice(0, MAX_BLOCKS), used = new Set();
      for (const [at, entry] of entries.entries()) {
        this.go();
        const card = cards(kind).filter(card => !used.has(card.id)).map(card => [this.same(kind, entry, card), card]).filter(([like]) => like > 0).sort((a, b) => b[0] - a[0])[0]?.[1];
        if (card) used.add(card.id);
        if (this.entered.has(`${kind}${at}`)) continue;
        // What was there before the run may be the user's own work, so only what is missing in it is added
        const early = !!card && this.early.has(card.id);
        this.entered.add(`${kind}${at}`);   // also if it fails: one the user cancels is not started over
        const before = new Set(cards(kind).map(card => card.id));
        if (!await this.fillEntry(kind, at, entry, card, early)) return;
        // The card this made is taken, so that a second job with the same title gets one of its own
        await until(() => cards(kind).some(card => !before.has(card.id)), card ? 300 : 2000);
        for (const { id } of cards(kind)) if (!before.has(id)) used.add(id);
      }
    }
  }

  /** How well a card fits an entry of the profile: 0 if it is about something else. */
  same(kind, entry, card) {
    const name = entry.company ?? entry.school, title = entry.title ?? entry.degree;
    const names = card.name && (overlap(card.name, name) >= 0.6 || [[card.name, name], [name, card.name]].some(([a, b]) => ` ${bare(a)} `.includes(` ${bare(b)} `)));
    if (card.name && !names) return 0;
    const dates = card.text.match(/\b[A-Z][a-z]+ (19|20)\d\d\b/g);
    const own = [entry.start, kind === 'education' && entry.end].filter(Boolean).map(day => formatDate(day, ''));   // a school may be there without its start
    if (!card.name && dates && entry.start && !own.includes(dates[0])) return 0;   // same title, another job
    const titles = overlap(card.title, title) >= 0.6 || (kind === 'education' && !!levelOf(title) && levelOf(card.title) === levelOf(title));
    return (names ? 2 : 0) + (titles ? 1 : 0) + ((names || titles) && entry.start && card.text.includes(formatDate(entry.start, '')) ? 0.5 : 0);
  }

  /** Some forms ask for the state only after the country's list has come from the server. True if that question is there now. */
  async stateComes(kind) {
    const about = key => scan().find(field => field.section?.form && classify(field)?.endsWith(key));
    const country = about('.country'), id = country && `${kind} ${current(country)}`;
    if (!country || this.items.get(this.id(country))?.status !== 'filled' || about('.state') || this.stateless.has(id)) return false;
    if (await until(() => about('.state'), 3000, 150)) return true;
    this.stateless.add(id);   // so the next entry in the same country need not wait
    return false;
  }

  /** Questions that looked optional and were left out, but that the site now complains about. */
  owed() {
    const errors = pageErrors().map(plain), named = ({ label }) => errors.some(error => (/required|must have|missing/.test(error) || / /.test(bare(label))) && ` ${bare(error)} `.includes(` ${bare(label)} `));
    return scan().filter(field => this.items.get(this.id(field))?.note === LEFT_OUT && !this.demanded.has(this.id(field)) && (field.error || named(field)));
  }

  /** Answer them after all. The month and the year of a date belong together, even if only one of them is marked. */
  demand() {
    const owed = this.owed();
    for (const field of owed.length ? scan() : []) if (this.items.get(this.id(field))?.note === LEFT_OUT && owed.some(({ section }) => section?.index === field.section?.index)) this.demanded.add(this.id(field));
    return owed.length > 0;
  }

  /** Open the form for one job or school, fill it in and save it. False if it is left open for the user. */
  async fillEntry(kind, at, entry, card, early) {
    const name = entry.company ?? entry.school;
    editing.entry = at;
    this.say('working', `Adding ${name}`);
    if (card) {
      // The pencil shows up when the mouse is over the card
      card.element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const pencil = await until(() => card.element.querySelector('[class*="edit-icon"]'), 1500);
      if (pencil) press(pencil);
    } else press(entryButton(kind));
    if (!await until(() => scan().some(field => field.section?.form), 5000, 100)) {
      this.unsaved = name;
      this.say('needs_you', `I could not open the form for ${name}. Add it on the page yourself, then press Continue.`, { open: [] });
      return false;
    }
    await settled();
    const handled = new Set();
    for (let pass = 0; pass < 6; pass++) {
      this.go();
      const todo = scan().filter(field => field.section?.form && !handled.has(this.id(field)));
      if (!todo.length) { if (await this.stateComes(kind)) continue; break; }
      this.order = { ...this.order, [kind]: this.profile[kind].map((item, index) => index) };
      for (const field of early ? todo.filter(field => current(field) && !/\.(company|school)$/.test(classify(field) ?? '')) : []) { handled.add(this.id(field)); this.note(field, 'kept', { value: current(field) }); }
      await this.fillFields(todo.filter(field => !handled.has(this.id(field))), handled);
      await settled();
    }
    this.go();
    const missing = scan().filter(field => field.section?.form && ['ask', 'failed'].includes(this.items.get(this.id(field))?.status) && (field.required || this.items.get(this.id(field)).status === 'failed'));
    if (missing.length) return this.leave(name, `"${missing[0].label}" is missing`, missing);
    const button = saveButton();
    if (!button) return this.leave(name, 'I found no button that saves it');
    pressNext(button);
    await until(() => !entryForm() || this.owed().length, 15_000, 100);
    if (entryForm() && this.demand()) {
      await this.fillFields(scan().filter(field => field.section?.form && this.demanded.has(this.id(field))), handled);
      await settled();
      pressNext(saveButton() ?? button);
      await until(() => !entryForm(), 15_000, 100);
    }
    if (!entryForm()) { await settled(); return true; }
    const refused = scan().filter(field => field.section?.form && field.error);
    return this.leave(name, refused.length ? `the site says "${refused[0].error}"` : 'the site did not save it', refused);
  }

  /** The user has to finish this entry. Preflight goes on once the form is closed. */
  leave(name, why, fields = []) {
    this.unsaved = name;
    for (const field of fields) if (this.items.get(this.id(field))?.status === 'filled') this.note(field, 'failed', { note: field.error, value: current(field) });
    this.say('needs_you', `${name} is not saved yet: ${why}. Finish that entry on the page and save or cancel it, and Preflight goes on.`, { open: fields.map(field => this.id(field)) });
    return false;
  }

  /** After the page has drawn its form anew: open the closed parts, and bring back the jobs and schools it forgot. */
  async restore() {
    await this.expand();
    if (!this.redrawn) return;
    this.redrawn = false;
    this.anew = true;
    await this.addBlocks();
  }

  /** Some pages empty a field when a later one changes. Put the same answers in again, twice at most. */
  async refill() {
    for (let round = 0; round < 2 && !this.stopped; round++) {
      await this.restore();
      const lost = scan().filter(field => {
        const item = this.items.get(this.id(field)), now = current(field);
        if (item?.status !== 'filled' || !item.value || field.kind === 'file' || this.isTouched(field)) return false;
        // A form that was drawn anew may show what the site knew before
        return field.kind === 'checkbox' ? this.anew && !now && item.value === 'checked' : !now || (this.anew && plain(now) !== plain(item.value));
      });
      if (!lost.length) return;
      for (const field of lost) {
        const { value, source, problems, note } = this.items.get(this.id(field));
        // The list may be a different one by now and say MD for Maryland, so an answer from the profile is looked up again
        const again = source === 'profile' ? await this.decide(field) : null;
        if (!again?.result && field.kind === 'combobox') await this.loadOptions(field);
        const result = again?.result ?? this.fromText(field, value);
        if (result) await this.apply(field, { result, source, problems, note });
      }
      await settled();
    }
  }

  /** Which entry of the profile each block on the page is for. */
  arrange(kind, fields) {
    const blocks = [];
    for (const field of fields.filter(field => field.section?.kind === kind)) {
      const block = blocks[field.section.index] ??= {}, key = classify(field)?.split('.')[1];
      if (['company', 'school'].includes(key)) block.name = current(field);
      if (['title', 'degree'].includes(key)) block.title = current(field);
    }
    return assign(this.profile[kind] ?? [], Array.from(blocks, block => block ?? {}));
  }

  async addBlocks() {
    for (const { kind } of adders()) {
      const wanted = Math.min(this.profile[kind]?.length ?? 0, MAX_BLOCKS);
      const count = () => new Set(scan().filter(field => field.section?.kind === kind).map(field => field.section.index)).size;
      for (let have = count(); have < wanted; have++) {
        const add = adders().find(item => item.kind === kind);
        if (!add) break;
        press(add.button);
        if (!await until(() => count() > have, 4000, 100)) break;
      }
    }
  }

  async fillFields(fields, handled) {
    const questions = fields.map(field => ({ id: this.id(field), question: field.label, options: field.options ?? [] })).filter(item => item.question);
    const saved = questions.length ? await this.call('answers.find', { questions, company: this.job.company }) : {};
    const open = [], letters = [];
    for (let field of fields) {
      if (this.stopped) return;
      const id = this.id(field);
      field = await this.fresh(field);
      if (!field) continue;   // comes back in the next pass if it is still on the page
      handled.add(id);
      const existing = this.items.get(id);
      if (this.isTouched(field)) { this.note(field, 'yours', { value: current(field) }); continue; }
      if (existing?.value && existing.status === 'filled' && plain(current(field)) === plain(existing.value)) continue;   // done on an earlier visit
      if (saved[id]?.score !== 1 && this.settledAlready(field)) { this.note(field, 'filled', { source: 'profile', value: current(field) }); continue; }
      // Taleo gets the list of states only once the country is chosen
      if (field.kind === 'select' && !field.part) {
        const listed = () => real(optionsOf(field.element));
        if (listed().length || await until(() => listed().length, 2500)) field = this.find(id) ?? field;
      }
      const decision = await this.decide(field, saved[id]);
      if (decision === 'open') open.push(field);
      else if (decision === 'letter') letters.push(field);
      else {
        await this.apply(field, decision);
        // A suggested address brings its town, state and postal code along a moment later
        if (field.kind === 'combobox' && classify(field) === 'address.line1' && this.items.get(id)?.status === 'filled') await until(() => scan().some(other => classify(other) === 'address.city' && current(other)), 3000, 150);
      }
    }
    if (open.length || letters.length) {
      this.say('writing', [open.length && `Claude is answering ${open.length === 1 ? 'one question' : `${open.length} questions`}`, letters.length && 'Claude is writing the cover letter'].filter(Boolean).join('. '));
      await Promise.all([open.length && this.askClaude(open), letters.length && this.writeLetter(letters)]);
      this.say('working', 'Filling in the form');
    }
  }

  context() { return { profile: this.profile, job: this.job, today: today(), before: this.before, wholeAddress: this.wholeAddress, order: this.order }; }

  /** Does a dropdown already show what the profile says, if in other words? "MD" is Maryland and "+1" the United States. */
  settledAlready(field) {
    const now = current(field), context = this.context();
    if (field.kind !== 'combobox' || !now || field.section) return false;
    if (classify(field) === 'contact.phone_country' && isCallingCode(now, this.profile.contact?.phone_country)) return true;
    return answer({ ...field, options: [now] }, context)?.choice === now || bare(answer({ ...field, kind: 'text', options: undefined }, context)?.value) === bare(now);
  }

  /** What to put into a field: {result, source}, 'open' for Claude, or 'letter'. */
  async decide(field, saved) {
    if (this.demanded.has(this.id(field))) field.required = true;
    const context = this.context();
    if (field.kind === 'password') {
      this.login ??= await loginFor(this);
      return { result: this.login.ask ? this.login : { value: this.login.password } };
    }
    // The user's own earlier answer to exactly this question beats everything
    if (field.kind === 'combobox') await this.loadOptions(field);
    if (saved?.score === 1) { const result = this.fromText(field, saved.answer); if (result) return { result, source: 'saved' }; }
    let result = field.searchable ? answer({ ...field, kind: 'text', options: undefined }, context) : answer(field, context);
    if (field.searchable && result?.value) result = { ...result, choose: options => answer({ ...field, options }, context)?.choice ?? like(result.value)(options) };
    if (field.searchable && result?.skip && field.required) result = null;
    // Workday draws only the first lines of a long list. The rest has to be searched for
    if (field.options?.length && !result?.choice && LISTED.test(classify(field) ?? '') && workdayPrompt(field.element)) {
      const typed = answer({ ...field, kind: 'text', options: undefined }, context);
      if (typed?.value) result = { ...typed, ...(/major$/.test(classify(field)) && { search: [typed.value, typed.value.split(' ')[0]] }), choose: options => answer({ ...field, options }, context)?.choice ?? like(typed.value)(options) };
    }
    if (field.kind === 'combobox' && field.element.nodeName === 'INPUT' && FREE.test(classify(field) ?? '')) {
      const typed = answer({ ...field, kind: 'text', options: undefined }, context);
      if (typed?.value) result = { ...typed, ...result, value: result?.value ?? typed.value, free: typed.value };
    }
    if (result?.letter || result?.file === 'cover_letter') {
      if (!this.settings.write_letters && !field.required) return { result: { skip: 'Cover letters are turned off' } };
      return 'letter';
    }
    if (result?.file === 'resume' && !field.required && /\b(import|autofill|auto-fill|prefill|parse)\b/i.test(field.label) && scan().some(other => other.kind === 'file' && other.key !== field.key && answer(other, context)?.file === 'resume')) {
      return { result: { skip: 'Not needed: Preflight fills in the form itself' } };
    }
    if (result) return { result, source: 'profile' };
    if (NO_THEN_NA.test(plain(field.label)) && ['text', 'textarea'].includes(field.kind)) {
      const list = scan(), before = list[list.findIndex(({ key }) => key === field.key) - 1];
      if (before && /^no\b/i.test(current(before))) return { result: { value: 'N/A' }, source: 'profile' };
    }
    if (saved) { const similar = this.fromText(field, saved.answer); if (similar) return { result: similar, source: 'saved', note: `From your answer to "${saved.question}"` }; }
    // Who the supervisor was or why a job ended: only the user knows
    if (field.section) return { result: field.required ? { ask: 'Your profile says nothing about this.' } : { skip: 'Not in your profile' } };
    if (current(field)) return { result: { skip: 'The page had already filled this in' } };
    if (field.kind === 'file') return { result: field.required ? { ask: 'I have no document for this.' } : { skip: 'Optional' } };
    if (field.kind === 'checkbox') return { result: field.required ? { ask: 'Please read this and tick it yourself.' } : { skip: 'Optional' } };
    if (!mayAskClaude(field)) return { result: field.required ? { ask: 'Preflight never guesses this one.' } : { skip: 'Optional' } };
    if (!field.required && (OPTIONAL_EXTRA.test(field.label) || !field.label)) return { result: { skip: 'Optional' } };
    return 'open';
  }

  async loadOptions(field) {
    const id = this.id(field);
    const { options, searchable } = this.lists.get(id) ?? await readOptions(field);
    if (options.length || searchable) this.lists.set(id, { options, searchable });
    if (searchable) field.searchable = true; else field.options = options;
  }

  /** Turn a saved or typed text into something fill() accepts, or null if the field has no such option. */
  fromText(field, text) {
    if (field.kind === 'checkbox') return { checked: /^(yes|true|checked|on)$/i.test(text) };
    if (field.kind === 'file') return null;
    if (!CHOICE.includes(field.kind)) return { value: text };
    if (field.kind === 'checkboxes') {
      const wanted = String(text).split(/\n|;\s*|, (?=[A-Z])/).map(part => pick(field.options, part)).filter(Boolean);
      return wanted.length ? { choices: wanted } : null;
    }
    const choice = field.options && this.fit(field, text, field.options);
    if (choice) return { choice };
    // Not among the lines that are drawn, or only to be found by typing
    return field.kind === 'combobox' && (!field.options || workdayPrompt(field.element)) ? { value: text, choose: options => this.fit(field, text, options) ?? like(text)(options) } : null;
  }

  /** The option that says it. Every site has its own words for a degree: "Bachelors" is "BS" here and "Bachelor of Science (B.S.)" there. */
  fit(field, text, options) {
    const same = options.find(option => bare(option) === bare(text));
    if (same) return same;
    if (/^education\b/.test(classify(field) ?? '') && levelOf(text)) {
      const own = answer({ ...field, options }, this.context())?.choice;
      const found = own && levelOf(own) === levelOf(text) ? own : pickDegree(options, text);
      if (found) return found;
    }
    return pick(options, text) ?? pickSimilar(real(options), text, 0.8);
  }

  /** Carry out a decision and write down how it went. */
  async apply(field, { result, source, note, ...more }) {
    this.go();
    field = await this.fresh(field);
    if (!field) return;
    if (result.ask) return this.note(field, 'ask', { note: result.ask, value: current(field) });
    if (result.skip) return this.note(field, current(field) ? 'kept' : 'skipped', { note: result.skip, value: current(field) });
    const shown = result.file ?? result.choice ?? result.choices?.join(', ') ?? result.value ?? (result.checked ? 'checked' : 'not ticked');
    try {
      const now = current(field);
      if (!result.file && now && plain(now) === plain(shown)) return this.note(field, 'filled', { source, note, value: now, ...more });
      if (result.file) {
        const file = typeof result.file === 'string' ? await this.document({ document: result.file }) : result.file, there = uploaded(field.element);
        // A second upload would not replace the first one but send both
        if (typeof result.file === 'string' && there.includes(file.name)) return this.note(field, 'filled', { source, note, value: now, ...more });
        // iCIMS and Taleo read the page again after an upload, and may write the name of the file differently
        if (typeof result.file === 'string' && (there.length || pageText().includes(file.name)) && this.tries.files?.[field.key] === file.name) return this.note(field, 'filled', { source, note, value: now, ...more });
        this.tries = { ...this.tries, files: { ...this.tries.files, [field.key]: file.name } };
        this.report({ tries: this.tries, leaving: true });
        if (there.length && field.element.nodeName === 'INPUT') note = `Also attached from before: ${there.join(', ')}. Remove it if it should not be sent.`;
        await fill(field, { file });
        this.redrawn ||= !field.element.isConnected;
      }
      else if (result.checked !== undefined) await fill(field, { checked: result.checked });
      else if (field.kind === 'combobox' && result.choices) await fill(field, { choices: result.choices });
      else if (field.kind === 'combobox') {
        const wanted = result.choice ?? result.value;
        await fill(field, { free: result.free, choose: result.choose ?? like(wanted), search: [...new Set([result.search, wanted].flat().concat(String(wanted).split(/[,(]/)[0].trim()).filter(Boolean))] });
      } else if (result.choice || result.choices) await fill(field, field.options || field.kind !== 'text' ? { choices: result.choices ?? [result.choice] } : { text: shown });
      else await fill(field, { text: result.value });
      ours.set(field.element, current(field));
      this.note(field, 'filled', { source, note, value: result.file?.name ?? (current(field) || shown), ...more });
    } catch (error) {
      if (error.name !== 'Error' || error instanceof Refused || error instanceof Stopped) throw error;
      const own = (field.kind === 'combobox' && decline(field.options ?? [])) || (field.section && SPARE.test(classify(field) ?? ''));   // a job without its town is still worth saving
      this.note(field, field.required || !own ? 'failed' : 'skipped', { source, note: error.message, value: current(field), wanted: result.file || field.kind === 'password' ? undefined : shown, ...more });
    }
  }

  note(field, status, more = {}) {
    const { label, kind, options, required, maxLength } = field;
    const item = { id: this.id(field), key: field.key, step: this.stepName(), label: label || 'Unnamed field', kind, options: options?.slice(0, 80), required, maxLength, status, ...more };
    if (field.kind === 'password') delete item.value;
    this.items.set(item.id, item);
    this.report({ items: [...this.items.values()] });
  }

  /** After filling: is the field really answered, and does the page complain about it? */
  check(field) {
    const item = this.items.get(this.id(field));
    if (!item) return;
    const now = current(field);
    if (field.error && field.required) Object.assign(item, { status: 'failed', note: field.error, value: now });
    else if (this.isTouched(field) && now) Object.assign(item, { status: 'yours', value: now });
    else if (['ask', 'failed'].includes(item.status) && now && !this.isTouched(field) && item.status === 'failed') item.value = now;
    else if (item.status === 'filled' && !now && !['file', 'checkbox'].includes(field.kind)) Object.assign(item, { status: 'failed', note: 'The page cleared this field again.' });
  }

  // --- Documents ---------------------------------------------------------------------------------------------------------------------------------

  async document(what) {
    const parts = [];
    let piece = { next: 0 };
    while (piece.next !== null) {
      piece = await this.call('file.read', { ...what, offset: piece.next });
      parts.push(Uint8Array.from(atob(piece.data), letter => letter.charCodeAt(0)));
    }
    return new File(parts, piece.name, { type: piece.type });
  }

  async writeLetter(fields, instruction = '', replace = null) {
    const refused = this.aiProblem();
    if (refused) return fields.forEach(field => this.note(field, field.required ? 'ask' : 'skipped', { note: refused }));
    if ((this.job.text?.length ?? 0) < POSTING) return fields.forEach(field => this.note(field, field.required ? 'ask' : 'skipped', { note: 'I could not read the posting, so a letter would not be about this job.' }));
    try {
      const letter = await this.call('letter.write', { job: this.job, instruction, replace });
      this.report({ letter });
      for (const field of fields) {
        const result = field.kind === 'file' ? { file: await this.document({ letter: letter.path }) } : { value: letter.text.replace(/^#.*\n+/, '') };
        await this.apply(field, { result, source: 'claude', problems: letter.problems });
      }
    } catch (error) { this.claudeFailed(error, fields); }
  }

  // --- Claude ----------------------------------------------------------------------------------------------------------------------------------------

  aiProblem() {
    this.noAi ||= forbidsAi(pageText()) || forbidsAi(this.job.text);
    return this.noAi ? 'This employer asks for answers written without AI, so this one is yours.' : null;
  }

  claudeFailed(error, fields) {
    if (error instanceof Stopped) throw error;
    const note = { claude_missing: 'Claude Code is not installed.', claude_signed_out: 'Claude Code is not signed in.' }[error.code] ?? `Claude could not answer: ${error.message}`;
    this.report({ claude: error.code ?? 'failed' });
    for (const field of fields) this.note(field, field.required ? 'ask' : 'skipped', { note });
  }

  async askClaude(fields, extra = {}) {
    const refused = this.aiProblem();
    if (refused) return fields.forEach(field => this.note(field, field.required ? 'ask' : 'skipped', { note: refused }));
    const questions = fields.map(field => ({
      id: this.id(field), question: field.label, hint: field.hint, options: real(field.options ?? []).slice(0, 60),
      multiple: field.kind === 'checkboxes', max: field.maxLength, multiline: field.kind === 'textarea', ...extra,
    }));
    try {
      const replies = await this.call('claude.answer', { job: this.job, questions });
      for (const field of fields) {
        const reply = replies.find(item => item.id === this.id(field));
        if (reply?.status !== 'answered') { this.note(field, field.required ? 'ask' : 'skipped', { note: reply?.note || 'Claude had nothing to go on.' }); continue; }
        const result = field.kind === 'checkboxes' ? this.fromText(field, reply.choices.join('\n')) : this.fromText(field, reply.answer);
        if (result) await this.apply(field, { result, source: 'claude', problems: reply.problems });
        else this.note(field, 'ask', { note: `Claude chose "${reply.answer || reply.choices.join(', ')}", which is not one of the options.` });
      }
      this.report({ claude: null });
    } catch (error) { this.claudeFailed(error, fields); }
  }

  // --- Going on ------------------------------------------------------------------------------------------------------------------------------------------

  /** What on this page still needs the user. */
  open() {
    const here = new Map(scan().map(field => [this.id(field), field]));
    return [...here].map(([id, field]) => ({ item: this.items.get(id), field })).filter(({ item, field }) => item
      && ((['ask', 'failed'].includes(item.status) && (field.required || item.status === 'failed') && !(this.isTouched(field) && current(field)))
        || (field.required && !current(field) && field.kind !== 'file') || (item.source === 'claude' && item.problems?.length)));
  }

  /** What the user has to do, by name, so that nobody has to look for it. */
  request(open) {
    const [{ item, field }] = open, name = `"${clip(item.label)}"`;
    if (open.length > 1) return `${open.length} answers need you, from ${name} on.`;
    if (['checkbox', 'checkboxes'].includes(field.kind)) return `Please read and tick ${name} yourself.`;
    return field.signature ? `Please sign with your name in ${name}.` : `${name} needs your answer.`;
  }

  /** On iCIMS "Submit Profile" comes first and the employer's questions after it. */
  lastWord(next) {
    const { index = 0, total = 0 } = progress() ?? {}, more = index ? total - index : 0;
    return `Everything is filled in. Read it once more, then press ${next.text}.${more > 0 ? ` ${more === 1 ? 'One more step follows' : `${more} more steps follow`}, and Preflight goes on there.` : ''}`;
  }

  /** Does Preflight press the button that leads on by itself? */
  goesOn(next) { return !!this.settings.autopilot && !!next?.sure && !next.final; }

  /** What a sign-up page asks besides e-mail and password. Returns the names of the required fields that are still empty. */
  async answerRest(fields) {
    for (const field of fields) {
      this.go();
      const decision = await this.decide(field);
      if (typeof decision === 'string') this.note(field, field.required ? 'ask' : 'skipped', { note: 'Your profile says nothing about this.' });
      else await this.apply(field, decision);
    }
    return scan().filter(field => field.required && field.kind !== 'password' && !current(field)).map(field => field.label);
  }

  /** Name what is open and wait for it. */
  wait(open, next) {
    this.waiting = true;
    const then = !next || next.final ? '' : this.goesOn(next) ? ' Preflight goes on after that.' : ` Then press ${next.text}.`;
    this.say('needs_you', this.request(open) + then, { open: open.map(({ item }) => item.id) });
  }

  async advance() {
    const open = this.open();
    const next = nextButton();
    if (open.length) return this.wait(open, next);
    if (!next && !scan().length) {
      if (!['form', 'other'].includes(pageKind([]))) { this.nudge = true; return; }   // another page has taken its place in the meantime
      return this.say('needs_you', this.tries.sent ? 'You pressed Submit and the form is gone, so it was probably sent. Look for a confirmation here or in your email before you try again.'
        : 'The form is gone from this page. Reload it, and Preflight fills it in again.');
    }
    if (!next) return this.say('needs_you', 'This page is filled in, but I found no button that leads on. Press it yourself, and Preflight goes on.');
    if (next.final && ![...this.items.values()].some(item => item.status !== 'skipped')) return this.say('needs_you', `I see no questions here. If ${next.text} opens the form, press it, and Preflight fills it in.`, { opening: true });
    if (next.final) {
      await this.call('application.record', { job: this.brief(), state: 'ready', answers: this.log() });
      next.button.scrollIntoView({ block: 'center' });
      return this.say('ready', this.lastWord(next), { open: [] });
    }
    if (!this.settings.autopilot || !next.sure) {
      return this.say('needs_you', next.sure ? `This page is done. Press ${next.text} when you are ready.` : `This page is done. "${next.text}" might already send the application, so I leave it to you.`, { open: [] });
    }
    const before = this.signature(scan()), step = this.stepName(), old = pageErrors().join('\n');
    this.say('working', 'Going on to the next step', { open: [], leaving: true });
    pressNext(next.button);
    const moved = await until(() => this.stopped || this.signature(scan()) !== before || (pageErrors().length && pageErrors().join('\n') !== old), 20_000, 200);
    if (this.stopped) return;
    await settled();
    const errors = pageErrors();
    if (this.stepName() === step && errors.length && errors.join('\n') !== old) {
      const fields = scan();
      // Some questions only show up once the site has checked the page. Fill them in and try again
      if (fields.some(field => !this.items.has(this.id(field))) || this.demand()) { this.nudge = true; return; }
      for (const field of fields) this.check(field);
      return this.say('needs_you', `The site did not accept this page: ${oneLine(errors[0])}`, { open: this.open().map(({ item }) => item.id) });
    }
    if (!moved) return this.say('needs_you', botCheck() ? 'This site wants to check that you are human. Do that, and Preflight goes on after it.' : `I pressed ${next.text}, but the page did not change. Please have a look.`);
    this.nudge = true;
  }

  // --- Requests from the side panel ----------------------------------------------------------------------------------------------------------------------------

  find(id) { return scan().find(field => this.id(field) === id); }

  /** Put the user's own text into a field, and keep it for next time if they want that. */
  async put({ id, value, remember, everywhere }) {
    const field = this.find(id);
    if (!field) throw new Error('That field is not on this page any more.');
    if (field.kind === 'combobox') await this.loadOptions(field);
    const result = this.fromText(field, value);
    if (!result) throw new Error('The field has no such option.');
    await this.apply(field, { result, source: 'you' });
    if (this.items.get(id).status !== 'filled') throw new Error(this.items.get(id).note);
    field.elements.forEach(element => this.touched.add(element));
    this.mine.add(id);
    if (remember) await this.call('answers.save', { question: field.label, answer: value, company: everywhere ? '' : this.job.company });
    this.refresh();
  }

  async rewrite({ id, instruction }) {
    const field = this.find(id), previous = this.items.get(id);
    if (!field) throw new Error('That field is not on this page any more.');
    this.say('writing', 'Claude is rewriting an answer');
    await this.askClaude([field], { instruction, previous: previous.value });
    this.refresh();
  }

  async reviseLetter({ instruction, path }) {
    this.say('writing', 'Claude is revising the cover letter');
    const fields = scan().filter(field => this.items.get(this.id(field))?.source === 'claude' && (field.kind === 'file' || /cover letter/i.test(field.label)));
    await this.writeLetter(fields, instruction, path);
    this.refresh();
  }

  /** After a change by the user: name what is still open, or go on if that was the last of it. */
  refresh() {
    const open = this.open(), next = nextButton();
    if (open.length) return this.wait(open, next);
    // The last answer is in, so the page can be finished without another press
    if (this.waiting) { this.nudge = true; this.visits.clear(); return; }
    this.say(next?.final ? 'ready' : 'needs_you', next?.final ? this.lastWord(next) : 'This page is done. Press Continue here or go on yourself.', { open: [] });
  }

  show({ id }) {
    const field = this.find(id);
    if (!field) return;
    field.wrapper.scrollIntoView({ block: 'center', behavior: 'smooth' });
    field.wrapper.animate([{ outline: '3px solid #2f6f4f', outlineOffset: '4px' }, { outline: '3px solid transparent', outlineOffset: '4px' }], { duration: 1800 });
  }
}
