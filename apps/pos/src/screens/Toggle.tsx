/** Compact labelled on/off switch. */
export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="press w-full min-h-11 flex items-center justify-between py-1.5"
    >
      <span className="text-sm text-ink-900">{label}</span>
      <span className={`relative w-10 h-6 rounded-full flex-shrink-0 ${checked ? 'bg-brand-strong' : 'bg-paper-2'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  )
}
