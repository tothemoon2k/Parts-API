# Run through SSM as SYSTEM on the existing dedicated Parts API VM.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeParts'
$stage='C:\ProgramData\AirstrikePartsSetup'
if(!(Test-Path "$stage\desktop-credential.dpapi")){throw 'Saved SYSTEM-encrypted desktop credential is required'}
$exe="$stage\autologon\Autologon64.exe"
$sig=Get-AuthenticodeSignature $exe
if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft Corporation'){throw 'Invalid Microsoft signature'}
$secure=(Get-Content "$stage\desktop-credential.dpapi" -Raw).Trim() | ConvertTo-SecureString
$credential=New-Object Management.Automation.PSCredential('PartsRunner',$secure)
$password=$credential.GetNetworkCredential().Password
$auto=Start-Process $exe -ArgumentList @('PartsRunner',$env:COMPUTERNAME,$password,'/accepteula') -Wait -PassThru
$password=$null;$credential=$null;$secure=$null
if($auto.ExitCode -ne 0){throw 'Console login setup failed'}
# Keep the LSA-protected console login across reboots, rather than a one-time login.
Remove-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name AutoLogonCount -ErrorAction SilentlyContinue
Set-LocalUser PartsRunner -PasswordNeverExpires $true
Unregister-ScheduledTask AirstrikePartsTestStop -Confirm:$false -ErrorAction SilentlyContinue
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
$task=Get-ScheduledTask AirstrikePartsBrowser
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$settings.Priority=4
Set-ScheduledTask -TaskName AirstrikePartsBrowser -Settings $settings | Out-Null
$path="$root\start.ps1"
if(!(Test-Path "$path.before-continuous")){Copy-Item $path "$path.before-continuous"}
$script=Get-Content $path -Raw
if($script -notmatch 'windows-supervisor.ps1'){
 $lines=$script -split "`r?`n"
 $lines=@($lines | Where-Object {$_ -notmatch '^\s*&.*node\.exe.*server\.cjs'})
 $lines+=". 'C:\parts-api\deploy\windows-supervisor.ps1'"
 [IO.File]::WriteAllText($path,($lines -join "`r`n"),(New-Object Text.UTF8Encoding($false)))
}
$watchdogAction=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -File C:\parts-api\deploy\windows-watchdog.ps1'
$watchdogTrigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$watchdogSettings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 55) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName AirstrikePartsWatchdog -Action $watchdogAction -Trigger $watchdogTrigger -User SYSTEM -RunLevel Highest -Settings $watchdogSettings -Force | Out-Null
Write-Output 'Continuous login, unlimited supervisor, one-minute watchdog and no-sleep configured. Existing solver cap and private configuration preserved.'
