import type { Outlet, Warehouse } from '@mandalika/api'
import { Select } from '../../ui/Field'

interface Props {
  outlets: readonly Outlet[]
  warehouses: readonly Warehouse[]
  /** Only admins and people with manage_inventory may count a warehouse. */
  canWarehouse: boolean
  value: string
  onChange: (key: string) => void
}

/** "Lokasi" of a new count for someone who may pick either an outlet or a warehouse. Nothing is preselected. */
export function CountLocationSelect({ outlets, warehouses, canWarehouse, value, onChange }: Props) {
  return (
    <Select label="Lokasi *" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Pilih lokasi...</option>
      <optgroup label="Outlet">
        {outlets.map((o) => <option key={o.id} value={`o:${o.id}`}>{o.name}</option>)}
      </optgroup>
      {canWarehouse && (
        <optgroup label="Gudang">
          {warehouses.map((w) => <option key={w.id} value={`w:${w.id}`}>{w.name}</option>)}
        </optgroup>
      )}
    </Select>
  )
}
