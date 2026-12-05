import type { CSSProperties, ReactNode } from 'react'
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { cn } from '../../../ui/cn'

export interface SortableRow {
  id: string
  /** Names the grip: `Seret <name>`. */
  name: string
  content: ReactNode
  /** Right-hand controls (switch, remove). */
  actions?: ReactNode
  muted?: boolean
}

function Row({ row }: { row: SortableRow }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id })
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }
  return (
    <li ref={setNodeRef} style={style}>
      <div className={cn('mt-1.5 flex items-center gap-2 rounded-xl border border-paper-2 bg-white px-2 py-1.5', row.muted && 'bg-paper-1 text-ink-700')}>
        <button
          type="button"
          aria-label={`Seret ${row.name}`}
          className="flex h-8 w-6 flex-shrink-0 cursor-grab touch-none items-center justify-center rounded text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-sm font-bold text-ink-900">{row.content}</div>
        {row.actions}
      </div>
    </li>
  )
}

/** A drag-sortable list (grip, or focus it and use Space + arrow keys). `onMove` gets the old and new index. */
export function SortableRows({ label, rows, onMove }: { label: string; rows: readonly SortableRow[]; onMove: (from: number, to: number) => void }) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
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
        <ul aria-label={label}>
          {rows.map((r) => (
            <Row key={r.id} row={r} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}
