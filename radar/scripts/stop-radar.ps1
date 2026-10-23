$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$statePath = Join-Path $projectRoot 'data\standalone-server.json'
$rssStatePath = Join-Path $projectRoot 'data\rsshub-server.json'
if (-not (Test-Path -LiteralPath $statePath)) {
  Write-Host '没有正在运行的独立雷达服务。'
} else {
  $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
  $running = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
  $runningStart = try { if ($running) { $running.StartTime } } catch { $null }
  if ($runningStart -and $runningStart.ToUniversalTime() -eq ([datetime]$state.startedAt).ToUniversalTime()) {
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
  $rssStart = try { if ($rssProcess) { $rssProcess.StartTime } } catch { $null }
  if ($rssStart -and [math]::Abs(($rssStart.ToUniversalTime() - ([datetime]$rssState.startedAt).ToUniversalTime()).TotalSeconds) -lt 5) {
    Stop-Process -Id $rssProcess.Id -Force
    Write-Host '已停止本机 RSSHub。'
  }
  Remove-Item -LiteralPath $rssStatePath -Force
}
