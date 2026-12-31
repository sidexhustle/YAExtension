/**
 * features/leetcode/popup.js — Copy buttons in the popup for the LeetCode problem in the current tab.
 *
 * Purpose: copies the problem as a Markdown link with its real title, or the link of your newest
 * submission for it (any result). The copied text appears in an editable box, and every edit is
 * copied again. The requests are sent from inside the LeetCode tab, so they use your LeetCode
 * sign-in. Nothing is requested until a button is clicked.
 */
(() => {
  'use strict';

  const TAB_SCRIPTS = ['core/site-request.js', 'features/leetcode/api.js'];
  const PROBLEM_URL = /^https:\/\/leetcode\.com\/problems\/([a-z0-9-]+)/i;
  const TITLE_QUERY = 'query questionTitle($slug: String!) { question(titleSlug: $slug) { title } }';
  const SUBMISSION_QUERY =
    'query latestSubmission($slug: String!) { ' +
    'questionSubmissionList(questionSlug: $slug, offset: 0, limit: 1) { submissions { id } } }';
  const COPIED = 'Copied. You can edit the text; every change is copied.';

  const $ = (id) => document.getElementById(id);
  let lastAction = 0;

  /**
   * Sends a query from inside the tab; throws when there is no usable answer. If the tab has moved to
   * another site since the popup opened, core/site-request.js refuses and nothing is sent.
   */
  async function ask(tabId, query, slug) {
    let data = null;
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: TAB_SCRIPTS });
      const [answer] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (text, variables) => globalThis.WRLeetCode.query(text, variables),
        args: [query, { slug }],
      });
      data = answer.result;
    } catch (_) {
      /* the tab was closed or cannot be reached: same message */
    }
    if (!data) throw new Error('LeetCode did not answer. Reload the page and try again.');
    return data;
  }

  /** Clean link of a problem, without extras such as /description/ or ?envType=. */
  function problemUrl(slug) {
    return `https://leetcode.com/problems/${slug}/`;
  }

  /** "[Title](link)" of a problem. */
  async function markdownLink(tabId, slug) {
    const { question } = await ask(tabId, TITLE_QUERY, slug);
    if (!question) throw new Error('LeetCode does not know this problem.');
    return `[${question.title}](${problemUrl(slug)})`;
  }

  /** Link of your newest submission for a problem. LeetCode sends no list when you are signed out. */
  async function submissionLink(tabId, slug) {
    const submissions = (await ask(tabId, SUBMISSION_QUERY, slug)).questionSubmissionList?.submissions;
    if (!submissions) throw new Error('Sign in to LeetCode first.');
    if (!submissions.length) throw new Error('No submissions for this problem yet.');
    return `${problemUrl(slug)}submissions/${submissions[0].id}/`;
  }

  /** Copies the text in the box and says so. An empty box leaves the clipboard alone. */
  async function copyBox() {
    const action = ++lastAction;
    const text = $('copyText').value.trim();
    let message = '';
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
        message = COPIED;
      } catch (e) {
        message = `Could not copy: ${e.message}`;
      }
    }
    if (action === lastAction) $('copyStatus').textContent = message;
  }

  /** Puts a requested link in the box and copies it, unless you clicked or typed something since. */
  async function fillBox(request) {
    const action = ++lastAction;
    $('copyStatus').textContent = 'Getting the link…';
    try {
      const text = await request;
      if (action !== lastAction) return;
      $('copyText').value = text;
      $('copyText').hidden = false;
      await copyBox();
    } catch (e) {
      if (action === lastAction) $('copyStatus').textContent = e.message;
    }
  }

  /** Called by popup/popup.js: shows the buttons when the tab is a LeetCode problem. */
  function init(tab) {
    const slug = PROBLEM_URL.exec(tab?.url || '')?.[1];
    if (!slug) return;
    $('copyMarkdown').addEventListener('click', () => fillBox(markdownLink(tab.id, slug)));
    $('copySubmission').addEventListener('click', () => fillBox(submissionLink(tab.id, slug)));
    $('copyText').addEventListener('input', copyBox);
    $('leetcode').hidden = false;
  }

  globalThis.WRLeetCodePopup = Object.freeze({ init });
})();
