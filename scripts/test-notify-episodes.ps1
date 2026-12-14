$ErrorActionPreference='Stop'
$tokens=$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile("$PSScriptRoot\forge-notify.ps1",[ref]$tokens,[ref]$errors)
if($errors){throw $errors[0]}
$fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-ForgeNotifications'},$true)
if(!$fn){throw 'Missing episode filter'}
. ([scriptblock]::Create($fn.Extent.Text))
$seen=@{}
$alarm=@{key='thermal';episodeId='a';severity='Aviso';count=1}
$s=@{active=@($alarm); monitoring=$true}
function Assert-Notifications($expected) {
  $actual=@(Get-ForgeNotifications $s $seen)
  if($actual.Count -ne $expected){throw "Expected $expected but got $($actual.Count)"}
}
Assert-Notifications 1
$alarm.count=100
Assert-Notifications 0
$alarm.severity='Critica'
Assert-Notifications 1
$alarm.severity='Aviso'
Assert-Notifications 0
$alarm.severity='Critica'
Assert-Notifications 0
$s.active=@()
$s.latest=@{id='old';dedupeKey='guardian:thermal-critical';severity='Critica';acknowledged=$false}
Assert-Notifications 0
$alarm.episodeId='b'
$s.active=@($alarm,@{key='control';episodeId='c';severity='Aviso'})
Assert-Notifications 2
$s=@{latest=@{id='legacy';severity='Aviso';count=1}}
Assert-Notifications 1
$s.latest.count=100
Assert-Notifications 0
'PASS new episode, escalation, recovery, concurrent alerts, legacy'
