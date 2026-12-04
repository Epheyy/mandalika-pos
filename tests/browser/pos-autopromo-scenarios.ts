// Promo auto-apply: an Otomatis promo enters the cart on its own, the cashier's x dismisses it for the sale
// (through a qty change, hold + resume and a reload), and "+ Tambah" brings it back as a normal manual promo.
import type { ScenarioPage } from './fixture'

const assert = (v: unknown, m: string) => { if (!v) throw Error(m) }
const body = (page: ScenarioPage) => page.locator('body').innerText()
const addScent = async (page: ScenarioPage) => {
  await page.getByRole('searchbox').fill('SYN-M')
  await page.getByRole('searchbox').press('Enter')
  await page.getByRole('button', { name: 'Ubah Synthetic Scent M', exact: true }).waitFor()
}
const promoRow = (page: ScenarioPage) => page.getByRole('button', { name: 'Hapus promo', exact: true })
// Absence is asserted after the cart reached its final state and the reconcile had a few frames to run.
const settle = (page: ScenarioPage) => page.waitForTimeout(700)

// POS-AUTO-PROMO
export const posAutoPromo = async (page: ScenarioPage) => {
  const out: any[] = []
  await addScent(page)
  await promoRow(page).waitFor()
  assert((await body(page)).includes('Otomatis Sepuluh'), 'the auto promo enters the cart on its own')
  assert((await page.getByText('Otomatis', { exact: true }).count()) === 1, 'the entry carries the Otomatis tag')
  out.push({ entered: 'Otomatis Sepuluh is in the cart without a tap, tagged Otomatis' })

  await promoRow(page).click()
  await promoRow(page).waitFor({ state: 'detached' })
  await addScent(page) // second unit: the cart changed, the dismissed promo must stay out
  await page.waitForFunction(() => document.body.innerText.includes('200.000'))
  await settle(page)
  assert((await promoRow(page).count()) === 0 && !(await body(page)).includes('Otomatis Sepuluh'), 'the removed auto promo stays out after a quantity change')
  out.push({ dismissed: 'x removes it and it stays removed through a cart edit' })

  // Hold and resume: the dismissed set rides in the held order.
  await page.getByRole('button', { name: 'Simpan keranjang', exact: true }).click()
  await page.getByRole('button', { name: 'Simpan pesanan', exact: true }).click()
  await page.getByRole('button', { name: /^Pesanan tersimpan/ }).click()
  await page.getByRole('button', { name: /^Lanjutkan / }).click()
  await page.getByRole('button', { name: 'Ubah Synthetic Scent M', exact: true }).waitFor()
  await settle(page)
  assert((await promoRow(page).count()) === 0, 'the removed auto promo does not come back after hold and resume')
  out.push({ held: 'still removed after hold + resume' })

  // Reload: the open-cart draft carries the dismissed set too.
  await page.reload()
  await page.getByRole('button', { name: 'Ubah Synthetic Scent M', exact: true }).waitFor()
  await settle(page)
  assert((await promoRow(page).count()) === 0, 'the removed auto promo does not come back after a reload')
  out.push({ reloaded: 'still removed after a reload' })

  // "+ Tambah" is a normal manual apply: the promo is back, without the Otomatis tag.
  await page.getByRole('button', { name: 'Promo & Diskon', exact: true }).click()
  await page.getByRole('button').filter({ hasText: 'Otomatis Sepuluh' }).last().click()
  await promoRow(page).first().waitFor()
  assert((await page.getByText('Otomatis', { exact: true }).count()) === 0, 'a promo added by hand is manual: no Otomatis tag')
  out.push({ readded: '+ Tambah re-adds it as a manual promo' })
  return out
}

// POS-SPIN-WHEEL: an Otomatis Spin Wheel promotion (2 bundles per spin) opens its prize pop-up by itself once per
// spin count; closing it without picks does not reopen it until the cart earns more spins; a prize is a Rp 0 line and
// "Tanpa hadiah" answers a spin with no line.
export const spinWheelAutoOpen = async (page: ScenarioPage) => {
  const out: any[] = []
  const addBundle = async () => {
    await page.getByRole('button', { name: /^Bundle EXT 120ml/ }).first().click()
  }
  // Closing the picker leaves the Promo & Diskon panel open behind it; "Kembali" goes back to the cart.
  const closePanel = async () => {
    const back = page.getByRole('button', { name: 'Kembali', exact: true })
    if (await back.count()) await back.first().click()
    await page.getByRole('heading', { name: 'Promo & Diskon' }).waitFor({ state: 'detached' })
  }
  const popup = (spins: number) => page.getByText(`Hadiah Spin Wheel · ${spins} putaran`, { exact: true })
  const prizeLines = () => page.getByText('Hadiah Promo', { exact: true }).count()

  await addBundle()
  await settle(page)
  assert((await page.getByText(/^Hadiah Spin Wheel/).count()) === 0, 'one bundle earns no spin: no pop-up')
  await addBundle()
  await popup(1).waitFor()
  out.push({ opened: 'two bundles open "Hadiah Spin Wheel · 1 putaran" by themselves' })

  await page.getByRole('button', { name: 'Batal', exact: true }).click()
  await popup(1).waitFor({ state: 'detached' })
  await closePanel()
  await settle(page)
  assert((await page.getByText(/^Hadiah Spin Wheel/).count()) === 0, 'closing without picks does not reopen it')
  out.push({ closed: 'Batal closes it and it stays closed' })

  await addBundle()
  await settle(page)
  assert((await page.getByText(/^Hadiah Spin Wheel/).count()) === 0, 'three bundles earn no new spin: still closed')
  await addBundle()
  await popup(2).waitFor() // 4 bundles = 2 spins, none answered yet
  out.push({ reopened: 'four bundles reopen it with 2 putaran' })

  await page.getByRole('button', { name: 'Tambah Synthetic Tester · M', exact: true }).click()
  await page.getByRole('button', { name: 'Tanpa hadiah', exact: true }).click()
  await popup(2).waitFor({ state: 'detached' })
  if (await page.getByRole('heading', { name: 'Promo & Diskon' }).count()) await closePanel()
  await page.getByText('Hadiah Promo', { exact: true }).waitFor()
  assert((await prizeLines()) === 1, 'one prize line after pick 1 + Tanpa hadiah')
  assert((await page.getByText('Gratis', { exact: true }).count()) === 1, 'the prize line is Gratis (Rp 0)')
  out.push({ answered: 'one prize + Tanpa hadiah leaves one Rp 0 prize line' })

  await addBundle()
  await addBundle()
  await popup(1).waitFor() // 6 bundles = 3 spins, 2 answered
  await page.getByRole('button', { name: 'Tanpa hadiah', exact: true }).click()
  await popup(1).waitFor({ state: 'detached' })
  if (await page.getByRole('heading', { name: 'Promo & Diskon' }).count()) await closePanel()
  await settle(page)
  assert((await prizeLines()) === 1, 'Tanpa hadiah on the next spin adds no line')
  out.push({ extraSpin: 'two more bundles reopen it with 1 putaran; Tanpa hadiah adds no line' })
  return out
}
