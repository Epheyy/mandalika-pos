import { describe, expect, it } from 'vitest'
import { installStagingMarker, resolveAppEnv, STAGING_TITLE_PREFIX, titleFor } from './appEnv'

function fakeDoc(title: string) {
  const added: Array<{ id: string; textContent: string | null; aria: Record<string, string> }> = []
  return {
    added,
    doc: {
      title,
      body: { appendChild: (n: unknown) => added.push(n as (typeof added)[number]) },
      createElement: () => {
        const aria: Record<string, string> = {}
        return { id: '', textContent: null as string | null, aria, setAttribute: (k: string, v: string) => { aria[k] = v }, style: { cssText: '' } }
      },
      getElementById: (id: string) => added.find((n) => n.id === id) ?? null,
    },
  }
}

describe('appEnv', () => {
  it('only the exact value staging is staging', () => {
    expect(resolveAppEnv('staging')).toBe('staging')
    expect(resolveAppEnv(undefined)).toBe('production')
    expect(resolveAppEnv('')).toBe('production')
    expect(resolveAppEnv('production')).toBe('production')
    expect(resolveAppEnv('Staging')).toBe('production')
    expect(resolveAppEnv(' staging ')).toBe('staging')
  })

  it('prefixes the title once on staging and never in production', () => {
    expect(titleFor('production', 'Mandalika POS')).toBe('Mandalika POS')
    expect(titleFor('staging', 'Mandalika POS')).toBe(STAGING_TITLE_PREFIX + 'Mandalika POS')
    expect(titleFor('staging', STAGING_TITLE_PREFIX + 'Mandalika POS')).toBe(STAGING_TITLE_PREFIX + 'Mandalika POS')
  })

  it('installs the marker once on staging', () => {
    const { doc, added } = fakeDoc('Kasir')
    installStagingMarker(doc, 'staging')
    installStagingMarker(doc, 'staging')
    expect(doc.title).toBe(STAGING_TITLE_PREFIX + 'Kasir')
    expect(added).toHaveLength(1)
    expect(added[0].textContent).toBe('STAGING')
    expect(added[0].aria['aria-hidden']).toBe('true')
  })

  it('does nothing in production', () => {
    const { doc, added } = fakeDoc('Kasir')
    installStagingMarker(doc, 'production')
    expect(doc.title).toBe('Kasir')
    expect(added).toHaveLength(0)
  })
})
