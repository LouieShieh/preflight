// Content scripts can't be modules, so this one only loads the module that does the work.
if (!globalThis.preflightLoaded) {
  globalThis.preflightLoaded = true;
  import(chrome.runtime.getURL('content/main.js'));
}
