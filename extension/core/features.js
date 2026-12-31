/**
 * core/features.js — On/off switches of the extra tools bundled next to Word Replacer.
 *
 * Purpose: the single list of extra tools (the popup renders one switch per entry) and their
 * storage, kept apart from `wr.settings` so a tool can never damage the word rules.
 * Loaded as a classic script (globalThis.WRFeatures) by the popup and by each tool's content script.
 *
 * To add a tool:
 *  1. Put its code in features/<name>/, wrapped in an IIFE. Without a licence that allows copying,
 *     reimplement the idea instead.
 *  2. Add it to LIST below; its popup switch then appears by itself. A tool that only acts when you
 *     click it in the popup needs no switch: give it a section in popup/popup.html and a
 *     features/<name>/popup.js, which popup/popup.js calls with the current tab.
 *  3. Add a `content_scripts` entry to manifest.json with the narrowest `matches` possible, loading
 *     core/features.js first. Background code goes into core/background.js's importScripts().
 *  4. React to the switch live, and clean up when a newer instance starts: open tabs are
 *     re-injected after a reload (see features/leetcode/content.js).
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

  /** Switches one tool on or off. */
  async function setEnabled(id, on) {
    await chrome.storage.local.set({ [STORAGE_KEY]: { ...(await load()), [id]: Boolean(on) } });
  }

  globalThis.WRFeatures = Object.freeze({ STORAGE_KEY, LIST, load, setEnabled });
})();
