import { describe, expect, it } from 'vitest'
import { isFirstManualPrintPending, manualPrintJobs, printButtonLabel, shouldAutoPrint, slipPrintMode } from './afterSalePrint'

describe('shouldAutoPrint', () => {
  it.each([[true, true], [false, false], [undefined, false], [null, false]] as const)('autoPrint %s with a printer -> %s', (autoPrint, want) => {
    expect(shouldAutoPrint({ autoPrint }, true)).toBe(want)
  })
  it('never auto-prints without a paired printer', () => {
    expect(shouldAutoPrint({ autoPrint: true }, false)).toBe(false)
  })
  it('treats missing receipt settings as OFF', () => {
    expect(shouldAutoPrint(undefined, true)).toBe(false)
    expect(shouldAutoPrint(null, true)).toBe(false)
  })
})

describe('isFirstManualPrintPending', () => {
  it('is owed only with a printer and auto-print not ON', () => {
    expect(isFirstManualPrintPending({ autoPrint: false }, true)).toBe(true)
    expect(isFirstManualPrintPending({}, true)).toBe(true)
    expect(isFirstManualPrintPending({ autoPrint: null }, true)).toBe(true)
    expect(isFirstManualPrintPending({ autoPrint: true }, true)).toBe(false)
    expect(isFirstManualPrintPending({ autoPrint: false }, false)).toBe(false)
  })
})

describe('manualPrintJobs', () => {
  it('first press of a void-and-replace sale: void slip then receipt', () => {
    expect(manualPrintJobs(true, true)).toEqual(['voidSlip', 'receipt'])
  })
  it('first press of a normal sale: receipt only', () => {
    expect(manualPrintJobs(true, false)).toEqual(['receipt'])
  })
  it('later presses are receipt only, even for void-and-replace', () => {
    expect(manualPrintJobs(false, true)).toEqual(['receipt'])
    expect(manualPrintJobs(false, false)).toEqual(['receipt'])
  })
})

describe('slipPrintMode', () => {
  it('no printer paired: none, whatever the switch says', () => {
    for (const autoPrint of [true, false, undefined, null]) expect(slipPrintMode({ autoPrint }, false)).toBe('none')
  })
  it('paired and explicitly ON: auto', () => {
    expect(slipPrintMode({ autoPrint: true }, true)).toBe('auto')
  })
  it.each([[false], [undefined], [null]] as const)('paired and autoPrint %s: ask', (autoPrint) => {
    expect(slipPrintMode({ autoPrint }, true)).toBe('ask')
  })
  it('missing settings: ask when paired', () => {
    expect(slipPrintMode(undefined, true)).toBe('ask')
  })
})

describe('printButtonLabel', () => {
  it('reads Cetak Struk until the first print, then Cetak Ulang Struk', () => {
    expect(printButtonLabel(true)).toBe('Cetak Struk')
    expect(printButtonLabel(false)).toBe('Cetak Ulang Struk')
  })
})
