import { useEffect, useState } from 'react'
import type { Outlet } from '@mandalika/api'
import { api } from '../../api'
import { LocationEditor, type EditorProps } from './LocationEditor'
import { outletFormBody } from './outletBody'

export function OutletFormModal(props: EditorProps<Outlet>) {
  const [companyLead, setCompanyLead] = useState(3)
  useEffect(() => {
    let alive = true
    api.getAppSettings().then(settings => {
      if (alive && settings.leadTimeDays != null) setCompanyLead(settings.leadTimeDays)
    }).catch(() => {})
    return () => { alive = false }
  }, [])

  return <LocationEditor {...props} kind="outlet" companyLead={companyLead} submit={async form => {
    const body = outletFormBody(form, form.code.trim().toUpperCase())
    if (props.editing) await api.updateOutlet(props.editing.id, body)
    else await api.createOutlet(body)
  }} />
}
