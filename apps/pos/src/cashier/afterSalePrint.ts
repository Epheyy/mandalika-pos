// What prints after a sale. The Backoffice switch "Cetak struk otomatis" (receipt.autoPrint) decides:
// only an explicit `true` is ON; absent, null or false is OFF. With it OFF the sale prints nothing by
// itself and the success panel's print button runs what auto-print would have (the void slip too).

export type PrintJob = 'voidSlip' | 'receipt'

type AutoPrintSetting = { autoPrint?: boolean | null } | null | undefined

/** Auto-print after the sale: switch explicitly ON and a printer paired. */
export function shouldAutoPrint(receipt: AutoPrintSetting, isPaired: boolean): boolean {
  return isPaired && receipt?.autoPrint === true
}

/** Slips saved by an action (void-only, refund): print by itself, offer a print, or stay silent. */
export type SlipPrintMode = 'auto' | 'ask' | 'none'
export function slipPrintMode(receipt: AutoPrintSetting, isPaired: boolean): SlipPrintMode {
  if (!isPaired) return 'none'
  return shouldAutoPrint(receipt, isPaired) ? 'auto' : 'ask'
}

/** The first manual press is still owed when a printer is paired but auto-print did not run. */
export function isFirstManualPrintPending(receipt: AutoPrintSetting, isPaired: boolean): boolean {
  return isPaired && !shouldAutoPrint(receipt, isPaired)
}

/** Jobs the success panel's print button runs: first press = the auto-print sequence, later presses = receipt only. */
export function manualPrintJobs(firstPress: boolean, isVoidAndReplace: boolean): PrintJob[] {
  return firstPress && isVoidAndReplace ? ['voidSlip', 'receipt'] : ['receipt']
}

export const PRINT_FIRST_LABEL = 'Cetak Struk'
export const PRINT_AGAIN_LABEL = 'Cetak Ulang Struk'
export function printButtonLabel(firstPress: boolean): string {
  return firstPress ? PRINT_FIRST_LABEL : PRINT_AGAIN_LABEL
}
