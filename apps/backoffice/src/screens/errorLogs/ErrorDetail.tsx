import type { ErrorLog } from '@mandalika/api'
import { errorMessageText } from '../../lib/labels/errorMessage'
import { ERROR_KIND, ERROR_SOURCE } from '../../lib/labels/errorSource'
import { labelOf } from '../../lib/labels/types'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { StatusBadge } from '../../ui/StatusBadge'
import { logTime } from './errorLogView'

export function ErrorDetail({ entry, onClose }: { entry: ErrorLog; onClose: () => void }) {
  const { summary, raw } = errorMessageText(entry.message, entry.kind, entry.source)
  return (
    <SlideOver
      open docked dirty={false} title="Detail Kesalahan" onClose={onClose}
      footer={<SlideOver.Footer><Button variant="secondary" onClick={onClose}>Tutup detail</Button></SlideOver.Footer>}
    >
      <div className="error-log-detail">
        <section>
          <div className="error-log-source">
            <StatusBadge map={ERROR_SOURCE} value={entry.source} />
            {entry.kind && <span>{labelOf(ERROR_KIND, entry.kind).label}</span>}
          </div>
          <h3>{summary}</h3>
          {entry.action && <p>{entry.action}</p>}
        </section>
        <dl>
          <div><dt>Tercatat di server (WIB)</dt><dd>{logTime(entry.createdAt)}</dd></div>
          <div><dt>Terjadi di perangkat (WIB)</dt><dd>{logTime(entry.clientCreatedAt)}</dd></div>
          <div><dt>Outlet</dt><dd>{entry.outletName || entry.outletId || '—'}</dd></div>
          <div><dt>Pengguna</dt><dd>{entry.userName || entry.userId || '—'}</dd></div>
          <div><dt>Perangkat</dt><dd>{entry.deviceId || '—'}</dd></div>
          <div><dt>Versi aplikasi</dt><dd>{entry.appVersion || '—'}</dd></div>
        </dl>
        {!!entry.breadcrumbs?.length && (
          <section>
            <h3>Aktivitas sebelum kesalahan</h3>
            <ol>
              {entry.breadcrumbs.map((step, index) => (
                <li key={index}>
                  <time dateTime={step.at}>{logTime(step.at)}</time>
                  <span>{step.label}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        <details>
          <summary>Detail teknis</summary>
          <dl>
            <div><dt>ID log</dt><dd>{entry.id}</dd></div>
            {entry.kind && <div><dt>Kode jenis</dt><dd>{entry.kind}</dd></div>}
            {raw && <div><dt>Pesan asli</dt><dd><pre>{raw}</pre></dd></div>}
            {entry.payload != null && (
              <div><dt>Payload</dt><dd><pre>{JSON.stringify(entry.payload, null, 2)}</pre></dd></div>
            )}
          </dl>
        </details>
      </div>
    </SlideOver>
  )
}
