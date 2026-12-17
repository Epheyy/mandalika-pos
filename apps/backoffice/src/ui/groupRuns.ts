/** Runs of adjacent visible columns that share a group (columns without one are their own run). */
export function groupRuns(cols: readonly { id: string; group?: string }[]): { label: string | null; span: number }[] {
  const runs: { label: string | null; span: number }[] = []
  for (const c of cols) {
    const last = runs[runs.length - 1]
    if (c.group && last && last.label === c.group) last.span += 1
    else runs.push({ label: c.group ?? null, span: 1 })
  }
  return runs
}
