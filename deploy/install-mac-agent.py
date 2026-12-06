#!/usr/bin/env python3
"""Install a non-restarting, native headed service into the cloud user's GUI session.

Requires the package already copied to /opt/parts-api and npm ci completed.
Does not enable screen sharing, create a GUI login, or copy browser cookies.
"""
import argparse
import os
import pathlib
import platform
import plistlib
import pwd
import secrets
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--remote-user', default='ec2-user')
args = parser.parse_args()
if (platform.system() != 'Darwin' or platform.machine() != 'arm64'
        or os.getuid() == 0 or not os.environ.get('SSH_CONNECTION')
        or pwd.getpwuid(os.getuid()).pw_name != args.remote_user):
    raise SystemExit('Run over SSH as the specified unprivileged user on the dedicated Apple silicon cloud Mac')
domain = f'gui/{os.getuid()}'
if subprocess.run(['launchctl', 'print', domain], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
    raise SystemExit('No GUI session for this user. Complete the remote GUI login first; do not run Chrome as root.')
root = pathlib.Path('/opt/parts-api')
if not (root / 'node_modules/puppeteer-core/package.json').is_file():
    raise SystemExit('Copy the package to /opt/parts-api and run npm ci first')
data = pathlib.Path.home() / 'parts-api-data'
data.mkdir(mode=0o700, exist_ok=True)
data.chmod(0o700)
env = data / 'service.env'
if not env.exists():
    fd = os.open(env, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as out:
        out.write(f'PARTS_API_TOKEN={secrets.token_hex(32)}\n')
env.chmod(0o600)
wrapper = data / 'start.sh'
wrapper.write_text('''#!/bin/bash
set -euo pipefail
set -a
source "$HOME/parts-api-data/service.env"
set +a
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export PARTS_DATA_DIR="$HOME/parts-api-data"
export BIND_ADDRESS=127.0.0.1
cd /opt/parts-api
exec /usr/local/bin/node server.cjs
''')
wrapper.chmod(0o700)
label = 'com.airstrike.parts-api'
target = pathlib.Path.home() / f'Library/LaunchAgents/{label}.plist'
target.parent.mkdir(parents=True, exist_ok=True)
agent = {'Label': label, 'ProgramArguments': ['/bin/bash', str(wrapper)],
         'RunAtLoad': True, 'KeepAlive': False, 'WorkingDirectory': str(root),
         'StandardOutPath': str(data / 'service.log'), 'StandardErrorPath': str(data / 'service-error.log'),
         'EnvironmentVariables': {'HOME': str(pathlib.Path.home())},
         'LimitLoadToSessionType': 'Aqua'}
target.write_bytes(plistlib.dumps(agent))
target.chmod(0o600)
# Explicit invocation restarts once; no automatic retry loop after a challenge.
subprocess.run(['launchctl', 'bootout', f'{domain}/{label}'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
subprocess.run(['launchctl', 'bootstrap', domain, str(target)], check=True)
print('Mac agent started. API and Chrome debugger remain on loopback; token not printed.')
