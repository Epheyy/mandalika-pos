import { useState, type ReactElement } from 'react'
import { Tabs } from '../../../ui/Tabs'
import { Card } from '../../../ui/Card'
import { Select } from '../../../ui/Field'

const panels = [
  { id: 'display', label: 'Tampilan' },
  { id: 'categories', label: 'Kategori' },
  { id: 'products', label: 'Produk' },
  { id: 'quick', label: 'Tombol cepat' },
  { id: 'outlets', label: 'Outlet' },
] as const

export type Panel = typeof panels[number]['id']

export function LayoutPanels({ children }: { children: ReactElement<{ panel: Panel }>[] }) {
  const [panel, setPanel] = useState<Panel>('display')
  return (
    <Card className="layout-panels">
      <Tabs<Panel> variant="underline" scope="layout" label="Bagian tata letak" tabs={panels} value={panel} onChange={setPanel} />
      <div className="layout-section-picker">
        <Select label="Bagian tata letak" value={panel} onChange={e => setPanel(e.target.value as Panel)}>
          {panels.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </Select>
      </div>
      {children.map(section => <div key={section.props.panel} hidden={section.props.panel !== panel}>{section}</div>)}
    </Card>
  )
}
