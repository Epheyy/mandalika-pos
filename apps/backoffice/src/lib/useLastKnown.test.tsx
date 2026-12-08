import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { nextKept, useLastKnown } from './useLastKnown'

describe('nextKept', () => {
  it('keeps the last defined value while the new answer is pending', () => {
    const a = nextKept({ key: 'k', value: undefined }, 'k', 5)
    expect(a.value).toBe(5)
    expect(nextKept(a, 'k', undefined)).toBe(a)
  })
  it('takes a newer defined value, including 0', () => {
    expect(nextKept({ key: 'k', value: 5 }, 'k', 0).value).toBe(0)
  })
  it('drops the value when the reset key changes', () => {
    expect(nextKept({ key: 'a', value: 5 }, 'b', undefined)).toEqual({ key: 'b', value: undefined })
  })
  it('stays undefined before the first answer', () => {
    expect(nextKept({ key: 'k', value: undefined }, 'k', undefined).value).toBeUndefined()
  })
})

describe('useLastKnown', () => {
  const Probe = ({ v }: { v: number | undefined }) => <span>{String(useLastKnown(v, 'k'))}</span>
  it('returns the value it is given', () => {
    expect(renderToStaticMarkup(<Probe v={7} />)).toContain('7')
    expect(renderToStaticMarkup(<Probe v={undefined} />)).toContain('undefined')
  })
})
