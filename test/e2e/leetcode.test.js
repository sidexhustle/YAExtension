/**
 * leetcode.test.js — E2E tests of the LeetCode tools.
 *
 * Purpose: verify on a stubbed leetcode.com (same button markup and API answers as the real site)
 * that the dislike count appears, follows in-app navigation and votes and obeys its popup switch,
 * that re-injection reaches LeetCode tabs only, and that the popup copies the problem and
 * submission links.
 */
'use strict';

const { describe, before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness.js');

const LABEL = '[data-wr-dislikes]';
const POPUP_URL = `chrome-extension://${H.EXTENSION_ID}/popup/popup.html`;
const PAGE = `<!doctype html><title>LeetCode</title><div id="app"></div><script>
  window.showButtons = () => {
    document.getElementById('app').innerHTML =
      '<div><button data-e2e-locator="like-button"><div><svg class="fa-thumbs-up"></svg></div><div>71.8K</div></button>' +
      '<button id="down"><div><svg class="fa-thumbs-down"></svg></div></button></div>';
  };
  if (location.pathname.startsWith('/problems/')) showButtons();
</script>`;

describe('LeetCode tools', () => {
  let browser;
  let srv;
  const dislikes = { 'two-sum': 2698, 'add-two-numbers': 12 };
  let submissions = null; // the real API sends null when you are signed out
  let submissionDelay = 0;

  before(async () => {
    srv = await H.startServer();
    browser = await H.launch();
    await browser.context.route('https://leetcode.com/**', async (route) => {
      const req = route.request();
      if (!req.url().includes('/graphql')) return route.fulfill({ contentType: 'text/html', body: PAGE });
      const { query, variables } = req.postDataJSON();
      if (query.includes('questionSubmissionList')) {
        await new Promise((r) => setTimeout(r, submissionDelay));
        return route.fulfill({ json: { data: { questionSubmissionList: { submissions } } } });
      }
      return route.fulfill({
        json: { data: { question: { title: 'House Robber II', dislikes: dislikes[variables.titleSlug] } } },
      });
    });
  });

  after(async () => {
    await browser?.close();
    await srv?.close();
  });

  /** Opens a stubbed LeetCode page. */
  async function open(path) {
    const page = await browser.context.newPage();
    await page.goto(`https://leetcode.com${path}`);
    return page;
  }

  /** Opens the popup for a page's tab and waits until it is ready. */
  async function openPopup(page) {
    const popup = await browser.context.newPage();
    await popup.goto(`${POPUP_URL}?tabId=${await H.tabIdFor(browser.sw, page.url())}`);
    await popup.waitForSelector('body.ready');
    return popup;
  }

  /** Waits until pasting gives this text. */
  const expectPaste = (popup, text) =>
    H.waitFor(
      async () => {
        await popup.evaluate(() => {
          document.getElementById('paste')?.remove();
          document.body.append(Object.assign(document.createElement('textarea'), { id: 'paste' }));
        });
        await popup.focus('#paste');
        await popup.keyboard.press('ControlOrMeta+V');
        return popup.inputValue('#paste');
      },
      { expected: text }
    );

  /** Waits until the page shows exactly one count with this text. */
  const expectCount = (page, text) =>
    H.waitFor(async () => (await page.locator(LABEL).allTextContents()).join('|'), { expected: text });

  test('shows the count, follows in-app navigation, and refreshes after a vote', async () => {
    const page = await open('/problemset/');
    await page.evaluate(() => {
      history.pushState({}, '', '/problems/two-sum/description/');
      window.showButtons();
    });
    await expectCount(page, '2,698');
    assert.equal(await page.textContent('[data-e2e-locator="like-button"]'), '71.8K');

    await page.evaluate(() => {
      history.pushState({}, '', '/problems/add-two-numbers/');
      document.body.append(document.createElement('p')); // buttons are kept, as React does
    });
    await expectCount(page, '12');

    dislikes['add-two-numbers'] = 13;
    await page.click('#down');
    await expectCount(page, '13');
    await page.close();
  });

  test('the popup switch removes and restores the count', async () => {
    const page = await open('/problems/two-sum/');
    await expectCount(page, '2,698');
    const popup = await browser.context.newPage();
    await popup.goto(POPUP_URL);
    await popup.click('#feature-leetcodeDislikes');
    await expectCount(page, '');
    assert.equal(await page.getAttribute('#down', 'style'), '');
    await popup.click('#feature-leetcodeDislikes');
    await expectCount(page, '2,698');
    await popup.close();
    await page.close();
  });

  test('re-injection replaces the instance on LeetCode and skips other sites', async () => {
    const page = await open('/problems/two-sum/');
    await expectCount(page, '2,698');
    const other = await browser.context.newPage();
    const otherUrl = `http://127.0.0.1:${srv.port}/static.html`;
    await other.goto(otherUrl);

    await browser.sw.evaluate(() => self.injectIntoOpenTabs());
    await expectCount(page, '2,698');

    const tabId = await H.tabIdFor(browser.sw, otherUrl);
    const loaded = await browser.sw.evaluate(async (id) => {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: id },
        func: () => [typeof globalThis.WRSettings, typeof globalThis.WRFeatures],
      });
      return r.result;
    }, tabId);
    assert.deepEqual(loaded, ['object', 'undefined']);
    await other.close();
    await page.close();
  });

  test('popup copies the problem as a clean Markdown link, and copies every edit of it', async () => {
    const page = await open('/problems/house-robber-ii/description/?envType=daily-question');
    const popup = await openPopup(page);
    const link = '[House Robber II](https://leetcode.com/problems/house-robber-ii/)';
    assert.equal(await popup.isVisible('#copyText'), false);
    await popup.click('#copyMarkdown');
    await expectPaste(popup, link);
    assert.equal(await popup.inputValue('#copyText'), link);

    await popup.focus('#copyText');
    await popup.keyboard.press('ControlOrMeta+Home');
    await popup.keyboard.type('Done: ');
    await expectPaste(popup, `Done: ${link}`);
    await popup.fill('#copyText', '');
    await H.waitFor(() => popup.textContent('#copyStatus'), { expected: '' });
    await expectPaste(popup, `Done: ${link}`); // an empty box leaves the clipboard alone

    await popup.click('#copyMarkdown');
    await expectPaste(popup, link);
    await popup.close();
    await page.close();
  });

  test('popup copies the latest submission link, or says why there is none', async () => {
    const page = await open('/problems/house-robber-ii/');
    const popup = await openPopup(page);
    const link = 'https://leetcode.com/problems/house-robber-ii/submissions/1501/';
    submissions = [{ id: '1501' }];
    await popup.click('#copySubmission');
    await expectPaste(popup, link);

    for (const [answer, message] of [
      [[], 'No submissions for this problem yet.'],
      [null, 'Sign in to LeetCode first.'],
    ]) {
      submissions = answer;
      await popup.click('#copySubmission');
      await H.waitFor(() => popup.textContent('#copyStatus'), { expected: message });
    }
    await expectPaste(popup, link); // a failure leaves the clipboard alone
    await popup.close();
    await page.close();
  });

  test('a slow answer never replaces what you typed in the meantime', async () => {
    const page = await open('/problems/house-robber-ii/');
    const popup = await openPopup(page);
    await popup.click('#copyMarkdown');
    await popup.waitForSelector('#copyText');
    submissions = [{ id: '1501' }];
    submissionDelay = 500;
    const answered = page.waitForResponse((r) => (r.request().postData() || '').includes('questionSubmissionList'));
    await popup.click('#copySubmission');
    await popup.fill('#copyText', 'my note');
    await answered;
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await popup.inputValue('#copyText'), 'my note');
    await expectPaste(popup, 'my note');
    submissionDelay = 0;
    await popup.close();
    await page.close();
  });

  test('the copy buttons stay hidden away from LeetCode problems', async () => {
    const page = await open('/problemset/');
    const popup = await openPopup(page);
    assert.equal(await popup.isVisible('#leetcode'), false);
    await popup.close();
    await page.close();
  });
});
