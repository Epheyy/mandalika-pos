import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { cn } from './cn'
import { IconButton } from './IconButton'

export type MessageTone = 'info' | 'warning' | 'error' | 'success'

const TONE: Record<MessageTone, { box: string; icon: string; Icon: typeof Info; role: 'note' | 'status' | 'alert' }> = {
  info: { box: 'bg-info-bg', icon: 'text-info', Icon: Info, role: 'note' },
  warning: { box: 'bg-warn-bg', icon: 'text-warn', Icon: TriangleAlert, role: 'status' },
  error: { box: 'bg-danger-bg', icon: 'text-danger', Icon: CircleAlert, role: 'alert' },
  success: { box: 'bg-ok-bg', icon: 'text-ok', Icon: CircleCheck, role: 'status' },
}

interface MessageStripProps {
  tone: MessageTone
  id?: string
  /** Overrides the tone's default (note / status / alert). */
  role?: 'note' | 'status' | 'alert'
  title?: ReactNode
  children: ReactNode
  /** Adds a "Tutup pesan" button. */
  onClose?: () => void
  className?: string
}

/** An inline message: icon + text (never colour alone). Give it an `id` to point a disabled button at it via aria-describedby. */
export function MessageStrip({ tone, id, role, title, children, onClose, className }: MessageStripProps) {
  const { box, icon, Icon, role: defaultRole } = TONE[tone]
  return (
    <div id={id} role={role ?? defaultRole} className={cn('flex items-start gap-3 rounded-xl px-4 py-3 text-sm text-ink-900', box, className)}>
      <Icon className={cn('mt-0.5 h-4 w-4 flex-shrink-0', icon)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-bold">{title}</p>}
        <div>{children}</div>
      </div>
      {onClose && (
        <IconButton label="Tutup pesan" onClick={onClose} className="-my-1.5 -mr-2 h-8 w-8">
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}
