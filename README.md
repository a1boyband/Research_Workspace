# 技术投资雷达系统

本目录是 Codex 项目的工作根目录。

- [可运行前后台工程](radar/README.md)：Next.js / TypeScript / Tailwind + SQLite；研究库默认为空，旧版演示记录已清理。
- [产品需求](radar/PRD.md)、[架构](radar/ARCHITECTURE.md)、[数据模型](radar/DATA_MODEL.md)、[评分规则](radar/SCORING.md)、[路线图](radar/ROADMAP.md)：供后续开发使用。
- `sources/`：原始设计参考资料。

进入 `radar` 后运行 `npm ci` 和 `npm run dev`，再打开 http://127.0.0.1:3000。测试命令及限制见 [验证记录](radar/VALIDATION.md)。

日常使用不需要打开 Codex：在 Windows 资源管理器双击本目录的 [打开雷达.cmd](打开雷达.cmd)，它会在后台启动正式版并打开浏览器；之后访问 `http://127.0.0.1:3000/`。如 3000 端口被占用，启动窗口会显示实际地址。关闭服务时双击 [停止雷达.cmd](停止雷达.cmd)。电脑重启后需要再次双击启动，且访问时电脑须保持开机。

本目录从先前的 ChatGPT 项目工作区迁入。依赖和构建缓存由锁文件重新生成，旧工作区保留作恢复副本。
