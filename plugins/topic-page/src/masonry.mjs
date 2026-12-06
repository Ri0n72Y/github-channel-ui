/** @summary Height-first column balancing; reuse only an unchanged measured prefix. */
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
  const assignments = Array(keys.length).fill(-1)
  const indices = keys.map((_, index) => index)
  // Longest-processing-time first: give the tallest measured cards space
  // before packing shorter cards around them. This is a bounded heuristic,
  // not an exhaustive search for the mathematically optimal partition.
  const order = reuse ? indices : [...indices].sort((a,b) =>
    measuredHeights[b] - measuredHeights[a] || a - b)
  for (const index of order) {
    let column = reuse && index < previous.assignments.length ? previous.assignments[index] : -1
    if (!Number.isInteger(column) || column < 0 || column >= columns) {
      column = levels.indexOf(Math.min(...levels))
    }
    assignments[index] = column
    levels[column] += measuredHeights[index] + gap
  }
  if (!reuse) {
    // Columns are interchangeable. Label them left-to-right by their first
    // source item, so that earlier projects stay toward the left where possible.
    const first = Array(columns).fill(Infinity)
    for (const index of indices) first[assignments[index]] = Math.min(first[assignments[index]], index)
    const remap = Array(columns)
    Array.from({length:columns},(_,column)=>column)
      .sort((a,b)=>first[a]===first[b]?a-b:first[a]-first[b])
      .forEach((column,index)=>{remap[column]=index})
    for (const index of indices) assignments[index]=remap[assignments[index]]
  }
  // Only the column membership was optimized. Within each column, place
  // cards in source order; the component's DOM/key/focus order stays intact.
  levels.fill(0)
  const positions = indices.map(index => {
    const column = assignments[index], top = levels[column]
    levels[column] += measuredHeights[index] + gap
    return { left: column * (columnWidth + gap), top, width: columnWidth }
  })
  return { columns, columnWidth, gap, keys: [...keys], heights: measuredHeights, assignments, positions,
    height: keys.length ? Math.max(0, ...levels) - gap : 0 }
}
