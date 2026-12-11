# 技术投资雷达工作区

从产业发现、产业链研究到股票研究与证据跟踪，建立可追溯的长期研究工作台。

## 演示预览

![技术投资雷达完整演示：产业发现、产业链研究、股票研究与信息跟踪](docs/demo/radar-demo.gif)

演示时长约 1 分 52 秒，包含 19 个页面与主要交互。画面来自实际运行界面与已有研究记录，个人交易明细已脱敏；部分外部数据源的加载或异常状态按实际情况保留。历史行情与研究评级仅用于功能展示。

## 项目与使用

- [radar](radar/README.md)：当前运行的 Next.js / TypeScript / SQLite 工程。产品与数据规则见 [V2_DESIGN.md](radar/V2_DESIGN.md)。
- [部署新电脑.cmd](部署新电脑.cmd)、[打开雷达.cmd](打开雷达.cmd)、[停止雷达.cmd](停止雷达.cmd)：安装、启动与停止服务。双机部署和加密数据导入导出见 [HOME_DEPLOY.md](radar/HOME_DEPLOY.md)。
- [配图](配图/)及根目录的产品讨论文档：保留为设计参考，不参与运行或构建。

进入 `radar` 后可运行 `npm ci`、`npm test`、`npm run typecheck` 和 `npm run build`。日常使用可双击“打开雷达.cmd”，然后访问 `http://127.0.0.1:3000/`（端口占用时以启动脚本输出为准）。数据库、加密密钥和备份位于 `radar/data`、`radar/backups`，不要当作构建缓存删除。
