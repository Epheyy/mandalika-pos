import { useRef, useState } from 'react'
import { Download, FileUp, Loader2 } from 'lucide-react'
import { STOCK_IO_DIRECTION, STOCK_IO_REASON } from '../../lib/labels/stockIo'
import { downloadCsvText } from '../../lib/csvUtils'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import type { FormLine } from './stockIoForm'
import { IMPORT_TEMPLATE_CSV, IMPORT_TEMPLATE_NAME, canApply, importChips, planImport, readSheetFile, type ImportPlan } from './stockIoImport'
import type { LineFactory, ScanCatalog } from './stockIoScan'

interface StockIoImportPanelProps {
  open: boolean
  onClose: () => void
  cat: ScanCatalog
  lines: readonly FormLine[]
  newLine: LineFactory
  /** The editor's unsaved lines become these; nothing is saved until "Simpan draf". */
  onApply: (lines: FormLine[]) => void
}

const ROWS_SHOWN = 200

/** Excel/CSV lines for the open draft: pick a file, review, then replace the editor's unsaved lines. All client-side. */
export function StockIoImportPanel({ open, onClose, cat, lines, newLine, onApply }: StockIoImportPanelProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  // The parsed file, kept so apply can re-plan against the editor's lines as they are at that moment.
  const table = useRef<string[][] | null>(null)
  // Bumped by close() and every pick: a read that finishes after either is dropped.
  const readToken = useRef(0)
  const [message, setMessage] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  const close = () => {
    readToken.current++
    table.current = null
    setReading(false)
    setFileName(null)
    setPlan(null)
    setMessage(null)
    onClose()
  }

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    const token = ++readToken.current
    table.current = null
    setFileName(chosen.name)
    setPlan(null)
    setMessage(null)
    setReading(true)
    try {
      const read = await readSheetFile(chosen)
      if (token !== readToken.current) return
      table.current = read
      setPlan(planImport(read, cat, lines, newLine))
    } catch (err) {
      if (token === readToken.current) setMessage(err instanceof Error ? err.message : 'File tidak bisa dibaca.')
    } finally {
      if (token === readToken.current) setReading(false)
    }
  }

  const apply = () => {
    if (!plan || !table.current || !canApply(plan)) return
    // Re-plan against the lines as they are now, so edits made since the pick are kept.
    const fresh = planImport(table.current, cat, lines, newLine)
    if (!canApply(fresh)) {
      setPlan(fresh)
      return
    }
    onApply(fresh.lines)
    close()
  }

  const fileIssues = plan?.issues.filter((i) => i.row === 0) ?? []
  const rowIssues = plan?.issues.filter((i) => i.row > 0) ?? []
  return (
    <>
      <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => void pick(e)} aria-label="File baris (CSV atau Excel)" />
      {open && (
        <Modal
          open
          onClose={close}
          title="Impor baris"
          subtitle={fileName ?? undefined}
          size="2xl"
          footer={
            <>
              <Button variant="secondary" onClick={close}>Batal</Button>
              <Button variant="secondary" icon={<Download className="w-4 h-4" />} onClick={() => downloadCsvText(IMPORT_TEMPLATE_CSV, IMPORT_TEMPLATE_NAME)}>
                Unduh template
              </Button>
              <Button variant="secondary" icon={<FileUp className="w-4 h-4" />} disabled={reading} onClick={() => fileInput.current?.click()}>
                {plan ? 'Pilih file lain' : 'Pilih file'}
              </Button>
              <Button className="ml-auto" onClick={apply} disabled={!plan || !canApply(plan) || reading}>
                Tambahkan ke dokumen
              </Button>
            </>
          }
        >
          <div className="space-y-4" aria-live="polite">
            {reading && (
              <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="w-4 h-4 animate-spin" /> Memeriksa file…</p>
            )}
            {message && <p role="alert" className="text-sm font-bold text-danger">{message}</p>}
            {!plan && !reading && !message && (
              <p className="text-sm text-ink-500">Kolom: barcode, sku, arah, qty, alasan, catatan. Baris dengan produk dan alasan yang sama dijumlahkan.</p>
            )}
            {plan && (
              <>
                <div className="flex flex-wrap gap-2" aria-label="Ringkasan">
                  {importChips(plan.summary).map((c) => (
                    <span key={c.key} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${c.bad ? 'bg-red-100 text-red-700' : 'bg-paper-1 text-ink-700'}`}>{c.label}</span>
                  ))}
                </div>
                {fileIssues.map((i, n) => (
                  <p key={n} className={`text-sm ${i.level === 'error' ? 'text-danger' : 'text-amber-700'}`}>{i.message}</p>
                ))}
                {rowIssues.length > 0 && (
                  <ul className="text-sm space-y-1">
                    {rowIssues.slice(0, ROWS_SHOWN).map((i, n) => (
                      <li key={n} className={i.level === 'error' ? 'text-danger' : 'text-amber-700'}>Baris {i.row}: {i.message}</li>
                    ))}
                    {rowIssues.length > ROWS_SHOWN && <li className="text-xs text-ink-500">…dan {rowIssues.length - ROWS_SHOWN} baris lagi</li>}
                  </ul>
                )}
                {plan.lines.length > 0 && (
                  <div className="max-h-64 overflow-auto border border-paper-2 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-paper-1 text-ink-500 sticky top-0">
                        <tr>{['Produk', 'Arah', 'Qty', 'Alasan', 'Catatan'].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {plan.lines.slice(0, ROWS_SHOWN).map((l) => (
                          <tr key={l.key} className="border-t border-paper-2">
                            <td className="px-3 py-1.5">{l.productName} {l.variantSize}</td>
                            <td className="px-3 py-1.5">{STOCK_IO_DIRECTION[l.direction].label}</td>
                            <td className="px-3 py-1.5 font-bold">{l.qty}</td>
                            <td className="px-3 py-1.5">{l.reasonCode === '' ? '' : STOCK_IO_REASON[l.reasonCode].label}</td>
                            <td className="px-3 py-1.5">{l.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {plan.lines.length > ROWS_SHOWN && <p className="px-3 py-2 text-xs text-ink-500">…dan {plan.lines.length - ROWS_SHOWN} baris lagi</p>}
                  </div>
                )}
                {!canApply(plan) && <p className="text-xs text-ink-500">Perbaiki file lalu pilih file lagi. Tambahkan baru aktif jika tidak ada galat.</p>}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
