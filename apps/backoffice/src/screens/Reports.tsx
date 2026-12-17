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
import { ReportDateFilters } from './reports/ReportDateFilters'
import { orderStatusLabel } from '../lib/orderStatus'
import { ExportTab } from './reports/ExportTab'
import { ShiftsTab } from './reports/ShiftsTab'
import { PromoGrantsTab } from './reports/PromoGrantsTab'
import { DiscountCodeReportTab } from './reports/DiscountCodeReportTab'
import { RefundReportTab } from './reports/RefundReportTab'
import { BundleReportTab } from './reports/BundleReportTab'
import { VoidReportTab } from './reports/VoidReportTab'
import { SalesPerformanceTab } from './reports/SalesPerformanceTab'
import { PeakHoursTab } from './reports/PeakHoursTab'
import { PEAK_PRESET_LABEL, PEAK_PRESET_ORDER, hubDayFallbacks, peakPresetOf, peakPresetRange, peakRangeError, type PeakPreset } from './reports/peakHours'
import { PeriodCompareTab } from './reports/PeriodCompareTab'
import { CompareFilters } from './reports/CompareFilters'
import { resolveRangeB } from './reports/periodCompare'
import { OversellTab } from './reports/OversellTab'
import { WeeklyAchievementPage } from './reports/weekly/WeeklyAchievementPage'
import { coverageCountOf } from './reports/weekly/weeklyView'
import { useOversellOpenCount } from './reports/useOversellOpenCount'
import { useHistoricalPaymentIds } from './reports/useHistoricalPaymentIds'
import { PAGE_ONLY_SCHEMA, carriedDays, dateRangeError, dayOf, dayToQuery, enumOf, pageOf, paymentOf, withCurrent } from './reports/reportFilters'
import { Select } from '../ui/Field'
import { PageHeader } from '../ui/PageHeader'
import { Button } from '../ui/Button'
import { buildHash } from '../lib/router/hash'
import { getRouteLocation, navigate } from '../lib/router/navigate'
import { routeById } from '../lib/router/routes'
import { useRoute } from '../lib/router/useRoute'
import { ReportChooser } from './reports/ReportChooser'
import { markFocusTitle, useFocusTitle } from './reports/focusTitle'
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
  pb: string
  pbDari: string
  pbSampai: string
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
  // Both periods are applied together from the mobile filter dialog.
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
  // Jam Ramai opens on the last 4 weeks when neither date is in the URL; Bandingkan Periode on the current month to date.
  const fallback = hubDayFallbacks(tab, state.dari, state.sampai, today)
  const dateFrom = dayOf(state.dari, fallback.from)
  const dateTo = dayOf(state.sampai, fallback.to)
  const fStatus = enumOf<string>(state.status, EXPORT_STATUSES, '')
  const fPay = paymentOf(state.bayar)
  const validatePeriod = (from: string, to: string) => dateRangeError(from, to) ?? peakRangeError(from, to)
  const aError = tab === 'peak' || tab === 'compare' ? validatePeriod(dateFrom, dateTo) : dateRangeError(dateFrom, dateTo)
  // Periode B hangs off A, so it is only derived once A is valid; A's error is shown first, B's after.
  const rb = tab === 'compare' && !aError
    ? resolveRangeB(state.pb, state.pbDari, state.pbSampai, { from: dateFrom, to: dateTo })
    : { range: { from: state.pbDari, to: state.pbSampai }, error: null }
  const rangeError = aError ?? rb.error
  // An outlet switch can leave a page number that does not exist in the new scope; the tabs that remount on the
  // outlet keep their race protection, this puts hal back to 1 (replace: Back must not return to the old page).
  useResetPageOnChange(outletId ?? null, pageOf(state.hal), () => setState({ hal: 1 }, { replace: true }))

  // "Pilih laporan" opens the chooser; Dari/Sampai ride along for the reports that share them.
  const openChooser = () => {
    markFocusTitle()
    void navigate(buildHash([REPORTS_BASE], carriedDays(getRouteLocation().query, tab, 'export')))
  }
  const title = routeTabs.find((t) => t.key === tab)?.label ?? 'Laporan'
  const peakDefault = peakPresetRange('4-minggu', today)
  // Only the lightweight lookups live here; each tab fetches its own data while active.
  const ouq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const aq = usePolledQuery<AppSettings>(() => api.getAppSettings(), [], 60000)
  // Methods that exist in the chosen period (even ones removed from settings), ignoring the payment filter itself.
  const historicalPay = useHistoricalPaymentIds(
    { dateFrom, dateTo, status: fStatus, payment: '', q: '' }, outletId, tab === 'export' && canViewReports && !rangeError,
  )
  const payOptions = withCurrent(paymentFilterOptions(aq.data?.paymentMethods, [], historicalPay), fPay)
  const payLabel = payOptions.find(o => o.id === fPay)?.label ?? fPay
  const outlets = ouq.data ?? []
  // The outlet a scoped tab's data comes from, by name: a Manajer with no choice is scoped to their home outlet.
  const activeName = activeOutletName(activeOutletId, outlets)

  return (
    <div ref={root} className="bo-worklist p-4 space-y-5" data-report={tab}>
      <PageHeader
        title={title}
        actions={routeTabs.length > 1 ? <Button variant="secondary" icon={<ListChecks className="h-4 w-4" aria-hidden="true" />} onClick={openChooser}>Pilih laporan</Button> : undefined}
      />

      {tab === 'orders' && <OrdersPanel key={outletId ?? 'all'} outlets={outlets} payMethods={aq.data?.paymentMethods} />}

      {tab === 'peak' && (
        <ReportDateFilters title="Filter jam ramai" value={{ dateFrom, dateTo }}
          reset={{ dateFrom: peakDefault.from, dateTo: peakDefault.to }} summary={[]}
          fieldsFirst validateRange={validatePeriod}
          onChange={v => {
            const reset = v.dateFrom === peakDefault.from && v.dateTo === peakDefault.to
            setState({ dari: reset ? '' : dayToQuery(v.dateFrom), sampai: reset ? '' : dayToQuery(v.dateTo), hal: 1 }, { replace: true })
          }}
          fields={(v, set) => (
            <Select label="Periode" value={peakPresetOf(v.dateFrom, v.dateTo, today)}
              onChange={e => {
                const next = e.target.value as PeakPreset
                if (next === 'pilih') {
                  e.currentTarget.closest('.report-fields')?.querySelector<HTMLInputElement>('input[type=date]')?.focus()
                  return
                }
                const r = peakPresetRange(next, today)
                set({ dateFrom: r.from, dateTo: r.to })
              }}>
              {PEAK_PRESET_ORDER.map(p => <option key={p} value={p}>{PEAK_PRESET_LABEL[p]}</option>)}
            </Select>
          )}
        />
      )}

      {tab === 'compare' && (
        <CompareFilters today={today} value={{ dateFrom, dateTo, pb: state.pb, pbDari: state.pbDari, pbSampai: state.pbSampai }}
          onChange={({ dateFrom, dateTo, ...b }) => {
            const reset = dateFrom === today.slice(0, 7) + '-01' && dateTo === today
            setState({ dari: reset ? '' : dayToQuery(dateFrom), sampai: reset ? '' : dayToQuery(dateTo), ...b, hal: 1 }, { replace: true })
          }} />
      )}

      {tab === 'export' && (
        <ReportDateFilters title="Filter unduhan"
          value={{ dateFrom, dateTo, status: fStatus, payment: fPay }}
          reset={{ dateFrom: today, dateTo: today, status: '', payment: '' }}
          summary={[fStatus && orderStatusLabel(fStatus), payLabel]}
          onChange={v => setState({
            dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
            sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
            status: v.status, bayar: v.payment, hal: 1,
          }, { replace: v.status === fStatus && v.payment === fPay })}
          fields={(v, set) => <>
            <Select label="Status" value={v.status} onChange={e => set({ ...v, status: e.target.value })}>
              <option value="">Semua status</option>
              {EXPORT_STATUSES.map(st => <option key={st} value={st}>{orderStatusLabel(st)}</option>)}
            </Select>
            <Select label="Pembayaran" value={v.payment} onChange={e => set({ ...v, payment: e.target.value })}>
              <option value="">Semua metode</option>
              {payOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </Select>
          </>}
          extra={() => <p data-filter-scope="" className="text-[13px] text-ink-700 max-lg:mt-4">
            {activeName ?? 'Semua outlet'} · Hari bisnis tiap outlet
          </p>}
        />
      )}

      {tab === 'export' && rangeError && <p role="alert" data-testid="range-error" className="text-sm text-danger">{rangeError}</p>}

      {tab === 'grants' && (
        <PromoGrantsTab dateFrom={dateFrom} dateTo={dateTo} today={today} outletId={outletId ?? ''}
          scope={activeName ?? 'Semua outlet'} canViewOrders={routeTabs.some(t => t.key === 'orders')} />
      )}

      {tab === 'codeReport' && (
        <DiscountCodeReportTab dateFrom={dateFrom} dateTo={dateTo} today={today} outletId={outletId ?? ''}
          scope={activeName ?? 'Semua outlet'} canManageCodes={isAdmin || perms.includes('manage_promotions')} />
      )}

      {tab === 'refund' && (
        <RefundReportTab dateFrom={dateFrom} dateTo={dateTo} today={today}
          outletId={outletId ?? ''} methods={aq.data?.paymentMethods} />
      )}

      {tab === 'bundles' && (
        <BundleReportTab key={outletId} dateFrom={dateFrom} dateTo={dateTo} today={today}
          outletId={outletId ?? ''} scope={activeName ?? 'Semua outlet'} />
      )}

      {tab === 'voids' && (
        <VoidReportTab dateFrom={dateFrom} dateTo={dateTo} today={today}
          outletId={outletId ?? ''} methods={aq.data?.paymentMethods} />
      )}

      {tab === 'sales' && (
        <SalesPerformanceTab dateFrom={dateFrom} dateTo={dateTo} today={today} outletId={outletId ?? ''}
          scope={activeName ?? 'Semua outlet'} canViewOrders={routeTabs.some(t => t.key === 'orders')} />
      )}

      {/* No remount key: Ukuran/Tampilan live in the tab and must survive a range or outlet change; its polled query refetches on those deps and clears the old data. */}
      {tab === 'peak' && (
        <PeakHoursTab
          rangeError={rangeError}
          dateFrom={dateFrom}
          dateTo={dateTo}
          outletId={outletId ?? ''}
          outletName={activeName}
        />
      )}

      {tab === 'compare' && (
        <PeriodCompareTab
          rangeError={rangeError}
          a={{ from: dateFrom, to: dateTo }}
          b={rb.range}
          outletId={outletId ?? ''}
          hasActiveOutlet={activeOutletId !== null}
          outletName={activeName}
        />
      )}

      {tab === 'oversell' && (
        <OversellTab key={outletId} dateFrom={dateFrom} dateTo={dateTo} today={today}
          scope={activeName ?? 'Semua outlet'} canAcknowledge={canAcknowledgeOversell} />
      )}

      {tab === 'export' && !rangeError && (
        // Remount on a filter change (it also carries the outlet-switch race protection); hal goes back to 1 in the
        // same patch that changed the filter, so paging restarts at page 1.
        <ExportTab
          key={JSON.stringify([user?.id, outletId, activeOutletId, dateFrom, dateTo, fStatus, fPay])}
          filters={{ dateFrom, dateTo, status: fStatus, payment: fPay, q: '' }}
          outletId={outletId}
          activeOutletId={activeOutletId}
          outlets={outlets}
          paymentMethods={aq.data?.paymentMethods}
        />
      )}

      {tab === 'shifts' && (
        <ShiftsTab dateFrom={dateFrom} dateTo={dateTo} today={today} outletId={outletId}
          activeOutletId={activeOutletId} outlets={outlets} methods={aq.data?.paymentMethods}
          canViewOrders={routeTabs.some(t => t.key === 'orders')} />
      )}
    </div>
  )
}
