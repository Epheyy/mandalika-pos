import type { ReceiptPageSettings, ReceiptPageText } from '@mandalika/api'

/** Plain-text fields of the page with their limits (the server enforces the same numbers). */
export type TextKey =
  | 'receiptTitle' | 'greeting' | 'promptSales' | 'promptNoSales' | 'starsLegend' | 'praiseHeading'
  | 'problemHeading' | 'commentLabel' | 'optionalHint' | 'submitLabel' | 'thanksText' | 'footerText'
export type SwitchKey =
  | 'showGreeting' | 'showSalesRow' | 'showPayment' | 'showTags' | 'showComment' | 'showOptionalHint' | 'showFooter'

export interface FieldSpec {
  key: TextKey
  label: string
  max: number
  /** Switch that hides this text on the page (the input is dimmed and may then stay empty). */
  switchKey?: SwitchKey
  /** Dims the input while this switch is off, without a switch of its own. */
  dimBy?: SwitchKey
  /** Placeholders the server accepts in this field. */
  chips?: string[]
  /** Shown under the field. */
  note?: string
}
export interface SwitchRowSpec { key: SwitchKey; label: string }

export type RowSpec = { field: FieldSpec } | { toggle: SwitchRowSpec }
export interface GroupSpec {
  title: string
  /** Rows in page order: a text field or a switch-only row. */
  rows: RowSpec[]
}

export const OPTIONAL_HINT_OFF_NOTE = 'Mati: "(boleh dikosongkan)" tidak tampil di judul tag dan komentar.'
export const TAG_LABEL_NOTE =
  'Mengubah label hanya mengganti kata; arti tag tetap sama dan laporan Performa Sales ikut label baru.'
export const PREVIEW_UPDATING = 'Memperbarui…'
export const PREVIEW_PAUSED = 'Pratinjau dijeda sebentar, lanjut sebentar lagi.'

export const STRUK_GROUP: GroupSpec = {
  title: 'Struk',
  rows: [
    { field: { key: 'receiptTitle', label: 'Judul struk', max: 40 } },
    { field: { key: 'greeting', label: 'Sapaan', max: 60, switchKey: 'showGreeting', chips: ['{pelanggan}'] } },
    { toggle: { key: 'showSalesRow', label: 'Baris Sales' } },
    { toggle: { key: 'showPayment', label: 'Baris Pembayaran' } },
  ],
}
export const PENILAIAN_GROUP: GroupSpec = {
  title: 'Penilaian',
  rows: [
    { field: { key: 'promptSales', label: 'Pertanyaan', max: 80, chips: ['{sales}'] } },
    { field: { key: 'promptNoSales', label: 'Tanpa sales', max: 80 } },
    { field: { key: 'starsLegend', label: 'Judul bintang', max: 40 } },
    { field: { key: 'praiseHeading', label: 'Tag 4-5 bintang', max: 60, switchKey: 'showTags' } },
    { field: { key: 'problemHeading', label: 'Tag 1-3 bintang', max: 60, dimBy: 'showTags' } },
    { field: { key: 'commentLabel', label: 'Komentar', max: 40, switchKey: 'showComment' } },
    { field: { key: 'optionalHint', label: 'Petunjuk opsional', max: 40, switchKey: 'showOptionalHint', note: OPTIONAL_HINT_OFF_NOTE } },
    { field: { key: 'submitLabel', label: 'Tombol kirim', max: 30 } },
    { field: { key: 'thanksText', label: 'Terima kasih', max: 80 } },
  ],
}
export const FOOTER_GROUP: GroupSpec = {
  title: 'Kaki',
  rows: [{ field: { key: 'footerText', label: 'Teks kaki', max: 120, switchKey: 'showFooter' } }],
}
const TEXT_GROUPS: readonly GroupSpec[] = [STRUK_GROUP, PENILAIAN_GROUP, FOOTER_GROUP]

export const TAG_LABEL_MAX = 30
export const PRAISE_TAG_CODES = ['ramah', 'membantu', 'paham_produk', 'cepat'] as const
export const PROBLEM_TAG_CODES = ['kurang_ramah', 'kurang_membantu', 'kurang_paham_produk', 'lama_menunggu', 'produk_tidak_sesuai'] as const
export const PREVIEW_DEBOUNCE_MS = 700 // keeps normal typing under the server's 60 previews/min

/** Characters the way the server counts them (runes). */
export const runeCount = (s: string): number => [...s].length

/** "13/40" plus whether it is over the limit. */
export function counter(value: string, max: number): { text: string; over: boolean } {
  const n = runeCount(value)
  return { text: `${n}/${max}`, over: n > max }
}

export function setText(t: ReceiptPageText, key: TextKey, v: string): ReceiptPageText {
  return { ...t, [key]: v }
}
export function setSwitch(t: ReceiptPageText, key: SwitchKey, v: boolean): ReceiptPageText {
  return { ...t, [key]: v }
}
export function setTagLabel(t: ReceiptPageText, code: string, v: string): ReceiptPageText {
  return { ...t, tagLabels: { ...t.tagLabels, [code]: v } }
}

/** "Kembalikan default": a fresh copy of the defaults (saved only with Simpan). */
export function applyDefaults(defaults: ReceiptPageText): ReceiptPageText {
  return { ...defaults, tagLabels: { ...defaults.tagLabels } }
}

/** Draft differs from the saved text (any field, switch or tag label). */
export function isDirty(draft: ReceiptPageText, saved: ReceiptPageText): boolean {
  const a = draft as unknown as Record<string, unknown>
  const b = saved as unknown as Record<string, unknown>
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k !== 'tagLabels' && a[k] !== b[k]) return true
  }
  const codes = new Set([...Object.keys(draft.tagLabels ?? {}), ...Object.keys(saved.tagLabels ?? {})])
  for (const c of codes) if (draft.tagLabels?.[c] !== saved.tagLabels?.[c]) return true
  return false
}

/** Some text is past its limit (Simpan stays off; the server would answer 400). */
export function hasOverLimit(t: ReceiptPageText): boolean {
  for (const g of TEXT_GROUPS) {
    for (const r of g.rows) {
      if ('field' in r && runeCount(t[r.field.key]) > r.field.max) return true
    }
  }
  return Object.values(t.tagLabels ?? {}).some((v) => runeCount(v) > TAG_LABEL_MAX)
}

export const canSave = (draft: ReceiptPageText, saved: ReceiptPageText): boolean =>
  isDirty(draft, saved) && !hasOverLimit(draft)

export interface Notice { text: string; reload: boolean }
export const STALE_FALLBACK = 'Pengaturan diubah orang lain. Muat ulang.'

/** A failed save or preview as the card shows it: 409 offers "Muat ulang" (stale copy when the body is empty), anything else shows the server message. */
export function errorNotice(e: unknown, fallback: string): Notice {
  const status = typeof e === 'object' && e !== null && 'status' in e ? (e as { status: unknown }).status : undefined
  const message = e instanceof Error ? e.message : ''
  if (status === 409) return { text: message || STALE_FALLBACK, reload: true }
  return { text: message || fallback, reload: false }
}

export type SaveOutcome = { kind: 'ok'; settings: ReceiptPageSettings } | { kind: 'error'; notice: Notice }

/** Saves the draft against the version that was loaded; success carries the fresh settings (new version, clean draft). */
export async function saveReceiptPage(
  update: (text: ReceiptPageText, version: number) => Promise<unknown>,
  draft: ReceiptPageText,
  loadedVersion: number,
): Promise<SaveOutcome> {
  try {
    const settings = parseSettings(await update(draft, loadedVersion))
    if (settings === null) return { kind: 'error', notice: { text: 'Format respons tidak valid.', reload: false } }
    return { kind: 'ok', settings }
  } catch (e: unknown) {
    return { kind: 'error', notice: errorNotice(e, 'Gagal menyimpan.') }
  }
}

/** The placeholder chips a field shows: its own tokens, limited to what the server says it accepts. */
export const chipsFor = (spec: FieldSpec, accepted: readonly string[]): string[] =>
  (spec.chips ?? []).filter((c) => accepted.includes(c))

/** The response must carry text, defaults and a numeric version; anything else is refused. */
export function parseSettings(raw: unknown): ReceiptPageSettings | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<ReceiptPageSettings>
  if (!r.text || !r.defaults || typeof r.version !== 'number') return null
  return { text: r.text, defaults: r.defaults, version: r.version, isDefault: !!r.isDefault, placeholders: r.placeholders ?? [] }
}
