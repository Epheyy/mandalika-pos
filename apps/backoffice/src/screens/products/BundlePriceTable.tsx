import { Fragment } from 'react'
import { Card } from '../../ui/Card'
import { MoneyField } from './MoneyField'
import { cellState, type BundleGroupsForm } from './bundleGroupsForm'

interface BundlePriceTableProps {
  form: BundleGroupsForm
  /** ERP line key to its display label. */
  lineLabels: Record<string, string>
  /** Group id to the number of outlets in it. */
  outletCounts: Record<string, number>
  onChange: (groupId: string, line: string, size: string, raw: string) => void
  readOnly: boolean
}

interface PriceRowProps extends Pick<BundlePriceTableProps, 'form' | 'onChange' | 'readOnly'> {
  /** '' for the standard rows. */
  line: string
  size: string
  label: string
}

function PriceRow({ form, line, size, label, onChange, readOnly }: PriceRowProps) {
  return (
    <tr className="border-t border-paper-2 align-top">
      <th scope="row" className="py-2 pr-3 text-left font-bold text-ink-900">{label}</th>
      {form.groups.map((g) => {
        const cell = cellState(form, g.id, line, size)
        const raw = (line === '' ? form.prices[g.id].standard[size] : form.prices[g.id].lines[line]?.[size]) ?? ''
        return (
          <td key={g.id} className="py-2 pr-3">
            <MoneyField
              raw={raw}
              onRawChange={(next) => onChange(g.id, line, size, next)}
              label={`${g.name} ${label}`}
              placeholder={cell.placeholder}
              disabled={readOnly || cell.disabled}
            />
            {!readOnly && cell.hint && <span className="mt-1 block text-[11px] text-ink-500">{cell.hint}</span>}
          </td>
        )
      })}
    </tr>
  )
}

const sectionHead = 'text-left text-[11px] uppercase tracking-wide text-ink-500 font-bold'

/** Harga bundle: one column per price group; an empty cell falls back as its placeholder says. */
export function BundlePriceTable({ form, lineLabels, outletCounts, onChange, readOnly }: BundlePriceTableProps) {
  const colSpan = form.groups.length + 1
  const rowProps = { form, onChange, readOnly }
  return (
    <Card className="p-4">
      <h3 className="text-sm font-bold text-ink-900">Harga bundle</h3>
      <p className="text-xs text-ink-500 mt-0.5">
        Isi bundle: 1 botol besar + atomizer 10ml + vial 2ml dari lini yang sama. Kolom kosong memakai harga yang tertulis samar. Kelompok tanpa harga untuk suatu ukuran memakai semua harga Standar ukuran itu.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              <th scope="col" className={`py-2 pr-3 ${sectionHead}`}>Bundle</th>
              {form.groups.map((g) => (
                <th key={g.id} scope="col" className="py-2 pr-3 text-left font-bold text-ink-900">
                  {g.name}
                  <span className="block text-[11px] font-normal text-ink-500">{outletCounts[g.id] ?? 0} outlet</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr><th colSpan={colSpan} className={`pt-3 pb-1 ${sectionHead}`}>Harga standar (semua lini)</th></tr>
            {form.sizes.map((size) => <PriceRow key={size} {...rowProps} line="" size={size} label={size} />)}
            {form.lines.map((line) => {
              const name = lineLabels[line] ?? line
              return (
                <Fragment key={line}>
                  <tr><th colSpan={colSpan} className={`pt-4 pb-1 ${sectionHead}`}>{name} (lini ERP)</th></tr>
                  {form.sizes.map((size) => <PriceRow key={size} {...rowProps} line={line} size={size} label={`${name} ${size}`} />)}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
