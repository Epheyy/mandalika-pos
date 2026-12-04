import type { Product, Promotion, PromotionInput } from '@mandalika/api'
import { promotionKeyError } from './promotionKeyValidation'

export type PromoType = PromotionInput['type']

/** A problem with one field. `required` is held back until the form has been touched (a new form opens quiet). */
export interface FormProblem {
  /** DOM id of the field, so the summary can focus it. */
  fieldId: string
  /** Short name for the error summary. */
  label: string
  message: string
  kind: 'required' | 'invalid'
}

/** Mirrors the server's 400 text (validatePromotionBasics). */
export const AUTO_APPLY_CODE_ONLY_MESSAGE = 'Promo otomatis tidak bisa sekaligus hanya via kode'

export const PROMO_FIELD = {
  name: 'promo-name',
  value: 'promo-value',
  endDate: 'promo-end-date',
  products: 'promo-products',
  tiers: 'promo-tiers',
  bundle: 'promo-bundle',
  bundleDiscount: 'promo-bundle-discount',
  hours: 'promo-hours-from',
  maxApplications: 'promo-max-applications',
  autoApply: 'promo-auto-apply',
  spinWheel: 'promo-spin-wheel',
} as const

export type BxgyConfig = NonNullable<PromotionInput['bxgyConfig']>
export type TierRow = { minSubtotal: number; kind: 'percentage' | 'fixed'; value: number }
export type BundleSlotRow = { productKeys: string[]; quantity: number }
export type BundleConfig = { slots: BundleSlotRow[]; bundlePrice: number; maxApplications: number }

export const DEFAULT_BXGY: BxgyConfig & { maxApplications: number } = {
  buyQuantity: 2,
  getQuantity: 1,
  buyProductIds: [],
  getProductIds: [],
  getDiscountKind: 'percentage',
  getDiscountValue: 100,
  maxApplications: 0,
}
export const DEFAULT_TIERED: { tiers: TierRow[] } = { tiers: [{ minSubtotal: 100000, kind: 'percentage', value: 10 }] }
export type BundleDiscountConfig = NonNullable<PromotionInput['bundleDiscountConfig']>
/** Empty lines/sizes mean every line / every size. */
export const DEFAULT_BUNDLE_DISCOUNT: BundleDiscountConfig = { kind: 'percentage', lines: [], sizes: [] }
export const DEFAULT_BUNDLE: BundleConfig = { slots: [{ productKeys: [], quantity: 1 }], bundlePrice: 0, maxApplications: 0 }

export type SpinWheelConfig = NonNullable<PromotionInput['spinWheelConfig']>
export type SpinPrize = SpinWheelConfig['prizes'][number]
export const DEFAULT_SPIN_WHEEL: SpinWheelConfig = { bundlesPerSpin: 2, prizes: [] }
const SPIN_BUNDLES_MIN = 1
const SPIN_BUNDLES_MAX = 20

/** Picker keys ("pid" = every variant of the product, "pid|size" = that variant) to prizes, without duplicates. */
export function spinPrizesFromKeys(keys: readonly string[], products: readonly Product[]): SpinPrize[] {
  const out: SpinPrize[] = []
  const seen = new Set<string>()
  const add = (productId: string, variantSize: string) => {
    const k = `${productId}|${variantSize}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ productId, variantSize })
  }
  for (const key of keys) {
    const cut = key.indexOf('|')
    if (cut >= 0) {
      add(key.slice(0, cut), key.slice(cut + 1))
      continue
    }
    for (const v of products.find((p) => p.id === key)?.variants ?? []) add(key, v.size)
  }
  return out
}

/** Prizes back to picker keys ("pid|size"). */
export const spinPrizeKeys = (prizes: readonly SpinPrize[] | undefined): string[] => (prizes ?? []).map((p) => `${p.productId}|${p.variantSize}`)

export const EMPTY_PROMO: PromotionInput = {
  name: '', description: '', type: 'percentage', value: 0, minPurchase: 0,
  applicableProductIds: [], applicableVariantKeys: [], isActive: true,
  combinable: false, codeOnly: false, autoApply: false, outletIds: [], activeFromHour: '', activeToHour: '', activeDays: [],
}

/**
 * The editable form of a stored promotion. EVERY field of PromotionInput is carried, including the two the form
 * has no control for (`applicableVariantSizes`, `combinableWith`): the server rewrites every column on a PUT, so a
 * field left out here would be wiped by an untouched edit, a duplicate or a status switch. Nulls stay null (never
 * `|| 0` / `?? false`) so an untouched save changes nothing. Used by edit, duplicate, the status Switch and undo.
 */
export function promotionToInput(p: Promotion): PromotionInput {
  return {
    name: p.name,
    description: p.description ?? undefined,
    type: p.type,
    value: p.value,
    minPurchase: p.minPurchase ?? null,
    applicableProductIds: p.applicableProductIds ?? undefined,
    applicableVariantKeys: p.applicableVariantKeys ?? undefined,
    applicableVariantSizes: p.applicableVariantSizes ?? undefined,
    outletIds: p.outletIds ?? undefined,
    combinable: p.combinable ?? null,
    combinableWith: p.combinableWith ?? undefined,
    activeFromHour: p.activeFromHour ?? undefined,
    activeToHour: p.activeToHour ?? undefined,
    activeDays: p.activeDays ?? undefined,
    isActive: p.isActive,
    startDate: p.startDate ?? undefined,
    endDate: p.endDate ?? undefined,
    codeOnly: p.codeOnly,
    autoApply: p.autoApply ?? false,
    bxgyConfig: p.bxgyConfig ?? null,
    tieredConfig: p.tieredConfig ?? null,
    bundleConfig: p.bundleConfig ?? null,
    bundleDiscountConfig: p.bundleDiscountConfig ?? null,
    spinWheelConfig: p.spinWheelConfig ?? null,
  }
}

/**
 * Switching jenis seeds the new jenis' default config only when it has none. Diskon Bundle also starts combinable
 * (the server default) and drops any minimum purchase: the server refuses one for this jenis.
 */
export function selectPromoType(f: PromotionInput, type: PromoType): PromotionInput {
  const next: PromotionInput = {
    ...f,
    type,
    bxgyConfig: type === 'buy_x_get_y' ? (f.bxgyConfig ?? DEFAULT_BXGY) : f.bxgyConfig,
    tieredConfig: type === 'tiered' ? (f.tieredConfig ?? DEFAULT_TIERED) : f.tieredConfig,
    bundleConfig: type === 'bundle' ? (f.bundleConfig ?? DEFAULT_BUNDLE) : f.bundleConfig,
  }
  // Spin Wheel is always combinable (the server forces it), has no value and cannot be code-only.
  if (type === 'spin_wheel') return { ...next, spinWheelConfig: f.spinWheelConfig ?? DEFAULT_SPIN_WHEEL, combinable: true, codeOnly: false, value: 0 }
  if (type !== 'bundle_discount') return next
  return { ...next, bundleDiscountConfig: f.bundleDiscountConfig ?? DEFAULT_BUNDLE_DISCOUNT, combinable: true, minPurchase: null }
}

/** A copy for "Duplikat": same body, a suffixed name, and always inactive: a copy must not reach tablets unasked (D-79). */
export const duplicateInput = (p: Promotion): PromotionInput => ({ ...promotionToInput(p), name: `${p.name} (Salinan)`, isActive: false })

const tiersOf = (form: PromotionInput): TierRow[] => (form.tieredConfig?.tiers ?? []) as TierRow[]
const slotsOf = (form: PromotionInput): BundleSlotRow[] => (form.bundleConfig?.slots ?? []) as BundleSlotRow[]

function tieredMessage(tiers: TierRow[]): string | null {
  if (tiers.length === 0) return 'Harus ada minimal 1 tingkat.'
  const seen = new Set<number>()
  for (const t of tiers) {
    if (t.minSubtotal < 0) return 'Min. belanja tidak boleh negatif.'
    if (t.kind !== 'percentage' && t.kind !== 'fixed') return 'Tipe diskon tidak valid.'
    if (t.kind === 'percentage' && (t.value <= 0 || t.value > 100)) return 'Persentase harus antara 0 dan 100.'
    if (t.kind === 'fixed' && t.value <= 0) return 'Nominal harus lebih dari 0.'
    if (seen.has(t.minSubtotal)) return `Min. belanja Rp ${t.minSubtotal.toLocaleString('id-ID')} duplikat.`
    seen.add(t.minSubtotal)
  }
  return null
}

// Mirrors backend write.validateBundle: >=1 slot, each slot has >=1 key and quantity >= 1, bundlePrice > 0,
// and no productKey may appear in two slots.
function bundleMessage(form: PromotionInput, slots: BundleSlotRow[]): string | null {
  if (slots.length === 0) return 'Harus ada minimal 1 slot.'
  const seen = new Set<string>()
  for (const s of slots) {
    if (!s.productKeys || s.productKeys.length === 0) return 'Setiap slot harus punya minimal 1 produk.'
    if (s.quantity < 1) return 'Jumlah tiap slot minimal 1.'
    for (const k of s.productKeys) {
      if (seen.has(k)) return 'Produk tidak boleh dipakai di lebih dari satu slot.'
      seen.add(k)
    }
  }
  if (!form.bundleConfig || form.bundleConfig.bundlePrice <= 0) return 'Harga paket harus lebih dari 0.'
  return null
}

function hoursMessage(form: PromotionInput): string | null {
  const from = form.activeFromHour || ''
  const to = form.activeToHour || ''
  if ((from === '') !== (to === '')) return 'Isi kedua jam aktif atau kosongkan keduanya.'
  if (from !== '' && to !== '' && from > to) return 'Jam mulai harus lebih awal dari jam selesai (rentang lewat tengah malam tidak didukung).'
  return null
}

function maxApplicationsMessage(form: PromotionInput): string | null {
  if (form.type === 'buy_x_get_y' && (form.bxgyConfig?.maxApplications ?? 0) < 0) return 'Maks/transaksi tidak boleh negatif.'
  if (form.type === 'bundle' && (form.bundleConfig?.maxApplications ?? 0) < 0) return 'Maks. kelipatan tidak boleh negatif.'
  return null
}

/**
 * The top-level value of a plain percentage/fixed discount (promotion or code): > 0, and a percentage <= 100.
 * Mirrors the server (write.validateDiscountValue). Other types keep their numbers in a config blob. A 0 is
 * `required` (a new form starts at 0 and stays quiet until touched); a value out of range is `invalid`.
 */
export function discountValueProblem(type: string, value: number, fieldId: string, label = 'Nilai diskon'): FormProblem | null {
  if (type !== 'percentage' && type !== 'fixed') return null
  if (type === 'percentage' && (!(value > 0) || value > 100)) {
    return { fieldId, label, message: 'Maksimal 100% untuk tipe persentase, dan wajib > 0.', kind: value > 0 ? 'invalid' : 'required' }
  }
  if (!(value > 0)) return { fieldId, label, message: 'Nilai diskon wajib lebih dari 0.', kind: 'required' }
  return null
}

/** An end date before the start date (both YYYY-MM-DD, so text order is date order). Either empty = fine. */
export function dateOrderProblem(start: string | undefined, end: string | undefined, fieldId: string): FormProblem | null {
  if (start && end && end < start) return { fieldId, label: 'Tanggal berakhir', message: 'Tanggal berakhir tidak boleh sebelum tanggal mulai.', kind: 'invalid' }
  return null
}

const BUNDLE_SIZE_KEY = /^[0-9]+ml$/

/** Mirrors the server (write.validateBundleDiscount), same copy. The discount value lives in the top-level `value`. */
function bundleDiscountProblem(form: PromotionInput): FormProblem | null {
  const c = form.bundleDiscountConfig
  const bad = (fieldId: string, message: string): FormProblem => ({ fieldId, label: 'Diskon bundle', message, kind: 'invalid' })
  if (!c || (c.kind !== 'percentage' && c.kind !== 'fixed')) return bad(PROMO_FIELD.bundleDiscount, 'Pilih persen atau nominal')
  const whole = Number.isInteger(form.value)
  if (c.kind === 'percentage' && (!whole || form.value < 1 || form.value > 99)) return bad(PROMO_FIELD.value, 'Diskon persen harus 1–99')
  if (c.kind === 'fixed' && (!whole || form.value <= 0)) return bad(PROMO_FIELD.value, 'Diskon nominal harus bilangan bulat > 0')
  if ((c.sizes ?? []).some((sz) => !BUNDLE_SIZE_KEY.test(sz))) return bad(PROMO_FIELD.bundleDiscount, 'Ukuran harus seperti 120ml')
  return null
}

/** Mirrors the server (write.validateSpinWheel): 1-20 bundles per spin and at least one prize. */
function spinWheelProblems(form: PromotionInput): FormProblem[] {
  const c = form.spinWheelConfig
  const n = c?.bundlesPerSpin
  const out: FormProblem[] = []
  if (!Number.isInteger(n) || (n as number) < SPIN_BUNDLES_MIN || (n as number) > SPIN_BUNDLES_MAX) {
    out.push({ fieldId: PROMO_FIELD.spinWheel, label: 'Bundel per putaran', message: 'Bundel per putaran harus 1–20.', kind: 'invalid' })
  }
  if ((c?.prizes ?? []).length === 0) out.push({ fieldId: PROMO_FIELD.products, label: 'Hadiah', message: 'Pilih minimal 1 hadiah.', kind: 'required' })
  return out
}

/** Every problem that blocks a save, in form order. Empty means the form may be saved. */
export function promotionProblems(form: PromotionInput): FormProblem[] {
  const out: FormProblem[] = []
  const add = (fieldId: string, label: string, message: string | null, kind: FormProblem['kind'] = 'invalid') => {
    if (message) out.push({ fieldId, label, message, kind })
  }
  if (!form.name.trim()) add(PROMO_FIELD.name, 'Nama promosi', 'Nama promosi wajib diisi.', 'required')
  const valueProblem = discountValueProblem(form.type, form.value, PROMO_FIELD.value)
  if (valueProblem) out.push(valueProblem)
  if (form.type === 'bundle_discount') {
    const bd = bundleDiscountProblem(form)
    if (bd) out.push(bd)
  }
  if (form.type === 'spin_wheel') out.push(...spinWheelProblems(form))
  const dateProblem = dateOrderProblem(form.startDate, form.endDate, PROMO_FIELD.endDate)
  if (dateProblem) out.push(dateProblem)
  add(PROMO_FIELD.hours, 'Jam aktif', hoursMessage(form))
  add(PROMO_FIELD.products, 'Produk promosi', promotionKeyError(form))
  if (form.type === 'tiered') add(PROMO_FIELD.tiers, 'Tingkatan diskon', tieredMessage(tiersOf(form)))
  if (form.type === 'bundle') add(PROMO_FIELD.bundle, 'Slot paket', bundleMessage(form, slotsOf(form)))
  add(PROMO_FIELD.maxApplications, 'Batas penerapan', maxApplicationsMessage(form))
  if (form.autoApply && form.codeOnly) add(PROMO_FIELD.autoApply, 'Terapkan otomatis', AUTO_APPLY_CODE_ONLY_MESSAGE)
  return out
}
