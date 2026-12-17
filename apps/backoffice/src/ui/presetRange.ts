import { localDay } from '../lib/businessDay'

export type DatePreset = 'hari-ini' | '7-hari' | '30-hari' | 'bulan-ini'

/** Local-day bounds (YYYY-MM-DD) of a preset, relative to `now`. */
export function presetRange(preset: DatePreset, now: Date = new Date()): { from: string; to: string } {
  const to = localDay(now)
  if (preset === 'hari-ini') return { from: to, to }
  if (preset === 'bulan-ini') return { from: localDay(new Date(now.getFullYear(), now.getMonth(), 1)), to }
  const back = preset === '7-hari' ? 6 : 29
  return { from: localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back)), to }
}
