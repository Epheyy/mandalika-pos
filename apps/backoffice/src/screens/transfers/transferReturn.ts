import type { Transfer } from '@mandalika/api'

/** A transfer that is part of a Retur ke Gudang: Terima and Batalkan go through the Retur (the server refuses them with 409). */
export function transferLockedByReturn(t: Pick<Transfer, 'storeReturn'>): boolean {
  return !!t.storeReturn
}

export const transferReturnBanner = (number: string): string =>
  `Bagian dari Retur ${number}. Terima dan batalkan lewat Retur ke Gudang.`
