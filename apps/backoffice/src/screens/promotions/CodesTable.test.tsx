import type { DiscountCode } from '@mandalika/api'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CodesTable } from './CodesTable'

const noop = () => {}
const render = (overrides: Partial<DiscountCode>) => {
  const code: DiscountCode = {
    id: 'code', code: 'HEMAT', type: 'percentage', value: 10, usageCount: 5, isActive: true,
    createdAt: '2026-12-01T00:00:00Z', ...overrides,
  }
  return renderToStaticMarkup(
    <CodesTable rows={[code]} promotions={[]} today="2026-12-16" loading={false}
      onEdit={noop} onCopy={noop} onToggle={noop} onDelete={noop} />,
  )
}

describe('CodesTable', () => {
  it('distinguishes an enabled code from its effective dates', () => {
    const html = render({ startDate: '2026-12-20', endDate: '2026-12-24' })
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('Terjadwal')
    expect(html).toContain('20–24 Des 2026')
  })

  it('shows an exhausted quota separately from the active period', () => {
    const html = render({ usageLimit: 4 })
    expect(html).toContain('Kuota habis')
    expect(html).toContain('5 / 4')
    expect(html).toContain('data-status="aktif"')
    expect(html).toContain('aria-label="Penggunaan HEMAT"')
  })

  it.each([0, null])('skips the quota bar for an unlimited code (%s)', usageLimit => {
    const html = render({ usageLimit })
    expect(html).toContain('Tanpa batas')
    expect(html).not.toContain('<progress')
    expect(html).not.toContain('Kuota habis')
  })
})
