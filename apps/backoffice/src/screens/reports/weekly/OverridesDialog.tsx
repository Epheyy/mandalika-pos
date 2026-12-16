import { useId, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { Modal } from '../../../ui/Modal'
import { addOverride, baseTarget, overrideDateLabel, parseTarget, type DraftRow } from './targetDraft'
import { formatBottles, monthLabel } from './weeklyView'
import { monthDates } from './weeklyAchievement'

interface Props {
  row: DraftRow | null
  month: string
  /** Every change goes straight into the draft; closing the dialog keeps it there. */
  onChange: (outletId: string, overrides: Record<string, number>) => void
  onClose: () => void
}

const SELECT = 'h-10 w-full rounded-xl border border-paper-2 bg-white px-3 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-brand-strong'

/** Pengecualian tanggal: a target for one exact date that replaces the normal one for that date only. */
export function OverridesDialog({ row, month, onChange, onClose }: Props) {
  if (!row) return null
  return <Body key={row.outletId} row={row} month={month} onChange={onChange} onClose={onClose} />
}

function Body({ row, month, onChange, onClose }: Props & { row: DraftRow }) {
  const dates = monthDates(month)
  const uid = useId()
  const [date, setDate] = useState(dates[0])
  const [text, setText] = useState('')
  // Selesai pressed with something typed that cannot be added: the dialog stays and the hint speaks up.
  const [refused, setRefused] = useState(false)
  const base = baseTarget(row, date)
  const value = parseTarget(text)
  const error = text.trim() !== '' && value === null ? 'Isi bilangan bulat 0 sampai 100.000.' : null
  const entries = Object.entries(row.overrides).sort(([a], [b]) => a.localeCompare(b))
  const add = (): boolean => {
    const r = addOverride(row, date, text)
    if (!r.ok) return false
    onChange(row.outletId, r.overrides)
    setText('')
    setRefused(false)
    return true
  }
  // Selesai takes what is typed along when it is valid; Esc and the close button may drop it.
  const done = () => {
    if (text.trim() === '' || add()) return onClose()
    setRefused(true)
  }
  const remove = (d: string) => onChange(row.outletId, Object.fromEntries(entries.filter(([k]) => k !== d)))
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      confirmDiscard={false}
      title={`Pengecualian tanggal: ${row.outletName}`}
      subtitle={monthLabel(month)}
      footer={<Button className="ml-auto" onClick={done}>Selesai</Button>}
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-700">Target satu tanggal menggantikan target harian untuk tanggal itu saja. Perubahan ini ada di draft dan baru tersimpan setelah Anda menekan Simpan di halaman Atur target.</p>
        <div className="grid grid-cols-[1fr_8rem_auto] items-end gap-3">
          <div>
            <label htmlFor={`${uid}-date`} className="mb-1.5 block text-[13px] font-bold text-ink-700">Tanggal</label>
            <select id={`${uid}-date`} className={SELECT} value={date} onChange={(e) => setDate(e.target.value)}>
              {dates.map((d) => <option key={d} value={d}>{overrideDateLabel(d)}{d in row.overrides ? ' · ada' : ''}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-val`} className="mb-1.5 block text-[13px] font-bold text-ink-700">Target</label>
            <input
              id={`${uid}-val`}
              inputMode="numeric"
              autoComplete="off"
              value={text}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${uid}-hint`}
              onChange={(e) => {
                setText(e.target.value)
                setRefused(false)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                add()
              }}
              className={`${SELECT} text-right tabular-nums`}
            />
          </div>
          <Button variant="secondary" disabled={value === null || base === null} onClick={add}>{date in row.overrides ? 'Ganti' : 'Tambah'}</Button>
        </div>
        <p id={`${uid}-hint`} role={refused ? 'alert' : undefined} className={error || refused ? 'text-xs text-danger' : 'text-xs text-ink-700'}>
          {error ?? (base === null ? 'Isi keempat target harian dulu.' : `Target biasa hari itu: ${formatBottles(base)} botol.`)}
        </p>
        {entries.length > 0 ? (
          <ul aria-label="Pengecualian yang sudah ada" className="divide-y divide-paper-2 rounded-xl border border-paper-2">
            {entries.map(([d, v]) => (
              <li key={d} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="font-bold text-ink-900">{overrideDateLabel(d)}</span>
                <span className="ml-auto tabular-nums">{formatBottles(v)} botol</span>
                <IconButton label={`Hapus pengecualian ${overrideDateLabel(d)}`} onClick={() => remove(d)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-700">Belum ada pengecualian.</p>
        )}
      </div>
    </Modal>
  )
}
