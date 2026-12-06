# Dot-sourced by the private start.ps1 after its environment is loaded.
$ErrorActionPreference='Stop'
$root='C:\ProgramData\AirstrikeParts'
$run=Join-Path $root 'proxy-solver-run'
$env:PARTS_RAW_CAPTURE='0'
$env:PARTS_LOG_FILE=Join-Path $run 'application.jsonl'
Set-Location 'C:\parts-api'
while($true){
    # Remove only an orphan browser belonging to this service's dedicated profile.
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {$_.CommandLine -notmatch '--type=' -and $_.CommandLine -like '*AirstrikeParts*chrome-profile*'} | ForEach-Object {Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue}
    foreach($name in @('service.log','service-error.log')){
        $file=Join-Path $run $name
        if((Test-Path $file) -and (Get-Item $file).Length -gt 5MB){Move-Item $file ($file+'.previous') -Force}
    }
    $process=Start-Process 'C:\Program Files\nodejs\node.exe' -ArgumentList 'server.cjs' -WorkingDirectory 'C:\parts-api' -RedirectStandardOutput "$run\service.log" -RedirectStandardError "$run\service-error.log" -PassThru
    $process.PriorityClass='Normal'
    $process.WaitForExit()
    # A killed Node process or crash gets a new browser/pool automatically.
    Start-Sleep -Seconds 15
}
