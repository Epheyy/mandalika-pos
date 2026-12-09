import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_SETTINGS, dirtyMarkers } from './settings/settingsDiff'

vi.mock('./settings/useSettingsDraft', () => ({
  SAVED_MESSAGE: 'Tersimpan',
  useSettingsDraft: () => ({
    draft: { ...DEFAULT_SETTINGS, allowNegativeStock: true }, setDraft: () => {}, changes: [], items: [], markers: dirtyMarkers([]), conflicts: [], resolve: () => {},
    status: { kind: 'idle' }, save: async () => true, discard: () => {}, fail: () => {}, loaded: true, loadError: null,
  }),
}))
vi.mock('../lib/router/useScreenTabs', () => ({
  useScreenTabs: () => ({
    strip: [{ id: 'locations', label: 'Outlet & Gudang' }, { id: 'tabletPos', label: 'Tablet POS' }],
    tab: 'locations',
    setTab: () => {},
  }),
}))
vi.mock('../lib/useUnsavedChanges', () => ({ useUnsavedChanges: () => {} }))
vi.mock('../auth', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('./settings/LocationsSection', () => ({ LocationsSection: () => <section>locations-body</section> }))

import SettingsScreen from './SettingsScreen'

describe('SettingsScreen Outlet & Gudang tab', () => {
  const html = renderToStaticMarkup(<SettingsScreen />)

  it('says the settings apply to every outlet and when tablets pick the change up', () => {
    expect(html).toContain('Pengaturan berlaku untuk semua outlet')
    expect(html).toContain('Tablet mengambil perubahan saat sinkron berikutnya.')
  })

  it('keeps the stock rule in its own card with its state word and save timing', () => {
    expect(html).toContain('Pengaturan stok')
    expect(html).toContain('Berlaku setelah Anda menekan Simpan perubahan.')
    expect(html).toMatch(/>Aktif<\/span><button[^>]*aria-label="Izinkan stok minus"|>Aktif<[^]*Izinkan stok minus/)
  })
})
