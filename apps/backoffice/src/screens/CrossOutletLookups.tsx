import { useState } from 'react'
import { fetchAllPages, type CrossOutletLookupLog } from '@mandalika/api'
import { ListFilter, Phone, ReceiptText, RefreshCw, SearchCheck } from 'lucide-react'
import { api } from '../api'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { usePastEndRedirect } from '../lib/pastEndRedirect'
import { useListState } from '../lib/router/useListState'
import { useLastKnown } from '../lib/useLastKnown'
import { useOutlet } from '../outlet'
import { Button } from '../ui/Button'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { Input, Select } from '../ui/Field'
import { MessageStrip } from '../ui/MessageStrip'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { LookupDetail, LookupStatus } from './crossOutletLookups/LookupDetail'
import { fmtLookupTime, KIND_LABEL, lookupCount, lookupFilters, LOOKUP_SCHEMA, lookupValue } from './crossOutletLookups/lookupView'
import './crossOutletLookups/lookup.css'

const columns: Column<CrossOutletLookupLog>[] = [
  {
    id: 'query', header: 'Pencarian', hideable: false,
    cell: entry => {
      const Icon = entry.queryKind === 'phone' ? Phone : ReceiptText
      return <span className="lookup-value"><Icon size={16} aria-hidden="true" />{lookupValue(entry)}</span>
    },
  },
  { id: 'kind', header: 'Jenis', cell: entry => KIND_LABEL[entry.queryKind] ?? 'Lainnya' },
  { id: 'user', header: 'Pengguna', cell: entry => entry.userName || entry.userId },
  { id: 'outlet', header: 'Outlet pencari', cell: entry => entry.outletName || entry.outletId },
  { id: 'time', header: 'Waktu', cell: entry => <time dateTime={entry.createdAt}>{fmtLookupTime(entry.createdAt)}</time> },
  { id: 'count', header: 'Hasil', align: 'right', cell: lookupCount },
  { id: 'limited', header: 'Status', hideable: false, cell: entry => <LookupStatus limited={entry.rateLimited} /> },
]

async function loadUsers() {
  const users = await fetchAllPages((page, limit) => api.listUsers(page, limit))
  return users.map(({ id, displayName }) => ({ id, name: displayName || id }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
}

/** Head-office audit log. Outlet here means where the cashier initiated the lookup. */
export default function CrossOutletLookups() {
  const [state, setState] = useListState(LOOKUP_SCHEMA)
  const { userId, outletId, from, to, params, reversed, page, pageSize } = lookupFilters(state)
  const { outlets } = useOutlet()
  const users = usePolledQuery(loadUsers, [], 300000)
  const [expanded, setExpanded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // Keep the inspected record stable if polling pushes it off this page.
  const [opened, setOpened] = useState<CrossOutletLookupLog | null>(null)
  const log = usePolledQuery(
    async () => reversed ? undefined : api.listCrossOutletLookups({ ...params, page, limit: pageSize }),
    [userId, outletId, from, to, page, pageSize],
  )
  const rows = log.data?.data ?? []
  const total = log.data?.meta?.total ?? 0
  const shownTotal = useLastKnown(log.data ? total : undefined, [userId, outletId, from, to].join('|'), log.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  usePastEndRedirect(log, page, rows.length, totalPages, hal => setState({ hal }, { replace: true }))

  const user = users.data?.find(u => u.id === userId)
  const outlet = outlets.find(o => o.id === outletId)
  const userLabel = user?.name || rows.find(row => row.userId === userId)?.userName || userId
  const outletLabel = outlet?.name || rows.find(row => row.outletId === outletId)?.outletName || outletId
  const filters = [userLabel, outletLabel, from && `Dari ${from}`, to && `Sampai ${to}`].filter(Boolean)
  const reset = () => setState({ pengguna: '', outlet: '', dari: '', sampai: '', hal: 1 })
  const filterUser = (pengguna: string) => {
    setOpened(null)
    setState({ pengguna, hal: 1 })
  }
  const refresh = async () => {
    setRefreshing(true)
    try {
      await log.refetch()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="lookup-log p-6 space-y-5">
      <PageHeader
        title="Log Pencarian Outlet Lain"
        subtitle="Riwayat pencarian transaksi untuk refund. Hanya empat digit terakhir nomor HP yang ditampilkan."
        actions={
          <>
            <Button className="lookup-toggle" variant="secondary" icon={<ListFilter size={16} />}
              aria-expanded={expanded} aria-controls="lookup-filters" onClick={() => setExpanded(!expanded)}>
              Filter{filters.length ? ` (${filters.length})` : ''}
            </Button>
            <Button variant="secondary" icon={<RefreshCw size={16} />} disabled={reversed || log.loading}
              loading={refreshing} onClick={refresh}>Muat ulang</Button>
          </>
        }
      />
      {!expanded && filters.length > 0 && <p className="lookup-active">{filters.join(' · ')}</p>}
      <div role="search" aria-label="Filter pencarian" className="lookup-filters" id="lookup-filters" data-expanded={expanded}>
        <Select label="Pengguna" value={userId} onChange={e => filterUser(e.target.value)}>
          <option value="">Semua pengguna</option>
          {users.data?.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          {userId && !user && <option value={userId}>{userLabel}</option>}
        </Select>
        <Select label="Outlet pencari" value={outletId} onChange={e => setState({ outlet: e.target.value, hal: 1 })}>
          <option value="">Semua outlet</option>
          {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          {outletId && !outlet && <option value={outletId}>{outletLabel}</option>}
        </Select>
        <Input type="date" label="Dari tanggal (WIB)" value={from}
          onChange={e => setState({ dari: e.target.value, hal: 1 })} />
        <Input type="date" label="Sampai tanggal (WIB)" value={to} aria-invalid={reversed}
          aria-describedby={reversed ? 'lookup-range-error' : undefined}
          onChange={e => setState({ sampai: e.target.value, hal: 1 })} />
        {filters.length > 0 && <Button variant="ghost" onClick={reset}>Atur ulang</Button>}
      </div>
      {users.error && (
        <MessageStrip tone="warning">
          Daftar pengguna gagal diperbarui.
          <Button variant="ghost" size="sm" onClick={() => void users.refetch()}>Muat ulang pengguna</Button>
        </MessageStrip>
      )}
      {reversed ? (
        <MessageStrip id="lookup-range-error" tone="error">Tanggal akhir harus sama dengan atau setelah tanggal awal.</MessageStrip>
      ) : (
        <DataTable
          caption="Daftar pencarian outlet lain"
          title="Daftar pencarian"
          titleCount={shownTotal}
          columns={columns}
          rows={rows}
          rowKey={r => r.id}
          loading={log.loading && !rows.length}
          error={log.error ? (log.data ? 'Pembaruan gagal. Daftar masih menampilkan data terakhir.' : 'Log pencarian gagal dimuat.') : null}
          onRetry={refresh}
          empty={
            <EmptyState icon={<SearchCheck />}
              title={filters.length ? 'Tidak ada pencarian yang cocok' : 'Belum ada pencarian tercatat'}
              subtitle={filters.length ? 'Ubah filter atau pilih Atur ulang untuk melihat semua pencarian.' : 'Pencarian transaksi outlet lain oleh kasir akan tampil di sini.'} />
          }
          onRowClick={setOpened}
          selectedKey={opened?.id ?? null}
          columnPrefsKey="mandalika.bo.crossOutletLookups.columns"
          footer={total > 0 && (
            <Pagination className="lookup-pages" page={page} totalPages={totalPages} total={total}
              onChange={hal => setState({ hal })} pageSize={pageSize}
              onPageSizeChange={per => setState({ per, hal: 1 })} />
          )}
        />
      )}
      {opened && <LookupDetail entry={opened} onClose={() => setOpened(null)}
        onFilterUser={opened.userId === userId ? undefined : filterUser} />}
    </div>
  )
}
