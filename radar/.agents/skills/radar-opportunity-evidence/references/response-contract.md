# AI提取JSON契约

只返回一个JSON对象，未知字段为null或空数组。后端会先从企业占据且有可核对 A–K 当前阶段的节点中选择阶段最靠后的一项；products 数组只分析这一项，不返回其他产品评分。对象结构：

```json
{
  "association": {
    "date": "YYYY-MM-DD",
    "description": "最早找到的实质性公司与该产业关联",
    "sourceUrls": [],
    "sourceQuotes": [{"url": "", "quote": "逐字摘录，含日期或使用来源发布日期"}]
  },
  "benchmark": {
    "id": "90.BKxxxx",
    "name": "精确指数名",
    "reason": "与当前产业范围匹配的原因",
    "sourceUrls": [],
    "sourceQuotes": [{"url": "", "quote": "指数名称与代码的原文"}]
  },
  "products": [{
    "name": "必须使用已提供产品方向原名",
    "nodeIds": ["当前产品对应的既有公司产业链节点ID"],
    "criticality": null,
    "explanation": "产品对应的瓶颈、研发或已实现的能力，以及判断限制",
    "sourceUrls": [],
    "sourceQuotes": [{"url": "", "quote": "公司具体产品能力的逐字原文"}]
  }]
}
```

criticality只允许0/25/50/75/100：0明确无关；25外围辅助；50支持关键环节；75直接应对核心瓶颈但仍研发验证；100已实现关键能力且有直接资料。缺少证据为null，不是0。分数属于证据支持下的模型判断。

如果系统已提供经过行情源校验的候选指数目录，匹配目录中的id和name即可，不要求再次提交原文引用；否则须用来源证明代码与名称。无适用指数返回null。公司首次关联与当前产品能力不能因只有关键词共现而成立。
