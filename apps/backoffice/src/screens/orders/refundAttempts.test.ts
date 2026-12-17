import { describe, expect, it } from 'vitest'
import { forgetUnknownRefund, refundUuid, rememberUnknownRefund, unknownRefund } from './refundAttempts'

const make = () => 'new'
const prior = { uuid: 'first', key: 'A', signature: 'S0' }

describe('refundUuid', () => {
  it('makes a new key when no earlier result is unknown', () => {
    expect(refundUuid(undefined, 'A', 'S0', make)).toBe('new')
  })
  it('reuses the unknown key for any content while the order shows no change: the first refund may still be saving', () => {
    expect(refundUuid(prior, 'A', 'S0', make)).toBe('first')
    expect(refundUuid(prior, 'B', 'S0', make)).toBe('first')
  })
  it('reuses the key for the same content after the order changed, so the server answers it without paying again', () => {
    expect(refundUuid(prior, 'A', 'S1', make)).toBe('first')
  })
  it('makes a new key for other content once the order shows the change', () => {
    expect(refundUuid(prior, 'B', 'S1', make)).toBe('new')
  })
})

describe('unknown refunds', () => {
  it('are kept per order until they are settled', () => {
    rememberUnknownRefund('o1', prior)
    expect(unknownRefund('o1')).toEqual(prior)
    expect(unknownRefund('o2')).toBeUndefined()
    forgetUnknownRefund('o1')
    expect(unknownRefund('o1')).toBeUndefined()
  })
})
