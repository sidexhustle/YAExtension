#!/usr/bin/env bash
# scripts/release.sh — Publishes a new version as a GitHub release with its ZIP. Run by CI after a
# merge into main (.github/workflows/release.yml), not by hand.
#
#   release.sh check     fails when extension/ changed but its version was released already
#   release.sh publish   same check, then creates the release v<version> with
#                        YAExtension-<version>.zip, unless there is nothing new to release
#
# The version is the one in extension/manifest.json.
# Needs: git with all tags, python3, and for publish: gh with GH_TOKEN.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

version="$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')"
tag="v$version"

if git rev-parse --quiet --verify "refs/tags/$tag" >/dev/null; then
  if git diff --quiet "$tag" HEAD -- extension; then
    echo "$tag is released already and extension/ has not changed: nothing to release."
    exit 0
  fi
  echo "Error: extension/ changed since $tag. Raise \"version\" in extension/manifest.json." >&2
  exit 1
fi
echo "$tag is new."
[ "${1:-check}" = publish ] || exit 0

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
WR_NO_CLIPBOARD=1 bash make-extension-ubuntu.sh "$out" >/dev/null
zip="$out/YAExtension-$version.zip"
mv "$out/YAExtension.zip" "$zip"

notes="Download **YAExtension-$version.zip** below and extract it.

- **Update:** replace the files in the folder that Vivaldi loads with the extracted ones, then click ⟳ on the extension in \`vivaldi://extensions\`. Do not click Remove: that deletes your rules.
- **First install:** in \`vivaldi://extensions\`, turn on Developer mode, click Load unpacked and choose the extracted folder. Keep that folder."
gh release create "$tag" "$zip" --target "$(git rev-parse HEAD)" --title "YAExtension $version" --notes "$notes" --generate-notes
