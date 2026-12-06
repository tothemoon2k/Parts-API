# Runs as SYSTEM every minute. No credentials are written to logs or metrics.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeParts'
$statePath="$root\continuous-watchdog.json"
$state=@{consecutiveFailures=0;lastRestartAt=$null;restartCount=0}
if(Test-Path $statePath){try{$old=Get-Content $statePath -Raw | ConvertFrom-Json;foreach($k in @('consecutiveFailures','lastRestartAt','restartCount')){$state[$k]=$old.$k}}catch{}}
$config=Get-Content "$root\service.json" -Raw | ConvertFrom-Json
$headers=@{Authorization=('Bearer '+$config.PARTS_API_TOKEN)}
$status=$null
Add-Type -AssemblyName System.Net.Http
$handler=New-Object Net.Http.HttpClientHandler
$handler.UseProxy=$false
$http=New-Object Net.Http.HttpClient($handler)
$http.Timeout=[TimeSpan]::FromSeconds(10)
$http.DefaultRequestHeaders.TryAddWithoutValidation('Authorization',$headers.Authorization) | Out-Null
try{
 $response=$http.GetAsync('http://127.0.0.1:8080/readyz').GetAwaiter().GetResult()
 $status=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
 if(!$status.state){$status=$null}
}catch{}finally{$http.Dispose();$handler.Dispose()}
$user=(Get-CimInstance Win32_ComputerSystem).UserName
$task=Get-ScheduledTask AirstrikePartsBrowser
$unresponsive=($null -eq $status)
$brokenBrowser=($status -and $status.state -ne 'starting' -and $status.browserConnected -eq $false)
$stalledPreparation=($status -and $status.state -eq 'starting' -and $status.startedAt -and ((Get-Date).ToUniversalTime()-[DateTime]::Parse($status.startedAt).ToUniversalTime()).TotalMinutes -gt 20)
$stalledMaintenance=$false
if($status -and $status.maintenance.enabled -and $status.maintenance.lastTickAt){$stalledMaintenance=((Get-Date).ToUniversalTime()-[DateTime]::Parse($status.maintenance.lastTickAt).ToUniversalTime()).TotalMinutes -gt 3}
if($unresponsive -or $brokenBrowser -or $stalledMaintenance -or $stalledPreparation){$state.consecutiveFailures=[int]$state.consecutiveFailures+1}else{$state.consecutiveFailures=0}
$action='none'
$cooldown=(!$state.lastRestartAt -or ((Get-Date).ToUniversalTime()-[DateTime]::Parse($state.lastRestartAt).ToUniversalTime()).TotalMinutes -ge 15)
if($user -and $task.State -ne 'Running'){
 Start-ScheduledTask AirstrikePartsBrowser;$action='start-supervisor'
}elseif($user -and $state.consecutiveFailures -ge 3 -and $cooldown){
 # Restart only the verified API process. The running supervisor then relaunches it.
 $servers=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -match '\bserver\.cjs(?:\s|$)'})
 $port=Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue
 if($port -and $port.OwningProcess -notin $servers.ProcessId){throw 'Unknown port owner; refusing automatic restart'}
 $servers | ForEach-Object {Stop-Process -Id $_.ProcessId -Force}
 if(!$servers.Count){Stop-ScheduledTask AirstrikePartsBrowser;Start-ScheduledTask AirstrikePartsBrowser}
 $state.lastRestartAt=(Get-Date).ToUniversalTime().ToString('o');$state.restartCount=[int]$state.restartCount+1;$state.consecutiveFailures=0;$action='restart-api'
}
$now=(Get-Date).ToUniversalTime().ToString('o')
$freeGB=[math]::Round((Get-PSDrive C).Free/1GB,2)
$budget=Get-Content "$root\proxy-solver-run\captcha-budget.json" -Raw | ConvertFrom-Json
$budgetToday=0;if($budget.day -eq (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')){$budgetToday=[int]$budget.attempts}
$ready=[int][bool]($status -and $status.ready)
$state.updatedAt=$now;$state.ready=[bool]$ready;$state.readyStores=if($status){[int]$status.readyStores}else{0}
$state.desktopPresent=[bool]$user;$state.action=$action;$state.freeDiskGB=$freeGB;$state.solverTasksToday=$budgetToday
[IO.File]::WriteAllText($statePath,($state | ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
$event=@{at=$now;event='service_watchdog';ready=$state.ready;readyStores=$state.readyStores;desktopPresent=[bool]$user;action=$action;restartCount=$state.restartCount;freeDiskGB=$freeGB;solverTasksToday=$budgetToday;failure=if($status){$status.failure}else{'API_UNREACHABLE'}} | ConvertTo-Json -Compress
$log="$root\continuous-watchdog.jsonl"
if((Test-Path $log) -and (Get-Item $log).Length -gt 5MB){Move-Item $log ($log+'.previous') -Force}
[IO.File]::AppendAllText($log,$event+"`n",(New-Object Text.UTF8Encoding($false)))
# CloudWatch agent listens on loopback only. No customer data in these metrics.
$udp=New-Object Net.Sockets.UdpClient
try{
 foreach($metric in @("ServiceReady:$ready|g","ReadyStores:$($state.readyStores)|g","WatchdogHeartbeat:1|g","FreeDiskGB:$freeGB|g","SolverTasksToday:$budgetToday|g")){$bytes=[Text.Encoding]::ASCII.GetBytes($metric);[void]$udp.Send($bytes,$bytes.Length,'127.0.0.1',8125)}
}finally{$udp.Close()}
Write-Output $event
