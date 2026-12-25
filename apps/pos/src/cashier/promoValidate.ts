/**
 * POS-side promo/discount-code validator — a pure TS port of
 * backend/internal/service/promo_validate.go (SP-Promo-1). Kept in lockstep
 * with promo_validate_test.go via promoValidate.test.ts to prevent Go/TS drift.
 *
 * The POS submits every order offline through the /sync outbox, which the server
 * processes leniently (records + flags, never 422). So this is the SOLE real-time
 * guard against an invalid discount being applied at the POS.
 */

import type { components } from '@mandalika/api'

type Promotion = components['schemas']['Promotion']
type DiscountCode = components['schemas']['DiscountCode']

export type Violation =
  | 'not_started'
  | 'expired'
  | 'below_min_purchase'
  | 'wrong_day'
  | 'outside_hours'
  | 'wrong_outlet'
  | 'usage_limit_reached'
  | 'code_only'
  | 'requires_customer'
  | 'wrong_customer'

export interface PromoEvalContext {
  now: Date
  outletId: string
  subtotal: number
  hasCustomer: boolean
  customerId?: string
  /** Outlet timezone from the sync bundle (outletTimezone); absent = Asia/Jakarta. */
  timezone?: string | null
}

// A28 Phase B: gating follows the OUTLET's local clock. Fixed UTC offsets (no DST in
// Indonesia, no Intl/tzdata dependency on the WebView), mirroring backend/internal/bizday.
const DEFAULT_TIMEZONE = 'Asia/Jakarta'
const ZONE_OFFSET_MIN: Record<string, number> = {
  'Asia/Jakarta': 7 * 60,
  'Asia/Makassar': 8 * 60,
  'Asia/Jayapura': 9 * 60,
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

// Wall-clock parts of `now` in the outlet zone. An absent (old server bundle) or unknown
// timezone is Asia/Jakarta. We shift the UTC epoch by the zone offset then read the UTC
// getters, which yields the local calendar date / weekday / HH:MM.
export function zoneParts(now: Date, tz?: string | null): { dateStr: string; weekday: number; hhmm: string } {
  const offset = ZONE_OFFSET_MIN[tz ?? ''] ?? ZONE_OFFSET_MIN[DEFAULT_TIMEZONE]
  const w = new Date(now.getTime() + offset * 60_000)
  const dateStr = `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}`
  return { dateStr, weekday: w.getUTCDay(), hhmm: `${pad2(w.getUTCHours())}:${pad2(w.getUTCMinutes())}` }
}

// Normalize an API date that may be "YYYY-MM-DD" or a full ISO datetime to a
// calendar-date string for lexicographic (== calendar) comparison.
function dateOnly(s: string): string {
  return s.slice(0, 10)
}

export function validatePromo(p: Promotion, ctx: PromoEvalContext): Violation[] {
  const v: Violation[] = []
  const { dateStr, weekday, hhmm } = zoneParts(ctx.now, ctx.timezone)

  if (p.startDate && dateStr < dateOnly(p.startDate)) v.push('not_started')
  if (p.endDate && dateStr > dateOnly(p.endDate)) v.push('expired')
  if (p.minPurchase != null && ctx.subtotal < p.minPurchase) v.push('below_min_purchase')
  if (p.activeDays && p.activeDays.length > 0 && !p.activeDays.includes(weekday)) v.push('wrong_day')
  // Both bounds required to gate; a half-set window is treated as no constraint.
  if (p.activeFromHour && p.activeToHour) {
    if (hhmm < p.activeFromHour || hhmm > p.activeToHour) v.push('outside_hours')
  }
  if (p.outletIds && p.outletIds.length > 0 && !p.outletIds.includes(ctx.outletId)) v.push('wrong_outlet')
  return v
}

export function validateCode(c: DiscountCode, ctx: PromoEvalContext): Violation[] {
  const v: Violation[] = []
  const { dateStr } = zoneParts(ctx.now, ctx.timezone)

  if (c.startDate && dateStr < dateOnly(c.startDate)) v.push('not_started')
  if (c.endDate && dateStr > dateOnly(c.endDate)) v.push('expired')
  if (c.minPurchase != null && ctx.subtotal < c.minPurchase) v.push('below_min_purchase')
  // usage_limit of 0 (or absent) means UNLIMITED — only enforce a positive cap.
  if (c.usageLimit != null && c.usageLimit > 0 && c.usageCount >= c.usageLimit) {
    v.push('usage_limit_reached')
  }
  if (c.perCustomerLimit != null && !ctx.hasCustomer) v.push('requires_customer')
  // A code assigned to a specific customer (SP-Code-4) only validates for that
  // exact customer; a null/undefined cart customer never matches a real id.
  if (c.customerId != null && c.customerId !== ctx.customerId) v.push('wrong_customer')
  return v
}

const MESSAGES: Record<Violation, string> = {
  not_started: 'Promo belum dimulai',
  expired: 'Sudah kadaluarsa',
  below_min_purchase: 'Belum memenuhi minimum belanja',
  outside_hours: 'Tidak berlaku pada jam ini',
  wrong_day: 'Tidak berlaku hari ini',
  wrong_outlet: 'Tidak berlaku di outlet ini',
  usage_limit_reached: 'Kuota kode diskon sudah habis',
  code_only: 'Promo ini hanya bisa dipakai lewat kode',
  requires_customer: 'Pilih pelanggan dulu untuk kode ini',
  wrong_customer: 'Kode ini khusus untuk pelanggan tertentu',
}

export function violationMessage(v: Violation): string {
  return MESSAGES[v]
}

// When a discount code is linked to a promotion, the promotion supplies all
// discount mechanics. This payload is carried on AppliedPromoCode so the
// pricing layer (computePricing) can delegate to calcPromoDiscount instead of
// applying the code's own flat value.
export interface LinkedPromotionInfo {
  id: string
  type: string
  value: number
  applicableProductIds?: string[] | null
  applicableVariantKeys?: string[] | null
  isBOGO: boolean
  /** Promotion version at selection time (A10); absent when the cached promotion predates it. */
  version?: number
  bxgyConfig?: Promotion['bxgyConfig']
  tieredConfig?: Promotion['tieredConfig']
  bundleConfig?: Promotion['bundleConfig']
  bundleDiscountConfig?: Promotion['bundleDiscountConfig']
}

export interface AppliedPromoCode {
  code: string
  value: number
  type: Promotion['type']
  combinable?: boolean
  /** Code version at selection time (A10); absent when the cached code predates it. */
  version?: number
  /** Present only for codes that link to a promotion (SP-Promo-3c). */
  promotion?: LinkedPromotionInfo
}

export type ApplyCodeDecision =
  | { ok: true; code: AppliedPromoCode }
  | { ok: false; reason: string }

// Pure decision for applying a typed promo code: find an active code by name
// (case-insensitive), validate it, and either return the payload to dispatch or
// a human reason to show. The handler stays a thin wrapper around this.
//
// SP-Promo-3c: when the code carries a promotionId, the linked promotion
// supplies ALL discount mechanics (type/value/scoping/BOGO). Both the code's
// own constraints AND the promotion's constraints must pass (intersection rule,
// mirroring resolvePromos in promo_validate.go).
export function decideApplyCode(
  typed: string,
  codes: DiscountCode[],
  ctx: PromoEvalContext,
  promotions: Promotion[] = [],
): ApplyCodeDecision {
  const upper = typed.trim().toUpperCase()
  const dc = codes.find((d) => d.code.toUpperCase() === upper && d.isActive)
  if (!dc) return { ok: false, reason: 'Kode tidak ditemukan' }

  const codeViolations = validateCode(dc, ctx)

  if (dc.promotionId) {
    // Linked code: find the active promotion
    const promo = promotions.find((p) => p.id === dc.promotionId && p.isActive)
    if (!promo) return { ok: false, reason: 'Promo tertaut tidak tersedia' }

    // Intersection: code constraints ∩ promotion constraints must all pass
    const all = [...codeViolations, ...validatePromo(promo, ctx)]
    if (all.length > 0) return { ok: false, reason: violationMessage(all[0]) }

    return {
      ok: true,
      code: {
        code: dc.code,
        value: promo.value,
        type: promo.type,
        combinable: promo.combinable ?? false,
        ...(dc.version === undefined ? {} : { version: dc.version }),
        promotion: {
          id: promo.id,
          type: promo.type,
          value: promo.value,
          applicableProductIds: promo.applicableProductIds,
          applicableVariantKeys: promo.applicableVariantKeys,
          isBOGO: promo.type === 'bogo',
          ...(promo.version === undefined ? {} : { version: promo.version }),
          bxgyConfig: promo.bxgyConfig ?? null,
          tieredConfig: promo.tieredConfig ?? null,
          bundleConfig: promo.bundleConfig ?? null,
          bundleDiscountConfig: promo.bundleDiscountConfig ?? null,
        },
      },
    }
  }

  // Unlinked code: today's behavior unchanged
  if (codeViolations.length > 0) return { ok: false, reason: violationMessage(codeViolations[0]) }
  // Twin of the server's unlinked-code branch: the code's own flag gates stacking (a missing flag is exclusive).
  return { ok: true, code: { code: dc.code, value: dc.value, type: dc.type, combinable: dc.combinable ?? false, ...(dc.version === undefined ? {} : { version: dc.version }) } }
}
