# 在另一台 Windows 电脑部署雷达

## 安装

1. 安装 Windows 10/11 和 Node.js 24 LTS。运行 `node -v` 确认主版本为 24。项目无需单独安装 Python 或 SQLite 服务。
2. 将完整 `ResearchWorkspace` 工程复制或检出到新电脑的本地目录。代码版本应与导出数据的电脑一致。`node_modules`、`.next`、`data` 和 `backups` 无需复制。
3. 双击 `ResearchWorkspace\部署新电脑.cmd`，安装依赖、腾讯 WeStock 程序并构建网页。首次运行需联网下载 npm 包和 WeStock。安装脚本会校验 WeStock 发布签名及文件哈希；程序保存在 `radar/data/westock/bin/`，不上传到 Git。
4. 首次使用腾讯板块、资金数据前，在新电脑完成 WeStock 授权。于 `radar` 目录打开 PowerShell，运行 `$env:WESTOCK_HOME = (Join-Path (Get-Location) 'data/westock/home')`，再运行 `& .\data\westock\bin\westock.exe auth status`。如提示 `AUTH_REQUIRED`，使用系统浏览器打开命令给出的链接，并在有效期内运行 `& .\data\westock\bin\westock.exe auth fetch --wait 300`，直到显示 `TOKEN_READY`。授权保存在该电脑的 `data/westock/home/`，不要上传到 Git。
5. 双击 `ResearchWorkspace\打开雷达.cmd`，打开“系统配置 → 数据同步”，选择原电脑导出的 `.rds` 文件并输入密码。导入完成后服务自动重启。

更新代码时，在停止服务后再次运行 `部署新电脑.cmd`。部署脚本不会覆盖本机数据库。

## 两台电脑交接数据

1. 在当前电脑的“系统配置 → 数据同步”设置至少 12 个字符的密码，点击“导出数据”，下载加密 `.rds` 文件。
2. 自行选择文件传输方式，将文件送到另一台电脑。系统不配置网盘、Git 或其他传输渠道，也不会自动同步。
3. 在另一台电脑打开“数据同步”，选择该文件，输入导出密码，确认覆盖本机数据并导入。系统先备份原数据库和 AI 密钥，再替换数据并重启。

导出文件包含主数据库和用于解密 AI 配置的本机密钥，采用 AES-256-GCM 加密。密码遗失后无法解开旧文件。导入不会合并两台电脑分别产生的修改；下一次换机前，应从当前使用的电脑重新导出。导入前的本机数据保存在 `backups/import-...`。

运行中的 `radar-v2.db`、`-wal`、`-shm` 不应直接作为交接文件。导出使用 SQLite 备份 API 制作一致性快照。`.env.local`、WeStock 程序及授权、日志和构建缓存不包含在导出文件内；新电脑需要单独配置本机环境变量并完成 WeStock 授权。

## 家用局域网访问

如果主电脑保持开机，也可以只在主电脑运行雷达，在另一台电脑访问 `http://主电脑局域网IP:3000/`。这样两台电脑使用同一份数据库，不需要导入导出。主电脑可运行 `ipconfig` 查看 IPv4 地址。仅在可信的家庭网络使用，不要将端口映射到公网。
