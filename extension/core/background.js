/**
 * core/background.js — The extension's only service worker (Chromium allows just one).
 *
 * Purpose: loads the background part of each tool and does what all tools share. After an
 * install, update or reload it lets the tools set themselves up, then injects the content scripts
 * into tabs that are already open, so you never have to refresh pages. It cannot send network
 * requests: the manifest's content security policy blocks them (AGENTS.md, section 1).
 */
importScripts(
  '../features/word-replacer/engine.js',
  '../features/word-replacer/settings.js',
  '../features/word-replacer/background.js'
);

const VERSION = chrome.runtime.getManifest().version;
const SET_UP_KEY = 'wr.setUpVersion'; // the version that was set up last
let setUpRun = null;

// Event listeners must be registered synchronously at top level (MV3 service worker rule).
chrome.runtime.onInstalled.addListener(setUpOnce);
// The browser does not announce an update when the folder was replaced while it was closed.
chrome.storage.local.get(SET_UP_KEY).then((data) => {
  if (data[SET_UP_KEY] !== VERSION) setUpOnce();
});

/** Runs the setup at most once per start of this worker, whichever trigger comes first. */
function setUpOnce() {
  setUpRun ??= setUp().catch((e) => console.error('[YAExtension] setup failed', e));
}

/** Sets up every tool, then updates the open tabs. */
async function setUp() {
  await chrome.contextMenus.removeAll();
  // A problem in one tool must not stop the others or the injection below.
  await self.WRBackground.setup().catch((e) => console.error('[Word Replacer] setup failed', e));
  await injectIntoOpenTabs();
  await chrome.storage.local.set({ [SET_UP_KEY]: VERSION });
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
