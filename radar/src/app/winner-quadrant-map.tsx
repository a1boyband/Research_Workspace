"use client";

import { useId, useMemo } from "react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { winnerQuadrantColors, winnerQuadrantTextColors } from "@/lib/stock/quadrant-palette";
import { layoutRadarLabels } from "@/lib/stock/radar-label-layout";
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
function labelPriority(profile: AiCompanyProfile) {
  const quadrantPriority: Record<string, number> = {
    核心赢家: 500,
    能力储备: 400,
    题材映射: 300,
    低相关: 200,
  };
  return (
    (quadrantPriority[profile.quadrant] ?? 0) +
    profile.x +
    profile.y +
    Math.min(profile.sourceUrls.length, 10) * 3
  );
}

export function WinnerQuadrantMap({
  profiles,
  quotes,
  industryNames,
  selectedId,
  onSelect,
}: {
  profiles: AiCompanyProfile[];
  quotes: StockQuote[];
  industryNames: string[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const clipId = useId().replaceAll(":", "");
  const points = useMemo(
    () =>
      profiles.map((profile) => {
        const originalX = PLOT.x + (profile.x / 100) * PLOT.width;
        const originalY = PLOT.y + ((100 - profile.y) / 100) * PLOT.height;
        return {
          profile,
          originalX,
          originalY,
          screenX: originalX,
          screenY: originalY,
        };
      }),
    [profiles],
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
            label: quadrantStockName(point.profile, quotes, industryNames),
            x: point.screenX,
            y: point.screenY,
            radius: QUADRANT_POINT_RADIUS,
            priority: labelPriority(point.profile) + (point.profile.id === selectedId ? 10000 : 0),
          })),
        PLOT,
        16,
      ),
    [points, quotes, industryNames, selectedId],
  );
  const hiddenCount = labels.filter((label) => label.hidden).length;
  const hasSelection = points.some((point) => point.profile.id === selectedId);
  const orderedPoints = [...points].sort((a, b) => Number(a.profile.id === selectedId) - Number(b.profile.id === selectedId));
  const orderedLabels = [...labels].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId));
  const selectionClass = (id: string) => hasSelection ? (id === selectedId ? " is-selected" : " is-dimmed") : "";

  return (
    <div className="app-winner-map-wrap">
      <div className="app-winner-map-toolbar">
        <p className="app-quadrant-axis">
          纵轴：题材映射度 ↑　横轴：技术能力储备 →
        </p>
      </div>
      <div
        className="app-winner-quadrant"
        role="group"
        aria-label="赢家画像四象限"
      >
        <svg
          className={`app-winner-map-svg${hasSelection ? " has-selection" : ""}`}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          aria-label="公司赢家画像散点图；选择数据点或名称可查看公司依据"
        >
          <defs>
            <clipPath id={clipId}>
              <rect {...PLOT} rx="10" />
            </clipPath>
          </defs>
          <rect className="winner-map-plot" {...PLOT} rx="10" />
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
            className="winner-map-quadrant-label theme"
            style={{ fill: winnerQuadrantTextColors["题材映射"] }}
            x={PLOT.x + 18}
            y={PLOT.y + 25}
          >
            题材映射
          </text>
          <text
            className="winner-map-quadrant-label winner"
            style={{ fill: winnerQuadrantTextColors["核心赢家"] }}
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + 25}
            textAnchor="end"
          >
            核心赢家
          </text>
          <text
            className="winner-map-quadrant-label low"
            style={{ fill: winnerQuadrantTextColors["低相关"] }}
            x={PLOT.x + 18}
            y={PLOT.y + PLOT.height - 18}
          >
            低相关
          </text>
          <text
            className="winner-map-quadrant-label reserve"
            style={{ fill: winnerQuadrantTextColors["能力储备"] }}
            x={PLOT.x + PLOT.width - 18}
            y={PLOT.y + PLOT.height - 18}
            textAnchor="end"
          >
            能力储备
          </text>
          <text className="winner-map-axis-label" x={PLOT.x} y={HEIGHT - 27}>
            能力储备低
          </text>
          <text
            className="winner-map-axis-label"
            x={PLOT.x + PLOT.width}
            y={HEIGHT - 27}
            textAnchor="end"
          >
            能力储备高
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
            {orderedLabels.map((label) => {
              if (label.hidden) return null;
              return (
                <line
                  className={`winner-map-leader-line${selectionClass(label.id)}`}
                  key={`line-${label.id}`}
                  x1={label.x}
                  y1={label.y}
                  x2={label.labelX + label.width / 2}
                  y2={label.labelY + label.height / 2}
                />
              );
            })}
            {orderedPoints.map((point) => (
              <g
                className={`winner-map-company-point${selectionClass(point.profile.id)}`}
                data-profile-id={point.profile.id}
                data-score-x={point.profile.x}
                data-score-y={point.profile.y}
                key={point.profile.id}
                transform={`translate(${point.screenX}, ${point.screenY})`}
                role="button"
                aria-pressed={point.profile.id === selectedId}
                tabIndex={0}
                aria-label={`${point.profile.companyName}，兑现能力 ${point.profile.x}，业务暴露度 ${point.profile.y}，查看画像`}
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
                  r={QUADRANT_POINT_RADIUS}
                  fill={winnerQuadrantColors[point.profile.quadrant] || winnerQuadrantColors["低相关"]}
                />
              </g>
            ))}
            {orderedLabels.map((label) =>
              label.hidden ? null : (
                <g
                  className={`winner-map-name-label${selectionClass(label.id)}`}
                  key={`label-${label.id}`}
                  role="button"
                  aria-pressed={label.id === selectedId}
                  tabIndex={0}
                  aria-label={`查看${label.label}赢家画像`}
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
              ),
            )}
          </g>
        </svg>
      </div>
      {hiddenCount > 0 && (
        <p className="winner-map-density-note">
          密集区域已隐藏 {hiddenCount} 个名称无法避让；仍可点击数据点查看画像。
        </p>
      )}
    </div>
  );
}
