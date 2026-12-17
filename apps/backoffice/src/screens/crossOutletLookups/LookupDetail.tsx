import type { CrossOutletLookupLog } from '@mandalika/api'
import { uuidOf } from '../reports/reportFilters'
import { Button } from '../../ui/Button'
import { MessageStrip } from '../../ui/MessageStrip'
import { SlideOver } from '../../ui/SlideOver'
import { StatusBadge } from '../../ui/StatusBadge'
import { fmtLookupTime, KIND_LABEL, lookupCount, lookupValue } from './lookupView'

export function LookupStatus({ limited }: { limited: boolean }) {
  return limited
    ? <StatusBadge tone="danger" label="Dibatasi" />
    : <StatusBadge tone="neutral" label="Normal" />
}

interface DetailProps {
  entry: CrossOutletLookupLog
  onClose: () => void
  onFilterUser?: (id: string) => void
}

export function LookupDetail({ entry, onClose, onFilterUser }: DetailProps) {
  return (
    <SlideOver open docked dirty={false} title="Detail pencarian" onClose={onClose}
      footer={
        <SlideOver.Footer>
          <Button variant="secondary" onClick={onClose}>Tutup detail</Button>
          {onFilterUser && uuidOf(entry.userId) && (
            <Button onClick={() => onFilterUser(entry.userId)}>Filter pengguna</Button>
          )}
        </SlideOver.Footer>
      }
    >
      <div className="lookup-detail">
        <div className="lookup-heading">
          <div><p>{KIND_LABEL[entry.queryKind]}</p><h3>{lookupValue(entry)}</h3></div>
          <LookupStatus limited={entry.rateLimited} />
        </div>
        {entry.rateLimited && (
          <MessageStrip tone="warning">Batas pencarian pengguna terlampaui. Sistem tidak menjalankan pencarian ini.</MessageStrip>
        )}
        <dl>
          <div><dt>Pengguna</dt><dd>{entry.userName || entry.userId}</dd></div>
          <div><dt>Outlet pencari</dt><dd>{entry.outletName || entry.outletId}</dd></div>
          <div><dt>Waktu pencarian</dt><dd>{fmtLookupTime(entry.createdAt)}</dd></div>
          <div><dt>Hasil</dt><dd>{entry.rateLimited ? 'Tidak diproses' : `${lookupCount(entry)} transaksi`}</dd></div>
          <div className="col-span-full"><dt>Perangkat</dt><dd>{entry.deviceId || 'Tidak tercatat'}</dd></div>
        </dl>
        {entry.queryKind === 'phone' && <p>Hanya empat digit terakhir nomor HP yang ditampilkan.</p>}
        <details>
          <summary>Identitas log</summary>
          <dl>
            <div><dt>ID log</dt><dd>{entry.id}</dd></div>
            <div><dt>ID pengguna</dt><dd>{entry.userId}</dd></div>
            <div><dt>ID outlet pencari</dt><dd>{entry.outletId}</dd></div>
          </dl>
        </details>
      </div>
    </SlideOver>
  )
}
