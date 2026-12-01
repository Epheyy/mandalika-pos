import { describe, expect, it } from 'vitest'
import { GO_LIVE_CHECKLIST, goLiveWarning, goLiveWarningFor, typeForLocation } from './goLive'

describe('goLiveWarning', () => {
  it('returns null when the outlet is clean', () => {
    expect(goLiveWarning({ movementCount: 0, movementsCapped: false, undeliveredErpCount: 0 })).toBeNull()
  })
  it('shows a capped movement count and undelivered documents, ending with the ERP sentence', () => {
    const w = goLiveWarning({ movementCount: 1000, movementsCapped: true, undeliveredErpCount: 3 })
    expect(w).toContain('1000+ pergerakan stok')
    expect(w).toContain('3 dokumen ERP belum terkirim')
    expect(w?.endsWith('Cek daftar go-live sebelum lanjut.')).toBe(true)
    expect(w).not.toContain('opname go-live')
  })
  it('puts the existing go-live sentence first', () => {
    const w = goLiveWarning({ movementCount: 4, movementsCapped: false, undeliveredErpCount: 0, goLiveCountId: 'c1', goLiveCountStatus: 'planned' })
    expect(w?.startsWith('Outlet ini sudah punya opname go-live.')).toBe(true)
    expect(w).toContain('Outlet ini sudah punya 4 pergerakan stok.')
  })
})

describe('GO_LIVE_CHECKLIST', () => {
  it('has the five steps of the spec', () => {
    expect(GO_LIVE_CHECKLIST.length).toBe(5)
  })
})

describe('goLiveWarningFor', () => {
  const check = { movementCount: 2, movementsCapped: false, undeliveredErpCount: 0 }
  it('shows the warning only for the outlet it was loaded for', () => {
    expect(goLiveWarningFor({ outletId: 'a', check }, 'a')).toContain('2 pergerakan stok')
    expect(goLiveWarningFor({ outletId: 'a', check }, 'b')).toBeNull()
    expect(goLiveWarningFor({ outletId: 'a', check }, null)).toBeNull()
    expect(goLiveWarningFor(null, 'a')).toBeNull()
  })
})

describe('typeForLocation', () => {
  it('keeps go-live for an outlet and resets it for a warehouse or no location', () => {
    expect(typeForLocation('go_live', true, 'o:1')).toBe('go_live')
    expect(typeForLocation('go_live', true, 'w:1')).toBe('regular')
    expect(typeForLocation('go_live', true, '')).toBe('regular')
  })
  it('leaves the type alone for an outlet-scoped user', () => {
    expect(typeForLocation('go_live', false, '')).toBe('go_live')
  })
})
