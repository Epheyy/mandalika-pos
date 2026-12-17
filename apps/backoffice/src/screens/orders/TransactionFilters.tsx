import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, ListFilter, RotateCcw } from 'lucide-react'
import { Button } from '../../ui/Button'
import { Input, ListSearch, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { reportRangeLabel } from '../reports/chooserGroups'
import { dateRangeError } from '../reports/reportFilters'

interface Values {
  q: string
  status: string
  bayar: string
  dateFrom: string
  dateTo: string
  semua: boolean
}

interface Props {
  value: Values
  today: string
  payments: readonly { id: string; label: string }[]
  onChange: (patch: Partial<Values>) => void
}

const statuses = [
  ['completed', 'Selesai'], ['partially_refunded', 'Sebagian refund'],
  ['refunded', 'Refund'], ['cancelled', 'Dibatalkan'],
]

function fieldsSummary(v: Values, payments: Props['payments']) {
  const { q, dateFrom: a, dateTo: b } = v
  const dates = v.semua || q.trim() || (!a && !b) ? 'Semua tanggal'
    : a && b ? reportRangeLabel(a, b)
    : a ? 'Sejak ' + reportRangeLabel(a, a) : 'Sampai ' + reportRangeLabel(b, b)
  return [dates, q.trim(), statuses.find(([code]) => code === v.status)?.[1],
    payments.find(p => p.id === v.bayar)?.label].filter(Boolean)
}

function Fields({ value: v, payments, onChange, children }: Omit<Props, 'today'> & { children?: ReactNode }) {
  const searching = !!v.q.trim()
  return (
    <>
      <div className="trx-fields">
        <ListSearch showLabel label="Cari order / kasir / pelanggan" placeholder="No. struk, kasir, atau pelanggan"
          value={v.q} onChange={q => onChange({ q })} />
        <Input label="Dari tanggal" type="date" id="orders-dari" value={v.dateFrom}
          max={v.dateTo || undefined} disabled={v.semua || searching} onChange={e => onChange({ dateFrom: e.target.value })} />
        <Input label="Sampai tanggal" type="date" id="orders-sampai" value={v.dateTo}
          min={v.dateFrom || undefined} disabled={v.semua || searching} onChange={e => onChange({ dateTo: e.target.value })} />
        <Select label="Status" id="orders-status" aria-label="Filter status" value={v.status}
          onChange={e => onChange({ status: e.target.value })}>
          <option value="">Semua status</option>
          {statuses.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
        </Select>
        <Select label="Pembayaran" id="orders-bayar" aria-label="Filter pembayaran" value={v.bayar}
          onChange={e => onChange({ bayar: e.target.value })}>
          <option value="">Semua pembayaran</option>
          {payments.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 text-sm text-ink-700">
        <label className="flex items-center gap-2 min-h-11 cursor-pointer">
          <input type="checkbox" className="size-4 accent-brand" checked={v.semua || searching}
            disabled={searching} onChange={e => onChange({ semua: e.target.checked })} />
          Semua tanggal
        </label>
        {searching && <span role="status" className="text-xs text-ink-500">Pencarian mencakup semua tanggal.</span>}
        {children}
      </div>
    </>
  )
}

/** Live filters on wide screens. On compact screens Apply commits the whole draft in a single URL change. */
export function TransactionFilters({ value, today, payments, onChange }: Props) {
  const [draft, setDraft] = useState<Values | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const reset = { q: '', dateFrom: today, dateTo: today, semua: false, status: '', bayar: '' }
  const summary = fieldsSummary(value, payments)
  const invalid = draft && !draft.semua && !draft.q.trim() ? dateRangeError(draft.dateFrom, draft.dateTo) : null
  const icon = <ListFilter className="size-4" aria-hidden="true" />
  const actions = (
    <div className="ml-auto hidden lg:flex gap-2">
      <Button className="text-brand-strong" variant="ghost" icon={<RotateCcw size={15} />}
        onClick={() => onChange(reset)}>Atur ulang</Button>
      <Button className="text-brand-strong" variant="ghost" aria-expanded={!collapsed}
        icon={collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'Tampilkan filter' : 'Sembunyikan filter'}</Button>
    </div>
  )
  return (
    <div role="search" aria-label="Filter transaksi">
      {!collapsed && !draft && (
        <div className="hidden lg:block">
          <Fields value={value} onChange={onChange} payments={payments}>{actions}</Fields>
        </div>
      )}
      <div className={'flex items-center gap-2 ' + (collapsed ? '' : 'lg:hidden')}>
        <p className="flex-1 text-sm text-ink-700 wrap-anywhere">
          {summary.join(' · ')}
        </p>
        <Button className="lg:hidden shrink-0" variant="secondary" icon={icon} onClick={() => setDraft(value)}>
          Filter ({summary.length})
        </Button>
        {collapsed && actions}
      </div>
      {draft && <Modal open title="Filter transaksi" onClose={() => setDraft(null)} confirmDiscard={false}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft(reset)}>Atur ulang</Button>
          <Button disabled={!!invalid} onClick={() => { onChange(draft); setDraft(null) }}>Terapkan</Button>
        </div>}>
        <Fields value={draft} payments={payments} onChange={patch => setDraft({ ...draft, ...patch })} />
        {invalid && <p role="alert" className="text-sm text-danger">{invalid}</p>}
      </Modal>}
    </div>
  )
}
