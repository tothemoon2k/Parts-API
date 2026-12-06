# Run as Administrator/SYSTEM on the isolated AWS Windows test instance.
param([Parameter(Mandatory=$true)][string]$PackageUrl)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Keep diagnostics available while first-boot installers run.
Start-Service AmazonSSMAgent
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = 'C:\parts-api'
$data = 'C:\ProgramData\AirstrikeParts'
$stage = 'C:\ProgramData\AirstrikePartsSetup'
New-Item -ItemType Directory -Force $root,$data,$stage | Out-Null
Set-Content "$stage\stage.txt" 'download-chrome'
function Check-Signature([string]$File,[string]$Publisher) {
    $sig = Get-AuthenticodeSignature $File
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch $Publisher) { throw "Invalid installer signature: $File" }
}
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (Test-Path $chrome) {
    Check-Signature $chrome 'Google (LLC|Inc)'
} else {
    Invoke-WebRequest 'https://dl.google.com/dl/chrome/install/googlechromestandaloneenterprise64.msi' -OutFile "$stage\chrome.msi" -UseBasicParsing
    Check-Signature "$stage\chrome.msi" 'Google (LLC|Inc)'
    Set-Content "$stage\stage.txt" 'install-chrome'
    $install = Start-Process msiexec.exe -ArgumentList @('/i',"$stage\chrome.msi",'/qn','/norestart','/l*v',"$stage\chrome-install.log") -Wait -PassThru
    if ($install.ExitCode -notin @(0,3010)) { throw "Chrome installer failed: $($install.ExitCode)" }
}

Set-Content "$stage\stage.txt" 'install-node'
$releases = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
$version = ($releases | Where-Object {$_.version -like 'v24.*'} | Select-Object -First 1).version
if ($version -notmatch '^v24\.\d+\.\d+$') { throw 'Invalid Node version metadata' }
$archive = "node-$version-win-x64.zip"
Invoke-WebRequest "https://nodejs.org/dist/$version/$archive" -OutFile "$stage\$archive" -UseBasicParsing
$checksums = (Invoke-WebRequest "https://nodejs.org/dist/$version/SHASUMS256.txt" -UseBasicParsing).Content
$expected = (($checksums -split "`n" | Where-Object { $_.TrimEnd().EndsWith(" $archive") }) -split '\s+')[0]
if ((Get-FileHash "$stage\$archive" -Algorithm SHA256).Hash -ne $expected) { throw 'Node checksum mismatch' }
Expand-Archive "$stage\$archive" -DestinationPath $stage -Force
$node = 'C:\Program Files\nodejs'
New-Item -ItemType Directory -Force $node | Out-Null
Copy-Item "$stage\node-$version-win-x64\*" $node -Recurse -Force
$env:Path = "$node;$env:Path"
Set-Content "$stage\stage.txt" 'install-package'
Invoke-WebRequest $PackageUrl -OutFile "$stage\parts-api.zip" -UseBasicParsing
Expand-Archive "$stage\parts-api.zip" -DestinationPath $root -Force
Push-Location $root
& "$node\npm.cmd" ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
Set-Content "$stage\stage.txt" 'automated-tests'
& "$node\node.exe" --test lib/*.test.cjs test/*.test.cjs *> "$stage\tests.log"
if ($LASTEXITCODE -ne 0) { throw 'Windows tests failed; see setup tests.log' }
Pop-Location
Set-Content "$stage\stage.txt" 'configure-desktop'

$random = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($random)
$password = 'As9!' + [Convert]::ToBase64String($random)
$user = 'PartsRunner'
if (Get-LocalUser $user -ErrorAction SilentlyContinue) { throw 'PartsRunner already exists; inspect before changing credentials' }
New-LocalUser -Name $user -Password (ConvertTo-SecureString $password -AsPlainText -Force) -Description 'Isolated parts browser test' -AccountNeverExpires | Out-Null
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user
$sid = (Get-LocalUser $user).SID.Value
& icacls.exe $data /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Data ACL configuration failed' }
$rng.GetBytes($random)
@{PARTS_API_TOKEN=([BitConverter]::ToString($random).Replace('-','').ToLower())} | ConvertTo-Json | Set-Content "$data\service.json" -Encoding UTF8
@'
$ErrorActionPreference = 'Stop'
$config = Get-Content 'C:\ProgramData\AirstrikeParts\service.json' -Raw | ConvertFrom-Json
$env:PARTS_API_TOKEN = $config.PARTS_API_TOKEN
$env:PARTS_DATA_DIR = 'C:\ProgramData\AirstrikeParts'
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:BIND_ADDRESS = '127.0.0.1'
Set-Location 'C:\parts-api'
& 'C:\Program Files\nodejs\node.exe' server.cjs >> 'C:\ProgramData\AirstrikeParts\service.log' 2>> 'C:\ProgramData\AirstrikeParts\service-error.log'
'@ | Set-Content "$data\start.ps1" -Encoding UTF8
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -File C:\ProgramData\AirstrikeParts\start.ps1'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 3) -MultipleInstances IgnoreNew
# Task Scheduler defaults to background priority7 (low CPU/I/O/memory priority).
# This latency-sensitive API and its browser children need normal priority4.
$settings.Priority = 4
Register-ScheduledTask -TaskName 'AirstrikePartsBrowser' -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null

# Establish a real console desktop for the dedicated, non-admin test user.
# Sysinternals stores its generated password as an LSA secret, not plaintext.
Invoke-WebRequest 'https://download.sysinternals.com/files/AutoLogon.zip' -OutFile "$stage\autologon.zip" -UseBasicParsing
Expand-Archive "$stage\autologon.zip" -DestinationPath "$stage\autologon" -Force
Check-Signature "$stage\autologon\Autologon64.exe" 'Microsoft Corporation'
$argsAuto = @($user,$env:COMPUTERNAME,$password,'/accepteula')
$auto = Start-Process "$stage\autologon\Autologon64.exe" -ArgumentList $argsAuto -Wait -PassThru
if ($auto.ExitCode -ne 0) { throw 'Console login setup failed' }
$password = $null
New-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name AutoLogonCount -Value 1 -PropertyType DWord -Force | Out-Null

$stopAt = (Get-Date).AddHours(3)
$stopAction = New-ScheduledTaskAction -Execute 'shutdown.exe' -Argument '/s /f /t 30'
Register-ScheduledTask -TaskName 'AirstrikePartsTestStop' -Action $stopAction -Trigger (New-ScheduledTaskTrigger -Once -At $stopAt) -User SYSTEM -RunLevel Highest -Force | Out-Null
@{stage='ready-to-reboot';stopAtUTC=$stopAt.ToUniversalTime().ToString('o');chrome=(Get-Item 'C:\Program Files\Google\Chrome\Application\chrome.exe').VersionInfo.ProductVersion;node=$version;user=$user} | ConvertTo-Json | Set-Content "$stage\bootstrap-result.json"
Write-Output 'Bootstrap complete; rebooting into the test desktop. No credentials printed.'
Set-Content "$stage\stage.txt" 'reboot-requested'
Start-Process shutdown.exe -ArgumentList '/r /t 20'
