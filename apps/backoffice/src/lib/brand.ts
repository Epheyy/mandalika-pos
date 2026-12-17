// Hoisted once: Intl constructors allocate locale-data tables per call.
const IDR_FORMAT = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

export type BrandId = 'mandalika' | 'flamboyan' | 'performance'
export const DEFAULT_BRAND: BrandId = 'mandalika'

/** A brand's name and logo. The Backoffice palette and font are the same for every brand. */
export interface BrandSkin {
  id: BrandId
  name: string
  tagline: string
  logo: string
  logoUrl: string
}

export const BRAND_SKINS: Readonly<Record<BrandId, BrandSkin>> = {
  mandalika: {
    id: 'mandalika',
    name: 'Mandalika',
    tagline: 'Your Scent, Your Statement',
    logo: 'M',
    // tests/browser/serve-app.mjs rewrites this exact literal: keep it verbatim.
    logoUrl:
      'https://mandalikaperfume.co.id/wp-content/uploads/2025/02/GOLD-Tanpa-Text-Bawah.png',
  },
  flamboyan: {
    id: 'flamboyan',
    name: 'Flamboyan',
    tagline: '',
    logo: 'F',
    logoUrl: '/brands/flamboyan-logo-240.webp',
  },
  performance: {
    id: 'performance',
    name: 'Performance Perfume',
    tagline: '',
    logo: 'P',
    logoUrl: '/brands/performance-logo-240.webp',
  },
}

/** Resolve a VITE_BRAND value; unknown or empty falls back to Mandalika. */
export function resolveBrand(raw: string | undefined): BrandSkin {
  const key = (raw ?? '').trim().toLowerCase()
  return key in BRAND_SKINS ? BRAND_SKINS[key as BrandId] : BRAND_SKINS[DEFAULT_BRAND]
}

const skin = resolveBrand(import.meta.env.VITE_BRAND)

/** What the screens read: the brand's name and logo, and the money formatting. */
export const BRAND = {
  id: skin.id,
  name: skin.name,
  tagline: skin.tagline,
  logo: skin.logo,
  logoUrl: skin.logoUrl,

  currency: {
    code: 'IDR',
    symbol: 'Rp',
    locale: 'id-ID',
    format: (amount: number) => IDR_FORMAT.format(amount),
  },
}
