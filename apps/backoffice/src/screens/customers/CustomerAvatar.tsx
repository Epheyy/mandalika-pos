export function CustomerAvatar({ name, large = false }: { name: string; large?: boolean }) {
  const words = name.trim().split(/\s+/)
  const initials = [words[0], ...(words.length > 1 ? [words[words.length - 1]] : [])]
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase('id-ID')
  return (
    <span aria-hidden className={'inline-flex shrink-0 items-center justify-center rounded-full bg-paper-1 font-semibold text-brand-strong ' +
      (large ? 'size-12 text-base' : 'size-9 text-xs')}>{initials}</span>
  )
}
