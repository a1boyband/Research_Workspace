# 技术投资雷达 2.0

当前系统围绕技术瓶颈、商业逻辑、行业龙头实际参与、公司项目、原文证据和阶段门槛开展长期研究。界面沿用原系统的浅色卡片、绿色强调与左侧竖向导航。完整产品规则与工程边界见 [V2_DESIGN.md](V2_DESIGN.md)。

“产业研究”下分“产业链研究”和“股票研究”。产业链研究对已观察方向生成有来源的需求地图和产业链位置；股票研究含“赢家地图”和“股票信息”两个页签，复用 v1 的象限、评分和 A 股行情规则，数据在 v2 新表中从空白开始，不迁移 v1 历史记录。

后续 UI 设计与开发使用项目内的 [UI/UX Pro Max 技能](.agents/skills/ui-ux-pro-max/SKILL.md)；现有视觉风格和用户的具体要求仍为优先约束。

需要 Node.js 24。首次运行 `npm ci`，之后双击上级目录的 `打开雷达.cmd`；也可以分别运行 `npm run rsshub:start`、`npm run dev`。启动不会自动拉取公网资料，需在页面主动更新。v2 数据库默认 `data/radar-v2.db`，用 `npm run backup` 创建备份。迁移候选资料可运行 `npm run migrate:v2 -- <旧库绝对路径> <v2库绝对路径>`；仅合并旧信息库、RSSHub 配置、URL 与历史文章时先备份，再运行 `npm run import:v1-information -- <旧库绝对路径> <v2库绝对路径>`。迁移不会覆盖旧库，信息合并可重复执行。

本地验证：`npm test`、`npm run typecheck`、`npm run build`。自动检查通过后无需额外打开浏览器核对页面。
