/**
 * core/features.js — The tools that work on one website only, and their on/off switches.
 *
 * Purpose: the single list of these tools. The popup shows a tool only on its own website, and the
 * settings page gives every tool a tab; both are built from this list. The switches are stored apart
 * from `wr.settings`, so a tool can never damage the word rules.
 * Loaded as a classic script (globalThis.WRFeatures) by the popup, the settings page and each tool's
 * content script. How to add a tool: AGENTS.md, section 4.
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'wr.features';
  const TOOLS = [
    {
      id: 'leetcode',
      name: 'LeetCode',
      site: 'https://leetcode.com',
      switches: [
        {
          id: 'leetcodeDislikes',
          label: 'Show dislikes',
          hint: 'Adds the number of dislikes next to the thumbs-down button of a problem.',
        },
      ],
      about:
        'On a problem page, the ⇄ toolbar button also has buttons that copy a Markdown link to the ' +
        'problem, or the link of your latest submission.',
    },
  ];

  /** The tools that work on the website of this address. */
  function toolsFor(url) {
    return TOOLS.filter((tool) => String(url).startsWith(`${tool.site}/`));
  }

  /** Reads all switches as { id: boolean }; a switch is on until it is turned off. */
  async function load() {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
    return Object.fromEntries(TOOLS.flatMap((tool) => tool.switches).map(({ id }) => [id, stored[id] !== false]));
  }

  /** Turns one switch on or off. Switches this version does not know are kept. */
  async function setEnabled(id, on) {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
    await chrome.storage.local.set({ [STORAGE_KEY]: { ...stored, [id]: Boolean(on) } });
  }

  /** Builds the row of one switch, for the popup and the settings page. */
  function createSwitch({ id, label }, on) {
    const row = document.createElement('label');
    row.className = 'row';
    const text = document.createElement('span');
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'switch';
    input.id = `feature-${id}`;
    input.checked = on;
    input.addEventListener('change', () => setEnabled(id, input.checked));
    row.append(text, input);
    return row;
  }

  globalThis.WRFeatures = Object.freeze({ STORAGE_KEY, TOOLS, toolsFor, load, createSwitch });
})();
