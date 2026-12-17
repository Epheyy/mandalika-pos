import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppSettings } from '@mandalika/api'
import { OperasionalSection } from './OperasionalSection'
import { DEFAULT_SETTINGS, diffSettings, dirtyMarkers } from './settingsDiff'

function render(values: Partial<AppSettings> = {}, canEditRetention = true) {
  const draft = { ...DEFAULT_SETTINGS, ...values }
  const changes = diffSettings(DEFAULT_SETTINGS, draft)
  return renderToStaticMarkup(
    <OperasionalSection s={draft} setS={() => {}} changes={changes} changed={dirtyMarkers(changes).cards}
      canEditRetention={canEditRetention} logoUploading={false} onLogoFile={() => {}} />,
  )
}

describe('Operasional', () => {
  it('keeps admin approval fixed and locks only retention for non-admin settings editors', () => {
    const html = render({ receiveApproverRoles: ['manager'] }, false)
    expect(html).toMatch(/<button[^>]*aria-label="Admin selalu dapat menyetujui"[^>]*disabled/)
    expect(html).toMatch(/aria-checked="true" aria-label="Manajer sebagai penyetuju"/)
    expect(html).toMatch(/aria-checked="false" aria-label="Kasir sebagai penyetuju"/)
    expect(html).toMatch(/<input[^>]*id="ops-loginHistoryDays"[^>]*disabled/)
    expect(html).not.toMatch(/<input[^>]*id="ops-coverDays"[^>]*disabled/)
    expect(render()).not.toMatch(/<input[^>]*id="ops-loginHistoryDays"[^>]*disabled/)
  })

  it('shows invalid days inline, accepts zero safety stock and marks the changed values', () => {
    const html = render({ coverDays: 91, leadTimeDays: NaN, safetyDays: 0 })
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2)
    expect(html).toContain('ops-coverDays-error')
    expect(html).toContain('Sebelumnya 14 hari')
    expect(html).toContain('Belum disimpan')
  })

  it('previews multiline document identity and treats entered markup as text', () => {
    const html = render({ documents: { brandName: 'A & B', addressLines: 'Surabaya\nJawa Timur', phone: '031', npwp: '123' } })
    expect(html).toContain('<strong>A &amp; B</strong>')
    expect(html).toContain('Surabaya · Jawa Timur')
    expect(html).toContain('031 · NPWP 123')
    expect(render()).toContain('Nama lokasi')
  })
})
