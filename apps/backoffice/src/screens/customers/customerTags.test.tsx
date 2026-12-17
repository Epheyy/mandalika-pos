import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Customer, Tag } from '@mandalika/api'
import { ProfileCard } from './CustomerDetailSections'

const tag = (id: string, name: string) => ({ id, name, color: 'gray' }) as unknown as Tag
const customer = { id: 'c1', name: 'Dewi', phone: '0811', email: '', notes: '' } as unknown as Customer

const html = renderToStaticMarkup(
  <ProfileCard customer={customer} allTags={[tag('t1', 'VIP'), tag('t2', 'Grosir')]} cTags={[tag('t1', 'VIP')]} tagBusy={false}
    toggleTag={() => {}} onManageTags={() => {}} />,
)

describe('customer tags', () => {
  it('removes a tag only through its x, a button of at least 24 by 24 px, never through the tag name', () => {
    const remove = html.match(/<button[^>]*aria-label="Lepas VIP"[^>]*>(.*?)<\/button>/)
    expect(remove).not.toBeNull()
    expect(remove![0]).toMatch(/\bsize-6\b/)
    expect(remove![1]).not.toContain('VIP')
    expect(html).toMatch(/<span[^>]*>VIP<button[^>]*aria-label="Lepas VIP"/)
  })
  it('keeps adding a tag as one button', () => {
    expect(html).toMatch(/<button[^>]*aria-label="Tambahkan Grosir"/)
  })
})
