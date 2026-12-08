import { describe, expect, it } from 'vitest'
import { countLabel } from './countLabel'

describe('countLabel', () => {
  it('groups thousands the id-ID way and keeps the noun as given', () => {
    expect(countLabel(1250, 'produk')).toBe('1.250 produk')
    expect(countLabel(1234567, 'transaksi')).toBe('1.234.567 transaksi')
  })
  it('does not change the noun for one or zero', () => {
    expect(countLabel(1, 'produk')).toBe('1 produk')
    expect(countLabel(0, 'produk')).toBe('0 produk')
  })
})
