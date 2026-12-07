# SYSTEM, once per minute. Retailer unavailability never triggers a restart loop.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeOreilly'
$config=Get-Content "$root\service.json" -Raw|ConvertFrom-Json
$statePath="$root\watchdog.json";$state=@{failures=0;lastRestartAt=$null;restartCount=0}
if(Test-Path $statePath){try{$old=Get-Content $statePath -Raw|ConvertFrom-Json;foreach($key in @('failures','lastRestartAt','restartCount')){$state[$key]=$old.$key}}catch{}}
$status=$null
Add-Type -AssemblyName System.Net.Http
$handler=New-Object Net.Http.HttpClientHandler;$handler.UseProxy=$false;$http=New-Object Net.Http.HttpClient($handler);$http.Timeout=[TimeSpan]::FromSeconds(8)
[void]$http.DefaultRequestHeaders.TryAddWithoutValidation('Authorization',('Bearer '+$config.token))
try{$r=$http.GetAsync('http://127.0.0.1:8092/readyz').GetAwaiter().GetResult();$status=$r.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json}catch{}finally{$http.Dispose();$handler.Dispose()}
$healthyProcess=($status -and $status.pid -and $status.startedAt)
$stale=($status -and (($status.lastTickAt -and ([DateTime]::UtcNow-[DateTime]::Parse($status.lastTickAt).ToUniversalTime()).TotalMinutes -gt 3) -or (!$status.lastTickAt -and $status.startedAt -and ([DateTime]::UtcNow-[DateTime]::Parse($status.startedAt).ToUniversalTime()).TotalMinutes -gt 5)))
if(!$healthyProcess -or $stale){$state.failures=[int]$state.failures+1}else{$state.failures=0}
$task=Get-ScheduledTask AirstrikeOreillyService
$desktop=(Get-CimInstance Win32_ComputerSystem).UserName
$action='none';$cooldown=(!$state.lastRestartAt -or ([DateTime]::UtcNow-[DateTime]::Parse($state.lastRestartAt).ToUniversalTime()).TotalMinutes -ge 15)
if($desktop -and $task.State -ne 'Running'){Start-ScheduledTask AirstrikeOreillyService;$action='start-supervisor'}
elseif($desktop -and $state.failures -ge 3 -and $cooldown){
 $servers=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'"|Where-Object {$_.CommandLine -match 'C:\\parts-oreilly\\oreilly-service\.cjs(?:\s|$)'})
 $port=Get-NetTCPConnection -LocalPort 8092 -State Listen -ErrorAction SilentlyContinue
 if($port -and $port.OwningProcess -notin $servers.ProcessId){throw 'Unknown OReilly port owner'}
 $servers|ForEach-Object{Stop-Process -Id $_.ProcessId -Force}
 if(!$servers.Count){Stop-ScheduledTask AirstrikeOreillyService;Start-ScheduledTask AirstrikeOreillyService}
 $state.failures=0;$state.restartCount=[int]$state.restartCount+1;$state.lastRestartAt=[DateTime]::UtcNow.ToString('o');$action='restart-api'
}
$state.at=[DateTime]::UtcNow.ToString('o');$state.ready=[bool]($status -and $status.ready);$state.action=$action
[IO.File]::WriteAllText($statePath,($state|ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
$udp=New-Object Net.Sockets.UdpClient
try{foreach($metric in @("OreillyServiceReady:$([int]$state.ready)|g","OreillyWatchdogHeartbeat:1|g")){$b=[Text.Encoding]::ASCII.GetBytes($metric);[void]$udp.Send($b,$b.Length,'127.0.0.1',8125)}}finally{$udp.Close()}
$state|ConvertTo-Json -Compress
