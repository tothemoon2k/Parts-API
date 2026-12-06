#!/usr/bin/env python3
"""Run a diagnostic PowerShell file through SSM on the recorded Windows test VM."""
import argparse
import json
import pathlib
import subprocess
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('script', type=pathlib.Path)
parser.add_argument('--deployment-dir', type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[1]/'.context/parts-windows')
args = parser.parse_args()
deployment = json.loads((args.deployment_dir/'deployment.json').read_text())
def aws(*command):
    result = subprocess.run(['aws', '--region', deployment['region'], *command, '--output', 'json'], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return json.loads(result.stdout)
command = aws('ssm', 'send-command', '--instance-ids', deployment['instanceId'],
              '--document-name', 'AWS-RunPowerShellScript', '--timeout-seconds', '60',
              '--parameters', json.dumps({'commands':[args.script.read_text()], 'executionTimeout':['120']}))
identifier = command['Command']['CommandId']
print(json.dumps({'commandId': identifier}), flush=True)
for _ in range(60):
    try:
        result = aws('ssm', 'get-command-invocation', '--command-id', identifier, '--instance-id', deployment['instanceId'])
    except RuntimeError as error:
        if 'InvocationDoesNotExist' in str(error):
            time.sleep(2)
            continue
        raise
    if result['Status'] not in ('Pending', 'InProgress', 'Delayed'):
        print(json.dumps({k:result.get(k) for k in ('Status','ResponseCode','StandardOutputContent','StandardErrorContent')}, indent=2))
        raise SystemExit(0 if result['Status']=='Success' else 1)
    time.sleep(2)
raise SystemExit('Still running; inspect the recorded command ID before retrying.')
