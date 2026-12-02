import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type ReceiptLink } from '@mandalika/api'
import { WA_NOT_SYNCED, WA_OFFLINE, WA_PHONE_BAD, WA_PHONE_REQUIRED, WA_STORED_EXPIRED, WA_STORED_MISSING, createWaLink, storedPhoneRefusal, waRecipientArgs, WA_SERVER_TYPE_PHONE, WA_SERVER_PHONE_MISSING, openWhatsApp, waBlockReason, waErrorMessage } from './sendWaReceipt'

const LINK: ReceiptLink = { url: 'https://x/r/t', message: 'Halo', waUrl: 'https://wa.me/628123456789?text=Halo', expiresAt: '2026-12-04T00:00:00Z', phoneMasked: '****6789' }
const base = { isOnline: true, phone: '0812 3456 789', allowEmptyPhone: false }

describe('waBlockReason', () => {
  it('blocks offline first', () => expect(waBlockReason({ ...base, isOnline: false })).toBe(WA_OFFLINE))
  it('requires a phone unless the order has a customer', () => {
    expect(waBlockReason({ ...base, phone: ' ' })).toBe(WA_PHONE_REQUIRED)
    expect(waBlockReason({ ...base, phone: '', allowEmptyPhone: true })).toBeNull()
  })
  it('rejects a number the server would reject', () => expect(waBlockReason({ ...base, phone: '123' })).toBe(WA_PHONE_BAD))
  it('accepts a good local number', () => expect(waBlockReason(base)).toBeNull())
})

describe('createWaLink', () => {
  it('offline: sends nothing', async () => {
    const api = { createReceiptLink: vi.fn() }
    const r = await createWaLink(api, { orderUuid: 'u1' }, { ...base, isOnline: false })
    expect(r).toEqual({ ok: false, error: WA_OFFLINE, notSynced: false })
    expect(api.createReceiptLink).not.toHaveBeenCalled()
  })
  it('bad phone: sends nothing', async () => {
    const api = { createReceiptLink: vi.fn() }
    expect((await createWaLink(api, { orderUuid: 'u1' }, { ...base, phone: 'abc' })).ok).toBe(false)
    expect(api.createReceiptLink).not.toHaveBeenCalled()
  })
  it('passes target, phone and deviceId', async () => {
    const api = { createReceiptLink: vi.fn().mockResolvedValue(LINK) }
    const r = await createWaLink(api, { orderUuid: 'u1' }, { ...base, deviceId: 'dev-1' })
    expect(r).toEqual({ ok: true, link: LINK })
    expect(api.createReceiptLink).toHaveBeenCalledWith({ orderUuid: 'u1', phone: '0812 3456 789', deviceId: 'dev-1' })
  })
  it('empty phone is omitted so the server uses the customer number', async () => {
    const api = { createReceiptLink: vi.fn().mockResolvedValue(LINK) }
    await createWaLink(api, { orderId: 'o1' }, { isOnline: true, phone: '', allowEmptyPhone: true })
    expect(api.createReceiptLink).toHaveBeenCalledWith({ orderId: 'o1' })
  })
  it('409 maps to the not-synced copy and flags it', async () => {
    const api = { createReceiptLink: vi.fn().mockRejectedValue(new ApiError(409, 'Order belum tersinkron')) }
    expect(await createWaLink(api, { orderUuid: 'u1' }, base)).toEqual({ ok: false, error: WA_NOT_SYNCED, notSynced: true })
  })
  it('any other 409 shows the server message and is not retryable', async () => {
    const msg = 'Struk digital hanya untuk pesanan yang selesai.'
    const api = { createReceiptLink: vi.fn().mockRejectedValue(new ApiError(409, msg)) }
    expect(await createWaLink(api, { orderId: 'o1' }, base)).toEqual({ ok: false, error: msg, notSynced: false })
  })
})

describe('waErrorMessage', () => {
  it('429 uses Retry-After', () => expect(waErrorMessage(new ApiError(429, 'x', 'http', undefined, 12000))).toBe('Terlalu banyak permintaan. Coba lagi dalam 12 detik.'))
  it('429 without Retry-After', () => expect(waErrorMessage(new ApiError(429, 'x'))).toContain('Coba lagi nanti'))
  it('400 keeps the server text', () => expect(waErrorMessage(new ApiError(400, 'Nomor tidak valid'))).toBe('Nomor tidak valid'))
  it('network failure reads as offline', () => expect(waErrorMessage(new ApiError(0, 'fail', 'network'))).toBe(WA_OFFLINE))
})

describe('openWhatsApp', () => {
  it('opens the wa.me url with the _system target', () => {
    const open = vi.fn()
    openWhatsApp(LINK, open)
    expect(open).toHaveBeenCalledWith(LINK.waUrl, '_system')
  })
})

describe('storedPhoneRefusal', () => {
  it('maps the two server 400 texts to cashier copy', () => {
    expect(storedPhoneRefusal(new ApiError(400, 'Ketik nomor WhatsApp pelanggan.'))).toBe(WA_STORED_EXPIRED)
    expect(storedPhoneRefusal(new ApiError(400, 'Nomor WhatsApp wajib diisi'))).toBe(WA_STORED_MISSING)
  })
  it('null for another 400, a 409 with the same text, or a non-ApiError', () => {
    expect(storedPhoneRefusal(new ApiError(400, 'Nomor tidak valid'))).toBeNull()
    expect(storedPhoneRefusal(new ApiError(409, 'Ketik nomor WhatsApp pelanggan.'))).toBeNull()
    expect(storedPhoneRefusal(new Error('Ketik nomor WhatsApp pelanggan.'))).toBeNull()
  })
})

describe('createWaLink stored-number refusal', () => {
  it('stored mode (no phone): a refusal is flagged with the cashier copy', async () => {
    const api = { createReceiptLink: vi.fn().mockRejectedValue(new ApiError(400, 'Ketik nomor WhatsApp pelanggan.')) }
    expect(await createWaLink(api, { orderId: 'o1' }, { isOnline: true, phone: '', allowEmptyPhone: true }))
      .toEqual({ ok: false, error: WA_STORED_EXPIRED, notSynced: false, storedRefused: true })
    expect(api.createReceiptLink).toHaveBeenCalledWith({ orderId: 'o1' })
  })
  it('typed phone: the server 400 keeps its own text, no mode switch', async () => {
    const api = { createReceiptLink: vi.fn().mockRejectedValue(new ApiError(400, 'Nomor WhatsApp wajib diisi')) }
    expect(await createWaLink(api, { orderId: 'o1' }, { isOnline: true, phone: '0812 3456 789', allowEmptyPhone: true }))
      .toEqual({ ok: false, error: 'Nomor WhatsApp wajib diisi', notSynced: false })
  })
})

describe('waRecipientArgs', () => {
  it('stored mode sends no phone and allows the blank', () => {
    expect(waRecipientArgs('stored', '0812 3456 789')).toEqual({ phone: '', allowEmptyPhone: true })
  })
  it('typed mode sends the typed number and never allows a blank (no fallback to the stored number)', () => {
    expect(waRecipientArgs('typed', ' ')).toEqual({ phone: ' ', allowEmptyPhone: false })
    expect(waBlockReason({ isOnline: true, ...waRecipientArgs('typed', '') })).toBe(WA_PHONE_REQUIRED)
    expect(waRecipientArgs('typed', '0813')).toEqual({ phone: '0813', allowEmptyPhone: false })
  })
})

describe('sheet wiring and server texts (source pins)', () => {
  it('the sheet builds every request from waRecipientArgs and drops the old link on a stored refusal', () => {
    const src = readFileSync(new URL('./WaReceiptSheet.tsx', import.meta.url), 'utf8')
    expect(src).toContain('...waRecipientArgs(mode, phone)')
    expect(src).toMatch(/if \(r\.storedRefused\) \{[^}]*setMode\('typed'\)[^}]*setLink\(null\)/)
    expect(src).toContain('data-testid="wa-sent-to">Dikirim ke {link.phoneMasked}')
  })
  it('the backend still answers with the two texts the sheet matches', () => {
    const go = readFileSync(new URL('../../../../../backend/internal/handlers/receipt_links.go', import.meta.url), 'utf8')
    expect(go).toContain(`"${WA_SERVER_TYPE_PHONE}"`)
    expect(go).toContain(`"${WA_SERVER_PHONE_MISSING}"`)
  })
})
