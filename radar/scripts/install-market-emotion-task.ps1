$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$collector = Join-Path $PSScriptRoot 'collect-market-emotion.mjs'
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + $collector + '"') -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At 15:30
Register-ScheduledTask -TaskName 'RadarMarketEmotion' -Action $action -Trigger $trigger -Description 'Collect A-share market emotion after close on weekdays' -Force | Out-Null
Write-Output 'Scheduled RadarMarketEmotion for weekdays at 15:30 local time.'
