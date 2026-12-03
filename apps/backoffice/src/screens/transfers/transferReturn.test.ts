import { describe, expect, it } from 'vitest'
import type { Transfer } from '@mandalika/api'
import { transferLockedByReturn } from './transferReturn'

const t = (storeReturn?: Transfer['storeReturn']) => ({ storeReturn }) as Transfer

describe('transferLockedByReturn', () => {
  it('is true for a transfer that belongs to a Retur', () => {
    expect(transferLockedByReturn(t({ id: 'r1', number: 'RT-2026-00001', status: 'sent' }))).toBe(true)
  })
  it('is false for an ordinary transfer', () => {
    expect(transferLockedByReturn(t())).toBe(false)
  })
})
