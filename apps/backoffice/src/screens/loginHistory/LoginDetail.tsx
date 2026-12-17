import type { LoginEvent } from '@mandalika/api'
import { Button } from '../../ui/Button'
import { MessageStrip } from '../../ui/MessageStrip'
import { SlideOver } from '../../ui/SlideOver'
import { StatusBadge } from '../../ui/StatusBadge'
import { exportTime } from './exportLoginHistory'
import { appLabel, appVersionLabel, reasonLabel, terminalLabel, uaSummary } from './loginHistoryView'

export function LoginResult({ event }: { event: LoginEvent }) {
  return event.result === 'success'
    ? <StatusBadge tone="ok" label="Berhasil" />
    : <StatusBadge tone="danger" label={['Gagal', reasonLabel(event.reason)].filter(Boolean).join(' - ')} />
}

interface DetailProps {
  event: LoginEvent
  onClose: () => void
  onSearch?: (email: string) => void
}

export function LoginDetail({ event, onClose, onSearch }: DetailProps) {
  const terminal = terminalLabel(event)
  return (
    <SlideOver open docked dirty={false} title="Detail percobaan masuk" onClose={onClose}
      footer={
        <SlideOver.Footer>
          <Button variant="secondary" onClick={onClose}>Tutup detail</Button>
          {onSearch && <Button onClick={() => onSearch(event.email)}>Cari email ini</Button>}
        </SlideOver.Footer>
      }
    >
      <div className="login-detail">
        <div className="login-identity">
          <div>
            <h3>{event.userName || event.email || 'Akun tidak diketahui'}</h3>
            {event.userName && <p>{event.email}</p>}
          </div>
          <LoginResult event={event} />
        </div>
        <dl>
          <div><dt>Waktu percobaan (WIB)</dt><dd>{exportTime(event.occurredAt)}</dd></div>
          <div><dt>Aplikasi</dt><dd>{appLabel(event.app)}</dd></div>
          {event.app === 'pos' && (
            <>
              <div><dt>Outlet / Terminal</dt><dd>{terminal === '-' ? 'Tidak tercatat' : terminal}</dd></div>
              <div><dt>Versi aplikasi</dt><dd>{appVersionLabel(event)}</dd></div>
            </>
          )}
          <div><dt>Perangkat</dt><dd>{uaSummary(event.userAgent)}</dd></div>
          <div><dt>Alamat IP</dt><dd>{event.ip || '—'}</dd></div>
        </dl>
        {event.app === 'pos' && event.terminalStatus === 'unverified' && (
          <MessageStrip tone="warning">Server tidak dapat memverifikasi terminal untuk percobaan ini.</MessageStrip>
        )}
        {event.app === 'pos' && event.terminalStatus === 'none' && (
          <MessageStrip tone="info">Terminal bisa belum tercatat saat pengguna pertama kali masuk di tablet baru atau setelah tablet direset.</MessageStrip>
        )}
        <details>
          <summary>Identitas log</summary>
          <dl>
            <div><dt>ID percobaan</dt><dd>{event.id}</dd></div>
            {event.userId && <div><dt>ID pengguna</dt><dd>{event.userId}</dd></div>}
          </dl>
        </details>
      </div>
    </SlideOver>
  )
}
