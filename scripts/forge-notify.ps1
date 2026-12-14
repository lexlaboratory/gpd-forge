# GPD Forge - session tray + local alert bridge. GPL-3.0-or-later.
#
# Runs in the user's session because the daemon runs as LocalSystem in session 0 and cannot show a
# tray icon or a notification there. Hosted by the signed powershell.exe, so it runs under Smart App
# Control without shipping an unsigned binary of our own.
#
# The tray is the app's smallest surface, so it carries the same rule as the rest of the redesign:
# it shows what is measured and nothing else.
param(
  [string]$Api = 'http://127.0.0.1:8787',
  [int]$IntervalSec = 5,
  [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$mutex = New-Object System.Threading.Mutex($false, 'Global\GPDForge.Tray')
if (-not $mutex.WaitOne(0, $false)) { exit 0 }

$appExe = Join-Path $env:ProgramFiles 'GPD Forge\GPD Forge.exe'

# The desktop shell cannot be handed a route, so a deep link has to go through the browser, which
# the daemon serves the same UI to.
#
# Defaults to the browser (Via 0: served by the signed daemon, never blocked by Smart App
# Control) rather than the native .exe. The native shell has no signed release yet — SAC judges
# each unsigned build individually and inconsistently (see docs/signing.md), so making it the
# default click target means the tray's own "open" action can dead-end in a SAC block. Opening
# the native window is still available, deliberately, from its own menu item below.
function Open-Forge {
  param([string]$Hash = '')
  Start-Process "$Api$(if ($Hash) { "/#$Hash" })"
}

function Open-ForgeNative {
  if (Test-Path $appExe) { Start-Process $appExe }
  else { $ni.ShowBalloonTip(4000, 'GPD Forge', 'Native window not found - is GPD Forge installed?', [System.Windows.Forms.ToolTipIcon]::Warning) }
}

$ni = New-Object System.Windows.Forms.NotifyIcon
$iconPath = Join-Path $env:ProgramFiles 'GPD Forge\icon.ico'
if (Test-Path $iconPath) { $ni.Icon = New-Object System.Drawing.Icon($iconPath) }
else { $ni.Icon = [System.Drawing.SystemIcons]::Information }
$ni.Text = 'GPD Forge'
$ni.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
($menu.Items.Add('Open GPD Forge')).Add_Click({ Open-Forge })
($menu.Items.Add('Alerts')).Add_Click({ Open-Forge -Hash 'alerts' })
($menu.Items.Add('Open native window (unsigned, may be blocked)')).Add_Click({ Open-ForgeNative })
$menu.Items.Add('-') | Out-Null
# Panic cool is here because the moment you want it is the moment you do not want to go looking for
# a window: floor the TDP and max the fan from the tray, in one click.
($menu.Items.Add('Panic cool')).Add_Click({
  try {
    $r = Invoke-RestMethod "$Api/panic" -Method Post -TimeoutSec 8
    $msg = if ($r.applied) { "Floored to $($r.stapmW) W, fan Aggressive." } else { "Requested $($r.stapmW) W floor - not verified." }
    $icon = if ($r.applied) { [System.Windows.Forms.ToolTipIcon]::Info } else { [System.Windows.Forms.ToolTipIcon]::Warning }
    $ni.ShowBalloonTip(4000, 'GPD Forge - Panic cool', $msg, $icon)
  } catch {
    $ni.ShowBalloonTip(4000, 'GPD Forge', 'Panic cool failed - the daemon did not answer.', [System.Windows.Forms.ToolTipIcon]::Error)
  }
})
$menu.Items.Add('-') | Out-Null
($menu.Items.Add('Exit tray icon')).Add_Click({ $script:stop = $true })
$ni.ContextMenuStrip = $menu
$ni.Add_DoubleClick({ Open-Forge })
$ni.Add_BalloonTipClicked({ Open-Forge -Hash 'alerts' })

if ($SelfTest) {
  $ni.ShowBalloonTip(1500, 'GPD Forge', 'Tray self-test OK', [System.Windows.Forms.ToolTipIcon]::Info)
  Start-Sleep -Milliseconds 300
  $ni.Visible = $false; $ni.Dispose(); $mutex.ReleaseMutex(); $mutex.Dispose()
  Write-Output 'SELFTEST_OK tray'
  exit 0
}

# A repeated observation is not an escalation. Keep the peak until recovery.
function Get-ForgeNotifications($summary, [hashtable]$seen) {
  $labels=@{thermal='CPU temperature high';sensor='CPU sensor unavailable';control='Power limit unverified';battery='Battery low'}
  $current=@{}
  foreach($alarm in $summary.active) {
    $id=[string]$alarm.episodeId
    if(!$id){continue}
    $critical=$alarm.severity -eq 'Critica'
    $current[$id]=$critical -or $seen[$id]
    if(!$seen.ContainsKey($id) -or ($critical -and !$seen[$id])){
      $title=$labels[$alarm.key]
      if(!$title){$title='Guardian'}
      [pscustomobject]@{title=$title;severity=$alarm.severity;message='Open GPD Forge to review active alerts.'}
    }
  }
  # Legacy services and non-guardian records have no live episode stream.
  $a=$summary.latest
  if($a -and ($null -eq $summary.active -or (!$a.episodeId -and $a.dedupeKey -notlike 'guardian:*'))){
    $id="row:$($a.id)"
    $current[$id]=$true
    if(!$a.acknowledged -and $a.severity -ne 'Info' -and !$seen.ContainsKey($id)){ $a }
  }
  $seen.Clear()
  foreach($id in $current.Keys){$seen[$id]=$current[$id]}
}

$seen=@{}
$script:stop = $false

try {
  while (-not $script:stop) {
    [System.Windows.Forms.Application]::DoEvents()

    # Live hover text. A tray icon that says the same sentence forever tells you nothing; this one
    # answers "is it hot, and what mode am I in?" without opening anything. Capped at 63 chars
    # because NotifyIcon.Text silently throws above that.
    try {
      $t = Invoke-RestMethod "$Api/telemetry" -TimeoutSec 3
      $m = Invoke-RestMethod "$Api/mode" -TimeoutSec 3
      $fps = if ($t.fps -gt 0) { " | $([Math]::Round($t.fps)) fps" } else { '' }
      $text = "GPD Forge | $($m.active) | $([Math]::Round($t.cpuTempC))C | $([Math]::Round($t.packageW))W$fps"
      $ni.Text = if ($text.Length -gt 63) { $text.Substring(0, 63) } else { $text }
    } catch {
      $ni.Text = 'GPD Forge - daemon not answering'
    }

    try {
      $summary = Invoke-RestMethod "$Api/alerts/summary" -TimeoutSec 4
      foreach ($a in (Get-ForgeNotifications $summary $seen)) {
        $kind = if ($a.severity -eq 'Critica') { [System.Windows.Forms.ToolTipIcon]::Error }
                else { [System.Windows.Forms.ToolTipIcon]::Warning }
        $ni.ShowBalloonTip(6500, "GPD Forge | $($a.title)", $a.message, $kind)
      }
    } catch { }

    Start-Sleep -Seconds ([Math]::Max(1, $IntervalSec))
  }
} finally {
  $ni.Visible = $false; $ni.Dispose(); $mutex.ReleaseMutex(); $mutex.Dispose()
}
