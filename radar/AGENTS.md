# 后续 Codex 开发约定

## v2.0 当前工程

- 当前运行产品规则与数据结构以 `V2_DESIGN.md`、`src/lib/v2/` 和 `src/lib/stock/` 为准。股票研究按用户新要求复用 v1 的评分、象限图与行情规则，使用 v2 独立新表；不复制 v1 历史数据或旧 SQLite 表。
- 后续涉及页面、组件、交互或可访问性的设计和开发，先阅读并应用项目内 `.agents/skills/ui-ux-pro-max/SKILL.md`；按任务范围使用其本地检索脚本和适用的检查项。`.agents/skills/ui_desgin.md` 可作补充。沿用现有浅色底、绿色强调、卡片和左侧竖向导航；用户的具体设计要求优先，不因技能推荐而整体换风格。
- v2 数据库为 `data/radar-v2.db`；旧版数据库及历史备份已清理，当前运行库不纳入 Git。技术级阶段、技术介绍和有对应来源的核心企业由 AI 直接写入，所用证据标为 `ai_accepted`，与人工核验的 `verified` 区分。旧公司项目、商业论点和里程碑研究流程已退出当前版本。
- DeepSeek V4.1 Flash 的 Search/Fetch 为独立 `/v1/tools/search`、`/v1/tools/fetch` 接口；同产业顶层任务保持互斥，公司定位和评分每次请求仍只分析一家公司，独立公司可限流并行。全进程 AI 请求默认并发 4、单任务公司默认并发 2，搜索与推理共用上限；腾讯行情保持原有串行策略。按候选顺序汇总，每家公司完成即由同步汇总入口保存检查点；企业阶段逐篇研判仍串行。缺失资料用 null，不将搜索摘要或 AI 推断当已证实事实。
- 技术发现使用一级领域内人工维护的核心企业名称作检索词；只自动收入有来源且能解释产业级架构变革或产业链升级的二级技术，默认不观察。单点优化和常规迭代不入池。删除技术后 30 天内自动发现须按名称及别名过滤，人工添加可覆盖。

- 此目录为可开发工程，上级 `sources/` 为迁入的参考资料；修改来源文件前应保留原文，并同步检查引用它的文档。
- 先阅读 README、V2_DESIGN 和相关代码，再改领域规则。用户最新明确要求优先。
- 使用 Next.js App Router / TypeScript strict / Tailwind。领域纯函数放 src/lib；数据来源与视图分离。禁止把密钥写入客户端或提交 .env。
- 首次建库为空；旧库中标记为演示的数据在迁移时清理。真实数据由来源同步和人工复核产生。没有来源就用 null / 待核验，不编造来源链接、财务、真实客户、龙头参与或真实公司评级。
- 事实/假设/推断、来源可信度、复核状态和模型置信度分开。技术级 AI 阶段判断须引用对应来源并保留变更历史；资料不足保持未知，不能把单家公司部署等同于整项技术阶段。AI 直接采纳的证据不冒充人工已核验。
- A–K 定义以 V2_DESIGN 为准，E/F 是研究窗口；不能用高分自动升级，不能把 E/F 等同买入。
- 龙头已计入 20% 权重，避免重复乘加。角色与领域匹配要解释，供应链动作不能反推终端采用。
- 当前版本停用商业闭环评分：候选池分析、自动发现及 API 都不得发起评分请求；旧商业论点及评分成果已按用户要求清理。若以后重新启用，需用户明确提出。
- 改评分或数据结构需更新 V2_DESIGN 与迁移说明；不能无声重写历史评估。
- 量价增长相乘；未知不等于零；生产/出货/销售、单位/币种/期间不可混淆。
- 修改领域规则运行 `npm test`，涉及交互、接口、数据或计算逻辑时运行相应类型检查、测试与构建；完整工程交付运行 `npm run typecheck` 与 `npm run build`。如环境阻塞，准确记录未完成的验证，不声称通过。
- 所有会创建后台任务的按钮都要覆盖“提交中→排队中→执行中→成功/失败”完整生命周期：提交中及排队/执行期间按钮置灰且显示对应状态，任务状态从后台持久化数据恢复并自动刷新，页面刷新后仍正确；同一目标的重复请求也须在后台去重或拒绝，不得仅靠前端 `busy` 或 HTTP 请求完成状态防重。交互检查须包含重复点击与任务完成后恢复。
- 同一表单内并列的操作按钮须使用一致的按钮形态与尺寸，包括高度、内边距、字体、字重、圆角和可点击区域；不得混用实体按钮与裸文本按钮。实现后检查同组按钮的对齐、禁用状态和键盘焦点；用户明确要求样式一致时，背景、边框和文字颜色也保持一致。
- 信息列表的分类筛选统一复用 v1 的 `app-multi-filter` 多选下拉形态及交互（当前封装为 `TableMultiSelectFilter`），保留清除筛选、选中数量、键盘 Escape 与点击外部关闭；同类表头不要临时改用原生 `<select>`。监控类事件表统一沿用 `app-monitor-table-wrap` / `app-monitor-table` 的七列宽度、行内描边按钮和已读样式；相同用途的操作按钮须复用现有样式，不单独创造尺寸或视觉形态。
- 所有列表分页统一使用 `src/app/app-pagination.tsx` 的 `AppPagination`，沿用“重要论证信息”右下角样式：右对齐，显示“第 X / Y 页 · 共 N 条 · 每页 M 条”，依次提供首页、上一页、下一页、尾页；首尾页按钮正确禁用，保留各列表自身的每页条数。不要再新建局部分页按钮样式。
- 简单的纯 UI 视觉修改（例如颜色、间距、字体或静态装饰）不要求先执行完整检查；若触及交互、数据、可访问性或计算行为，应运行相应检查。生产服务重新打包与重启需要确认没有进行中的 AI 任务。
- 相应自动测试通过后，不再额外打开浏览器核对页面或运行独立的页面目视检查；直接继续必要的发布步骤。
- 用户在开发和调试时开启代理。Codex 的测试环境遇到 `connect EACCES` 等连接权限或公网访问失败时，先记录为环境限制，继续完成可离线验证的检查；不要仅凭此类错误判定业务代码有缺陷、修改直连/代理策略或阻断交付。需要判断真实网络可用性时，应在用户实际运行环境另行复测，并明确说明尚未验证的部分。
- 保持中文、键盘可用及支持/反向证据。后续 UI 改动以 PC 桌面端为目标，无需新增手机端适配。新增外部抓取先处理 SSRF、授权、去重与审计。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
