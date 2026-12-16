import { useState, type ReactNode } from 'react'
import { api } from '../../../api'
import { usePolledQuery } from '../../../hooks/usePolledQuery'
import { localDay } from '../../../lib/businessDay'
import { useListState } from '../../../lib/router/useListState'
import { Button } from '../../../ui/Button'
import { PageHeader } from '../../../ui/PageHeader'
import { WeeklyAchievementView, type WeeklyViewState } from './WeeklyAchievementView'
import { WEEKLY_SCHEMA, basisOf, columnsOf, groupOf, monthOf, scopeLine, screenOf, weekOf, type WeeklyScreen } from './weeklyView'

// The report follows the data of each outlet's own today; a minute is plenty for bottle counts.
const POLL_MS = 60_000

export interface WeeklyAchievementPageProps {
  /** The request's outlet choice from the header (null = none); a change refetches at once. */
  outletId: string | null
  /** The active outlet's name; null = all outlets. */
  outletName: string | null
  /** A manager covering several (not all) outlets sees them all: how many, else null. */
  coverageCount?: number | null
  /** Admin or a manager covering all outlets: sees the edit actions and the strip links. */
  canEdit: boolean
  /** The "Pilih laporan" button, or nothing when the user has a single report. */
  chooserButton?: ReactNode
}

const SCREEN_TITLE: Record<WeeklyScreen, string> = { target: 'Atur target', ukuran: 'Ukuran botol' }

/** Stand-in until the target and size screens land: the title and the way back. */
function ScreenPlaceholder({ screen, onBack }: { screen: WeeklyScreen; onBack: () => void }) {
  return (
    <div className="space-y-5">
      <PageHeader title={SCREEN_TITLE[screen]} actions={<Button variant="secondary" onClick={onBack}>Kembali ke laporan</Button>} />
      <p className="text-sm text-ink-700">Layar ini belum tersedia.</p>
    </div>
  )
}

/**
 * Laporan > Pencapaian Mingguan: reads the month's per-outlet daily bottle counts and targets once, then every
 * filter (week, day group, basis, columns) is computed in the browser, so changing one never refetches.
 */
export function WeeklyAchievementPage({ outletId, outletName, coverageCount = null, canEdit, chooserButton }: WeeklyAchievementPageProps) {
  const [url, setUrl] = useListState(WEEKLY_SCHEMA)
  // Once per mount: the default month must not roll over at midnight under an open screen.
  const [thisMonth] = useState(() => localDay().slice(0, 7))
  const month = monthOf(url.bulan, thisMonth)
  const state: WeeklyViewState = {
    month,
    week: weekOf(url.minggu, month),
    group: groupOf(url.hari),
    basis: basisOf(url.target),
    columns: columnsOf(url.kolom),
  }
  // Only the month and the header outlet change the request; the data clears at once on either.
  const rq = usePolledQuery(() => api.getWeeklyAchievement(month), [month, outletId], POLL_MS)

  const change = (patch: Partial<WeeklyViewState>) =>
    setUrl(
      {
        ...(patch.month !== undefined && { bulan: patch.month === thisMonth ? '' : patch.month, minggu: 'all' }),
        ...(patch.week !== undefined && { minggu: patch.week }),
        ...(patch.group !== undefined && { hari: patch.group }),
        ...(patch.basis !== undefined && { target: patch.basis }),
        ...(patch.columns !== undefined && { kolom: patch.columns }),
      },
      { replace: true },
    )

  const screen = canEdit ? screenOf(url.layar) : null
  if (screen) return <ScreenPlaceholder screen={screen} onBack={() => setUrl({ layar: '' })} />
  return (
    <WeeklyAchievementView
      report={rq.data}
      loading={rq.loading}
      error={rq.error}
      state={state}
      thisMonth={thisMonth}
      scope={scopeLine({ activeName: outletName, coverageCount })}
      outletName={outletName}
      canEdit={canEdit}
      chooserButton={chooserButton}
      onChange={change}
      onOpenScreen={(s) => setUrl({ layar: s })}
      onRetry={() => void rq.refetch()}
    />
  )
}
