import { useId, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { useDismiss } from './useDismiss'

/** "Arti angka di menu": what the red and the amber count mean (D-71). */
export function LegendPopover() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panelId = useId()
  useDismiss(open, () => setOpen(false), root)

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Arti angka di menu" title="Arti angka di menu"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="grid size-9 place-items-center rounded-md text-ink-500 hover:bg-paper-1 max-lg:size-11"
      >
        <CircleHelp className="size-[19px]" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Arti angka di menu"
          className="absolute top-full -right-10 z-10 mt-1 w-64 sm:right-0 surface-solid rounded-xl p-4"
        >
          <h2 className="mb-3 text-sm font-bold text-ink-900">Arti angka di menu</h2>
          <div className="space-y-3 text-xs text-ink-700">
            <p className="flex items-start gap-2">
              <span aria-hidden="true" className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-solid px-1.5 text-[11px] font-bold text-on-brand">
                2
              </span>
              <span>
                <b className="text-ink-900">Merah</b>: perlu keputusan Anda (Persetujuan Stok, Tinjauan Sinkron).
              </span>
            </p>
            <p className="flex items-start gap-2">
              <span aria-hidden="true" className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-warn-bg px-1.5 text-[11px] font-bold text-warn-strong">
                3
              </span>
              <span>
                <b className="text-ink-900">Kuning</b>: perlu dicek, tidak memblokir (Stok minus belum dicek di Laporan).
              </span>
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
