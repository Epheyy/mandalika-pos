import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { OversellRecord } from '@mandalika/api'
import { OversellDetail } from './OversellDetail'

const row = {
  id: 'r1',
  orderId: 'o1',
  orderNumber: 'MND-000057',
  outletName: 'BSD',
  sku: 'SKU1',
  productName: 'Vanilla Mango',
  variantSize: '2 ml',
  kind: 'shortage',
  quantity: 2,
  stockBefore: 1,
  stockAfter: -1,
  shortfall: 1,
  currentStock: 0,
  cashierName: 'Rey',
  channel: 'sync',
  orderStatus: 'completed',
  soldAt: '2026-12-05T03:00:00Z',
  recordedAt: '2026-12-05T03:01:00Z',
  shiftId: null,
  deviceId: null,
  acknowledgedAt: null,
} as unknown as OversellRecord

const html = (r: OversellRecord, canAcknowledge: boolean) =>
  renderToStaticMarkup(<OversellDetail rows={[r]} sameOrder={[]} onClose={() => {}} canAcknowledge={canAcknowledge} onAcknowledge={async () => {}} />)

describe('OversellDetail', () => {
  it('groups the stock and sync facts and offers the optional note and the check button', () => {
    const out = html(row, true)
    expect(out).toContain('Saldo dan sinkronisasi')
    expect(out).toContain('Pemeriksaan')
    expect(out).toContain('Catatan (opsional)')
    expect(out).toContain('Tandai sudah dicek')
    expect(out).not.toContain('Baris ini sudah dicek.')
  })

  it('shows the existing review instead of a second form', () => {
    const out = html({ ...row, acknowledgedAt: '2026-12-05T04:00:00Z', acknowledgedByName: 'Dewi', acknowledgeNote: 'Rak kedua' } as OversellRecord, true)
    expect(out).toContain('Rak kedua')
    expect(out).toContain('Dicek oleh')
    expect(out).not.toContain('Tandai sudah dicek')
    expect(out).not.toContain('Catatan (opsional)')
  })

  it('hides the check controls without the acknowledge permission', () => {
    const out = html(row, false)
    expect(out).not.toContain('Tandai sudah dicek')
    expect(out).not.toContain('Catatan (opsional)')
  })

  it('keeps unknown stock separate from a confirmed zero for an unresolved variant', () => {
    const out = html({ ...row, kind: 'unresolved_variant', stockBefore: null, stockAfter: null, currentStock: 0, shortfall: 5 }, false)
    expect(out).toContain('tidak masuk dalam total kekurangan')
    expect(out).toContain('— → —')
    expect(out).toContain('Stok saat ini</dt><dd>0</dd>')
    expect(out).not.toContain('5 unit')
  })

  it('says a row that left the page is known only as last seen, and keeps the review form', () => {
    const out = renderToStaticMarkup(<OversellDetail rows={[row]} stale onClose={() => {}} canAcknowledge onAcknowledge={async () => {}} />)
    expect(out).toContain('tidak ada di halaman yang dimuat sekarang')
    expect(out).toContain('terakhir diketahui')
    expect(out).toContain('Tandai sudah dicek')
    expect(html(row, true)).not.toContain('terakhir diketahui')
  })

  it('shows other incidents from the same receipt without including them in the review', () => {
    const out = renderToStaticMarkup(<OversellDetail rows={[row]} sameOrder={[{ ...row, id: 'r2', productName: 'Jasmine' }]}
      onClose={() => {}} canAcknowledge onAcknowledge={async () => {}} />)
    expect(out).toContain('Jasmine')
    expect(out).toContain('Detail stok minus')
    expect(out).not.toContain('Periksa 2 baris')
  })

  it('identifies all selected receipts and explains the shared note', () => {
    const out = renderToStaticMarkup(<OversellDetail rows={[row, { ...row, id: 'r2', orderNumber: 'MND-000058' }]}
      onClose={() => {}} canAcknowledge onAcknowledge={async () => {}} />)
    expect(out).toContain('MND-000058')
    expect(out).toContain('MND-000057')
    expect(out).toContain('Periksa 2 baris')
    expect(out).toContain('Catatan berlaku untuk semua baris yang dipilih')
  })
})
