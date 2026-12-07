# Run as SYSTEM after staging C:\parts-oreilly and the private service.json.
# Retain the tested Chrome profile and leave AutoZone's tasks/processes alone.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeOreilly'
$config=Get-Content "$root\service.json" -Raw|ConvertFrom-Json
if(!(Test-Path $config.profile) -or !(Test-Path $config.tlsPfx)){throw 'Retained profile and ingress certificate required'}
foreach($file in @('oreilly-supervisor.ps1','oreilly-watchdog.ps1')){
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile("C:\parts-oreilly\deploy\$file",[ref]$tokens,[ref]$errors)
 if($errors.Count){throw "Invalid PowerShell: $file"}
}
$old=Get-ScheduledTask AirstrikeOreillyTest -ErrorAction SilentlyContinue
if($old){
 if(!(Test-Path "$root\previous-test-task.xml")){Export-ScheduledTask AirstrikeOreillyTest|Set-Content "$root\previous-test-task.xml"}
 Disable-ScheduledTask AirstrikeOreillyTest|Out-Null
 # Stopping the task or its browser may destroy the retained session. Kill only
 # the verified legacy Node host; Chrome is deliberately adopted in place.
 Get-CimInstance Win32_Process -Filter "Name='node.exe'"|Where-Object {$_.CommandLine -match 'AirstrikeOreillyTest[\\/]host\.cjs(?:"|\s|$)'}|ForEach-Object{Stop-Process -Id $_.ProcessId -Force}
}
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$settings.Priority=4
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\parts-oreilly\deploy\oreilly-supervisor.ps1'
$trigger=New-ScheduledTaskTrigger -AtLogOn -User "$env:COMPUTERNAME\PartsRunner"
$principal=New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\PartsRunner" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask AirstrikeOreillyService -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force|Out-Null
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\parts-oreilly\deploy\oreilly-watchdog.ps1'
$trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 55) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask AirstrikeOreillyWatchdog -Action $action -Trigger $trigger -User SYSTEM -RunLevel Highest -Settings $settings -Force|Out-Null
if(!(Get-NetFirewallRule -DisplayName 'OReilly private TLS gateway' -ErrorAction SilentlyContinue)){
 New-NetFirewallRule -DisplayName 'OReilly private TLS gateway' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress 172.31.3.35 -LocalPort 8444 -RemoteAddress 172.31.93.14 -Profile Any|Out-Null
}
Start-ScheduledTask AirstrikeOreillyService
'OReilly service and watchdog installed; retained Chrome and AutoZone preserved'
