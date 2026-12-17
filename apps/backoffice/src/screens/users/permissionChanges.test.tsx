import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ACCESS_PROFILES, applyProfile } from './accessProfiles'
import { EMPTY_COVERAGE } from './coverage'
import { permissionChanges, permissionLabel, removalConsequence } from './permissionChanges'
import { ProfilePicker } from './ProfilePicker'

const sales = ACCESS_PROFILES.find(p => p.id === 'sales')!

describe('permissionChanges', () => {
  it('lists what a preset takes away and what it adds, against the stored permissions', () => {
    const stored = ['process_refund', 'view_reports', 'void_own_shift']
    const next = applyProfile(sales, 'cashier', EMPTY_COVERAGE).permissions
    expect(permissionChanges(stored, next)).toEqual({ removed: ['process_refund', 'view_reports'], added: [] })
  })
  it('lists additions', () => {
    expect(permissionChanges([], ['void_own_shift'])).toEqual({ removed: [], added: ['void_own_shift'] })
  })
  it('is empty when nothing changes, whatever the order', () => {
    expect(permissionChanges(['a', 'b'], ['b', 'a'])).toEqual({ removed: [], added: [] })
  })
})

describe('permissionLabel', () => {
  it('uses the readable label of the permission picker, and the raw key for an unknown one', () => {
    expect(permissionLabel('process_refund')).toBe('Proses Refund')
    expect(permissionLabel('something_new')).toBe('something_new')
  })
})

describe('removalConsequence', () => {
  it('names every permission that will be removed', () => {
    const text = removalConsequence(['process_refund', 'view_reports'])
    expect(text).toContain('Proses Refund')
    expect(text).toContain('Lihat Laporan')
  })
})

describe('ProfilePicker permission changes', () => {
  it('shows removed and added permissions as words, with their readable names', () => {
    const html = renderToStaticMarkup(
      <ProfilePicker profile={sales} onChange={() => {}} changes={{ removed: ['process_refund'], added: ['void_own_shift'] }} />,
    )
    expect(html).toContain('Izin yang akan dihapus')
    expect(html).toContain('Proses Refund')
    expect(html).toContain('Izin yang akan ditambah')
    expect(html).toContain('Batalkan Transaksi Shift Sendiri')
  })
  it('lists outlets that will be released and an admin demotion, so "Izin tidak berubah" is never shown over a loss', () => {
    const html = renderToStaticMarkup(
      <ProfilePicker profile={sales} onChange={() => {}} changes={{ removed: [], added: [], outlets: ['Outlet B'], demoted: true }} />,
    )
    expect(html).toContain('Outlet yang akan dilepas (1):')
    expect(html).toContain('Outlet B')
    expect(html).toContain('Akses penuh Admin akan hilang.')
    expect(html).not.toContain('Izin tidak berubah')
  })
  it('says so when nothing changes', () => {
    const html = renderToStaticMarkup(<ProfilePicker profile={sales} onChange={() => {}} changes={{ removed: [], added: [] }} />)
    expect(html).toContain('Izin tidak berubah')
  })
  it('shows nothing about changes for a new user', () => {
    const html = renderToStaticMarkup(<ProfilePicker profile={sales} onChange={() => {}} />)
    expect(html).not.toContain('Izin yang akan')
    expect(html).not.toContain('Izin tidak berubah')
  })
})
