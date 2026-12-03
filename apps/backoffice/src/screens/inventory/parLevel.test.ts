import { describe, expect, it, vi } from 'vitest'
import { MAX_BELOW_PAR, levelsConflict, parChanged, parseParInput, saveLevel } from './parLevel'

describe('parseParInput', () => {
  it('reads empty as clearing the PAR', () => {
    expect(parseParInput('')).toEqual({ ok: true, value: null })
    expect(parseParInput('  ')).toEqual({ ok: true, value: null })
  })

  it('reads a whole number from zero up', () => {
    expect(parseParInput('0')).toEqual({ ok: true, value: 0 })
    expect(parseParInput('12')).toEqual({ ok: true, value: 12 })
    expect(parseParInput(' 7 ')).toEqual({ ok: true, value: 7 })
  })

  it('refuses a negative, fractional or non-numeric value', () => {
    for (const raw of ['-1', '1.5', 'abc', '1e', 'NaN']) expect(parseParInput(raw)).toEqual({ ok: false })
  })
})

describe('parChanged', () => {
  it('is false when the value is what is stored', () => {
    expect(parChanged(5, 5)).toBe(false)
    expect(parChanged(null, null)).toBe(false)
    expect(parChanged(null, undefined)).toBe(false)
  })

  it('is true for a real change, a clear and a first value', () => {
    expect(parChanged(6, 5)).toBe(true)
    expect(parChanged(null, 5)).toBe(true)
    expect(parChanged(0, null)).toBe(true)
    expect(parChanged(0, undefined)).toBe(true)
  })
})

describe('levelsConflict', () => {
  it('is true only when both are set and Maks is below PAR', () => {
    expect(levelsConflict(10, 5)).toBe(true)
    expect(levelsConflict(10, 10)).toBe(false)
    expect(levelsConflict(null, 5)).toBe(false)
    expect(levelsConflict(10, null)).toBe(false)
  })
})

// saveLevel is the blur handler's logic with the api, toast and error line injected (no DOM in this suite).
const setup = (row: { parLevel?: number | null; maxLevel?: number | null }, raw: string, badInput = false) => {
  const api = { setOutletPar: vi.fn(async (_id: string, _body: object) => {}), setOutletMax: vi.fn(async (_id: string, _body: object) => {}) }
  const setErr = vi.fn()
  const toast = vi.fn()
  const refetch = vi.fn(async () => {})
  const input = { value: raw, validity: { badInput } }
  const r = { productId: 'p1', productName: 'Melati', variantSize: '50 ml', stock: 4, ...row }
  const run = (kind: 'par' | 'max') => saveLevel(kind, r, input, { api, outletId: 'o1', setErr, toast, refetch })
  return { api, setErr, toast, refetch, input, run }
}

describe('saveLevel', () => {
  it('saves Maks through setOutletMax and never touches PAR', async () => {
    const t = setup({ parLevel: 10, maxLevel: null }, '50')
    await t.run('max')
    expect(t.api.setOutletMax).toHaveBeenCalledWith('o1', { productId: 'p1', variantSize: '50 ml', maxLevel: 50 })
    expect(t.api.setOutletPar).not.toHaveBeenCalled()
    expect(t.toast).toHaveBeenCalledWith('Maks Melati 50 ml disimpan: 50')
    expect(t.refetch).toHaveBeenCalled()
  })

  it('a PAR save body carries no maxLevel', async () => {
    const t = setup({ parLevel: null, maxLevel: 50 }, '20')
    await t.run('par')
    expect(t.api.setOutletPar).toHaveBeenCalledWith('o1', { productId: 'p1', variantSize: '50 ml', parLevel: 20 })
    expect(Object.keys(t.api.setOutletPar.mock.calls[0][1])).not.toContain('maxLevel')
    expect(t.api.setOutletMax).not.toHaveBeenCalled()
  })

  it('clearing Maks says dikosongkan', async () => {
    const t = setup({ maxLevel: 50 }, '')
    await t.run('max')
    expect(t.api.setOutletMax).toHaveBeenCalledWith('o1', { productId: 'p1', variantSize: '50 ml', maxLevel: null })
    expect(t.toast).toHaveBeenCalledWith('Maks Melati 50 ml dikosongkan')
  })

  it('refuses Maks below PAR on the client and sends nothing', async () => {
    const t = setup({ parLevel: 10, maxLevel: null }, '5')
    await t.run('max')
    expect(t.setErr).toHaveBeenLastCalledWith(MAX_BELOW_PAR)
    expect(t.api.setOutletMax).not.toHaveBeenCalled()
    expect(t.input.value).toBe('')
  })

  it('refuses a PAR above Maks the same way and restores the box', async () => {
    const t = setup({ parLevel: 40, maxLevel: 50 }, '60')
    await t.run('par')
    expect(t.setErr).toHaveBeenLastCalledWith(MAX_BELOW_PAR)
    expect(t.api.setOutletPar).not.toHaveBeenCalled()
    expect(t.input.value).toBe('40')
  })

  it('reports bad input with the Maks wording and does not send', async () => {
    const t = setup({ maxLevel: 7 }, '1.5')
    await t.run('max')
    expect(t.setErr).toHaveBeenLastCalledWith('Maks harus berupa bilangan bulat 0 atau lebih, atau dikosongkan.')
    expect(t.api.setOutletMax).not.toHaveBeenCalled()
    expect(t.input.value).toBe('7')
  })

  it('does not write when nothing changed', async () => {
    const t = setup({ maxLevel: 7 }, '7')
    await t.run('max')
    expect(t.api.setOutletMax).not.toHaveBeenCalled()
  })

  it('shows the server message on a refusal and restores the stored value', async () => {
    const t = setup({ maxLevel: 7 }, '9')
    t.api.setOutletMax.mockRejectedValueOnce(new Error(MAX_BELOW_PAR))
    await t.run('max')
    expect(t.setErr).toHaveBeenLastCalledWith(MAX_BELOW_PAR)
    expect(t.input.value).toBe('7')
  })
})
