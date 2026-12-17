import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, ListFilter, RotateCcw } from 'lucide-react'
import { Button } from '../../ui/Button'
import { Input, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { reportRangeLabel } from './chooserGroups'
import { dateRangeError } from './reportFilters'

interface Range { dateFrom: string; dateTo: string; rangeActive?: boolean }
type Controls<T> = (value: T, set: (next: T) => void) => ReactNode

interface Props<T extends Range> {
  title: string
  value: T
  reset: T
  onChange: (next: T) => void
  summary: string[]
  validateRange?: (from: string, to: string, draft: T) => string | null
  rangeSummary?: string
  fieldsFirst?: boolean
  fields: Controls<T>
  extra?: Controls<T>
}

/** Live on desktop. On phones, commit the entire draft in one URL change. */
export function ReportDateFilters<T extends Range>({ title, value, reset, onChange, summary, rangeSummary, fields, fieldsFirst, extra, validateRange = dateRangeError }: Props<T>) {
  const [draft, setDraft] = useState<T | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const error = draft && draft.rangeActive !== false && validateRange(draft.dateFrom, draft.dateTo, draft)
  const { dateFrom, dateTo } = value
  const range = value.rangeActive === false ? 'Semua tanggal' : reportRangeLabel(dateFrom, dateTo) || (dateFrom ? 'Sejak ' + reportRangeLabel(dateFrom, dateFrom)
    : dateTo ? 'Sampai ' + reportRangeLabel(dateTo, dateTo) : 'Semua tanggal')
  const applied = [rangeSummary ?? range, ...summary.filter(Boolean)]
  const appliedText = applied.join(rangeSummary ? '\n' : ' · ')
  const form = (v: T, set: (next: T) => void) => (
    <div className="report-fields grid flex-1 gap-4">
      {fieldsFirst && fields(v, set)}
      {v.rangeActive !== undefined && (
        <Select label="Periode" value={v.rangeActive ? 'range' : 'all'}
          onChange={e => set({ ...v, rangeActive: e.target.value === 'range' })}>
          <option value="all">Semua tanggal</option>
          <option value="range">Rentang tanggal</option>
        </Select>
      )}
      {v.rangeActive !== false && <>
        <Input label="Dari" type="date" value={v.dateFrom} max={v.dateTo || undefined}
          onChange={e => set({ ...v, dateFrom: e.target.value })} />
        <Input label="Sampai" type="date" value={v.dateTo} min={v.dateFrom || undefined}
          onChange={e => set({ ...v, dateTo: e.target.value })} />
      </>}
      {!fieldsFirst && fields(v, set)}
    </div>
  )
  return (
    <div role="search" aria-label={title}>
      <div className="flex items-center gap-3 lg:hidden">
        <p className="flex-1 text-sm text-ink-700 wrap-anywhere">{appliedText}</p>
        <Button variant="secondary" icon={<ListFilter size={16} />} onClick={() => setDraft(value)}>
          Filter ({applied.length})
        </Button>
      </div>
      {!draft && (
        <div className="hidden lg:flex flex-wrap items-center gap-3">
          {collapsed ? <p className="flex-1 text-sm text-ink-700">{applied.join(' · ')}</p> : (
            <>
              {form(value, onChange)}
              {extra?.(value, onChange)}
            </>
          )}
          <div className="ml-auto flex self-end gap-2">
            <Button variant="ghost" icon={<RotateCcw size={16} />} onClick={() => onChange(reset)}>Atur ulang</Button>
            <Button variant="ghost" aria-expanded={!collapsed} icon={collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'Tampilkan filter' : 'Sembunyikan filter'}</Button>
          </div>
        </div>
      )}
      {draft && (
        <Modal open title={title} onClose={() => setDraft(null)} confirmDiscard={false}
          footer={<div className="flex w-full justify-end gap-2">
            <Button variant="ghost" onClick={() => setDraft(reset)}>Atur ulang</Button>
            <Button disabled={!!error} onClick={() => { onChange(draft); setDraft(null) }}>Terapkan</Button>
          </div>}>
          {form(draft, setDraft)}
          {extra?.(draft, setDraft)}
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        </Modal>
      )}
    </div>
  )
}
