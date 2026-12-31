/**
 * core/background.js — The extension's only service worker (Chromium allows just one).
 *
 * Purpose: loads the background part of each tool and does what all tools share. On
 * install/update/reload it lets the tools set themselves up, then injects the content scripts into
 * tabs that are already open, so you never have to refresh pages.
 */
importScripts(
  '../features/word-replacer/engine.js',
  '../features/word-replacer/settings.js',
  '../features/word-replacer/background.js'
);

// Event listeners must be registered synchronously at top level (MV3 service worker rule).
chrome.runtime.onInstalled.addListener((details) => {
  handleInstalled(details).catch((e) => console.error('[Extension] install handling failed', e));
});

/** Sets up every tool, then updates the open tabs. */
async function handleInstalled(details) {
  await chrome.contextMenus.removeAll();
  await self.WRBackground.setup();
  if (details.reason === 'install' || details.reason === 'update') await injectIntoOpenTabs();
}

/** Injects each manifest content script into the open http(s)/file tabs that its `matches` cover. */
async function injectIntoOpenTabs() {
  const scripts = chrome.runtime.getManifest().content_scripts || [];
  const tabs = await chrome.tabs.query({});
  const covered = await Promise.all(
    scripts.map(async (cs) => new Set((await chrome.tabs.query({ url: cs.matches })).map((t) => t.id)))
  );
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined || tab.discarded || !/^(https?|file):/i.test(tab.url || '')) return;
      for (const [i, cs] of scripts.entries()) {
        if (!covered[i].has(tab.id)) continue;
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: Boolean(cs.all_frames) },
            files: cs.js,
            world: cs.world === 'MAIN' ? 'MAIN' : 'ISOLATED',
            injectImmediately: true,
          });
        } catch (_) {
          // Restricted page (Web Store, file:// without access, error page...): skip it.
        }
      }
    })
  );
}
