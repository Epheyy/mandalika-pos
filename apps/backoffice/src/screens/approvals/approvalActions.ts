import type { Api, ApprovalQueueItem } from '@mandalika/api'
import { outletOpts } from '../stockio/outletOpts'

/** The calls the queue detail makes, so each document type's routing can be tested with a stub. */
export type ApprovalApi = Pick<
  Api,
  | 'getStockIo' | 'getAdjustmentRequest' | 'getStockCount' | 'getStoreReturn'
  | 'approveStockIo' | 'approveAdjustmentRequest' | 'approveStockCount' | 'approveStoreReturn'
  | 'rejectStockIo' | 'rejectAdjustmentRequest' | 'rejectStockCount' | 'rejectStoreReturn'
>

/**
 * A Stok Masuk/Keluar document names its outlet explicitly: a covered manager may act on any covered outlet's
 * document, and the server takes the outlet from X-Outlet-Id. Queue items carry that outlet as locationId.
 */
export function loadApprovalDetail(api: ApprovalApi, item: ApprovalQueueItem) {
  if (item.type === 'stock_io') return api.getStockIo(item.id, outletOpts(item.locationId))
  if (item.type === 'store_return') return api.getStoreReturn(item.id)
  if (item.type === 'adjustment') return api.getAdjustmentRequest(item.id)
  return api.getStockCount(item.id)
}

/** Approve with {note} only: no PIN on any Backoffice stock approval. */
export async function approveApprovalItem(api: ApprovalApi, item: ApprovalQueueItem, note: string, key: string): Promise<void> {
  const input = { note: note || undefined }
  if (item.type === 'stock_io') await api.approveStockIo(item.id, input, key, outletOpts(item.locationId))
  else if (item.type === 'store_return') await api.approveStoreReturn(item.id, input, key)
  else if (item.type === 'adjustment') await api.approveAdjustmentRequest(item.id, input, key)
  else await api.approveStockCount(item.id, input, key)
}

export async function rejectApprovalItem(api: ApprovalApi, item: ApprovalQueueItem, note: string, key: string): Promise<void> {
  if (item.type === 'stock_io') await api.rejectStockIo(item.id, { note }, key, outletOpts(item.locationId))
  else if (item.type === 'store_return') await api.rejectStoreReturn(item.id, { note }, key)
  else if (item.type === 'adjustment') await api.rejectAdjustmentRequest(item.id, { note }, key)
  else await api.rejectStockCount(item.id, { note }, key)
}
