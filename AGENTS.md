# Instructions for AI agents

YAExtension is the owner's personal all-in-one browser extension for Vivaldi (Chromium, Manifest V3).
Useful small tools are rebuilt here as parts of one extension, so that only this one has to be
installed. More tools will follow.

This file is the only documentation. Keep it short and true: update it in the same commit as the
change it describes. The owner removed `README.md` and `MANUAL.md` on purpose; do not bring them back.

## 1. Network: a tool never talks outside its own site

The owner wants the extension to be quiet on the network: the website that is open must explain every
request. This comes before any feature.

- A tool made for one website runs only on that site and sends requests only **from** that site **to**
  that same site. That means one exact `https` host: `leetcode.com` does not include `leetcode.cn`,
  or a subdomain.
- A tool that runs on every website (Word Replacer) sends nothing at all.
- `extension/core/site-request.js` is the only file that may send a request. It refuses when the page
  or the target is another site, and it does not follow redirects. Do not cause traffic in any other
  way either: no remote images, scripts, fonts or frames, and no opening of websites.
- The popup, the options page and the background worker cannot send anything, because the content
  security policy in `manifest.json` blocks it. Never loosen that policy.
- No analytics, error reports, update checks, browser sync or third-party services.
- Ask only for what is needed, when it is needed: once per page or click, no polling, and nothing
  while the tool's switch is off.
- If a feature cannot work within these rules, stop and ask the owner. Say which host, what is sent
  and when. Never work around the rule, and never disguise a request.
- The rule covers your own work on this computer too. Tests use local stubs, and their browsers are
  offline. Do not open websites with an automated browser or call their APIs to try something out,
  unless the owner agreed to it for the task at hand.

Checked by `test/unit/network-rules.test.js` and `test/e2e/network.test.js`. If one fails, fix the
code, not the test.

## 2. The owner's data survives every change

Everything is in `chrome.storage.local`, which belongs to the extension ID:

| Key | Content |
|---|---|
| `wr.settings` | Word rules, disabled websites, where to replace. The only data that cannot be recreated. |
| `wr.backup.<time>` | Automatic copies of `wr.settings`: once a day, before the first change by a new version, and before every update, import and restore. At most 50, and 4 MB together. |
| `wr.features` | Switches of the extra tools. A missing entry means on. |
| `wr.bundledRulesHash` | Which version of `extension/rules.json` was seen last. |
| `wr.setUpVersion` | The version that was set up last. The browser does not always announce an update. |

- Never change `key` in `manifest.json` (it fixes the extension ID) and never rename a storage key.
  Either one makes all rules disappear.
- The extension was called Word Replacer first, which is now its first tool. These old names must stay:
  the `wr.` storage keys, the export format `vivaldi-word-replacer`, and the output folder
  `word-replacer` with its marker file, because Vivaldi loads the extension from that folder.
- Change settings only with `WRSettings.updateSettings()`. It holds a lock, so changes cannot
  overwrite each other, and it makes the backups. Before replacing a lot at once, pass a reason, which
  forces a backup. The only exception is `saveNowSync()` in the options page, for closing the tab.
- `sanitizeSettings()` drops what it finds invalid, so stricter validation deletes existing rules.
  Convert old data instead. For a new format, raise `SCHEMA_VERSION` (or `PORTABLE_VERSION` for
  exported files) and keep reading every older version. The test with data from version 1.0.0 must
  stay as it is and keep passing.
- A new tool stores its data under its own key, `wr.<tool>`, never inside `wr.settings`.
- **The GitHub repository and its releases are public.** Never commit the owner's words, exported rule files, company
  names, internal links or account details. `extension/rules.json` holds only 3 neutral examples, all
  switched off, and tests use neutral words.

## 3. Layout

```
extension/                 the folder that is loaded in Vivaldi; plain scripts, no build step
  manifest.json            extension ID, permissions, which script runs on which site
  core/background.js       the only background worker: sets up the tools, updates open tabs
  core/features.js         list of the tools for one website, and their switches
  core/site-request.js     the only way to send a request
  popup/                   toolbar popup: Word Replacer and the tools of the current website
  options/                 settings page: one tab per tool
  features/word-replacer/  engine (matching), settings (data and backups), content and shadow-hook
                           (in pages), background (menus, badge), options (its settings tab)
  features/leetcode/       api (questions to LeetCode), content (dislike count), popup (copy buttons)
  rules.json               example rules for a first install
make-extension-*, scripts/ build the ZIP and the folder to load; release.sh publishes a new version
.github/workflows/         tests every pull request, releases after a merge into main
test/                      unit (Node), e2e (Playwright, offline), smoke (real Vivaldi)
```

Every file starts with a comment that says what it is for, and every function has a short one. The
detailed design notes of Word Replacer are in the old README: `git show 46dc76c:README.md` (its paths
have changed since).

## 4. Adding a tool

The popup shows only what works on the current website. Everything that can be configured is on the
settings page, where every tool has a tab.

1. Check the licence of the original. Without one, do not copy code: rebuild the idea.
2. Put the code in `extension/features/<name>/`, each file wrapped in a function, with shared names on
   `globalThis.WR…`.
3. Add a `content_scripts` entry for one exact site to `manifest.json`: first `core/features.js`, then
   `core/site-request.js` if it needs requests, then the tool.
4. Add it to `TOOLS` in `core/features.js`: name, site, switches. Its settings tab, and its switches in
   the popup on its own website, then appear by themselves. For buttons in the popup, add a hidden
   section to `popup/popup.html` and a `features/<name>/popup.js` with `init(tab)`, called from
   `popup/popup.js`, that shows it only where it works.
5. Obey the switch at once. Clean up the page when a newer copy starts or the extension goes away,
   because open tabs get the scripts again after every reload. `features/leetcode/content.js` is the
   example to follow.
6. Background code is loaded in `core/background.js`, with its own `setup()` and `.catch()`, so one
   broken tool cannot stop the others.
7. Add an E2E test with a stub of the site (see `test/e2e/leetcode.test.js`) and a line to the check
   by hand in section 6.

## 5. Word Replacer: keep these

- Change only text and a few display attributes, in place. Never add, wrap or remove page elements.
- Never touch scripts, styles, templates, typed text, editors (`contenteditable`, `designMode`), the
  value of a named submit button, or what an `<option>` submits.
- The default match mode is `anywhere`.
- Settings change only when the owner does something. A first install is the only time they are filled in.
- `*.cmd` and `*.ps1` stay ASCII with CRLF line endings, or Windows PowerShell misreads them.

## 6. Commands

```bash
npm install && npx playwright install chromium   # once; downloads the test tools
npm run test:all        # unit + E2E, about half a minute
npm run test:vivaldi    # Word Replacer in the real Vivaldi, from WSL, with a throwaway profile
```

**Release:** merging into `main` does it. When `version` in `manifest.json` is new, GitHub Actions runs
the tests and publishes the release `v<version>` with `YAExtension-<version>.zip`. A merge that leaves
`extension/` alone publishes nothing. A pull request that changes `extension/` without a new version
fails.

**Install or update (the owner does this):** run `bash make-extension-ubuntu.sh` in WSL or Ubuntu, or
double-click `make-extension-windows.cmd`, or replace the files in the loaded folder with those from the
release ZIP. Then open `vivaldi://extensions` and click ⟳ on the extension. The first time: turn on Developer mode, click **Load unpacked** and choose the folder that
the script shows. Never click **Remove**: that deletes the rules and their backups.

**Check by hand on the real site (the owner does this after a change to the LeetCode tools):**

1. Open a problem on leetcode.com. A number appears next to the thumbs-down.
2. Click ⇄ → **Copy Markdown link**. The link appears in the box, and pasting gives the same text.
3. While signed in, click **Copy latest submission link** and compare it with the newest submission.

## 7. Working and handing over

- Start with this file, `git status` and `git log`. Commit messages say what changed, why, and what
  was not verified.
- Never commit to `main`: use a branch and a pull request. Merge only when the owner asked for it and
  the checks have passed. Never request a reviewer: that sends an unwanted e-mail.
- **This repository uses the GitHub account `sidexhustle`**, set up in its own Git config, with an e-mail
  address that is safe to publish. Another AI on this computer uses another account. So never run
  `gh auth switch`, `gh auth login`, `gh auth logout` or `git config --global`. Git already uses the right
  account here; give `gh` the right one for a single command, and never print the token:
  `GH_TOKEN="$(gh auth token --user sidexhustle)" gh pr list`
- End commit messages with `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.
- Raise `version` in `manifest.json` whenever `extension/` changes. The backup before an update and the
  setup of a new version depend on it.
- Done means: `npm run test:all` passes, a fixed bug has a test that failed before, this file is up to
  date, everything is committed, temporary files are gone, and the owner knows what to check by hand.

## 8. Known risks

- **Removing the extension or losing the browser profile deletes the rules and all backups.** Only an
  exported file survives (**Settings → Export rules**). Doing that automatically would need a new
  permission.
- **The build script replaces the whole folder that Vivaldi loads**, including anything the owner put
  there, such as a `rules.json` with real words.
- **LeetCode can change its page or its API at any time.** The stubs cannot notice that; the tools
  then show nothing or an error. Ask the owner for the HTML around the like button and compare it with
  the selectors in `features/leetcode/content.js`.
- **Never confirmed on the real site:** the latest submission link while signed in, and all LeetCode
  requests since they go through `site-request.js` (version 1.1.0).
- **The extension can read every website**, because Word Replacer needs that. Anyone who reviews it
  sees this permission. Where extensions need an approval, combining tools does not replace it.
- **All tools share one extension.** A mistake in `manifest.json` or `core/` stops all of them, so run
  the tests before the owner reloads it.
- **Closing the options page during a save** writes without the lock. A change made elsewhere in that
  same moment could be lost.
- **GitHub Actions tests against stubs only.** It cannot notice a problem on the real LeetCode or in the
  real Vivaldi (`npm run test:vivaldi` runs only on the owner's computer).
