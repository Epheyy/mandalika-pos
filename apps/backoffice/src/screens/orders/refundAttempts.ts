/** A refund that was sent and whose result never arrived: it may be saved, still being saved, or lost. */
export interface UnknownRefund {
  uuid: string
  /** What was sent: items, reason and payout. */
  key: string
  /** orderRefundSignature of the order it was sent against. */
  signature: string
}

// Per order and outside the form, so closing and reopening the form does not lose the key. It lives as long as the tab.
const unknown = new Map<string, UnknownRefund>()

export const unknownRefund = (orderId: string): UnknownRefund | undefined => unknown.get(orderId)
export const rememberUnknownRefund = (orderId: string, attempt: UnknownRefund): void => { unknown.set(orderId, attempt) }
export const forgetUnknownRefund = (orderId: string): void => { unknown.delete(orderId) }

/**
 * The key for the next send. The server records one refund per key, whatever it contains, and locks the order while it
 * saves. So the unknown key is used again for any content while the order shows no change (the first refund may still be
 * saving), and for the same content afterwards. Only other content on an order that shows the change is a new refund.
 */
export function refundUuid(prior: UnknownRefund | undefined, key: string, signature: string, make: () => string): string {
  return prior && (prior.signature === signature || prior.key === key) ? prior.uuid : make()
}
