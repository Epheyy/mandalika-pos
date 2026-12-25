import { useState } from 'react'
import { ApiError, fetchAllPages, type Customer, type Order, type RewardGrant } from '@mandalika/api'
import { format, parseISO } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import {
  ArrowLeft, Star, Gift, History, Plus, Trash2,
} from 'lucide-react'
import type { Tag as TagType, Interaction } from '@mandalika/api'
import { api } from '../../api'
import { useOutlet } from '../../outlet'
import { useAuth } from '../../auth'
import { localDay } from '../../lib/businessDay'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { Button } from '../../ui/Button'
import { Tabs } from '../../ui/Tabs'
import { Input, Select, Field } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Card } from '../../ui/Card'
import { IconButton } from '../../ui/IconButton'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'
import {
  INTERACTION_TYPES, interactionLabel, interactionChipClasses,
  type InteractionType,
} from './interactionTypes'
import { pointTypeLabel, pointTypeChipClasses } from './pointTypes'
import { TagManager } from './TagManager'
import {
  DetailHeader, ProfileCard, CustomerStatsCards, PurchaseHistoryCard, RewardGrantsList,
} from './CustomerDetailSections'

interface CustomerDetailProps {
  customerId: string
  loyaltyEnabled: boolean
  onBack: () => void
  onEdit: (c: Customer, refresh: () => Promise<void>) => void
  onDelete?: (c: Customer) => void
}

const fmtDate = (d?: string | null) =>
  d ? format(parseISO(d), 'dd MMM yyyy', { locale: idLocale }) : '—'

const todayISO = () => localDay()

export default function CustomerDetail({
  customerId, loyaltyEnabled, onBack, onEdit, onDelete,
}: CustomerDetailProps) {
  const [section, setSection] = useState<'orders' | 'notes' | 'points'>('orders')
  const { outletId } = useOutlet()
  const cq = usePolledQuery<Customer | null>(
    // Only a 404 means "not found"; any other failure surfaces as a load error with a retry.
    () => api.getCustomer(customerId).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return null
      throw e
    }),
    [customerId],
  )
  const oq = usePolledQuery<Order[]>(
    () => fetchAllPages((page, limit) => api.listOrders({ customerId, page, limit })),
    [customerId, outletId],
  )
  const tagsQ = usePolledQuery<TagType[]>(() => api.listTags(), [])
  const allTags = tagsQ.data ?? []
  const [tagModalOpen, setTagModalOpen] = useState(false)
  const [tagBusy, setTagBusy] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const c = cq.data
  // A failed tag change, interaction add/remove: shown above the page (they used to vanish silently).
  const [actionErr, setActionErr] = useState<string | null>(null)
  const failed = (what: string, e: unknown) => setActionErr(`${what}: ${e instanceof Error ? e.message : 'coba lagi.'}`)

  const toggleTag = async (tagId: string) => {
    if (!c || tagBusy) return
    setTagBusy(true)
    const current = (c.tags ?? []).map((t) => t.id)
    const next = current.includes(tagId) ? current.filter((x) => x !== tagId) : [...current, tagId]
    try {
      await api.setCustomerTags(c.id, next)
      await cq.refetch()
    } catch (e: unknown) { failed('Gagal mengubah tag', e) } finally {
      setTagBusy(false)
    }
  }

  // Interaction timeline (SP-CRM-6)
  const [iPage, setIPage] = useState(1)
  const [iLimit, setILimit] = useState(25)
  const iq = usePolledQuery(
    () => api.listInteractions(customerId, iPage, iLimit),
    [customerId, iPage, iLimit],
  )
  const interactions = iq.data?.data ?? []
  const iTotal = iq.data?.meta?.total ?? 0
  const iTotalPages = Math.max(1, Math.ceil(iTotal / iLimit))

  const [iType, setIType] = useState<InteractionType>('catatan')
  const [iDate, setIDate] = useState(() => todayISO())
  const [iNote, setINote] = useState('')
  const [iBusy, setIBusy] = useState(false)

  const addInteraction = async () => {
    if (iBusy) return
    setIBusy(true)
    try {
      await api.createInteraction(customerId, { type: iType, interactionDate: iDate, note: iNote })
      setIType('catatan'); setIDate(todayISO()); setINote('')
      if (iPage !== 1) {
        setIPage(1)          // deps change drives the page-1 refetch
      } else {
        await iq.refetch()   // already on page 1: deps won't change, so refetch explicitly
      }
    } catch (e: unknown) { failed('Gagal menambah interaksi', e) } finally {
      setIBusy(false)
    }
  }
  const removeInteraction = async (iid: string) => {
    if (iBusy) return
    setIBusy(true)
    try { await api.deleteInteraction(customerId, iid); await iq.refetch() }
    catch (e: unknown) { failed('Gagal menghapus interaksi', e) } finally { setIBusy(false) }
  }

  // Points ledger (SP-CRM-7)
  const { user } = useAuth()
  const canAdjust = user?.role === 'admin' || (user?.permissions ?? []).includes('manage_settings')
  const [ptPage, setPtPage] = useState(1)
  const ptLimit = 25
  const ptq = usePolledQuery(
    () => api.listPointTransactions(customerId, ptPage, ptLimit),
    [customerId, ptPage],
  )
  const ptx = ptq.data?.data ?? []
  const ptTotal = ptq.data?.meta?.total ?? 0
  const rgq = usePolledQuery(
    () => api.listRewardGrants(customerId),
    [customerId],
  )
  const rewardGrants: RewardGrant[] = rgq.data ?? []

  const [adjOpen, setAdjOpen] = useState(false)
  const [adjAmount, setAdjAmount] = useState('')   // signed integer string
  const [adjReason, setAdjReason] = useState('')
  const [adjBusy, setAdjBusy] = useState(false)
  const [adjErr, setAdjErr] = useState<string | null>(null)

  const submitAdjust = async () => {
    const n = Number(adjAmount.trim())
    if (!Number.isInteger(n) || n === 0) {
      setAdjErr('Jumlah harus bilangan bulat bukan nol')
      return
    }
    if (!adjReason.trim()) { setAdjErr('Alasan wajib diisi'); return }
    if (adjBusy) return
    setAdjBusy(true); setAdjErr(null)
    try {
      await api.adjustPoints(customerId, { points: n, reason: adjReason.trim() })
      setAdjOpen(false); setAdjAmount(''); setAdjReason('')
      const ledgerRefetch = ptPage === 1 ? ptq.refetch() : Promise.resolve()
      setPtPage(1)
      await Promise.all([ledgerRefetch, cq.refetch()])  // refresh ledger + balance
    } catch (e) {
      setAdjErr(e instanceof Error ? e.message : 'Gagal menyesuaikan poin')
    } finally {
      setAdjBusy(false)
    }
  }

  if (cq.loading && !c) {
    return (
      <div className="p-6">
        <button type="button" onClick={onBack} className="flex items-center gap-2 text-sm font-bold text-ink-500 hover:text-ink-900 mb-4">
          <ArrowLeft className="w-4 h-4" /> Kembali ke Pelanggan
        </button>
        <TableSkeleton />
      </div>
    )
  }
  if (!c) {
    return (
      <div className="p-6">
        <button type="button" onClick={onBack} className="flex items-center gap-2 text-sm font-bold text-ink-500 hover:text-ink-900 mb-4">
          <ArrowLeft className="w-4 h-4" /> Kembali ke Pelanggan
        </button>
        {cq.error ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">
            <span>Pelanggan gagal dimuat: {cq.error}</span>
            <Button variant="secondary" size="sm" onClick={() => void cq.refetch()}>Coba lagi</Button>
          </div>
        ) : (
          <Card><EmptyState icon={<Gift />} title="Pelanggan tidak ditemukan" /></Card>
        )}
      </div>
    )
  }

  const orders = oq.data ?? []
  const cTags = c.tags ?? []

  return (
    <div className="bo-worklist customer-page customer-detail space-y-5 p-4 wrap-anywhere">
      <button type="button" onClick={onBack} className="flex items-center gap-2 text-sm font-bold text-ink-500 hover:text-ink-900">
        <ArrowLeft className="w-4 h-4" /> Kembali ke Pelanggan
      </button>

      {actionErr && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">
          <span>{actionErr}</span>
          <Button variant="ghost" size="sm" onClick={() => setActionErr(null)}>Tutup</Button>
        </div>
      )}

      <DetailHeader customer={c} onEdit={customer => onEdit(customer, cq.refetch)} onDelete={onDelete} />

      <CustomerStatsCards customer={c} loyaltyEnabled={loyaltyEnabled} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        {/* Left: profile */}
        <ProfileCard
          customer={c}
          allTags={allTags}
          cTags={cTags}
          tagBusy={tagBusy}
          toggleTag={(tagId) => void toggleTag(tagId)}
          onManageTags={() => setTagModalOpen(true)}
        />

        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Tabs label="Aktivitas pelanggan" scope="activity" variant="underline" value={section} onChange={setSection}
            tabs={[{ id: 'orders', label: 'Pembelian' }, { id: 'notes', label: 'Interaksi' }, { id: 'points', label: 'Poin' }]} />
          {section === 'orders' && <PurchaseHistoryCard orders={orders} error={oq.error} onRetry={() => void oq.refetch()}
            loading={oq.loading} expanded={expanded} setExpanded={setExpanded} />}

          {section === 'notes' && <Card className="overflow-clip">
            <div className="border-b border-paper-2 px-5 py-3">
              <h2 className="text-base font-semibold">Riwayat interaksi</h2>
            </div>
            <div className="space-y-3 border-b border-paper-2 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Jenis interaksi" value={iType} onChange={e => setIType(e.target.value as InteractionType)}>
                  {INTERACTION_TYPES.map(t => <option key={t} value={t}>{interactionLabel(t)}</option>)}
                </Select>
                <Input type="date" label="Tanggal interaksi" value={iDate} onChange={e => setIDate(e.target.value)} />
              </div>
              <Field label="Catatan interaksi" htmlFor="interaction-note">
                <textarea id="interaction-note" value={iNote} onChange={e => setINote(e.target.value)} rows={2}
                  className="w-full rounded-md border border-paper-2 bg-white px-3 py-2 text-sm" />
              </Field>
              <Button icon={<Plus className="w-4 h-4" />} loading={iBusy} disabled={iBusy} onClick={() => void addInteraction()}>
                Tambah Interaksi
              </Button>
            </div>
            {iq.error ? (
              <p role="alert" className="p-4 text-sm text-danger">Interaksi gagal dimuat. <Button variant="ghost" onClick={() => void iq.refetch()}>Coba lagi</Button></p>
            ) : iq.loading && interactions.length === 0 ? (
              <TableSkeleton />
            ) : interactions.length === 0 ? (
              <EmptyState icon={<History />} title="Belum ada interaksi" />
            ) : (
              <div className="divide-y divide-paper-1">
                {interactions.map((it: Interaction) => (
                  <div key={it.id} className="px-5 py-3 flex items-start gap-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border flex-shrink-0 ${interactionChipClasses(it.type)}`}>
                      {interactionLabel(it.type)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-ink-500">{fmtDate(it.interactionDate)} · {it.createdByName || '—'}</p>
                      {it.note && <p className="text-sm text-ink-700 whitespace-pre-wrap">{it.note}</p>}
                    </div>
                    <IconButton tone="danger" label="Hapus interaksi" disabled={iBusy} onClick={() => void removeInteraction(it.id)}><Trash2 className="w-4 h-4" /></IconButton>
                  </div>
                ))}
              </div>
            )}
            {iTotal > iLimit && (
              <div className="px-4 py-2 border-t border-paper-2">
                <Pagination
                  page={iPage} totalPages={iTotalPages} total={iTotal}
                  onChange={setIPage} pageSize={iLimit}
                  onPageSizeChange={(s) => { setILimit(s); setIPage(1) }}
                />
              </div>
            )}
          </Card>}

          {section === 'points' && <Card className="overflow-clip">
            <div className="px-4 py-3 border-b border-paper-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Star className="w-4 h-4 text-brand-strong" />
                <h2 className="text-base font-semibold">Poin</h2>
                <span className="text-sm font-bold text-brand-strong">{c.points.toLocaleString('id-ID')}</span>
              </div>
              {canAdjust && (
                <Button variant="secondary" onClick={() => { setAdjOpen(true); setAdjAmount(''); setAdjReason(''); setAdjErr(null) }}>Sesuaikan Poin</Button>
              )}
            </div>
            {adjOpen && (
              <div className="p-4 space-y-2 border-b border-paper-2 bg-paper-1">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input type="number" label="Jumlah penyesuaian poin" value={adjAmount} onChange={e => setAdjAmount(e.target.value)} placeholder="+50 atau -20" />
                  <Input label="Alasan penyesuaian poin" value={adjReason} onChange={e => setAdjReason(e.target.value)} placeholder="Misalnya, koreksi poin" />
                </div>
                {adjErr && <p role="alert" className="text-sm text-danger">{adjErr}</p>}
                <div className="flex gap-2">
                  <Button loading={adjBusy} disabled={adjBusy} onClick={() => void submitAdjust()}>Simpan</Button>
                  <Button variant="secondary" onClick={() => { setAdjOpen(false); setAdjAmount(''); setAdjReason(''); setAdjErr(null) }}>Batal</Button>
                </div>
              </div>
            )}
            {ptq.error ? (
              <p role="alert" className="p-4 text-sm text-danger">Riwayat poin gagal dimuat. <Button variant="ghost" onClick={() => void ptq.refetch()}>Coba lagi</Button></p>
            ) : ptq.loading && ptx.length === 0 ? (
              <TableSkeleton />
            ) : ptx.length === 0 ? (
              <EmptyState icon={<Star />} title="Belum ada transaksi poin" />
            ) : (
              <div className="divide-y divide-paper-1">
                {ptx.map((t) => (
                  <div key={t.id} className="px-5 py-3 flex items-center gap-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border flex-shrink-0 ${pointTypeChipClasses(t.type)}`}>
                      {pointTypeLabel(t.type)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-ink-500">{fmtDate(t.createdAt)}{t.orderNumber ? ` · ${t.orderNumber}` : ''}{t.createdByName ? ` · ${t.createdByName}` : ''}</p>
                      {t.reason && <p className="text-sm text-ink-700">{t.reason}</p>}
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className={`text-sm font-black ${t.points >= 0 ? 'text-ok' : 'text-danger'}`}>{t.points >= 0 ? '+' : ''}{t.points.toLocaleString('id-ID')}</p>
                      <p className="text-xs text-ink-500">{t.balanceAfter.toLocaleString('id-ID')}</p>
                      {!!t.debtDelta && <p className="text-xs text-ink-500">Utang {t.debtDelta > 0 ? '+' : ''}{t.debtDelta.toLocaleString('id-ID')}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {Math.ceil(ptTotal / ptLimit) > 1 && (
              <div className="px-4 py-2 border-t border-paper-2">
                <Pagination
                  page={ptPage} totalPages={Math.ceil(ptTotal / ptLimit)} total={ptTotal}
                  onChange={setPtPage} pageSize={ptLimit}
                  onPageSizeChange={() => { /* fixed 25 */ }}
                />
              </div>
            )}
            {rgq.error ? <p role="alert" className="p-4 text-sm text-danger">Hadiah gagal dimuat. <Button variant="ghost" onClick={() => void rgq.refetch()}>Coba lagi</Button></p>
              : <RewardGrantsList rewardGrants={rewardGrants} />}
          </Card>}
        </div>
      </div>

      <Modal open={tagModalOpen} onClose={() => setTagModalOpen(false)} title="Kelola Tag">
        <TagManager tags={allTags} onChange={() => void tagsQ.refetch()} />
      </Modal>
    </div>
  )
}
