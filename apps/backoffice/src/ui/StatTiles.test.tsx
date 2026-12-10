import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StatTiles } from './StatTiles'
import { wrapMoney } from './wrapMoney'

describe('StatTiles', () => {
  it('lets a long value wrap and keeps the tile inside its grid cell', () => {
    const out = renderToStaticMarkup(<StatTiles tiles={[{ label: 'Total', value: 'Rp 16.939.000' }]} />)
    expect(out).toContain('min-w-0')
    expect(out).toContain('break-words')
    expect(out).toContain('tabular-nums')
  })
  it('replaces the auto-fit columns when columns is given, and names the list', () => {
    const out = renderToStaticMarkup(<StatTiles label="Ringkasan" columns="grid-cols-2 lg:grid-cols-4" tiles={[{ label: 'A', value: '1' }]} />)
    expect(out).toContain('aria-label="Ringkasan"')
    expect(out).toContain('grid-cols-2 lg:grid-cols-4')
    expect(out).not.toContain('auto-fit')
  })
  it('names the list by a visible heading when labelledBy is given', () => {
    const out = renderToStaticMarkup(<StatTiles labelledBy="h1" tiles={[{ label: 'A', value: '1' }]} />)
    expect(out).toContain('role="group" aria-labelledby="h1"')
  })
  it('keys on id so two tiles can share a label', () => {
    const out = renderToStaticMarkup(<StatTiles tiles={[{ id: 'a', label: 'Lain-lain', value: '1' }, { id: 'b', label: 'Lain-lain', value: '2' }]} />)
    expect(out.match(/Lain-lain/g)).toHaveLength(2)
  })
  it('wrapMoney swaps the no-break space for a plain one', () => {
    expect(wrapMoney('Rp\u00a016.939.000')).toBe('Rp 16.939.000')
    expect(wrapMoney('-Rp\u00a01.500')).toBe('-Rp 1.500')
  })
})
