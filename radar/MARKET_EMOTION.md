# 市场情绪采集

“行情手记 → 市场情绪”读取 `data/radar-v2.db` 中的每日涨停、跌停、炸板未回封和连板快照。使用[东方财富涨停板行情](https://quote.eastmoney.com/ztb/)页面对应的涨停、炸板、跌停股池接口，不再依赖 i问财、Python 或 Cookie。腾讯行情目前没有核验到能够同时覆盖这三个股池及连板高度的接口。

采集器过滤名称中的 ST、北交所代码。连板从涨停池的连板数字段计算。东财炸板池对应“曾触及涨停但当前未封板”；涨停原因当前股池不提供，入库为 null。接口属于网页内部数据接口，字段及可用性可能变化；脚本校验响应、分页和交易日，任何一项失败均不覆盖旧快照。

在交易日北京时间 15:30 后，从项目根目录执行试采（不入库）：

```powershell
node scripts\collect-market-emotion.mjs --dry-run
```

核对统计后正式采集：

```powershell
node scripts\collect-market-emotion.mjs
```

安装 Windows 工作日 15:30 计划任务：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-market-emotion-task.ps1
```

电脑需开机，本机时区须为中国标准时间。节假日、接口异常时不写入零值；同日重复采集会更新快照。

## 历史回填与界限

逐日回填可运行 `node scripts/backfill-market-emotion.mjs --start=2026-10-01 --end=2026-10-29`。2026 年 1 月 1 日至 9 月 30 日已逐工作日查询，195 天均返回三个空股池，不能解释为真实零家，也不会写入。10 月 1 日至 29 日取得 15 个交易日数据。要补齐更早日期，需要另一份可核验的历史数据源或历史文件；不能用当日股池接口推断过去的完整统计。

页面默认按日期倒序、每页 30 条。热冰标签是系统观察规则：涨停不超过 30 家或跌停不少于涨停为冰点；涨停至少 60 家、至少为跌停两倍、炸板不超过涨停一半且最高连板至少 4 板为热点；其余为观察。
