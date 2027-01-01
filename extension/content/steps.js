// Where are we in the application, and which button leads on?

import { all, closest, onTaleo, oneLine, textOf, visible } from './dom.js';
import { buttonText, isFinal, sends } from './guard.js';
import { plain } from './text.js';
import { entryForm } from './scan.js';

const NEXT = /^(next|next (step|page|section)|save and next|next: .+)$/;
// These words can also send the application, so they count only when the page shows that more steps follow
const MAYBE_NEXT = /^(continue|save and continue|save continue|proceed|continue to .{2,40}|next (?!.*\b(jobs?|openings?|positions?|results?)\b).{2,40}|review|review (my |your )?application|save and review)$/;
const MULTI_STEP = /(^|\.)(myworkdayjobs|myworkdaysite|icims|successfactors|sapsf|ns2cloud|taleo|oraclecloud|smartrecruiters|avature|ultipro|ukg|dayforcehcm)\.(com|net|eu|cn)$/;
const SUCCESSFACTORS = /(^|\.)((successfactors|sapsf)\.(com|eu|cn)|ns2cloud\.com)$/;
const CLICKABLE = 'button, a, input[type="submit"], input[type="button"], [role="button"]';
const CREATES = /^(create( an| my)? account|sign up|register|create( your)? (login|profile))$/, SIGNS_IN = /^(sign|log) ?in$/;
const BAR = 'header, nav, footer, [role="banner"], [role="navigation"]';
const DONE = /thank(s| you)( so much| very much)? for (applying|submitting|your (job )?(application|submission|interest))|application (has been |was |is )?(successfully )?(submitted|received|sent|complete)\b|(received|submitted) your application|successfully applied|already applied (for|to) this/i;
const CHALLENGE = 'iframe[src*="hcaptcha.com"], iframe[src*="recaptcha/"], iframe[src*="challenges.cloudflare.com"], iframe[src*="arkoselabs"], iframe[src*="captcha-delivery"], [class*="cf-turnstile"], #px-captcha';
const BLOCKED = /verify(ing)? (that )?you('| a)re (a )?human|checking your browser|just a moment|are you a robot|not a bot|performing security verification|unusual (traffic|activity)|press (and|&) hold/i;
const VERIFY = /verification (code|link|email)|verify (your )?(e-?mail|account|identity)|one[- ]time (code|pass(code|word))|(enter|type) the (\d-digit )?code|(check|sent (you )?an? .{0,40}(to|in)) your (e-?mail|inbox)|activate your (\w+ ){0,3}(account|profile)|confirm your e-?mail/i;

export const pageText = () => (document.body?.innerText ?? '').slice(0, 40_000).replace(/\u00a0/g, ' ');

export function clickable(root = document) {
  return all(CLICKABLE, root).filter(button => !button.disabled && button.getAttribute('aria-disabled') !== 'true' && visible(button) && !closest(button, '[data-preflight]'));
}

export const byId = id => all(`[data-automation-id="${id}"]`).find(visible) ?? null;

let told;   // the scripts of a page don't change
/** iCIMS says which step this is only in the data for its statistics. */
function icimsStep() {
  if (told === undefined) {
    told = null;
    for (const script of /(^|\.)icims\.com$/.test(location.hostname) ? document.scripts : []) {
      const text = script.src ? '' : script.textContent, index = /"(?:currentStep|stepId)":\s*"?(\d+)/.exec(text), total = /"totalSteps?":\s*"?(\d+)/.exec(text);
      if (index && total && +total[1] >= +index[1] && +index[1] > 0) { told = { index: +index[1], total: +total[1], name: '' }; break; }
    }
  }
  return told;
}

/** Every page of a Taleo application has the same address, and only its heading tells them apart. */
function taleoStep() {
  if (!onTaleo() || !/\/(flow\.jsf|jobapply\.ftl)$/.test(location.pathname)) return null;
  const name = all('h1').filter(visible).map(heading => oneLine(textOf(heading))).filter(text => text && !/^(errors occurred|authentication|welcome)/i.test(text)).at(-1);
  return name ? { index: 0, total: 0, name } : null;
}

/** Taleo shows a statement before the sign-in, with nothing on the page but the choice to accept or decline it: the button that accepts. */
export function agreement() {
  if (!onTaleo()) return null;
  const say = pattern => clickable().find(button => pattern.test(plain(buttonText(button))));
  return (say(/^(i )?(decline|disagree|do not (accept|agree))$/) && say(/^(i )?(accept|agree)$/)) || null;
}

/** {index, total, name} of the current step, as far as the page tells. */
export function progress() {
  const active = byId('progressBarActiveStep') ?? all('[aria-current="step"], [aria-current="true"][class*="step" i]').find(visible);
  const text = oneLine(active ? textOf(active) : '');
  const near = /\bstep\s+(\d+)\s*(?:of|\/)\s*(\d+)/i.exec(text) ?? /\bstep\s+(\d+)\s*(?:of|\/)\s*(\d+)/i.exec(pageText());
  if (!active && !near) return icimsStep() ?? taleoStep();
  let [index, total] = near ? [+near[1], +near[2]] : [0, 0];
  if (!near) {
    const steps = [...(active.parentElement?.children ?? [])].filter(item => item.nodeName === active.nodeName);
    if (steps.length > 1) [index, total] = [steps.indexOf(active) + 1, steps.length];
  }
  return { index, total, name: oneLine(text.replace(/^.*?\bstep\s+\d+\s*(of|\/)\s*\d+/i, '').replace(/^\d+[.)]?\s*/, '')) };
}

/** The button that leads on: {button, text, final, sure}. final: only the user may press it. */
export function nextButton(host = location.hostname) {
  const where = progress();
  const last = !!where && ((where.total > 1 && where.index === where.total) || /^(review|submit|summary|confirm)/i.test(where.name));
  const footer = byId('pageFooterNextButton') ?? byId('bottom-navigation-next-button');
  const outside = button => { const bar = closest(button, 'header, nav, footer, [role="navigation"]'); return bar && !closest(bar, 'form, main, [role="dialog"]'); };
  const buttons = footer ? [footer] : clickable().filter(button => !outside(button) || (isFinal(button) && !SUCCESSFACTORS.test(host)));
  const describe = (button, sure) => ({ button, text: buttonText(button), final: isFinal(button) || last, sure });
  const next = buttons.find(button => NEXT.test(plain(buttonText(button))));
  if (next) return describe(next, true);
  const maybe = buttons.find(button => MAYBE_NEXT.test(plain(buttonText(button)).replace(/ & /g, ' and ')));
  // Oracle has "Review Application" next to "Submit". That is the last page, and reading it over needs no other one
  const submit = maybe && /^review/.test(plain(buttonText(maybe))) && buttons.filter(isFinal).at(-1);
  if (submit) return describe(submit, true);
  if (maybe) return describe(maybe, (!!where && where.total > 1) || MULTI_STEP.test(host));
  const final = buttons.filter(isFinal).at(-1);
  return final ? describe(final, true) : null;
}

/** On a job page without a form: the button that opens it. "Apply Manually" wins over importing from somewhere, no account over an account. */
export function applyButton() {
  const manual = byId('applyManually') ?? byId('continueButton');   // the second one opens a draft from an earlier visit
  if (manual) return manual;
  const buttons = clickable().filter(button => !sends(button)).filter(button => /^(easy |quick )?apply( now| online| for (this|the) (job|position|role)| manually| here| to this job| without an account| as (a )?guest)?( now| online)?[ »›>→]*$|^i ?a?'?m interested$/.test(plain(buttonText(button))) || button.matches('[data-automation-id="adventureButton"]'));
  // "Apply Now" in the menu of a career site leads to the list of all jobs. SuccessFactors shows it on every page
  return buttons.find(button => /manually|without an account|guest/i.test(buttonText(button))) ?? buttons.find(button => !closest(button, BAR)) ?? (SUCCESSFACTORS.test(location.hostname) ? null : buttons[0]) ?? null;
}

/** The parts of a SuccessFactors form are closed at first. Their headings can send the form, so only this link opens them. */
export function expandButton() {
  const closed = all('.sectionContentClosed, .rcmFormSection .collapsed, .rcmFormSectionTopBar[aria-expanded="false"]').length;
  return closed ? all('[id$=":_expandAllSections"]').find(visible) ?? null : null;
}

/** SuccessFactors serves many employers from one address, and an account there is for one of them. */
export function tenant() {
  if (!SUCCESSFACTORS.test(location.hostname)) return '';
  const named = new URLSearchParams(location.search).get('company') || document.querySelector('input#company, input#career_company')?.value
    || [...document.scripts].map(script => (script.src ? null : /\bcompanyId:\s*["']([^"']+)/.exec(script.textContent)?.[1])).find(Boolean) || '';
  return /^[\w.-]{1,60}$/.test(named) ? named.toLowerCase() : '';
}

export function botCheck() {
  return all(CHALLENGE).some(visible);
}

/** Next to "Sign in with Google": the button that leads to a form for e-mail and password. */
export function emailSignIn() {
  return byId('SignInWithEmailButton') ?? clickable().find(button => /^(sign in|log ?in|continue|sign up) with (your )?e-?mail( address)?$/.test(plain(buttonText(button)))) ?? null;
}

/** One of the boxes for the code from an e-mail, which are often one for each digit. */
const isCode = ({ kind, label, element }) => kind === 'text' && (/verif|one-?time|passcode|\b(pin|otp|digit)\b|^code\b/i.test(label) || element.autocomplete === 'one-time-code' || element.maxLength === 1);

/** What kind of page is this? job, signin, signup, choice, verify, blocked, form, review, done or other. */
export function pageKind(fields) {
  const text = pageText();
  const passwords = fields.filter(field => field.kind === 'password').length;
  if (passwords) {
    const buttons = clickable().filter(button => button.nodeName !== 'A').map(button => [plain(buttonText(button)), !!closest(button, BAR)]);
    const create = buttons.some(([text]) => CREATES.test(text)), signIn = buttons.some(([text]) => SIGNS_IN.test(text));
    // An application that also asks for a password, as on iCIMS: the account is made together with the first page
    const more = fields.length - passwords, own = buttons.some(([text, bar]) => !bar && (CREATES.test(text) || SIGNS_IN.test(text)));
    if (clickable().some(sends) || fields.some(field => field.kind === 'file') || more > 14 || (more > 3 && !own)) return 'form';
    return passwords > 1 || (create && !signIn) ? 'signup' : 'signin';
  }
  if (!fields.length && emailSignIn()) return 'choice';
  if (fields.length <= 1 && BLOCKED.test(text) && text.length < 3000) return 'blocked';
  // The last step lists all questions and answers again, so it may contain any of the phrases below ("documents that verify your identity")
  const last = !fields.length && progress() && nextButton();
  if (last?.final && last.sure && isFinal(last.button)) return 'review';
  if (fields.length <= 6 && VERIFY.test(text) && (fields.length || !applyButton()) && fields.every(field => /code|digit|pin|otp|^$/i.test(field.label))) return 'verify';
  if (VERIFY.test(text) && fields.some(isCode) && fields.filter(field => !isCode(field)).length < 3) return 'verify';
  const apply = applyButton();
  if (onTaleo() && /\/changeQuestionsAnswers\.jsf$/i.test(location.pathname)) return 'security';
  if (onTaleo() && all('h1').some(heading => visible(heading) && /^process completed/i.test(oneLine(textOf(heading))))) return 'done';
  if (fields.length <= 1 && DONE.test(text) && (!apply || closest(apply, BAR))) return 'done';
  if (byId('applyManually')) return 'job';
  if (fields.length > 1) return 'form';
  if (!fields.some(field => field.required) && agreement()) return 'agreement';
  const next = nextButton();
  if (fields.length === 1) return applyButton() && (!next?.sure || next.button === applyButton()) ? 'job' : 'form';
  if (next?.final && !applyButton()) return 'review';
  if (applyButton()) return 'job';
  return next?.sure ? 'form' : 'other';
}

/** Messages the page shows after a step was refused. */
export function pageErrors() {
  const found = all('[data-automation-id="errorBanner"], [data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"], .error-message, .form-error, [class*="errorMessage" i]').filter(visible)
    .map(element => oneLine(textOf(element))).filter(text => text.length > 3 && text.length < 400);
  return [...new Set(found)].slice(0, 5);
}

const CARD = { experience: '[class*="beautiful-timeline-item--experiences__"]', education: '[class*="beautiful-timeline-item--educations__"]' };

/** On Oracle: the jobs or schools that are already in, as [{id, element, title, name, text, invalid}]. A short card shows no name. */
export function cards(kind) {
  const read = (element, part) => oneLine(element.querySelector(`[class*="__${part}"]`)?.textContent);
  return all(CARD[kind]).map(element => ({ id: /__(\w+)/.exec(element.className)[1], element, title: read(element, 'title'), name: read(element, 'subtitle'), text: oneLine(element.textContent), invalid: element.hasAttribute('data-profile-item-invalid') }));
}

/** On Oracle: the button that opens the form for one more job or school. Null where every entry has fields of its own on the page. */
export const entryButton = kind => all(`#timeline-add-${kind}-button`).find(visible) ?? null;
export const saveButton = () => { const form = entryForm(); return form && (form.querySelector('[data-qa="addTimelineItemDialogButton"]') ?? form.querySelector('.save-btn')); };

/** The buttons that add another entry to the experience or education list: [{kind, button, blocks}] */
export function adders() {
  const found = [];
  if (entryButton('experience') || entryButton('education')) return found;
  for (const button of clickable()) {
    const text = plain(buttonText(button));
    if (!/^(\+ ?)?add\b/.test(text) || text.length > 40 || /\bcurrent\b/.test(text)) continue;   // a job that has ended is no current one
    let kind = /education|school/.test(text) ? 'education' : /experience|employment|job|position/.test(text) ? 'experience' : null;
    if (!kind && /^(\+ ?)?add( another| more)?$/.test(text)) {
      const box = closest(button, '.rcmFormSection, [role="group"], section, fieldset, [class*="education" i], [class*="experience" i], [class*="employment" i]');
      const heading = plain(textOf(box?.querySelector('h2, h3, h4, legend') ?? box ?? button).slice(0, 60));
      kind = /^(formal |college |higher )?(education|school)/.test(heading) ? 'education' : /^((outside|external|previous|prior|work|professional|relevant) )*(experience|history|employment)/.test(heading) ? 'experience' : null;
    }
    if (kind && !found.some(item => item.kind === kind)) found.push({ kind, button });
  }
  return found;
}
