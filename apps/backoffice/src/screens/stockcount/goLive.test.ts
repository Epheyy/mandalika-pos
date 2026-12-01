import { describe, expect, it } from 'vitest'
import { GO_LIVE_CHECKLIST, goLiveWarning } from './goLive'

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
