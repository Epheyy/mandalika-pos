import { describe, expect, it } from 'vitest'
import { searchShortcutLabel } from './shortcutLabel'

describe('searchShortcutLabel', () => {
  it('shows Ctrl K on Windows and Linux', () => {
    expect(searchShortcutLabel({ platform: 'Win32' })).toBe('Ctrl K')
    expect(searchShortcutLabel({ platform: 'Linux x86_64' })).toBe('Ctrl K')
    expect(searchShortcutLabel({ userAgentData: { platform: 'Windows' }, platform: '' })).toBe('Ctrl K')
  })
  it('shows the Mac symbol only on a Mac', () => {
    expect(searchShortcutLabel({ platform: 'MacIntel' })).toBe('⌘ K')
    expect(searchShortcutLabel({ userAgentData: { platform: 'macOS' }, platform: '' })).toBe('⌘ K')
  })
  it('falls back to Ctrl K when the platform is unknown', () => {
    expect(searchShortcutLabel({})).toBe('Ctrl K')
  })
})
