#!/usr/bin/env bash
set -euo pipefail
directory=${1:?Give the directory with the vault binaries}
team=${APPLE_TEAM_ID:?Set the signing team}
[[ "$team" =~ ^[A-Z0-9]{10}$ ]]
keychain="${CSC_KEYCHAIN:-$(security default-keychain | tr -d '"' | sed 's/^ *//')}"
identity=$(security find-identity -v -p codesigning "$keychain" | awk -v team="($team)" '/Developer ID Application/ && index($0, team) {print $2}' | sort -u)
[[ "$identity" =~ ^[A-F0-9]{40}$ ]] || { echo 'Expected one Developer ID Application identity for the configured team.' >&2; exit 1; }
for name in av av-iroh; do
  codesign --force --timestamp --options runtime --identifier "$name" --sign "$identity" "$directory/$name"
  codesign --verify --strict -R "=anchor apple generic and certificate leaf[subject.OU] = \"$team\" and identifier \"$name\"" "$directory/$name"
done
if [[ "${2:-}" == --notarize ]]; then
  archive=$(mktemp -d)/vault.zip
  trap 'rm "$archive"; rmdir "$(dirname "$archive")"' EXIT
  ditto -c -k --keepParent "$directory" "$archive"
  xcrun notarytool submit "$archive" --apple-id "$APPLE_ID" --team-id "$team" --password "$APPLE_APP_SPECIFIC_PASSWORD" --wait --output-format json |
    node -e 'const result = JSON.parse(require("node:fs").readFileSync(0, "utf8")); if (result.status !== "Accepted") throw new Error("Notarization failed for submission " + result.id)'
fi
