# GPD Forge - reversible service updates. No changes to ProgramData. GPL-3.0-or-later.
# The service directory can be the working directory of a resident process. Swap just changed
# files and the web root, retaining previous generations even after a successful upgrade.

# New installations default to off. On upgrades, preserve a previous explicit machine opt-in.
function Get-ForgeGpuProfiles([bool]$Existing, [string]$Previous, [bool]$Enable, [bool]$Disable) {
    if ($Enable -and $Disable) { throw 'Conflicting GPU profile switches.' }
    return $Enable -or ($Existing -and !$Disable -and $Previous -eq '1')
}

function Get-ForgeEnvironment([string[]]$Previous, [string[]]$Managed) {
    $keep = @($Previous | Where-Object {
        $_ -and $_ -notmatch '^GPDFORGE_(AUTO_PROFILES|ENABLE_(HARDWARE|FAN_CONTROL|FPS|GPU_TEMPERATURE|GPU_PROFILES))='
    })
    @($keep + $Managed)
}

function Get-ForgeUpdate([string]$Root, [string]$Stage) {
    $rootPath = (Get-Item -LiteralPath $Root).FullName
    $stagePath = (Get-Item -LiteralPath $Stage).FullName
    if ((Split-Path $stagePath -Parent) -ne $rootPath -or (Split-Path $stagePath -Leaf) -notmatch '^stage-[a-f0-9]{32}$') {
        throw 'Expected a private staging directory inside the installation.'
    }
    $live = Join-Path $rootPath 'service'
    $backup = Join-Path $rootPath ('backup-service-' + [Guid]::NewGuid().ToString('N'))
    foreach ($path in @($rootPath, $stagePath, $live)) {
        if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Refusing redirected installation path $path"
        }
    }
    $updates = [Collections.Generic.List[object]]::new()
    foreach ($file in Get-ChildItem -LiteralPath $stagePath -Force -Recurse) {
        if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected staging link' }
        $relative = $file.FullName.Substring($stagePath.Length + 1)
        $dest = Join-Path $live $relative
        if ((Test-Path -LiteralPath $dest) -and ((Get-Item -Force -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unexpected link at $dest"
        }
        $web = $relative -eq 'wwwroot'
        if (($file.PSIsContainer -and !$web) -or $relative.StartsWith('wwwroot\')) { continue }
        if (!$web -and (Test-Path -LiteralPath $dest) -and
            ((Get-FileHash -LiteralPath $dest).Hash -eq (Get-FileHash -LiteralPath $file.FullName).Hash)) { continue }
        $updates.Add([pscustomobject]@{From=$file.FullName; To=$dest; Old=(Join-Path $backup $relative); Web=$web; Saved=$false; Installed=$false})
    }
    [pscustomobject]@{ Items=$updates; Backup=$backup }
}

function Move-ForgePayload($From, $To, $Web) {
    [IO.Directory]::CreateDirectory((Split-Path $To -Parent)) | Out-Null
    for ($i = 0; $i -lt 10; $i++) {
        try {
            if ($Web) { [IO.Directory]::Move($From,$To) }
            else { [IO.File]::Move($From,$To) }
            return
        } catch {
            if ($i -eq 9) { throw }
            Start-Sleep -Milliseconds 300
        }
    }
}

function Install-ForgePayload($Plan) {
    foreach ($item in $Plan.Items) {
        if (Test-Path -LiteralPath $item.To) {
            Move-ForgePayload $item.To $item.Old $item.Web
            $item.Saved=$true
        }
        Move-ForgePayload $item.From $item.To $item.Web
        $item.Installed=$true
    }
}

function Undo-ForgePayload($Plan) {
    foreach ($item in $Plan.Items) {
        if ($item.Installed) { Move-ForgePayload $item.To $item.From $item.Web }
        if ($item.Saved) { Move-ForgePayload $item.Old $item.To $item.Web }
    }
}

function Wait-ForgeReady([string]$Url, [string]$Commit) {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            $health = Invoke-RestMethod "$Url/health" -TimeoutSec 2
            $version = Invoke-RestMethod "$Url/version" -TimeoutSec 2
            if ($health.ok -and $health.watchdog.state -eq 'ready' -and
                (!$Commit -or $version.commit -eq $Commit)) { return }
        } catch { }
        Start-Sleep -Milliseconds 750
    }
    throw 'Updated service failed its telemetry and control readiness check.'
}
