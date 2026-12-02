import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type PrintWindow = Pick<Window, 'print' | 'addEventListener' | 'removeEventListener'>

/** Listens for `afterprint`, opens the print dialog once, and returns a cleanup that drops the listener. */
export function runPrint(win: PrintWindow, onDone: () => void): () => void {
  const handler = () => onDone()
  win.addEventListener('afterprint', handler)
  win.print()
  return () => win.removeEventListener('afterprint', handler)
}

/** The print CSS hides the page only while this class is on the body, so other pages still print. */
export const PRINTING_CLASS = 'printing-sheet'

export function markPrinting(body: { classList: Pick<DOMTokenList, 'add' | 'remove'> }, on: boolean): void {
  if (on) body.classList.add(PRINTING_CLASS)
  else body.classList.remove(PRINTING_CLASS)
}

interface PrintSheetProps {
  title: string
  subtitle?: string
  children: ReactNode
}

/** The sheet's own markup: title, subtitle, then the table and footer. */
export function PrintSheetContent({ title, subtitle, children }: PrintSheetProps) {
  return (
    <div className="print-sheet">
      <h1>{title}</h1>
      {subtitle && <p className="sheet-subtitle">{subtitle}</p>}
      {children}
    </div>
  )
}

interface Props extends PrintSheetProps {
  open: boolean
  onDone: () => void
}

/**
 * Print-only sheet. While `open` it portals into a `div.print-root` on `document.body`, opens the print
 * dialog once, and calls `onDone` on `afterprint`. The print CSS hides everything but `.print-root`.
 */
export function PrintSheet({ open, onDone, ...content }: Props) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    if (!open) return
    const el = document.createElement('div')
    el.className = 'print-root'
    document.body.appendChild(el)
    markPrinting(document.body, true)
    setRoot(el)
    return () => {
      markPrinting(document.body, false)
      el.remove()
      setRoot(null)
    }
  }, [open])

  // The portal has rendered by the time `root` is set, so the dialog sees the full sheet.
  useEffect(() => {
    if (!root) return
    return runPrint(window, () => onDoneRef.current())
  }, [root])

  if (!open || !root) return null
  return createPortal(<PrintSheetContent {...content} />, root)
}
