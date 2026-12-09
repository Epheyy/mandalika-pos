import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { OversellRecord } from '@mandalika/api'
import { OversellDetail } from './OversellTab'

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
  renderToStaticMarkup(<OversellDetail row={r} sameOrder={[]} onClose={() => {}} canAcknowledge={canAcknowledge} onAcknowledge={async () => true} />)

describe('OversellDetail', () => {
  it('groups the facts into two sections and offers the optional note and the check button', () => {
    const out = html(row, true)
    expect(out).toContain('Saldo dan sinkronisasi')
    expect(out).toContain('Pemeriksaan')
    expect(out).toContain('Catatan (opsional)')
    expect(out).toContain('Tandai sudah dicek')
    expect(out).not.toContain('Baris ini sudah dicek.')
  })

  it('disables the note and the button and says why when the incident is already checked', () => {
    const out = html({ ...row, acknowledgedAt: '2026-12-05T04:00:00Z', acknowledgedByName: 'Dewi' } as OversellRecord, true)
    expect(out).toContain('Baris ini sudah dicek.')
    expect(out).toContain('Dicek oleh')
    expect(out).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*Tandai sudah dicek/)
  })

  it('hides the check controls without the acknowledge permission', () => {
    const out = html(row, false)
    expect(out).not.toContain('Tandai sudah dicek')
    expect(out).not.toContain('Catatan (opsional)')
  })
})
