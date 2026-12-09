import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PromoListFilters } from './PromoListFilters'
import { PROMO_LIST_SCHEMA, type PromoListState } from './promoListState'

const noop = () => {}
const state = Object.fromEntries(Object.entries(PROMO_LIST_SCHEMA).map(([k, v]) => [k, v.default])) as unknown as PromoListState

describe('PromoListFilters', () => {
  it('labels Cari, Jenis and Status above their controls, with status as a select', () => {
    const html = renderToStaticMarkup(<PromoListFilters kind="promotions" state={state} activeCount={0} onChange={noop} onReset={noop} />)
    expect(html).toContain('>Cari promosi</label>')
    expect(html).toContain('>Jenis</label>')
    expect(html).toContain('>Status</label>')
    expect(html).toContain('Semua status')
    expect(html).toContain('>Terjadwal</option>')
    expect(html).not.toContain('aria-pressed')
  })

  it('names the code search for Kode Diskon', () => {
    const html = renderToStaticMarkup(<PromoListFilters kind="codes" state={state} activeCount={0} onChange={noop} onReset={noop} />)
    expect(html).toContain('>Cari kode diskon</label>')
    expect(html).toContain('Kode atau nama pelanggan')
  })
})
