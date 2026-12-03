import { describe, expect, it } from 'vitest'
import type { StoreReturn } from '@mandalika/api'
import { STORE_RETURN_STATUS } from '../../lib/labels/storeReturn'
import { STORE_RETURN_CHAIN, storeReturnActions, storeReturnChip } from './storeReturnStatus'

const OUT = 'outlet-1'
const mk = (over: Partial<StoreReturn> = {}): StoreReturn => ({
  id: 'r1', number: 'RT-2026-00001', status: 'draft', outletId: OUT, outletName: 'BSD', warehouseId: 'w1', warehouseName: 'Pusat',
  createdBy: 'creator', createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:00:00Z', lineCount: 1, totalQty: 3, ...over,
})
const creator = { id: 'creator', role: 'cashier', outletId: OUT, outletIds: [OUT], permissions: ['request_stock'] }
const restrictedMgr = { id: 'mgr', role: 'manager', outletId: OUT, outletIds: [OUT], allOutlets: false, permissions: ['manage_inventory', 'request_stock'] }
const allMgr = { id: 'allmgr', role: 'manager', allOutlets: true, outletIds: [], permissions: ['manage_inventory'] }
const admin = { id: 'adm', role: 'admin', permissions: [] }

const none = { edit: false, submit: false, approve: false, reject: false, send: false, cancel: false, checkIn: false }
const only = (...on: Array<keyof typeof none>) => ({ ...none, ...Object.fromEntries(on.map((k) => [k, true])) })

describe('status chips', () => {
  it('carries the verbatim labels and tones', () => {
    expect(Object.entries(STORE_RETURN_STATUS).map(([k, v]) => [k, v.label, v.tone])).toEqual([
      ['draft', 'Draf', 'neutral'],
      ['submitted', 'Diajukan', 'warn'],
      ['approved', 'Disetujui', 'info'],
      ['sent', 'Dikirim', 'info'],
      ['checked_in', 'Diterima gudang', 'ok'],
      ['rejected', 'Ditolak', 'danger'],
      ['cancelled', 'Dibatalkan', 'neutral'],
    ])
  })
  it('maps a status to its chip and the happy path runs draft to checked_in', () => {
    expect(storeReturnChip('sent')).toEqual({ label: 'Dikirim', tone: 'info' })
    expect(STORE_RETURN_CHAIN).toEqual(['draft', 'submitted', 'approved', 'sent', 'checked_in'])
  })
})

describe('storeReturnActions', () => {
  it('lets the creator edit and submit a draft on their own outlet, and cancel it', () => {
    expect(storeReturnActions(mk(), creator, OUT)).toEqual(only('edit', 'submit', 'cancel'))
  })
  it('hides the creator actions on another active outlet', () => {
    expect(storeReturnActions(mk(), creator, 'other')).toEqual(none)
  })
  it('lets the creator send an approved Retur, and cancel it, but not approve', () => {
    expect(storeReturnActions(mk({ status: 'approved', decidedBy: 'mgr' }), creator, OUT)).toEqual(only('send', 'cancel'))
  })
  it('lets a restricted manager covering the outlet approve and reject a submitted one, never check in', () => {
    expect(storeReturnActions(mk({ status: 'submitted' }), restrictedMgr, OUT)).toEqual(only('approve', 'reject'))
    expect(storeReturnActions(mk({ status: 'sent', sentBy: 'creator' }), restrictedMgr, OUT).checkIn).toBe(false)
  })
  it('keeps a restricted manager off an outlet they do not cover', () => {
    expect(storeReturnActions(mk({ status: 'submitted', outletId: 'elsewhere' }), restrictedMgr, OUT)).toEqual(none)
  })
  it('never lets the creator or submitter decide their own Retur', () => {
    const own = { ...restrictedMgr, id: 'creator' }
    expect(storeReturnActions(mk({ status: 'submitted' }), own, OUT).approve).toBe(false)
    const submitter = mk({ status: 'submitted', events: [{ id: 1, action: 'submitted', actorId: 'mgr', at: '2026-12-04T00:00:00Z' }] })
    expect(storeReturnActions(submitter, restrictedMgr, OUT).approve).toBe(false)
    expect(storeReturnActions(submitter, restrictedMgr, OUT).reject).toBe(false)
  })
  it('lets an approver send an approved Retur and cancel a sent one', () => {
    expect(storeReturnActions(mk({ status: 'approved', decidedBy: 'other' }), restrictedMgr, OUT).send).toBe(true)
    expect(storeReturnActions(mk({ status: 'sent', sentBy: 'creator' }), restrictedMgr, OUT).cancel).toBe(true)
    expect(storeReturnActions(mk({ status: 'sent', sentBy: 'creator' }), creator, OUT).cancel).toBe(false)
  })
  it('lets an admin check in a sent Retur unless they are the creator, approver or sender', () => {
    const sent = mk({ status: 'sent', decidedBy: 'mgr', sentBy: 'creator' })
    expect(storeReturnActions(sent, admin, null).checkIn).toBe(true)
    expect(storeReturnActions(mk({ status: 'sent', createdBy: 'adm' }), admin, null).checkIn).toBe(false)
    expect(storeReturnActions(mk({ status: 'sent', decidedBy: 'adm' }), admin, null).checkIn).toBe(false)
    expect(storeReturnActions(mk({ status: 'sent', sentBy: 'adm' }), admin, null).checkIn).toBe(false)
  })
  it('lets an All-outlets manager check in', () => {
    expect(storeReturnActions(mk({ status: 'sent', sentBy: 'creator' }), allMgr, null).checkIn).toBe(true)
  })
  it('offers nothing on a finished Retur', () => {
    for (const status of ['checked_in', 'rejected', 'cancelled'] as const) {
      expect(storeReturnActions(mk({ status }), admin, null)).toEqual(none)
    }
  })
})
