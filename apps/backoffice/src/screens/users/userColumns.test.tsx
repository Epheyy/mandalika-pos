import { describe, expect, it } from 'vitest'
import { userColumns } from './userColumns'

describe('Pengguna columns', () => {
  it('names the outlet column Outlet: it shows the whole coverage, not only a home outlet', () => {
    const headers = userColumns({ me: null, outlets: [], onResetPassword: () => {}, onEdit: () => {} }).map(c => c.header)
    expect(headers).toContain('Outlet')
    expect(headers).not.toContain('Outlet utama')
  })
})
