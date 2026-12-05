import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_SETTINGS, dirtyMarkers } from './settings/settingsDiff'

vi.mock('./settings/useSettingsDraft', () => ({
  SAVED_MESSAGE: 'Tersimpan',
  useSettingsDraft: () => ({
    draft: DEFAULT_SETTINGS, setDraft: () => {}, changes: [], items: [], markers: dirtyMarkers([]), conflicts: [], resolve: () => {},
    status: { kind: 'idle' }, save: async () => true, discard: () => {}, fail: () => {}, loaded: true, loadError: null,
  }),
}))
vi.mock('../lib/router/useScreenTabs', () => ({
  useScreenTabs: () => ({
    strip: [{ id: 'locations', label: 'Outlet & Gudang' }, { id: 'tabletPos', label: 'Tablet POS' }],
    tab: 'tabletPos',
    setTab: () => {},
  }),
}))
vi.mock('../lib/useUnsavedChanges', () => ({ useUnsavedChanges: () => {} }))
vi.mock('../auth', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('./settings/TabletPosSection', () => ({ TabletPosSection: () => <section>tablet-pos-body</section> }))

import SettingsScreen from './SettingsScreen'

describe('SettingsScreen Tablet POS tab', () => {
  it('opening Tablet POS shows no dirty marker and no save bar', () => {
    const html = renderToStaticMarkup(<SettingsScreen />)
    expect(html).toContain('tablet-pos-body')
    expect(html).toContain('Tablet POS')
    expect(html).not.toContain('data-dirty')
    expect(html).not.toContain('data-testid="save-bar"')
  })
})
