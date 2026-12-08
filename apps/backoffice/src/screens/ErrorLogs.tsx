import { useState } from 'react'
import { fetchAllPages, type ErrorLog, type ListResult } from '@mandalika/api'
import { format, parseISO } from 'date-fns'
import { id } from 'date-fns/locale'
import { AlertTriangle } from 'lucide-react'
import { api } from '../api'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { exportToCSV, exportToXLSX, buildExportName } from '../lib/csvUtils'
import { ERROR_KIND, ERROR_SOURCE } from '../lib/labels/errorSource'
import { errorMessageText } from '../lib/labels/errorMessage'
import { labelOf } from '../lib/labels/types'
import { usePastEndRedirect } from '../lib/pastEndRedirect'
import { Button } from '../ui/Button'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { ExportButton, type ExportFormat } from '../ui/ExportButton'
import { PageHeader } from '../ui/PageHeader'
import { Tabs } from '../ui/Tabs'
import { countLabel } from '../lib/countLabel'
import { useLastKnown } from '../lib/useLastKnown'

import { Pagination } from '../ui/Pagination'
import { SlideOver } from '../ui/SlideOver'
import { StatusBadge } from '../ui/StatusBadge'

const SOURCE_FILTERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '', label: 'Semua sumber' },
  ...Object.keys(ERROR_SOURCE).map((k) => ({ id: k, label: labelOf(ERROR_SOURCE, k).label })),
]

const DASH = '—'
const DEFAULT_PAGE_SIZE = 25

function fmtTime(s?: string | null): string {
  if (!s) return DASH
  try {
    return format(parseISO(s), 'dd MMM yyyy HH:mm:ss', { locale: id })
  } catch {
    return s
  }
}

export default function ErrorLogs() {
  const [source, setSource] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  // The clicked row itself, not an id into the polled page: a new error pushing it off page 1 must not close the panel.
  const [opened, setOpened] = useState<ErrorLog | null>(null)

  const q = usePolledQuery<ListResult<ErrorLog>>(
    () =>
      api.listErrorLogs({
        page,
        limit: pageSize,
        ...(source ? { source } : {}),
      }),
    [page, pageSize, source],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  // Kept across page / size changes; a new Sumber filter drops it.
  const shownTotal = useLastKnown(q.data ? total : undefined, source, q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // A page past the end (rows swept or deleted meanwhile) comes back empty with the real total: land on the last page.
  usePastEndRedirect(q, page, rows.length, totalPages, setPage)

  const exportErrorLogs = async (fmt: ExportFormat) => {
    const all = await fetchAllPages((page, limit) =>
      api.listErrorLogs({ page, limit, ...(source ? { source } : {}) }))
    const exportRows = all.map((e) => ({
      Sumber: e.source,
      Jenis: e.kind ?? '',
      Pesan: e.message,
      Aksi: e.action ?? '',
      Outlet: e.outletName ?? e.outletId ?? '',
      Pengguna: e.userName ?? e.userId ?? '',
      Perangkat: e.deviceId ?? '',
      Versi: e.appVersion ?? '',
      Waktu: fmtTime(e.createdAt),
    }))
    const name = buildExportName('log-kesalahan', [source || undefined])
    if (fmt === 'csv') exportToCSV(exportRows, name)
    else exportToXLSX(exportRows, name)
  }

  const columns: Column<ErrorLog>[] = [
    { id: 'time', header: 'Waktu', cell: (e) => <span className="whitespace-nowrap">{fmtTime(e.createdAt)}</span> },
    { id: 'source', header: 'Sumber', cell: (e) => <StatusBadge map={ERROR_SOURCE} value={e.source} /> },
    { id: 'kind', header: 'Jenis', cell: (e) => (e.kind ? <StatusBadge map={ERROR_KIND} value={e.kind} /> : DASH) },
    { id: 'message', header: 'Pesan', cell: (e) => <span className="line-clamp-2 font-bold">{errorMessageText(e.message, e.kind, e.source).summary}</span> },
    { id: 'outlet', header: 'Outlet', cell: (e) => e.outletName ?? DASH },
    { id: 'user', header: 'Pengguna', cell: (e) => e.userName ?? DASH, defaultHidden: true },
    { id: 'device', header: 'Perangkat', cell: (e) => e.deviceId ?? DASH, defaultHidden: true },
  ]

  return (
    <div className="p-6 space-y-5">
      <PageHeader
        title="Log Kesalahan"
        meta={shownTotal === undefined ? undefined : countLabel(shownTotal, 'kesalahan')}
        actions={
          <>
            <ExportButton
              formats={['csv', 'xlsx']}
              rowCount={q.data ? total : null}
              filterSummary={source ? [`Sumber: ${labelOf(ERROR_SOURCE, source).label}`] : []}
              onExport={exportErrorLogs}
              disabled={total === 0}
            />
          </>
        }
        tabs={
          <Tabs variant="underline" scope="sumber" label="Sumber kesalahan" value={source}
            onChange={(v) => { setSource(v); setPage(1) }}
            tabs={SOURCE_FILTERS.map((f) => ({ id: f.id, label: f.label }))} />
        }
      />

      <DataTable
        caption="Daftar log kesalahan"
        title="Daftar log kesalahan"
        titleCount={shownTotal}
        titleActions={
          <Button variant="ghost" size="sm" aria-label="Muat ulang daftar kesalahan" onClick={() => void q.refetch()}>
            Muat ulang
          </Button>
        }
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        loading={q.loading && rows.length === 0}
        error={q.error ? 'Log kesalahan gagal dimuat.' : null}
        onRetry={() => void q.refetch()}
        empty={
          <EmptyState
            icon={<AlertTriangle />}
            title={source ? `Tidak ada kesalahan dari sumber ${labelOf(ERROR_SOURCE, source).label}` : 'Tidak ada kesalahan tercatat'}
            subtitle={source
              ? 'Pilih "Semua sumber" untuk melihat kesalahan dari sumber lain.'
              : 'Log ini mencatat kesalahan sinkron, runtime, cetak dan backend dari tablet dan server. Kosong berarti belum ada yang gagal.'}
          />
        }
        onRowClick={setOpened}
        selectedKey={opened?.id ?? null}
        columnPrefsKey="mandalika.bo.errorLogs.columns"
        footer={
          <Pagination
            page={page}
            totalPages={totalPages}
            total={total}
            onChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={(s) => { setPageSize(s); setPage(1) }}
          />
        }
      />

      <SlideOver
        open={opened !== null}
        onClose={() => setOpened(null)}
        title="Detail Kesalahan"
        subtitle={opened ? `${labelOf(ERROR_SOURCE, opened.source).label}${opened.kind ? ` · ${labelOf(ERROR_KIND, opened.kind).label}` : ''}` : undefined}
        width="lg"
        dirty={false}
      >
        {opened && <ErrorDetail e={opened} />}
      </SlideOver>
    </div>
  )
}

function ErrorDetail({ e }: { e: ErrorLog }) {
  const { summary, raw } = errorMessageText(e.message, e.kind, e.source)
  return (
    <div className="space-y-4">
      <p className="font-bold text-ink-900 break-words">{summary}</p>
      {e.action && <DetailField label="Aksi" value={e.action} />}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <DetailField label="Outlet" value={e.outletName ?? e.outletId ?? DASH} />
        <DetailField label="Pengguna" value={e.userName ?? e.userId ?? DASH} />
        <DetailField label="Perangkat" value={e.deviceId ?? DASH} />
        <DetailField label="Versi" value={e.appVersion ?? DASH} />
        <DetailField label="Terjadi" value={fmtTime(e.clientCreatedAt)} />
        <DetailField label="Tercatat" value={fmtTime(e.createdAt)} />
      </div>

      {e.breadcrumbs && e.breadcrumbs.length > 0 && (
        <div>
          <p className="text-xs font-black text-ink-700 uppercase tracking-widest mb-2">Aktivitas Sebelum Kesalahan</p>
          <ol className="space-y-1">
            {e.breadcrumbs.map((b, i) => (
              <li key={`${b.at}-${b.label}-${i}`} className="flex gap-2 text-xs">
                <span className="text-ink-700 font-mono flex-shrink-0">{fmtTime(b.at).slice(-8)}</span>
                <span className="text-ink-700">{b.label}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {(e.payload != null || raw) && (
        <div>
          <p className="text-xs font-black text-ink-700 uppercase tracking-widest mb-2">Detail teknis</p>
          {raw && <p className="mb-2 break-words font-mono text-xs text-ink-700">{raw}</p>}
          {e.payload != null && (
            <pre className="text-[11px] bg-ink-900 text-paper-0 rounded-xl p-3 overflow-x-auto max-h-64">
              {JSON.stringify(e.payload, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-black text-ink-700 uppercase tracking-wider">{label}</p>
      <p className="text-ink-900 font-semibold break-words">{value}</p>
    </div>
  )
}
