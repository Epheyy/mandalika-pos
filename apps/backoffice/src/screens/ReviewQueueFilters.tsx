import { useState } from 'react'
import { ListFilter } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { FilterBar } from '../ui/FilterBar'
import { SlideOver } from '../ui/SlideOver'
import './reviewQueue.css'

type Options = readonly { value: string; label: string }[]

interface Props {
  title: string
  outlet: string
  outlets: Options
  label: string
  value: string
  options: Options
  onApply: (outlet: string, value: string) => void
}

/** Outlet and category apply immediately on a wide screen and together in the phone panel. */
export function ReviewQueueFilters({ title, outlet, outlets, label, value, options, onApply }: Props) {
  const [draft, setDraft] = useState<{ outlet: string; value: string } | null>(null)
  const count = Number(!!outlet) + Number(!!value)
  const summary = [
    outlets.find(o => o.value === outlet)?.label ?? 'Outlet terpilih',
    options.find(o => o.value === value)?.label,
  ].join(' · ')

  return (
    <>
      {!draft && <div className="queue-filters">
        <FilterBar onReset={() => onApply('', '')} activeCount={count}>
          <FilterBar.Select labelPosition="above" label="Outlet" value={outlet} onChange={v => onApply(v, value)} options={outlets} />
          <FilterBar.Select labelPosition="above" label={label} value={value} onChange={v => onApply(outlet, v)} options={options} />
        </FilterBar>
      </div>}
      <div className="queue-mobile-filters">
        <p className="text-sm text-ink-700">{summary}</p>
        <Button className="queue-filter-toggle" variant="secondary" icon={<ListFilter size={16} aria-hidden />}
          onClick={() => setDraft({ outlet, value })}>Filter ({count})</Button>
      </div>
      {draft && <SlideOver open docked title={title} dirty={false} onClose={() => setDraft(null)}
        footer={<div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft({ outlet: '', value: '' })}>Atur ulang</Button>
          <Button onClick={() => { onApply(draft.outlet, draft.value); setDraft(null) }}>Terapkan</Button>
        </div>}>
        <div className="grid gap-4">
          <Select label="Outlet" value={draft.outlet} onChange={e => setDraft({ ...draft, outlet: e.target.value })}>
            {outlets.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Select label={label} value={draft.value} onChange={e => setDraft({ ...draft, value: e.target.value })}>
            {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
      </SlideOver>}
    </>
  )
}
