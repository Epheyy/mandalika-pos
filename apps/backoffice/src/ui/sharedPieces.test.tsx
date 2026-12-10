import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DataTable, type Column } from './DataTable'
import { DisabledHint } from './DisabledHint'
import { FilterBar } from './FilterBar'
import { ListTitle } from './ListTitle'
import { MessageStrip } from './MessageStrip'
import { PageHeader } from './PageHeader'
import { Tabs } from './Tabs'
import { Button } from './Button'
import { StatTiles } from './StatTiles'

const noop = () => {}
const tabs = [
  { id: 'a', label: 'Satu' },
  { id: 'b', label: 'Dua', dirty: true },
] as const

describe('PageHeader meta and tabs', () => {
  it('puts meta under the title and tabs under the row', () => {
    const html = renderToStaticMarkup(<PageHeader title="Pengguna" meta="13 pengguna" tabs={<div data-x="tabs" />} actions={<b>Aksi</b>} />)
    expect(html.indexOf('Pengguna')).toBeLessThan(html.indexOf('13 pengguna'))
    expect(html.indexOf('Aksi')).toBeLessThan(html.indexOf('data-x="tabs"'))
  })
  it('renders no wrapper and no meta without the new props', () => {
    const html = renderToStaticMarkup(<PageHeader title="Produk" className="mb-4" />)
    expect(html.startsWith('<div class="flex items-start justify-between gap-4 flex-wrap mb-4">')).toBe(true)
  })
})

describe('Tabs variants', () => {
  it('keeps the pill look by default', () => {
    const html = renderToStaticMarkup(<Tabs value="a" onChange={noop} tabs={tabs} />)
    expect(html).toContain('rounded-xl bg-ink-900/5 p-1')
    expect(html).toContain('bg-white text-ink-900 shadow-sm')
  })
  it('underline marks the selected tab with a brand border and a hairline strip', () => {
    const html = renderToStaticMarkup(<Tabs variant="underline" value="a" onChange={noop} tabs={tabs} scope="s" />)
    expect(html).toContain('var(--color-paper-2)')
    expect(html).toContain('overflow-y-hidden')
    expect(html).toContain('border-brand-strong')
    expect(html).toContain('role="tab"')
    expect(html).toContain('data-tab-key="s.a"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('data-dirty="true"')
  })
  it('sub is the lighter second level', () => {
    const html = renderToStaticMarkup(<Tabs variant="sub" value="b" onChange={noop} tabs={tabs} />)
    expect(html).toContain('bg-paper-1')
    expect(html).toContain('text-xs')
    expect(html).not.toContain('border-brand-strong')
  })
  it('selected and unselected tabs share the same weight in every variant', () => {
    for (const variant of ['pill', 'underline', 'sub'] as const) {
      const html = renderToStaticMarkup(<Tabs variant={variant} value="a" onChange={noop} tabs={tabs} />)
      expect(html).not.toContain('font-bold')
      expect(html).toContain('tabular-nums')
    }
  })
})

describe('FilterBar labelPosition', () => {
  it('Select inline (default) has aria-label and no <label>', () => {
    const html = renderToStaticMarkup(<FilterBar.Select label="Kategori" value="" onChange={noop} options={[{ value: '', label: 'Semua' }]} />)
    expect(html).toContain('aria-label="Kategori"')
    expect(html).not.toContain('<label')
    expect(html).not.toContain('data-field-above')
  })
  it('Select above renders a real label tied to the select, keeping the aria-label', () => {
    const html = renderToStaticMarkup(<FilterBar.Select labelPosition="above" label="Kategori" value="" onChange={noop} options={[{ value: '', label: 'Semua' }]} />)
    const id = /<select id="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`<label for="${id}"`)
    expect(html).toContain('aria-label="Kategori"')
    expect(html).toContain('data-field-above')
  })
  it('Search above renders a label for the input', () => {
    const html = renderToStaticMarkup(<FilterBar.Search labelPosition="above" label="Cari produk" value="" onChange={noop} />)
    const id = /<input id="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`<label for="${id}"`)
    expect(html).toContain('aria-label="Cari produk"')
  })
  it('Search inline has no label', () => {
    const html = renderToStaticMarkup(<FilterBar.Search label="Cari produk" value="" onChange={noop} />)
    expect(html).not.toContain('<label')
  })
  it('Field labels its control, or names a group without htmlFor', () => {
    const withFor = renderToStaticMarkup(
      <FilterBar.Field label="Status" htmlFor="st">
        <input id="st" />
      </FilterBar.Field>,
    )
    expect(withFor).toContain('<label for="st"')
    const group = renderToStaticMarkup(
      <FilterBar.Field label="Rentang">
        <span />
      </FilterBar.Field>,
    )
    expect(group).toContain('role="group"')
    expect(group).toContain('aria-label="Rentang"')
  })
  it('the shell stays role=search and bottom-aligns when fields sit above', () => {
    const html = renderToStaticMarkup(<FilterBar>x</FilterBar>)
    expect(html).toContain('role="search"')
    expect(html).toContain('has-[[data-field-above]]:items-end')
  })
})

describe('ListTitle', () => {
  it('formats the count with id-ID grouping and shows description and actions', () => {
    const html = renderToStaticMarkup(<ListTitle title="Pelanggan" count={1250} description="Semua outlet" actions={<a href="#k">Kelola segmen</a>} />)
    expect(html).toContain('<h3')
    expect(html).toContain('Pelanggan (1.250)')
    expect(html).toContain('Semua outlet')
    expect(html).toContain('Kelola segmen')
  })
  it('omits the count when not given', () => {
    expect(renderToStaticMarkup(<ListTitle title="Pelanggan" />)).toContain('>Pelanggan</h3>')
  })
})

describe('MessageStrip', () => {
  it('uses note, status and alert roles by tone', () => {
    const role = (tone: 'info' | 'warning' | 'error' | 'success') => /role="([^"]+)"/.exec(renderToStaticMarkup(<MessageStrip tone={tone}>x</MessageStrip>))?.[1]
    expect(role('info')).toBe('note')
    expect(role('warning')).toBe('status')
    expect(role('success')).toBe('status')
    expect(role('error')).toBe('alert')
  })
  it('lets the role be overridden, carries an id, a title and an icon', () => {
    const html = renderToStaticMarkup(
      <MessageStrip tone="warning" id="why" role="alert" title="Perhatian">
        Isi
      </MessageStrip>,
    )
    expect(html).toContain('id="why"')
    expect(html).toContain('role="alert"')
    expect(html).toContain('Perhatian')
    expect(html).toContain('<svg')
  })
  it('shows the dismiss button only with onClose', () => {
    expect(renderToStaticMarkup(<MessageStrip tone="info">x</MessageStrip>)).not.toContain('Tutup pesan')
    expect(renderToStaticMarkup(<MessageStrip tone="info" onClose={noop}>x</MessageStrip>)).toContain('aria-label="Tutup pesan"')
  })
})

describe('disabled with a reason', () => {
  it('Button passes aria-describedby through and DisabledHint carries the id', () => {
    const html = renderToStaticMarkup(
      <>
        <Button disabled aria-describedby="why">
          Simpan
        </Button>
        <DisabledHint id="why">Isi nama dulu.</DisabledHint>
      </>,
    )
    expect(html).toContain('aria-describedby="why"')
    expect(html).toContain('<p id="why"')
  })
})

describe('DataTable title row', () => {
  type Row = { id: string; name: string }
  const columns: Column<Row>[] = [
    { id: 'name', header: 'Nama', cell: (r) => r.name },
    { id: 'extra', header: 'Tambahan', cell: () => 'x' },
  ]
  const rows: Row[] = [{ id: '1', name: 'A' }]
  const base = { caption: 'Daftar', columns, rows, rowKey: (r: Row) => r.id, columnPrefsKey: 'k' }

  it('without title keeps the Kolom-only row', () => {
    const html = renderToStaticMarkup(<DataTable {...base} />)
    expect(html).not.toContain('<h3')
    expect(html).toContain('Kolom')
    expect(html).toContain('<caption class="sr-only">Daftar</caption>')
  })
  it('with title renders the title row and moves Kolom into it', () => {
    const html = renderToStaticMarkup(<DataTable {...base} title="Produk" titleCount={1250} titleActions={<a href="#s">Kelola segmen</a>} />)
    expect(html).toContain('<h3')
    expect(html).toContain('Produk (1.250)')
    expect(html.indexOf('<h3')).toBeLessThan(html.indexOf('Kolom'))
    expect(html.indexOf('Kelola segmen')).toBeLessThan(html.indexOf('Kolom'))
    expect(html.match(/Kolom</g)?.length).toBe(1)
    expect(html).toContain('<caption class="sr-only">Daftar</caption>')
  })
  it('with title but no column prefs shows no Kolom button', () => {
    const html = renderToStaticMarkup(<DataTable {...base} columnPrefsKey={undefined} title="Produk" />)
    expect(html).toContain('Produk')
    expect(html).not.toContain('Kolom')
  })
})

describe('StatTiles', () => {
  it('puts each label before its value in a description list', () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[{ label: 'Jumlah shift', value: '12' }, { label: 'Refund', value: 'Rp 5.000', note: 'Mengikuti shift' }]} />)
    expect(html.startsWith('<dl')).toBe(true)
    expect(html.indexOf('<dt')).toBeLessThan(html.indexOf('12'))
    expect(html.indexOf('Jumlah shift')).toBeLessThan(html.indexOf('>12<'))
    expect(html).toContain('Mengikuti shift')
  })
  it('keeps the minus sign and turns a negative value red', () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[{ label: 'Penjualan bersih', value: '-Rp 5.000', negative: true }, { label: 'Kotor', value: 'Rp 1.000' }]} />)
    expect(html).toContain('text-danger')
    expect(html).toContain('-Rp 5.000')
    expect(html.match(/text-danger/g)).toHaveLength(1)
  })
  it('prints no note line without a note', () => {
    expect(renderToStaticMarkup(<StatTiles tiles={[{ label: 'A', value: '1' }]} />).match(/<dd/g)).toHaveLength(1)
  })
})
