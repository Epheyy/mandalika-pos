interface HeaderSearchProps {
  value: string
  onChange: (q: string) => void
  /** Enter submits (keyboard-wedge scanners append CR). */
  onSubmit: (q: string) => void
  /** Camera scan; the gold "Pindai" action is hidden when absent. */
  onScan?: () => void
}

/** Product search + scan inside the glass header bar, next to the brand (W1-02). Below sm (portrait) it takes its own
 *  second row so the Shift pill keeps its label. */
export function HeaderSearch({ value, onChange, onSubmit, onScan }: HeaderSearchProps) {
  return (
    <div className="flex min-h-11 min-w-[7rem] flex-1 order-last basis-full sm:order-none sm:basis-0 items-center gap-2 rounded-chip border border-paper-2 bg-white px-3 focus-within:ring-2 focus-within:ring-paper-2">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-ink-500">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onSubmit(value)
          }
        }}
        placeholder="Cari nama, SKU, atau barcode"
        aria-label="Cari atau scan produk"
        className="h-11 min-w-0 flex-1 bg-transparent text-base text-ink-900 placeholder:text-ink-500 focus:outline-none"
      />
      {onScan && (
        <button
          type="button"
          onClick={onScan}
          className="press flex min-h-11 flex-shrink-0 items-center justify-center px-1 max-[1400px]:min-w-11 max-[1400px]:px-3 text-sm font-bold text-brand-strong"
          title="Scan barcode / QR"
          aria-label="Pindai barcode atau QR"
        >
          {/* Below 1400 px the cart column and Besar text leave the search little room: the action shrinks to its icon. */}
          <span className="max-[1400px]:sr-only">Pindai</span>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="hidden max-[1400px]:block">
            <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" />
          </svg>
        </button>
      )}
    </div>
  )
}
