/**
 * core/features.js — On/off switches of the extra tools bundled next to Word Replacer.
 *
 * Purpose: the single list of extra tools (the popup renders one switch per entry) and their
 * storage, kept apart from `wr.settings` so a tool can never damage the word rules.
 * Loaded as a classic script (globalThis.WRFeatures) by the popup and by each tool's content script.
 * How to add a tool: AGENTS.md, section 4.
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'wr.features';
  const LIST = Object.freeze([
    Object.freeze({ id: 'leetcodeDislikes', label: 'LeetCode: show dislikes' }),
  ]);

  /** Reads the switches as { id: boolean }; a tool is on until it is switched off. */
  async function load() {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
    return Object.fromEntries(LIST.map(({ id }) => [id, stored[id] !== false]));
  }

  /** Switches one tool on or off. Switches this version does not know are kept. */
  async function setEnabled(id, on) {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
    await chrome.storage.local.set({ [STORAGE_KEY]: { ...stored, [id]: Boolean(on) } });
  }

  globalThis.WRFeatures = Object.freeze({ STORAGE_KEY, LIST, load, setEnabled });
})();
