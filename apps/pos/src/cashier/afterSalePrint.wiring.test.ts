import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// CashierScreen is too large to mount, so the after-sale print wiring is pinned from its source (identifiers, not lines).
const src = readFileSync(new URL('./CashierScreen.tsx', import.meta.url), 'utf8')
const between = (from: string, to: string): string => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))

describe('CashierScreen after-sale print wiring', () => {
  it('the sale handler prints automatically only through shouldAutoPrint -> runPrintJobs', () => {
    const sale = between('// Local BLE print', 'const runPrintJobs')
    expect(sale).toMatch(/shouldAutoPrint\(\s*settings\.receipt,\s*printer\.isPaired\s*\)/)
    expect(sale).toContain('runPrintJobs(')
    expect(sale).not.toMatch(/printer\s*\.\s*print(VoidSlip)?\(/)
  })

  it('handleReprint picks its jobs with manualPrintJobs from the pending first print of this sale', () => {
    const h = between('const handleReprint', 'Reprint a receipt kept on this tablet')
    expect(h).toContain('manualPrintJobs(')
    expect(h).toContain('pendingForSale')
    expect(src).toMatch(/pendingFirstPrint\?\.orderUuid\s*===\s*state\.lastOrderId/)
  })

  it('the void-only slip and both refund slips follow the switch through slipPrintMode', () => {
    const at = src.indexOf('printSlip: async')
    expect(at).toBeGreaterThan(-1)
    expect(src.slice(at, at + 700)).toContain('slipPrintMode(settings.receipt, printer.isPaired)')
    const cross = between('const crossRefund = useCrossOutletRefund', 'const handleRefundConfirm')
    expect(cross).toContain('slipPrintMode(settings.receipt, printer.isPaired)')
    expect(cross).toMatch(/slipMode === 'auto'/)
    const local = between('const handleRefundConfirm', 'A08: only called after')
    expect(local).toContain('slipPrintMode(settings.receipt, printer.isPaired)')
    expect(local).toMatch(/slipMode === 'auto'/)
    expect(local).toMatch(/slipMode === 'ask'/)
  })

  it('the pending first print is cleared on new sale, close and the back gesture', () => {
    expect(src).toMatch(/setPendingFirstPrint\(null\);\s*dispatch\(\{ type: 'RESET_SALE' \}\)/)
    expect(src).toMatch(/onClose=\{\(\) => \{\s*setPendingFirstPrint\(null\);\s*dispatch\(\{ type: 'CLOSE_SUCCESS' \}\)/)
    expect(src).toMatch(/'close-success'\)\s*\{\s*setPendingFirstPrint\(null\);\s*dispatch\(\{ type: 'CLOSE_SUCCESS' \}\)/)
  })
})
