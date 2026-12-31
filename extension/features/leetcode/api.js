/**
 * features/leetcode/api.js — Asks LeetCode's own GraphQL API, from LeetCode pages only.
 *
 * Purpose: the one place that talks to LeetCode. Loaded with the dislike count as a content script,
 * and injected into the LeetCode tab by the popup's copy buttons. Requests carry your LeetCode
 * sign-in, because they are sent from the LeetCode page itself.
 */
(() => {
  'use strict';

  const SITE = 'https://leetcode.com';

  /** Sends a query and returns its data, or null when there is no usable answer. */
  async function query(text, variables) {
    try {
      const res = await globalThis.WRSiteRequest(SITE, '/graphql/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: text, variables }),
      });
      return (await res.json()).data ?? null;
    } catch (_) {
      return null; // offline, blocked, or no longer on LeetCode
    }
  }

  globalThis.WRLeetCode = Object.freeze({ query });
})();
