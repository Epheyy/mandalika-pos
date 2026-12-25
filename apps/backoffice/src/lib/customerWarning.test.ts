import { describe, expect, it } from 'vitest'
import { customerWarningTitle } from './customerWarning'

describe('customerWarningTitle', () => {
  it('says why a sale has no customer and no points', () => {
    expect(customerWarningTitle('customer_deleted')).toBe('Pelanggan sudah dihapus. Transaksi disimpan tanpa pelanggan dan poin.')
    expect(customerWarningTitle('customer_not_created')).toBe('Data pelanggan baru tidak diterima server. Transaksi disimpan tanpa pelanggan dan poin.')
  })
  it('shows a reason it does not know as it is', () => {
    expect(customerWarningTitle('something_new')).toBe('something_new')
  })
})
