import { OutletChecklist } from '../../ui/OutletChecklist'
import type { Outlet } from '@mandalika/api'
import { Select, Field } from '../../ui/Field'
import { coverageError, setCoverageMode, toggleOutlet, type CoverageValue } from './coverage'
import type { Role } from './roles'

interface OutletCoverageFieldProps {
  role: Role
  specificOnly?: boolean
  displayName?: string
  value: CoverageValue
  onChange: (v: CoverageValue) => void
  outlets: readonly Outlet[]
}

/** Outlet coverage of a user: one home outlet for a cashier, All or a ticked list (with a home) for a manager. An admin gets one optional outlet select (empty = every outlet). */
export function OutletCoverageField({ role, value, onChange, outlets, displayName, specificOnly = false }: OutletCoverageFieldProps) {
  if (role === 'admin') {
    return (
      <Select label="Outlet" value={value.homeId} onChange={(e) => onChange({ ...value, homeId: e.target.value })}>
        <option value="">Semua Outlet (tanpa pembatasan)</option>
        {outlets.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </Select>
    )
  }
  const error = coverageError(role, value)
  if (role === 'cashier') {
    return (
      <div className="space-y-1">
        <Select
          label="Outlet"
          value={value.homeId}
          onChange={(e) => onChange({ mode: 'specific', homeId: e.target.value, outletIds: e.target.value ? [e.target.value] : [] })}
        >
          <option value="">Pilih outlet</option>
          {outlets.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </Select>
        {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
      </div>
    )
  }
  return <ManagerOutlets {...{ value, outlets, onChange, displayName, specificOnly }} />
}

function ManagerOutlets({ value, outlets, onChange, displayName, specificOnly }: Omit<OutletCoverageFieldProps, 'role'>) {
  const name = displayName?.trim().split(/\s+/)[0]
  const error = coverageError('manager', value)
  const ticked = outlets.filter((o) => value.outletIds.includes(o.id))
  return (
    <div className="space-y-4 border-t border-paper-2 pt-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h3 className="text-base font-semibold tracking-tight">Outlet penugasan</h3>
          {value.mode === 'specific' && (
            <span className="text-[13px] font-semibold text-brand" role="status">
              {ticked.length} dari {outlets.length} dipilih
            </span>
          )}
        </div>
        {value.mode === 'specific' && (
          <p className="mt-1 text-[13px] text-ink-500">Pilih minimal satu outlet untuk dikelola{name ? ' ' + name : ''}.</p>
        )}
      </div>
      {!specificOnly && (
        <Field label="Outlet">
          <div role="radiogroup" aria-label="Cakupan outlet" className="flex gap-4 text-sm text-ink-900">
            {(['all', 'specific'] as const).map((m) => (
              <label key={m} className="flex items-center gap-2">
                <input type="radio" name="outlet-coverage-mode" checked={value.mode === m} onChange={() => onChange(setCoverageMode(value, m))} />
                {m === 'all' ? 'Semua Outlet' : 'Outlet tertentu'}
              </label>
            ))}
          </div>
        </Field>
      )}
      {value.mode === 'specific' && (
        <>
          <OutletChecklist label="Outlet yang dicakup" outlets={outlets} selected={value.outletIds}
            onToggle={id => onChange(toggleOutlet(value, id))} />
          {ticked.length > 0 && (
            <Select label={<>Outlet utama <span aria-hidden="true" className="text-danger">*</span></>} required
              hint={name ? `Outlet ini akan terbuka saat ${name} masuk.` : 'Outlet ini akan terbuka saat pengguna masuk.'}
              value={value.homeId} onChange={(e) => onChange({ ...value, homeId: e.target.value })}>
              {ticked.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </Select>
          )}
        </>
      )}
      {error && <p role="alert" className="text-xs text-danger">{specificOnly && !ticked.length ? 'Pilih minimal satu outlet.' : error}</p>}
    </div>
  )
}
