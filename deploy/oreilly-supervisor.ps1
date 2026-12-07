$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeOreilly'
$env:OREILLY_SERVICE_CONFIG="$root\service.json"
Set-Location 'C:\parts-oreilly'
while($true){
 foreach($name in @('service.log','service-error.log')){$file=Join-Path $root $name;if((Test-Path $file) -and (Get-Item $file).Length -gt 5MB){Move-Item $file ($file+'.previous') -Force}}
 # Preserve Chrome and its cookies across Node restarts. The service adopts it.
 $p=Start-Process 'C:\Program Files\nodejs\node.exe' -ArgumentList 'C:\parts-oreilly\oreilly-service.cjs' -WorkingDirectory 'C:\parts-oreilly' -RedirectStandardOutput "$root\service.log" -RedirectStandardError "$root\service-error.log" -PassThru
 $p.PriorityClass='Normal';$p.WaitForExit();Start-Sleep -Seconds 15
}
