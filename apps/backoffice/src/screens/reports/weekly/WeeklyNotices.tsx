import { MessageStrip } from '../../../ui/MessageStrip'
import type { Matrix } from './weeklyAchievement'

const linkClass = 'font-bold underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong rounded'
const MAX_SIZES = 8

/** Sizes with no bottle setting yet; their sales are not counted until someone chooses. */
export function UnclassifiedStrip({ sizes, canEdit, onOpen }: { sizes: readonly string[]; canEdit: boolean; onOpen: () => void }) {
  if (sizes.length === 0) return null
  const shown = sizes.slice(0, MAX_SIZES).join(', ')
  const more = sizes.length > MAX_SIZES ? ` dan ${sizes.length - MAX_SIZES} lainnya` : ''
  return (
    <MessageStrip tone="warning">
      {sizes.length} ukuran baru belum diatur: {shown}{more}. Penjualannya belum dihitung.
      {canEdit && <> <button type="button" className={linkClass} onClick={onOpen}>Atur ukuran botol</button></>}
    </MessageStrip>
  )
}

/** Outlets shown in the table without a target: the total percentage cannot be given until they have one. */
export function NoTargetStrip({ matrix, canEdit, onOpen }: { matrix: Matrix; canEdit: boolean; onOpen: () => void }) {
  const names = matrix.rows.filter((r) => r.total.unset > 0).map((r) => r.outletName)
  if (names.length === 0) return null
  return (
    <MessageStrip tone="warning">
      {names.length} outlet belum diatur targetnya: {names.join(', ')}. Persentase total belum bisa dihitung.
      {canEdit && <> <button type="button" className={linkClass} onClick={onOpen}>Atur target</button></>}
    </MessageStrip>
  )
}

/** The notes under the table: how to read it, and the outlets that are not on the POS yet. */
export function WeeklyFootnotes({ matrix }: { matrix: Matrix }) {
  const notOnPos = matrix.notOnPos
  return (
    <div className="space-y-1 border-t border-paper-2 px-4 py-3 text-xs text-ink-700">
      <p>Tanda centang = target tercapai · — = belum ada hari yang dihitung atau target belum diatur. Persentase total = jumlah aktual ÷ jumlah target.</p>
      <p>Hari ini dihitung setelah outlet menutup shift. Refund mengurangi botol pada hari refund.</p>
      {notOnPos.length > 0 && (
        <details>
          <summary className="min-h-6 cursor-pointer leading-6">
            <strong className="text-ink-900">{notOnPos.length} outlet belum di POS</strong>, tidak masuk total. <span className="font-bold text-brand-strong underline">Lihat daftar</span>
          </summary>
          <ul className="mt-1 list-disc pl-5">
            {notOnPos.map((o) => <li key={o.outletId}>{o.outletName}</li>)}
          </ul>
        </details>
      )}
    </div>
  )
}
