/** Money for a stat tile: Rp and the digits split by a plain space (not the formatter's no-break one), so a long amount wraps instead of overflowing. */
export const wrapMoney = (text: string) => text.replace(/^(\S+)\s+/, '$1 ')
