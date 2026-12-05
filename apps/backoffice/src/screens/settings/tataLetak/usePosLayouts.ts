import { useCallback, useEffect, useRef, useState } from 'react'
import type { Outlet, PosLayout, ProductListFilter } from '@mandalika/api'
import { api } from '../../../api'
import { loadAllProducts } from '../../../lib/loadAll'
import type { LayoutCatalog } from './layoutEditor'

export interface PosLayoutsData {
  layouts: PosLayout[]
  outlets: Outlet[]
  catalog: LayoutCatalog
  loaded: boolean
  loadError: string | null
  /** Fetches everything again and returns the fresh layouts (null when the fetch failed). */
  reload: () => Promise<PosLayout[] | null>
}

const EMPTY_CATALOG: LayoutCatalog = { categories: [], products: [] }

// The server reads ?outletId=all as the cross-outlet scope; the typed filter omits it, so it is passed through a cast.
const ALL_OUTLETS = { outletId: 'all' } as unknown as ProductListFilter

/** Loads layouts, outlets and the unscoped catalogue (paused products included) once, and again on `reload`.
 *  Mirrors struk/useReceiptTemplates: no polling, the draft lives in the editor. */
export function usePosLayouts(): PosLayoutsData {
  const [layouts, setLayouts] = useState<PosLayout[]>([])
  const [outlets, setOutlets] = useState<Outlet[]>([])
  const [catalog, setCatalog] = useState<LayoutCatalog>(EMPTY_CATALOG)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const alive = useRef(true)

  const reload = useCallback(async (): Promise<PosLayout[] | null> => {
    try {
      const [l, o, categories, products] = await Promise.all([
        api.listPosLayouts(),
        api.listOutlets(),
        api.listCategories(),
        // No `active` filter: every product and variant, paused ones too (R-3).
        loadAllProducts((page, limit) => api.listProducts(page, limit, ALL_OUTLETS)),
      ])
      if (!alive.current) return null
      setLayouts(l)
      setOutlets(o)
      setCatalog({ categories, products })
      setLoaded(true)
      setLoadError(null)
      return l
    } catch (e: unknown) {
      if (alive.current) setLoadError(e instanceof Error ? e.message : 'Gagal memuat tata letak.')
      return null
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void reload()
    return () => {
      alive.current = false
    }
  }, [reload])

  return { layouts, outlets, catalog, loaded, loadError, reload }
}
