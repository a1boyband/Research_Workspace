# 行情数据源评估（2026-11-16）

## 当前系统的数据需求

| 数据 | 当前用途 | 东财接口 | AKShare 覆盖判断 | 新浪 / 腾讯独立替代 |
| --- | --- | --- | --- | --- |
| A 股报价、涨跌幅、市值、PE/PB | 股票信息、赢家地图、总览 | `push2/stock/get`、`push2/clist/get` | 有对应实时行情函数，但常见实现仍请求东财 `push2` | 报价与涨跌幅可试；市值、PE/PB 的字段口径与覆盖需逐项验证 |
| 个股日 K、成交量、价格位置 | 行情研究、投资机会四象限 | `push2his/stock/kline/get` | 新浪、腾讯和东财历史行情函数可选 | 新浪、腾讯有独立日线来源；需核对复权、停牌和创业板/科创板覆盖 |
| 上证、创业板指数日 K | 总览、行情手记 | `push2his/stock/kline/get` | 新浪、腾讯指数日线函数可选 | 可作为历史价格备用源 |
| 行业、概念板块列表与成分股 | 产业指数、热力图联动 | `push2/clist/get` | 有板块与成分函数，底层仍为东财 | 没有已验证的同口径完整替代 |
| 板块/个股主力净流入历史 | 资本流向、资金轮动矩阵 | `push2his/stock/fflow/daykline/get` | 有资金流函数，主要仍依赖东财 | 未核实存在相同口径、同覆盖的历史净流入数据 |
| 涨跌停、炸板池 | 市场情绪 | `push2ex` | 有相关函数，须确认底层来源 | 未核实同口径的替代 |

**结论：** AKShare 可以作为多源适配层研究，但不是东方财富访问故障的直接解药。其东财板块、资金流及多数行情函数仍调用东财服务，且项目本身是 Python 库；本系统目前是 Node.js/Next.js，正式引入需要安装 Python 3.11+ 和运行独立适配进程或 AKTools。优先价值在于新浪、腾讯的股票与指数日线备用源。任何备用源须先完成字段、日期、复权、缺失值与市场覆盖的对照测试，再进入投资机会计算。

新浪、腾讯适合先作为**价格与成交量备用源**，不应将其返回的涨跌幅、流通市值或资金净流入与东财字段直接拼接。特别是主力净流入由供应商按订单大小定义，不能用普通成交额替代。

参考：

- [AKShare 官方 FAQ：东财 push2 限流与处理](https://github.com/akfamily/akshare/blob/main/docs/faq.md)
- [AKShare 安装说明与 AKTools](https://github.com/akfamily/akshare/blob/main/docs/installation.md)
- [AKShare 腾讯股票/指数日线实现](https://github.com/akfamily/akshare/blob/main/akshare/index/index_stock_zh.py)
- [AKShare 新浪 A 股日线实现](https://github.com/akfamily/akshare/blob/main/akshare/stock/stock_zh_a_sina.py)
- [AKShare 东财行业板块实现](https://github.com/akfamily/akshare/blob/main/akshare/stock/stock_board_industry_em.py)

## AKShare v1.20.65 请求链的 Node 实现

本系统保持 Node.js/Next.js 运行架构，**没有安装或依赖 Python AKShare 包**。实现依据 PyPI `akshare==1.20.65` wheel（SHA-256：`53b734bc6cdb24eb10ca7b5d9b013b7a9d986439a771ef51891ff228a9952d64`）的 `akshare/utils/http.py`、`utils/func.py` 和对应数据接口源码。

所有 `push2`、`push2his`、`push2delay`、`push2ex` 及 AKShare 使用的编号子域共享本机请求槽。每次尝试新建连接；HTTP 429、500、502、503、504 以及连接/超时异常最多尝试 3 次（含首次），重试前分别等待 1–2 秒、2–3 秒。连接重置或服务器无响应断连被识别为疑似 `Push2RateLimitError`，立即停止本轮重试。`ECONNREFUSED` 不直接判为限流；配置了代理时，仍按本系统原有要求先直连，普通连接失败或 5xx 再尝试代理。

跨进程文件锁和默认 4 秒请求间隔保留，强于 AKShare 分页函数的 0.5–1.5 秒页间随机等待。原先连续错误后固定 15 分钟冷却已移除，避免把普通 502 或代理连接失败误认为封禁。相同 URL 的同进程请求继续合并，热力图和历史行情缓存继续使用。多个电脑共用同一出口 IP 时，本机文件锁无法协调两台机器。

接口逐项核对：个股报价 `stock/get`、日线 `stock/kline/get`、板块及成分股 `clist/get`、涨跌停池 `getTopic*Pool` 与 v1.20.65 使用同类东财路径，保留现有字段及单位解析；`clist` 和日线请求补上该版本使用的 `ut` 参数。历史主力资金流改为 v1.20.65 使用的 `stock/fflow/daykline/get`，不再请求旧的 `stock/fflow/kline/get`。因此更新请求链并不会改变东财作为上游来源的事实，也不能保证限流时仍能得到新数据。
