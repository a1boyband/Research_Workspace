import { layoutGreedy, type LabelLayoutRectangle } from "d3fc-label-layout";

export interface RadarLabelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RadarLabelInput {
  id: string;
  label: string;
  x: number;
  y: number;
  radius: number;
  priority: number;
}

export interface RadarLabelPlacement extends RadarLabelInput {
  displayLabel: string;
  labelX: number;
  labelY: number;
  width: number;
  height: number;
  hidden: boolean;
}

const LABEL_HEIGHT = 20;
const LABEL_MAX_WIDTH = 250;
const LABEL_HORIZONTAL_PADDING = 14;
const COLLISION_GAP = 3;
const POINT_CLEARANCE = 5;

function textWidth(value: string, fontSize = 8) {
  // Reserve room for browser font fallback at the chart's actual label size.
  const scale = fontSize / 8;
  return [...value].reduce(
    (width, character) =>
      width + (/^[\x00-\x7F]$/.test(character) ? 4.5 : 8.5) * scale,
    0,
  );
}

export function compactRadarLabel(label: string, fontSize = 8) {
  const trimmed = label.trim();
  if (
    textWidth(trimmed, fontSize) + LABEL_HORIZONTAL_PADDING <=
    LABEL_MAX_WIDTH
  ) {
    return trimmed;
  }
  const characters = [...trimmed];
  while (
    characters.length &&
    textWidth(`${characters.join("")}…`, fontSize) + LABEL_HORIZONTAL_PADDING >
      LABEL_MAX_WIDTH
  ) {
    characters.pop();
  }
  return `${characters.join("")}…`;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function overlaps(
  left: Pick<RadarLabelPlacement, "labelX" | "labelY" | "width" | "height">,
  right: Pick<RadarLabelPlacement, "labelX" | "labelY" | "width" | "height">,
) {
  return !(
    left.labelX + left.width + COLLISION_GAP <= right.labelX ||
    right.labelX + right.width + COLLISION_GAP <= left.labelX ||
    left.labelY + left.height + COLLISION_GAP <= right.labelY ||
    right.labelY + right.height + COLLISION_GAP <= left.labelY
  );
}

function coversPoint(
  label: Pick<RadarLabelPlacement, "labelX" | "labelY" | "width" | "height">,
  point: RadarLabelInput,
) {
  const nearestX = clamp(point.x, label.labelX, label.labelX + label.width);
  const nearestY = clamp(point.y, label.labelY, label.labelY + label.height);
  const clearance = point.radius + POINT_CLEARANCE;
  return (nearestX - point.x) ** 2 + (nearestY - point.y) ** 2 < clearance ** 2;
}

/** Keep the d3fc candidate, then search the plot before hiding a label. */
export function layoutRadarLabels(
  inputs: RadarLabelInput[],
  bounds: RadarLabelBounds,
  fontSize = 8,
): RadarLabelPlacement[] {
  const ordered = [...inputs].sort(
    (left, right) =>
      right.priority - left.priority || left.id.localeCompare(right.id),
  );
  const prepared = ordered.map((input) => {
    const displayLabel = compactRadarLabel(input.label, fontSize);
    return {
      input,
      displayLabel,
      rectangle: {
        x: input.x,
        y: input.y,
        width: Math.min(
          LABEL_MAX_WIDTH,
          textWidth(displayLabel, fontSize) + LABEL_HORIZONTAL_PADDING,
        ),
        height: Math.max(LABEL_HEIGHT, fontSize + 10),
        hidden: false,
      } satisfies LabelLayoutRectangle,
    };
  });
  const arranged = layoutGreedy().bounds(bounds)(
    prepared.map((item) => item.rectangle),
  );
  const visible: RadarLabelPlacement[] = [];
  const placements = arranged.map((rectangle, index) => {
    const { input, displayLabel } = prepared[index];
    const placement: RadarLabelPlacement = {
      ...input,
      displayLabel,
      labelX: bounds.x,
      labelY: bounds.y,
      width: rectangle.width,
      height: rectangle.height,
      hidden: true,
    };
    const clearance = input.radius + POINT_CLEARANCE;
    const location = rectangle.location || "bottom-right";
    const preferredX = location.includes("left")
      ? input.x - clearance - rectangle.width
      : input.x + clearance;
    const preferredY = location.startsWith("top")
      ? input.y - clearance - rectangle.height
      : input.y + clearance;
    const candidates: Array<[number, number]> = [
      [preferredX, preferredY],
      [input.x + clearance, input.y - rectangle.height / 2],
      [input.x - clearance - rectangle.width, input.y - rectangle.height / 2],
      [input.x - rectangle.width / 2, input.y - clearance - rectangle.height],
      [input.x - rectangle.width / 2, input.y + clearance],
    ];

    // Points stay at their true coordinates. Distant names retain a leader line.
    const grid: Array<[number, number]> = [];
    for (
      let y = bounds.y;
      y <= bounds.y + bounds.height - rectangle.height;
      y += 10
    ) {
      for (
        let x = bounds.x;
        x <= bounds.x + bounds.width - rectangle.width;
        x += 10
      ) {
        grid.push([x, y]);
      }
    }
    grid.sort((left, right) => {
      const leftDistance =
        (left[0] + rectangle.width / 2 - input.x) ** 2 +
        (left[1] + rectangle.height / 2 - input.y) ** 2;
      const rightDistance =
        (right[0] + rectangle.width / 2 - input.x) ** 2 +
        (right[1] + rectangle.height / 2 - input.y) ** 2;
      return (
        leftDistance - rightDistance || left[1] - right[1] || left[0] - right[0]
      );
    });
    candidates.push(...grid);

    for (const [candidateX, candidateY] of candidates) {
      placement.labelX = clamp(
        candidateX,
        bounds.x,
        bounds.x + bounds.width - rectangle.width,
      );
      placement.labelY = clamp(
        candidateY,
        bounds.y,
        bounds.y + bounds.height - rectangle.height,
      );
      if (
        visible.some((other) => overlaps(placement, other)) ||
        ordered.some((point) => coversPoint(placement, point))
      ) {
        continue;
      }
      placement.hidden = false;
      visible.push(placement);
      break;
    }
    return placement;
  });

  return placements.sort((left, right) => left.id.localeCompare(right.id));
}

export function radarLabelPriority({
  stage,
  researchScore,
}: {
  stage: string;
  researchScore: number;
}) {
  const stagePriority: Record<string, number> = {
    F: 500,
    E: 480,
    G: 420,
    H: 400,
    I: 360,
    J: 340,
    K: 320,
    D: 280,
    C: 260,
    B: 240,
    A: 220,
    待评估: 0,
  };
  return (stagePriority[stage] ?? 0) + researchScore;
}
