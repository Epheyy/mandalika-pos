import { Select } from '../../ui/Field'
import { ReportDateFilters } from './ReportDateFilters'
import { REFUND_FLAG_OPTIONS, type RefundFlagFilter } from './refundReport'

type Values = { dateFrom: string; dateTo: string; flag: RefundFlagFilter }
type Props = { value: Values; today: string; onChange: (value: Values) => void }

export function RefundFilters({ value, today, onChange }: Props) {
  return (
    <ReportDateFilters<Values> title="Filter refund" value={value} onChange={onChange}
      reset={{ dateFrom: today, dateTo: today, flag: '' }}
      summary={[value.flag && (REFUND_FLAG_OPTIONS.find(o => o.value === value.flag)?.label ?? '')]}
      fields={(v, set) => (
        <Select label="Peringatan" value={v.flag}
          onChange={e => set({ ...v, flag: e.target.value as RefundFlagFilter })}>
          {REFUND_FLAG_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      )} />
  )
}
