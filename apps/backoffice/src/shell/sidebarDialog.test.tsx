import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@mandalika/api'
import { Sidebar } from './Sidebar'

const user = { id: 'u1', displayName: 'MV Admin', role: 'admin', permissions: [] } as unknown as User
const render = (open: boolean) =>
  renderToStaticMarkup(<Sidebar groups={[]} activeId={null} badgeOf={() => null} user={user} onLogout={async () => {}} compact={false} open={open} onClose={() => {}} />)

describe('Sidebar as the phone menu', () => {
  it('is a labelled modal dialog while it is open', () => {
    const html = render(true)
    expect(html).toMatch(/<div[^>]*id="menu-utama"[^>]*role="dialog"/)
    expect(html).toMatch(/<div[^>]*id="menu-utama"[^>]*aria-modal="true"/)
    expect(html).toMatch(/<div[^>]*id="menu-utama"[^>]*aria-label="Menu navigasi"/)
    expect(html).not.toContain('<aside')
  })
  it('stays a plain sidebar when it is not open', () => {
    const html = render(false)
    expect(html).toMatch(/<aside[^>]*id="menu-utama"/)
    expect(html).not.toContain('role="dialog"')
    expect(html).not.toContain('aria-modal')
  })
  afterEach(() => vi.unstubAllGlobals())
  it('shows Ctrl K on Windows and Linux, not the Mac symbol', () => {
    vi.stubGlobal('navigator', { platform: 'Win32' })
    expect(render(false)).toContain('Ctrl K')
    expect(render(false)).not.toContain('⌘')
  })
  it('shows the Mac symbol on a Mac', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
    expect(render(false)).toContain('⌘ K')
  })
})
