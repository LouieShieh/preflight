// Chrome runs the old code until the extension is reloaded, and a reload forgets everything. So the applications that are
// open in other tabs are put aside for that moment and go on afterwards.

const WAITS = new Set(['needs_you', 'ready', 'done']);
const runs = kept => Object.entries(kept).filter(([name]) => name.startsWith('run:'));

/** Is Preflight filling something in right now? A tab that has not been heard of for long is asleep, not at work. */
export async function busy() {
  return runs(await chrome.storage.session.get()).some(([, run]) => run.active && !WAITS.has(run.phase) && Date.now() - (run.updated ?? run.started ?? 0) < 600_000);
}

export async function reload() {
  await chrome.storage.local.set({ moved: { at: Date.now(), runs: Object.fromEntries(runs(await chrome.storage.session.get())) } });
  chrome.runtime.reload();
}

/** Right after the reload: bring the runs back, if their tabs are still there. */
export async function restore() {
  const { moved } = await chrome.storage.local.get('moved');
  if (!moved) return [];
  await chrome.storage.local.remove('moved');
  if (Date.now() - moved.at > 60_000) return [];   // Chrome was closed in between, and the numbers of the tabs mean nothing now
  const open = new Set((await chrome.tabs.query({})).map(({ id }) => id));
  const kept = Object.entries(moved.runs).filter(([, run]) => open.has(run.tabId)).map(([name, run]) => [name, { ...run, frameId: undefined, moved: true }]);
  await chrome.storage.session.set(Object.fromEntries(kept));
  return kept.map(([, run]) => run);
}
