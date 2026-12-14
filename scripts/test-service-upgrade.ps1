# GPL-3.0-or-later. Filesystem-only verification. Does not invoke the installer or Windows SCM.
$ErrorActionPreference='Stop'
. "$PSScriptRoot\service-upgrade.ps1"

$errors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'install-gpd-forge.ps1'), [ref]$null, [ref]$errors)
if ($errors) { throw ($errors | Out-String) }

if (!(Get-ForgeGpuProfiles $true '1' $false $false)) { throw 'Lost GPU profile opt-in on upgrade' }
if (Get-ForgeGpuProfiles $false '1' $false $false) { throw 'Inherited stale GPU permission on fresh install' }
if (Get-ForgeGpuProfiles $true '1' $false $true) { throw 'Explicit GPU opt-out failed' }
if (!(Get-ForgeGpuProfiles $false '' $true $false)) { throw 'Explicit GPU opt-in failed' }
if (Get-ForgeGpuProfiles $true '' $false $false) { throw 'Absent GPU permission elevated' }
$rejected = $false
try { Get-ForgeGpuProfiles $true '1' $true $true } catch { $rejected = $true }
if (!$rejected) { throw 'Conflicting GPU permissions accepted' }

$root=Join-Path ([IO.Path]::GetTempPath()) ('forge-test-' + [Guid]::NewGuid().ToString('N'))
$stage=Join-Path $root ('stage-' + [Guid]::NewGuid().ToString('N'))
$live=Join-Path $root 'service'
try {
    foreach ($folder in @($live,$stage)) {
        [IO.Directory]::CreateDirectory("$folder\wwwroot") | Out-Null
        [IO.File]::WriteAllText("$folder\same.dll",'unchanged')
        [IO.File]::WriteAllText("$folder\test.dll",$folder)
        [IO.File]::WriteAllText("$folder\wwwroot\index.html",$folder)
    }
    [IO.File]::WriteAllText("$stage\added.dll",'new')
    [IO.File]::WriteAllText("$live\settings.json",'existing')
    $envLines = @(Get-ForgeEnvironment @('GPDFORGE_TDP_BACKEND=example','GPDFORGE_ENABLE_FPS=1','GPDFORGE_AUTO_PROFILES=1') @('GPDFORGE_AUTO_PROFILES=0'))
    if (($envLines -join ',') -ne 'GPDFORGE_TDP_BACKEND=example,GPDFORGE_AUTO_PROFILES=0') { throw "Environment merge failed" }
    $plan=Get-ForgeUpdate $root $stage
    if ($plan.Items.Count -ne 3) { throw "Should stage only changed payloads" }
    Install-ForgePayload $plan
    if ((Get-Content "$live\test.dll") -ne $stage -or (Get-Content "$live\wwwroot\index.html") -ne $stage) { throw "Wrong candidate" }
    Undo-ForgePayload $plan
    if ((Get-Content "$live\test.dll") -ne $live -or (Get-Content "$live\wwwroot\index.html") -ne $live -or
        (Test-Path "$live\added.dll") -or (Get-Content "$live\settings.json") -ne 'existing') { throw "Rollback failed" }
    $broken=Get-ForgeUpdate $root $stage
    [IO.File]::Delete("$stage\test.dll")
    $failed=$false
    try { Install-ForgePayload $broken }
    catch { $failed=$true; Undo-ForgePayload $broken }
    if (!$failed -or (Get-Content "$live\test.dll") -ne $live -or (Test-Path "$live\added.dll")) { throw 'Partial rollback failed' }
    Write-Host 'PASS: installer syntax, environment merge, deployment, rollback, partial rollback'
} finally {
    $actual=(Resolve-Path -LiteralPath $root).Path
    if ($actual -eq [IO.Path]::GetFullPath($root) -and
        (Split-Path $actual -Leaf) -match '^forge-test-[0-9a-f]{32}$' -and
        (Split-Path $actual -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\')) {
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
