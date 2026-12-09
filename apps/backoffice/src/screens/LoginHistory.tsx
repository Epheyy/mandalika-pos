import { useEffect, useState } from 'react'
import type { ListResult, LoginEvent } from '@mandalika/api'
import { KeyRound } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { countLabel } from '../lib/countLabel'
import { useLastKnown } from '../lib/useLastKnown'

import { exportToCSV, exportToXLSX } from '../lib/csvUtils'
import { usePastEndRedirect } from '../lib/pastEndRedirect'
import { useListState, type ListSchema } from '../lib/router/useListState'
import { useOutlet } from '../outlet'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { ExportButton } from '../ui/ExportButton'
import { FilterBar } from '../ui/FilterBar'
import { PageHeader } from '../ui/PageHeader'
import { StatusBadge } from '../ui/StatusBadge'
import { Pagination } from '../ui/Pagination'
import { useToast } from '../ui/Toast'
import { exportFilters, loadForExport, toExportRows } from './loginHistory/exportLoginHistory'
import {
  activeFilterLine, DEFAULT_PERIOD, PERIODS, PERIOD_OPTIONS, UNVERIFIED_TERMINAL, appLabel, appVersionLabel, fmtLoginTime, periodRange,
  reasonLabel, retentionNote, terminalLabel, uaSummary,
} from './loginHistory/loginHistoryView'
import { PAGING_SCHEMA, dayOf, dayToQuery, enumOf, pageOf, pageSizeOf, uuidOf } from './reports/reportFilters'

const EXPORT_NAME = 'riwayat-login'
const RESULTS = ['', 'success', 'failure'] as const
const APPS = ['', 'backoffice', 'pos', 'other'] as const

const RESULT_OPTIONS = [
  { value: '', label: 'Semua' }, { value: 'success', label: 'Berhasil' }, { value: 'failure', label: 'Gagal' },
]
const APP_OPTIONS = [
  { value: '', label: 'Semua' }, { value: 'backoffice', label: 'Backoffice' },
  { value: 'pos', label: 'POS' }, { value: 'other', label: 'Lainnya' },
]

interface LoginHistoryState {
  periode: string
  dari: string
  sampai: string
  hasil: string
  app: string
  outlet: string
  q: string
  hal: number
  per: number
  [key: string]: string | number
}

const SCHEMA: ListSchema<LoginHistoryState> = {
  periode: { key: 'periode', default: DEFAULT_PERIOD },
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  hasil: { key: 'hasil', default: '' },
  app: { key: 'app', default: '' },
  outlet: { key: 'outlet', default: '' },
  q: { key: 'q', default: '' },
  hal: PAGING_SCHEMA.hal,
  per: PAGING_SCHEMA.per,
}

const COLUMNS: Column<LoginEvent>[] = [
  { id: 'time', header: 'Waktu', nowrap: true, cell: (r) => <span className="whitespace-nowrap">{fmtLoginTime(r.occurredAt)}</span> },
  {
    id: 'account', header: 'Akun',
    cell: (r) => (
      <>
        {r.userName || r.email}
        {r.userName && r.email && <span className="block break-all text-xs text-ink-700">{r.email}</span>}
      </>
    ),
  },
  {
    id: 'result', header: 'Hasil',
    cell: (r) => (r.result === 'success'
      ? <StatusBadge tone="ok" label="Berhasil" />
      : <StatusBadge tone="danger" label={['Gagal', reasonLabel(r.reason)].filter(Boolean).join(' - ')} />),
  },
  { id: 'app', header: 'Aplikasi', cell: (r) => appLabel(r.app) },
  {
    id: 'terminal', header: 'Outlet / Terminal',
    cell: (r) => {
      const text = terminalLabel(r)
      return text === UNVERIFIED_TERMINAL || text === '-' ? <span className="text-ink-500">{text}</span> : text
    },
  },
  { id: 'device', header: 'Perangkat', cell: (r) => uaSummary(r.userAgent) },
  { id: 'appVersion', header: 'Versi aplikasi', cell: (r) => appVersionLabel(r) },
  { id: 'ip', header: 'IP', nowrap: true, cell: (r) => <span className="font-mono">{r.ip}</span> },
]

/** What the history cannot see (spec, "Riwayat Login"): shown so nobody reads a missing row as "nobody signed in". */
const BLIND_SPOTS =
  'Membuka kembali aplikasi dengan sesi tersimpan bukan masuk baru, jadi tidak tercatat di sini. ' +
  'Tablet tetap masuk sampai seseorang keluar. ' +
  'Masuk yang diterima server lalu ditolak tablet tetap tampil Berhasil. ' +
  'Masuk pertama di tablet baru atau yang baru direset tampil tanpa terminal, karena tablet belum terdaftar saat itu.'

/** "Riwayat Login": sign-in attempts, newest first. The server already limits the rows to what the viewer may see. */
export default function LoginHistory() {
  const [state, setState] = useListState(SCHEMA)
  const toast = useToast()
  const { outlets, canSwitch } = useOutlet()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [days, setDays] = useState<number | undefined>(undefined)
  useEffect(() => {
    let alive = true
    api.getAppSettings().then((s) => { if (alive) setDays(s.loginHistoryDays) }).catch(() => {})
    return () => { alive = false }
  }, [])

  const page = pageOf(state.hal)
  const pageSize = pageSizeOf(state.per)
  const periode = enumOf(state.periode, PERIODS, DEFAULT_PERIOD)
  const dari = dayOf(state.dari, '')
  const sampai = dayOf(state.sampai, '')
  const { from, to } = periodRange(periode, dari, sampai)
  const result = enumOf(state.hasil, RESULTS, '')
  const app = isAdmin ? enumOf(state.app, APPS, '') : ''
  const outletId = uuidOf(state.outlet)
  const search = state.q.trim()

  const filters: Record<string, string | number> = { from, to }
  if (result) filters.result = result
  if (app) filters.app = app
  if (outletId) filters.outletId = outletId
  if (search) filters.q = search

  const q = usePolledQuery<ListResult<LoginEvent>>(
    () => api.listLoginEvents({ ...filters, page, limit: pageSize }),
    [from, to, result, app, outletId, search, page, pageSize],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  // Kept across page / size changes; any filter change drops it.
  const shownTotal = useLastKnown(q.data ? total : undefined, [from, to, result, app, outletId, search].join('|'), q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  usePastEndRedirect(q, page, rows.length, totalPages, (p) => setState({ hal: p }, { replace: true }))

  const runExport = async (format: 'csv' | 'xlsx') => {
    const pinned = exportFilters(filters)
    const { rows: all, capped } = await loadForExport((p, limit) => api.listLoginEvents({ ...pinned, page: p, limit }))
    const data = toExportRows(all)
    if (format === 'csv') exportToCSV(data, EXPORT_NAME)
    else exportToXLSX(data, EXPORT_NAME)
    if (capped) toast({ message: 'Hanya 10.000 baris pertama yang diunduh.', tone: 'warn' })
  }
  const exportSummary = [
    `${from} sampai ${to}`,
    result && `hasil ${RESULT_OPTIONS.find((o) => o.value === result)?.label}`,
    app && `aplikasi ${appLabel(app)}`,
    search && `cari "${search}"`,
  ]
    .filter(Boolean) as string[]
  const exportProps = { rowCount: q.data ? total : null, filterSummary: exportSummary, disabled: !!q.error, onExport: runExport }

  const showOutlet = canSwitch && outlets.length > 1
  const outletOptions = [{ value: '', label: 'Semua' }, ...outlets.map((o) => ({ value: o.id, label: o.name }))]
  const activeCount = [periode !== DEFAULT_PERIOD, result, app, outletId, search].filter(Boolean).length
  const filterLine = activeFilterLine({
    period: periode,
    from,
    to,
    outletName: outletId ? outlets.find((o) => o.id === outletId)?.name : undefined,
    resultLabel: result ? RESULT_OPTIONS.find((o) => o.value === result)?.label : undefined,
    appLabel: app ? appLabel(app) : undefined,
    search,
  })

  return (
    <div className="p-6 space-y-5">
      <PageHeader
        title="Riwayat Login"
        meta={shownTotal === undefined ? undefined : countLabel(shownTotal, 'percobaan')}
        subtitle="Percobaan masuk ke POS dan Backoffice, terbaru di atas."
        actions={
          <>
            <ExportButton formats={['csv']} {...exportProps} />
            <ExportButton formats={['xlsx']} {...exportProps} />
          </>
        }
      />
      <FilterBar
        activeCount={activeCount}
        onReset={() => setState({ periode: DEFAULT_PERIOD, dari: '', sampai: '', hasil: '', app: '', outlet: '', q: '', hal: 1 })}
      >
        <FilterBar.Select labelPosition="above" label="Periode" value={periode} onChange={(v) => setState({ periode: v, hal: 1 })} options={PERIOD_OPTIONS} />
        {periode === 'sendiri' && (
          <FilterBar.Field label="Rentang tanggal">
          <div className="flex items-center gap-2 text-[13px] text-ink-700">
            <input
              type="date" aria-label="Dari" value={from} max={to}
              onChange={(e) => setState({ dari: dayToQuery(e.target.value), sampai: sampai || to, hal: 1 })}
              className="h-10 rounded-xl bg-paper-1 px-3 font-bold text-ink-900"
            />
            <span aria-hidden="true">-</span>
            <input
              type="date" aria-label="Sampai" value={to} min={from}
              onChange={(e) => setState({ sampai: dayToQuery(e.target.value), dari: dari || from, hal: 1 })}
              className="h-10 rounded-xl bg-paper-1 px-3 font-bold text-ink-900"
            />
          </div>
          </FilterBar.Field>
        )}
        <FilterBar.Select labelPosition="above" label="Hasil" value={result} onChange={(v) => setState({ hasil: v, hal: 1 })} options={RESULT_OPTIONS} />
        {isAdmin && (
          <FilterBar.Select labelPosition="above" label="Aplikasi" value={app} onChange={(v) => setState({ app: v, hal: 1 })} options={APP_OPTIONS} />
        )}
        {showOutlet && (
          <FilterBar.Select labelPosition="above" label="Outlet" value={outletId} onChange={(v) => setState({ outlet: v, hal: 1 })} options={outletOptions} />
        )}
        <FilterBar.Search
          labelPosition="above"
          label="Cari email, nama atau IP" placeholder="Cari email, nama, IP" value={state.q}
          onChange={(v) => setState({ q: v, hal: 1 }, { replace: true })}
        />
      </FilterBar>
      {filterLine && <p className="text-xs font-bold text-ink-700">{filterLine}</p>}
      <DataTable
        caption="Riwayat percobaan masuk"
        title="Riwayat percobaan masuk"
        titleCount={shownTotal}
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading && rows.length === 0}
        error={q.error ? 'Riwayat login gagal dimuat.' : null}
        onRetry={() => void q.refetch()}
        empty={<EmptyState icon={<KeyRound />} title="Belum ada percobaan masuk pada periode ini" />}
        columnPrefsKey="mandalika.bo.loginHistory.columns"
        footer={
          <Pagination
            page={page}
            totalPages={totalPages}
            total={total}
            onChange={(p) => setState({ hal: p })}
            pageSize={pageSize}
            onPageSizeChange={(s) => setState({ per: s, hal: 1 })}
          />
        }
      />
      <div className="space-y-1 text-xs text-ink-700">
        <p>{retentionNote(days)}</p>
        <p>{BLIND_SPOTS}</p>
      </div>
    </div>
  )
}
