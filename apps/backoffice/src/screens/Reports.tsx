import { useEffect, useRef, useState } from 'react'
import { ListChecks } from 'lucide-react'
import type { AppSettings, Outlet } from '@mandalika/api'
import { api } from '../api'
import { useAuth } from '../auth'
import { useActiveOutletId, useOutlet } from '../outlet'
import { localDay } from '../lib/businessDay'
import { activeOutletName, outletCoverageOf } from '../lib/outletCoverage'
import { canEditCatalogue } from '../lib/navAccess'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { paymentFilterOptions } from '../lib/paymentOptions'
import { OrdersPanel } from './Orders'
import { ExportTab } from './reports/ExportTab'
import { ShiftsTab } from './reports/ShiftsTab'
import { PromoGrantsTab } from './reports/PromoGrantsTab'
import { DiscountCodeReportTab } from './reports/DiscountCodeReportTab'
import { RefundReportTab } from './reports/RefundReportTab'
import { BundleReportTab } from './reports/BundleReportTab'
import { VoidReportTab } from './reports/VoidReportTab'
import { SalesPerformanceTab } from './reports/SalesPerformanceTab'
import { PeakHoursTab } from './reports/PeakHoursTab'
import { PEAK_PRESET_LABEL, PEAK_PRESET_ORDER, hubDayFallbacks, peakDateEdit, peakPresetOf, peakPresetRange, peakRangeError, type PeakPreset } from './reports/peakHours'
import { PeriodBControls, PeriodCompareTab } from './reports/PeriodCompareTab'
import { COMPARE_A_LABEL, COMPARE_A_ORDER, COMPARE_B_ORDER, comparePresetOf, compareRangeA, resolveRangeB, type CompareModeB, type ComparePresetA } from './reports/periodCompare'
import { OversellTab } from './reports/OversellTab'
import { WeeklyAchievementPage } from './reports/weekly/WeeklyAchievementPage'
import { coverageCountOf } from './reports/weekly/weeklyView'
import { useOversellOpenCount } from './reports/useOversellOpenCount'
import { useHistoricalPaymentIds } from './reports/useHistoricalPaymentIds'
import { PAGE_ONLY_SCHEMA, carriedDays, dateRangeError, dayOf, dayToQuery, enumOf, pageOf, paymentOf, withCurrent } from './reports/reportFilters'
import { Input, Select } from '../ui/Field'
import { Card } from '../ui/Card'
import { PageHeader } from '../ui/PageHeader'
import { Button } from '../ui/Button'
import { buildHash } from '../lib/router/hash'
import { getRouteLocation, navigate } from '../lib/router/navigate'
import { routeById } from '../lib/router/routes'
import { useRoute } from '../lib/router/useRoute'
import { ReportChooser } from './reports/ReportChooser'
import { markFocusTitle, useFocusTitle } from './reports/focusTitle'
import { reportRangeLabel } from './reports/chooserGroups'
import { useListState, type ListSchema } from '../lib/router/useListState'
import { useScreenTabs } from '../lib/router/useScreenTabs'
import { useResetPageOnChange } from '../lib/useResetPageOnChange'

type ReportTab = 'orders' | 'export' | 'shifts' | 'grants' | 'codeReport' | 'refund' | 'bundles' | 'voids' | 'sales' | 'peak' | 'compare' | 'weekly' | 'oversell'

interface HubState {
  dari: string
  sampai: string
  status: string
  bayar: string
  hal: number
  [key: string]: string | number
}

// The hub's own query keys: the date range every tab but Transaksi shares, the Unduh data filters, and hal (which
// the hub resets to 1 whenever it changes the set). Each tab reads its own keys through its own schema.
// dari/sampai default to '' = today, resolved when read: a module constant would go stale past midnight.
const HUB_SCHEMA: ListSchema<HubState> = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  status: { key: 'status', default: '' },
  bayar: { key: 'bayar', default: '' },
  hal: PAGE_ONLY_SCHEMA.hal,
}

interface PeriodBState {
  pb: string
  pbDari: string
  pbSampai: string
  [key: string]: string
}

// Bandingkan Periode's Periode B (Periode A is the hub's dari/sampai). pb = a CompareModeB; '' dates = not set.
const PB_SCHEMA: ListSchema<PeriodBState> = {
  pb: { key: 'pb', default: 'bulan-lalu' },
  pbDari: { key: 'pbDari', default: '' },
  pbSampai: { key: 'pbSampai', default: '' },
}

const EXPORT_STATUSES = ['completed', 'partially_refunded', 'refunded'] as const

const REPORTS_BASE = routeById('reports')?.path ?? 'laporan'
// The report opened last in this session: the chooser highlights it. Kept per signed-in user.
let lastReport: { userId: string; key: string } | null = null

// A bare #/laporan (no report named) is the chooser; "#/laporan/<slug>" is a report page.
export default function Reports() {
  const { user } = useAuth()
  const { outletId } = useOutlet()
  const { tabs, tab } = useScreenTabs<ReportTab>('reports', user)
  const { path } = useRoute()
  const canViewReports = user?.role === 'admin' || (user?.permissions ?? []).includes('view_reports')
  const oversellOpen = useOversellOpenCount(canViewReports && path[1] === undefined && tabs.length > 1, outletId ?? null)
  // A user with one report has nothing to choose: the bare path is that report.
  if (path[1] === undefined && tabs.length > 1) {
    const lastKey = lastReport && lastReport.userId === user?.id ? lastReport.key : null
    return <ReportChooser tabs={tabs} base={REPORTS_BASE} lastKey={lastKey} oversellOpen={oversellOpen} />
  }
  // Pencapaian Mingguan has its own month filters and no shared date card, so it is a page of its own.
  if (tab === 'weekly') return <WeeklyReportPage hasChooser={tabs.length > 1} />
  return <ReportPage />
}

// "Pilih laporan" from Pencapaian Mingguan: Dari/Sampai ride along for the reports that share them, as from the others.
function openChooserFromWeekly() {
  markFocusTitle()
  void navigate(buildHash([REPORTS_BASE], carriedDays(getRouteLocation().query, 'weekly', 'export')))
}

function WeeklyReportPage({ hasChooser }: { hasChooser: boolean }) {
  const { user } = useAuth()
  const { outletId, activeOutletId, activeOutletName: outletName } = useOutlet()
  useEffect(() => { if (user) lastReport = { userId: user.id, key: 'weekly' } }, [user])
  const root = useRef<HTMLDivElement>(null)
  useFocusTitle(root)
  const chooser = hasChooser ? <Button variant="secondary" icon={<ListChecks className="h-4 w-4" aria-hidden="true" />} onClick={openChooserFromWeekly}>Pilih laporan</Button> : undefined
  return (
    <div ref={root} className="p-6 space-y-5" data-report="weekly">
      <WeeklyAchievementPage
        outletId={outletId ?? null}
        activeOutletId={activeOutletId}
        outletName={outletName}
        coverageCount={coverageCountOf(user?.role, outletCoverageOf(user))}
        canEdit={canEditCatalogue(user)}
        chooserButton={chooser}
      />
    </div>
  )
}

function ReportPage() {
  const { user } = useAuth()
  const { outletId } = useOutlet()
  // The outlet in force (switcher choice, else the user's own); the request keeps using the raw choice.
  const activeOutletId = useActiveOutletId()

  const isAdmin = user?.role === 'admin'
  const perms = user?.permissions ?? []
  const canViewReports = isAdmin || perms.includes('view_reports')

  const canAcknowledgeOversell = isAdmin || perms.includes('manage_stock_count')

  // The tab lives in the path (#/laporan/refund); a bare #/laporan shows the report chooser (or the only report a user may open).
  const { tabs: routeTabs, tab: routedTab } = useScreenTabs<ReportTab>('reports', user)
  const tab: ReportTab = routedTab ?? 'export'
  useEffect(() => { if (user) lastReport = { userId: user.id, key: tab } }, [tab, user])
  const root = useRef<HTMLDivElement>(null)
  useFocusTitle(root)

  // Dari/Sampai, status and payment are URL query state. The server reads dateFrom/dateTo as business days (the day
  // in each outlet's own timezone, a shift's sales on its opening day); the default is the local calendar date.
  const [state, setState] = useListState(HUB_SCHEMA)
  // Once per mount: the default must not roll over at midnight under an open screen (it would remount the tabs).
  const [today] = useState(() => localDay())
  // Stok Minus can ignore the range (its "Ikuti rentang tanggal" switch); the date fields are then inert.
  const [oversellFollowsRange, setOversellFollowsRange] = useState(true)
  const datesInert = tab === 'oversell' && !oversellFollowsRange
  // Jam Ramai opens on the last 4 weeks when neither date is in the URL; every other tab on today.
  const fallback = hubDayFallbacks(tab, state.dari, state.sampai, today)
  const dateFrom = dayOf(state.dari, fallback.from)
  const dateTo = dayOf(state.sampai, fallback.to)
  const fStatus = enumOf<string>(state.status, EXPORT_STATUSES, '')
  const fPay = paymentOf(state.bayar)
  const [pbState, setPb] = useListState(PB_SCHEMA)
  const isRanged = tab === 'peak' || tab === 'compare'
  const aError = datesInert ? null : dateRangeError(dateFrom, dateTo) ?? (isRanged ? peakRangeError(dateFrom, dateTo) : null)
  // Periode B hangs off A, so it is only derived once A is valid; A's error is shown first, B's after.
  const rb = tab === 'compare' && !aError
    ? resolveRangeB(pbState.pb, pbState.pbDari, pbState.pbSampai, { from: dateFrom, to: dateTo })
    : { range: { from: pbState.pbDari, to: pbState.pbSampai }, error: null }
  const rangeError = aError ?? rb.error
  const pbMode: CompareModeB = COMPARE_B_ORDER.includes(pbState.pb as CompareModeB) ? (pbState.pb as CompareModeB) : 'bulan-lalu'

  // On the peak tab an edit writes both dates (the other one as currently shown), or the 4-week default, which only
  // exists while both are absent, would collapse the untouched side to today.
  const editDate = (side: 'dari' | 'sampai', value: string) => {
    if (!isRanged) return void setState({ [side]: dayToQuery(value), hal: 1 }, { replace: true })
    const r = peakDateEdit(side, value, dateFrom, dateTo)
    setState({ dari: dayToQuery(r.from), sampai: dayToQuery(r.to), hal: 1 }, { replace: true })
  }

  // B writes touch only B's keys and never share a handler with an A write (each setState rebuilds from the URL).
  const pickB = (next: CompareModeB) =>
    setPb(next === 'pilih' ? { pb: next, pbDari: rb.range.from, pbSampai: rb.range.to } : { pb: next, pbDari: '', pbSampai: '' }, { replace: true })
  const editB = (side: 'dari' | 'sampai', value: string) =>
    setPb({ pb: 'pilih', pbDari: side === 'dari' ? value : rb.range.from, pbSampai: side === 'sampai' ? value : rb.range.to }, { replace: true })

  // An outlet switch can leave a page number that does not exist in the new scope; the tabs that remount on the
  // outlet keep their race protection, this puts hal back to 1 (replace: Back must not return to the old page).
  useResetPageOnChange(outletId ?? null, pageOf(state.hal), () => setState({ hal: 1 }, { replace: true }))

  // "Pilih laporan" opens the chooser; Dari/Sampai ride along for the reports that share them.
  const openChooser = () => {
    markFocusTitle()
    void navigate(buildHash([REPORTS_BASE], carriedDays(getRouteLocation().query, tab, 'export')))
  }
  const title = routeTabs.find((t) => t.key === tab)?.label ?? 'Laporan'
  const bRange = reportRangeLabel(rb.range.from, rb.range.to)
  const aRange = reportRangeLabel(dateFrom, dateTo)
  let meta: string | undefined
  if (tab === 'oversell' && !oversellFollowsRange) meta = 'Semua tanggal'
  else if (tab !== 'orders' && !rangeError) meta = tab === 'compare' && bRange ? `${aRange} dibandingkan dengan ${bRange}` : aRange || undefined

  // Only the lightweight lookups live here; each tab fetches its own data while active.
  const ouq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const aq = usePolledQuery<AppSettings>(() => api.getAppSettings(), [], 60000)
  // Methods that exist in the chosen period (even ones removed from settings), ignoring the payment filter itself.
  const historicalPay = useHistoricalPaymentIds(
    { dateFrom, dateTo, status: fStatus, payment: '', q: '' }, outletId, tab === 'export' && canViewReports && !rangeError,
  )
  const payOptions = withCurrent(paymentFilterOptions(aq.data?.paymentMethods, [], historicalPay), fPay)
  const outlets = ouq.data ?? []
  // The outlet a scoped tab's data comes from, by name: a Manajer with no choice is scoped to their home outlet.
  const activeName = activeOutletName(activeOutletId, outlets)

  return (
    <div ref={root} className="p-6 space-y-5" data-report={tab}>
      <PageHeader
        title={title}
        meta={meta}
        actions={routeTabs.length > 1 ? <Button variant="secondary" icon={<ListChecks className="h-4 w-4" aria-hidden="true" />} onClick={openChooser}>Pilih laporan</Button> : undefined}
      />

      {tab === 'orders' && <OrdersPanel key={outletId ?? 'all'} />}

      {tab !== 'orders' && (
      <Card className="p-4 flex flex-wrap gap-3 items-end">
        {tab === 'peak' && (
          <Select
            label="Periode"
            value={peakPresetOf(dateFrom, dateTo, today)}
            onChange={(e) => {
              const next = e.target.value as PeakPreset
              if (next === 'pilih') return
              const r = peakPresetRange(next, today)
              setState({ dari: dayToQuery(r.from), sampai: dayToQuery(r.to), hal: 1 }, { replace: true })
            }}
            className="w-auto"
          >
            {PEAK_PRESET_ORDER.map((p) => <option key={p} value={p}>{PEAK_PRESET_LABEL[p]}</option>)}
          </Select>
        )}
        {tab === 'compare' && (
          <Select
            label="Periode A"
            value={comparePresetOf(dateFrom, dateTo, today)}
            onChange={(e) => {
              const next = e.target.value as ComparePresetA
              if (next === 'pilih') return
              const r = compareRangeA(next, today)
              setState({ dari: dayToQuery(r.from), sampai: dayToQuery(r.to), hal: 1 }, { replace: true })
            }}
            className="w-auto"
          >
            {COMPARE_A_ORDER.map((p) => <option key={p} value={p}>{COMPARE_A_LABEL[p]}</option>)}
          </Select>
        )}
        <Input
          type="date"
          label="Dari"
          disabled={datesInert}
          value={dateFrom}
          max={dateTo || undefined}
          onChange={(e) => editDate('dari', e.target.value)}
          className="w-auto"
        />
        <Input
          type="date"
          label="Sampai"
          disabled={datesInert}
          value={dateTo}
          min={dateFrom || undefined}
          onChange={(e) => editDate('sampai', e.target.value)}
          className="w-auto"
        />
        {tab === 'compare' && <PeriodBControls range={rb.range} mode={pbMode} onMode={pickB} onEdit={editB} disabled={aError !== null} />}
        {tab === 'export' && (
          <>
            <Select
              label="Status"
              value={fStatus}
              onChange={(e) => setState({ status: e.target.value, hal: 1 })}
              className="w-auto"
            >
              <option value="">Semua Status</option>
              <option value="completed">Selesai</option>
              <option value="partially_refunded">Sebagian refund</option>
              <option value="refunded">Refund</option>
            </Select>
            <Select
              label="Pembayaran"
              value={fPay}
              onChange={(e) => setState({ bayar: e.target.value, hal: 1 })}
              className="w-auto"
            >
              <option value="">Semua</option>
              {payOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </Select>
          </>
        )}
      </Card>
      )}

      {tab !== 'orders' && rangeError && <p role="alert" data-testid="range-error" className="text-sm text-danger">{rangeError}</p>}

      {tab === 'grants' && !rangeError && <PromoGrantsTab dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} />}

      {tab === 'codeReport' && !rangeError && <DiscountCodeReportTab dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} />}

      {tab === 'refund' && !rangeError && <RefundReportTab key={`${outletId}|${dateFrom}|${dateTo}`} dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} />}

      {tab === 'bundles' && !rangeError && <BundleReportTab key={`${outletId}|${dateFrom}|${dateTo}`} dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} />}

      {tab === 'voids' && !rangeError && <VoidReportTab key={`${outletId}|${dateFrom}|${dateTo}`} dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} />}

      {tab === 'sales' && !rangeError && (
        <SalesPerformanceTab
          key={`${outletId}|${dateFrom}|${dateTo}`}
          dateFrom={dateFrom}
          dateTo={dateTo}
          outletId={outletId ?? ''}
          onPickMonth={(from, to) => setState({ dari: dayToQuery(from), sampai: dayToQuery(to), hal: 1 }, { replace: true })}
        />
      )}

      {/* No remount key: Ukuran/Tampilan live in the tab and must survive a range or outlet change; its polled query refetches on those deps and clears the old data. */}
      {tab === 'peak' && !rangeError && (
        <PeakHoursTab
          dateFrom={dateFrom}
          dateTo={dateTo}
          outletId={outletId ?? ''}
          outletName={activeName}
        />
      )}

      {tab === 'compare' && !rangeError && (
        <PeriodCompareTab
          a={{ from: dateFrom, to: dateTo }}
          b={rb.range}
          outletId={outletId ?? ''}
          hasActiveOutlet={activeOutletId !== null}
          outletName={activeName}
        />
      )}

      {tab === 'oversell' && !rangeError && (
        <OversellTab onRangeActiveChange={setOversellFollowsRange} dateFrom={dateFrom} dateTo={dateTo} outletId={outletId ?? ''} canAcknowledge={canAcknowledgeOversell} />
      )}

      {tab === 'export' && !rangeError && (
        // Remount on a filter change (it also carries the outlet-switch race protection); hal goes back to 1 in the
        // same patch that changed the filter, so paging restarts at page 1.
        <ExportTab
          key={`${outletId}|${dateFrom}|${dateTo}|${fStatus}|${fPay}`}
          filters={{ dateFrom, dateTo, status: fStatus, payment: fPay, q: '' }}
          outletId={outletId}
          activeOutletId={activeOutletId}
          outlets={outlets}
          paymentMethods={aq.data?.paymentMethods}
        />
      )}

      {tab === 'shifts' && !rangeError && <ShiftsTab dateFrom={dateFrom} dateTo={dateTo} outletId={outletId} activeOutletId={activeOutletId} outlets={outlets} />}
    </div>
  )
}
