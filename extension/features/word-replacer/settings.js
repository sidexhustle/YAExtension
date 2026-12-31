/**
 * settings.js — Settings schema, persistence and the portable rules-file format.
 *
 * Purpose: one place that knows how settings look, how they are sanitized, loaded from and
 * saved to chrome.storage.local (with automatic backups), how sites are disabled, and how rules
 * are exported/imported (the same JSON format as the bundled extension/rules.json, used to move
 * rules between machines).
 * Loaded as a classic script (globalThis.WRSettings) by the content script, popup, options page
 * and background worker, and via require() by the Node unit tests.
 */
(function (root, factory) {
  const engine = root.WREngine || (typeof require === 'function' ? require('./engine.js') : null);
  const api = factory(engine);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WRSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  const STORAGE_KEY = 'wr.settings';
  const BUNDLED_HASH_KEY = 'wr.bundledRulesHash';
  const BACKUP_PREFIX = 'wr.backup.'; // + ISO time
  const MAX_BACKUPS = 50;
  const MAX_BACKUP_CHARS = 4_000_000; // chrome.storage.local holds 10 MB in total
  const DAY_MS = 24 * 60 * 60 * 1000;
  const SCHEMA_VERSION = 1;
  const PORTABLE_FORMAT = 'vivaldi-word-replacer';
  const PORTABLE_VERSION = 1;
  const SURFACE_KEYS = Object.freeze(['title', 'tooltips', 'placeholders', 'buttonLabels', 'altText']);

  /**
   * Returns a fresh default settings object.
   * @returns {{schemaVersion:number, enabled:boolean, surfaces:Record<string,boolean>, disabledSites:string[], rules:object[]}}
   */
  function defaultSettings() {
    return {
      schemaVersion: SCHEMA_VERSION,
      enabled: true,
      surfaces: Object.fromEntries(SURFACE_KEYS.map((k) => [k, true])),
      disabledSites: [],
      rules: [],
    };
  }

  /**
   * Creates a reasonably unique id for a rule.
   * @returns {string}
   */
  function makeRuleId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      try { return crypto.randomUUID(); } catch (_) { /* insecure context */ }
    }
    return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /**
   * Normalizes user input into a site key: lowercase hostname without "www.", port or path.
   * @param {unknown} input e.g. "https://www.Example.com/news" or "mail.google.com"
   * @returns {string} '' when the input is not a usable hostname
   */
  function normalizeSite(input) {
    let s = String(input ?? '').trim().toLowerCase();
    if (!s) return '';
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^\*\./, '');
    s = s.replace(/^www\./, '').replace(/\.$/, '');
    return /^[a-z0-9.-]+$/.test(s) || /^\[[0-9a-f:]+\]$/.test(s) ? s : '';
  }

  /**
   * Hostname of an http(s) URL; '' for pages that cannot be switched per site.
   * @param {string} url
   * @returns {string}
   */
  function siteHostname(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : '';
    } catch (_) {
      return '';
    }
  }

  /**
   * Disabled-site entries that cover a hostname: the site itself or one of its parent domains
   * (e.g. "google.com" covers "mail.google.com").
   * @param {{disabledSites?: string[]}} settings
   * @param {string} hostname
   * @returns {string[]}
   */
  function matchingSites(settings, hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!host || !settings || !Array.isArray(settings.disabledSites)) return [];
    return settings.disabledSites.filter((site) => host === site || host.endsWith('.' + site));
  }

  /**
   * True when the hostname equals a disabled site or is one of its subdomains.
   * @param {{disabledSites?: string[]}} settings
   * @param {string} hostname
   * @returns {boolean}
   */
  function isSiteDisabled(settings, hostname) {
    return matchingSites(settings, hostname).length > 0;
  }

  /**
   * Turns a website off (adds its site key, unless a parent domain already covers it) or back on
   * (removes every entry that covers it). Shared by the popup and the right-click menu.
   * @param {string[]} disabledSites current list
   * @param {string} hostname the website's hostname, e.g. "www.example.com"
   * @param {boolean} disabled true = turn off on that site, false = turn back on
   * @returns {string[]} new list
   */
  function setSiteDisabled(disabledSites, hostname, disabled) {
    const list = Array.isArray(disabledSites) ? disabledSites.slice() : [];
    if (disabled) {
      const site = normalizeSite(hostname);
      if (site && !isSiteDisabled({ disabledSites: list }, hostname)) list.push(site);
      return list;
    }
    const covering = new Set(matchingSites({ disabledSites: list }, hostname));
    return list.filter((site) => !covering.has(site));
  }

  /**
   * Sanitizes a list of rules: normalizes fields, drops invalid ones, assigns missing/duplicate ids.
   * @param {unknown} rules
   * @returns {object[]}
   */
  function sanitizeRules(rules) {
    const ids = new Set();
    const out = [];
    for (const raw of Array.isArray(rules) ? rules : []) {
      const rule = Engine.normalizeRule(raw);
      if (Engine.validateRule(rule)) continue;
      if (!rule.id || ids.has(rule.id)) rule.id = makeRuleId();
      ids.add(rule.id);
      out.push(rule);
    }
    return out;
  }

  /**
   * Returns a complete, valid settings object built from possibly partial/invalid input.
   * @param {unknown} raw
   * @returns {ReturnType<typeof defaultSettings>}
   */
  function sanitizeSettings(raw) {
    const base = defaultSettings();
    const src = raw && typeof raw === 'object' ? raw : {};
    if (typeof src.enabled === 'boolean') base.enabled = src.enabled;
    if (src.surfaces && typeof src.surfaces === 'object') {
      for (const k of SURFACE_KEYS) if (typeof src.surfaces[k] === 'boolean') base.surfaces[k] = src.surfaces[k];
    }
    if (Array.isArray(src.disabledSites)) {
      base.disabledSites = [...new Set(src.disabledSites.map(normalizeSite).filter(Boolean))];
    }
    base.rules = sanitizeRules(src.rules);
    return base;
  }

  /**
   * True when settings were already stored (used to seed defaults only on first install).
   * @returns {Promise<boolean>}
   */
  async function hasStoredSettings() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return Boolean(data && data[STORAGE_KEY]);
  }

  /**
   * Loads settings from chrome.storage.local (sanitized, defaults filled in).
   * @returns {Promise<ReturnType<typeof defaultSettings>>}
   */
  async function loadSettings() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return sanitizeSettings(data && data[STORAGE_KEY]);
  }

  /**
   * The backups in a full storage read, newest first. Each has its own key, so a damaged one cannot
   * affect the others, and adding one is a small change (every open page is told about changes).
   * @param {Record<string, any>} data
   * @returns {{id: string, savedAt: number, reason: string, version: string, settings: object}[]}
   */
  function backupsIn(data) {
    return Object.keys(data)
      .filter((key) => key.startsWith(BACKUP_PREFIX) && data[key] && data[key].settings)
      .sort()
      .reverse()
      .map((id) => ({ id, savedAt: Date.parse(id.slice(BACKUP_PREFIX.length)), ...data[id] }));
  }

  /**
   * Why `stored` needs a new backup now, or '' when it does not: a given reason, a new version of the
   * extension that has not made one yet (the browser does not always announce an update), or the
   * newest one is a day old. Never the same content twice in a row. Backups dated more than a day
   * ahead do not count (the clock was wrong then).
   */
  function backupReason(stored, backups, reason) {
    const newest = backups.find((b) => b.savedAt < Date.now() + DAY_MS);
    if (!stored || (newest && JSON.stringify(newest.settings) === JSON.stringify(stored))) return '';
    if (reason) return reason;
    if (newest && newest.version !== chrome.runtime.getManifest().version) return 'before an update';
    return !newest || Date.now() - newest.savedAt >= DAY_MS ? 'daily' : '';
  }

  /** Ids of the oldest backups beyond the limits. The newest one always stays. */
  function surplusBackups(backups) {
    let size = 0;
    return backups
      .filter((b, i) => {
        size += JSON.stringify(b.settings).length;
        return i > 0 && (i >= MAX_BACKUPS || size > MAX_BACKUP_CHARS);
      })
      .map((b) => b.id);
  }

  /**
   * The one place that writes settings. Holds a lock shared by the popup, the options page and the
   * background worker, so two changes can never overwrite each other. The new settings and the
   * backup of the previous ones (when due) are written in a single step.
   * @param {string|undefined} reason see backupReason
   * @param {(stored: any, backups: object[]) => any} change returns the new settings, or undefined to keep them
   */
  function changeStored(reason, change) {
    return navigator.locks.request(STORAGE_KEY, async () => {
      const data = await chrome.storage.local.get(null);
      const stored = data[STORAGE_KEY];
      const backups = backupsIn(data);
      const next = await change(stored, backups);
      const items = next ? { [STORAGE_KEY]: next } : {};
      const why = backupReason(stored, backups, reason);
      if (why) {
        let time = Date.now();
        while (BACKUP_PREFIX + new Date(time).toISOString() in data) time++; // never overwrite one
        const id = BACKUP_PREFIX + new Date(time).toISOString();
        items[id] = { reason: why, version: chrome.runtime.getManifest().version, settings: stored };
        backups.unshift({ id, ...items[id] });
      }
      if (Object.keys(items).length > 0) await chrome.storage.local.set(items);
      const surplus = surplusBackups(backups);
      if (surplus.length > 0) await chrome.storage.local.remove(surplus);
      return next;
    });
  }

  /**
   * Changes the settings: loads them, lets `mutator` change them, saves the result. Every change must
   * go through here. `mutator` must not call updateSettings itself: it would wait for its own lock.
   * @param {(s: object) => (object|void|Promise<object|void>)} mutator mutate in place or return a new object
   * @param {string} [reason] always back up first, with this label (e.g. "before an import"); use it
   *   before replacing a lot at once
   * @returns {Promise<ReturnType<typeof defaultSettings>>} the saved (sanitized) settings
   */
  function updateSettings(mutator, reason) {
    return changeStored(reason, async (stored) => {
      const current = sanitizeSettings(stored);
      const result = await mutator(current);
      return sanitizeSettings(result && typeof result === 'object' ? result : current);
    });
  }

  /** Lists the automatic backups, newest first. */
  async function listBackups() {
    return backupsIn(await chrome.storage.local.get(null));
  }

  /** Backs up the settings exactly as they are stored now, if due (see backupReason). */
  function backUp(reason) {
    return changeStored(reason, () => undefined);
  }

  /**
   * Brings back a backup. The current settings are backed up first, so this can be undone too.
   * @param {string} id from listBackups()
   */
  function restoreBackup(id) {
    return changeStored('before a restore', (stored, backups) => {
      const backup = backups.find((b) => b.id === id);
      if (!backup) throw new Error('this backup no longer exists');
      return sanitizeSettings(backup.settings);
    });
  }

  /**
   * Inserts a rule or updates the existing rule with the same "find" text (ignoring case).
   * @param {object[]} rules
   * @param {object} rule
   * @returns {object[]} new array
   */
  function upsertRule(rules, rule) {
    const incoming = Engine.normalizeRule(rule);
    const key = Engine.ruleKey(incoming.from);
    const list = Array.isArray(rules) ? rules.slice() : [];
    const i = list.findIndex((r) => Engine.ruleKey(r.from) === key);
    if (i >= 0) list[i] = { ...list[i], to: incoming.to, match: incoming.match, enabled: incoming.enabled };
    else list.push({ ...incoming, id: incoming.id || makeRuleId() });
    return list;
  }

  /**
   * Merges incoming rules into existing ones (same "find" text → incoming wins; others appended).
   * @param {object[]} existing
   * @param {object[]} incoming
   * @returns {object[]}
   */
  function mergeRules(existing, incoming) {
    let list = Array.isArray(existing) ? existing.slice() : [];
    for (const rule of Array.isArray(incoming) ? incoming : []) list = upsertRule(list, { ...rule, id: '' });
    return list;
  }

  /**
   * Picks the machine-independent settings that travel inside a rules file.
   * (`enabled` is deliberately not portable: it is a per-machine on/off switch.)
   * @param {object} settings
   * @returns {{surfaces: object, disabledSites: string[]}}
   */
  function portableSettings(settings) {
    const s = sanitizeSettings(settings);
    return { surfaces: s.surfaces, disabledSites: s.disabledSites };
  }

  /**
   * Builds the portable JSON object used by Export and by extension/rules.json.
   * @param {object} settings
   * @returns {object}
   */
  function toPortable(settings) {
    const s = sanitizeSettings(settings);
    return {
      format: PORTABLE_FORMAT,
      version: PORTABLE_VERSION,
      rules: s.rules.map(({ from, to, match, enabled }) => ({ from, to, match, enabled })),
      settings: portableSettings(s),
    };
  }

  /**
   * Parses a rules file. Accepts the portable format, a plain array of rules, or a simple
   * { "find": "replacement" } map (handy for hand-editing).
   * @param {string|object} input JSON text or already-parsed value
   * @returns {{rules: object[], settings: object|null, skipped: number}}
   * @throws {Error} when the input is not valid JSON or not a recognised shape
   */
  function parsePortable(input) {
    const data = typeof input === 'string' ? JSON.parse(input) : input;
    let rawRules;
    let settings = null;
    if (Array.isArray(data)) {
      rawRules = data;
    } else if (data && typeof data === 'object' && Array.isArray(data.rules)) {
      if (data.format && data.format !== PORTABLE_FORMAT) throw new Error(`Unknown format "${data.format}"`);
      if (data.version > PORTABLE_VERSION) throw new Error('This file is from a newer version of the extension. Update it here first');
      rawRules = data.rules;
      if (data.settings && typeof data.settings === 'object') settings = portableSettings(data.settings);
    } else if (data && typeof data === 'object' && Object.values(data).every((v) => typeof v === 'string')) {
      rawRules = Object.entries(data).map(([from, to]) => ({ from, to }));
    } else {
      throw new Error('Not a Word Replacer rules file');
    }
    const rules = sanitizeRules(rawRules.map((r) => ({ ...r, id: '' })));
    return { rules, settings, skipped: rawRules.length - rules.length };
  }

  /**
   * SHA-256 hex digest of a string (used to notice when the bundled rules.json changed).
   * @param {string} text
   * @returns {Promise<string>}
   */
  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Reads and parses the rules.json file shipped inside the extension folder.
   * @returns {Promise<{hash: string, parsed: ReturnType<typeof parsePortable>}>}
   */
  async function fetchBundledRules() {
    const res = await fetch(chrome.runtime.getURL('rules.json'), { cache: 'no-store' });
    if (!res.ok) throw new Error(`rules.json: HTTP ${res.status}`);
    const text = await res.text();
    return { hash: await sha256Hex(text), parsed: parsePortable(text) };
  }

  return Object.freeze({
    STORAGE_KEY,
    BUNDLED_HASH_KEY,
    BACKUP_PREFIX,
    SCHEMA_VERSION,
    PORTABLE_FORMAT,
    SURFACE_KEYS,
    defaultSettings,
    makeRuleId,
    normalizeSite,
    siteHostname,
    matchingSites,
    isSiteDisabled,
    setSiteDisabled,
    sanitizeRules,
    sanitizeSettings,
    hasStoredSettings,
    loadSettings,
    updateSettings,
    listBackups,
    backUp,
    restoreBackup,
    upsertRule,
    mergeRules,
    portableSettings,
    toPortable,
    parsePortable,
    sha256Hex,
    fetchBundledRules,
  });
});
