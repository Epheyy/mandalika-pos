import type { Warehouse, WarehouseInput } from '@mandalika/api'
import { api } from '../../api'
import { LocationEditor, type EditorProps } from './LocationEditor'

export function WarehouseFormModal(props: EditorProps<Warehouse>) {
  return <LocationEditor {...props} kind="gudang" submit={async form => {
    const body: WarehouseInput = {
      name: form.name.trim(),
      code: form.code.trim() || null,
      address: form.address.trim() || null,
      phone: form.phone.trim() || null,
      isActive: form.isActive,
      logoUrl: form.logoUrl ?? null,
    }
    if (props.editing) await api.updateWarehouse(props.editing.id, body)
    else await api.createWarehouse(body)
  }} />
}
