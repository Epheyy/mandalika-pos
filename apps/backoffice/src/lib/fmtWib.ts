const jakarta = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** The tablet, server and reviewer may all be in different zones. */
export function fmtWib(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso
  const parts = Object.fromEntries(jakarta.formatToParts(date).map(part => [part.type, part.value]))
  return `${parts.day} ${parts.month} ${parts.year} · ${parts.hour}:${parts.minute}`
}
