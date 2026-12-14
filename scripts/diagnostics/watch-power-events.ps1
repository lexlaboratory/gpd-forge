[CmdletBinding()]
param(
  [ValidateRange(1,1440)][int]$DurationMinutes = 10,
  [ValidateRange(5,3600)][int]$IntervalSeconds = 5,
  [string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
if ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq 'S-1-5-18') { throw 'This user-run watcher refuses to run as LocalSystem.' }
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$privateRoot = [IO.Path]::GetFullPath((Join-Path $repoRoot 'out\repair-validation\power-events'))
$publish=[string]::IsNullOrWhiteSpace($OutputDirectory)
if ($publish) { $OutputDirectory = $privateRoot }
$outputRoot = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
if (-not $outputRoot.StartsWith($privateRoot + '\',[StringComparison]::OrdinalIgnoreCase) -and -not [string]::Equals($outputRoot,$privateRoot,[StringComparison]::OrdinalIgnoreCase)) { throw "Output directory must stay under $privateRoot" }
if (-not (Test-Path -LiteralPath $outputRoot -PathType Container)) { New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null }
$outputRoot=Join-Path $outputRoot 'ring-v1'
[IO.Directory]::CreateDirectory($outputRoot) | Out-Null
if ((Get-Item -LiteralPath $outputRoot).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected recorder directory link.'}
$maxFolderBytes=96MB
$statusPath=Join-Path $outputRoot 'doctor.json'
if($publish){$statusPath=Join-Path $env:ProgramData 'GPD Forge\doctor.json'}
$statusFailures=0
$mutex = [Threading.Mutex]::new($false,'Local\GpdForgePowerEventsWatcher')
$hasMutex = $false
try { $hasMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $hasMutex = $true }
if (-not $hasMutex) { $mutex.Dispose(); throw 'A power-events watcher is already running in this user session.' }
$logPath=$null
$maxBytes=8MB
$apiBase = 'http://127.0.0.1:8787'
$watchStarted = [DateTimeOffset]::Now
$watchClock = [Diagnostics.Stopwatch]::StartNew()
$stream = $null
$bytesWritten = 0L
$script:outputRoot = $outputRoot
$sampleCount = 0
$eventSeen = @{}
$stopReason = 'duration'
function Open-ForgeSlot {
  # Only these twelve files belong to the ring. Never rotate legacy files.
  $chosen=$null
  $slots = @(for($i=0;$i -lt 12;$i++){
    $path=Join-Path $script:outputRoot ('slot-{0:D2}.jsonl' -f $i)
    if (![IO.File]::Exists($path)) { $chosen=$path; break }
    $item=Get-Item -LiteralPath $path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in recorder storage.'}
    $item
  })
  if (!$chosen){$chosen=($slots | Sort-Object LastWriteTimeUtc,Name | Select-Object -First 1).FullName}
  if ([IO.File]::Exists($chosen)){[IO.File]::Delete($chosen)}
  $script:stream=[IO.FileStream]::new($chosen,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
  $script:logPath=$chosen
  $script:bytesWritten=0L
}
function Write-ForgeStatus($Status) {
  $temp=$script:statusPath+'.next'
  $json=$Status | ConvertTo-Json -Depth 7 -Compress
  if ([Text.Encoding]::UTF8.GetByteCount($json) -gt 256KB){throw 'Recorder summary exceeds its budget.'}
  if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}
  $file=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {
    $data=[Text.Encoding]::UTF8.GetBytes($json)
    $file.Write($data,0,$data.Length)
    $file.Flush($true)
  } finally {$file.Dispose()}
  if([IO.File]::Exists($script:statusPath)){[IO.File]::Replace($temp,$script:statusPath,[NullString]::Value)}
  else{[IO.File]::Move($temp,$script:statusPath)}
}
function Publish-ForgeStatus {
  [CmdletBinding()]
  param($Status)
  # The private ring is the durable source. Failure to publish the derived view must never stop it.
  try {
    Write-ForgeStatus $Status
    $script:statusFailures=0
  } catch {
    $script:statusFailures++
    if ($script:statusFailures -eq 1) { Write-Warning 'Summary unavailable. Raw recording continues; publication will retry.' }
  }
}
function Get-ForgeEventStart([DateTime]$Start,[bool]$RetryBaseline) {
  if ($RetryBaseline) { return $Start.AddHours(-24) }
  return $Start
}
function Convert-ForgeTimestamp($Value) {
  if ($Value -is [DateTime]) { return $Value.ToUniversalTime().ToString('o') }
  if ($Value -isnot [string] -or $Value -notmatch '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?Z$') { return }
  $parsed=[DateTimeOffset]::MinValue
  if ([DateTimeOffset]::TryParse($Value,[ref]$parsed)) {return $parsed.UtcDateTime.ToString('o')}
}
function Convert-ForgeSample($Row,[switch]$Raw) {
  if ($Raw) {
    if ($Row.kind -ne 'sample') {return}
    $t=$Row.api.telemetry.data
    $pack=$Row.battery.readings | Where-Object { $_.active -is [bool] -and $_.active } | Select-Object -First 1
    $Row=@{at=$Row.capturedUtc;ageMs=$t.sampleAgeMs;cpuC=$t.cpuTempC;gpuC=$t.gpuTempC;watts=$t.packageW;rpm=$t.fanRpm;voltageMv=$pack.voltageMv;batteryPct=$t.batteryPct;ac=$pack.powerOnline;tdp=$Row.api.tdp.data.observedStapmW}
  }
  $ts=Convert-ForgeTimestamp $Row.at
  if (!$ts) { return }
  # Both the previous status and raw files may contain arbitrary data. Publish only typed fields.
  $clean=[ordered]@{at=$ts;ageMs=$null;ac=$null}
  if (($Row.ageMs -is [long] -or $Row.ageMs -is [int]) -and $Row.ageMs -ge 0) {$clean.ageMs=$Row.ageMs}
  if ($Row.ac -is [bool]) {$clean.ac=$Row.ac}
  foreach ($key in 'cpuC','gpuC','watts','rpm','voltageMv','batteryPct','tdp') {
    $v=$Row.$key
    if ($key -eq 'voltageMv' -and $v -is [uint32]) { $v=[long]$v }
    $clean[$key]=$null
    if (($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal]) -and
        ![double]::IsNaN($v) -and ![double]::IsInfinity($v)) { $clean[$key]=$v }
  }
  [pscustomobject]$clean
}
function Read-ForgeBoundedText([string]$Path,[long]$Limit) {
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  if ($item.PSIsContainer -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.Length -gt $Limit) {return}
  $file=[IO.File]::Open($Path,'Open','Read',([IO.FileShare]::Read -bor [IO.FileShare]::Delete))
  try {
    if ($file.Length -gt $Limit) { return }
    $reader=[IO.StreamReader]::new($file,[Text.Encoding]::UTF8)
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally { $file.Dispose() }
}
function Read-ForgeHistory([string]$BootAt) {
  $recent=@{}
  $before=@{}
  $incidents=@()
  if ([IO.File]::Exists($script:statusPath)) {
    try {
      $status=Read-ForgeBoundedText $script:statusPath 256KB | ConvertFrom-Json -ErrorAction Stop
      foreach ($s in @($status.samples | Select-Object -Last 24)) {
        $clean=Convert-ForgeSample $s
        if ($clean -and $clean.at -le [DateTime]::UtcNow.ToString('o')) {
          $recent[$clean.at]=$clean
          if ($BootAt -and $clean.at -lt $BootAt) {$before[$clean.at]=$clean}
        }
      }
      foreach ($i in @($status.incidents | Select-Object -Last 16)) {
        $at=Convert-ForgeTimestamp $i.at
        if (!$at -or $at -gt [DateTime]::UtcNow.ToString('o') -or $i.id -notin 41,6008,1001 -or $i.id -isnot [int] -or
            !($i.recordId -is [long] -or $i.recordId -is [int]) -or $i.recordId -le 0) {continue}
        $prior=@(foreach ($s in @($i.before | Select-Object -Last 6)) {
          $clean=Convert-ForgeSample $s
          if ($clean -and $clean.at -lt $at -and (!$BootAt -or $clean.at -lt $BootAt)) {$clean}
        })
        $incidents+=[pscustomobject]@{recordId=$i.recordId;id=$i.id;at=$at;before=@($prior | Sort-Object at)}
      }
    } catch {Write-Warning 'Summary unavailable. Recovering from bounded ring slots.'}
  }
  # Read only numbered slots before rotation. Traverse newest first, ignoring incomplete final lines.
  # Match the timestamp cheaply before decoding large samples on a long-running boot.
  $slots=foreach ($i in 0..11) {
    $path=Join-Path $script:outputRoot ('slot-{0:D2}.jsonl' -f $i)
    if ([IO.File]::Exists($path)) { Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
  }
  $seen=0; $pre=0
  foreach ($slot in ($slots | Sort-Object LastWriteTimeUtc -Descending)) {
    if ($seen -ge 24 -and (!$BootAt -or $pre -ge 6)) {break}
    try { $text=Read-ForgeBoundedText $slot.FullName 8MB } catch {continue}
    if (!$text) {continue}
    $end=$text.LastIndexOf([char]10)
    while ($end -gt 0 -and ($seen -lt 24 -or ($BootAt -and $pre -lt 6))) {
      $start=$text.LastIndexOf([char]10,$end-1)+1
      $length=$end-$start
      $end=$start-1
      if ($length -le 0 -or $length -gt 256KB) {continue}
      $line=$text.Substring($start,$length)
      if ($seen -ge 24 -and $line -match '"capturedUtc":"([0-9T:Z.-]+)"' -and $Matches[1] -ge $BootAt) {continue}
      try {
        $s=Convert-ForgeSample ($line | ConvertFrom-Json -ErrorAction Stop) -Raw
        if (!$s -or $s.at -gt [DateTime]::UtcNow.ToString('o')) {continue}
        if ($seen -lt 24) { $recent[$s.at]=$s; $seen++ }
        if ($BootAt -and $s.at -lt $BootAt) {$before[$s.at]=$s; $pre++}
      } catch {continue}
    }
  }
  $prior=@($before.Values | Sort-Object at | Select-Object -Last 6)
  foreach ($i in $incidents) {
    if ($BootAt -and $i.at -ge $BootAt -and !$i.before.Count) {$i.before=$prior}
  }
  [pscustomobject]@{samples=@($recent.Values | Sort-Object at | Select-Object -Last 24);before=$prior;incidents=$incidents}
}
function Add-DurableJsonLine($Object) {
  $line = ($Object | ConvertTo-Json -Depth 8 -Compress) + [char]10
  $encoded = [Text.UTF8Encoding]::new($false).GetBytes($line)
  if ($encoded.Length -gt $script:maxBytes) { return $false }
  if (!$script:stream -or $script:bytesWritten + $encoded.Length -gt $script:maxBytes) {
    if ($script:stream){$script:stream.Dispose(); $script:stream=$null}
    Open-ForgeSlot
  }
  $script:stream.Write($encoded,0,$encoded.Length)
  $script:stream.Flush($true)
  $script:bytesWritten += $encoded.Length
  return $true
}
function Get-ApiSnapshot([string]$Path) {
  try {
    $response = Invoke-WebRequest -Uri ($script:apiBase + $Path) -Method Get -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
    if ($response.Headers['Content-Type'] -notmatch '^application/(.+\+)?json(?:\s*;|$)') { throw "Unexpected content type '$($response.Headers['Content-Type'])' (not JSON)." }
    $value = $response.Content | ConvertFrom-Json -ErrorAction Stop
    if ($null -eq $value -or $value -is [string] -or $value -is [ValueType] -or $value -is [array]) { throw 'Endpoint returned non-object JSON.' }
    return [pscustomobject]@{ status='ok'; data=$value; error=$null }
  } catch {
    return [pscustomobject]@{ status='unknown'; data=$null; error=$_.Exception.Message }
  }
}
function Get-BatterySnapshot {
  try {
    $rows = @(Get-CimInstance -Namespace 'root/WMI' -ClassName BatteryStatus -ErrorAction Stop | ForEach-Object {
      [pscustomobject]@{ instanceName=$_.InstanceName; active=$_.Active; powerOnline=$_.PowerOnline; charging=$_.Charging; discharging=$_.Discharging; voltageMv=$_.Voltage; remainingCapacityMWh=$_.RemainingCapacity; chargeRateMW=$_.ChargeRate; dischargeRateMW=$_.DischargeRate; critical=$_.Critical }
    })
    if ($rows.Count -eq 0) { return [pscustomobject]@{ status='unknown'; readings=@(); error='BatteryStatus returned no instances.' } }
    return [pscustomobject]@{ status='ok'; readings=$rows; error=$null; rateNote='Raw WMI rate values preserved; zero/null may be device-specific and is not interpreted as power flow.' }
  } catch { return [pscustomobject]@{ status='unknown'; readings=@(); error=$_.Exception.Message } }
}
function Convert-Event($Event, [string]$Phase) {
  $data = @($Event.Properties | ForEach-Object { if ($null -eq $_.Value) { $null } else { [string]$_.Value } })
  [pscustomobject]@{ phase=$Phase; id=$Event.Id; provider=$Event.ProviderName; recordId=$Event.RecordId; timeUtc=$Event.TimeCreated.ToUniversalTime().ToString('o'); timeLocal=$Event.TimeCreated.ToString('o'); eventData=$data }
}
function Read-SystemEvents([DateTime]$Since, [int]$MaxEvents) {
  # Provider initialization can throw a terminating error even with SilentlyContinue.
  try { Read-ForgeEventsCore $Since $MaxEvents }
  catch { [pscustomobject]@{status='unknown';events=@();error='System event query unavailable.'} }
}
function Read-ForgeEventsCore([DateTime]$Since, [int]$MaxEvents) {
  $events = @()
  $errors = @()
  $queryErrors = @()
  $ordinary = @(Get-WinEvent -FilterHashtable @{LogName='System';StartTime=$Since;Id=@(41,6008,1001)} -MaxEvents $MaxEvents -ErrorAction SilentlyContinue -ErrorVariable +queryErrors)
  $errors += @($queryErrors); $queryErrors = @()
  $whea = @(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-WHEA-Logger';StartTime=$Since} -MaxEvents $MaxEvents -ErrorAction SilentlyContinue -ErrorVariable +queryErrors)
  $errors += @($queryErrors)
  $events = @($ordinary + $whea | Sort-Object RecordId -Unique | Select-Object -Last $MaxEvents)
  $realErrors = @($errors | Where-Object { $_.FullyQualifiedErrorId -notmatch '^NoMatchingEventsFound(?:,|$)' })
  if ($realErrors.Count) { return [pscustomobject]@{ status='unknown'; events=$events; error=(@($realErrors | ForEach-Object { $_.Exception.Message }) -join ' | ') } }
  if ($events.Count -eq 0) { return [pscustomobject]@{ status='noEvents'; events=@(); error=$null } }
  [pscustomobject]@{ status='ok'; events=$events; error=$null }
}
$boot = try {
  $lastBoot = (Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop).LastBootUpTime
  if ($null -eq $lastBoot) { throw 'Win32_OperatingSystem.LastBootUpTime is null.' }
  [pscustomobject]@{ status='ok'; lastBootUtc=([DateTime]$lastBoot).ToUniversalTime().ToString('o'); lastBootLocal=([DateTime]$lastBoot).ToString('o'); error=$null }
} catch { [pscustomobject]@{ status='unknown'; lastBootUtc=$null; lastBootLocal=$null; error=$_.Exception.Message } }
try {
  $history=Read-ForgeHistory $boot.lastBootUtc
  $recent=$history.samples
  $incidents=$history.incidents
  $header = [pscustomobject]@{ kind='header'; schemaVersion=1; startedUtc=$watchStarted.UtcDateTime.ToString('o'); startedLocal=$watchStarted.ToString('o'); lastBoot=$boot; durationMinutes=$DurationMinutes; intervalSeconds=$IntervalSeconds; source='read-only GPD Forge local APIs + root/WMI BatteryStatus + System event log'; eventsLookbackHours=24; maxFileBytes=$maxBytes; maxFolderBytes=$maxFolderBytes }
  if (-not (Add-DurableJsonLine $header)) { throw 'Output directory or file size limit reached before header; no existing logs were removed.' }
  $baseline = Read-SystemEvents (Get-ForgeEventStart $watchStarted.LocalDateTime $true) 200
  $retryBaseline=$baseline.status -eq 'unknown'
  $pendingEvents=@()
  foreach ($event in $baseline.events) {
    $eventSeen[[string]$event.RecordId] = $true
    $pendingEvents+=Convert-Event $event baseline
    if (-not (Add-DurableJsonLine ([pscustomobject]@{kind='event';capturedUtc=[DateTimeOffset]::UtcNow.ToString('o');event=(Convert-Event $event 'baseline')}))) { $stopReason='sizeLimit'; break }
  }
  if ($baseline.status -ne 'ok') {
    if (-not (Add-DurableJsonLine ([pscustomobject]@{kind='eventQuery';phase='baseline';capturedUtc=[DateTimeOffset]::UtcNow.ToString('o');status=$baseline.status;error=$baseline.error}))) { $stopReason='sizeLimit' }
  }
  while ($watchClock.Elapsed.TotalMinutes -lt $DurationMinutes -and $stopReason -ne 'sizeLimit') {
    $captured = [DateTimeOffset]::Now
    $eventResult = Read-SystemEvents (Get-ForgeEventStart $watchStarted.LocalDateTime $retryBaseline) 200
    $retryBaseline=$retryBaseline -and $eventResult.status -eq 'unknown'
    $newEvents = @()
    foreach ($event in $eventResult.events) {
      $key = [string]$event.RecordId
      if (-not $eventSeen.ContainsKey($key)) { $eventSeen[$key]=$true; $newEvents += Convert-Event $event 'duringWatch' }
    }
    $record = [pscustomobject]@{
      kind='sample'; sequence=($sampleCount + 1); capturedUtc=$captured.UtcDateTime.ToString('o'); capturedLocal=$captured.ToString('o'); elapsedSeconds=[Math]::Round($watchClock.Elapsed.TotalSeconds,2)
      api=[ordered]@{ telemetry=(Get-ApiSnapshot '/telemetry'); tdp=(Get-ApiSnapshot '/tdp'); fan=(Get-ApiSnapshot '/fan'); version=(Get-ApiSnapshot '/version') }
      battery=(Get-BatterySnapshot); eventQuery=[pscustomobject]@{status=$eventResult.status;error=$eventResult.error}; events=$newEvents
    }
    if (-not (Add-DurableJsonLine $record)) { $stopReason='sizeLimit'; break }
    # Keep the last measurements from before a reboot, never attribute a post-boot reading to a crash.
    foreach($e in @($pendingEvents + $newEvents | Sort-Object timeUtc)){
      $known=($e.id -eq 41 -and $e.provider -eq 'Microsoft-Windows-Kernel-Power') -or
             ($e.id -eq 6008 -and $e.provider -eq 'EventLog') -or
             ($e.id -eq 1001 -and $e.provider -in 'Microsoft-Windows-WER-SystemErrorReporting','BugCheck')
      if (!$known -or $e.recordId -in $incidents.recordId){continue}
      $before=@()
      if($boot.lastBootUtc -and $e.timeUtc -ge $boot.lastBootUtc) {
        $before=$history.before
      }
      $incidents=@(($incidents + @([pscustomobject]@{recordId=$e.recordId;id=$e.id;at=$e.timeUtc;before=$before})) | Select-Object -Last 16)
    }
    $pendingEvents=@()
    $sample=Convert-ForgeSample $record -Raw
    $recent=@(($recent+@($sample)) | Select-Object -Last 24)
    Publish-ForgeStatus @{samples=$recent;incidents=$incidents;eventsReadable=($eventResult.status -ne 'unknown');intervalSeconds=$IntervalSeconds}
    $sampleCount++
    $spent=([DateTimeOffset]::Now-$captured).TotalSeconds
    $remaining = [Math]::Min([Math]::Max(0.1,$IntervalSeconds-$spent),[Math]::Max(0.1,($DurationMinutes * 60) - $watchClock.Elapsed.TotalSeconds))
    if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int][Math]::Max(100,$remaining * 1000)) }
  }
} finally {
  if ($stream) {
    try { [void](Add-DurableJsonLine ([pscustomobject]@{kind='footer';endedUtc=[DateTimeOffset]::UtcNow.ToString('o');elapsedSeconds=[Math]::Round($watchClock.Elapsed.TotalSeconds,2);sampleCount=$sampleCount;stopReason=$stopReason;pendingSummaryFailures=$statusFailures;bytesWritten=$bytesWritten})) } catch {}
    $stream.Dispose()
  }
  if ($hasMutex) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
if($stopReason -eq 'sizeLimit' -or !$sampleCount){throw 'Recorder failed to persist a complete capture.'}
[pscustomobject]@{ path=$logPath; samples=$sampleCount; stopReason=$stopReason; bytes=$bytesWritten; durationSeconds=[Math]::Round($watchClock.Elapsed.TotalSeconds,2) }
