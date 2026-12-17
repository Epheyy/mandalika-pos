import { useEffect, useState } from 'react'
import type { LoginEvent } from '@mandalika/api'
import { KeyRound, ListFilter, RefreshCw, Search } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { outletCoverageOf } from '../lib/outletCoverage'
import { useLastKnown } from '../lib/useLastKnown'
import { exportToCSV, exportToXLSX } from '../lib/csvUtils'
import { usePastEndRedirect } from '../lib/pastEndRedirect'
import { useListState, type ListSchema } from '../lib/router/useListState'
import { useOutlet } from '../outlet'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { ExportButton } from '../ui/ExportButton'
import { PageHeader } from '../ui/PageHeader'
import { Button } from '../ui/Button'
import { Input, Select } from '../ui/Field'
import { MessageStrip } from '../ui/MessageStrip'
import { Pagination } from '../ui/Pagination'
import { useToast } from '../ui/Toast'
import { LoginDetail, LoginResult } from './loginHistory/LoginDetail'
import { EXPORT_CAP, exportFilters, loadForExport, toExportRows } from './loginHistory/exportLoginHistory'
import {
  activeFilterLine, DEFAULT_PERIOD, MAX_LOGIN_SEARCH, PERIODS, PERIOD_OPTIONS, UNVERIFIED_TERMINAL, appLabel, appVersionLabel, fmtLoginTime, periodRange,
  loginFilterError, rangeLabel, retentionNote, terminalLabel, uaSummary,
} from './loginHistory/loginHistoryView'
import { PAGING_SCHEMA, dayOf, dayToQuery, enumOf, pageOf, pageSizeOf, uuidOf } from './reports/reportFilters'
import './loginHistory/loginHistory.css'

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
  {
    id: 'account', header: 'Akun', hideable: false,
    cell: (r) => (
      <>
        <span className="login-account">{r.userName || r.email || 'Akun tidak diketahui'}</span>
        {r.userName && r.email && <span className="login-email">{r.email}</span>}
      </>
    ),
  },
  { id: 'result', header: 'Hasil', hideable: false, cell: r => <LoginResult event={r} /> },
  { id: 'time', header: 'Waktu', cell: r => <time dateTime={r.occurredAt}>{fmtLoginTime(r.occurredAt, '\n')}</time> },
  { id: 'app', header: 'Aplikasi', cell: (r) => appLabel(r.app) },
  {
    id: 'terminal', header: 'Outlet / Terminal',
    cell: (r) => {
      const text = terminalLabel(r)
      return text === UNVERIFIED_TERMINAL || text === '-' ? <span className="text-ink-500">{text}</span> : text
    },
  },
  { id: 'device', header: 'Perangkat', cell: (r) => uaSummary(r.userAgent) },
  { id: 'appVersion', header: 'Versi aplikasi', defaultHidden: true, cell: (r) => appVersionLabel(r) },
  { id: 'ip', header: 'IP', align: 'right', cell: (r) => <span className="font-mono">{r.ip}</span> },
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
  const [opened, setOpened] = useState<LoginEvent | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  // Keep exports disabled until the list and the text in the search box agree.
  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => {
      setState({ q: draft, hal: 1 }, { replace: true })
      setDraft(null)
    }, 300)
    return () => clearTimeout(timer)
  }, [draft, setState])

  const [retention, setRetention] = useState('')
  useEffect(() => {
    let alive = true
    api.getAppSettings()
      .then(s => { if (alive) setRetention(retentionNote(s.loginHistoryDays)) })
      .catch(() => { if (alive) setRetention('Masa penyimpanan riwayat gagal dimuat.') })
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
  const outletId = uuidOf(state.outlet).toLowerCase()
  const search = state.q.trim()

  const tooLong = Array.from(search).length > MAX_LOGIN_SEARCH
  const coverage = outletCoverageOf(user)
  const outsideScope = !!outletId && !coverage.allowCombined && !coverage.outletIds.includes(outletId)
  const invalid = loginFilterError(from, to, search, outsideScope)
  const filters: Record<string, string | number> = { from, to }
  if (result) filters.result = result
  if (app) filters.app = app
  if (outletId) filters.outletId = outletId
  if (search) filters.q = search

  const q = usePolledQuery(
    async () => invalid ? undefined : api.listLoginEvents({ ...filters, page, limit: pageSize }),
    [from, to, result, app, outletId, search, page, pageSize, invalid, user?.id],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  // Kept across page / size changes; any filter change drops it.
  const shownTotal = useLastKnown(q.data ? total : undefined, [from, to, result, app, outletId, search].join('|'), q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  usePastEndRedirect(q, page, rows.length, totalPages, (p) => setState({ hal: p }, { replace: true }))

  const refresh = async () => {
    setRefreshing(true)
    try {
      await q.refetch()
    } finally {
      setRefreshing(false)
    }
  }
  const runExport = async (format: 'csv' | 'xlsx') => {
    const pinned = exportFilters(filters)
    const { rows: all, capped } = await loadForExport((p, limit) => api.listLoginEvents({ ...pinned, page: p, limit }))
    if (!all.length) throw new Error('Riwayat sudah berubah. Muat ulang sebelum mengunduh.')
    const data = toExportRows(all)
    if (format === 'csv') exportToCSV(data, EXPORT_NAME)
    else exportToXLSX(data, EXPORT_NAME)
    if (capped) toast({ message: 'Hanya 10.000 baris pertama yang diunduh.', tone: 'warn' })
  }
  const showOutlet = canSwitch && outlets.length > 1
  const outlet = outlets.find(o => o.id === outletId)
  const activeCount = [periode !== DEFAULT_PERIOD, result, app, outletId, search].filter(Boolean).length
  const reset = () => {
    setDraft(null)
    setState({ periode: DEFAULT_PERIOD, dari: '', sampai: '', hasil: '', app: '', outlet: '', q: '', hal: 1 })
  }
  const filterLine = activeFilterLine({
    period: periode, from, to,
    outletName: outsideScope ? undefined : outlet?.name || outletId,
    resultLabel: result ? RESULT_OPTIONS.find(o => o.value === result)?.label : undefined,
    appLabel: app ? appLabel(app) : undefined,
    search,
  })
  const exportProps = {
    rowCount: q.data && !invalid ? Math.min(total, EXPORT_CAP) : null,
    filterSummary: [rangeLabel(from, to), filterLine].filter(Boolean),
    disabled: draft !== null || !!invalid || !!q.error || !total || shownTotal === undefined,
    onExport: runExport,
  }

  return (
    <div className="login-history p-6 space-y-5">
      <PageHeader
        title="Riwayat Login"
        subtitle={isAdmin
          ? 'Percobaan masuk ke POS dan Backoffice di semua outlet.'
          : 'Percobaan masuk akun terdaftar di terminal POS terverifikasi dalam cakupan outlet Anda.'}
        actions={
          <div className="login-downloads">
            <ExportButton formats={['csv']} {...exportProps} />
            <ExportButton formats={['xlsx']} {...exportProps} />
          </div>
        }
      />
      <div role="search" aria-label="Filter riwayat login" className="login-controls">
        <div className="login-search">
          <Search size={16} aria-hidden="true" />
          <Input type="search" label="Cari email, nama atau IP" placeholder="Email, nama, atau IP"
            value={draft ?? state.q} onChange={e => setDraft(e.target.value)}
            aria-invalid={tooLong}
            aria-describedby={tooLong ? 'login-filter-error' : undefined} />
        </div>
        <Button className="login-toggle" variant="secondary" icon={<ListFilter size={16} />}
          aria-expanded={expanded} aria-controls="login-filters" onClick={() => setExpanded(!expanded)}>
          Filter{activeCount ? ` (${activeCount})` : ''}
        </Button>
        <div className="login-filters" id="login-filters" data-expanded={expanded}>
          <Select label="Periode" value={periode} onChange={e => setState({ periode: e.target.value, hal: 1 })}>
            {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Select label="Hasil" value={result} onChange={e => setState({ hasil: e.target.value, hal: 1 })}>
            {RESULT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          {isAdmin && (
            <Select label="Aplikasi" value={app} onChange={e => setState({ app: e.target.value, hal: 1 })}>
              {APP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          )}
          {showOutlet && (
            <Select name="outlet" label="Outlet" value={outletId} onChange={e => setState({ outlet: e.target.value, hal: 1 })}>
              <option value="">Semua outlet</option>
              {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              {outletId && !outlet && <option value={outletId}>{outsideScope ? 'Di luar cakupan' : outletId}</option>}
            </Select>
          )}
          {periode === 'sendiri' && (
            <div className="login-dates">
              <Input type="date" label="Dari" value={from}
                onChange={e => setState({ dari: dayToQuery(e.target.value), sampai: sampai || to, hal: 1 })} />
              <Input type="date" label="Sampai" value={to} aria-invalid={from > to}
                aria-describedby={from > to ? 'login-filter-error' : undefined}
                onChange={e => setState({ sampai: dayToQuery(e.target.value), dari: dari || from, hal: 1 })} />
            </div>
          )}
        </div>
      </div>
      {!!activeCount && (
        <div className="login-active">
          <span>{!invalid && filterLine}</span>
          <Button variant="ghost" onClick={reset}>Atur ulang</Button>
        </div>
      )}
      {total > EXPORT_CAP && !invalid && (
        <MessageStrip tone="info">Unduhan memuat maksimal 10.000 percobaan terbaru. Persempit periode untuk mengunduh data lainnya.</MessageStrip>
      )}
      {invalid ? (
        <MessageStrip tone="error" id="login-filter-error">{invalid}</MessageStrip>
      ) : (
        <DataTable
          caption="Riwayat percobaan masuk"
          title="Riwayat percobaan masuk"
          titleCount={shownTotal}
          titleDescription={`${rangeLabel(from, to)} WIB`}
          titleActions={
            <Button size="sm" variant="ghost" icon={<RefreshCw size={16} />} disabled={q.loading} loading={refreshing} onClick={refresh}>
              Muat ulang
            </Button>
          }
          columns={COLUMNS}
          rows={rows}
          rowKey={r => r.id}
          loading={q.loading && !rows.length}
          error={q.error ? (q.data ? 'Pembaruan gagal. Daftar masih menampilkan data terakhir.' : 'Riwayat login gagal dimuat.') : null}
          onRetry={refresh}
          empty={
            <EmptyState icon={<KeyRound />} title={activeCount ? 'Tidak ada percobaan yang cocok' : 'Belum ada percobaan masuk pada periode ini'}
              subtitle={activeCount ? 'Ubah filter atau pilih Atur ulang untuk melihat riwayat tujuh hari terakhir.' : 'Pilih periode yang lebih panjang untuk melihat riwayat sebelumnya.'} />
          }
          onRowClick={setOpened}
          selectedKey={opened?.id ?? null}
          columnPrefsKey="mandalika.bo.loginHistory.columns"
          footer={total > 0 && (
            <Pagination className="login-pages" page={page} totalPages={totalPages} total={total}
              onChange={hal => setState({ hal })} pageSize={pageSize}
              onPageSizeChange={per => setState({ per, hal: 1 })} />
          )}
        />
      )}
      <div className="login-notes">
        {retention && <p>{retention}</p>}
        <p>{BLIND_SPOTS}</p>
      </div>
      {opened && (
        <LoginDetail event={opened} onClose={() => setOpened(null)}
          onSearch={opened.email && opened.email !== search && Array.from(opened.email).length <= MAX_LOGIN_SEARCH
            ? email => { setDraft(null); setOpened(null); setState({ q: email, hal: 1 }) }
            : undefined} />
      )}
    </div>
  )
}
