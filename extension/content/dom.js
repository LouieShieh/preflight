// Reading the page: walking through shadow roots, visibility, and the text a person would see.

/**
 * Chrome slows down timers in tabs you are not looking at, to one a second and later one a minute. Messages from the
 * background worker are not slowed down, so while the tab is hidden the worker keeps the time.
 */
export async function sleep(ms) {
  const here = new Promise(resolve => setTimeout(resolve, ms));
  if (document.hidden && globalThis.chrome?.runtime?.id) {
    // Whichever comes first: a worker that never answers must not stop the run
    try { await Promise.race([here, chrome.runtime.sendMessage({ type: 'sleep', ms })]); return; } catch { /* the extension was reloaded */ }
  }
  await here;
}

/** Wait until check() returns something truthy and return it, or null after the time is up. A hidden page reacts more slowly. */
export async function until(check, ms = 3000, every = 60) {
  for (const end = Date.now() + ms + (document.hidden ? 1500 : 0); ;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

/** Wait until the page has not changed for `quiet` ms, at most `ms`. */
export async function settled(quiet = 250, ms = 4000) {
  const end = Date.now() + ms;
  let last = Date.now();
  const observer = new MutationObserver(() => { last = Date.now(); });
  observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  while (Date.now() < end && Date.now() - last < quiet) await sleep(quiet - (Date.now() - last));
  observer.disconnect();
}

export function shadowOf(element) {
  if (!(element instanceof HTMLElement)) return null;   // Chrome's function throws on icons (SVG)
  return element.shadowRoot ?? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? null;
}

// What other extensions put into the page. Their buttons and boxes are not part of the application.
const FOREIGN = '.simplify-jobs-shadow-root, [id^="simplify-"], grammarly-extension, grammarly-desktop-integration, grammarly-popups, com-1password-button, com-1password-menu, [data-lastpass-root]';

/** Every element under root in reading order, including those inside shadow roots, but not the options of a <select>. */
export function* walk(root) {
  for (const child of root.children ?? []) {
    if (child.matches(FOREIGN)) continue;
    yield child;
    if (child.nodeName === 'SELECT' || child instanceof SVGElement) continue;   // a list of all universities has 3,000 entries
    const shadow = shadowOf(child);
    if (shadow) yield* walk(shadow);
    yield* walk(child);
  }
}

export function all(selector, root = document) {
  const found = [];
  for (const element of walk(root)) if (element.matches(selector)) found.push(element);
  return found;
}

/** Parent element, stepping out of a shadow root to its host. */
export function parent(node) {
  return node.parentElement ?? (node.getRootNode() instanceof ShadowRoot ? node.getRootNode().host : null);
}

export function* ancestors(node) {
  for (let up = parent(node); up; up = parent(up)) yield up;
}

/** Workday's search box with its chosen entries. The input is marked "searchBox" on some sites only, but its container always is. */
export const workdayPrompt = element => closest(element, '[data-automation-id="multiSelectContainer"]');

export function closest(node, selector) {
  if (node.matches?.(selector)) return node;
  for (const up of ancestors(node)) if (up.matches(selector)) return up;
  return null;
}

export function inside(node, container) {
  if (node === container) return true;
  for (const up of ancestors(node)) if (up === container) return true;
  return false;
}

const CLIPPED = /^(rect\((0|1)px,? (0|1)px,? (0|1)px,? (0|1)px\)|inset\((50|100)%\))$/;

/** Can a person see it? Hidden traps for robots are moved off the page, clipped, shrunk or made transparent. */
export function visible(element) {
  if (!element.isConnected || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const box = element.getBoundingClientRect();
  if (box.width < 3 || box.height < 3) return false;
  if (box.right + scrollX <= 0 || box.bottom + scrollY <= 0) return false;
  const style = getComputedStyle(element);
  return !CLIPPED.test(style.clip) && !CLIPPED.test(style.clipPath);
}

const NO_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SELECT', 'TEXTAREA', 'INPUT', 'SVG', 'IFRAME', 'OPTION']);
const INLINE = /^(inline|contents|none|ruby)/;

/** The text of an element as read by a person. `until` stops at that node, `skip` leaves elements out. */
export function textOf(element, { skip = () => false, stop = null } = {}) {
  let text = '', stopped = false;
  const visit = node => {
    if (stopped) return;
    if (node === stop) { stopped = true; return; }
    if (node.nodeType === Node.TEXT_NODE) { text += node.nodeValue; return; }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (NO_TEXT.has(node.nodeName.toUpperCase()) || node.matches(FOREIGN) || skip(node)) return;
      const display = getComputedStyle(node).display;
      if (display === 'none') return;
      if (!INLINE.test(display) || node.nodeName === 'BR') text += '\n';
    }
    const shadow = node.nodeType === Node.ELEMENT_NODE && shadowOf(node);
    if (shadow) visit(shadow);
    for (const child of node.childNodes) visit(child);
    if (node.nodeType === Node.ELEMENT_NODE && !INLINE.test(getComputedStyle(node).display)) text += '\n';
  };
  visit(element);
  return text.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

export const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Elements an attribute such as aria-labelledby points to. */
export function referenced(element, attribute) {
  const root = element.getRootNode();
  return (element.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean).map(id => root.getElementById?.(id)).filter(Boolean);
}

/** Taleo has ways of its own in many places. */
export const onTaleo = () => /(^|\.)taleo\.net$/.test(location.hostname);
