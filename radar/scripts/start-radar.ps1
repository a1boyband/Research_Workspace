param(
  [switch]$NoBrowser,
  [int]$PreferredPort = 3000
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$dataDir = Join-Path $projectRoot 'data'
$statePath = Join-Path $dataDir 'standalone-server.json'
$nextBin = Join-Path $projectRoot 'node_modules\next\dist\bin\next'
$buildId = Join-Path $projectRoot '.next\BUILD_ID'
$rssStatePath = Join-Path $dataDir 'rsshub-server.json'
$rssScript = Join-Path $projectRoot 'scripts\rsshub-server.mjs'
$rssPort = if ($env:RADAR_RSSHUB_PORT) { [int]$env:RADAR_RSSHUB_PORT } else { 1200 }
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null

function Test-ManagedProcess($state) {
  if (-not $state -or -not $state.pid -or -not $state.startedAt) { return $false }
  $running = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
  if (-not $running) { return $false }
  $runningStart = try { $running.StartTime } catch { $null }
  return [bool]($runningStart -and $runningStart.ToUniversalTime() -eq ([datetime]$state.startedAt).ToUniversalTime())
}

function Test-PortAvailable([int]$port) {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $port)
  try { $listener.Start(); return $true }
  catch { return $false }
  finally { $listener.Stop() }
}

function Wait-ForRadar([int]$port, [int]$attempts) {
  for ($i = 0; $i -lt $attempts; $i++) {
    try {
      $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200 -and $response.Content.Contains('投资技术雷达')) { return $true }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Test-RssHubHealth {
  try {
    $response = Invoke-RestMethod -Uri "http://127.0.0.1:$rssPort/healthz" -TimeoutSec 2
    return $response.ok -eq $true -and $response.mode -eq 'npm'
  } catch { return $false }
}

function Start-LocalRssHub {
  if (Test-RssHubHealth) { Write-Host '本机 RSSHub 已在运行。'; return }
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $nodeCommand -or -not (Test-Path -LiteralPath $rssScript) -or -not (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules\rsshub'))) {
    Write-Warning '本机 RSSHub 依赖未安装。请先运行 npm ci。'
    return
  }
  $rssStdout = Join-Path $dataDir 'rsshub.out.log'
  $rssStderr = Join-Path $dataDir 'rsshub.err.log'
  $rssProcess = Start-Process -FilePath $nodeCommand.Source -ArgumentList @('scripts/rsshub-server.mjs') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $rssStdout -RedirectStandardError $rssStderr -PassThru
  for ($i = 0; $i -lt 40; $i++) {
    if (Test-RssHubHealth) {
      @{ pid = $rssProcess.Id; startedAt = $rssProcess.StartTime.ToUniversalTime().ToString('o'); port = $rssPort } | ConvertTo-Json | Set-Content -LiteralPath $rssStatePath -Encoding UTF8
      Write-Host "本机 RSSHub 已启动：http://127.0.0.1:$rssPort/"
      return
    }
    $rssProcess.Refresh()
    if ($rssProcess.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $rssProcess.HasExited) { Stop-Process -Id $rssProcess.Id -Force }
  $tail = if (Test-Path -LiteralPath $rssStderr) { (Get-Content -LiteralPath $rssStderr -Tail 8) -join "`n" } else { '' }
  Write-Warning "本机 RSSHub 启动失败。$tail"
}

Set-Location -LiteralPath $projectRoot
# Only this launcher process and its child services are affected; user-level
# proxy settings remain untouched. Eastmoney alone can fall back to a proxy.
foreach ($proxyName in @('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'PROXY_URI', 'PROXY_URIS', 'PROXY_PROTOCOL', 'PROXY_HOST', 'PROXY_PORT', 'PROXY_AUTH', 'PROXY_URL_REGEX', 'PROXY_STRATEGY', 'PROXY_FAILOVER_TIMEOUT', 'PROXY_HEALTH_CHECK_INTERVAL', 'PAC_URI', 'PAC_SCRIPT', 'GLOBAL_AGENT_HTTP_PROXY', 'GLOBAL_AGENT_HTTPS_PROXY', 'NODE_USE_ENV_PROXY')) {
  Remove-Item -LiteralPath "Env:$proxyName" -ErrorAction SilentlyContinue
}
$localEnv = Join-Path $projectRoot '.env.local'
$explicitEastmoneyProxy = (Test-Path -LiteralPath $localEnv) -and [bool](Select-String -LiteralPath $localEnv -Pattern '^\s*RADAR_EASTMONEY_PROXY_URL\s*=\s*\S+' -Quiet)
if (-not $env:RADAR_EASTMONEY_PROXY_URL -and -not $explicitEastmoneyProxy) {
  $internetSettings = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
  if ($internetSettings.ProxyEnable -eq 1 -and $internetSettings.ProxyServer) {
    $proxyEntry = [string]$internetSettings.ProxyServer
    if ($proxyEntry.Contains(';')) {
      $proxyEntry = @($proxyEntry.Split(';') | Where-Object { $_ -like 'https=*' } | Select-Object -First 1) -replace '^https=', ''
    }
    if ($proxyEntry -match '^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\]):\d{1,5}$') {
      $env:RADAR_EASTMONEY_PROXY_URL = "http://$proxyEntry"
    }
  }
}
Start-LocalRssHub
$state = $null
if (Test-Path -LiteralPath $statePath) {
  try { $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json }
  catch { $state = $null }
}
if ((Test-ManagedProcess $state) -and (Wait-ForRadar ([int]$state.port) 2)) {
  $url = "http://127.0.0.1:$($state.port)/"
  Write-Host "投资技术雷达已在运行：$url"
  if (-not $NoBrowser) { Start-Process -FilePath $url }
  exit 0
}
if (Test-Path -LiteralPath $statePath) { Remove-Item -LiteralPath $statePath -Force }

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) { throw '未找到独立安装的 Node.js。请安装 Node.js 24，并重新打开启动脚本。' }
if (-not (Test-Path -LiteralPath $nextBin)) { throw '依赖未安装。请在 radar 目录先运行 npm ci。' }

$needsBuild = -not (Test-Path -LiteralPath $buildId)
if (-not $needsBuild) {
  $builtAt = (Get-Item -LiteralPath $buildId).LastWriteTimeUtc
  $inputs = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'src') -Recurse -File)
  foreach ($name in @('package.json', 'package-lock.json', 'next.config.ts')) {
    $path = Join-Path $projectRoot $name
    if (Test-Path -LiteralPath $path) { $inputs += Get-Item -LiteralPath $path }
  }
  $needsBuild = @($inputs | Where-Object { $_.LastWriteTimeUtc -gt $builtAt }).Count -gt 0
}
if ($needsBuild) {
  Write-Host '正在生成最新网页版本，请稍候…'
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw '网页构建失败，请查看上方错误。' }
}

$port = $PreferredPort
while ($port -le ($PreferredPort + 20) -and -not (Test-PortAvailable $port)) { $port++ }
if ($port -gt ($PreferredPort + 20)) { throw '没有可用的本地端口。' }

$stdout = Join-Path $dataDir 'standalone.out.log'
$stderr = Join-Path $dataDir 'standalone.err.log'
$process = Start-Process -FilePath $node.Source -ArgumentList @(
  'node_modules/next/dist/bin/next', 'start', '--hostname', '0.0.0.0', '--port', [string]$port
) -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
if (-not (Wait-ForRadar $port 60)) {
  $process.Refresh()
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force }
  $tail = if (Test-Path -LiteralPath $stderr) { (Get-Content -LiteralPath $stderr -Tail 12) -join "`n" } else { '' }
  throw "雷达未能启动。$tail"
}

@{
  pid = $process.Id
  startedAt = $process.StartTime.ToUniversalTime().ToString('o')
  port = $port
} | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
$url = "http://127.0.0.1:$port/"
Write-Host "投资技术雷达已启动：$url"
Write-Host '从资源管理器启动后，服务可独立于 Codex 运行。若要停止，请双击「停止雷达.cmd」。'
if (-not $NoBrowser) { Start-Process -FilePath $url }
