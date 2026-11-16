# 技术投资雷达工作区

- [radar](radar/README.md)：当前运行的 Next.js / TypeScript / SQLite 工程。产品与数据规则见 [V2_DESIGN.md](radar/V2_DESIGN.md)。
- [部署新电脑.cmd](部署新电脑.cmd)、[打开雷达.cmd](打开雷达.cmd)、[停止雷达.cmd](停止雷达.cmd)：安装、启动与停止服务。双机部署和加密数据导入导出见 [HOME_DEPLOY.md](radar/HOME_DEPLOY.md)。
- [配图](配图/)及根目录的产品讨论文档：保留为设计参考，不参与运行或构建。

进入 `radar` 后可运行 `npm ci`、`npm test`、`npm run typecheck` 和 `npm run build`。日常使用可双击“打开雷达.cmd”，然后访问 `http://127.0.0.1:3000/`（端口占用时以启动脚本输出为准）。数据库、加密密钥和备份位于 `radar/data`、`radar/backups`，不要当作构建缓存删除。
