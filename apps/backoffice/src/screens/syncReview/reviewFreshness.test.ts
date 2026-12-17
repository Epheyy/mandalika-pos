import { describe, expect, it } from 'vitest'
import type { SyncReviewItem } from '@mandalika/api'
import { reviewFreshness } from './reviewLabels'

const item = (over: Partial<SyncReviewItem> = {}) => ({
  idempotencyKey: 'k1', outletId: 'o1', capturedOutletId: 'o1', type: 'refund', reviewCode: 'conflict', reviewReason: 'x',
  appliedOnServer: false, ownerUserId: 'u1', resolvedAt: null, payload: { amount: 1 }, lastReportedAt: '2026-12-01T00:00:00Z', ...over,
}) as unknown as SyncReviewItem

describe('reviewFreshness', () => {
  it('is unknown, not changed or resolved, when the list does not have the item (another page, still loading)', () => {
    expect(reviewFreshness(item(), undefined)).toBe('unknown')
  })
  it('is same when only a heartbeat time moved', () => {
    expect(reviewFreshness(item(), item({ lastReportedAt: '2026-12-02T00:00:00Z' }))).toBe('same')
  })
  it('is changed when the reason or payload differ', () => {
    expect(reviewFreshness(item(), item({ reviewReason: 'y' }))).toBe('changed')
    expect(reviewFreshness(item(), item({ payload: { amount: 2 } }))).toBe('changed')
    expect(reviewFreshness(item(), item({ resolvedAt: '2026-12-03T00:00:00Z' }))).toBe('changed')
  })
})
