import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReportPager } from './ReportPager'

const html = (total: number, showSinglePage?: boolean) =>
  renderToStaticMarkup(<ReportPager page={1} total={total} limit={50} onChange={() => {}} showSinglePage={showSinglePage} />)

describe('ReportPager', () => {
  it('draws nothing on a single page by default', () => {
    expect(html(7)).toBe('')
  })

  it('shows the row range and the page on a single page when asked to', () => {
    const out = html(7, true)
    expect(out).toContain('Menampilkan 1–7 dari 7')
    expect(out).toContain('aria-current="page"')
  })

  it('stays empty for an empty list even when asked to show', () => {
    expect(html(0, true)).toBe('')
  })

  it('still draws the pager for several pages', () => {
    expect(html(57)).toContain('Menampilkan 1–50 dari 57')
  })
})
