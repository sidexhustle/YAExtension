/**
 * network.test.js — E2E tests of AGENTS.md, section 1: a tool never talks outside its own site.
 *
 * Purpose: use every part of the extension on websites that look exactly like LeetCode but are not,
 * record every request of the whole browser, and expect nothing but the page visits themselves.
 */
'use strict';

const { describe, before, beforeEach, after, test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness.js');

const { OPTIONS_URL } = H;
const PROBLEM = '/problems/two-sum/';

describe('network rule', () => {
  let browser;
  let srv;
  let requests = [];

  before(async () => {
    srv = await H.startServer();
    browser = await H.launch();
    for (const host of ['leetcode.com', 'leetcode.cn', 'example.com']) {
      await browser.context.route(`https://${host}/**`, (route) =>
        route.request().url().includes('/graphql')
          ? route.fulfill({ json: { data: { question: { title: 'Two Sum', dislikes: 5 } } } })
          : route.fulfill({ contentType: 'text/html', body: H.fixture('leetcode.html') })
      );
    }
    browser.context.on('request', (r) => {
      if (!r.url().startsWith('chrome-extension://')) requests.push(r.url());
    });
  });

  beforeEach(() => {
    requests = [];
  });

  after(async () => {
    await browser?.close();
    await srv?.close();
  });

  test('on other websites nothing is sent, whatever is used', async () => {
    const urls = [`https://example.com${PROBLEM}`, `https://leetcode.cn${PROBLEM}`];
    for (const url of urls) {
      const page = await browser.context.newPage();
      await page.goto(url);
      const popup = await H.openPopup(browser, page);
      assert.doesNotMatch(await popup.innerText('body'), /LeetCode/, 'not even shown here');
      for (const id of ['#enabled', '#siteActive']) {
        await popup.click(id);
        await popup.click(id);
      }
      const options = await browser.context.newPage();
      await options.goto(OPTIONS_URL);
      await options.click('[data-surface="title"]');
      await options.click('#tabs >> text=LeetCode');
      await options.click('#feature-leetcodeDislikes');
      await options.click('#feature-leetcodeDislikes');
      await browser.sw.evaluate(() => self.setUp());
      await page.click('#down');
      await page.evaluate(() => document.body.append('changed'));
      await new Promise((r) => setTimeout(r, 1500)); // longer than every delay in the tools
      for (const p of [options, popup, page]) await p.close();
    }
    assert.deepEqual(requests, urls);
  });

  test('a copy button sends nothing when the tab has moved to another website', async () => {
    const page = await browser.context.newPage();
    await page.goto(`https://leetcode.com${PROBLEM}`);
    // Also proves that this test would see a request made by a tool.
    await H.waitFor(() => requests.includes('https://leetcode.com/graphql/'));
    const popup = await H.openPopup(browser, page);
    await page.goto(`https://example.com${PROBLEM}`);
    requests = [];
    for (const button of ['#copyMarkdown', '#copySubmission']) {
      await popup.click(button);
      await H.waitFor(async () => /did not answer/.test(await popup.textContent('#copyStatus')));
    }
    assert.deepEqual(requests, []);
    await popup.close();
    await page.close();
  });

  test('the extension pages and the background worker cannot send requests at all', async () => {
    const url = `http://127.0.0.1:${srv.port}/static.html`; // reachable, so only the policy can stop it
    const attempt = (u) => fetch(u, { mode: 'no-cors' }).then(() => 'sent', () => 'blocked');
    const page = await browser.context.newPage();
    await page.goto(url);
    assert.equal(await page.evaluate(attempt, url), 'sent');
    await page.goto(OPTIONS_URL);
    assert.equal(await page.evaluate(attempt, url), 'blocked');
    assert.equal(await browser.sw.evaluate(attempt, url), 'blocked');
    await page.close();
  });
});
