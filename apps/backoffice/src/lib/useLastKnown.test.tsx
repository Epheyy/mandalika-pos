import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { nextKept, useLastKnown } from './useLastKnown'

describe('nextKept', () => {
  const s1 = { total: 5 }
  const s2 = { total: 9 }
  it('keeps the last defined value while the new answer is pending', () => {
    const a = nextKept({ key: 'k', value: undefined }, 'k', 5, s1)
    expect(a.value).toBe(5)
    expect(nextKept(a, 'k', undefined, undefined)).toBe(a)
  })
  it('takes a newer defined value, including 0', () => {
    expect(nextKept({ key: 'k', value: 5 }, 'k', 0, s2).value).toBe(0)
  })
  it('drops the value when the reset key changes', () => {
    expect(nextKept({ key: 'a', value: 5 }, 'b', undefined, undefined).value).toBeUndefined()
  })
  it('refuses the old answer on the render where the key changes', () => {
    const blocked = nextKept({ key: 'a', value: 5 }, 'b', 5, s1)
    expect(blocked.value).toBeUndefined()
    expect(nextKept(blocked, 'b', 5, s1)).toBe(blocked)
  })
  it('accepts the new key answer once a new response object arrives', () => {
    const blocked = nextKept({ key: 'a', value: 5 }, 'b', 5, s1)
    expect(nextKept(blocked, 'b', 9, s2).value).toBe(9)
  })
  it('accepts a new object after the source went undefined', () => {
    const blocked = nextKept({ key: 'a', value: 5 }, 'b', 5, s1)
    const cleared = nextKept(blocked, 'b', undefined, undefined)
    expect(nextKept(cleared, 'b', 9, s2).value).toBe(9)
  })
  it('keeps the last value across paging (same key, new source pending)', () => {
    const a = nextKept({ key: 'k', value: undefined }, 'k', 5, s1)
    expect(nextKept(a, 'k', undefined, undefined).value).toBe(5)
  })
  it('stays undefined before the first answer', () => {
    expect(nextKept({ key: 'k', value: undefined }, 'k', undefined, undefined).value).toBeUndefined()
  })
})

describe('useLastKnown', () => {
  const Probe = ({ v }: { v: number | undefined }) => <span>{String(useLastKnown(v, 'k', v))}</span>
  it('returns the value it is given', () => {
    expect(renderToStaticMarkup(<Probe v={7} />)).toContain('7')
    expect(renderToStaticMarkup(<Probe v={undefined} />)).toContain('undefined')
  })
})
