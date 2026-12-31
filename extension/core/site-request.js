/**
 * core/site-request.js — The only way a tool may send a network request (AGENTS.md, section 1).
 *
 * Purpose: a tool made for one website must never send anything from another website, or to one.
 * This refuses to send unless the script is running on the tool's own site and the request stays
 * there. It runs inside the page: list it before the tool's scripts in `content_scripts`, or
 * inject it from the popup (see features/leetcode/popup.js).
 */
(() => {
  'use strict';

  /**
   * fetch() for a tool's own site.
   * @param {string} site origin the tool is made for, e.g. "https://leetcode.com"
   * @param {string} path path on that site, e.g. "/graphql/"
   * @param {RequestInit} [options]
   * @returns {Promise<Response>} rejects without sending when the page or the target is another site
   */
  async function siteRequest(site, path, options) {
    const target = new URL(path, site);
    if (location.origin !== site || target.origin !== site) {
      throw new Error(`Not sent: this tool only talks to ${site}, from ${site}`);
    }
    // A redirect could lead to another site, so it fails instead of being followed.
    return fetch(target.href, { ...options, redirect: 'error' });
  }

  globalThis.WRSiteRequest = siteRequest;
})();
