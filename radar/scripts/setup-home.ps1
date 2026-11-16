param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $projectRoot

$node = Get-Command node.exe -ErrorAction SilentlyContinue
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $node -or -not $npm) {
  throw '需要 Node.js 24 LTS。请从 https://nodejs.org/ 安装后重新打开终端，再运行本脚本。'
}
$major = [int]((& node.exe -p 'process.versions.node').Split('.')[0])
if ($major -ne 24) { throw "当前 Node.js 版本为 $(& node.exe -v)，本项目需要 Node.js 24 LTS。" }

if (-not (Test-Path -LiteralPath '.env.local')) {
  Copy-Item -LiteralPath '.env.example' -Destination '.env.local'
  Write-Host '已创建 .env.local。'
}
New-Item -ItemType Directory -Path 'data' -Force | Out-Null
Write-Host '正在安装项目依赖（包括 Next.js 和本机 RSSHub）…'
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci 失败，请检查网络和上方错误。' }
if (-not $SkipBuild) {
  Write-Host '正在构建网页…'
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw '构建失败，请检查上方错误。' }
}
Write-Host ''
Write-Host '部署完成。'
Write-Host '首次在新电脑使用：运行项目根目录的「打开雷达.cmd」，在「系统配置 → 数据同步」选择加密文件导入。'
Write-Host '详细步骤：HOME_DEPLOY.md'
