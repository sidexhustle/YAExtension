/**
 * settings.test.js — Unit tests for extension/features/word-replacer/settings.js (node:test, no dependencies).
 *
 * Purpose: verify sanitizing, site matching, rule upsert/merge, the portable rules-file format
 * (including the bundled extension/rules.json shipped in the repo), and that stored rules survive:
 * old data keeps loading, simultaneous changes are all kept, and backups are made and restored.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../../extension/features/word-replacer/settings.js');

if (!globalThis.navigator?.locks) {
  // Node before 24.5 has no Web Locks API: run one piece of work after the other, like the browser.
  let last = Promise.resolve();
  const request = (_name, work) => (last = last.then(work, work));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request } } });
}

/** Installs an in-memory chrome.storage.local (asynchronous, like the real one). */
function fakeStorage(content = {}, version = '1.1.0') {
  const data = structuredClone(content);
  const pause = () => new Promise((r) => setImmediate(r));
  const local = {
    async get(key) {
      await pause();
      return structuredClone(key === null ? data : key in data ? { [key]: data[key] } : {});
    },
    async set(items) {
      await pause();
      Object.assign(data, structuredClone(items));
    },
    async remove(keys) {
      await pause();
      for (const key of keys) delete data[key];
    },
  };
  globalThis.chrome = { storage: { local }, runtime: { getManifest: () => ({ version }) } };
}

/** Adds one rule through updateSettings. */
const addRule = (from, reason, to = 'x') =>
  S.updateSettings((s) => void (s.rules = S.upsertRule(s.rules, { from, to })), reason);

/** The "find" texts of settings, as one string. */
const words = (settings) => settings.rules.map((r) => r.from).join(' ');

test('defaults: enabled, all surfaces on, no sites, no rules', () => {
  const d = S.defaultSettings();
  assert.equal(d.enabled, true);
  assert.deepEqual(Object.keys(d.surfaces).sort(), [...S.SURFACE_KEYS].sort());
  assert.ok(Object.values(d.surfaces).every(Boolean));
  assert.deepEqual(d.disabledSites, []);
  assert.deepEqual(d.rules, []);
});

test('sanitizeSettings repairs bad input and drops invalid rules', () => {
  const s = S.sanitizeSettings({
    enabled: 'yes',
    surfaces: { title: false, bogus: true, tooltips: 'no' },
    disabledSites: ['https://WWW.Example.org/news', 'bad host!', 'mail.google.com', 'example.org'],
    rules: [{ from: 'apple', to: 'A1' }, { from: '', to: 'x' }, null, { from: 'a', to: 'b', id: 'same' }, { from: 'c', to: 'd', id: 'same' }],
  });
  assert.equal(s.enabled, true);
  assert.equal(s.surfaces.title, false);
  assert.equal(s.surfaces.tooltips, true);
  assert.equal('bogus' in s.surfaces, false);
  assert.deepEqual(s.disabledSites, ['example.org', 'mail.google.com']);
  assert.equal(s.rules.length, 3);
  assert.ok(s.rules.every((r) => r.id));
  assert.equal(new Set(s.rules.map((r) => r.id)).size, 3);
});

test('normalizeSite accepts URLs and hostnames, rejects junk', () => {
  assert.equal(S.normalizeSite('https://www.Example.com:8080/path?q=1'), 'example.com');
  assert.equal(S.normalizeSite('*.example.org'), 'example.org');
  assert.equal(S.normalizeSite('localhost'), 'localhost');
  assert.equal(S.normalizeSite('not a site'), '');
  assert.equal(S.normalizeSite(''), '');
});

test('isSiteDisabled matches the site and its subdomains only', () => {
  const s = { disabledSites: ['google.com'] };
  assert.equal(S.isSiteDisabled(s, 'google.com'), true);
  assert.equal(S.isSiteDisabled(s, 'mail.google.com'), true);
  assert.equal(S.isSiteDisabled(s, 'notgoogle.com'), false);
  assert.equal(S.isSiteDisabled(s, ''), false);
});

test('matchingSites lists the entries that turn a website off', () => {
  const s = { disabledSites: ['google.com', 'mail.google.com', 'example.org'] };
  assert.deepEqual(S.matchingSites(s, 'mail.google.com'), ['google.com', 'mail.google.com']);
  assert.deepEqual(S.matchingSites(s, 'www.example.org'), ['example.org']);
  assert.deepEqual(S.matchingSites(s, 'example.com'), []);
});

test('setSiteDisabled turns a website off and back on', () => {
  let list = S.setSiteDisabled([], 'www.Example.org', true);
  assert.deepEqual(list, ['example.org'], 'stored without www., so all of example.org is covered');
  assert.deepEqual(S.setSiteDisabled(list, 'de.example.org', true), ['example.org'], 'already covered: no duplicate');
  list = S.setSiteDisabled(['example.org', 'example.com'], 'www.example.org', false);
  assert.deepEqual(list, ['example.com']);
  assert.deepEqual(S.setSiteDisabled(['google.com', 'mail.google.com'], 'mail.google.com', false), [], 'every covering entry removed');
  assert.deepEqual(S.setSiteDisabled(['example.com'], 'other.org', false), ['example.com'], 'unrelated entries kept');
});

test('upsertRule updates by find text (ignoring case) or appends', () => {
  let rules = [{ id: '1', from: 'apple', to: 'A1', match: 'wordStart', enabled: true }];
  rules = S.upsertRule(rules, { from: 'APPLE', to: 'A2', match: 'wholeWord' });
  assert.equal(rules.length, 1);
  assert.deepEqual(rules[0], { id: '1', from: 'apple', to: 'A2', match: 'wholeWord', enabled: true });
  rules = S.upsertRule(rules, { from: 'banana', to: 'B2' });
  assert.equal(rules.length, 2);
  assert.ok(rules[1].id);
});

test('mergeRules: incoming wins for the same word, others appended, existing kept', () => {
  const existing = [
    { id: '1', from: 'apple', to: 'A1', match: 'wordStart', enabled: true },
    { id: '2', from: 'keep', to: 'k', match: 'wordStart', enabled: true },
  ];
  const merged = S.mergeRules(existing, [
    { from: 'Apple', to: 'A1!', match: 'wordStart' },
    { from: 'new', to: 'n' },
  ]);
  assert.deepEqual(merged.map((r) => [r.from, r.to]), [['apple', 'A1!'], ['keep', 'k'], ['new', 'n']]);
  assert.equal(merged[0].id, '1');
});

test('portable round trip keeps rules and portable settings but not the on/off switch', () => {
  const s = S.sanitizeSettings({
    enabled: false,
    surfaces: { altText: false },
    disabledSites: ['example.com'],
    rules: [{ from: 'apple', to: 'A1', match: 'wholeWord', enabled: false }],
  });
  const file = JSON.parse(JSON.stringify(S.toPortable(s)));
  assert.equal(file.format, S.PORTABLE_FORMAT);
  assert.equal('enabled' in file.settings, false);
  assert.deepEqual(file.rules, [{ from: 'apple', to: 'A1', match: 'wholeWord', enabled: false }]);
  const parsed = S.parsePortable(JSON.stringify(file));
  assert.equal(parsed.rules[0].from, 'apple');
  assert.equal(parsed.rules[0].match, 'wholeWord');
  assert.equal(parsed.settings.surfaces.altText, false);
  assert.deepEqual(parsed.settings.disabledSites, ['example.com']);
});

test('parsePortable accepts an array of rules and a simple {find: replacement} map', () => {
  assert.equal(S.parsePortable([{ from: 'a', to: 'b' }]).rules.length, 1);
  const map = S.parsePortable('{"apple": "A1", "banana": "B2"}');
  assert.deepEqual(map.rules.map((r) => [r.from, r.to, r.match]), [
    ['apple', 'A1', 'anywhere'],
    ['banana', 'B2', 'anywhere'],
  ]);
  assert.equal(map.settings, null);
});

test('parsePortable reports skipped rules and rejects foreign files', () => {
  assert.equal(S.parsePortable({ rules: [{ from: 'ok', to: '1' }, { from: '' }] }).skipped, 1);
  assert.throws(() => S.parsePortable('not json'), SyntaxError);
  assert.throws(() => S.parsePortable({ format: 'other', rules: [] }), /Unknown format/);
  assert.throws(() => S.parsePortable({ nope: 1 }), /Not a Word Replacer rules file/);
  assert.throws(() => S.parsePortable({ version: 2, rules: [] }), /newer version/);
  assert.equal(S.parsePortable('{"version": "edition"}').rules[0].from, 'version', 'just a word in a simple map');
});

test('the bundled extension/rules.json holds the 3 example rules (one per match mode, switched off)', () => {
  const text = fs.readFileSync(path.join(__dirname, '../../extension/rules.json'), 'utf8');
  const parsed = S.parsePortable(text);
  assert.equal(parsed.skipped, 0);
  assert.deepEqual(parsed.rules.map((r) => [r.from, r.to, r.match, r.enabled]), [
    ['color', 'colour', 'anywhere', false],
    ['organize', 'organise', 'wordStart', false],
    ['gray', 'grey', 'wholeWord', false],
  ]);
});

test('sha256Hex produces a stable hex digest', async () => {
  assert.equal(await S.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('settings stored by version 1.0.0 keep loading unchanged', async () => {
  // Never edit this data: it is what users have. A new format has to convert it, not drop it.
  const stored = {
    schemaVersion: 1,
    enabled: false,
    surfaces: { title: true, tooltips: false, placeholders: true, buttonLabels: true, altText: false },
    disabledSites: ['example.com', 'mail.example.org'],
    rules: [
      { id: 'a', from: 'apple', to: 'A1', match: 'anywhere', enabled: true },
      { id: 'b', from: 'New York', to: '', match: 'wholeWord', enabled: false },
      { id: 'c', from: 'cà phê', to: 'coffee', match: 'wordStart', enabled: true },
    ],
  };
  fakeStorage({ 'wr.settings': stored });
  assert.deepEqual(await S.loadSettings(), stored);
});

test('changes made at the same moment are all kept', async () => {
  fakeStorage();
  await Promise.all(['a', 'b', 'c'].map((from) => addRule(from)));
  assert.equal(words(await S.loadSettings()), 'a b c');
});

test('backups: once a day, always with a reason, never the same content twice', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T08:00:00Z') });
  const hour = 60 * 60 * 1000;
  const list = async () => (await S.listBackups()).map((b) => `${b.reason}: ${words(b.settings)}`);
  fakeStorage();

  await addRule('a');
  assert.deepEqual(await list(), [], 'nothing was stored before');
  t.mock.timers.tick(hour);
  await addRule('b');
  t.mock.timers.tick(hour);
  await addRule('c');
  assert.deepEqual(await list(), ['daily: a']);
  t.mock.timers.tick(hour);
  await addRule('d', 'before an import');
  assert.deepEqual(await list(), ['before an import: a b c', 'daily: a']);
  t.mock.timers.tick(24 * hour);
  await addRule('e');
  assert.deepEqual((await list())[0], 'daily: a b c d');
  t.mock.timers.tick(hour);
  await S.backUp('before an update');
  t.mock.timers.tick(hour);
  await S.backUp('before an update');
  assert.deepEqual((await list()).slice(0, 2), ['before an update: a b c d e', 'daily: a b c d']);
});

test('a new version backs up before its first change, even when the browser announced no update', async () => {
  fakeStorage();
  for (const from of ['a', 'b', 'c']) await addRule(from);
  fakeStorage(await chrome.storage.local.get(null), '1.2.0');
  for (const from of ['d', 'e']) await addRule(from);
  const list = (await S.listBackups()).map((b) => `${b.version} ${b.reason}: ${words(b.settings)}`);
  assert.deepEqual(list, ['1.2.0 before an update: a b c', '1.1.0 daily: a']);
});

test('a backup made while the clock was wrong neither stops new backups nor floods the list', async () => {
  fakeStorage({ 'wr.backup.2099-01-01T00:00:00.000Z': { reason: 'daily', version: '1.1.0', settings: { rules: [] } } });
  for (const from of ['a', 'b', 'c']) await addRule(from);
  assert.deepEqual((await S.listBackups()).map((b) => words(b.settings)), ['', 'a']);
});

test('any backup can be restored, even the oldest of a full list, and restoring can be undone', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T08:00:00Z') });
  fakeStorage();
  for (let i = 0; i < 60; i++) {
    t.mock.timers.tick(1000);
    await addRule(`w${i}`, 'before an import');
  }
  const before = await S.loadSettings();
  const backups = await S.listBackups();
  assert.equal(backups.length, 50);
  t.mock.timers.tick(1000);
  await S.restoreBackup(backups.at(-1).id);
  assert.equal(words(await S.loadSettings()), words(backups.at(-1).settings));

  t.mock.timers.tick(1000);
  const [undo] = await S.listBackups();
  assert.equal(undo.reason, 'before a restore');
  await S.restoreBackup(undo.id);
  assert.deepEqual(await S.loadSettings(), before);
  await assert.rejects(S.restoreBackup('wr.backup.gone'), /no longer exists/);
  assert.deepEqual(await S.loadSettings(), before);
});

test('very large backups never fill the storage', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T08:00:00Z') });
  const rules = Array.from({ length: 3000 }, (_, i) => ({ id: `r${i}`, from: `word${i}`, to: 'x'.repeat(500) }));
  fakeStorage({ 'wr.settings': S.sanitizeSettings({ rules }) }); // about 1.7 MB each
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(1000);
    await addRule(`extra${i}`, 'before an import');
  }
  assert.equal((await S.listBackups()).length, 2);
});
