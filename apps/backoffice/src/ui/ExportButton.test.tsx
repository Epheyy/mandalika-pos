import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ExportButton } from './ExportButton'

const noop = () => {}

describe('ExportButton emptyReason', () => {
  it('names why the button is off, beside it, and ties the two with aria-describedby', () => {
    const html = renderToStaticMarkup(
      <ExportButton formats={['csv', 'xlsx']} rowCount={0} filterSummary={[]} onExport={noop} emptyReason="Belum ada data untuk diunduh." />,
    )
    expect(html).toContain('Belum ada data untuk diunduh.')
    const id = /<p id="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`aria-describedby="${id}"`)
    expect(html).toMatch(/\sdisabled(=|\s|>)/)
  })

  it('shows no reason while rows exist or the count is unknown', () => {
    for (const rowCount of [12, null]) {
      const html = renderToStaticMarkup(
        <ExportButton rowCount={rowCount} filterSummary={[]} onExport={noop} emptyReason="Belum ada data untuk diunduh." />,
      )
      expect(html).not.toContain('Belum ada data')
      expect(html).not.toContain('aria-describedby')
    }
  })

  it('stays as before when no reason is given', () => {
    const html = renderToStaticMarkup(<ExportButton rowCount={0} filterSummary={[]} onExport={noop} />)
    expect(html).not.toContain('aria-describedby')
    expect(html).not.toContain('<p ')
  })
})
