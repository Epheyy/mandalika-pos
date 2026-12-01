import { useState } from 'react'
import { useActiveOutletId, useOutlet } from '../../outlet'
import { backOrNavigate, navigate } from '../../lib/router/navigate'
import { useRoute } from '../../lib/router/useRoute'
import { Card } from '../../ui/Card'
import { Select } from '../../ui/Field'
import { StockIoDetail } from './StockIoDetail'
import { StockIoEdit, StockIoForm } from './StockIoEditor'
import { StockIoList } from './StockIoList'
import { stockIoHash, stockIoViewFromPath, type StockIoView } from './stockIoRoute'

const viewOf = (path: readonly string[]): StockIoView => stockIoViewFromPath(path, new URLSearchParams())

/** Inventori > Stok Masuk/Keluar. The view lives in the path: list, /baru, /<id>, /<id>/ubah. */
export function StockIoSection() {
  const loc = useRoute()
  const view = stockIoViewFromPath(loc.path, new URLSearchParams(loc.query))
  const activeOutlet = useActiveOutletId()
  const go = (to: StockIoView, replace = false) => void navigate(stockIoHash(to), { replace })
  const toList = () => void backOrNavigate(stockIoHash({ kind: 'list' }), (path) => viewOf(path).kind === 'list')
  // A saved new document replaces its own entry, so Back does not return to a form that is already saved.
  const saved = (id: string) => go({ kind: 'detail', id }, true)
  const leaveEdit = (id: string) => {
    const isDetail = (path: readonly string[]) => {
      const v = viewOf(path)
      return v.kind === 'detail' && v.id === id
    }
    void backOrNavigate(stockIoHash({ kind: 'detail', id }), isDetail, { replace: true })
  }

  if (view.kind === 'create') {
    // A new document belongs to the route outlet, else the active one, else the one picked here.
    return (
      <div className="px-6 pb-6 pt-2">
        <CreateWithOutlet outletId={view.outletId ?? activeOutlet ?? undefined} prefill={view.prefill} onCancel={toList} onSaved={saved} />
      </div>
    )
  }
  if (view.kind === 'edit') {
    return <div className="px-6 pb-6 pt-2"><StockIoEdit id={view.id} onBack={() => leaveEdit(view.id)} onSaved={leaveEdit} /></div>
  }
  if (view.kind === 'detail') {
    return <div className="px-6 pb-6 pt-2"><StockIoDetail id={view.id} onBack={toList} onEdit={(id) => go({ kind: 'edit', id })} /></div>
  }
  return (
    <div className="px-6 pb-6 pt-2">
      <StockIoList
        routeOutletId={view.outletId}
        onCreate={(outletId) => go({ kind: 'create', outletId })}
        onOpen={(id) => go({ kind: 'detail', id })}
      />
    </div>
  )
}

interface CreateWithOutletProps {
  outletId?: string
  prefill?: Extract<StockIoView, { kind: 'create' }>['prefill']
  onCancel: () => void
  onSaved: (id: string) => void
}

function CreateWithOutlet({ outletId, prefill, onCancel, onSaved }: CreateWithOutletProps) {
  const { outlets } = useOutlet()
  const [picked, setPicked] = useState('')
  const chosen = outletId ?? (picked || undefined)
  if (!chosen) {
    return (
      <Card className="p-5 space-y-3 max-w-md">
        <Select label="Outlet untuk dokumen ini" value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="">Pilih outlet…</option>
          {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </Card>
    )
  }
  return <StockIoForm outletId={chosen} prefill={prefill} onCancel={onCancel} onSaved={onSaved} />
}
