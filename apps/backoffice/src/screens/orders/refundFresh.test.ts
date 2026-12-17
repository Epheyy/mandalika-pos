import { describe, expect, it } from 'vitest'
import { currentSelection, orderRefundSignature, reconcileSelection, type RefundableItem } from './refundSelection'

const item = (lineNo: number, quantity: number, refundedQty = 0, over: Partial<RefundableItem> = {}): RefundableItem =>
  ({ lineNo, quantity, refundedQty, price: 1000, ...over })

describe('reconcileSelection', () => {
  it('cuts a picked quantity to what is still available after another refund', () => {
    expect(reconcileSelection([item(0, 2, 1)], { 0: 2 })).toEqual({ 0: 1 })
  })
  it('drops a line that is fully refunded now, and keeps the others', () => {
    expect(reconcileSelection([item(0, 2, 2), item(1, 1)], { 0: 1, 1: 1 })).toEqual({ 1: 1 })
  })
  it('drops a bundle once one of its members was refunded', () => {
    const items = [item(0, 1, 1, { refundGroup: 'g' }), item(1, 1, 0, { refundGroup: 'g' })]
    expect(reconcileSelection(items, { 0: 1, 1: 1 })).toEqual({})
  })
  it('leaves an unchanged selection as it is', () => {
    expect(reconcileSelection([item(0, 2)], { 0: 2 })).toEqual({ 0: 2 })
  })
})

describe('currentSelection', () => {
  it('cuts a pick that no longer fits while every earlier result is known', () => {
    expect(currentSelection([item(0, 3, 2)], { 0: 2 }, false)).toEqual({ 0: 1 })
  })
  it('drops the whole pick instead of cutting it after a refund with an unknown result', () => {
    expect(currentSelection([item(0, 3, 2)], { 0: 2 }, true)).toEqual({})
    expect(currentSelection([item(0, 2, 2), item(1, 1)], { 0: 1, 1: 1 }, true)).toEqual({})
  })
  it('keeps a pick that still fits after an unknown result, so the same attempt can be replayed', () => {
    expect(currentSelection([item(0, 3)], { 0: 2 }, true)).toEqual({ 0: 2 })
    expect(currentSelection([item(0, 3)], { 0: 2, 1: 0 }, true)).toMatchObject({ 0: 2 })
  })
})

describe('orderRefundSignature', () => {
  it('does not depend on the order in which the server lists the items', () => {
    const a = { status: 'completed', refunds: [], items: [item(0, 2, 1), item(1, 1)] }
    expect(orderRefundSignature({ ...a, items: [...a.items].reverse() })).toBe(orderRefundSignature(a))
  })
  const base = { status: 'completed', refunds: [], items: [item(0, 2)] }
  it('changes when a unit was refunded or the status moved, not when other fields move', () => {
    const same = orderRefundSignature(base)
    expect(orderRefundSignature({ ...base, items: [item(0, 2, 1)] })).not.toBe(same)
    expect(orderRefundSignature({ ...base, status: 'partially_refunded' })).not.toBe(same)
    expect(orderRefundSignature({ ...base, items: [{ ...item(0, 2), price: 5 }] })).toBe(same)
  })
})
