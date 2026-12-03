import type { StoreReturn } from '@mandalika/api'
import { STORE_RETURN_STATUS } from '../../lib/labels/storeReturn'
import type { Tone } from '../../lib/labels/types'
import { canCheckInReturns, type NavUser } from '../../lib/navAccess'
import { outletCoverageOf } from '../../lib/outletCoverage'

export type StoreReturnStatus = StoreReturn['status']

/** The happy path, left to right. rejected / cancelled leave it and are shown as a dead end. */
export const STORE_RETURN_CHAIN: StoreReturnStatus[] = ['draft', 'submitted', 'approved', 'sent', 'checked_in']

export function storeReturnChip(status: StoreReturnStatus): { label: string; tone: Tone } {
  const s = STORE_RETURN_STATUS[status]
  return { label: s.label, tone: s.tone }
}

export interface StoreReturnActions {
  edit: boolean
  submit: boolean
  approve: boolean
  reject: boolean
  send: boolean
  cancel: boolean
  checkIn: boolean
}

/** Events that make a user a participant for the four-eyes rule (as the server's check-in query reads them). */
const PARTICIPANT_EVENTS = ['created', 'updated', 'submitted', 'approved', 'sent']

function isParticipant(r: StoreReturn, userId: string): boolean {
  if (r.createdBy === userId || r.decidedBy === userId || r.sentBy === userId) return true
  return (r.events ?? []).some((e) => e.actorId === userId && PARTICIPANT_EVENTS.includes(e.action))
}

/**
 * What the Retur's buttons offer this user, mirroring the server's rules (UI only: the server decides).
 * Create/edit/submit: request_stock on the Retur's own outlet. Approve/reject: an approver covering the outlet who
 * took no part. Send: the creator on the outlet, or an approver. Cancel: the creator before send, an approver after.
 * Check-in: admin or an All-outlets manager who took no part.
 */
export function storeReturnActions(r: StoreReturn, u: NavUser & { id: string }, activeOutletId: string | null): StoreReturnActions {
  const isAdmin = u.role === 'admin'
  const perms = u.permissions ?? []
  const cov = outletCoverageOf({ role: u.role as never, outletId: u.outletId ?? null, outletIds: u.outletIds, allOutlets: u.allOutlets })
  const covers = isAdmin || cov.allOutlets || cov.outletIds.includes(r.outletId)
  const ownOutlet = (isAdmin || perms.includes('request_stock')) && activeOutletId === r.outletId
  const isCreator = r.createdBy === u.id
  const participant = isParticipant(r, u.id)
  const approver = (isAdmin || perms.includes('manage_inventory')) && covers
  const decide = r.status === 'submitted' && approver && !participant
  return {
    edit: r.status === 'draft' && ownOutlet,
    submit: r.status === 'draft' && ownOutlet,
    approve: decide,
    reject: decide,
    send: r.status === 'approved' && ((isCreator && ownOutlet) || approver),
    cancel:
      ((r.status === 'draft' || r.status === 'submitted' || r.status === 'approved') && isCreator && ownOutlet) ||
      (r.status === 'sent' && approver),
    checkIn: r.status === 'sent' && canCheckInReturns(u) && !participant,
  }
}

export const fmtDateTime = (s?: string | null) =>
  s ? new Date(s).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
