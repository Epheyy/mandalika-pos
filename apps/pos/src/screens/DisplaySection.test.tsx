import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DisplaySection } from './DisplaySection'

describe('DisplaySection', () => {
  const out = renderToStaticMarkup(createElement(DisplaySection, { layoutName: 'Ramai', blindCount: true, onBlindCountChange: () => {} }))

  it('names the Backoffice layout and keeps the Tutup Shift switch', () => {
    expect(out).toContain('Diatur dari Backoffice: Ramai')
    expect(out).toContain('Backoffice › Pengaturan › Tata Letak Kasir.')
    expect(out).toContain('role="switch"')
    expect(out).toContain('Tutup Shift: sembunyikan angka sistem')
  })

  it('has no local display controls', () => {
    for (const gone of ['Ukuran Font', 'Kolom Grid Produk', 'Tampilkan Harga']) expect(out).not.toContain(gone)
  })
})

describe('SettingsScreen wiring (R-6)', () => {
  const src = readFileSync(new URL('./SettingsScreen.tsx', import.meta.url), 'utf8')
  it('renders DisplaySection and no longer carries the local controls', () => {
    expect(src).toContain('<DisplaySection')
    for (const gone of ['Ukuran Font', 'Kolom Grid Produk', 'onFontSizeChange']) expect(src).not.toContain(gone)
  })
})
