import { useEffect, type RefObject } from 'react'

// Set by the chooser links and the "Pilih laporan" button: the page that opens next moves focus to its title
// (a first page load or a reload does not).
let pending = false
export const markFocusTitle = (): void => {
  pending = true
}

/** On mount, when the move came from the chooser or its button, focus the page title inside `root`. */
export function useFocusTitle(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!pending) return
    pending = false
    const h = root.current?.querySelector('h2')
    if (!h) return
    h.setAttribute('tabindex', '-1')
    h.focus()
  }, [root])
}
