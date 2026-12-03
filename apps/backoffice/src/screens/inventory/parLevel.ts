export type ParInput = { ok: true; value: number | null } | { ok: false }

/** What a PAR box holds, as a stored value: empty clears it (null), otherwise a whole number from 0 up. */
export function parseParInput(raw: string): ParInput {
  const text = raw.trim()
  if (text === '') return { ok: true, value: null }
  const n = Number(text)
  if (!Number.isInteger(n) || n < 0) return { ok: false }
  return { ok: true, value: n }
}

/** A blur that left the PAR as it was must not write: a stock-setting write with nothing to say is noise. */
export function parChanged(next: number | null, current: number | null | undefined): boolean {
  return next !== (current ?? null)
}

/** Shown for a Maks under the PAR, and for a PAR over the Maks. The server says the same words on a refusal. */
export const MAX_BELOW_PAR = 'Maks harus sama atau lebih dari PAR.'

/** True only when both levels are set and the Maks sits below the PAR. */
export function levelsConflict(par: number | null, max: number | null): boolean {
  return par !== null && max !== null && max < par
}

export type LevelKind = 'par' | 'max'

interface LevelRow {
  productId: string
  productName: string
  variantSize: string
  parLevel?: number | null
  maxLevel?: number | null
}

interface LevelInput {
  value: string
  validity: { badInput: boolean }
}

interface LevelDeps {
  api: {
    setOutletPar: (outletId: string, body: { productId: string; variantSize: string; parLevel: number | null }) => Promise<void>
    setOutletMax: (outletId: string, body: { productId: string; variantSize: string; maxLevel: number | null }) => Promise<void>
  }
  outletId: string
  setErr: (message: string | null) => void
  toast: (message: string) => void
  refetch: () => Promise<unknown>
}

const LABEL: Record<LevelKind, string> = { par: 'PAR', max: 'Maks' }

/**
 * Blur handler for a PAR or Maks box. Saves only a different, valid value that does not put Maks under PAR;
 * anything else puts the stored value back so the box never shows something that was not saved. A PAR save never
 * sends the Maks and the other way round.
 */
export async function saveLevel(kind: LevelKind, r: LevelRow, input: LevelInput, deps: LevelDeps): Promise<void> {
  const label = LABEL[kind]
  const stored = (kind === 'par' ? r.parLevel : r.maxLevel) ?? null
  const restore = () => {
    input.value = stored === null ? '' : String(stored)
  }
  // A number box holding text like "-" or "5e" reports an empty value: that is bad input, not a cleared level.
  const parsed = input.validity.badInput ? ({ ok: false } as const) : parseParInput(input.value)
  if (!parsed.ok) {
    deps.setErr(`${label} harus berupa bilangan bulat 0 atau lebih, atau dikosongkan.`)
    restore()
    return
  }
  deps.setErr(null)
  if (!parChanged(parsed.value, stored)) return
  const conflict = kind === 'par' ? levelsConflict(parsed.value, r.maxLevel ?? null) : levelsConflict(r.parLevel ?? null, parsed.value)
  if (conflict) {
    deps.setErr(MAX_BELOW_PAR)
    restore()
    return
  }
  const what = `${label} ${r.productName} ${r.variantSize}`
  try {
    if (kind === 'par') await deps.api.setOutletPar(deps.outletId, { productId: r.productId, variantSize: r.variantSize, parLevel: parsed.value })
    else await deps.api.setOutletMax(deps.outletId, { productId: r.productId, variantSize: r.variantSize, maxLevel: parsed.value })
    deps.toast(parsed.value === null ? `${what} dikosongkan` : `${what} disimpan: ${parsed.value}`)
    await deps.refetch()
  } catch (err) {
    deps.setErr(err instanceof Error ? err.message : `Gagal menyimpan ${label}.`)
    restore()
  }
}
