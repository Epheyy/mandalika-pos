import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// A Manajer with no outlet choice is scoped by the server to their home outlet, so an export named from the raw
// switcher choice (useOutlet().outletId) reads "semua-outlet" over one outlet's data. Export scopes go through
// exportScopeOf (lib/outletCoverage.ts) with the ACTIVE outlet id.
const SRC = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : []
  })
}

function offendersOf(match: (line: string) => boolean, skip: (file: string) => boolean = () => false): string[] {
  const offenders: string[] = []
  for (const file of sources(decodeURIComponent(SRC))) {
    if (skip(file.replace(/\\/g, '/'))) continue
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (match(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`)
    })
  }
  return offenders
}

describe('export outlet scope', () => {
  it("spells 'semua-outlet' only in exportScopeOf", () => {
    expect(offendersOf((l) => /['"`]semua-outlet['"`]/.test(l), (f) => f.endsWith('lib/outletCoverage.ts'))).toEqual([])
  })

  it('never names an export scope from the raw outlet choice', () => {
    expect(offendersOf((l) => /exportScopeOf\(\s*outletId\b/.test(l))).toEqual([])
  })
})
