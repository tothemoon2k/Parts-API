#!/usr/bin/env python3
"""Operate the private deployment through SSH; never print the API token."""
import argparse, json, pathlib, re, shlex, subprocess, sys

parser=argparse.ArgumentParser()
parser.add_argument('action',choices=['status','lookup','logs'])
parser.add_argument('--plate',default='LHZ2641')
parser.add_argument('--state',default='NC')
parser.add_argument('--component',default='alternator')
parser.add_argument('--deployment-dir',type=pathlib.Path,default=pathlib.Path(__file__).resolve().parents[1]/'.context/parts-cloud')
args=parser.parse_args();d=json.loads((args.deployment_dir/'deployment.json').read_text())
mac=d.get('platform')=='macos'
ssh_user=d.get('sshUser','ec2-user' if mac else 'ubuntu')
if not re.fullmatch(r'[a-zA-Z_][a-zA-Z0-9_.-]*',ssh_user):
 raise SystemExit('Invalid deployment sshUser')
ssh=['ssh','-i',str(args.deployment_dir/'ssh-key.pem'),'-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+str(args.deployment_dir/'known_hosts'),'-o','ConnectTimeout=10',ssh_user+'@'+d['publicIp']]
if args.action=='logs':
 command='tail -n 50 ~/parts-api-data/service.log ~/parts-api-data/service-error.log' if mac else 'sudo journalctl -u parts-api --no-pager -n 50 -o cat'
 sys.exit(subprocess.call(ssh+[command]))
script='''import json,urllib.request,urllib.error,sys,pathlib
env_path=pathlib.Path.home()/'parts-api-data/service.env' if MAC else pathlib.Path('/etc/parts-api/service.env')
env=dict(line.strip().split('=',1) for line in env_path.open() if '=' in line)
payload=json.load(sys.stdin)
request=urllib.request.Request('http://127.0.0.1:8080'+payload['path'],data=json.dumps(payload['body']).encode() if payload.get('body') else None,headers={'Authorization':'Bearer '+env['PARTS_API_TOKEN'],'Content-Type':'application/json'})
try:
 with urllib.request.urlopen(request,timeout=15) as response: print(response.read().decode())
except urllib.error.HTTPError as error:
 print(error.read().decode());sys.exit(1)
'''.replace('if MAC else', 'if '+repr(mac)+' else')
payload={'path':'/readyz'} if args.action=='status' else {'path':'/v1/lookup','body':{'plate':args.plate,'state':args.state,'component':args.component}}
sys.exit(subprocess.run(ssh+[('' if mac else 'sudo ')+'/usr/bin/python3 -c '+shlex.quote(script)],input=json.dumps(payload),text=True).returncode)
