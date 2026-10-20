$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$statePath = Join-Path $projectRoot 'data\standalone-server.json'
$rssStatePath = Join-Path $projectRoot 'data\rsshub-server.json'
if (-not (Test-Path -LiteralPath $statePath)) {
  Write-Host '没有正在运行的独立雷达服务。'
} else {
  $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
  $running = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
  if ($running -and $running.StartTime.ToUniversalTime() -eq ([datetime]$state.startedAt).ToUniversalTime()) {
    Stop-Process -Id $running.Id -Force
    Write-Host "已停止投资技术雷达（端口 $($state.port)）。"
  } else {
    Write-Host '独立服务已停止，正在清理旧状态。'
  }
  Remove-Item -LiteralPath $statePath -Force
}
if (Test-Path -LiteralPath $rssStatePath) {
  $rssState = Get-Content -LiteralPath $rssStatePath -Raw | ConvertFrom-Json
  $rssProcess = Get-Process -Id ([int]$rssState.pid) -ErrorAction SilentlyContinue
  if ($rssProcess -and [math]::Abs(($rssProcess.StartTime.ToUniversalTime() - ([datetime]$rssState.startedAt).ToUniversalTime()).TotalSeconds) -lt 5) {
    Stop-Process -Id $rssProcess.Id -Force
    Write-Host '已停止本机 RSSHub。'
  }
  Remove-Item -LiteralPath $rssStatePath -Force
}
