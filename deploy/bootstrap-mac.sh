#!/bin/bash
# Run over SSH on the dedicated cloud Mac, never on the operator's Mac.
set -euo pipefail
[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || { echo 'Requires Apple silicon macOS' >&2; exit 1; }
task_remote_user=${1:-ec2-user}
[[ -n "${SSH_CONNECTION:-}" && "$(id -un)" == "$task_remote_user" && "$(id -u)" != 0 ]] || { echo 'Run over SSH as the specified remote Mac user, not root' >&2; exit 1; }

task_tmp=$(mktemp -d)
trap 'hdiutil detach "$task_tmp/chrome" >/dev/null 2>&1 || true; rm -rf "$task_tmp"' EXIT
curl --fail --silent --show-error --location --retry 2 \
  https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg -o "$task_tmp/chrome.dmg"
hdiutil attach "$task_tmp/chrome.dmg" -nobrowse -readonly -mountpoint "$task_tmp/chrome" >/dev/null
task_app="$task_tmp/chrome/Google Chrome.app"
codesign --verify --deep --strict "$task_app"
codesign -dv "$task_app" 2>&1 | grep -q '^TeamIdentifier=EQHXZ8M8AV$'
spctl --assess --type execute "$task_app"
sudo ditto "$task_app" '/Applications/Google Chrome.app'
hdiutil detach "$task_tmp/chrome" >/dev/null

task_node_version=$(curl -fsSL https://nodejs.org/dist/index.json | /usr/bin/python3 -c 'import json,sys;print(next(x["version"] for x in json.load(sys.stdin) if x["version"].startswith("v24.")))')
task_node_archive="node-${task_node_version}-darwin-arm64.tar.gz"
curl -fsSL "https://nodejs.org/dist/${task_node_version}/${task_node_archive}" -o "$task_tmp/$task_node_archive"
curl -fsSL "https://nodejs.org/dist/${task_node_version}/SHASUMS256.txt" -o "$task_tmp/SHASUMS256.txt"
(cd "$task_tmp"; grep " ${task_node_archive}$" SHASUMS256.txt | shasum -a 256 -c -)
sudo mkdir -p /usr/local /opt/parts-api
sudo tar -xzf "$task_tmp/$task_node_archive" -C /usr/local --strip-components=1
sudo chown "$task_remote_user:$(id -gn)" /opt/parts-api
mkdir -p "$HOME/parts-api-data"
chmod 700 "$HOME/parts-api-data"
/usr/local/bin/node --version
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --version
echo 'Prerequisites installed. Verify the remote user GUI login session before launching the service.'
