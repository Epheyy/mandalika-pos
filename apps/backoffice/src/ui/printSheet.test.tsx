import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrintSheetContent, markPrinting, runPrint } from './PrintSheet'
import { StockSheetTable, DocumentSheetTable, SheetFooter } from '../screens/stockio/SheetTables'

function fakeWindow() {
  let handler: (() => void) | undefined
  const win = {
    print: vi.fn(),
    addEventListener: vi.fn((_t: string, h: () => void) => { handler = h }),
    removeEventListener: vi.fn(),
  }
  return { win, fire: () => handler?.() }
}

describe('runPrint', () => {
  it('prints once and calls onDone on afterprint', () => {
    const { win, fire } = fakeWindow()
    const onDone = vi.fn()
    runPrint(win, onDone)
    expect(win.print).toHaveBeenCalledTimes(1)
    expect(win.addEventListener).toHaveBeenCalledWith('afterprint', expect.any(Function))
    expect(onDone).not.toHaveBeenCalled()
    fire()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('registers the listener before printing and the cleanup removes it', () => {
    const { win } = fakeWindow()
    const order: string[] = []
    win.addEventListener.mockImplementation(() => { order.push('listen') })
    win.print.mockImplementation(() => { order.push('print') })
    const stop = runPrint(win, () => {})
    expect(order).toEqual(['listen', 'print'])
    stop()
    expect(win.removeEventListener).toHaveBeenCalledWith('afterprint', expect.any(Function))
  })
})

describe('markPrinting', () => {
  it('adds and removes the printing-sheet body class', () => {
    const classes = new Set<string>()
    const body = { classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c) } }
    markPrinting(body, true)
    expect([...classes]).toEqual(['printing-sheet'])
    markPrinting(body, false)
    expect(classes.size).toBe(0)
  })
})

describe('sheet markup', () => {
  it('renders title, subtitle and children', () => {
    const html = renderToStaticMarkup(<PrintSheetContent title="Lembar Hitung Stok" subtitle="Outlet BSD"><p>isi</p></PrintSheetContent>)
    expect(html).toContain('Lembar Hitung Stok')
    expect(html).toContain('Outlet BSD')
    expect(html).toContain('<p>isi</p>')
  })

  it('renders the stock sheet columns, rows and blank fisik cells', () => {
    const html = renderToStaticMarkup(
      <StockSheetTable rows={[{ product: 'Parfum A', size: '50ml', sku: 'SKU-A', stock: 7, lastCounted: 'Belum pernah' }]} />,
    )
    for (const h of ['Produk', 'Ukuran', 'SKU', 'Stok kini', 'Terakhir dihitung', 'Fisik', 'Catatan']) expect(html).toContain(`>${h}<`)
    expect(html).toContain('Parfum A')
    expect(html).toContain('Belum pernah')
    expect(html).toContain('<thead>')
  })

  it('renders the document sheet columns and the footer', () => {
    const html = renderToStaticMarkup(
      <>
        <DocumentSheetTable rows={[{ product: 'A', size: '50ml', sku: '—', direction: 'Masuk', reason: 'Rusak', qty: 3, note: '' }]} />
        <SheetFooter />
      </>,
    )
    for (const h of ['Produk', 'Ukuran', 'SKU', 'Arah', 'Alasan', 'Qty', 'Catatan', 'Cek']) expect(html).toContain(`>${h}<`)
    expect(html).toContain('Dihitung oleh: ________')
    expect(html).toContain('Diperiksa oleh: ________')
  })
})
