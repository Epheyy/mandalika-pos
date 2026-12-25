/** Why a sale was stored without the customer it named (orders.customerWarningReason). */
export function customerWarningTitle(reason: string | null | undefined): string {
  switch (reason) {
    case 'customer_deleted':
      return 'Pelanggan sudah dihapus. Transaksi disimpan tanpa pelanggan dan poin.'
    case 'customer_not_created':
      return 'Data pelanggan baru tidak diterima server. Transaksi disimpan tanpa pelanggan dan poin.'
    default:
      return reason ?? ''
  }
}
