"use client";

import { useId, useMemo } from "react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { InvestmentValueAssumptions } from "@/lib/stock/investment-value";
import { assessOpportunity } from "@/lib/stock/opportunity-judgment";
import { layoutRadarLabels } from "@/lib/stock/radar-label-layout";
import type { StockQuote } from "@/lib/stock/stock-market";
import {
  QUADRANT_CENTER,
  QUADRANT_HEIGHT,
  QUADRANT_PLOT,
  QUADRANT_POINT_RADIUS,
  QUADRANT_WIDTH,
  quadrantStockName,
} from "@/lib/stock/quadrant-chart";

const WIDTH = QUADRANT_WIDTH;
const HEIGHT = QUADRANT_HEIGHT;
const PLOT = QUADRANT_PLOT;
const CENTER = QUADRANT_CENTER;
const ZONE_COLORS: Record<string, string> = {
  黄金机会区: "#10b981",
  "赢家/等待区": "#f59e0b",
  潜伏观察区: "#3b82f6",
  预期透支区: "#ef4444",
};

function pointRadius(marketCap: number | null) {
  if (marketCap == null) return QUADRANT_POINT_RADIUS;
  return Math.max(
    QUADRANT_POINT_RADIUS,
    Math.min(
      14,
      QUADRANT_POINT_RADIUS + Math.log10(Math.max(1, marketCap)) * 1.5,
    ),
  );
}

export function InvestmentQuadrantMap({
  profiles,
  quotes,
  models,
  onSelect,
}: {
  profiles: AiCompanyProfile[];
  quotes: StockQuote[];
  models: InvestmentValueAssumptions[];
  onSelect: (id: string) => void;
}) {
  const clipId = useId().replaceAll(":", "");
  const assessed = profiles.flatMap((profile) => {
    const quote = quotes.find((item) => item.ticker === profile.ticker);
    const judgment = assessOpportunity(
      models.find((item) => item.profileId === profile.id),
      quote,
    );
    return judgment ? [{ profile, assessment: judgment.result, judgment }] : [];
  });
  const assessedIds = new Set(assessed.map((item) => item.profile.id));
  const partial = profiles.filter((profile) =>
    !assessedIds.has(profile.id) &&
    models.some((item) => item.profileId === profile.id && item.method === "conservative-base-v6" && item.baseOnly));
  const partialIds = new Set(partial.map((profile) => profile.id));
  const pending = profiles.filter((profile) => !assessedIds.has(profile.id) && !partialIds.has(profile.id));
  const points = useMemo(
    () =>
      assessed.map(({ profile, assessment, judgment }) => {
        const originalX = PLOT.x + (assessment.x / 100) * PLOT.width;
        const originalY = PLOT.y + ((100 - assessment.y) / 100) * PLOT.height;
        return {
          profile,
          assessment,
          judgment,
          radius: pointRadius(assessment.marketCapCny100m),
          screenX: originalX,
          screenY: originalY,
        };
      }),
    [assessed],
  );
  const labels = useMemo(
    () =>
      layoutRadarLabels(
        points
          .filter(
            (point) =>
              point.screenX >= PLOT.x &&
              point.screenX <= PLOT.x + PLOT.width &&
              point.screenY >= PLOT.y &&
              point.screenY <= PLOT.y + PLOT.height,
          )
          .map((point) => ({
            id: point.profile.id,
            label: quadrantStockName(point.profile, quotes),
            x: point.screenX,
            y: point.screenY,
            radius: point.radius,
            priority:
              point.assessment.y +
              Math.max(0, point.assessment.safetyMarginPct),
          })),
        PLOT,
        16,
      ),
    [points, quotes],
  );

  return (
    <div className="investment-map-wrap">
      <div className="app-winner-map-toolbar">
        <p className="app-quadrant-axis">
          纵轴：企业增量经济价值空间 ↑　横轴：当前增长预期透支程度 →
        </p>
      </div>
      <div className="app-winner-quadrant investment-quadrant">
        <svg
          className="app-winner-map-svg investment-map-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          aria-label="A股企业增量价值空间与当前预期透支程度四象限；虚线范围表示情景敏感性，点击股票查看判断依据"
        >
          <defs>
            <clipPath id={clipId}>
              <rect {...PLOT} rx="10" />
            </clipPath>
          </defs>
          <rect className="winner-map-plot" {...PLOT} rx="10" />
          {partial.length > 0 && <>
            <rect x={PLOT.x} y={PLOT.y + PLOT.height + 5} width={PLOT.width} height={28} rx={8} fill="#eaf1ef" />
            <text x={PLOT.x + 8} y={PLOT.y + PLOT.height + 23} fontSize={12} fill="#41665d">局部估值 · 增量未知</text>
            {partial.map((profile, index) => (
              <g key={"partial-" + profile.id} transform={"translate(" + (PLOT.x + 180 + (index + 0.5) * (PLOT.width - 196) / partial.length) + "," + (PLOT.y + PLOT.height + 19) + ")"}
                role="button" tabIndex={0} aria-label={"查看" + profile.companyName + "现有业务局部估值；未分配正式机会象限"}
                onClick={() => onSelect(profile.id)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(profile.id); } }}>
                <circle r={11} fill="#ffffff" stroke="#6e9587" strokeWidth={2} />
                <circle r={5} fill="#6e9587" />
                <title>{profile.companyName} · 仅现有业务/账面代理，产业空间未定</title>
              </g>
            ))}
          </>}
          <line
            className="winner-map-divider"
            x1={CENTER.x}
            x2={CENTER.x}
            y1={PLOT.y}
            y2={PLOT.y + PLOT.height}
          />
          <line
            className="winner-map-divider"
            x1={PLOT.x}
            x2={PLOT.x + PLOT.width}
            y1={CENTER.y}
            y2={CENTER.y}
          />
          <text
            className="winner-map-quadrant-label investment-zone-title investment-golden"
            x={PLOT.x + 18}
            y={PLOT.y + 25}
          >
            黄金机会区
          </text>
          <text
            className="winner-map-quadrant-label investment-zone-title investment-wait"
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + 25}
            textAnchor="end"
          >
            赢家等待区
          </text>
          <text
            className="winner-map-quadrant-label investment-zone-title investment-discovery"
            x={PLOT.x + 18}
            y={PLOT.y + PLOT.height - 18}
          >
            潜伏观察区
          </text>
          <text
            className="winner-map-quadrant-label investment-zone-title investment-hype"
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + PLOT.height - 18}
            textAnchor="end"
          >
            预期透支区
          </text>
          <text
            className="investment-zone-subtitle"
            x={PLOT.x + 18}
            y={PLOT.y + 48}
          >
            空间大 · 定价合理
          </text>
          <text
            className="investment-zone-subtitle"
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + 48}
            textAnchor="end"
          >
            空间大 · 已充分定价
          </text>
          <text
            className="investment-zone-subtitle"
            x={PLOT.x + 18}
            y={PLOT.y + PLOT.height - 41}
          >
            空间有限 · 估值合理
          </text>
          <text
            className="investment-zone-subtitle"
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + PLOT.height - 41}
            textAnchor="end"
          >
            空间有限 · 估值偏贵
          </text>
          <text className="winner-map-axis-label" x={PLOT.x} y={HEIGHT - 27}>
            定价合理
          </text>
          <text
            className="winner-map-axis-label"
            x={PLOT.x + PLOT.width}
            y={HEIGHT - 27}
            textAnchor="end"
          >
            定价偏贵
          </text>
          <text className="winner-map-axis-label" x="18" y={PLOT.y + 8}>
            高
          </text>
          <text
            className="winner-map-axis-label"
            x="18"
            y={PLOT.y + PLOT.height}
          >
            低
          </text>
          <g clipPath={`url(#${clipId})`}>
            {points.map((point) => <rect
              key={`scenario-range-${point.profile.id}`}
              x={PLOT.x + point.judgment.range.x.low / 100 * PLOT.width}
              y={PLOT.y + (100 - point.judgment.range.y.high) / 100 * PLOT.height}
              width={Math.max(3, (point.judgment.range.x.high - point.judgment.range.x.low) / 100 * PLOT.width)}
              height={Math.max(3, (point.judgment.range.y.high - point.judgment.range.y.low) / 100 * PLOT.height)}
              fill="none" stroke={ZONE_COLORS[point.judgment.primary]} strokeDasharray="5 4" opacity="0.65" pointerEvents="none">
              <title>{point.profile.companyName} · 三情景位置范围，不是统计置信区间</title>
            </rect>)}
            {labels
              .filter((label) => !label.hidden)
              .map((label) => (
                <line
                  className="winner-map-leader-line"
                  key={`line-${label.id}`}
                  x1={label.x}
                  y1={label.y}
                  x2={label.labelX + label.width / 2}
                  y2={label.labelY + label.height / 2}
                />
              ))}
            {points.map((point) => (
              <g
                key={point.profile.id}
                className="winner-map-company-point investment-company-point"
                data-profile-id={point.profile.id}
                data-expectation={point.assessment.x}
                data-commercialization={point.assessment.y}
                transform={`translate(${point.screenX}, ${point.screenY})`}
                role="button"
                tabIndex={0}
                aria-label={`${point.profile.companyName}，${point.judgment.status}，主象限${point.judgment.primary}，情景权重${point.judgment.weights[point.judgment.primary]}%，查看判断依据`}
                onClick={() => onSelect(point.profile.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(point.profile.id);
                  }
                }}
              >
                <circle className="winner-map-hit-area" r="20" />
                <circle
                  className="winner-map-point"
                  r={point.radius}
                  fill={ZONE_COLORS[point.judgment.primary]}
                  fillOpacity={point.judgment.status === "正式落位" ? 1 : 0.45}
                  stroke={ZONE_COLORS[point.judgment.primary]}
                  strokeWidth={point.judgment.status === "正式落位" ? 1 : 2}
                  strokeDasharray={point.judgment.status === "正式落位" ? undefined : "3 2"}
                />
                {point.assessment.early && (
                  <title>
                    {point.assessment.early.classification} · 估值范围{" "}
                    {point.assessment.early.fair.low.toFixed(1)}–
                    {point.assessment.early.fair.high.toFixed(1)} 亿元
                  </title>
                )}
              </g>
            ))}
            {labels
              .filter((label) => !label.hidden)
              .map((label) => (
                <g
                  className="winner-map-name-label"
                  key={`label-${label.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`查看${label.label}产业兑现依据`}
                  onClick={() => onSelect(label.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelect(label.id);
                    }
                  }}
                >
                  <rect
                    x={label.labelX}
                    y={label.labelY}
                    width={label.width}
                    height={label.height}
                    rx="6"
                  />
                  <text
                    x={label.labelX + 7}
                    y={label.labelY + label.height / 2}
                    dominantBaseline="central"
                  >
                    {label.displayLabel}
                  </text>
                </g>
              ))}
          </g>
        </svg>
      </div>
      <div className="investment-map-footer">
        <span>
          {assessed.length} 家情景落位 · {partial.length} 家局部画像 · 共 {profiles.length} 家
        </span>
        <span>气泡大小：市值；半透明点：暂定；虚线框：三情景范围，非统计置信区间</span>
      </div>
      {partial.length > 0 && <div className="investment-pending"><p className="winner-map-density-note">局部画像已有现有业务资料；未来技术空间尚未定量，轨道点位不代表四象限坐标。</p><div className="investment-pending-list">{partial.map((profile) => <button key={profile.id} type="button" onClick={() => onSelect(profile.id)}>{profile.companyName} · {profile.ticker} · 仅现有业务</button>)}</div></div>}
      {pending.length > 0 && (
        <div className="investment-pending">
          <p className="winner-map-density-note">
            {pending.length}{" "}
            家候选缺少近期市值、可追溯的公司产业关联或独立的现有业务估值，暂不绘点。
          </p>
          <div className="investment-pending-list">
            {pending.map((profile) => (
              <button
                key={profile.id}
                type="button"
                onClick={() => onSelect(profile.id)}
              >
                {profile.companyName} · {profile.ticker}
                {models.find((item) => item.profileId === profile.id)
                  ?.method === "milestone-scenario-v5"
                  ? " · 探索估值"
                  : ""}
              </button>
            ))}
          </div>
        </div>
      )}
      {!profiles.length && (
        <p className="empty">左图右上角尚无符合条件的 A 股公司。</p>
      )}
    </div>
  );
}
