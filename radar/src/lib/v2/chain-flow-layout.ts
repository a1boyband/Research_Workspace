/** Place variable-height flow nodes without relying on a fixed row interval. */
export function layoutChainColumns<T extends { id: string }>(
  groups: readonly (readonly T[])[],
  measuredHeights: Readonly<Record<string, number>>,
) {
  const gap = 24;
  const padding = 36;
  const minimumHeight = 84;
  const columns = groups.map((group) => {
    const heights = group.map((item) => Math.max(minimumHeight, measuredHeights[item.id] || minimumHeight));
    return { heights, height: heights.reduce((sum, value) => sum + value, 0) + Math.max(0, group.length - 1) * gap };
  });
  const contentHeight = Math.max(minimumHeight, ...columns.map((column) => column.height));
  const positions = new Map<string, { x: number; y: number }>();
  groups.forEach((group, column) => {
    let y = padding + (contentHeight - columns[column].height) / 2;
    group.forEach((item, row) => {
      positions.set(item.id, { x: column * 270, y });
      y += columns[column].heights[row] + gap;
    });
  });
  return { positions, height: contentHeight + padding * 2 };
}
