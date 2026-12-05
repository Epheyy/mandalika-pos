/** The cart column is always present on sm+ widths; on phones it appears only once the cart has items. */
export function cartColumnShown(isWide: boolean, totalCartItems: number): boolean {
  return isWide || totalCartItems > 0
}

/** The empty-cart customer chip and held-orders button stay in the catalogue only where the cart column is hidden. */
export function catalogTopSlotShown(isWide: boolean, totalCartItems: number): boolean {
  return !isWide && totalCartItems === 0
}
