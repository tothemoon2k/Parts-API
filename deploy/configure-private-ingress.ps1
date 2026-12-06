# Run as SYSTEM after staging the tested server/http code and private TLS certificate.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeParts'
$dir="$root\ingress-tls"
if(!(Test-Path "$dir\worker.pfx")){throw 'Create the private ingress certificate first'}
& 'C:\Program Files\nodejs\node.exe' -e "require('node:tls').createSecureContext({pfx:require('node:fs').readFileSync('C:/ProgramData/AirstrikeParts/ingress-tls/worker.pfx'),passphrase:require('node:fs').readFileSync('C:/ProgramData/AirstrikeParts/ingress-tls/passphrase','utf8').trim()});console.log('TLS certificate accepted')"
if($LASTEXITCODE -ne 0){throw 'Node rejected the ingress certificate'}
$path="$root\start.ps1"
if(!(Test-Path "$path.before-ingress")){Copy-Item $path "$path.before-ingress"}
$script=Get-Content $path -Raw
if($script -notmatch 'PARTS_INGRESS_HOST'){
 $marker=". 'C:\parts-api\deploy\windows-supervisor.ps1'"
 if(!$script.Contains($marker)){throw 'Supervisor entry point not found'}
 $settings=@'
$env:PARTS_INGRESS_HOST='172.31.3.35'
$env:PARTS_INGRESS_PORT='8443'
$env:PARTS_TLS_PFX='C:\ProgramData\AirstrikeParts\ingress-tls\worker.pfx'
$env:PARTS_TLS_PASSPHRASE_FILE='C:\ProgramData\AirstrikeParts\ingress-tls\passphrase'
'@
 $script=$script.Replace($marker,$settings+"`r`n"+$marker)
 [IO.File]::WriteAllText($path,$script,(New-Object Text.UTF8Encoding($false)))
}
if(!(Get-NetFirewallRule -DisplayName 'Parts API private TLS gateway' -ErrorAction SilentlyContinue)){
 New-NetFirewallRule -DisplayName 'Parts API private TLS gateway' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress 172.31.3.35 -LocalPort 8443 -RemoteAddress 172.31.93.14 -Profile Any | Out-Null
}
Disable-ScheduledTask AirstrikePartsWatchdog | Out-Null
try {
 Stop-ScheduledTask AirstrikePartsBrowser
 Start-Sleep -Seconds 2
 Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue}
 Start-ScheduledTask AirstrikePartsBrowser
} finally {Enable-ScheduledTask AirstrikePartsWatchdog | Out-Null}
Write-Output 'Private TLS ingress configured; normal startup will prepare the inventory sessions.'
