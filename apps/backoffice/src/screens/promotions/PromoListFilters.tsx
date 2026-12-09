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

const STATUS_OPTIONS = [{ value: '', label: 'Semua status' }, ...PROMO_STATUS_CODES.map((value) => ({ value, label: PROMOTION_STATUS[value].label }))]

/** Search, jenis and status (a select) for either list, labels above. Status already carries the date window (terjadwal / berakhir). */
export function PromoListFilters({ kind, state, activeCount, onChange, onReset }: PromoListFiltersProps) {
  const typeMap: Record<string, { label: string }> = kind === 'promotions' ? PROMOTION_TYPE : DISCOUNT_CODE_TYPE
  const jenisOptions = [{ value: '', label: 'Semua jenis' }, ...Object.entries(typeMap).map(([value, e]) => ({ value, label: e.label }))]
  return (
    <FilterBar onReset={onReset} activeCount={activeCount}>
      <FilterBar.Search
        labelPosition="above"
        label={kind === 'promotions' ? 'Cari promosi' : 'Cari kode diskon'}
        placeholder={kind === 'promotions' ? 'Nama atau deskripsi' : 'Kode atau nama pelanggan'}
        value={state.q}
        onChange={(q) => onChange({ q })}
      />
      <FilterBar.Select labelPosition="above" label="Jenis" value={state.jenis} onChange={(jenis) => onChange({ jenis })} options={jenisOptions} />
      <FilterBar.Select labelPosition="above" label="Status" value={state.status} onChange={(status) => onChange({ status })} options={STATUS_OPTIONS} />
    </FilterBar>
  )
}
