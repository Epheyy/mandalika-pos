import { useMemo, useState } from 'react'
import type { BundleCatalog, BundleSettings } from '@mandalika/api'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { canEditBundles } from '../../lib/navAccess'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { SaveBar, type SaveBarStatus } from '../../ui/SaveBar'
import { useToast } from '../../ui/Toast'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { OutletGroupsList } from './OutletGroupsCard'
import { PriceGroupDialog } from './PriceGroupDialog'
import { PriceGroupsCard } from './PriceGroupsCard'
import { groupOutletCounts } from './outletGroupsList'
import { BundlePriceTable } from './BundlePriceTable'
import {
  afterSaveOk,
  changeItems,
  groupWriteError,
  groupWriteUpdaters,
  groupsFormProblems,
  saveBundleGroups,
  settingsToGroupsForm,
  type BundleGroupsForm,
  type GroupColumn,
} from './bundleGroupsForm'
import { BUNDLE_ADMIN_NOTE, aromaRows } from './bundleSettings'

type AromaFilter = 'all' | 'missing'

function BundleAromaList({ catalog }: { catalog: BundleCatalog }) {
  const [filter, setFilter] = useState<AromaFilter>('all')
  const rows = useMemo(() => aromaRows(catalog, filter), [catalog, filter])
  const filterBtn = (id: AromaFilter, text: string) => (
    <button
      type="button"
      aria-pressed={filter === id}
      onClick={() => setFilter(id)}
      className={`rounded-md px-2 py-0.5 text-xs font-bold ${filter === id ? 'bg-ink-900 text-white' : 'bg-paper-1 text-ink-700'}`}
    >
      {text}
    </button>
  )
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-ink-900">Daftar bundle per aroma</h2>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
          Filter: {filterBtn('all', 'Semua')}{filterBtn('missing', 'Ada yang kurang')}
        </div>
      </div>
      <p className="text-xs text-ink-500 mt-0.5">Bundle terbentuk otomatis saat semua ukuran tersedia di lini yang sama. Daftar ini memakai harga Standar.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-ink-500">
              <th scope="col" className="py-2 pr-3 font-bold">Aroma</th>
              <th scope="col" className="py-2 pr-3 font-bold">Bundle</th>
              <th scope="col" className="py-2 font-bold">Catatan</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId} className="border-t border-paper-2 align-top">
                <th scope="row" className="py-2 pr-3 text-left font-bold text-ink-900">{r.name}</th>
                <td className="py-2 pr-3">
                  {r.offers.length === 0 ? (
                    <span className="text-xs text-ink-500">Tidak ada bundle</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">{r.offers.map((o) => <Badge key={o.key} tone="success">{o.text}</Badge>)}</div>
                  )}
                </td>
                <td className="py-2">
                  {r.notes.length === 0 ? (
                    <span className="text-xs text-ink-500">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">{r.notes.map((n) => <Badge key={n.key} tone="danger">{n.text}</Badge>)}</div>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={3} className="py-4 text-center text-xs text-ink-500">{filter === 'missing' ? 'Semua aroma lengkap.' : 'Belum ada aroma dengan botol besar.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

const SYNC_NOTICE = 'Tablet memakainya setelah sinkron berikutnya.'

/** Produk › Bundle: bundle prices per price group (admin edits), plus the automatic list of bundles. */
export function BundleSettingsPanel() {
  const toast = useToast()
  const { user } = useAuth()
  const readOnly = !canEditBundles(user)
  const sq = usePolledQuery(() => api.getBundleSettings(), [])
  const cq = usePolledQuery(() => api.getBundleCatalog(), [])
  const loaded = sq.data?.data
  const [saved, setSaved] = useState<BundleGroupsForm | null>(null)
  const [form, setForm] = useState<BundleGroupsForm | null>(null)
  const [status, setStatus] = useState<SaveBarStatus>('idle')
  const [message, setMessage] = useState<string | undefined>()
  const [stale, setStale] = useState(false)
  const [dialog, setDialog] = useState<{ group: GroupColumn | null } | null>(null)
  const [removing, setRemoving] = useState<GroupColumn | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  // The newest settings this panel fetched itself; a later poll result replaces it.
  const [fetched, setFetched] = useState<{ settings: BundleSettings; base: unknown } | null>(null)
  const current = fetched && fetched.base === sq.data ? fetched.settings : loaded

  // The form starts from the first load only: later polls must not overwrite what is being typed.
  if (loaded && form === null) {
    const initial = settingsToGroupsForm(loaded)
    setSaved(initial)
    setForm(initial)
  }

  const lineLabels = useMemo(() => Object.fromEntries((current?.lines ?? []).map((l) => [l.line, l.label])), [current])
  // Counts follow the form, so they move with the outlet selects and after "Muat ulang".
  const outletCounts = useMemo(() => groupOutletCounts(form?.outletGroups ?? {}), [form])

  if (sq.error && !loaded) return (
    <div role="alert" className="flex items-center gap-3 text-sm text-danger">
      Harga bundle gagal dimuat.
      <Button variant="secondary" size="sm" onClick={() => void sq.refetch()}>Coba lagi</Button>
    </div>
  )
  if (!loaded || !form || !saved) return <p className="text-sm text-ink-500">Memuat harga bundle…</p>

  const items = changeItems(form, saved)
  const onMove = (outletId: string, groupId: string) => {
    setForm({ ...form, outletGroups: { ...form.outletGroups, [outletId]: groupId } })
    setStatus('idle')
  }

  // After a group write: refetch, then merge into BOTH forms. The SaveBar and revision are untouched.
  const afterGroupWrite = async () => {
    const fresh = (await api.getBundleSettings()).data
    const merge = groupWriteUpdaters(fresh)
    setForm((f) => (f ? merge.form(f) : f))
    setSaved((s) => (s ? merge.saved(s) : s))
    setFetched({ settings: fresh, base: sq.data })
    void sq.refetch()
  }
  // A group write that failed because the group is gone: show the copy and offer "Muat ulang" in the SaveBar.
  const gone = (e: unknown, fallback: string): string => {
    const { message, stale: reload } = groupWriteError(e, fallback)
    if (reload) {
      setStale(true)
      setStatus('error')
      setMessage(message)
    }
    return message
  }
  const submitGroup = async (name: string) => {
    try {
      if (dialog?.group) await api.renamePriceGroup(dialog.group.id, name)
      else await api.createPriceGroup(name)
    } catch (e: unknown) {
      throw new Error(gone(e, 'Gagal menyimpan kelompok. Coba lagi.'))
    }
    try {
      await afterGroupWrite()
    } catch {
      toast({ message: 'Kelompok disimpan, tetapi daftar gagal dimuat ulang. Muat ulang halaman.', tone: 'warn' })
    }
    setDialog(null)
  }
  const removeGroup = async () => {
    if (!removing) return
    setRemoveBusy(true)
    setRemoveError(null)
    try {
      await api.deletePriceGroup(removing.id)
    } catch (e: unknown) {
      setRemoveError(gone(e, 'Gagal menghapus kelompok. Coba lagi.'))
      setRemoveBusy(false)
      return
    }
    try {
      await afterGroupWrite()
    } catch {
      toast({ message: 'Kelompok dihapus, tetapi daftar gagal dimuat ulang. Muat ulang halaman.', tone: 'warn' })
    }
    setRemoving(null)
    setRemoveBusy(false)
  }
  const onCell = (groupId: string, line: string, size: string, raw: string) => {
    const block = form.prices[groupId]
    const next =
      line === ''
        ? { ...block, standard: { ...block.standard, [size]: raw } }
        : { ...block, lines: { ...block.lines, [line]: { ...block.lines[line], [size]: raw } } }
    setForm({ ...form, prices: { ...form.prices, [groupId]: next } })
    setStatus('idle')
  }

  const save = async () => {
    setStatus('saving')
    const r = await saveBundleGroups(api, form, saved)
    if (!r.ok) {
      setStatus('error')
      setMessage(r.error)
      setStale(r.stale)
      return
    }
    setSaved(afterSaveOk(form, form, r.revision).saved)
    setForm((current) => (current ? afterSaveOk(form, current, r.revision).form : current))
    setStale(false)
    setStatus('saved')
    setMessage(`Harga bundle disimpan. ${SYNC_NOTICE}`)
    toast({ message: 'Harga bundle disimpan.', tone: 'ok' })
    void cq.refetch()
  }

  // A stale save: someone else changed the prices, so start over from what the server has now.
  const reload = async () => {
    try {
      const freshSettings = (await api.getBundleSettings()).data
      const fresh = settingsToGroupsForm(freshSettings)
      setSaved(fresh)
      setForm(fresh)
      setFetched({ settings: freshSettings, base: sq.data })
      setStale(false)
      setStatus('idle')
      void cq.refetch()
    } catch {
      setStatus('error')
      setMessage('Harga bundle gagal dimuat ulang. Coba lagi.')
    }
  }

  const problems = groupsFormProblems(form)
  return (
    <div className="product-bundles space-y-4">
      {readOnly && <p className="text-xs text-ink-500">{BUNDLE_ADMIN_NOTE}</p>}
      <PriceGroupsCard
        groups={form.groups}
        outletCounts={outletCounts}
        readOnly={readOnly}
        busy={status === 'saving'}
        onAdd={() => setDialog({ group: null })}
        onRename={(group) => setDialog({ group })}
        onDelete={(group) => { setRemoveError(null); setRemoving(group) }}
      />
      <BundlePriceTable form={form} lineLabels={lineLabels} outletCounts={outletCounts} onChange={onCell} readOnly={readOnly} />
      {problems.length > 0 && <p role="alert" className="text-xs font-bold text-danger">{problems[0]}</p>}
      <OutletGroupsList
        outlets={current?.outlets ?? []}
        groups={form.groups}
        outletGroups={form.outletGroups}
        savedOutletGroups={saved.outletGroups}
        outletCounts={outletCounts}
        readOnly={readOnly}
        onMove={onMove}
      />
      {cq.data ? <BundleAromaList catalog={cq.data.data} /> : <p className="text-sm text-ink-500">{cq.error ? 'Daftar bundle gagal dimuat.' : 'Memuat daftar bundle…'}</p>}
      {dialog && <PriceGroupDialog group={dialog.group} onSubmit={submitGroup} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={removing !== null}
        title={`Hapus kelompok ${removing?.name ?? ''}?`}
        consequence="Harga kelompok ini ikut terhapus."
        confirmLabel="Hapus"
        tone="danger"
        busy={removeBusy}
        error={removeError}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void removeGroup()}
      />
      {!readOnly && <SaveBar
        count={items.length}
        items={items}
        status={status}
        message={message}
        notice={<>
          <p className="text-xs text-ink-500 mb-1">{SYNC_NOTICE}</p>
          {stale && <Button variant="secondary" size="sm" className="mb-2" onClick={() => void reload()}>Muat ulang</Button>}
        </>}
        onSave={() => void save()}
        onDiscard={() => {
          setForm(saved)
          setStale(false)
          setStatus('idle')
        }}
      />}
    </div>
  )
}
