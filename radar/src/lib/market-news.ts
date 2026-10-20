// Only discard headlines whose primary subject is a stock quote/trading move.
// Research events such as orders, qualification and mass production are kept.
export function isMarketQuoteNews(title: string) {
  const value = title.replace(/\s+/g, "");
  if (!value) return false;
  if (
    /(客户验证|送样|量产|投产|订单|签约|财报|业绩|研发|专利|产能|良率|新品发布|战略合作|收购)/.test(
      value,
    )
  )
    return false;
  return /(涨停|跌停|连板|炸板|封板|竞价|龙虎榜|盘中异动|主力资金|资金流向|个股行情|板块行情|股价[涨跌]|股市[涨跌]|概念股.{0,12}(大涨|大跌|走高|走低)|[A股美股港股].{0,12}(大涨|大跌|收涨|收跌)|指数.{0,12}(大涨|大跌|收涨|收跌)|股价.{0,8}(涨幅|跌幅))/.test(
    value,
  );
}
