/**
 * features/leetcode/content.js — Shows the dislike count on LeetCode problem pages.
 *
 * Purpose: LeetCode shows the number of likes but hides the dislikes. This asks LeetCode's own
 * GraphQL API for the number and adds it to the dislike button. Runs only on leetcode.com
 * (leetcode.cn always reports 0 dislikes). It is matched on the whole site, not just /problems/,
 * because LeetCode opens problems without a page load.
 * Idea: https://github.com/bunnykek/LeetCode-Fix (independent implementation; that repo has no licence).
 */
(() => {
  'use strict';

  const FEATURE_ID = 'leetcodeDislikes';
  const INSTANCE_EVENT = 'wr:leetcode-instance-v1';
  const LABEL_ATTR = 'data-wr-dislikes';
  const UPDATE_DELAY_MS = 150;
  const VOTE_REFRESH_MS = 1000;
  const RETRY_MS = 30000;
  const UP = 'svg.fa-thumbs-up, [data-icon="thumbs-up"]';
  const DOWN = 'svg.fa-thumbs-down, [data-icon="thumbs-down"]';
  const QUERY = 'query questionDislikes($titleSlug: String!) { question(titleSlug: $titleSlug) { dislikes } }';

  const Features = globalThis.WRFeatures;
  const counts = new Map(); // slug -> dislikes
  const retryAt = new Map(); // slug -> time of the next allowed request
  let enabled = false;
  let updateTimer = 0;
  let voteTimer = 0;

  /** Problem slug of the current URL, or '' on other pages. */
  function currentSlug() {
    const m = /^\/problems\/([a-z0-9-]+)/i.exec(location.pathname);
    return m ? m[1] : '';
  }

  /** The problem's { like, dislike } buttons, or null while they are not on the page. */
  function voteButtons() {
    const like =
      document.querySelector('[data-e2e-locator="like-button"]') || document.querySelector(UP)?.closest('button');
    const dislike = like?.parentElement?.querySelector(DOWN)?.closest('button');
    return dislike && dislike !== like ? { like, dislike } : null;
  }

  /** Requests the dislikes of a problem; failures are retried after RETRY_MS at the earliest. */
  async function fetchDislikes(slug) {
    retryAt.set(slug, Date.now() + RETRY_MS);
    try {
      const res = await fetch('/graphql/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationName: 'questionDislikes', query: QUERY, variables: { titleSlug: slug } }),
      });
      const dislikes = (await res.json())?.data?.question?.dislikes;
      if (Number.isFinite(dislikes)) counts.set(slug, dislikes);
    } catch (_) {
      /* offline or blocked: retried later */
    }
    update();
  }

  /** Removes the count and the button styling that made room for it. */
  function removeLabels() {
    for (const label of document.querySelectorAll(`[${LABEL_ATTR}]`)) {
      const button = label.closest('button');
      if (button) {
        button.style.removeProperty('aspect-ratio');
        button.style.removeProperty('padding-inline');
      }
      label.remove();
    }
  }

  /** Makes the page match the current problem and switch state. Safe to call at any time. */
  function update() {
    clearTimeout(updateTimer);
    updateTimer = 0;
    if (!chrome.runtime?.id) {
      teardown();
      return;
    }
    const slug = enabled ? currentSlug() : '';
    const buttons = slug ? voteButtons() : null;
    if (!buttons || !counts.has(slug)) {
      removeLabels();
      if (buttons && Date.now() >= (retryAt.get(slug) || 0)) fetchDislikes(slug);
      return;
    }
    let label = buttons.dislike.querySelector(`[${LABEL_ATTR}]`);
    if (!label) {
      removeLabels();
      label = document.createElement('span');
      label.setAttribute(LABEL_ATTR, '');
      buttons.dislike.append(label);
      // LeetCode makes this button a fixed square, which would clip the number.
      buttons.dislike.style.setProperty('aspect-ratio', 'auto');
      buttons.dislike.style.setProperty('padding-inline', '8px');
    }
    const text = counts.get(slug).toLocaleString('en-US');
    if (label.textContent !== text) label.textContent = text;
  }

  /** Coalesces bursts of page changes (the code editor causes many) into one update. */
  function scheduleUpdate() {
    if (!updateTimer) updateTimer = setTimeout(update, UPDATE_DELAY_MS);
  }

  /** After a click on like or dislike, asks for the new number once LeetCode has saved the vote. */
  function onClick(event) {
    const slug = enabled ? currentSlug() : '';
    const buttons = slug ? voteButtons() : null;
    if (!buttons || !(buttons.like.contains(event.target) || buttons.dislike.contains(event.target))) return;
    clearTimeout(voteTimer);
    voteTimer = setTimeout(() => fetchDislikes(slug), VOTE_REFRESH_MS);
  }

  /** Applies the popup switch right away. */
  function onStorageChanged(changes, area) {
    if (area === 'local' && changes[Features.STORAGE_KEY]) applySwitch();
  }

  /** Reads the switch and updates the page. */
  async function applySwitch() {
    enabled = (await Features.load())[FEATURE_ID];
    update();
  }

  const observer = new MutationObserver(scheduleUpdate);

  /** Stops this instance and cleans the page (extension reloaded or removed). */
  function teardown() {
    enabled = false;
    observer.disconnect();
    clearTimeout(updateTimer);
    clearTimeout(voteTimer);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener(INSTANCE_EVENT, teardown);
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch (_) {
      /* extension context is gone */
    }
    removeLabels();
  }

  document.dispatchEvent(new Event(INSTANCE_EVENT)); // an older instance steps aside
  document.addEventListener(INSTANCE_EVENT, teardown);
  document.addEventListener('click', onClick, true);
  chrome.storage.onChanged.addListener(onStorageChanged);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  applySwitch();
})();
