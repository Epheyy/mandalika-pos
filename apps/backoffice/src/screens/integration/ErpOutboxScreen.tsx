import { useEffect, useRef, useState } from 'react'
import type { ErpOutboxItem, ErpRelayReport } from '@mandalika/api'
import { Cable, CircleHelp, RefreshCw, Send } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { useLastKnown } from '../../lib/useLastKnown'

import { ERP_STATUS } from '../../lib/labels/erp'
import { useListState, type ListSchema } from '../../lib/router/useListState'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Select } from '../../ui/Field'
import { MessageStrip } from '../../ui/MessageStrip'
import { PageHeader } from '../../ui/PageHeader'
import { Pagination } from '../../ui/Pagination'
import { Tabs } from '../../ui/Tabs'
import { StatusBadge } from '../../ui/StatusBadge'
import {
  ALL_STATUSES, KIND_LABEL, KIND_ORDER, STATUS_LABEL, STATUS_ORDER, emptyTitle, humanReason, kindFilterOf, kindLabel, locationText,
  refText, relaySummary, statusFilterOf, statusTabs, type RelaySummary,
} from './erpOutboxFormat'
import { ErpOutboxDetail } from './ErpOutboxDetail'
import { fmtTime } from './fmtTime'
import { ERP_OUTBOX_CHANGED } from './useErpDeadCount'
import './erpOutbox.css'

const notifyBadge = () => window.dispatchEvent(new Event(ERP_OUTBOX_CHANGED))

interface ErpListState {
  status: string
  jenis: string
  hal: number
  per: number
  [key: string]: string | number
}

const LIST_SCHEMA: ListSchema<ErpListState> = {
  status: { key: 'status', default: 'dead' },
  jenis: { key: 'jenis', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: 25 },
}

const PAGE_SIZES = [25, 50, 100]
const MAX_PAGE = 100000 // Matches maxErpPage on the server.
const DASH = '—'

const KIND_OPTIONS = [{ value: '', label: 'Semua jenis' }, ...KIND_ORDER.map((k) => ({ value: k, label: KIND_LABEL[k] }))]

/**
 * "Kirim sekarang": one run at a time. The ref is set before the await, so a fast double click on the
 * confirm cannot start a second run before React re-renders the disabled button. The server keys neither
 * this call nor a retry; the relay claims rows under a lease, so this guard is about not asking twice.
 */
function useRelayRun(onDone: () => void) {
  const inFlight = useRef(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RelaySummary | null>(null)

  const confirm = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const r: ErpRelayReport = await api.runErpRelay()
      setResult(relaySummary(r))
      setAsking(false)
      onDone()
      notifyBadge()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Gagal menjalankan relay')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const open = () => { setError(null); setAsking(true) }
  const cancel = () => { if (!inFlight.current) setAsking(false) }
  return { asking, busy, error, result, open, cancel, confirm }
}

function RelayResult({ summary }: { summary: RelaySummary }) {
  const [showTech, setShowTech] = useState(false)
  return (
    <Card className="erp-result">
      <div className="erp-result-header">
        <h2>Hasil pengiriman terakhir</h2>
        <Button variant="ghost" aria-expanded={showTech} onClick={() => setShowTech(v => !v)}>Detail teknis</Button>
      </div>
      <div role="status" aria-label="Hasil pengiriman">
        {summary.headline && <MessageStrip tone="warning" role="note">{summary.headline}</MessageStrip>}
        {summary.counts.length > 0 && (
          <dl>
            {summary.counts.map(c => (
              <div key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd></div>
            ))}
          </dl>
        )}
      </div>
      {showTech && (
        <ul className="erp-technical">
          {summary.technical.map(t => <li key={t}>{t}</li>)}
        </ul>
      )}
    </Card>
  )
}

function StatusLegend() {
  return (
    <Card className="erp-legend" id="erp-legend">
      <h2>Arti status</h2>
      <ul>
        {STATUS_ORDER.map(s => (
          <li key={s}>
            <StatusBadge map={ERP_STATUS} value={s} />
            <span>{ERP_STATUS[s].hint}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export default function ErpOutboxScreen() {
  const [state, setState] = useListState(LIST_SCHEMA)
  const [selected, setSelected] = useState<ErpOutboxItem | null>(null)
  const [showLegend, setShowLegend] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const pageSize = PAGE_SIZES.includes(state.per) ? state.per : LIST_SCHEMA.per.default
  const page = Math.min(MAX_PAGE, Math.max(1, Math.floor(state.hal)))
  const status = statusFilterOf(state.status)
  const kind = kindFilterOf(state.jenis)

  const q = usePolledQuery(
    () => api.listErpOutbox({ page, limit: pageSize, ...(status ? { status } : {}), ...(kind ? { kind } : {}) }),
    [page, pageSize, status, kind],
  )
  const relay = useRelayRun(() => void q.refetch())
  const rows = q.data?.items ?? []
  const total = q.data?.meta?.total ?? 0
  // Kept across page / size changes. The status-tab counts ignore every filter; the list total follows status and Jenis.
  const counts = useLastKnown(q.data?.counts, '', q.data)
  const shownTotal = useLastKnown(q.data ? total : undefined, `${status ?? ''}|${kind}`, q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // Ignore the previous page still visible on the render before the new request starts.
  useEffect(() => {
    if (q.loading || q.error || q.data?.meta?.page !== page) return
    if (page > totalPages) setState({ hal: totalPages }, { replace: true })
  }, [q.loading, q.error, q.data, page, totalPages, setState])

  const activeStatus = status ?? ALL_STATUSES
  const tabs = statusTabs(counts)
  const changeStatus = (value: string) => setState({ status: value, hal: 1 })
  const refresh = async () => {
    setRefreshing(true)
    try {
      await q.refetch()
      notifyBadge()
    } finally {
      setRefreshing(false)
    }
  }

  const columns: Column<ErpOutboxItem>[] = [
    { id: 'ref', header: 'Dokumen', hideable: false, cell: (r) => <span className="erp-reference">{refText(r)}</span> },
    { id: 'time', header: 'Waktu', cell: (r) => fmtTime(r.createdAt) },
    { id: 'kind', header: 'Jenis', cell: (r) => kindLabel(r.kind) },
    { id: 'location', header: 'Lokasi', cell: (r) => locationText(r) },
    { id: 'status', header: 'Status', hideable: false, cell: (r) => <StatusBadge map={ERP_STATUS} value={r.status} /> },
    { id: 'attempts', header: 'Percobaan', align: 'right', cell: (r) => r.attempts },
    { id: 'http', header: 'HTTP', cell: (r) => r.lastHttpStatus ?? DASH, defaultHidden: true },
    {
      id: 'reason',
      header: 'Alasan',
      cell: (r) => {
        const reason = humanReason(r)
        return reason ?? <span className="erp-no-reason">{DASH}</span>
      },
    },
  ]

  return (
    <div className="erp-outbox p-6 space-y-5">
      <PageHeader
        title="Integrasi ERP"
        subtitle="Pantau pengiriman dokumen stok dari semua outlet dan gudang."
        actions={<Button onClick={relay.open} icon={<Send size={16} />}>Kirim sekarang</Button>}
        tabs={
          <Tabs variant="underline" scope="erp-status" label="Status dokumen" value={activeStatus}
            onChange={changeStatus} tabs={tabs} />
        }
      />
      {relay.result && <RelayResult summary={relay.result} />}
      <div role="search" aria-label="Filter dokumen" className="erp-filters">
        <div className="erp-status-picker">
          <Select label="Status dokumen" value={activeStatus} onChange={e => changeStatus(e.target.value)}>
            {tabs.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </div>
        <Select label="Jenis dokumen" value={kind} onChange={e => setState({ jenis: e.target.value, hal: 1 })}>
          {KIND_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        {kind && <Button variant="ghost" onClick={() => setState({ jenis: '', hal: 1 })}>Atur ulang jenis</Button>}
        <div className="erp-tools">
          <Button variant="ghost" aria-expanded={showLegend} aria-controls={showLegend ? 'erp-legend' : undefined}
            icon={<CircleHelp size={16} />} onClick={() => setShowLegend(v => !v)}>Arti status</Button>
          <Button variant="secondary" icon={<RefreshCw size={16} />} loading={refreshing}
            disabled={q.loading} onClick={refresh}>Perbarui</Button>
        </div>
      </div>
      {kind && <MessageStrip tone="info">Jumlah per status mencakup semua jenis dokumen. Tabel menampilkan jenis yang Anda pilih.</MessageStrip>}
      {showLegend && <StatusLegend />}
      <DataTable
        caption="Dokumen ke ERP"
        title={status ? `Dokumen ${STATUS_LABEL[status].toLowerCase()}` : 'Semua dokumen'}
        titleCount={shownTotal}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading && rows.length === 0}
        error={q.error ? (q.data ? 'Pembaruan gagal. Daftar masih menampilkan data terakhir.' : 'Daftar dokumen ERP gagal dimuat.') : null}
        onRetry={refresh}
        empty={<EmptyState icon={<Cable />} title={emptyTitle(status ?? '')} subtitle={status === undefined && !kind
          ? 'Dokumen stok (penjualan, transfer, penyesuaian, dan lainnya) yang akan dikirim ke ERP tercatat di sini.'
          : 'Pilih status atau jenis dokumen lain untuk melihat dokumen lainnya.'} />}
        onRowClick={setSelected}
        selectedKey={selected?.id ?? null}
        columnPrefsKey="mandalika.bo.erpOutbox.columns"
        footer={total > 0 && (
          <Pagination className="erp-pagination"
            page={page}
            totalPages={totalPages}
            total={total}
            onChange={(p) => setState({ hal: p })}
            pageSize={pageSize}
            onPageSizeChange={(s) => setState({ per: s, hal: 1 })}
          />
        )}
      />

      <ConfirmDialog
        open={relay.asking}
        title="Kirim dokumen ke ERP sekarang?"
        consequence="Sistem akan memproses antrean yang siap dikirim dari semua outlet dan gudang. Filter di halaman ini tidak membatasi pengiriman."
        confirmLabel="Kirim sekarang"
        busy={relay.busy}
        error={relay.error}
        onConfirm={relay.confirm}
        onCancel={relay.cancel}
      />
      {/* After a retry the row leaves the current filter; back to page 1 so the page can't fall past the end. */}
      <ErpOutboxDetail
        item={selected}
        onClose={() => setSelected(null)}
        onChanged={() => { notifyBadge(); if (page !== 1) setState({ hal: 1 }); else void q.refetch() }}
      />
    </div>
  )
}
