import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '@mandalika/api'
import { BxgyRewardModal, type BxgyRewardPick } from './BxgyRewardModal'

// No DOM in this package's vitest env: seed the single useState (the picks) and read the rendered tree directly.
const seeded = vi.hoisted(() => ({ picks: [] as unknown[] }))
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useState: (init: unknown) => [seeded.picks ?? init, vi.fn()] }))

type Promotion = components['schemas']['Promotion']
type Product = components['schemas']['Product']

const promo = { id: 'S', name: 'Roda Hadiah', type: 'spin_wheel' } as Promotion
const product = (id: string, stock: number): Product => ({ id, name: id, brand: '', categoryId: '', isFeatured: false, isFavourite: false,
  isActive: true, createdAt: '', variants: [{ size: 'M', price: 100000, stock, sku: id }] })
const options = [
  { productId: 'a', productName: 'a', variantSize: 'M', fullPrice: 100000, net: 0 },
  { productId: 'b', productName: 'b', variantSize: 'M', fullPrice: 100000, net: 0 },
]
const pick = (id: string): BxgyRewardPick => ({ productId: id, productName: id, variantSize: 'M', net: 0 })

function find(node: ReactNode, pred: (e: ReactElement<Record<string, unknown>>) => boolean, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) node.forEach((n) => find(n, pred, out))
  else if (isValidElement(node)) {
    const el = node as ReactElement<Record<string, unknown>>
    if (pred(el)) out.push(el)
    find(el.props.children as ReactNode, pred, out)
  }
  return out
}
const text = (n: ReactNode): string => (Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? text((n as ReactElement<{ children?: ReactNode }>).props.children) : '')

describe('BxgyRewardModal spin mode', () => {
  const base = { promo, options, due: 2, stockProducts: [product('a', 5), product('b', 0)], onConfirm: vi.fn(), onCancel: vi.fn(), inline: true }
  beforeEach(() => { seeded.picks = []; base.onConfirm.mockClear() })

  it('Tanpa hadiah confirms the current picks (1 of due 2) when allowFewer', () => {
    seeded.picks = [pick('a')]
    const tree = BxgyRewardModal({ ...base, allowFewer: true, title: 'Hadiah Spin Wheel · 2 putaran' })
    const btn = find(tree, (e) => text(e.props.children as ReactNode) === 'Tanpa hadiah' && typeof e.props.onClick === 'function')
    expect(btn).toHaveLength(1)
    ;(btn[0].props.onClick as () => void)()
    expect(base.onConfirm).toHaveBeenCalledWith([pick('a')])
    const apply = find(tree, (e) => text(e.props.children as ReactNode) === 'Terapkan')[0]
    expect(apply.props.disabled).toBe(false)
  })
  it('without allowFewer there is no Tanpa hadiah and Terapkan needs exactly due picks', () => {
    seeded.picks = [pick('a')]
    const tree = BxgyRewardModal(base)
    expect(find(tree, (e) => text(e.props.children as ReactNode) === 'Tanpa hadiah')).toHaveLength(0)
    expect(find(tree, (e) => text(e.props.children as ReactNode) === 'Terapkan')[0].props.disabled).toBe(true)
  })
  it('shows the custom title and the out-of-stock prize button is disabled', () => {
    const html = renderToStaticMarkup(BxgyRewardModal({ ...base, allowFewer: true, title: 'Hadiah Spin Wheel · 2 putaran' }))
    expect(html).toContain('Hadiah Spin Wheel · 2 putaran')
    expect(html).not.toContain('Pilih Hadiah')
    const tree = BxgyRewardModal({ ...base, allowFewer: true })
    const plus = (id: string) => find(tree, (e) => e.props['aria-label'] === `Tambah ${id} · M`)[0]
    expect(plus('a').props.disabled).toBe(false)
    expect(plus('b').props.disabled).toBe(true)
  })
  it('keeps the existing title when none is given', () => {
    expect(renderToStaticMarkup(BxgyRewardModal(base))).toContain('Pilih Hadiah')
  })
  it('subtracts the prize units already placed from the stock cap', () => {
    const tree = BxgyRewardModal({ ...base, allowFewer: true, reserved: { 'a|M': 5 } })
    const plus = find(tree, (e) => e.props['aria-label'] === 'Tambah a · M')[0]
    expect(plus.props.disabled).toBe(true)
    const part = BxgyRewardModal({ ...base, allowFewer: true, reserved: { 'a|M': 4 } })
    expect(find(part, (e) => e.props['aria-label'] === 'Tambah a · M')[0].props.disabled).toBe(false)
  })
  it('shows stock minus the reserved units in the stock text', () => {
    const html = renderToStaticMarkup(BxgyRewardModal({ ...base, allowFewer: true, reserved: { 'a|M': 2 } }))
    expect(html).toContain('Stok tersedia: 3 unit')
  })
  it('never shows negative stock when more is reserved than on hand', () => {
    const html = renderToStaticMarkup(BxgyRewardModal({ ...base, allowFewer: true, reserved: { 'a|M': 7 } }))
    expect(html).toContain('Stok 0')
    expect(html).not.toContain('Stok -')
  })
})
