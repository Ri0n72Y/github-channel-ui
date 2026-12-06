/** @summary Deterministic shortest-column placement; reuse only an unchanged measured prefix. */
export const masonryColumns = width => width >= 1100 ? 5 : width >= 880 ? 4 :
  width >= 640 ? 3 : width >= 460 ? 2 : 1

// Half-CSS-pixel precision suppresses tiny measurement noise. Round the
// available width down (never overflow), and occupied heights up (never overlap).
export function masonryMetrics(width, gap = 13) {
  const measuredWidth = width >= 0.5 ? Math.floor(width * 2) / 2 : width
  const columns = masonryColumns(measuredWidth)
  return { columns, columnWidth: Math.max(1, (measuredWidth - gap * (columns - 1)) / columns) }
}

/**
 * @param {{keys: readonly string[], heights: readonly number[], width: number, gap?: number, previous?: {columns:number,columnWidth:number,gap:number,keys:readonly string[],heights:readonly number[],assignments:readonly number[]}|null}} input
 */
export function layoutMasonry({ keys, heights, width, gap = 13, previous = null }) {
  if (!Number.isFinite(width) || width <= 0 || keys.length !== heights.length) {
    throw new RangeError('Topic Masonry requires a measured width and matching cards')
  }
  const {columns,columnWidth} = masonryMetrics(width,gap)
  const measuredHeights = heights.map(height => Number.isFinite(height) ? Math.ceil(Math.max(0,height)*2)/2 : 0)
  const reuse = previous?.columns === columns && previous.columnWidth === columnWidth &&
    previous.gap === gap && previous.keys.length <= keys.length &&
    previous.keys.every((key, index) => key === keys[index] && previous.heights[index] === measuredHeights[index])
  const levels = Array(columns).fill(0)
  const assignments = []
  const positions = keys.map((key, index) => {
    let column = reuse && index < previous.assignments.length ? previous.assignments[index] : -1
    if (!Number.isInteger(column) || column < 0 || column >= columns) {
      column = levels.indexOf(Math.min(...levels))
    }
    const top = levels[column]
    levels[column] = top + measuredHeights[index] + gap
    assignments.push(column)
    return { left: column * (columnWidth + gap), top, width: columnWidth }
  })
  return { columns, columnWidth, gap, keys: [...keys], heights: measuredHeights, assignments, positions,
    height: keys.length ? Math.max(0, ...levels) - gap : 0 }
}
