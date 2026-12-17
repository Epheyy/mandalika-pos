import { useRef, useState, type CSSProperties } from 'react'
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, GripVertical, Lock, Trash2 } from 'lucide-react'
import { NEW_TEMPLATE_BLOCKS, isLockedType, type ReceiptBlock, type ReceiptBlockType } from '@mandalika/printer/render'
import { IconButton } from '../../../ui/IconButton'
import { Switch } from '../../../ui/Switch'
import { BlockEditor } from './BlockEditor'
import type { DesignerAction } from './designerReducer'

export const BLOCK_NAMES: Record<ReceiptBlockType, string> = {
  header: 'Judul & info outlet',
  transaction: 'Info transaksi',
  items: 'Daftar barang',
  totals: 'Diskon & total',
  payment: 'Pembayaran & kembalian',
  points: 'Poin member',
  text: 'Teks',
  divider: 'Garis',
  image: 'Logo',
  qr: 'QR code',
}

const BLOCK_HINTS: Partial<Record<ReceiptBlockType, string>> = {
  image: 'dari outlet / unggah',
  qr: 'alamat web di struk',
  header: 'judul, nama, alamat, telepon',
  transaction: 'no., tanggal, kasir, pelanggan',
  points: 'perkiraan poin member',
}

const LOCK_BADGE: Partial<Record<ReceiptBlockType, string>> = { items: 'wajib', totals: 'total wajib', payment: 'wajib' }

const STARTER_IDS: ReadonlySet<string> = new Set(NEW_TEMPLATE_BLOCKS.map((b) => b.id))

/** Locked blocks and the starter blocks of a new template are switched off, not deleted. */
export const canDelete = (b: ReceiptBlock): boolean => !isLockedType(b.type) && !STARTER_IDS.has(b.id)

const blockTitle = (b: ReceiptBlock): string => (b.type === 'text' && b.label ? b.label : BLOCK_NAMES[b.type])

interface RowProps {
  index: number
  blocks: readonly ReceiptBlock[]
  block: ReceiptBlock
  selected: boolean
  dispatch: (a: DesignerAction) => void
  brandLogoUrl?: string
}

function BlockRow({ block, selected, dispatch, brandLogoUrl, blocks, index }: RowProps) {
  // Use positions for keyboard and tap moves so scrolling and expanded row heights cannot skip a slot.
  const grip = useRef<HTMLButtonElement>(null)
  const [target, setTarget] = useState<number | null>(null)
  const min = isLockedType(block.type) ? blocks.slice(0, index).map(b => isLockedType(b.type)).lastIndexOf(true) + 1 : 0
  const next = isLockedType(block.type) ? blocks.findIndex((b, i) => i > index && isLockedType(b.type)) : -1
  const max = next < 0 ? blocks.length - 1 : next - 1
  const move = (to: number) => {
    grip.current?.focus()
    setTarget(null)
    if (to !== index) dispatch({ type: 'move', from: index, to })
  }
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id })
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }
  const locked = isLockedType(block.type)
  const name = blockTitle(block)
  return (
    <li onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setTarget(null)
    }} ref={setNodeRef} style={style} data-block-id={block.id}>
      <div className="receipt-block" data-expanded={selected} data-enabled={block.enabled}>
        <button
          type="button"
          ref={grip}
          title={`Seret blok ${name}`}
          aria-label={`Seret blok ${name}`}
          className="flex h-8 w-6 flex-shrink-0 cursor-grab touch-none items-center justify-center rounded text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
          {...attributes}
          {...listeners}
          aria-pressed={target !== null}
          aria-describedby="receipt-move-help"
          onClick={() => target === null ? setTarget(index) : move(target)}
          onKeyDown={event => {
            if (target === null) return
            if (event.key === 'Escape') setTarget(null)
            else if (event.key === 'ArrowUp') setTarget(Math.max(min, target - 1))
            else if (event.key === 'ArrowDown') setTarget(Math.min(max, target + 1))
            else return
            event.preventDefault()
          }}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-expanded={selected}
          onClick={() => dispatch({ type: 'select', id: selected ? null : block.id })}
          className="flex min-w-0 flex-1 items-baseline gap-2 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
        >
          <ChevronDown size={16} aria-hidden="true" />
          <span>{name}</span>
          {BLOCK_HINTS[block.type] && <span className="receipt-block-hint">{BLOCK_HINTS[block.type]}</span>}
        </button>
        {locked ? (
          <span data-testid="lock-badge" className="inline-flex flex-shrink-0 items-center gap-1 rounded-md border border-paper-2 px-1.5 py-0.5 text-[10.5px] font-bold text-ink-700">
            <Lock className="h-3 w-3" aria-hidden="true" />
            {LOCK_BADGE[block.type]}
          </span>
        ) : (
          <Switch label={`Tampilkan ${name}`} checked={block.enabled} onChange={() => dispatch({ type: 'toggle', id: block.id })} />
        )}
        {canDelete(block) ? (
          <IconButton tone="danger" label={`Hapus blok ${name}`} onClick={() => dispatch({ type: 'remove', id: block.id })}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        ) : <span className="receipt-action-space" aria-hidden="true" />}
      </div>
      {target !== null && (
        <div className="receipt-move">
          <button type="button" disabled={target <= min} onClick={() => setTarget(target - 1)}>Naik</button>
          <span role="status">Posisi {target + 1} dari {blocks.length}</span>
          <button type="button" disabled={target >= max} onClick={() => setTarget(target + 1)}>Turun</button>
          <button type="button" onClick={() => move(target)}>Terapkan</button>
          <button type="button" onClick={() => move(index)}>Batal</button>
        </div>
      )}
      {selected && <BlockEditor block={block} brandLogoUrl={brandLogoUrl} onChange={(patch) => dispatch({ type: 'edit', id: block.id, patch })} />}
    </li>
  )
}

interface BlockListProps {
  blocks: readonly ReceiptBlock[]
  editingId: string | null
  dispatch: (a: DesignerAction) => void
  /** `documents.logoUrl`, for the logo editor's "Ambil logo brand". */
  brandLogoUrl?: string
}

/** The sortable block list. Drag with the grip, or focus it and use Space, the arrow keys and Space. */
export function BlockList({ blocks, editingId, dispatch, brandLogoUrl }: BlockListProps) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const from = blocks.findIndex((b) => b.id === e.active.id)
    const to = blocks.findIndex((b) => b.id === e.over!.id)
    if (from >= 0 && to >= 0) dispatch({ type: 'move', from, to })
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
        <p id="receipt-move-help" className="sr-only">Tekan spasi, pilih posisi dengan panah atas atau bawah, lalu tekan spasi lagi. Tekan Escape untuk batal.</p>
        <ul aria-label="Blok struk">
          {blocks.map((b, index) => (
            <BlockRow key={b.id} blocks={blocks} index={index} block={b} selected={editingId === b.id} dispatch={dispatch} brandLogoUrl={brandLogoUrl} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}
