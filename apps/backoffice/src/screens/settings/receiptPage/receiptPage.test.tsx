import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiError, createClient, type ReceiptPageText } from '@mandalika/api'
import { ReceiptPageCardView } from './ReceiptPageCard'
import {
  STALE_FALLBACK, TAG_LABEL_MAX, applyDefaults, canSave, counter, errorNotice, hasOverLimit, isDirty, parseSettings, runeCount,
  setSwitch, setTagLabel, setText,
} from './receiptPageEdit'
import { RatingsList } from '../../reports/SalesPerformanceTab'
import { ratingTagLabel } from '../../reports/salesPerformance'

const TEXT: ReceiptPageText = {
  receiptTitle: 'Struk digital', greeting: 'Halo, {pelanggan}', showGreeting: true, showSalesRow: true, showPayment: true,
  promptSales: 'Bagaimana pelayanan {sales}?', promptNoSales: 'Bagaimana pelayanan kami?', starsLegend: 'Beri bintang',
  praiseHeading: 'Apa yang berkesan?', problemHeading: 'Apa yang kurang?', showTags: true, commentLabel: 'Komentar',
  showComment: true, optionalHint: '(boleh dikosongkan)', showOptionalHint: false, submitLabel: 'Kirim penilaian',
  thanksText: 'Terima kasih, penilaian sudah diterima', footerText: 'Tautan ini khusus untuk pesanan Anda.', showFooter: true,
  tagLabels: {
    ramah: 'Ramah', membantu: 'Membantu', paham_produk: 'Paham produk', cepat: 'Cepat',
    kurang_ramah: 'Kurang ramah', kurang_membantu: 'Kurang membantu', kurang_paham_produk: 'Kurang paham produk',
    lama_menunggu: 'Lama menunggu', produk_tidak_sesuai: 'Produk tidak sesuai',
  },
}

const view = (over: Partial<Parameters<typeof ReceiptPageCardView>[0]> = {}) =>
  renderToStaticMarkup(
    <ReceiptPageCardView
      draft={TEXT} saved={TEXT} defaults={TEXT} placeholders={['{pelanggan}', '{sales}']} loading={false} saving={false} loadError={null} notice={null}
      preview={{ html: '<p>halaman</p>', updating: false, error: null }} rated={false}
      onRated={() => {}} onText={() => {}} onSwitch={() => {}} onTagLabel={() => {}} onReset={() => {}}
      onSave={() => {}} onReload={() => {}} {...over}
    />,
  )

describe('receiptPageEdit helpers', () => {
  it('isDirty sees text, switch and tag label changes and ignores identical copies', () => {
    expect(isDirty(TEXT, applyDefaults(TEXT))).toBe(false)
    expect(isDirty(setText(TEXT, 'receiptTitle', 'x'), TEXT)).toBe(true)
    expect(isDirty(setSwitch(TEXT, 'showFooter', false), TEXT)).toBe(true)
    expect(isDirty(setTagLabel(TEXT, 'ramah', 'Ramah & sopan'), TEXT)).toBe(true)
  })
  it('setters do not mutate the original', () => {
    setTagLabel(TEXT, 'ramah', 'z')
    setText(TEXT, 'greeting', 'z')
    expect(TEXT.tagLabels.ramah).toBe('Ramah')
    expect(TEXT.greeting).toBe('Halo, {pelanggan}')
  })
  it('counts runes like the server and flags over-limit', () => {
    expect(runeCount('Rp😀')).toBe(3)
    expect(counter('Struk digital', 40)).toEqual({ text: '13/40', over: false })
    expect(counter('x'.repeat(41), 40).over).toBe(true)
  })
  it('applyDefaults returns an independent copy of the defaults', () => {
    const d = applyDefaults(TEXT)
    expect(d).toEqual(TEXT)
    d.tagLabels.ramah = 'z'
    expect(TEXT.tagLabels.ramah).toBe('Ramah')
  })
  it('blocks save while unchanged or over a limit', () => {
    expect(canSave(TEXT, TEXT)).toBe(false)
    expect(canSave(setText(TEXT, 'receiptTitle', 'Baru'), TEXT)).toBe(true)
    expect(hasOverLimit(setText(TEXT, 'receiptTitle', 'x'.repeat(41)))).toBe(true)
    expect(hasOverLimit(setTagLabel(TEXT, 'cepat', 'x'.repeat(TAG_LABEL_MAX + 1)))).toBe(true)
    expect(canSave(setText(TEXT, 'receiptTitle', 'x'.repeat(41)), TEXT)).toBe(false)
  })
  it('maps 409 to a reload notice and 400 to the server message', () => {
    expect(errorNotice(new ApiError(409, 'Pengaturan diubah orang lain. Muat ulang.'), 'x'))
      .toEqual({ text: 'Pengaturan diubah orang lain. Muat ulang.', reload: true })
    expect(errorNotice(new ApiError(400, 'Judul struk maksimal 40 karakter'), 'x'))
      .toEqual({ text: 'Judul struk maksimal 40 karakter', reload: false })
    expect(errorNotice('boom', 'Gagal menyimpan.')).toEqual({ text: 'Gagal menyimpan.', reload: false })
    expect(errorNotice(new ApiError(409, ''), 'Gagal menyimpan.')).toEqual({ text: STALE_FALLBACK, reload: true })
  })
  it('parseSettings refuses a malformed response', () => {
    expect(parseSettings(null)).toBeNull()
    expect(parseSettings({ text: TEXT })).toBeNull()
    expect(parseSettings({ text: TEXT, defaults: TEXT, version: 3, isDefault: true, placeholders: [] })?.version).toBe(3)
  })
})

describe('ReceiptPageCardView', () => {
  it('shows the four groups, switches, counters, chips and notes', () => {
    const out = view()
    for (const g of ['Struk', 'Penilaian', 'Label tag', 'Kaki']) expect(out).toContain(`aria-label="${g}"`)
    expect(out).toContain('Halaman Struk Digital')
    expect(out).toContain('13/40')
    expect(out).toContain('{pelanggan}')
    expect(out).toContain('{sales}')
    expect(out).toContain('Mati: &quot;(boleh dikosongkan)&quot; tidak tampil di judul tag dan komentar.')
    expect(out).toContain('Mengubah label hanya mengganti kata')
    expect(out).toContain('Pengaturan › Dokumen')
    expect(out).toContain('Pratinjau (halaman asli, data contoh)')
    expect(out).toContain('Kembalikan default')
    expect((out.match(/role="switch"/g) ?? []).length).toBe(8) // seven page switches + Sudah dinilai
    expect(out).toContain('aria-label="Sudah dinilai"')
    expect(out).not.toContain('Belum disimpan')
  })
  it('takes chips from the server list and labels tag inputs by their default text', () => {
    expect(view({ placeholders: [] })).not.toContain('>{pelanggan}</span>')
    expect(view({ placeholders: ['{sales}'] })).not.toContain('>{pelanggan}</span>')
    expect(view({ placeholders: ['{sales}'] })).toContain('>{sales}</span>')
    const out = view()
    expect(out).toContain('aria-label="Label tag Kurang paham produk"')
    expect(out).not.toContain('aria-label="Label tag kurang_paham_produk"')
  })
  it('disables the inputs while saving, and dims both tag headings when tags are off', () => {
    const saving = view({ saving: true })
    expect(saving).toMatch(/aria-label="Judul struk"[^>]*disabled=""/)
    expect(saving).toMatch(/aria-label="Label tag Ramah"[^>]*disabled=""/)
    expect(view()).not.toMatch(/aria-label="Judul struk"[^>]*disabled=""/)
    const off = view({ draft: setSwitch(TEXT, 'showTags', false) })
    expect(off).toMatch(/opacity-45"[^>]*aria-label="Tag 1-3 bintang"/)
    expect(off).toMatch(/opacity-45"[^>]*aria-label="Tag 4-5 bintang"/)
    expect(view()).not.toMatch(/opacity-45"[^>]*aria-label="Tag 1-3 bintang"/)
  })
  it('hides the optional-hint note while that switch is on', () => {
    expect(view({ draft: setSwitch(TEXT, 'showOptionalHint', true) })).not.toContain('Mati:')
  })
  it('shows Belum disimpan and enables Simpan for a changed draft; disabled otherwise', () => {
    const changed = view({ draft: setText(TEXT, 'receiptTitle', 'Baru') })
    expect(changed).toContain('Belum disimpan')
    expect(changed).not.toMatch(/<button[^>]*disabled=""[^>]*>Simpan/)
    expect(view()).toMatch(/<button[^>]*disabled=""[^>]*>Simpan/)
  })
  it('renders the preview only in an iframe with an empty sandbox', () => {
    const out = view({ preview: { html: '<script>alert(1)</script>', updating: false, error: null } })
    expect(out).toContain('sandbox=""')
    expect(out).not.toContain('allow-')
    expect(out).toContain('title="Pratinjau halaman struk digital"')
    expect(out).toContain('srcDoc=')
    // the HTML is an escaped attribute value, never live markup
    expect(out).not.toContain('<script>')
  })
  it('shows Memperbarui while rendering and the server message for an invalid draft', () => {
    expect(view({ preview: { html: '<p>x</p>', updating: true, error: null } })).toContain('Memperbarui…')
    const bad = view({ preview: { html: '<p>x</p>', updating: false, error: 'Judul struk maksimal 40 karakter' } })
    expect(bad).toContain('Judul struk maksimal 40 karakter')
    expect(bad).toContain('<p>x</p>'.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
  })
  it('shows the stale notice with Muat ulang', () => {
    const out = view({ notice: { text: 'Pengaturan diubah orang lain. Muat ulang.', reload: true } })
    expect(out).toContain('Pengaturan diubah orang lain. Muat ulang.')
    expect(out).toContain('>Muat ulang<')
  })
  it('shows a retry card on a load error and a placeholder while loading', () => {
    expect(view({ loadError: 'boom' })).toContain('Coba lagi')
    expect(view({ loading: true, draft: {} as ReceiptPageText })).toContain('Memuat')
  })
})

describe('client receipt page methods (real client)', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const withFetch = async (res: Response, fn: (api: ReturnType<typeof createClient>, f: ReturnType<typeof vi.fn>) => Promise<void>) => {
    const f = vi.fn().mockResolvedValue(res)
    vi.stubGlobal('fetch', f)
    try { await fn(createClient({ baseUrl: 'http://x', getToken: () => 't' }), f) } finally { vi.unstubAllGlobals() }
  }
  it('GET returns the unwrapped settings', () => withFetch(json({ text: TEXT, defaults: TEXT, version: 2, isDefault: false, placeholders: [] }), async (api, f) => {
    const r = await api.getReceiptPageSettings()
    expect(r.version).toBe(2)
    expect(f.mock.calls[0][0]).toBe('http://x/api/v1/settings/receipt-page')
  }))
  it('PUT sends text and version', () => withFetch(json({ text: TEXT, defaults: TEXT, version: 3, isDefault: false, placeholders: [] }), async (api, f) => {
    await api.updateReceiptPageSettings(TEXT, 2)
    expect(f.mock.calls[0][1].method).toBe('PUT')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ text: TEXT, version: 2 })
  }))
  it('PUT maps 409 and 400 to ApiError with the server message', async () => {
    await withFetch(json({ error: 'Pengaturan diubah orang lain. Muat ulang.' }, 409), async (api) => {
      await expect(api.updateReceiptPageSettings(TEXT, 1)).rejects.toMatchObject({ status: 409, message: 'Pengaturan diubah orang lain. Muat ulang.' })
    })
    await withFetch(json({ error: 'Judul struk maksimal 40 karakter' }, 400), async (api) => {
      await expect(api.updateReceiptPageSettings(TEXT, 1)).rejects.toMatchObject({ status: 400, message: 'Judul struk maksimal 40 karakter' })
    })
  })
  it('preview POSTs text and rated and returns the html', () => withFetch(json({ html: '<p>x</p>' }), async (api, f) => {
    const r = await api.previewReceiptPage(TEXT, true)
    expect(r.html).toBe('<p>x</p>')
    expect(f.mock.calls[0][0]).toBe('http://x/api/v1/settings/receipt-page/preview')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ text: TEXT, rated: true })
  }))
  it('sales ratings keep tagLabels from the response', () => withFetch(json({ data: [], meta: {}, tagLabels: { ramah: 'Ramah & sopan' } }), async (api) => {
    expect((await api.listSalesRatings()).tagLabels).toEqual({ ramah: 'Ramah & sopan' })
  }))
})

describe('Performa Sales label source', () => {
  const row = {
    id: 'r1', stars: 5, tags: ['ramah', 'kurang_ramah', 'zzz'], comment: '', orderNumber: 'A1', businessDate: '2026-12-01',
    flagFast: false, flagSameNetwork: false,
  } as unknown as Parameters<typeof RatingsList>[0]['rows'][number]
  it('prefers the response labels, then the built-in map, then the code', () => {
    expect(ratingTagLabel('ramah', { ramah: 'Ramah & sopan' })).toBe('Ramah & sopan')
    expect(ratingTagLabel('cepat', { ramah: 'x' })).toBe('Cepat')
    expect(ratingTagLabel('zzz', {})).toBe('zzz')
    expect(ratingTagLabel('ramah')).toBe('Ramah')
  })
  it('RatingsList renders chips from tagLabels when present, else the existing map', () => {
    const withLabels = renderToStaticMarkup(<RatingsList rows={[row]} tagLabels={{ ramah: 'Ramah & sopan' }} loading={false} error={null} />)
    expect(withLabels).toContain('Ramah &amp; sopan')
    expect(withLabels).toContain('Kurang ramah')
    const without = renderToStaticMarkup(<RatingsList rows={[row]} loading={false} error={null} />)
    expect(without).toContain('>Ramah<')
  })
})
