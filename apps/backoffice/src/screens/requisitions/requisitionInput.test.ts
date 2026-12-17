import { describe, expect, it } from 'vitest'
import { quantityError } from './requisitionInput'

describe('requisition quantities', () => {
  it('requires a positive number of whole units in a draft', () => {
    expect(quantityError('1')).toBeUndefined()
    for (const value of ['0', '', ' ', '-1', '1.5', '2e3', '9007199254740992']) expect(quantityError(value)).toBeTruthy()
  })
  it('accepts an explicit zero on a decision but not a blank or more than requested', () => {
    expect(quantityError('0', 8)).toBeUndefined()
    expect(quantityError('8', 8)).toBeUndefined()
    for (const value of ['', ' ', '9', '-1', '2.4']) expect(quantityError(value, 8)).toBeTruthy()
  })
})
