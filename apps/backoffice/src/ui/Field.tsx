import { useId } from 'react'
import { Search } from 'lucide-react'
import type {
  InputHTMLAttributes,
  ReactNode,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react'
import { cn } from './cn'

/** Shared control styling so every input/select/textarea matches. */
export const fieldClass =
  'w-full px-3 py-2.5 bg-white border border-paper-2 rounded-xl text-sm text-ink-900 ' +
  'placeholder-ink-500 focus:outline-none focus:ring-2 focus:ring-brand-strong/40 ' +
  'focus:border-brand-strong transition'

/** Single-line controls are 40 px (plan 2.2); a textarea keeps its rows. */
const lineClass = 'h-10 py-0!'

const labelClass = 'block text-[13px] font-medium text-ink-700 mb-1.5'

interface FieldShellProps {
  /** id of the control, so the label is associated with it. */
  htmlFor?: string
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  children: ReactNode
}

/** Label + control + hint/error wrapper. Error takes precedence over hint. */
export function Field({ htmlFor, label, hint, error, children }: FieldShellProps) {
  return (
    <div>
      {label && <label htmlFor={htmlFor} className={labelClass}>{label}</label>}
      {children}
      {error ? (
        <p id={htmlFor ? `${htmlFor}-error` : undefined} className="text-[11px] text-danger mt-1">{error}</p>
      ) : hint ? (
        <p id={htmlFor ? `${htmlFor}-hint` : undefined} className="text-[11px] text-ink-700 mt-1">{hint}</p>
      ) : null}
    </div>
  )
}

type FieldExtras = { label?: ReactNode; hint?: ReactNode; error?: ReactNode }

/** The control's id (caller's, else generated) and the a11y attributes derived from error/hint. */
function useControlA11y(
  id: string | undefined,
  error: ReactNode,
  hint: ReactNode,
  callerDescribedBy?: string,
  callerInvalid?: boolean | 'true' | 'false' | 'grammar' | 'spelling',
) {
  const generated = useId()
  const controlId = id ?? generated
  return {
    controlId,
    attrs: {
      id: controlId,
      'aria-invalid': error ? (true as const) : callerInvalid,
      'aria-describedby':
        [callerDescribedBy, error ? `${controlId}-error` : hint ? `${controlId}-hint` : undefined]
          .filter(Boolean)
          .join(' ') || undefined,
    },
  }
}

export function Input({
  label,
  hint,
  error,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & FieldExtras & { ref?: Ref<HTMLInputElement> }) {
  const { controlId, attrs } = useControlA11y(rest.id, error, hint, rest['aria-describedby'], rest['aria-invalid'])
  return (
    <Field htmlFor={controlId} label={label} hint={hint} error={error}>
      <input className={cn(fieldClass, lineClass, !!error && 'border-danger', className)} {...rest} {...attrs} />
    </Field>
  )
}

export function Textarea({
  label,
  hint,
  error,
  className,
  rows = 3,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldExtras & { ref?: Ref<HTMLTextAreaElement> }) {
  const { controlId, attrs } = useControlA11y(rest.id, error, hint, rest['aria-describedby'], rest['aria-invalid'])
  return (
    <Field htmlFor={controlId} label={label} hint={hint} error={error}>
      <textarea
        rows={rows}
        className={cn(fieldClass, 'resize-none', !!error && 'border-danger', className)}
        {...rest}
        {...attrs}
      />
    </Field>
  )
}

export function Select({
  label,
  hint,
  error,
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & FieldExtras) {
  const { controlId, attrs } = useControlA11y(rest.id, error, hint, rest['aria-describedby'], rest['aria-invalid'])
  return (
    <Field htmlFor={controlId} label={label} hint={hint} error={error}>
      <select className={cn(fieldClass, lineClass, !!error && 'border-danger', className)} {...rest} {...attrs}>
        {children}
      </select>
    </Field>
  )
}

/** Local list filtering. The icon stands in for the visible label on compact toolbars. */
export function ListSearch({ label, placeholder = label, value, onChange, showLabel = false }: {
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  showLabel?: boolean
}) {
  const id = useId()
  return (
    <Field htmlFor={id} label={showLabel ? label : undefined}>
      <div className="relative">
        <Search aria-hidden="true" size={17} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-500" />
        <input id={id} type="search" aria-label={label} placeholder={placeholder} value={value}
          onChange={event => onChange(event.target.value)} className={cn(fieldClass, lineClass, 'pl-10!')} />
      </div>
    </Field>
  )
}
