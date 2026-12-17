import { Input, Select } from '../../ui/Field'
import { ReportDateFilters } from './ReportDateFilters'
import { peakRangeError } from './peakHours'
import { dateRangeError } from './reportFilters'
import {
  COMPARE_A_LABEL, COMPARE_A_ORDER, COMPARE_B_LABEL, COMPARE_B_ORDER,
  comparisonDates, comparePresetOf, compareRangeA, resolveRangeB, type CompareModeB, type ComparePresetA,
} from './periodCompare'

interface Filters {
  dateFrom: string
  dateTo: string
  pb: string
  pbDari: string
  pbSampai: string
}

function comparison(v: Filters) {
  const { dateFrom: from, dateTo: to, pb, pbDari, pbSampai } = v
  const error = dateRangeError(from, to) ?? peakRangeError(from, to)
  if (error) return { disabled: true, range: { from: pbDari, to: pbSampai }, error: 'Periode A · ' + error }
  return { disabled: false, ...resolveRangeB(pb, pbDari, pbSampai, { from, to }) }
}

export function CompareFilters({ today, value, onChange }: { today: string; value: Filters; onChange: (v: Filters) => void }) {
  const { range } = comparison(value)
  const initial = compareRangeA('bulan-ini', today)
  return (
    <ReportDateFilters title="Filter perbandingan" value={value} onChange={onChange}
      reset={{ dateFrom: initial.from, dateTo: initial.to, pb: 'bulan-lalu', pbDari: '', pbSampai: '' }}
      rangeSummary={'A · ' + comparisonDates(value.dateFrom, value.dateTo)}
      summary={['B · ' + comparisonDates(range.from, range.to)]}
      fieldsFirst validateRange={(_, __, v) => comparison(v).error}
      fields={(v, set) => (
        <Select label="Periode A" value={comparePresetOf(v.dateFrom, v.dateTo, today)} onChange={e => {
          const preset = e.target.value as ComparePresetA
          if (preset === 'pilih') {
            e.currentTarget.closest('.report-fields')?.querySelector<HTMLInputElement>('input[type=date]')?.focus()
            return
          }
          const a = compareRangeA(preset, today)
          set({ ...v, dateFrom: a.from, dateTo: a.to })
        }}>
          {COMPARE_A_ORDER.map(p => <option key={p} value={p}>{COMPARE_A_LABEL[p]}</option>)}
        </Select>
      )}
      extra={(v, set) => {
        const { range: b, disabled } = comparison(v)
        const custom = (pbDari: string, pbSampai: string) => set({ ...v, pb: 'pilih', pbDari, pbSampai })
        return (
          <div className="report-fields grid flex-1 gap-4 max-lg:mt-4">
            <Select label="Periode B" disabled={disabled} value={COMPARE_B_ORDER.includes(v.pb as CompareModeB) ? v.pb : 'bulan-lalu'}
              onChange={e => e.target.value === 'pilih' ? custom(b.from, b.to) : set({ ...v, pb: e.target.value, pbDari: '', pbSampai: '' })}>
              {COMPARE_B_ORDER.map(p => <option key={p} value={p}>{COMPARE_B_LABEL[p]}</option>)}
            </Select>
            <Input type="date" label="Dari B" disabled={disabled} value={b.from} max={b.to || undefined}
              onChange={e => custom(e.target.value, b.to)} />
            <Input type="date" label="Sampai B" disabled={disabled} value={b.to} min={b.from || undefined}
              onChange={e => custom(b.from, e.target.value)} />
          </div>
        )
      }}
    />
  )
}
