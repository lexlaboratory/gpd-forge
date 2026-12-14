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
  'PASS rotation, quota, interrupted write, invalid path, atomic status and preservation'
} finally {if($stream){$stream.Dispose()}}
