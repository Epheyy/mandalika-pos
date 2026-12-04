import type { Dispatch, SetStateAction } from 'react'
import type { Product, PromotionInput } from '@mandalika/api'
import { Field, Input } from '../../ui/Field'
import { ProductVariantPicker } from '../customers/ProductVariantPicker'
import { DEFAULT_SPIN_WHEEL, PROMO_FIELD, spinPrizeKeys, spinPrizesFromKeys } from './promotionForm'

interface SpinWheelFieldsProps {
  form: PromotionInput
  setForm: Dispatch<SetStateAction<PromotionInput>>
  products: Product[]
  errors: Readonly<Record<string, string>>
}

/** The Spin Wheel jenis: bundles bought per spin and the prize pool (each prize is given at Rp 0). */
export function SpinWheelFields({ form, setForm, products, errors }: SpinWheelFieldsProps) {
  const config = form.spinWheelConfig ?? DEFAULT_SPIN_WHEEL
  const setConfig = (patch: Partial<typeof DEFAULT_SPIN_WHEEL>) =>
    setForm((f) => ({ ...f, spinWheelConfig: { ...(f.spinWheelConfig ?? DEFAULT_SPIN_WHEEL), ...patch } }))
  const prizeError = errors[PROMO_FIELD.products]

  return (
    <div className="space-y-4 rounded-xl bg-paper-1 p-3">
      <Input
        id={PROMO_FIELD.spinWheel}
        label="Bundel per putaran"
        type="number"
        min={1}
        max={20}
        value={Number.isNaN(config.bundlesPerSpin) ? '' : config.bundlesPerSpin}
        error={errors[PROMO_FIELD.spinWheel]}
        // An emptied box stays NaN (so the save check flags it) instead of snapping to a number the user did not type.
        onChange={(e) => setConfig({ bundlesPerSpin: e.target.value === '' ? Number.NaN : parseInt(e.target.value, 10) })}
      />
      <div id={PROMO_FIELD.products} tabIndex={-1}>
        <Field label="Hadiah" hint="Pelanggan memilih satu hadiah gratis setiap putaran. Centang produk untuk memasukkan semua variannya." error={prizeError}>
          <ProductVariantPicker
            products={products}
            value={spinPrizeKeys(config.prizes)}
            onChange={(keys) => setConfig({ prizes: spinPrizesFromKeys(keys, products) })}
          />
        </Field>
      </div>
    </div>
  )
}
