import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReceiptPageSettings, ReceiptPageText } from '@mandalika/api'
import { api } from '../../../api'
import { STRUK_SCOPE } from '../struk/StrukSection'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { Button } from '../../../ui/Button'
import { useConfirm } from '../../../ui/ConfirmDialog'
import { Input } from '../../../ui/Field'
import { Switch } from '../../../ui/Switch'
import { useToast } from '../../../ui/Toast'
import { SettingsCard } from '../SettingsCard'
import {
  FOOTER_GROUP, PENILAIAN_GROUP, PRAISE_TAG_CODES, PREVIEW_UPDATING, PROBLEM_TAG_CODES, STRUK_GROUP, TAG_LABEL_MAX, TAG_LABEL_NOTE,
  applyDefaults, canSave, chipsFor, counter, errorNotice, isDirty, parseSettings, saveReceiptPage, setSwitch, setTagLabel, setText,
  type FieldSpec, type GroupSpec, type Notice, type SwitchKey, type TextKey,
} from './receiptPageEdit'
import { usePagePreview, type PagePreview } from './usePagePreview'

const TITLE = 'Halaman Struk Digital'
const PREVIEW_TITLE = 'Pratinjau halaman struk digital'
// Same scope as the printed-receipt designer (settings/struk/StrukSection.tsx): a move between the tabs of
// Pengaturan > Struk is not a leave, anything else asks once through the in-app dialog.

interface ViewProps {
  draft: ReceiptPageText
  saved: ReceiptPageText
  defaults: ReceiptPageText
  /** Tokens the server accepts in page texts. */
  placeholders: readonly string[]
  loading: boolean
  saving: boolean
  loadError: string | null
  notice: Notice | null
  preview: PagePreview
  rated: boolean
  onRated: (v: boolean) => void
  onText: (key: TextKey, v: string) => void
  onSwitch: (key: SwitchKey, v: boolean) => void
  onTagLabel: (code: string, v: string) => void
  onReset: () => void
  onSave: () => void
  onReload: () => void
  onOpenDocuments?: () => void
  onRetry?: () => void
}

function FieldRow({ spec, draft, p }: { spec: FieldSpec; draft: ReceiptPageText; p: ViewProps }) {
  const value = draft[spec.key]
  const dimKey = spec.switchKey ?? spec.dimBy
  const off = dimKey ? !draft[dimKey] : false
  const chips = chipsFor(spec, p.placeholders)
  const c = counter(value, spec.max)
  return (
    <>
      <div className="digital-field grid grid-cols-[9.5rem_1fr_auto] items-center gap-2.5">
        <span className="text-[13px] font-bold text-ink-700">{spec.label}</span>
        <Input
          aria-label={spec.label}
          value={value}
          disabled={p.loading || p.saving}
          onChange={(e) => p.onText(spec.key, e.target.value)}
          className={off ? 'opacity-45' : undefined}
        />
        {spec.switchKey ? (
          <span className="flex items-center gap-2">
            <span className={c.over ? 'min-w-11 text-right text-[11px] font-bold text-danger' : 'min-w-11 text-right text-[11px] text-ink-500'}>{c.text}</span>
            <Switch label={`Tampilkan ${spec.label}`} checked={!off} onChange={(v) => p.onSwitch(spec.switchKey as SwitchKey, v)} disabled={p.loading || p.saving} />
          </span>
        ) : (
          <span className={c.over ? 'min-w-11 text-right text-[11px] font-bold text-danger' : 'min-w-11 text-right text-[11px] text-ink-500'}>{c.text}</span>
        )}
      </div>
      {chips.length > 0 && (
        <div className="digital-note ml-[10.25rem] flex flex-wrap gap-1.5" aria-label="Placeholder yang bisa dipakai">
          {chips.map((t) => <span key={t} className="rounded-lg bg-paper-1 px-2 py-0.5 font-mono text-xs text-ink-700">{t}</span>)}
        </div>
      )}
      {spec.note && off && <p className="digital-note ml-[10.25rem] text-xs text-ink-500">{spec.note}</p>}
    </>
  )
}

function Group({ group, draft, p }: { group: GroupSpec; draft: ReceiptPageText; p: ViewProps }) {
  return (
    <section className="space-y-2 border-t border-paper-2 pt-3" aria-label={group.title}>
      <h4 className="text-xs font-black uppercase tracking-wider text-ink-500">{group.title}</h4>
      {group.rows.map((r) =>
        'field' in r ? (
          <FieldRow key={r.field.key} spec={r.field} draft={draft} p={p} />
        ) : (
          <div key={r.toggle.key} className="digital-field grid grid-cols-[9.5rem_1fr_auto] items-center gap-2.5">
            <span className="text-[13px] font-bold text-ink-700">{r.toggle.label}</span>
            <span />
            <Switch label={r.toggle.label} checked={draft[r.toggle.key]} onChange={(v) => p.onSwitch(r.toggle.key, v)} disabled={p.loading || p.saving} />
          </div>
        ),
      )}
    </section>
  )
}

function TagLabels({ draft, p }: { draft: ReceiptPageText; p: ViewProps }) {
  const cell = (code: string) => {
    const value = draft.tagLabels?.[code] ?? ''
    const c = counter(value, TAG_LABEL_MAX)
    const shown = p.defaults.tagLabels?.[code] ?? code
    return (
      <Input
        key={code}
        aria-label={`Label tag ${shown}`}
        value={value}
        disabled={p.loading || p.saving}
        className={draft.showTags ? undefined : 'opacity-45'}
        onChange={(e) => p.onTagLabel(code, e.target.value)}
        error={c.over ? c.text : undefined}
      />
    )
  }
  return (
    <section className="space-y-2 border-t border-paper-2 pt-3" aria-label="Label tag">
      <h4 className="text-xs font-black uppercase tracking-wider text-ink-500">Label tag</h4>
      <p className="text-xs text-ink-500">{TAG_LABEL_NOTE}</p>
      <div className="digital-tags grid grid-cols-2 gap-x-2.5 gap-y-1.5">
        <b className="text-xs text-ink-500">4-5 bintang</b>
        <b className="text-xs text-ink-500">1-3 bintang</b>
        {PROBLEM_TAG_CODES.map((bad, i) => {
          const good = PRAISE_TAG_CODES[i]
          return (
            <div key={bad} className="contents">
              {good ? cell(good) : <span />}
              {cell(bad)}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** The sandboxed page preview: srcDoc only, empty sandbox (no script, no form submit, no navigation). */
function PreviewFrame({ p }: { p: ViewProps }) {
  const frame = useRef<HTMLIFrameElement>(null)
  // When focus enters the sandbox, the outer document reports activeElement but not :focus.
  useEffect(() => {
    const markFocus = () => {
      if (frame.current) frame.current.dataset.focused = String(document.activeElement === frame.current)
    }
    window.addEventListener('blur', markFocus)
    window.addEventListener('focus', markFocus)
    document.addEventListener('focusin', markFocus)
    return () => {
      window.removeEventListener('blur', markFocus)
      window.removeEventListener('focus', markFocus)
      document.removeEventListener('focusin', markFocus)
    }
  }, [])
  return (
    <div className="digital-preview">
      <div className="mb-2 flex items-center justify-between gap-2 text-[13px] font-bold text-ink-700">
        <span>Pratinjau (halaman asli, data contoh)</span>
        <span className="flex items-center gap-2 text-xs font-semibold text-ink-500">
          Sudah dinilai
          <Switch label="Sudah dinilai" checked={p.rated} onChange={p.onRated} />
        </span>
      </div>
      <div className="mx-auto w-[384px] max-w-full rounded-[28px] bg-ink-900 p-3">
        <iframe
          ref={frame}
          sandbox=""
          srcDoc={p.preview.html ?? ''}
          title={PREVIEW_TITLE}
          className="block h-[720px] w-[360px] max-w-full rounded-[18px] border-0 bg-paper-0"
        />
      </div>
      <p className="mt-2 text-center text-xs text-ink-500" aria-live="polite">
        {p.preview.error ? <span role="alert" className="font-bold text-danger">{p.preview.error}</span> : null}
        {!p.preview.error && p.preview.updating ? PREVIEW_UPDATING : null}
      </p>
    </div>
  )
}

/** Presentational card: grouped editor, counters, switches, preview, actions. */
export function ReceiptPageCardView(p: ViewProps) {
  if (p.loadError) {
    return (
      <SettingsCard changed={false} title={TITLE} className="max-w-6xl space-y-3 p-6">
        <p role="alert" className="text-sm font-bold text-danger">Halaman struk digital gagal dimuat. {p.loadError}</p>
        <Button variant="secondary" onClick={p.onRetry} disabled={!p.onRetry}>Coba lagi</Button>
      </SettingsCard>
    )
  }
  if (p.loading) {
    return (
      <SettingsCard changed={false} title={TITLE} className="max-w-6xl p-6">
        <p className="text-sm text-ink-700">Memuat halaman struk digital…</p>
      </SettingsCard>
    )
  }
  const dirty = isDirty(p.draft, p.saved)
  const enabled = !p.saving && canSave(p.draft, p.saved)
  return (
    <SettingsCard changed={dirty} title={TITLE} className="max-w-6xl space-y-4 p-6">
      <p className="text-xs text-ink-700">
        Isi halaman yang dibuka pelanggan dari tautan WhatsApp. Logo dan nama brand diatur di{' '}
        <button type="button" onClick={p.onOpenDocuments} className="font-bold text-brand-strong underline">Pengaturan › Dokumen</button>.
        Teks tampil apa adanya (bukan HTML).
      </p>
      {p.notice && (
        <div role="alert" className="flex items-center gap-3 rounded-xl bg-danger-bg px-3 py-2 text-sm font-bold text-danger">
          <p className="flex-1">{p.notice.text}</p>
          {p.notice.reload && <Button size="sm" variant="secondary" disabled={p.saving} onClick={p.onReload}>Muat ulang</Button>}
        </div>
      )}
      <div className="digital-grid">
        <div className="space-y-3">
          <Group group={STRUK_GROUP} draft={p.draft} p={p} />
          <Group group={PENILAIAN_GROUP} draft={p.draft} p={p} />
          <TagLabels draft={p.draft} p={p} />
          <Group group={FOOTER_GROUP} draft={p.draft} p={p} />
          <div className="digital-actions flex flex-wrap gap-2 pt-2">
            <Button onClick={p.onSave} disabled={!enabled}>{p.saving ? 'Menyimpan…' : 'Simpan'}</Button>
            <Button variant="secondary" onClick={p.onReset} disabled={p.loading || p.saving}>Kembalikan default</Button>
          </div>
        </div>
        <PreviewFrame p={p} />
      </div>
    </SettingsCard>
  )
}

interface CardProps {
  onDirtyChange?: (dirty: boolean) => void
  /** Jump to Pengaturan > Operasional (where Dokumen lives). */
  onOpenDocuments?: () => void
}

/** Pengaturan > Struk: the customer-facing receipt page texts. Own load/save (not the settings draft). */
export function ReceiptPageCard({ onOpenDocuments, onDirtyChange }: CardProps) {
  const toast = useToast()
  const [info, setInfo] = useState<ReceiptPageSettings | null>(null)
  const [draft, setDraft] = useState<ReceiptPageText | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [saving, setSaving] = useState(false)
  const [rated, setRated] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    api.getReceiptPageSettings().then(
      (raw) => {
        if (!live) return
        const s = parseSettings(raw)
        if (s === null) { setLoadError('Format respons tidak valid.'); return }
        setInfo(s)
        setDraft(s.text)
        setNotice(null)
      },
      (e: unknown) => { if (live) setLoadError(errorNotice(e, 'Gagal memuat.').text) },
    )
    return () => { live = false }
  }, [attempt])

  const retry = () => { setLoadError(null); setAttempt(n => n + 1) }

  const dirty = info !== null && draft !== null && isDirty(draft, info.text)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  // One in-app question, shared in kind with the receipt designer on this tab (same scope).
  const confirm = useConfirm()
  const askLeave = useCallback(
    async () =>
      (await confirm({
        title: 'Buang perubahan halaman struk digital?',
        consequence: 'Halaman struk digital belum disimpan. Kalau ditinggalkan, perubahan ini hilang.',
        confirmLabel: 'Buang & lanjut',
        cancelLabel: 'Tetap di sini',
        tone: 'danger',
      })).confirmed,
    [confirm],
  )
  useUnsavedChanges(dirty, askLeave, STRUK_SCOPE)

  const reload = async () => {
    if (dirty && !(await askLeave())) return
    setSaving(true)
    try {
      const latest = parseSettings(await api.getReceiptPageSettings())
      if (!latest) throw new Error('Format respons tidak valid.')
      setInfo(latest)
      setDraft(latest.text)
      setNotice(null)
    } catch {
      setNotice({ text: 'Gagal memuat ulang. Draf Anda masih tersedia.', reload: true })
    } finally {
      setSaving(false)
    }
  }

  const preview = usePagePreview(draft, rated)

  const save = async () => {
    if (!info || !draft) return
    setSaving(true)
    setNotice(null)
    const result = await saveReceiptPage((t, v) => api.updateReceiptPageSettings(t, v), draft, info.version)
    if (result.kind === 'ok') {
      setInfo(result.settings)
      setDraft(result.settings.text)
      toast({ message: 'Halaman struk digital disimpan.', tone: 'ok' })
    } else {
      setNotice(result.notice)
    }
    setSaving(false)
  }

  const empty: ReceiptPageText = info?.text ?? ({} as ReceiptPageText)
  const cur = draft ?? empty
  return (
    <ReceiptPageCardView
      draft={cur}
      saved={info?.text ?? cur}
      defaults={info?.defaults ?? cur}
      placeholders={info?.placeholders ?? []}
      loading={info === null && loadError === null}
      saving={saving}
      loadError={loadError}
      notice={notice}
      preview={preview}
      rated={rated}
      onRated={setRated}
      onText={(k, v) => setDraft((d) => (d ? setText(d, k, v) : d))}
      onSwitch={(k, v) => setDraft((d) => (d ? setSwitch(d, k, v) : d))}
      onTagLabel={(c, v) => setDraft((d) => (d ? setTagLabel(d, c, v) : d))}
      onReset={() => setDraft((d) => (info ? applyDefaults(info.defaults) : d))}
      onSave={() => void save()}
      onReload={reload}
      onOpenDocuments={onOpenDocuments}
      onRetry={retry}
    />
  )
}
