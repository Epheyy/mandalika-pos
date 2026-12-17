import { useState } from 'react'
import { ListFilter, RefreshCw, RotateCcw } from 'lucide-react'
import { Modal } from '../../ui/Modal'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Field'
import { DISCOUNT_CODE_TYPE, PROMOTION_STATUS, PROMOTION_TYPE } from '../../lib/labels'
import { FilterBar } from '../../ui/FilterBar'
import { PROMO_STATUS_CODES } from './promoStatus'
import type { PromoListKind, PromoListState } from './promoListState'

interface PromoListFiltersProps {
  kind: PromoListKind
  state: PromoListState
  activeCount: number
  onChange: (patch: Partial<PromoListState>) => void
  onReset: () => void
}

type Options = Pick<PromoListState, 'jenis' | 'status'>

const STATUS_OPTIONS = [{ value: '', label: 'Semua status' }, ...PROMO_STATUS_CODES.map((value) => ({ value, label: PROMOTION_STATUS[value].label }))]

/** Search, jenis and status (a select) for either list, labels above. Status already carries the date window (terjadwal / berakhir). */
export function PromoListFilters({ kind, state, activeCount, onChange, onReset }: PromoListFiltersProps) {
  const typeMap: Record<string, { label: string }> = kind === 'promotions' ? PROMOTION_TYPE : DISCOUNT_CODE_TYPE
  const jenisOptions = [{ value: '', label: 'Semua jenis' }, ...Object.entries(typeMap).map(([value, e]) => ({ value, label: e.label }))]
  const [draft, setDraft] = useState<Options | null>(null)
  const summary = [
    state.jenis && typeMap[state.jenis]?.label,
    state.status && STATUS_OPTIONS.find(o => o.value === state.status)?.label,
  ].filter(Boolean)
  const fields = ({ jenis, status }: Options, change: (next: Options) => void) => <>
    <Select label="Jenis" value={jenis} onChange={e => change({ jenis: e.target.value, status })}>
      {jenisOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
    <Select label="Status" value={status} onChange={e => change({ jenis, status: e.target.value })}>
      {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  </>
  return (
    <div role="search" aria-label="Filter daftar">
      <div className="promo-fields grid items-end gap-3">
        <FilterBar.Search
          labelPosition="above"
          label={kind === 'promotions' ? 'Cari promosi' : 'Cari kode diskon'}
          placeholder={kind === 'promotions' ? 'Nama atau deskripsi' : 'Kode atau nama pelanggan'}
          value={state.q}
          onChange={q => onChange({ q })}
        />
        {!draft && <div className="hidden md:contents">{fields(state, onChange)}</div>}
        <Button className="md:hidden" variant="secondary" icon={<ListFilter size={16} />}
          onClick={() => setDraft({ jenis: state.jenis, status: state.status })}>
          Filter{summary.length > 0 && ' (' + summary.length + ')'}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-ink-700">
          <RefreshCw size={15} className="shrink-0" aria-hidden="true" />
          Perubahan berlaku di tablet setelah sinkronisasi berikutnya.
        </p>
        {summary.length > 0 && <p className="text-sm text-ink-700 md:hidden">{summary.join(' · ')}</p>}
        {activeCount > 0 && <Button variant="ghost" size="sm" icon={<RotateCcw size={16} />} onClick={onReset}>Atur ulang filter</Button>}
      </div>
      {draft && <Modal open title={kind === 'promotions' ? 'Filter promosi' : 'Filter kode diskon'}
        onClose={() => setDraft(null)} confirmDiscard={false}
        footer={<div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft({ jenis: '', status: '' })}>Atur ulang</Button>
          <Button onClick={() => { onChange(draft); setDraft(null) }}>Terapkan</Button>
        </div>}>
        <div className="grid gap-4">{fields(draft, setDraft)}</div>
      </Modal>}
    </div>
  )
}
