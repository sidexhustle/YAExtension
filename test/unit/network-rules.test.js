/**
 * network-rules.test.js — Unit tests of AGENTS.md, section 1: a tool never talks outside its own site.
 *
 * Purpose: catch a change that breaks the rule even when no E2E test happens to trigger it: network
 * calls outside core/site-request.js, remote resources, tools that run on too many websites, and new
 * permissions. When one fails, fix the code. Extend a list below only if the owner agreed to it.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..', '..', 'extension');
const read = (file) => fs.readFileSync(path.join(EXT, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const files = fs
  .readdirSync(EXT, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile())
  .map((d) => path.relative(EXT, path.join(d.parentPath, d.name)).split(path.sep).join('/'));

/** Everything in JavaScript that can send something out of the browser or open a page. */
const SENDS =
  /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|WebTransport|RTCPeerConnection|sendBeacon|\bimport\s*\(|\.src\s*=|new Image\b|storage\.sync|setUninstallURL|window\.open|location\s*=[^=]|tabs\.(create|update)\s*\(/;

/** The only lines that may: each has to contain the text given here. */
const ALLOWED = {
  'core/site-request.js': 'return fetch(target.href,', // guarded by the check above it
  'features/word-replacer/settings.js': "fetch(chrome.runtime.getURL('rules.json')", // a file of the extension
  'features/word-replacer/background.js': 'chrome.tabs.create({ url })', // the extension's own options page
};

test('only core/site-request.js sends requests', () => {
  const offenders = [];
  for (const file of files.filter((f) => f.endsWith('.js'))) {
    read(file).split('\n').forEach((line, i) => {
      const comment = /^\s*(\*|\/\/|\/\*)/.test(line);
      const allowed = ALLOWED[file] && line.includes(ALLOWED[file]);
      if (!comment && !allowed && SENDS.test(line)) offenders.push(`${file}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test('pages and styles load nothing from the internet', () => {
  const remote = files.filter((f) => /\.(html|css)$/.test(f) && /(https?:)?\/\/[a-z0-9-]+\./i.test(read(f)));
  assert.deepEqual(remote, []);
});

test('each tool runs on exactly one https site; only Word Replacer runs everywhere', () => {
  for (const { matches, js } of manifest.content_scripts) {
    if (matches.includes('<all_urls>')) {
      assert.ok(js.every((f) => f.startsWith('features/word-replacer/')), `on every website: ${js}`);
    } else {
      assert.equal(matches.length, 1);
      assert.match(matches[0], /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/\*$/, 'one exact host, without wildcards');
    }
  }
});

test('every site a tool runs on is in the list that the popup and the settings page use', () => {
  const page = {};
  vm.runInNewContext(read('core/features.js'), page);
  for (const { matches } of manifest.content_scripts) {
    const url = matches[0].replace('/*', '/');
    if (url !== '<all_urls>') assert.equal(page.WRFeatures.toolsFor(url).length > 0, true, `${url} is missing in TOOLS`);
  }
  assert.equal(page.WRFeatures.toolsFor('https://leetcode.com.example.com/').length, 0);
});

test('the manifest keeps extension pages offline and asks for no new permission', () => {
  assert.deepEqual(manifest.content_security_policy, { extension_pages: "default-src 'self'" });
  assert.deepEqual(manifest.permissions, ['storage', 'scripting', 'contextMenus']);
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']); // needed by Word Replacer
  assert.equal(manifest.optional_permissions ?? manifest.optional_host_permissions ?? manifest.update_url, undefined);
});

test('siteRequest sends only from the tool\'s own site to that same site', async () => {
  const sent = [];
  const requestFrom = (origin) => {
    const page = { URL, Error, location: { origin }, fetch: async (url, options) => sent.push([url, options.redirect]) };
    vm.runInNewContext(read('core/site-request.js'), page);
    return page.WRSiteRequest;
  };
  const site = 'https://leetcode.com';

  await requestFrom(site)(site, '/graphql/', { method: 'POST' });
  assert.deepEqual(sent, [['https://leetcode.com/graphql/', 'error']], 'redirects are not followed');

  for (const origin of ['https://example.com', 'https://leetcode.cn', 'http://leetcode.com', 'null']) {
    await assert.rejects(requestFrom(origin)(site, '/graphql/'), /Not sent/, `from ${origin}`);
  }
  for (const target of ['https://example.com/x', '//example.com/x', 'https://www.leetcode.com/x', 'data:,x']) {
    await assert.rejects(requestFrom(site)(site, target), /Not sent/, `to ${target}`);
  }
  assert.equal(sent.length, 1);
});
