$ErrorActionPreference='Stop'
# Extract only the storage functions. No WMI, service, task or production paths.
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile("$PSScriptRoot\watch-power-events.ps1",[ref]$tokens,[ref]$errors)
if ($errors) { throw $errors[0] }
foreach ($fn in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$true)) {
  . ([scriptblock]::Create($fn.Extent.Text))
}
$outputRoot=Join-Path ([IO.Path]::GetTempPath()) ("forge-ring-"+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($outputRoot) | Out-Null
$maxBytes=110; $stream=$null; $bytesWritten=0; $logPath=$null
$legacy=Join-Path $outputRoot 'power-events-original.jsonl'
[IO.File]::WriteAllText($legacy,'protected')
try {
  for($i=0;$i -lt 70;$i++) { [void](Add-DurableJsonLine @{kind='sample';seq=$i;pad=('a'*30)}) }
  $stream.Dispose(); $stream=$null
  $slots=@(Get-ChildItem $outputRoot -Filter 'slot-*.jsonl')
  if ($slots.Count -ne 12 -or ($slots | Where-Object Length -gt $maxBytes)) {throw 'unbounded ring'}
  if ((Get-Content $legacy -Raw) -ne 'protected') {throw 'legacy modified'}
  [IO.File]::AppendAllText($logPath,'{')
  $damaged=$logPath
  [void](Add-DurableJsonLine @{kind='sample';seq=99})
  if($damaged -eq $logPath){throw 'torn line resumed'}
  if((Get-Content $logPath -Tail 1 | ConvertFrom-Json).seq -ne 99){throw 'newest missing'}
  if(Add-DurableJsonLine @{pad=('z'*200)}){throw 'oversized record'}
  $stream.Dispose();$stream=$null
  $statusPath=Join-Path $outputRoot 'status.json'
  Write-ForgeStatus @{a=1}
  Write-ForgeStatus @{a=2}
  if((Get-Content $statusPath -Raw | ConvertFrom-Json).a -ne 2){throw 'status stale'}
  $bad=$false
  try { $statusPath=$legacy+'\invalid';Write-ForgeStatus @{a=3} } catch {$bad=$true}
  if(!$bad){throw 'write failure hidden'}
  # Simulate a locked/unavailable summary. Raw capture must continue until the next publish.
  $maxBytes=8MB
  $statusFailures=0
  Publish-ForgeStatus @{samples=@()} -WarningAction SilentlyContinue
  if($statusFailures -ne 1){ throw 'summary failure did not degrade gracefully' }
  if(!(Add-DurableJsonLine @{kind='sample';seq=100})){throw 'recording stopped after publish failure'}
  $stream.Dispose(); $stream=$null
  $statusPath=Join-Path $outputRoot 'status.json'
  Publish-ForgeStatus @{samples=@();healthy=$true}
  if($statusFailures -ne 0 -or !(Get-Content $statusPath -Raw | ConvertFrom-Json).healthy){throw 'summary never recovered'}

  # Fixed slots only. Keep the six newest pre-boot samples, discard torn lines and private fields.
  $outputRoot=Join-Path $outputRoot 'recovery'
  [IO.Directory]::CreateDirectory($outputRoot) | Out-Null
  $now=[DateTimeOffset]::UtcNow.AddDays(-2)
  $bootAt=$now.UtcDateTime.ToString('o')
  $statusPath=Join-Path $outputRoot 'doctor.json'
  [IO.File]::WriteAllText($statusPath,'{')
  for($i=0;$i -lt 40;$i++){
    $raw=@{kind='sample';capturedUtc=$now.AddSeconds($i-8).UtcDateTime.ToString('o')
      api=@{telemetry=@{data=@{cpuTempC=$i;sampleAgeMs=12;gpuTempC='private';batteryPct=40;privateField='private'}}
        tdp=@{data=@{observedStapmW=12}}}
      battery=@{readings=@(@{active=$true;voltageMv=12050;powerOnline=$false;instanceName='private'})}}
    $slot=if($i -lt 5){'slot-00.jsonl'}else{'slot-01.jsonl'}
    [IO.File]::AppendAllText((Join-Path $outputRoot $slot),($raw | ConvertTo-Json -Depth 8 -Compress)+[char]10)
  }
  [IO.File]::AppendAllText((Join-Path $outputRoot 'slot-01.jsonl'),'{')
  # WMI supplies a UInt32 before the JSON round trip normalizes it.
  $raw.battery.readings[0].voltageMv=[uint32]13093
  if((Convert-ForgeSample $raw -Raw).voltageMv -ne 13093){throw 'lost live WMI voltage'}
  $raw.battery.readings[0].voltageMv='13093'
  if($null -ne (Convert-ForgeSample $raw -Raw).voltageMv){throw 'accepted untyped voltage'}
  $raw.capturedUtc=$now.AddMilliseconds(-1).UtcDateTime.ToString('o')
  [IO.File]::WriteAllText((Join-Path $outputRoot 'slot-12.jsonl'),($raw | ConvertTo-Json -Depth 8 -Compress)+[char]10)
  $history=Read-ForgeHistory $bootAt
  if($history.samples.Count -ne 24 -or $history.samples[-1].cpuC -ne 39){throw 'latest window not restored'}
  if(($history.before.cpuC -join ',') -ne '2,3,4,5,6,7'){throw 'wrong pre-boot evidence'}
  if($history.before[-1].ac -ne $false -or $history.before[-1].voltageMv -ne 12050 -or $history.before[-1].tdp -ne 12){throw 'lost power evidence'}
  if(($history | ConvertTo-Json -Depth 9) -match 'private'){throw 'private data leaked'}
  $incident=@{recordId=50;id=41;at=$now.AddSeconds(10).UtcDateTime.ToString('o');before=@();secret='private'}
  Write-ForgeStatus @{samples=$history.samples;incidents=@($incident)}
  $history=Read-ForgeHistory $bootAt
  if($history.incidents.Count -ne 1 -or $history.incidents[0].before.Count -ne 6){throw 'empty incident not repaired'}
  if(($history | ConvertTo-Json -Depth 9) -match 'private'){throw 'prior summary data leaked'}
  # Baseline errors must keep the 24 h lookback until a complete query succeeds.
  $start=$now.LocalDateTime
  if((Get-ForgeEventStart $start $true) -ne $start.AddHours(-24)){throw 'lost baseline lookback'}
  if((Get-ForgeEventStart $start $false) -ne $start){throw 'baseline did not finish'}
  function Read-ForgeEventsCore { throw 'private provider exception text' }
  $result=Read-SystemEvents $start 200
  if($result.status -ne 'unknown' -or $result.error -match 'private'){throw 'unhandled event failure'}
  'PASS transient status failure, retry, boot boundary, ring recovery, typed projection and baseline retry'
  'PASS rotation, quota, interrupted write, invalid path, atomic status and preservation'
} finally {if($stream){$stream.Dispose()}}
