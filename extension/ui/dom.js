// Small helpers for the extension's own pages. Text from web pages only ever becomes text nodes, never HTML.

/** h('p.soft', {onclick}, 'text', child, ...) */
export function h(tag, ...rest) {
  const [name, ...classes] = tag.split('.');
  const element = document.createElement(name);
  if (classes.length) element.className = classes.join(' ');
  const props = rest[0] && typeof rest[0] === 'object' && !(rest[0] instanceof Node) && !Array.isArray(rest[0]) ? rest.shift() : {};
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key in element && key !== 'list') element[key] = value; else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...rest.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false && child !== ''));
  return element;
}

export async function send(type, params = {}) {
  const reply = await chrome.runtime.sendMessage({ type, ...params });
  if (reply?.error) throw Object.assign(new Error(reply.error.message), reply.error);
  return reply?.result;
}

export const call = (method, params) => send('call', { method, params });

/** Run something for a button: disabled while it works, and an error lands next to it. */
export function button(tag, label, action, props = {}) {
  const element = h(tag, { type: 'button', ...props, async onclick() {
    element.disabled = true;
    element.parentElement?.querySelector(':scope > .problem')?.remove();
    try { await action(element); } catch (error) { element.after(h('span.problem.small.bad', { role: 'alert' }, error.message)); } finally { element.disabled = false; }
  } }, label);
  return element;
}

export async function copy(text, element) {
  await navigator.clipboard.writeText(text);
  const label = element.textContent;
  element.textContent = 'Copied';
  setTimeout(() => { element.textContent = label; }, 1400);
}
