---
name: radar-opportunity-evidence
description: "Collect and verify A-share industry-opportunity inputs for this radar project's factor model: participant importance, product-chain capability, dated association events and historical relative prices. Use for AI opportunity analysis or debugging its missing inputs; do not build earnings or discounted-cash-flow valuations."
---

# 产业机会数据采集

服务于当前投资机会四象限。四个名称保留为黄金机会区、赢家/等待区、潜伏观察区、预期透支区；输出研究排序与相对定价依据，不输出合理市值、目标价或预测收益率。

先确定 `profileId → ticker + technologyId`，复用该产业当前画像及用户参数；禁止用同公司在另一产业的角色或预测替代当前对象。财报不是必需输入，也不能因没有财报停止整个分析。

## 获取路径

1. 调用既有行情适配器刷新当前股票行情。市场数字只接受行情接口结果，不能让模型填写股价、收益率或市值。
2. 按当前产业拉取一次 RSSHub，使用对应二级产业资料；不足时读取所属一级领域的未细分资料。核心企业与媒体标签只辅助检索，不作为公司参与事实。
3. 从当前产业画像、人工确认布局及历史信息库读取公司、产品、环节和已知事件。人工确认优先保留定位与重要性；分层位置不是 L1–L3。只选公司已占据且有可核对 A–K 当前阶段的节点中阶段最靠后的一项用于纵向因子 c；横向覆盖仍统计公司全部环节。不要逐产品评分，也不要按来源数、重复节点数或公司名出现次数评分。
4. 对缺失的关联起点和所选节点核心瓶颈能力补充联网资料。非 DeepSeek 走现有 Responses web_search；DeepSeek 走独立 Search/Fetch。搜索发现与取得原文分开，摘要不能冒充逐字原文。
5. 从当前二级产业在“产业发现 → 产业指数”中人工关联的指数里选择基准。若有多个，程序按公司所在产品方向匹配唯一最接近的指数；不能区分时，对全部关联指数的同窗口收益率等权平均。AI 不选择指数，也不根据旧股票结果沿用未关联的指数。逐个核对指数代码、名称及日线返回身份；不能以单只股票、ETF或宽基填补缺项。
6. 程序计算历史窗口、相对收益和因子，AI 提取带出处的关联事件，并对已归属节点的核心瓶颈能力独立返回 0/25/50/75/100；公司节点、角色和阶段直接复用已有画像，不要求模型再次确认。没有可核对的能力评分时程序明确使用中性 50 分并降低置信度。保存每轮的参数、来源、skill版本、缺口和结果。

纵向定价的默认起始日：若关联指数中最晚的首个交易日晚于公司可核对的产业关联日，取该日；否则取关联日前 x 个自然日。用户可为单只股票另设起始日。股票、沪深300和所选全部产业指数各自取默认或手工起始日前后最近的有效行情；默认起点早于任一指数首日时顺延至最晚的指数首日；手动日期早于任一所选指数首日时直接报错，不用指数缺失段的收益补位。

具体表、接口、缓存及校验边界见 [references/data-routes.md](references/data-routes.md)。向模型提取数据时使用 [references/response-contract.md](references/response-contract.md)。后端会实际读取本文件及这两个引用文件，并将内容哈希写入本轮结果；修改 skill 后应重新分析。

## 缺失时的处理

- 空间评分只使用 a、b、c，按 30:20:35 归一化；不采集机构增长预测作为评分因子。
- y 是演示用阶段参考溢价，不是合理估值倍数：A=1.00，每升一级加 0.05，G=1.30，K=1.50；无需等待5家可比样本即可计算。数值未经过历史市场统计校准，后续按技术类别、企业角色、市场环境和阶段迁移样本校准。
- 无法核实关联日期、完整价格窗口或产业指数：保存可得分项，暂不落位。
- 历史市值缺少同期总股本：留空，不能使用当前股本反推过去市值。
- 关联日期是“最早找到的实质性公开关联”，不声称绝对首次；保留旧的更早有效记录与修订历史。
- 相对产业收益与相对宽基收益分别展示，不双重扣减；涨幅剩余不能全归因于新业务。

## 在项目中核对

只读查看已有输入：从项目根目录执行 `node --require ./scripts/node-os-userinfo-shim.cjs --import tsx scripts/inspect-opportunity-inputs.ts --profile <profileId>`。它不触发 AI 请求、不更新行情、不修改数据库。

后台完整分析入口为 `src/lib/stock/research.ts` 的 `startStockOpportunity`，实际执行 `opportunity-factor-research.ts`。核对时同时检查 API 的 `opportunityResults` 和任务状态；HTTP请求成功不等于有足够数据入图。
