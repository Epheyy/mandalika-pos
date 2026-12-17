import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Field'

export interface SortableRow {
  id: string
  /** Names the grip: `Seret <name>`. */
  name: string
  content: ReactNode
  /** Right-hand controls (switch, remove). */
  actions?: ReactNode
  muted?: boolean
}

interface RowProps {
  row: SortableRow
  index: number
  count: number
  onMove: (from: number, to: number) => void
}

function Row({ row, index, count, onMove }: RowProps) {
  const grip = useRef<HTMLButtonElement>(null)
  const [target, setTarget] = useState<number | null>(null)
  const finish = (to: number) => {
    setTarget(null)
    grip.current?.focus()
    if (to !== index) onMove(index, to)
  }
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id })
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }
  return (
    <li ref={setNodeRef} style={style} onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setTarget(null)
    }}>
      <div className="layout-sort-row" data-muted={row.muted}>
        <button
          type="button"
          aria-label={`Seret ${row.name}`}
          className="flex h-8 w-6 flex-shrink-0 cursor-grab touch-none items-center justify-center rounded text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
          {...attributes}
          {...listeners}
          ref={grip}
          title={`Seret atau pilih posisi ${row.name}`}
          aria-expanded={target !== null}
          onClick={() => target === null ? setTarget(index) : finish(target)}
          onKeyDown={e => {
            if (target === null) return
            if (e.key === 'Escape') finish(index)
            else if (e.key === 'ArrowUp') setTarget(Math.max(0, target - 1))
            else if (e.key === 'ArrowDown') setTarget(Math.min(count - 1, target + 1))
            else return
            e.preventDefault()
          }}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="layout-position">{index + 1}</span>
        <div className="layout-sort-name">{row.content}</div>
        {row.actions}
      </div>
      {target !== null && (
        <div className="layout-position-form">
          <Select label="Posisi" value={target} onChange={e => setTarget(Number(e.target.value))}>
            {Array.from({ length: count }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
          </Select>
          <span className="sr-only" role="status">Posisi {target + 1} dari {count}</span>
          <Button variant="secondary" onClick={() => finish(target)}>Terapkan</Button>
          <Button variant="ghost" onClick={() => finish(index)}>Batal</Button>
        </div>
      )}
    </li>
  )
}

/** A drag-sortable list (grip, or focus it and use Space + arrow keys). `onMove` gets the old and new index. */
export function SortableRows({ label, rows, onMove }: { label: string; rows: readonly SortableRow[]; onMove: (from: number, to: number) => void }) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const from = rows.findIndex((r) => r.id === e.active.id)
    const to = rows.findIndex((r) => r.id === e.over!.id)
    if (from >= 0 && to >= 0) onMove(from, to)
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
        <ul aria-label={label} className="layout-list">
          {rows.map((r, index) => (
            <Row key={r.id} row={r} count={rows.length} index={index} onMove={onMove} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}
