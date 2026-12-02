import type { DocumentSheetRow, StockSheetRow } from './stockSheets'

const STOCK_HEADERS = ['Produk', 'Ukuran', 'SKU', 'Stok kini', 'Terakhir dihitung', 'Fisik', 'Catatan']
const DOCUMENT_HEADERS = ['Produk', 'Ukuran', 'SKU', 'Arah', 'Alasan', 'Qty', 'Catatan', 'Cek']

/** Count sheet: Fisik and Catatan stay empty and wide, for writing by hand. */
export function StockSheetTable({ rows }: { rows: readonly StockSheetRow[] }) {
  return (
    <table className="sheet-table">
      <thead>
        <tr>
          {STOCK_HEADERS.map((h) => (
            <th key={h} className={h === 'Fisik' || h === 'Catatan' ? 'sheet-wide' : undefined}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.sku}|${r.product}|${r.size}|${i}`}>
            <td>{r.product}</td>
            <td>{r.size}</td>
            <td>{r.sku}</td>
            <td>{r.stock}</td>
            <td>{r.lastCounted}</td>
            <td className="sheet-wide" />
            <td className="sheet-wide" />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function DocumentSheetTable({ rows }: { rows: readonly DocumentSheetRow[] }) {
  return (
    <table className="sheet-table">
      <thead>
        <tr>
          {DOCUMENT_HEADERS.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.sku}|${r.product}|${r.size}|${r.direction}|${r.reason}|${i}`}>
            <td>{r.product}</td>
            <td>{r.size}</td>
            <td>{r.sku}</td>
            <td>{r.direction}</td>
            <td>{r.reason}</td>
            <td>{r.qty}</td>
            <td>{r.note}</td>
            <td className="sheet-check" />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function SheetFooter() {
  return <p className="sheet-footer">Dihitung oleh: ________  Diperiksa oleh: ________</p>
}
