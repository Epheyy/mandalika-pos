import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** A table this much wider than its card counts as overflowing (sub-pixel rounding must not flip it). */
const TOLERANCE_PX = 1

/** True when the table is wider than its card by more than rounding noise. */
export function isOverflowing(tableWidth: number, wrapperWidth: number): boolean {
  return tableWidth - wrapperWidth > TOLERANCE_PX
}

/** Which sides of a sideways-scrolling table still have content hidden past the edge. */
export interface ScrollEdges {
  start: boolean
  end: boolean
}

const NO_EDGES: ScrollEdges = { start: false, end: false }

/** Hidden content on the left (scrolled in) and/or the right (more columns) of the wrapper, with the same rounding tolerance. */
export function scrollEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): ScrollEdges {
  return { start: scrollLeft > TOLERANCE_PX, end: scrollWidth - clientWidth - scrollLeft > TOLERANCE_PX }
}

/**
 * Does the table need to scroll sideways inside its card?
 *
 * While it fits, the wrapper is `overflow-x: clip` (not a scroll container), so a sticky `th` keeps sticking to the
 * page scroller. Once the table is wider than the wrapper the caller switches the wrapper to `overflow-x: auto`
 * and drops the sticky header. Watches the table as well as the wrapper: data loading and column toggles resize the
 * table, not the wrapper.
 */
export function useHorizontalOverflow(): {
  wrapperRef: RefObject<HTMLDivElement | null>
  tableRef: RefObject<HTMLTableElement | null>
  overflowing: boolean
  /** Hidden content past each edge; both false while the table fits. Drives the fade cues. */
  edges: ScrollEdges
} {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [edges, setEdges] = useState<ScrollEdges>(NO_EDGES)

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current
    const table = tableRef.current
    if (!wrapper || !table) return
    const measureEdges = () => {
      const next = isOverflowing(table.offsetWidth, wrapper.clientWidth)
        ? scrollEdges(wrapper.scrollLeft, wrapper.clientWidth, wrapper.scrollWidth)
        : NO_EDGES
      // Same object back when nothing changed, so a scroll does not re-render on every pixel.
      setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next))
    }
    const measure = () => {
      setOverflowing(isOverflowing(table.offsetWidth, wrapper.clientWidth))
      measureEdges()
    }
    measure()
    wrapper.addEventListener('scroll', measureEdges, { passive: true })
    // No ResizeObserver (very old WebView, jsdom without a stub): the first measurement stands.
    if (typeof ResizeObserver === 'undefined') return () => wrapper.removeEventListener('scroll', measureEdges)
    const observer = new ResizeObserver(measure)
    observer.observe(wrapper)
    observer.observe(table)
    return () => {
      observer.disconnect()
      wrapper.removeEventListener('scroll', measureEdges)
    }
  }, [])

  return { wrapperRef, tableRef, overflowing, edges }
}
