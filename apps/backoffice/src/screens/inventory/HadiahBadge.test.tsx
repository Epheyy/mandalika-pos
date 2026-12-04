import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { HadiahBadge } from './HadiahBadge'

const html = (isGiveaway: boolean, isSpinPrize: boolean) =>
  renderToStaticMarkup(<HadiahBadge m={{ isGiveaway, isSpinPrize }} />)

describe('HadiahBadge', () => {
  it('labels a spin wheel prize "Hadiah spin wheel", never "Hadiah" alone', () => {
    const out = html(false, true)
    expect(out).toContain('Hadiah spin wheel')
    expect(out).not.toMatch(/>Hadiah</)
  })
  it('labels the per-sale giveaway "Hadiah"', () => {
    expect(html(true, false)).toMatch(/>Hadiah</)
  })
  it('renders nothing for an ordinary row', () => {
    expect(html(false, false)).toBe('')
  })
})
