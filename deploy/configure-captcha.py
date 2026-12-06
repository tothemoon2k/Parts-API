#!/usr/bin/env python3
"""Install the private local 2Captcha key on the existing test VM and activate it."""
import json,pathlib,re,subprocess

root=pathlib.Path(__file__).resolve().parents[1]/'.context/parts-cloud'
def read_env(file):return dict(line.strip().split('=',1) for line in file.read_text().splitlines() if '=' in line and not line.lstrip().startswith('#'))
key=read_env(root/'twocaptcha.env').get('TWOCAPTCHA_API_KEY','').strip()
if not re.fullmatch(r'[A-Za-z0-9_-]{16,512}',key):raise SystemExit('Set a valid TWOCAPTCHA_API_KEY in the private twocaptcha.env file first.')
env=read_env(root/'service.env');env['TWOCAPTCHA_API_KEY']=key
file=root/'service.env';file.write_text('\n'.join(k+'='+v for k,v in env.items())+'\n');file.chmod(0o600)
d=json.loads((root/'deployment.json').read_text());opts=['-i',str(root/'ssh-key.pem'),'-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+str(root/'known_hosts')];host='ubuntu@'+d['publicIp']
subprocess.run(['scp',*opts,str(file),host+':/home/ubuntu/service.env'],check=True)
subprocess.run(['ssh',*opts,host,'sudo install -m 600 /home/ubuntu/service.env /etc/parts-api/service.env && rm /home/ubuntu/service.env && sudo systemctl reset-failed parts-api && sudo systemctl restart parts-api'],check=True)
print('2Captcha configured; cloud pool preparation restarted. No credentials printed.')
