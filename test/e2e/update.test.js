/**
 * update.test.js — E2E test of an update made while the browser was closed.
 *
 * Purpose: the folder is replaced by a new version and the browser is started again, which the
 * browser does not announce to the extension. The rules must be the same, a backup of them must
 * exist, and the right-click menus must be there. Works on a copy of extension/ and its own profile.
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('./harness.js');

test('an update while the browser was closed keeps the rules, backs them up and restores the menus', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-update-'));
  const extDir = path.join(dir, 'extension');
  const options = { extDir, profileDir: path.join(dir, 'profile') };
  let browser;
  t.after(async () => {
    await browser?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.cpSync(H.EXT_DIR, extDir, { recursive: true });
  browser = await H.launch(options);
  const before = await H.setSettings(browser.sw, { rules: [{ from: 'apple', to: 'A1' }], disabledSites: ['example.org'] });
  await browser.close();

  // The new version: another version number and another path for the worker, like 1.0.0 -> 1.1.0.
  const file = path.join(extDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.version = '99.0.0';
  manifest.background.service_worker = 'core/worker.js';
  fs.writeFileSync(file, JSON.stringify(manifest));
  fs.renameSync(path.join(extDir, 'core', 'background.js'), path.join(extDir, 'core', 'worker.js'));

  browser = await H.launch(options);
  await H.waitFor(() => browser.sw.evaluate(async () => (await chrome.storage.local.get('wr.setUpVersion'))['wr.setUpVersion']), {
    expected: '99.0.0',
  });
  assert.deepEqual(await H.getSettings(browser.sw), before);
  const [backup] = await browser.sw.evaluate(() => self.WRSettings.listBackups());
  assert.equal(backup.reason, 'before an update');
  assert.deepEqual(backup.settings, before);
  await browser.sw.evaluate(() => Promise.all(['wr-add-rule', 'wr-toggle-site'].map((id) => chrome.contextMenus.update(id, {}))));
});
