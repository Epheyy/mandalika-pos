import { useState } from 'react'
import { ChevronDown, ChevronUp, ListFilter, RotateCcw } from 'lucide-react'
import type { Segment, Tag } from '@mandalika/api'
import { Button } from '../../ui/Button'
import { FilterBar } from '../../ui/FilterBar'
import { Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { CustomerListQuery } from './customerRoute'

type Options = Pick<CustomerListQuery, 'tag' | 'segmen' | 'urut'>
const defaults: Options = { tag: '', segmen: '', urut: 'belanja' }

interface Props {
  value: Options
  search: string
  tags: Tag[]
  segments: Segment[]
  onChange: (patch: Partial<CustomerListQuery>, options?: { replace: boolean }) => void
}

export function CustomerFilters({ value, search, tags, segments, onChange }: Props) {
  const [draft, setDraft] = useState<Options | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const summary = [
    value.tag && (tags.find(t => t.id === value.tag)?.name ?? 'Tag tidak tersedia'),
    value.segmen && (segments.find(s => s.id === value.segmen)?.name ?? 'Segmen tidak tersedia'),
    value.urut === 'terbaru' && 'Terbaru',
  ].filter(Boolean)
  const fields = (v: Options, change: (next: Options) => void) => <>
    <Select label="Tag" value={v.tag} onChange={e => change({ ...v, tag: e.target.value })}>
      <option value="">Semua tag</option>
      {v.tag && !tags.some(t => t.id === v.tag) && <option value={v.tag}>Tag tidak tersedia</option>}
      {tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </Select>
    <Select label="Segmen" value={v.segmen} onChange={e => change({ ...v, segmen: e.target.value })}>
      <option value="">Semua segmen</option>
      {v.segmen && !segments.some(s => s.id === v.segmen) && <option value={v.segmen}>Segmen tidak tersedia</option>}
      {segments.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </Select>
    <Select label="Urutkan" value={v.urut} onChange={e => change({ ...v, urut: e.target.value })}>
      <option value="belanja">Belanja tertinggi</option>
      <option value="terbaru">Terbaru</option>
    </Select>
  </>
  const apply = (next: Options) => onChange({ ...next, hal: 1 })
  return (
    <div role="search" aria-label="Filter daftar">
      <div className="customer-fields grid items-end gap-3" data-collapsed={collapsed}>
        <FilterBar.Search labelPosition="above" label="Cari pelanggan" placeholder="Nama, telepon, email"
          value={search} onChange={q => onChange({ q, hal: 1 }, { replace: true })} />
        {!draft && !collapsed && <div className="hidden lg:contents">{fields(value, apply)}</div>}
        <div className="lg:hidden">
          <Button variant="secondary" icon={<ListFilter size={16} />} onClick={() => setDraft(value)}>
            Filter{summary.length > 0 && ' (' + summary.length + ')'}
          </Button>
        </div>
        {collapsed && <p className="hidden self-center pt-6 text-sm text-ink-700 lg:block">{summary.join(' · ') || 'Semua pelanggan'}</p>}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        {summary.length > 0 && <p className="mr-auto text-sm text-ink-700 lg:hidden">{summary.join(' · ')}</p>}
        {(search || summary.length > 0) && <Button size="sm" variant="ghost" icon={<RotateCcw size={16} />}
          onClick={() => onChange({ ...defaults, q: '', hal: 1 })}>Atur ulang filter</Button>}
        <div className="hidden lg:block">
          <Button size="sm" variant="ghost" icon={collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'Tampilkan filter' : 'Sembunyikan filter'}</Button>
        </div>
      </div>
      {draft && <Modal open title="Filter pelanggan" onClose={() => setDraft(null)} confirmDiscard={false}
        footer={<div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft(defaults)}>Atur ulang</Button>
          <Button onClick={() => { apply(draft); setDraft(null) }}>Terapkan</Button>
        </div>}>
        <div className="grid gap-4">{fields(draft, setDraft)}</div>
      </Modal>}
    </div>
  )
}
