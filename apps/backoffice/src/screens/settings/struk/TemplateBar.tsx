import { Copy, Plus, Store } from 'lucide-react'
import type { ReceiptTemplate } from '@mandalika/api'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Field'

export const VIRTUAL_KEY = 'standar-virtual'

interface TemplateBarProps {
  templates: readonly ReceiptTemplate[]
  showVirtualStandar: boolean
  /** Ids of templates the tablet would refuse. */
  unusable: ReadonlySet<string>
  /** The select value: a template id, or VIRTUAL_KEY. */
  selectedKey: string
  /** What the select shows for a template that is not saved yet: its own name. */
  unsavedName: string
  /** "Dipakai di N outlet", or null while the template is unsaved. */
  usedBy: number | null
  /** Hapus is off for Standar. */
  canDelete: boolean
  unavailable?: boolean
  onSelect: (key: string) => void
  onNew: () => void
  onDuplicate: () => void
  onRename: () => void
  onDelete: () => void
  onAssign: () => void
}

export function TemplateBar(p: TemplateBarProps) {
  const options = [
    ...(p.showVirtualStandar ? [{ key: VIRTUAL_KEY, label: 'Standar' }] : []),
    ...p.templates.map((t) => ({ key: t.id, label: `${t.name}${p.unusable.has(t.id) ? ' ⚠' : ''}` })),
  ]
  const known = options.some((o) => o.key === p.selectedKey)
  return (
    <div className="receipt-template-bar">
      <Select label="Template" value={p.selectedKey} onChange={(e) => p.onSelect(e.target.value)}>
        {!known && <option value={p.selectedKey}>{p.unsavedName.trim() || 'Template baru'}</option>}
        {options.map((o) => (
          <option key={o.key} value={o.key}>{o.key === p.selectedKey ? p.unsavedName : o.label}</option>
        ))}
      </Select>
      <div className="receipt-actions">
        <Button variant="secondary" icon={<Plus size={16} />} onClick={p.onNew}>Template baru</Button>
        <Button variant="secondary" icon={<Copy size={16} />} onClick={p.onDuplicate}>Duplikat</Button>
        <Button variant="ghost" onClick={p.onRename}>Ganti nama</Button>
        <Button variant="ghost" onClick={p.onDelete} disabled={p.unavailable || !p.canDelete}
          title={p.canDelete ? undefined : 'Hanya template tersimpan selain Standar yang bisa dihapus.'}>Hapus</Button>
      </div>
      {p.usedBy === null ? <p>Simpan dulu untuk memilih outlet.</p> : (
        <Button variant="secondary" icon={<Store size={16} />} onClick={p.onAssign} disabled={p.unavailable}>
          Dipakai di {p.usedBy} outlet
        </Button>
      )}
    </div>
  )
}
