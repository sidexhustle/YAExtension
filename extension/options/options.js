/**
 * options/options.js — Shared part of the settings page: one tab per tool.
 *
 * Purpose: every tool in WRFeatures.TOOLS gets a tab here by itself, with its switches. Word Replacer
 * has its tab in options.html, and its logic in features/word-replacer/options.js. The address picks
 * the tab (options.html#leetcode). Also shows the short messages in the header, for all tabs.
 */
(() => {
  'use strict';

  const Features = globalThis.WRFeatures;
  const $ = (id) => document.getElementById(id);
  let statusTimer = 0;

  /** Shows a short status message in the header. */
  function setStatus(text, isError) {
    const el = $('status');
    el.textContent = text;
    el.classList.toggle('error', Boolean(isError));
    clearTimeout(statusTimer);
    if (text && !isError) statusTimer = setTimeout(() => (el.textContent = ''), 2500);
  }

  /** Creates an element with a text. */
  function element(tag, text, className = '') {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = className;
    return el;
  }

  /** Adds the tab of a tool: where it works, its switches, and what else it does. */
  function addTool(tool, state) {
    const link = element('a', tool.name);
    link.href = `#${tool.id}`;
    $('tabs').append(link);

    const card = element('section', '');
    const host = new URL(tool.site).hostname;
    card.append(
      element('h2', tool.name),
      element('p', `Works only on ${host}. On every other website it does nothing and sends nothing.`, 'hint')
    );
    for (const item of tool.switches) {
      card.append(Features.createSwitch(item, state[item.id]), element('p', item.hint, 'hint'));
    }
    if (tool.about) card.append(element('p', tool.about, 'hint'));
    const panel = element('div', '');
    panel.dataset.tool = tool.id;
    panel.append(card);
    $('panels').append(panel);
  }

  /** Shows the tab named in the address, or the first one. */
  function showTab() {
    const panels = [...$('panels').children];
    const shown = panels.find((p) => location.hash === `#${p.dataset.tool}`) || panels[0];
    for (const panel of panels) panel.hidden = panel !== shown;
    for (const link of $('tabs').children) {
      if (link.hash === `#${shown.dataset.tool}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  /** Keeps the switches in step with the popup, and confirms a change made here. */
  async function onStorageChanged(changes, area) {
    if (area !== 'local' || !changes[Features.STORAGE_KEY]) return;
    for (const [id, on] of Object.entries(await Features.load())) $(`feature-${id}`).checked = on;
    setStatus('Saved ✓');
  }

  /** Entry point. */
  async function init() {
    const state = await Features.load();
    for (const tool of Features.TOOLS) addTool(tool, state);
    showTab();
    window.addEventListener('hashchange', showTab);
    chrome.storage.onChanged.addListener(onStorageChanged);
  }

  globalThis.WROptions = Object.freeze({ setStatus });
  init();
})();
