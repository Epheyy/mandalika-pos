import { useCallback, useEffect, useRef, useState } from 'react'
import { uploadImage } from '../lib/uploadImage'
import { useUnsavedChanges } from '../lib/useUnsavedChanges'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { PageHeader } from '../ui/PageHeader'
import { SaveBar } from '../ui/SaveBar'
import { Tabs } from '../ui/Tabs'
import { routeById } from '../lib/router/routes'
import { useScreenTabs } from '../lib/router/useScreenTabs'
import { LocationsSection } from './settings/LocationsSection'
import { SettingsCard } from './settings/SettingsCard'
import { SettingRow } from './settings/SettingRow'
import { TabletPosSection } from './settings/TabletPosSection'
import { RecipeSection } from './settings/RecipeSection'
import { OperasionalSection } from './settings/OperasionalSection'
import { TransaksiSection } from './settings/TransaksiSection'
import { ReceiptSettings } from './settings/struk/ReceiptSettings'
import { TataLetakSection } from './settings/tataLetak/TataLetakSection'
import { Switch } from '../ui/Switch'
import { MessageStrip } from '../ui/MessageStrip'
import { SAVED_MESSAGE, useSettingsDraft } from './settings/useSettingsDraft'
import { useAuth } from '../auth'
import { canEditLoginHistory } from '../lib/navAccess'
import { CARD_TITLE, changeAt, type TabId } from './settings/settingsDiff'

// Moves inside Pengaturan (its own tabs) are not a leave: the draft survives them, so the guard only asks for moves out.
const SETTINGS_SCOPE = [routeById('settings')?.path ?? 'pengaturan'] as const

export default function SettingsScreen() {
  const { draft: s, setDraft: setS, changes, items, markers, conflicts, resolve, status, save, discard, fail, loaded, loadError } = useSettingsDraft()
  const { user } = useAuth()
  const canEditRetention = canEditLoginHistory(user)
  const [newPay, setNewPay] = useState('')
  // The section lives in the path (#/pengaturan/transaksi); a bare #/pengaturan is Outlet & Gudang.
  const { strip: sections, tab: routedSection, setTab: setSection } = useScreenTabs<TabId>('settings', null)
  const section: TabId = routedSection ?? 'locations'
  const settingsRoot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!loaded) return
    const selected = settingsRoot.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')
    const strip = selected?.parentElement
    if (!selected || !strip) return
    const revealTab = () => {
      const bounds = strip.getBoundingClientRect()
      const tab = selected.getBoundingClientRect()
      if (tab.left < bounds.left || tab.right > bounds.right) {
        strip.scrollLeft += tab.left - bounds.left - (bounds.width - tab.width) / 2
      }
    }
    revealTab()
    const resize = new ResizeObserver(revealTab)
    resize.observe(strip)
    return () => resize.disconnect()
  }, [loaded, section])
  const logoRequest = useRef(0)
  const [logoUploading, setLogoUploading] = useState(false)
  const [leaveAsk, setLeaveAsk] = useState<((leave: boolean) => void) | null>(null)
  const changed = markers.cards

  // #15: the leave question names the sections that hold changes (from the same `changes` the save bar counts).
  const changedCards = [...new Set(changes.map((c) => CARD_TITLE[c.card]))]
  const leaveDetail = changedCards.length > 0 ? ` (${changedCards.join(', ')})` : ''

  const askLeave = useCallback(() => new Promise<boolean>((resolveLeave) => setLeaveAsk(() => resolveLeave)), [])
  useUnsavedChanges(changes.length > 0 || logoUploading, askLeave, SETTINGS_SCOPE)
  const answerLeave = (leave: boolean) => {
    leaveAsk?.(leave)
    setLeaveAsk(null)
  }
  const saveSettings = async () => {
    if (logoUploading) {
      fail('Tunggu hingga logo selesai diunggah, lalu simpan kembali.')
      return false
    }
    return save()
  }
  const saveAndLeave = async () => answerLeave(await saveSettings())
  // No discard() here: a guard below may still answer "stay", and the draft must survive that. Leaving unmounts
  // this screen, which drops the in-memory draft anyway.
  const discardAndLeave = () => answerLeave(true)

  // An upload may finish after the user discarded this settings draft.
  const onLogoFile = async (file: File) => {
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
      fail('Pilih gambar logo berukuran maksimal 5 MB.')
      return
    }
    const request = ++logoRequest.current
    setLogoUploading(true)
    try {
      const logoUrl = await uploadImage(file, 'mandalika-pos/settings')
      if (request === logoRequest.current) setS(p => ({ ...p, documents: { ...p.documents, logoUrl } }))
    } catch {
      if (request === logoRequest.current) fail('Logo gagal diunggah. Pilih gambar untuk mencoba lagi.')
    } finally {
      if (request === logoRequest.current) setLogoUploading(false)
    }
  }

  const subtitle = section === 'tata-letak' ? 'Atur tampilan kasir untuk outlet yang memakai tata letak ini.'
    : section === 'recipe' ? 'Pengaturan Resep & Bahan berlaku untuk semua outlet dan gudang.'
    : section === 'operasional' ? 'Atur nilai bawaan untuk semua outlet. Tablet menerima perubahan saat sinkronisasi berikutnya.'
    : section === 'struk' ? 'Atur desain cetak, pesan WhatsApp dan halaman struk digital.'
    : section === 'tabletPos' ? 'Pantau versi aplikasi dan koneksi tablet POS.'
    : 'Pengaturan berlaku untuk semua outlet'

  // Until the first GET lands the form would show defaults, and the load would overwrite any edit.
  if (!loaded) {
    return (
      <div className="p-6 space-y-5">
        <PageHeader title="Pengaturan" subtitle={subtitle} />
        {loadError ? (
          <p role="alert" className="text-sm font-bold text-danger">Gagal memuat pengaturan: {loadError}. Mencoba lagi otomatis.</p>
        ) : (
          <p className="text-sm text-ink-700">Memuat pengaturan…</p>
        )}
      </div>
    )
  }

  return (
    <div ref={settingsRoot} className="p-6 space-y-5">
      <PageHeader
        title="Pengaturan"
        subtitle={subtitle}
        tabs={<Tabs variant="underline" value={section} onChange={setSection} label="Bagian Pengaturan" tabs={sections.map((t) => ({ ...t, dirty: markers.tabs.has(t.id) }))} />}
      />
      {(section === 'locations' || section === 'transaksi') && <MessageStrip tone="info">Tablet mengambil perubahan saat sinkron berikutnya.</MessageStrip>}

      {/* ── Outlet & Gudang ── */}
      {section === 'locations' && (
        <>
          <LocationsSection />
          <SettingsCard changed={changed.has('stock')} title="Pengaturan stok" className="locations-stock p-5 space-y-3">
            <SettingRow rule={false} title="Izinkan stok minus" hint="Jika nonaktif, kasir mendapat peringatan saat stok kurang dan tetap bisa melanjutkan penjualan. Berlaku setelah Anda menekan Simpan perubahan." change={changeAt(changes, 'allowNegativeStock')}>
              <span className="flex items-center gap-2">
                <span className="text-xs font-bold text-ink-700">{s.allowNegativeStock ? 'Aktif' : 'Nonaktif'}</span>
                <Switch label="Izinkan stok minus" checked={s.allowNegativeStock} onChange={() => setS((p) => ({ ...p, allowNegativeStock: !p.allowNegativeStock }))} />
              </span>
            </SettingRow>
          </SettingsCard>
        </>
      )}

      {/* ── Tablet POS: read-only, adds no changes to the draft ── */}
      {section === 'tabletPos' && <TabletPosSection />}

      {/* ── Transaksi: Pajak & Pembulatan · Metode Pembayaran · Struk ── */}
      {section === 'transaksi' && (
        <TransaksiSection openReceipts={() => setSection('struk')} s={s} setS={setS} newPay={newPay} setNewPay={setNewPay} changed={changed} changes={changes} />
      )}

      {/* ── Struk: the receipt designer (own save and leave guard, not the settings save bar) ── */}
      {section === 'struk' && (
        <ReceiptSettings receiptSettings={s.receipt} brandLogoUrl={s.documents?.logoUrl || undefined}
          onOpenDocuments={() => setSection('operasional')} />
      )}

      {/* ── Tata Letak Kasir: the POS layouts (own save and leave guard) ── */}
      {section === 'tata-letak' && <TataLetakSection />}

      {section === 'operasional' && (
        <OperasionalSection
          s={s} setS={setS} changes={changes} changed={changed}
          canEditRetention={canEditRetention} logoUploading={logoUploading} onLogoFile={onLogoFile}
        />
      )}

      {section === 'recipe' && (
        <RecipeSection
          user={user}
          enabled={s.recipesEnabled ?? false}
          changed={changed.has('recipe')}
          saving={status.kind === 'saving'}
          onChange={recipesEnabled => setS(p => ({ ...p, recipesEnabled }))}
        />
      )}

      <SaveBar
        count={changes.length}
        items={items}
        status={status.kind}
        message={status.kind === 'error' ? status.message : status.kind === 'saved' ? (section === 'recipe' ? 'Pengaturan disimpan.' : SAVED_MESSAGE) : undefined}
        onSave={() => void saveSettings()}
        onDiscard={() => {
          logoRequest.current++
          setLogoUploading(false)
          setNewPay('')
          discard()
        }}
        notice={
          conflicts.length > 0 && (
            <div className="mb-3 space-y-2">
              {conflicts.map((c) => (
                <div key={c.path} role="alert" className="flex items-center gap-3 text-sm bg-warn-bg rounded-xl px-3 py-2">
                  <p className="flex-1 font-bold text-warn-strong">{c.label} baru diubah orang lain (sekarang {c.theirs}). Punya Anda: {c.mine}.</p>
                  <Button size="sm" variant="secondary" onClick={() => resolve(c.path, 'mine')}>Pakai punya saya</Button>
                  <Button size="sm" variant="secondary" onClick={() => resolve(c.path, 'theirs')}>Pakai yang baru</Button>
                </div>
              ))}
            </div>
          )
        }
      />

      <ConfirmDialog
        open={leaveAsk !== null}
        title={logoUploading ? 'Tinggalkan saat logo masih diunggah?' : 'Simpan perubahan Pengaturan?'}
        consequence={logoUploading ? 'Jika Anda keluar, logo dan perubahan yang belum disimpan tidak akan diterapkan.' : `Ada ${changes.length} perubahan yang belum disimpan${leaveDetail}. Kalau ditinggalkan, perubahan ini hilang.`}
        confirmLabel={logoUploading ? 'Buang perubahan' : 'Simpan & lanjut'}
        tone={logoUploading ? 'danger' : 'default'}
        cancelLabel="Tetap di sini"
        extra={logoUploading ? undefined : { label: 'Buang perubahan', tone: 'danger', onClick: discardAndLeave }}
        busy={status.kind === 'saving'}
        onConfirm={logoUploading ? discardAndLeave : saveAndLeave}
        onCancel={() => answerLeave(false)}
      />
    </div>
  )
}
