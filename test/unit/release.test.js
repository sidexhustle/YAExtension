/**
 * release.test.js — Tests of scripts/release.sh, which CI runs after a merge into main.
 *
 * Purpose: a new version is published once, with the ZIP of the extension; a merge that leaves
 * extension/ alone publishes nothing; a changed extension/ without a new version fails. Works in a
 * temporary Git repository with a fake `gh`, so a test can never publish anything.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

/** A temporary repository with everything release.sh needs, and helpers to change and run it. */
function repository(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-release-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'project');
  for (const item of ['extension', 'make-extension-ubuntu.sh', 'scripts/release.sh']) {
    fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
  }
  // The fake gh writes down its arguments and keeps the ZIP it was given.
  const published = path.join(tmp, 'published');
  fs.mkdirSync(path.join(tmp, 'bin'));
  fs.writeFileSync(
    path.join(tmp, 'bin', 'gh'),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${published}'\nfor a in "$@"; do case "$a" in *.zip) cp "$a" '${published}.zip';; esac; done\n`,
    { mode: 0o755 }
  );
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  const manifest = path.join(dir, 'extension', 'manifest.json');
  const repo = {
    commit() {
      git('add', '-A');
      git('commit', '-qm', 'change');
    },
    tag: (name) => git('tag', name),
    write: (file, text) => fs.writeFileSync(path.join(dir, file), text),
    setVersion(version) {
      fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, 'utf8')), version }));
    },
    run(mode) {
      fs.rmSync(published, { force: true });
      const env = { ...process.env, PATH: `${tmp}/bin:${process.env.PATH}` };
      const r = spawnSync('bash', ['scripts/release.sh', mode], { cwd: dir, encoding: 'utf8', env });
      const gh = fs.existsSync(published) ? fs.readFileSync(published, 'utf8').split('\n') : null;
      return { status: r.status, output: r.stdout + r.stderr, gh };
    },
    zip: `${published}.zip`,
  };
  git('init', '-q');
  repo.setVersion('7.8.9');
  repo.commit();
  return repo;
}

test('a new version is published once, with the ZIP of the extension', (t) => {
  const repo = repository(t);
  assert.equal(repo.run('check').gh, null, 'a check never publishes');
  const first = repo.run('publish');
  assert.equal(first.status, 0, first.output);
  assert.deepEqual(first.gh.slice(0, 3), ['release', 'create', 'v7.8.9']);
  assert.match(first.gh[3], /\/YAExtension-7\.8\.9\.zip$/);
  const listing = execFileSync('python3', ['-m', 'zipfile', '-l', repo.zip], { encoding: 'utf8' });
  assert.match(listing, /^manifest\.json /m, 'the manifest is at the root of the ZIP');

  repo.tag('v7.8.9'); // what GitHub does with the release
  repo.write('AGENTS.md', 'only the documentation changed');
  repo.commit();
  const second = repo.run('publish');
  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /nothing to release/);
  assert.equal(second.gh, null);
});

test('a changed extension needs a new version', (t) => {
  const repo = repository(t);
  repo.tag('v7.8.9');
  repo.write('extension/rules.json', '[]');
  repo.commit();
  for (const mode of ['check', 'publish']) {
    const r = repo.run(mode);
    assert.equal(r.status, 1);
    assert.match(r.output, /Raise "version"/);
    assert.equal(r.gh, null);
  }
  repo.setVersion('7.9.0');
  repo.commit();
  assert.equal(repo.run('check').status, 0);
  assert.equal(repo.run('publish').gh[2], 'v7.9.0');
});
