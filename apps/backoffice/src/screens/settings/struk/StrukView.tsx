import { Eye, Printer } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReceiptTemplate } from '@mandalika/api'
import { RECEIPT_LIMITS, type PaperWidth } from '@mandalika/printer/render'
import { Button } from '../../../ui/Button'
import { Card } from '../../../ui/Card'
import { Seg } from './BlockEditor'
import { BlockList } from './BlockList'
import { canAdd, pendingAdjustments, type DesignerAction, type DesignerState } from './designerReducer'
import { ReceiptPaper } from './ReceiptPaper'
import { ADJUSTED_NOTICE, UNUSABLE_TEMPLATE_COPY, describeAdjustment } from './receiptTemplates'
import { TemplateBar } from './TemplateBar'
import type { AddableBlock } from './designerReducer'

export interface Notice {
  tone: 'error' | 'ok'
  text: string
  /** Offered with the stale-save message: load the server copy. */
  reload?: boolean
}

export interface StrukViewProps {
  state: DesignerState
  dispatch: (a: DesignerAction) => void
  templates: readonly ReceiptTemplate[]
  showVirtualStandar: boolean
  unusable: ReadonlySet<string>
  selectedKey: string
  usedBy: number | null
  notice: Notice | null
  saving: boolean
  refreshFailed?: boolean
  onRetry?: () => void
  addOpen: boolean
  onToggleAdd: () => void
  onSelect: (key: string) => void
  onNew: () => void
  onDuplicate: () => void
  onRename: () => void
  onDelete: () => void
  onAssign: () => void
  onDiscard?: () => void
  onSave: () => void
  onTestPrint: () => void
  /** `documents.logoUrl`, for the logo editor's "Ambil logo brand". */
  brandLogoUrl?: string
  onReload: () => void
}

const LIMIT_HINT: Partial<Record<AddableBlock, string>> = {
  image: `Maksimal ${RECEIPT_LIMITS.imageBlocksMax} logo.`,
  qr: `Maksimal ${RECEIPT_LIMITS.qrBlocksMax} QR code.`,
}

const ADD_CHOICES: ReadonlyArray<{ block: AddableBlock; label: string }> = [
  { block: 'text', label: 'Teks' },
  { block: 'divider', label: 'Garis' },
  { block: 'points', label: 'Poin member' },
  { block: 'transaction', label: 'Info transaksi' },
  { block: 'header', label: 'Judul & info outlet' },
  { block: 'image', label: 'Logo' },
  { block: 'qr', label: 'QR code' },
]

/** The designer screen without its data fetching: block list and editor on the left, paper preview on the right. */
export function StrukView(p: StrukViewProps) {
  const { state } = p
  // Mirrors the tablet's per-device `Cetak logo & QR` switch.
  const [graphics, setGraphics] = useState(true)
  const [zoom, setZoom] = useState(false)
  const preview = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLHeadingElement>(null)
  const adjustments = pendingAdjustments(state)
  const atLimit = state.layout.blocks.length >= RECEIPT_LIMITS.blocksMax
  const warned = state.templateId !== null && p.unusable.has(state.templateId)
  return (
    <div className="receipt-designer" aria-busy={p.saving}>
      <Card className="receipt-toolbar" inert={p.saving}>
        <h2>Desain Struk</h2>
        {p.refreshFailed && <div role="alert" className="flex flex-wrap items-center gap-3 text-danger">
          Daftar template dan outlet belum diperbarui.
          <Button variant="secondary" onClick={p.onRetry}>Coba lagi</Button>
        </div>}
        <TemplateBar
          templates={p.templates}
          showVirtualStandar={p.showVirtualStandar}
          unusable={p.unusable}
          selectedKey={p.selectedKey}
          unsavedName={state.name}
          unavailable={p.refreshFailed}
          usedBy={p.usedBy}
          canDelete={state.templateId !== null && !state.isDefault}
          onSelect={p.onSelect}
          onNew={p.onNew}
          onDuplicate={p.onDuplicate}
          onRename={p.onRename}
          onDelete={p.onDelete}
          onAssign={p.onAssign}
        />
        {warned && <p role="alert" data-testid="unusable-warning" className="rounded-xl bg-warn-bg px-3 py-2 text-xs font-bold text-warn-strong">{UNUSABLE_TEMPLATE_COPY}</p>}
        {adjustments.length > 0 && (
          <div data-testid="adjustments" className="rounded-xl bg-warn-bg px-3 py-2 text-xs text-warn-strong">
            <p className="font-bold">{ADJUSTED_NOTICE}</p>
            <ul className="mt-1 list-disc pl-4">
              {adjustments.map((a, i) => (
                <li key={`${a.blockId}-${a.kind}-${i}`}>{describeAdjustment(a)}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <div inert={p.saving} className="receipt-grid">
        <Card className="receipt-blocks">
          <div className="receipt-heading">
            <h3 ref={editor} tabIndex={-1}>Blok struk</h3>
            <span>{state.layout.blocks.filter(b => b.enabled).length} dari {state.layout.blocks.length} aktif</span>
          </div>
          <p>Seret untuk mengatur urutan. Pilih blok untuk mengeditnya.</p>
          <BlockList key={p.selectedKey} blocks={state.layout.blocks} editingId={state.editingId} dispatch={p.dispatch} brandLogoUrl={p.brandLogoUrl} />
          {p.addOpen ? (
            <div className="receipt-add flex flex-wrap gap-2">
              {ADD_CHOICES.map((c) => (
                <Button key={c.block} size="sm" variant="secondary" disabled={!canAdd(state.layout.blocks, c.block)} title={canAdd(state.layout.blocks, c.block) ? undefined : LIMIT_HINT[c.block]} onClick={() => { p.dispatch({ type: 'add', block: c.block }); p.onToggleAdd() }}>{c.label}</Button>
              ))}
              <Button size="sm" variant="ghost" onClick={p.onToggleAdd}>Batal</Button>
            </div>
          ) : (
            <button
              type="button"
              disabled={atLimit}
              onClick={p.onToggleAdd}
              className="receipt-add w-full font-semibold text-brand-strong hover:bg-paper-1 disabled:opacity-50"
            >
              + Tambah blok
            </button>
          )}
          {atLimit && <p className="mt-1 text-xs text-ink-700">Maksimal {RECEIPT_LIMITS.blocksMax} blok.</p>}
        </Card>

        <Card className="receipt-preview">
          <div className="receipt-heading" ref={preview} tabIndex={-1}>
            <h3>Pratinjau</h3>
            <Seg label="Lebar kertas" value={state.layout.paperWidth}
              options={[{ value: 58, label: '58mm' }, { value: 80, label: '80mm' }]}
              onChange={(paperWidth: PaperWidth) => p.dispatch({ type: 'setWidth', paperWidth })} />
          </div>
          <div className="receipt-slip" data-zoom={zoom}>
            <ReceiptPaper layout={state.layout} graphics={graphics} />
          </div>
          <div className="receipt-caption">
            <span>Contoh transaksi</span>
            <label>
              <input type="checkbox" checked={graphics} onChange={e => setGraphics(e.target.checked)} />
              Cetak logo &amp; QR
            </label>
            {state.layout.paperWidth === 80 && (
              <Button className="receipt-zoom" variant="ghost" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
                {zoom ? 'Pas di layar' : 'Perbesar'}
              </Button>
            )}
            <Button className="receipt-jump" variant="ghost" onClick={() => editor.current?.focus()}>Kembali ke blok</Button>
          </div>
        </Card>
      </div>
      <div className="receipt-footer">
        {p.notice && (
          <div role={p.notice.tone === 'ok' ? 'status' : 'alert'} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-bold ${p.notice.tone === 'error' ? 'bg-danger-bg text-danger' : 'bg-ok-bg text-ok'}`}>
            <p className="flex-1">{p.notice.text}</p>
            {p.notice.reload && <Button size="sm" variant="secondary" disabled={p.saving} onClick={p.onReload}>Muat ulang</Button>}
          </div>
        )}
        <div className="receipt-save">
          <p>{state.dirty ? <strong>Belum disimpan</strong> : state.name}</p>
          <Button className="receipt-jump" variant="ghost" icon={<Eye size={16} />}
            onClick={() => { preview.current?.focus(); preview.current?.scrollIntoView({ block: 'start' }) }}>Pratinjau</Button>
          {state.dirty && <Button variant="ghost" disabled={p.saving} onClick={p.onDiscard}>Batalkan</Button>}
          <Button variant="secondary" icon={<Printer size={16} />} disabled={p.saving} onClick={p.onTestPrint}>Cetak tes di tablet</Button>
          <Button loading={p.saving} onClick={p.onSave} disabled={!state.dirty && state.templateId !== null}>{p.saving ? 'Menyimpan…' : 'Simpan'}</Button>
        </div>
      </div>
    </div>
  )
}
