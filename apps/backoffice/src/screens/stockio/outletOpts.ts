import type { RequestOptions } from '@mandalika/api'

/**
 * A stock-io call names its outlet explicitly. The server takes the outlet from X-Outlet-Id, and the screen's
 * outlet (route or the document's own) can differ from the active one, so no call relies on the active outlet.
 */
export function outletOpts(outletId: string): RequestOptions {
  return { headers: { 'X-Outlet-Id': outletId } }
}
