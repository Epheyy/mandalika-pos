import type { ReactNode } from 'react'
import type { Category } from '@mandalika/api'
import { Plus } from 'lucide-react'
import { useAuth } from '../../auth'
import { canEditCatalogue } from '../../lib/navAccess'
import { countLabel } from '../../lib/countLabel'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { Button } from '../../ui/Button'
import { ExportButton } from '../../ui/ExportButton'
import { PageHeader } from '../../ui/PageHeader'
import { CatalogueLockedNote } from './CatalogueLockedNote'
import { CategoriesTable } from './CategoriesTable'
import { CategoryFormModal } from './CategoryFormModal'
import { DeleteConfirmDialog } from './DeleteConfirmDialog'
import { useCategoryCounts, useCategoryManager } from './useCategories'

interface CategoriesViewProps {
  categories: Category[]
  loading: boolean
  error: string | null
  refetch: () => Promise<void>
  tabs: ReactNode
}

export function CategoriesView({ categories, loading, error, refetch, tabs }: CategoriesViewProps) {
  const { user } = useAuth()
  const catalogueLocked = !canEditCatalogue(user)
  const manager = useCategoryManager(refetch)
  const counts = useCategoryCounts(categories)

  // #28: the confirm names how many products use the category (unknown or zero says nothing).
  const deletingCount = manager.deleting ? (counts[manager.deleting.id] ?? 0) : 0

  // A failed load with nothing to show must not read as "0 kategori".
  const failed = !!error && categories.length === 0

  const exportCategories = () =>
    exportToCSV(
      categories.map((c) => ({ Nama: c.name, Deskripsi: c.description || '', Urutan: c.sortOrder || 0 })),
      buildExportName('kategori', []),
    )

  return (
    <>
      <PageHeader
        title="Produk"
        meta={loading || failed ? undefined : countLabel(categories.length, 'kategori')}
        subtitle="Kelompok untuk mengurutkan dan menyaring produk."
        tabs={tabs}
        actions={
          <>
            <ExportButton rowCount={categories.length} filterSummary={[]} onExport={exportCategories} disabled={categories.length === 0} />
            {!catalogueLocked && (
              <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={manager.openNew}>
                Tambah
              </Button>
            )}
          </>
        }
      />
      {catalogueLocked && <CatalogueLockedNote />}
      <CategoriesTable
        categories={categories}
        titleCount={loading || failed ? undefined : categories.length}
        counts={counts}
        loading={loading && categories.length === 0}
        error={error ? 'Kategori gagal dimuat.' : null}
        onRetry={() => void refetch()}
        onEdit={manager.openEdit}
        onDelete={manager.askDelete}
        catalogueLocked={catalogueLocked}
      />
      <CategoryFormModal
        open={manager.open}
        editingCat={manager.editing}
        catForm={manager.form}
        setCatForm={manager.setForm}
        busy={manager.busy}
        error={manager.err}
        onSave={() => void manager.save()}
        onClose={manager.close}
      />
      <DeleteConfirmDialog
        open={manager.deleting !== null}
        subject={manager.deleting ? `kategori "${manager.deleting.name}"` : 'kategori'}
        detail={deletingCount ? `${deletingCount} produk akan tanpa kategori.` : undefined}
        error={manager.delErr}
        busy={manager.delBusy}
        onConfirm={() => void manager.confirmDelete()}
        onCancel={manager.cancelDelete}
      />
    </>
  )
}
