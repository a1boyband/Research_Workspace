"use client";
import { useEffect, useRef } from "react";
import { CandlestickSeries, ColorType, HistogramSeries, LineSeries, createChart } from "lightweight-charts";
import type { IndexBar } from "@/lib/v2/market-index";

export function OverviewIndexChart({ bars }: { bars: IndexBar[] }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const chart = createChart(host.current, {
      width: host.current.clientWidth, height: 280,
      layout: { background: { type: ColorType.Solid, color: "#fff" }, textColor: "#687481" },
      grid: { vertLines: { color: "#edf1f4" }, horzLines: { color: "#edf1f4" } },
      leftPriceScale: { visible: true, borderColor: "#dce4e9" }, rightPriceScale: { visible: false },
      crosshair: { vertLine: { color: "#a9b9c5", labelBackgroundColor: "#17664f" }, horzLine: { color: "#a9b9c5", labelBackgroundColor: "#17664f" } },
      localization: { locale: "zh-CN", dateFormat: "yyyy/MM/dd" },
      timeScale: { borderColor: "#dce4e9", timeVisible: false, rightOffset: 3, barSpacing: 7 },
    });
    const candles = bars.filter((bar): bar is IndexBar & { open: number; high: number; low: number } => bar.open !== null && bar.high !== null && bar.low !== null);
    const candle = chart.addSeries(CandlestickSeries, { priceScaleId: "left", upColor: "#d94f4f", downColor: "#18a06c", borderUpColor: "#d94f4f", borderDownColor: "#18a06c", wickUpColor: "#d94f4f", wickDownColor: "#18a06c" });
    candle.setData(candles.map(bar => ({ time: bar.date, open: bar.open, high: bar.high, low: bar.low, close: bar.close })));
    if (bars.some(bar => bar.volume !== null)) {
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: "right", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false, title: "成交量（手）" }, 1);
      volume.setData(bars.flatMap((bar, index) => bar.volume === null ? [] : [{ time: bar.date, value: bar.volume, color: (bar.open !== null ? bar.close >= bar.open : index === 0 || bar.close >= bars[index - 1].close) ? "#d94f4f" : "#18a06c" }]));
      chart.panes()[0]?.setStretchFactor(4); chart.panes()[1]?.setStretchFactor(1);
    }
    for (const [period, color] of [[5, "#f0a02f"], [10, "#3479e3"], [20, "#d64ac7"], [60, "#25b779"]] as const) {
      const ma = chart.addSeries(LineSeries, { priceScaleId: "left", color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      let sum = 0;
      ma.setData(bars.flatMap((bar, index) => { sum += bar.close; if (index >= period) sum -= bars[index - period].close; return index + 1 >= period ? [{ time: bar.date, value: sum / period }] : []; }));
    }
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: Math.max(1, bars.length - 1) });
    const observer = new ResizeObserver(() => chart.applyOptions({ width: host.current?.clientWidth || 600 }));
    observer.observe(host.current);
    return () => { observer.disconnect(); chart.remove(); };
  }, [bars]);
  return <div ref={host} className="oa-index-chart" role="img" aria-label="指数历史 K 线、成交量与五日、十日、二十日、六十日均线" />;
}
