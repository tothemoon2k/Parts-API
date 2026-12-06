#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg xvfb xauth fonts-liberation
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --batch --yes --dearmor -o /etc/apt/keyrings/google-chrome.gpg
echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main' > /etc/apt/sources.list.d/google-chrome.list
apt-get update
apt-get install -y google-chrome-stable
# Ubuntu's AppArmor Chrome profile keeps the browser sandbox enabled.
task_node_version=$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c 'import json,sys;print(next(x["version"] for x in json.load(sys.stdin) if x["version"].startswith("v24.")))')
cd /tmp
curl -fsSLO "https://nodejs.org/dist/${task_node_version}/node-${task_node_version}-linux-x64.tar.xz"
curl -fsSLO "https://nodejs.org/dist/${task_node_version}/SHASUMS256.txt"
grep " node-${task_node_version}-linux-x64.tar.xz$" SHASUMS256.txt | sha256sum -c -
tar -xJf "node-${task_node_version}-linux-x64.tar.xz" -C /usr/local --strip-components=1
id parts-api >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/parts-api --shell /usr/sbin/nologin parts-api
install -d -o parts-api -g parts-api -m 0700 /var/lib/parts-api
install -d -m 0755 /opt/parts-api /etc/parts-api
touch /var/lib/parts-api-bootstrap-ready
