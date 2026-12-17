import { useState, type ComponentProps } from 'react'
import { Tabs } from '../../../ui/Tabs'
import { WaTemplateCard } from '../WaTemplateCard'
import { ReceiptPageCard } from '../receiptPage/ReceiptPageCard'
import { StrukSection } from './StrukSection'
import './struk.css'

type Channel = 'print' | 'wa' | 'digital'

/** Keep each editor mounted. Switching channels must preserve drafts and the leave guards. */
export function ReceiptSettings({ onOpenDocuments, ...props }: ComponentProps<typeof StrukSection> & { onOpenDocuments: () => void }) {
  const [channel, setChannel] = useState<Channel>('print')
  const [print, setPrint] = useState(false)
  const [wa, setWa] = useState(false)
  const [digital, setDigital] = useState(false)
  return (
    <section className="receipt-settings" aria-label="Pengaturan struk">
      <div className="receipt-navigation">
        <Tabs<Channel> scope="receipt" variant="sub" label="Jenis struk" value={channel} onChange={setChannel} tabs={[
          { id: 'print', label: 'Cetak', dirty: print },
          { id: 'wa', label: 'WhatsApp', dirty: wa },
          { id: 'digital', label: 'Digital', dirty: digital },
        ]} />
        <p>{channel === 'print' ? 'Tablet mengambil desain saat sinkron berikutnya.' : 'Perubahan berlaku untuk semua outlet.'}</p>
      </div>
      <div hidden={channel !== 'print'}>
        <StrukSection {...props} onDirtyChange={setPrint} />
      </div>
      <div hidden={channel !== 'wa'} className="receipt-channel">
        <h2 className="sr-only">Pesan WhatsApp</h2>
        <WaTemplateCard onDirtyChange={setWa} />
      </div>
      <div hidden={channel !== 'digital'} className="receipt-channel">
        <h2 className="sr-only">Struk digital</h2>
        <ReceiptPageCard onDirtyChange={setDigital} onOpenDocuments={onOpenDocuments} />
      </div>
    </section>
  )
}
