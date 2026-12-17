/** A blank approval is not zero. Only an explicit zero omits that variant from the transfer. */
export function quantityError(value: string, requested?: number): string | undefined {
  const n = Number(value)
  const whole = /^\d+$/.test(value) && Number.isSafeInteger(n)
  if (requested === undefined) return whole && n > 0 ? undefined : 'Isi bilangan bulat minimal 1.'
  return whole && n <= requested ? undefined : `Isi bilangan bulat dari 0 hingga ${requested}.`
}
