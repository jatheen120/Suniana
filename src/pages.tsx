import { createContext, Fragment, useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from '@/integrations/supabase/client'
import { calcItem, calcTotals, toMm } from '@/utils/billing'
import { rangeFor, saveCsv, saveXlsx, type Preset } from '@/utils/report'
import { Bar, BarChart, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const input = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 print:hidden'
const button = 'inline-flex items-center rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-700 disabled:opacity-50 print:hidden'
const button2 = 'inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50 print:hidden'
const tone = (v: string) => ['paid', 'approved', 'completed', 'final', 'confirmed', 'active', 'closed', 'resolved', 'converted'].includes(v) ? 'bg-green-100 text-green-800' : ['partially_paid', 'in_progress', 'assigned', 'delayed', 'medium', 'sent'].includes(v) ? 'bg-amber-100 text-amber-800' : ['overdue', 'cancelled', 'void', 'rejected', 'high', 'expired'].includes(v) ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'
const Badge = ({ v }: { v: string }) => <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone(v)}`}>{String(v).replace(/_/g, ' ')}</span>
const inr = (n: number) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })
const db = () => supabase!
type Row = Record<string, any>
export const Role = createContext('employee')

function useRows(table: string, order: string) {
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  async function load() {
    const { data, error } = await db().from(table).select('*').order(order, { ascending: order !== 'created_at' })
    if (error) setError(error.message)
    else setRows(data)
  }
  useEffect(() => { load() }, [table])
  return { rows, error, setError, load }
}
const Err = ({ text }: { text: string }) => text ? <p role="alert" className="my-2 text-sm text-red-600">{text}</p> : null
const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="my-3 overflow-x-auto rounded-lg border bg-white"><table className="w-full text-left text-sm [&_td]:border-t [&_td]:px-3 [&_td]:py-2.5 [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-2 [&_th]:text-xs [&_th]:font-medium [&_th]:uppercase [&_th]:text-slate-500 [&_tbody_tr:hover]:bg-slate-50">
    <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
)

export function Login() {
  const [msg, setMsg] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const { error } = await db().auth.signInWithPassword({ email: String(f.get('email')), password: String(f.get('password')) })
    setMsg(error?.message === 'Failed to fetch' ? 'Cannot reach Supabase. Use "Change Supabase connection" below and re-enter the Project URL.' : error?.message ?? '')
  }
  return (
    <form onSubmit={submit} className="mx-auto mt-24 flex max-w-sm flex-col gap-3 rounded-xl border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Sunaina Traders</h1>
      <input className={input} name="email" type="email" placeholder="Email" required />
      <input className={input} name="password" type="password" placeholder="Password" required />
      <button className={button}>Log in</button>
      <button type="button" className="text-left text-sm underline" onClick={async e => {
        const email = String(new FormData(e.currentTarget.form!).get('email') ?? '')
        if (!email) return setMsg('Enter your email first.')
        const { error } = await db().auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
        setMsg(error?.message ?? 'If this email has an account, a reset link has been sent.')
      }}>Forgot password?</button>
      <button type="button" className="text-left text-sm underline" onClick={() => { localStorage.removeItem('st_url'); localStorage.removeItem('st_key'); location.reload() }}>Change Supabase connection</button>
      <Err text={msg} />
    </form>
  )
}

export function NewPassword({ done }: { done: () => void }) {
  const [msg, setMsg] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { error } = await db().auth.updateUser({ password: String(new FormData(e.currentTarget).get('password')) })
    if (error) setMsg(error.message); else done()
  }
  return (
    <form onSubmit={submit} className="mx-auto mt-24 flex max-w-sm flex-col gap-3 rounded-xl border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Choose a new password</h1>
      <input className={input} name="password" type="password" minLength={8} placeholder="New password (8+ characters)" required />
      <button className={button}>Save password</button>
      <Err text={msg} />
    </form>
  )
}

// "key:Label", with # marking numbers
function Crud({ title, table, fields, order = 'name', action }: { title: string; table: string; fields: string[]; order?: string; action?: (r: Row) => React.ReactNode }) {
  const { rows, error, setError, load } = useRows(table, order)
  const [edit, setEdit] = useState<Row | null>(null)
  const [search, setSearch] = useState('')
  const canEdit = useContext(Role) === 'admin' || table === 'customers'
  const single = table === 'business_settings'
  const current = single ? rows[0] : edit
  const cols = fields.map(f => ({ key: f.split(':')[0].replace('#', ''), label: f.split(':')[1], num: f[0] === '#' }))
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const values: Row = {}
    for (const c of cols) {
      const v = String(data.get(c.key)).trim()
      if (v !== '') values[c.key] = c.num ? Number(v) : v
      else if (current) values[c.key] = c.key === 'min_stock' || c.key === 'stock' ? 0 : null
    }
    const q = current ? db().from(table).update(values).eq('id', current.id).select() : db().from(table).insert(values).select()
    const { data: saved, error } = await q
    if (error || !saved?.length) return setError(error?.message ?? 'Not saved: you do not have permission.')
    setError(''); setEdit(null); form.reset(); load()
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">{title}</h1>
      {canEdit && <form key={current?.id ?? 'new'} onSubmit={save} className="my-4 flex flex-wrap items-end gap-2">
        {cols.map(c => <label key={c.key} className="text-xs">{c.label}<br />
          <input className={input} name={c.key} type={c.num ? 'number' : 'text'} step="0.01" min="0" defaultValue={current?.[c.key] ?? ''} required={c.key === 'name' || c.key === 'code' || c.key === 'rate'} /></label>)}
        <button className={button}>{current ? 'Save changes' : 'Add'}</button>
        {edit && <button type="button" className={button} onClick={() => setEdit(null)}>Cancel</button>}
      </form>}
      <Err text={error} />
      {!single && <>
        <input className={input} placeholder="Search" value={search} onChange={e => setSearch(e.target.value)} />
        <Table head={[...cols.map(c => c.label), '']}>
          {rows.filter(r => cols.map(c => r[c.key]).join(' ').toLowerCase().includes(search.toLowerCase())).map(r =>
            <tr key={r.id}>{cols.map(c => <td key={c.key}>{r[c.key]}</td>)}<td>{canEdit && <button className={button} onClick={() => setEdit(r)}>Edit</button>} {action?.(r)}</td></tr>)}
        </Table>
      </>}
    </>
  )
}
function Statement({ c, back }: { c: Row; back: () => void }) {
  const { rows, error } = useRows('invoice_summary', 'date')
  const mine = rows.filter(r => r.customer_id === c.id && r.status === 'final')
  const t = (k: string) => mine.reduce((a, r) => a + Number(r[k]), 0)
  return (
    <>
      <button className={button2} onClick={back}>Back</button>
      <h2 className="mt-3 text-xl font-semibold">Statement: {c.name}</h2>
      <p className="text-sm">{[c.phone, c.address, c.city, c.gst_number].filter(Boolean).join(' · ')}</p>
      <Err text={error} />
      <Table head={['Invoice', 'Date', 'Total', 'Paid', 'Balance', 'Status']}>{mine.map(r => <tr key={r.id}><td>{r.number}</td><td>{r.date}</td><td>{inr(r.total)}</td><td>{inr(r.paid)}</td><td>{inr(r.outstanding)}</td><td><Badge v={r.payment_status} /></td></tr>)}</Table>
      <p><b>Invoiced {inr(t('total'))} · Paid {inr(t('paid'))} · Outstanding {inr(t('outstanding'))}</b></p>
      <button className={`${button} mt-3`} onClick={() => window.print()}>Print / Save PDF</button>
    </>
  )
}
export function Customers() {
  const [open, setOpen] = useState<Row | null>(null)
  if (open) return <Statement c={open} back={() => setOpen(null)} />
  return <Crud key="c" title="Customers" table="customers" fields={['name:Name', 'phone:Phone', 'city:City', 'address:Address', 'gst_number:GSTIN']} action={r => <button className={button} onClick={() => setOpen(r)}>Statement</button>} />
}
export const Products = () => <><Crud key="p" title="Products" table="products" fields={['code:Code', 'name:Name', 'glass:Glass', 'spec:Design specification', '#rate:Rate per SFT', '#min_stock:Minimum stock']} /><StockPanel /></>
export const Settings = () => <Crud key="s" title="Settings" table="business_settings" order="id" fields={['name:Business name', 'phone:Phone', 'website:Website', 'email:Email', 'address:Address (shown under the header)', 'branches:Branches', 'gst_number:GST number', 'upi_id:UPI ID', 'terms:Terms and conditions', '#tax_percent:Total GST %']} />

export const Suppliers = () => <Crud key="su" title="Suppliers" table="suppliers" fields={['name:Name', 'phone:Phone', 'address:Address', 'gst_number:GSTIN']} />


const extraKeys = ['contact', 'site', 'pqd', 'marketing', 'marketing_contact', 'reference', 'profile', 'series', 'colour', 'gasket', 'notes']
const extraLabels: Record<string, string> = { contact: 'Client contact no', site: 'Site condition', pqd: 'PQD (date)', marketing: 'Marketing person', marketing_contact: 'Marketing contact no', reference: 'Reference', profile: 'Profile', series: 'Series', colour: 'Profile colour', gasket: 'Gasket', notes: 'Notes' }
const blank = { product_id: null as string | null, code: '', glass: '', floor: '', name: '', spec: '', unit: 'mm' as 'mm' | 'ft', width: '', height: '', units: '1', rate: '' }
const spans: Record<number, string> = { 1: '', 2: 'md:col-span-2', 3: 'md:col-span-3', 4: 'md:col-span-4' }

const Field = ({ label, children, span = 1 }: { label: string; children: React.ReactNode; span?: number }) => (
  <label className={`flex flex-col gap-1 text-xs font-medium text-slate-600 ${spans[span]}`}>{label}{children}</label>
)
const Row = ({ label, value, strong, id }: { label: string; value: string; strong?: boolean; id?: string }) => (
  <div className={`flex justify-between py-1 ${strong ? 'mt-1 border-t pt-2 text-base font-semibold' : ''}`}><span>{label}</span><span data-testid={id}>{value}</span></div>
)

export function NewDoc({ kind, done, edit }: { kind: string; done: () => void; edit?: { doc: Row; items: Row[] } }) {
  const customers = useRows('customers', 'name').rows
  const products = useRows('products', 'name').rows
  const tax = useRows('business_settings', 'id').rows[0]?.tax_percent
  const [items, setItems] = useState<(typeof blank)[]>(edit ? edit.items.map(i => ({ ...blank, product_id: i.product_id, code: i.code ?? '', glass: i.glass ?? '', floor: i.floor ?? '', name: i.name, spec: i.spec ?? '', width: String(i.width_mm), height: String(i.height_mm), units: String(i.units), rate: String(i.rate) })) : [blank])
  const [h, setH] = useState(edit ? { customer_id: edit.doc.customer_id, due: edit.doc.due ?? '', transport: String(edit.doc.transport), inter_state: edit.doc.inter_state, project: edit.doc.details?.project ?? '' } : { customer_id: '', due: '', transport: '', inter_state: false, project: '' })
  const [x, setX] = useState<Record<string, string>>(() => Object.fromEntries([...extraKeys, 'discount'].map(k => [k, String(edit?.doc.details?.[k] ?? '')])))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (i: number, v: Partial<typeof blank>) => setItems(items.map((it, j) => j === i ? { ...it, ...v } : it))
  const fmt = (n: number) => String(Math.round(n * 1e6) / 1e6)
  function setUnit(i: number, unit: 'mm' | 'ft') {
    const it = items[i]
    if (it.unit === unit) return
    const conv = (v: string) => (v === '' ? '' : unit === 'ft' ? fmt(+v / 304.8) : String(toMm(+v, 'ft')))
    set(i, { unit, width: conv(it.width), height: conv(it.height) })
  }
  const lines = items.map(i => calcItem(toMm(+i.width, i.unit), toMm(+i.height, i.unit), +i.units, +i.rate))
  const totalSft = lines.reduce((t, l) => t + l.totalSft, 0)
  const t = calcTotals(lines.map(l => l.amount), +h.transport || 0, +(tax ?? 0), h.inter_state, +x.discount || 0)
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true)
    const { project, due, transport, ...rest } = h
    const payload = {
      h: { ...rest, due: due || null, transport: +transport || 0, details: { project, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== '')) } },
      items: items.map(i => ({ product_id: i.product_id, code: i.code, glass: i.glass, floor: i.floor, name: i.name || i.code || 'Item', spec: i.spec, width_mm: toMm(+i.width, i.unit), height_mm: toMm(+i.height, i.unit), units: +i.units, rate: +i.rate })),
    }
    const { error } = edit ? await db().rpc('update_document', { kind, doc: edit.doc.id, ...payload }) : await db().rpc('create_document', { kind, ...payload })
    setBusy(false)
    if (error) setError(error.message); else done()
  }
  return (
    <form onSubmit={save} className="my-4 flex flex-col gap-4">
      <section className="grid gap-3 rounded-lg border bg-white p-4 md:grid-cols-3">
        <Field label="Customer"><select className={input} required value={h.customer_id} onChange={e => setH({ ...h, customer_id: e.target.value })}>
          <option value="">Select customer</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Project / site"><input className={input} value={h.project} onChange={e => setH({ ...h, project: e.target.value })} /></Field>
        <Field label={kind === 'invoice' ? 'Due date' : 'Valid until'}><input type="date" className={input} value={h.due} onChange={e => setH({ ...h, due: e.target.value })} /></Field>
      </section>
      <datalist id="floors">{[...new Set(items.map(i => i.floor).filter(Boolean))].map(f => <option key={f} value={f} />)}</datalist>
      {items.map((it, i) => (
        <section key={i} className="rounded-lg border bg-white p-4">
          <div className="grid gap-3 md:grid-cols-6">
            <Field label="Product (fills code, glass, spec, rate)" span={2}><select className={input} value={it.product_id ?? ''} onChange={e => { const p = products.find(p => p.id === e.target.value); if (p) set(i, { product_id: p.id, code: p.code ?? '', glass: p.glass ?? '', name: p.name, spec: p.spec ?? '', rate: String(p.rate) }) }}>
              <option value="">Choose product</option>{products.map(p => <option key={p.id} value={p.id}>{p.code} – {p.name}</option>)}</select></Field>
            <Field label="Window code"><input className={input} value={it.code} onChange={e => set(i, { code: e.target.value })} /></Field>
            <Field label="Floor"><input className={input} list="floors" placeholder="Ground Floor" value={it.floor} onChange={e => set(i, { floor: e.target.value })} /></Field>
            <Field label="Glass" span={2}><input className={input} value={it.glass} onChange={e => set(i, { glass: e.target.value })} /></Field>
            <Field label="Description" span={2}><input className={input} value={it.name} onChange={e => set(i, { name: e.target.value })} /></Field>
            <Field label="Design specification" span={4}><input className={input} value={it.spec} onChange={e => set(i, { spec: e.target.value })} /></Field>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-5">
            <div className="flex flex-col gap-1 text-xs font-medium text-slate-600">Measured in
              <div className="inline-flex w-fit overflow-hidden rounded-md border border-slate-300" role="group">
                {(['mm', 'ft'] as const).map(u => <button key={u} type="button" aria-pressed={it.unit === u} onClick={() => setUnit(i, u)} className={`px-4 py-2 text-sm ${it.unit === u ? 'bg-slate-900 text-white' : 'bg-white'}`}>{u}</button>)}
              </div></div>
            <Field label={`Width (${it.unit})`}><input className={input} type="number" min="0.0001" step="any" required value={it.width} onChange={e => set(i, { width: e.target.value })} /></Field>
            <Field label={`Height (${it.unit})`}><input className={input} type="number" min="0.0001" step="any" required value={it.height} onChange={e => set(i, { height: e.target.value })} /></Field>
            <Field label="Units"><input className={input} type="number" min="1" step="1" required value={it.units} onChange={e => set(i, { units: e.target.value })} /></Field>
            <Field label="Rate per SFT"><input className={input} type="number" min="0" step="0.01" required value={it.rate} onChange={e => set(i, { rate: e.target.value })} /></Field>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm">
            <span>Area {lines[i].area.toFixed(2)} SFT × {+it.units || 0} units = <b>{lines[i].totalSft.toFixed(2)} SFT</b>{it.unit === 'ft' && ` (${toMm(+it.width, 'ft') || 0} × ${toMm(+it.height, 'ft') || 0} mm)`}</span>
            <span className="flex items-center gap-3"><b data-testid={`line-${i}`}>{inr(lines[i].amount)}</b>
              {items.length > 1 && <button type="button" className={button2} onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>}</span>
          </div>
        </section>
      ))}
      <button type="button" className={`${button2} self-start`} onClick={() => setItems([...items, { ...blank, floor: items[items.length - 1]?.floor ?? '' }])}>+ Add item</button>
      <details className="rounded-lg border bg-white p-4"><summary className="cursor-pointer text-sm font-medium">Sheet details (contact, site condition, marketing person, series…)</summary>
        <div className="mt-3 grid gap-3 md:grid-cols-3">{extraKeys.map(k => <Field key={k} label={extraLabels[k]}><input className={input} type={k === 'pqd' ? 'date' : 'text'} value={x[k]} onChange={e => setX({ ...x, [k]: e.target.value })} /></Field>)}</div></details>
      <section className="ml-auto w-full max-w-sm rounded-lg border bg-white p-4 text-sm">
        <div className="mb-3 grid grid-cols-2 gap-3">
          <Field label="Discount (₹)"><input className={input} type="number" min="0" step="0.01" value={x.discount} onChange={e => setX({ ...x, discount: e.target.value })} /></Field>
          <Field label="Transport (₹)"><input className={input} type="number" min="0" step="0.01" value={h.transport} onChange={e => setH({ ...h, transport: e.target.value })} /></Field>
        </div>
        <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={h.inter_state} onChange={e => setH({ ...h, inter_state: e.target.checked })} />Inter-state sale (IGST)</label>
        <Row label="Total SFT" value={totalSft.toFixed(2)} />
        <Row label="Subtotal" value={inr(t.subtotal)} id="subtotal" />
        {t.discount > 0 && <Row label="Discount" value={'− ' + inr(t.discount)} />}
        {h.inter_state ? <Row label={`IGST ${tax ?? 0}%`} value={inr(t.igst)} id="igst" /> : <><Row label={`CGST ${(tax ?? 0) / 2}%`} value={inr(t.cgst)} id="cgst" /><Row label={`SGST ${(tax ?? 0) / 2}%`} value={inr(t.sgst)} /></>}
        <Row label="Transport (not taxed)" value={inr(+h.transport || 0)} />
        <Row label="Grand total" value={inr(t.total)} strong id="grand-total" />
        {kind === 'invoice' && !edit && <p className="mt-2 text-xs text-slate-500">Saving an invoice updates stock for items linked to a product.</p>}
        {+x.discount > t.subtotal && <p className="mt-2 text-red-600">Discount is larger than the subtotal.</p>}
        {tax == null && <p className="mt-2 text-red-600">Set the GST % in Settings first.</p>}
      </section>
      <Err text={error} />
      <button className={`${button} self-start`} disabled={busy}>{edit ? 'Save changes' : `Save ${kind}`}</button>
    </form>
  )
}

const dmy = (d?: string | null) => (d ? String(d).split('-').reverse().join('-') : '')
const KV = ({ k, v }: { k: string; v?: string | null }) => (v ? <div><b>{k}:</b> {v}</div> : null)

/** The printed document, laid out like the reference quotation sheet. Header details come from Settings. */
export function DocSheet({ kind, doc, items, c, s, paid, due, qr }: { kind: string; doc: Row; items: Row[]; c: Row; s: Row; paid: number; due: number; qr: string }) {
  const d = doc.details ?? {}
  const invoice = kind === 'invoice'
  const floors = [...new Set(items.map(i => i.floor ?? ''))]
  const sft = items.reduce((t, i) => t + Number(i.total_sft), 0)
  const cell = 'border border-black px-1.5 py-1'
  const totals: [string, string, boolean?][] = [['Total SFT', sft.toFixed(2)], ['Sub Total', inr(doc.subtotal)],
    ...(Number(d.discount) > 0 ? [['Discount', '− ' + inr(Number(d.discount))] as [string, string]] : []),
    ...(Number(doc.igst) > 0 ? [['IGST', inr(doc.igst)] as [string, string]] : [['CGST', inr(doc.cgst)] as [string, string], ['SGST', inr(doc.sgst)] as [string, string]]),
    ['Transport', inr(doc.transport)], ['Grand Total', inr(doc.total), true],
    ...(invoice ? [['Paid', inr(paid)] as [string, string], ['Balance', inr(due), true] as [string, string, boolean]] : [])]
  let n = 0
  return (
    <div className="mt-3 overflow-x-auto bg-white font-serif text-xs text-black print:overflow-visible print:text-[10px]">
      <div className="min-w-[780px] border-2 border-black">
        <div className="p-3">
          <div className="text-3xl font-bold text-green-800">{s.name || 'Sunaina Traders'}</div>
          <div className="mt-1 font-semibold">{[s.phone, s.website, s.email].filter(Boolean).join('   |   ')}</div>
        </div>
        {s.address && <div className={`${cell} text-center font-bold`}>{s.address}</div>}
        {(s.branches || s.gst_number) && <div className={`${cell} flex justify-between`}><span>{s.branches && <><b>Branches:</b> {s.branches}</>}</span><b>{s.gst_number && `GST NO: ${s.gst_number}`}</b></div>}
        <div className={`${cell} text-center text-base font-bold underline`}>{invoice ? 'TAX INVOICE' : 'QUOTATION'}</div>
        <div className="flex justify-between gap-4 border-b border-black p-2">
          <div><KV k="Client" v={c.name} /><KV k="Address" v={[c.address, c.city].filter(Boolean).join(', ')} /><KV k="GSTIN" v={c.gst_number} /><KV k="Project" v={d.project} /><KV k="Contact No" v={d.contact || c.phone} /><KV k="Site Condition" v={d.site} /></div>
          <div className="text-right"><KV k={invoice ? 'Invoice No' : 'Q.No'} v={doc.number} /><KV k="Date" v={dmy(doc.date)} /><KV k={invoice ? 'Due Date' : 'Valid Upto'} v={dmy(doc.due)} /><KV k="PQD" v={dmy(d.pqd)} /><KV k="Marketing Person" v={d.marketing} /><KV k="Contact No" v={d.marketing_contact} /><KV k="Reference" v={d.reference} /></div>
        </div>
        {(d.profile || d.series || d.colour || d.gasket) && <div className="flex flex-wrap gap-x-10 border-b border-black px-2 py-1 font-bold"><span>Profile: {d.profile}</span><span>Series: {d.series}</span><span>Profile-{d.colour} {d.gasket}</span></div>}
        <table className="w-full border-collapse text-center">
          <thead><tr>{['S.No', 'Window Code', 'Width in mm', 'Height in mm', 'Area (Sq.ft)', 'Total Units', 'Rate Per Sft', 'Total SFT', 'Total Value', 'Glass', 'Design Specification'].map(t => <th key={t} className={cell}>{t}</th>)}</tr></thead>
          <tbody>{floors.map(f => (
            <Fragment key={f}>
              {f && <tr><td colSpan={11} className={`${cell} py-2 font-bold`}>{f}</td></tr>}
              {items.filter(i => (i.floor ?? '') === f).map(i => (
                <tr key={i.id}><td className={cell}>{++n}</td><td className={cell}>{i.code || i.name}</td><td className={cell}>{Number(i.width_mm)}</td><td className={cell}>{Number(i.height_mm)}</td><td className={cell}>{Number(i.area).toFixed(2)}</td><td className={cell}>{i.units}</td><td className={cell}>{Number(i.rate)}</td><td className={cell}>{Number(i.total_sft).toFixed(2)}</td><td className={cell}>{Number(i.amount)}</td><td className={cell}>{i.glass}</td><td className={cell}>{i.spec}</td></tr>
              ))}
            </Fragment>))}</tbody>
        </table>
        <div className="flex items-start justify-between gap-4 border-t border-black p-2">
          <div>{qr && <><img src={qr} alt="UPI payment QR" width={110} /><div className="text-[10px]">Scan to pay {inr(due)}</div></>}</div>
          <table className="text-right"><tbody>{totals.map(([k, v, strong]) => <tr key={k} className={strong ? 'font-bold' : ''}><td className="pr-6">{k}</td><td>{v}</td></tr>)}</tbody></table>
        </div>
        {s.terms && <div className="whitespace-pre-line border-t border-black p-2"><b>Terms &amp; Conditions</b><br />{s.terms}</div>}
      </div>
    </div>
  )
}

function View({ kind, doc, back }: { kind: string; doc: Row; back: () => void }) {
  const [items, setItems] = useState<Row[]>([])
  const [c, setC] = useState<Row>({})
  const [s, setS] = useState<Row>({})
  const [payments, setPayments] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const key = useRef(crypto.randomUUID())
  const invoice = kind === 'invoice'
  async function load() {
    const r = await Promise.all([
      db().from(`${kind}_items`).select('*').eq('doc_id', doc.id).order('pos'),
      db().from('customers').select('*').eq('id', doc.customer_id).single(),
      db().from('business_settings').select('*').single(),
      db().from('payments').select('*').eq('invoice_id', doc.id).order('created_at'),
    ])
    setError(r.find(x => x.error)?.error?.message ?? '')
    setItems(r[0].data ?? []); setC(r[1].data ?? {}); setS(r[2].data ?? {}); setPayments(r[3].data ?? [])
  }
  useEffect(() => { load() }, [])
  async function run(fn: string, args: Row, leave = true) {
    setBusy(true)
    const { error } = await db().rpc(fn, args)
    setBusy(false)
    if (error) setError(error.message); else if (leave) back(); else { key.current = crypto.randomUUID(); load() }
  }
  async function duplicate() {
    setBusy(true)
    const { error } = await db().rpc('create_document', { kind, h: { customer_id: doc.customer_id, transport: doc.transport, inter_state: doc.inter_state, details: { ...doc.details, imported: undefined } }, items: items.map(({ product_id, name, spec, width_mm, height_mm, units, rate, code, glass, floor }) => ({ product_id, name, spec, width_mm, height_mm, units, rate, code, glass, floor })) })
    setBusy(false)
    if (error) setError(error.message); else back()
  }
  function pay(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    e.currentTarget.reset()
    run('record_payment', { i: doc.id, amt: Number(f.get('amt')), how: f.get('how'), k: key.current, ref: f.get('ref') }, false)
  }
  const paid = payments.reduce((t, p) => t + Number(p.amount), 0)
  const due = Math.round((doc.total - paid) * 100) / 100
  const [qr, setQr] = useState('')
  useEffect(() => {
    if (invoice && doc.status === 'final' && due > 0 && s.upi_id)
      import('qrcode').then(Q => Q.toDataURL(`upi://pay?pa=${encodeURIComponent(s.upi_id)}&pn=${encodeURIComponent(s.name ?? '')}&am=${due.toFixed(2)}&cu=INR&tn=${encodeURIComponent(doc.number)}`)).then(setQr)
    else setQr('')
  }, [s.upi_id, due, doc.status])
  const canEdit = invoice ? doc.status !== 'cancelled' : ['draft', 'sent', 'approved', 'rejected'].includes(doc.status)
  if (editing) return <><button className={button2} onClick={() => setEditing(false)}>Back</button><NewDoc kind={kind} edit={{ doc, items }} done={back} /></>
  const digits = String(c.phone ?? '').replace(/\D/g, '')
  const wa = `https://wa.me/${digits.length === 10 ? '91' + digits : digits}?text=${encodeURIComponent(`${s.name ?? ''}: ${kind} ${doc.number}, total ${inr(doc.total)}${invoice ? `, balance ${inr(due)}` : ''}`)}`
  return (
    <>
      <button className={button2} onClick={back}>Back</button>
      <DocSheet kind={kind} doc={doc} items={items} c={c} s={s} paid={paid} due={due} qr={qr} />
      <Err text={error} />
      <div className="my-3 flex flex-wrap gap-2 print:hidden">
        <button className={button} onClick={() => window.print()}>Print / Save PDF</button>
        <a className={button} href={wa} target="_blank" rel="noreferrer">WhatsApp message</a>
        {canEdit && items.length > 0 && <button className={button2} onClick={() => setEditing(true)}>Edit</button>}
        <button className={button} disabled={busy} onClick={duplicate}>Duplicate as new draft</button>
        {invoice && doc.status === 'draft' && <button className={button} disabled={busy} onClick={() => run('finalize_invoice', { i: doc.id })}>Finalize</button>}
        {invoice && doc.status !== 'cancelled' && <button className={button} disabled={busy} onClick={() => confirm('Cancel this invoice?') && run('cancel_invoice', { i: doc.id })}>Cancel invoice</button>}
        {!invoice && doc.status !== 'converted' && ['approved', 'rejected'].map(st => <button key={st} className={button} disabled={busy} onClick={() => run('set_quotation_status', { q: doc.id, s: st })}>Mark {st}</button>)}
        {!invoice && doc.status === 'approved' && <button className={button} disabled={busy} onClick={() => run('convert_quotation', { q: doc.id })}>Convert to invoice</button>}
      </div>
      {invoice && doc.status === 'final' && due > 0 && <form onSubmit={pay} className="flex flex-wrap gap-2 print:hidden">
        <input className={input} name="amt" type="number" step="0.01" min="0.01" max={due} placeholder="Amount" required />
        <select className={input} name="how">{['cash', 'upi', 'bank', 'cheque', 'other'].map(m => <option key={m}>{m}</option>)}</select>
        <input className={input} name="ref" placeholder="Reference" />
        <button className={button} disabled={busy}>Record payment</button></form>}
      {payments.length > 0 && <Table head={['Date', 'Method', 'Amount', '']}>
        {payments.map(p => <tr key={p.id}><td>{p.paid_on}</td><td>{p.method}</td><td>{inr(p.amount)}</td><td>{p.amount > 0 && !payments.some(x => x.reverses === p.id) &&
          <button className={button} disabled={busy} onClick={() => confirm('Reverse this payment?') && run('reverse_payment', { p: p.id }, false)}>Reverse</button>}</td></tr>)}
      </Table>}
    </>
  )
}

export function Docs({ kind }: { kind: 'invoice' | 'quotation' }) {
  const { rows, error, load } = useRows(kind === 'invoice' ? 'invoice_summary' : 'quotations', 'created_at')
  const [open, setOpen] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const status = (r: Row) => r.payment_status ?? r.status
  if (open) return <View kind={kind} doc={open} back={() => { setOpen(null); load() }} />
  return (
    <>
      <h1 className="text-2xl font-semibold capitalize">{kind}s</h1>
      <button className={button} onClick={() => setAdding(!adding)}>{adding ? 'Close' : `New ${kind}`}</button>
      {adding && <NewDoc kind={kind} done={() => { setAdding(false); load() }} />}
      <Err text={error} />
      <select className={`${input} ml-2`} value={filter} onChange={e => setFilter(e.target.value)}><option value="">All statuses</option>{[...new Set(rows.map(status))].map(s => <option key={s}>{s}</option>)}</select>
      <Table head={['Number', 'Date', 'Total', 'Status', '']}>
        {rows.filter(r => !filter || status(r) === filter).map(r => <tr key={r.id}><td>{r.number}</td><td>{r.date}</td><td>{inr(r.total)}</td><td><Badge v={status(r)} /></td><td><button className={button} onClick={() => setOpen(r)}>Open</button></td></tr>)}
      </Table>
    </>
  )
}

export function Overview({ payments }: { payments?: boolean }) {
  const { rows, error } = useRows('invoice_summary', 'created_at')
  const products = useRows('products', 'name').rows
  const expenses = useRows('expenses', 'date').rows.filter(r => r.status === 'active')
  const [preset, setPreset] = useState<Preset>('month')
  const [from, to] = rangeFor(payments ? 'all' : preset)
  const final = rows.filter(r => r.status === 'final' && r.date >= from && r.date <= to)
  const sum = (k: string) => final.reduce((t, r) => t + Number(r[k]), 0)
  const spent = expenses.filter(r => r.date >= from && r.date <= to).reduce((t, r) => t + Number(r.amount), 0)
  const cards: [string, number][] = [['Invoiced', sum('total')], ['Collected', sum('paid')], ['Outstanding', sum('outstanding')], ...(!payments && expenses.length ? [['Expenses', spent], ['Invoiced minus expenses (not profit: cost of goods unknown)', sum('total') - spent]] as [string, number][] : [])]
  const months = [...new Set([...rows, ...expenses].map(r => r.date.slice(0, 7)))].sort().slice(-6)
  const trend = months.map(m => ({ month: m, Invoiced: rows.filter(r => r.status === 'final' && r.date.startsWith(m)).reduce((t, r) => t + Number(r.total), 0), Expenses: expenses.filter(r => r.date.startsWith(m)).reduce((t, r) => t + Number(r.amount), 0) }))
  const statuses = ['paid', 'partially_paid', 'pending', 'overdue'].map(k => ({ name: k, value: rows.filter(r => r.payment_status === k).length })).filter(x => x.value > 0)
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">{payments ? 'Payments' : 'Dashboard'}</h1>
      <Err text={error} />
      {!payments && <select className={input} value={preset} onChange={e => setPreset(e.target.value as Preset)} aria-label="Period">
        {[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
      <div className="my-3 flex flex-wrap gap-3">{cards.map(([l, v]) =>
        <div key={l} className="min-w-40 max-w-56 flex-1 rounded-lg border bg-white p-4 shadow-sm"><small className="text-slate-500">{l}</small><div className="mt-1 text-2xl font-semibold">{inr(v)}</div></div>)}</div>
      {!payments && <>
        <p className="text-sm">Totals count finalized invoices only (drafts are excluded). Invoices: {final.length} · Pending or overdue: {final.filter(r => ['pending', 'overdue', 'partially_paid'].includes(r.payment_status)).length}</p>
        <p className={`text-sm ${rows.some(r => r.payment_status === 'overdue') ? 'text-red-700' : ''}`}>Overdue invoices: {rows.filter(r => r.payment_status === 'overdue').length} ({inr(rows.filter(r => r.payment_status === 'overdue').reduce((t, r) => t + Number(r.outstanding), 0))})</p>
        <Alerts />
        {products.filter(p => p.stock < p.min_stock).map(p => <p key={p.id} className="text-sm text-amber-700">Low stock: {p.name} ({p.stock})</p>)}
        <div className="my-4 grid gap-4 md:grid-cols-2">
          <div className="h-64 rounded border bg-white p-2"><ResponsiveContainer><BarChart data={trend}><XAxis dataKey="month" /><YAxis /><Tooltip /><Legend /><Bar dataKey="Invoiced" fill="#0f172a" /><Bar dataKey="Expenses" fill="#d97706" /></BarChart></ResponsiveContainer></div>
          <div className="h-64 rounded border bg-white p-2"><ResponsiveContainer><PieChart><Pie data={statuses} dataKey="value" nameKey="name" label>{statuses.map((_, i) => <Cell key={i} fill={['#16a34a', '#2563eb', '#d97706', '#dc2626'][i % 4]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div>
        </div></>}
      <Table head={['Invoice', 'Paid', 'Balance', 'Status']}>
        {(payments ? final : final.slice(0, 8)).map(r => <tr key={r.id}><td>{r.number}</td><td>{inr(r.paid)}</td><td>{inr(r.outstanding)}</td><td><Badge v={r.payment_status} /></td></tr>)}
      </Table>
    </>
  )
}

async function importDocs(d: Row, out: string[]) {
  const [c, p] = await Promise.all([db().from('customers').select('id,name,phone'), db().from('products').select('id,code')])
  const key = (n: string, ph?: string | null) => `${n}|${ph ?? ''}`.toLowerCase()
  const cust = new Map((c.data ?? []).map(r => [key(r.name, r.phone), r.id]))
  const legacyCust = new Map<string, string>((d.customers ?? []).map((r: Row) => [r.id, key(r.name, r.phone)]))
  const prod = new Map((p.data ?? []).map(r => [String(r.code).toLowerCase(), r.id]))
  const count: Record<string, number> = { imported: 0, duplicate: 0 }
  const failed: string[] = []
  for (const [kind, list] of [['invoice', d.invoices], ['quotation', d.estimations]] as const) {
    for (const r of (list ?? []) as Row[]) {
      const customer_id = cust.get(legacyCust.get(r.custId) ?? '')
      if (!customer_id) { failed.push(`${r.id}: customer not found`); continue }
      const items = (r.items ?? []).map((i: Row) => ({ product_id: prod.get(String(i.code).toLowerCase()) ?? null, name: i.name, spec: [i.glass, i.spec].filter(Boolean).join(' · ') || null, width_mm: i.wMm, height_mm: i.hMm, units: i.units, rate: i.rate, area: i.area, total_sft: i.totalSft, amount: i.totalVal }))
      const details = { project: r.project, contact: r.contact, site: r.site, marketing: r.mktp, reference: r.ref, profile: r.profile, series: r.series, gasket: r.gasket, floor: r.floor, notes: r.notes, imported: true }
      const { data, error } = await db().rpc('import_legacy_document', { kind, d: { number: r.id, customer_id, date: r.date, due: r.due || null, transport: Number(r.transport || 0), subtotal: r.subtotal, cgst: r.cgst, sgst: r.sgst, total: r.total, status: r.status, paid_on: r.paidOn || null, details, items } })
      if (error) failed.push(`${r.id}: ${error.message}`); else count[data as string]++
    }
  }
  out.push(`Invoices and quotations: ${count.imported} imported, ${count.duplicate} already present.`, ...failed.map(f => `Not imported ${f}`))
}

export function Import() {
  const [log, setLog] = useState<string[]>([])
  const [data, setData] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  function read(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    f.text().then(t => {
      try { const d = JSON.parse(t); if (!Array.isArray(d.customers) && !Array.isArray(d.products)) throw new Error('no customers or products'); setData(d); setLog([`Found ${d.customers?.length ?? 0} customers, ${d.products?.length ?? 0} products, ${d.invoices?.length ?? 0} invoices and ${d.estimations?.length ?? 0} quotations. Invoices and quotations are imported with their original numbers, dates and amounts; stock is not changed.`]) }
      catch (err) { setData(null); setLog(['Not a valid backup file: ' + (err as Error).message]) }
    })
  }
  async function run() {
    setBusy(true)
    const out: string[] = []
    const [c, p] = await Promise.all([db().from('customers').select('name,phone'), db().from('products').select('code')])
    const haveC = new Set((c.data ?? []).map(r => `${r.name}|${r.phone ?? ''}`.toLowerCase()))
    const haveP = new Set((p.data ?? []).map(r => String(r.code).toLowerCase()))
    const cust = (data!.customers ?? []).filter((r: Row) => r.name && !haveC.has(`${r.name}|${r.phone ?? ''}`.toLowerCase())).map((r: Row) => ({ name: r.name, phone: r.phone || null, email: r.email || null, city: r.city || null, address: r.addr || null }))
    const prod = (data!.products ?? []).filter((r: Row) => r.code && r.name && Number(r.price) >= 0 && Number(r.stock ?? 0) >= 0 && !haveP.has(String(r.code).toLowerCase())).map((r: Row) => ({ code: r.code, name: r.name, profile: r.profile || null, series: r.series || null, category: r.category || null, glass: r.glass || null, spec: r.spec || null, rate: Number(r.price), _stock: Number(r.stock ?? 0) }))
    if (cust.length) { const { error } = await db().from('customers').insert(cust); out.push(error ? `Customers failed: ${error.message}` : `Imported ${cust.length} customers.`) }
    if (prod.length) { const { data: made, error } = await db().from('products').insert(prod.map(({ _stock, ...r }: Row) => r)).select('id,code')
      if (!error) for (const m of made ?? []) { const q = prod.find((r: Row) => r.code === m.code)?._stock; if (q > 0) await db().rpc('adjust_stock', { p: m.id, delta: q, why: 'Imported from old app' }) }
      out.push(error ? `Products failed (admin only): ${error.message}` : `Imported ${prod.length} products.`) }
    out.push(`Skipped as duplicates or invalid: ${(data!.customers?.length ?? 0) - cust.length} customers, ${(data!.products?.length ?? 0) - prod.length} products.`)
    await importDocs(data!, out)
    setLog(out); setData(null); setBusy(false)
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Import</h1>
      <p className="my-2 text-sm">Choose the file from "Backup Data to File" in the old app. Importing twice is safe. Check the placeholder demo records before importing.</p>
      <input type="file" accept=".json" onChange={read} />
      {data && <button className={`${button} ml-2`} disabled={busy} onClick={run}>Import everything</button>}
      {log.map((l, i) => <p key={i} className="mt-2 text-sm">{l}</p>)}
    </>
  )
}

function StockPanel() {
  const products = useRows('products', 'name')
  const moves = useRows('stock_movements', 'created_at')
  const [error, setError] = useState('')
  async function adjust(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const { error } = await db().rpc('adjust_stock', { p: f.get('p'), delta: Number(f.get('delta')), why: f.get('why') })
    setError(error?.message ?? '')
    if (!error) { form.reset(); products.load(); moves.load() }
  }
  const name = (id: string) => products.rows.find(p => p.id === id)?.name ?? ''
  return (
    <>
      <h2 className="mt-6 text-lg font-semibold">Stock (SFT)</h2>
      <p className="text-sm">Admin only. Use a negative quantity for damaged or returned stock. Invoices deduct stock when finalized.</p>
      <form onSubmit={adjust} className="my-2 flex flex-wrap gap-2">
        <select className={input} name="p" required><option value="">Product</option>{products.rows.map(p => <option key={p.id} value={p.id}>{p.name} ({p.stock})</option>)}</select>
        <input className={input} name="delta" type="number" step="0.01" placeholder="+/- SFT" required />
        <input className={input} name="why" placeholder="Reason" required />
        <button className={button}>Adjust</button>
      </form>
      <Err text={error || moves.error} />
      <Table head={['Date', 'Product', 'Change', 'Stock after', 'Reason']}>
        {moves.rows.slice(0, 30).map(m => <tr key={m.id}><td>{m.created_at.slice(0, 10)}</td><td>{name(m.product_id)}</td><td>{m.qty}</td><td>{m.new_stock}</td><td>{m.reason}</td></tr>)}
      </Table>
    </>
  )
}

function Purchase({ doc, back }: { doc: Row; back: () => void }) {
  const [items, setItems] = useState<Row[]>([])
  const [pays, setPays] = useState<Row[]>([])
  const [error, setError] = useState('')
  const key = useRef(crypto.randomUUID())
  async function load() {
    const [i, p] = await Promise.all([db().from('purchase_items').select('*, products(name)').eq('purchase_id', doc.id), db().from('supplier_payments').select('*').eq('purchase_id', doc.id)])
    setItems(i.data ?? []); setPays(p.data ?? [])
  }
  useEffect(() => { load() }, [])
  async function run(fn: string, args: Row, leave = true) {
    const { error } = await db().rpc(fn, args)
    if (error) setError(error.message); else if (leave) back(); else { key.current = crypto.randomUUID(); load() }
  }
  const paid = pays.reduce((t, p) => t + Number(p.amount), 0)
  const due = Math.round((doc.total - paid) * 100) / 100
  function pay(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    e.currentTarget.reset()
    run('record_supplier_payment', { p: doc.id, amt: Number(f.get('amt')), how: f.get('how'), k: key.current, ref: f.get('ref') }, false)
  }
  return (
    <>
      <button className={button2} onClick={back}>Back</button>
      <h2 className="mt-3 text-xl font-semibold">{doc.number} · {doc.status}</h2>
      <Table head={['Product', 'SFT', 'Rate', 'Amount']}>{items.map(i => <tr key={i.id}><td>{i.products?.name}</td><td>{i.qty}</td><td>{i.rate}</td><td>{inr(i.amount)}</td></tr>)}</Table>
      <p>Transport {inr(doc.transport)} · Tax {inr(doc.tax)} · <b>Total {inr(doc.total)}</b> · Paid {inr(paid)} · Balance {inr(due)}</p>
      <Err text={error} />
      <div className="my-3 flex flex-wrap gap-2">
        {doc.status === 'draft' && <button className={button} onClick={() => run('confirm_purchase', { p: doc.id })}>Confirm (adds stock)</button>}
        {doc.status !== 'cancelled' && <button className={button} onClick={() => confirm('Cancel this purchase?') && run('cancel_purchase', { p: doc.id })}>Cancel purchase</button>}
      </div>
      {doc.status === 'confirmed' && due > 0 && <form onSubmit={pay} className="flex flex-wrap gap-2">
        <input className={input} name="amt" type="number" step="0.01" min="0.01" max={due} placeholder="Amount" required />
        <select className={input} name="how">{['cash', 'upi', 'bank', 'cheque', 'other'].map(m => <option key={m}>{m}</option>)}</select>
        <input className={input} name="ref" placeholder="Reference" /><button className={button}>Pay supplier</button></form>}
      {pays.length > 0 && <Table head={['Date', 'Method', 'Amount']}>{pays.map(p => <tr key={p.id}><td>{p.paid_on}</td><td>{p.method}</td><td>{inr(p.amount)}</td></tr>)}</Table>}
    </>
  )
}

export function Purchases() {
  const { rows, error, load } = useRows('purchase_summary', 'created_at')
  const suppliers = useRows('suppliers', 'name').rows
  const products = useRows('products', 'name').rows
  const [open, setOpen] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)
  const [items, setItems] = useState([{ product_id: '', qty: '', rate: '' }])
  const [err, setErr] = useState('')
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget))
    const { error } = await db().rpc('create_purchase', { h: { supplier_id: f.supplier_id, transport: Number(f.transport || 0), tax: Number(f.tax || 0) }, items: items.map(i => ({ ...i, qty: +i.qty, rate: +i.rate })) })
    if (error) return setErr(error.message)
    setErr(''); setAdding(false); setItems([{ product_id: '', qty: '', rate: '' }]); load()
  }
  const set = (i: number, v: Row) => setItems(items.map((it, j) => j === i ? { ...it, ...v } : it))
  if (open) return <Purchase doc={open} back={() => { setOpen(null); load() }} />
  const owed = rows.filter(r => r.status === 'confirmed').reduce((t, r) => t + Number(r.outstanding), 0)
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Purchases</h1>
      <p className="text-sm">Owed to suppliers: {inr(owed)}</p>
      <button className={button} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'New purchase'}</button>
      {adding && <form onSubmit={save} className="my-3 flex flex-col gap-2 rounded border bg-white p-3">
        <select className={input} name="supplier_id" required><option value="">Supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {items.map((it, i) => <div key={i} className="flex flex-wrap gap-2">
          <select className={input} required value={it.product_id} onChange={e => set(i, { product_id: e.target.value })}><option value="">Product</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input className={input} type="number" min="0.01" step="0.01" placeholder="SFT" required value={it.qty} onChange={e => set(i, { qty: e.target.value })} />
          <input className={input} type="number" min="0" step="0.01" placeholder="Rate per SFT" required value={it.rate} onChange={e => set(i, { rate: e.target.value })} />
        </div>)}
        <button type="button" className={button} onClick={() => setItems([...items, { product_id: '', qty: '', rate: '' }])}>Add item</button>
        <input className={input} name="transport" type="number" min="0" step="0.01" placeholder="Transport" />
        <input className={input} name="tax" type="number" min="0" step="0.01" placeholder="Tax amount" />
        <Err text={err} /><button className={button}>Save purchase</button></form>}
      <Err text={error} />
      <Table head={['Number', 'Date', 'Total', 'Balance', 'Status', '']}>{rows.map(r => <tr key={r.id}><td>{r.number}</td><td>{r.date}</td><td>{inr(r.total)}</td><td>{inr(r.outstanding)}</td><td><Badge v={r.status} /></td><td><button className={button} onClick={() => setOpen(r)}>Open</button></td></tr>)}</Table>
    </>
  )
}

const categories = ['Salary', 'Rent', 'Electricity', 'Transport', 'Maintenance', 'Office', 'Marketing', 'Installation', 'Other']
const methods = ['cash', 'upi', 'bank', 'cheque', 'other']

export function Expenses() {
  const { rows, error, load } = useRows('expenses', 'date')
  const [err, setErr] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cat, setCat] = useState('')
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = Object.fromEntries(new FormData(form))
    const { error } = await db().from('expenses').insert({ ...f, amount: Number(f.amount) })
    setErr(error?.message ?? '')
    if (!error) { form.reset(); load() }
  }
  async function voidIt(id: string) {
    const why = prompt('Reason for cancelling this expense?')
    if (!why) return
    const { error } = await db().rpc('void_expense', { x: id, why })
    setErr(error?.message ?? ''); load()
  }
  const shown = rows.filter(r => (!from || r.date >= from) && (!to || r.date <= to) && (!cat || r.category === cat))
  const active = shown.filter(r => r.status === 'active')
  const total = active.reduce((t, r) => t + Number(r.amount), 0)
  const byCat = categories.map((c): [string, number] => [c, active.filter(r => r.category === c).reduce((t, r) => t + Number(r.amount), 0)]).filter(x => x[1] > 0)
  function csv() {
    saveCsv('expenses', ['Date', 'Title', 'Category', 'Amount', 'Method', 'Status'], shown.map(r => [r.date, r.title, r.category, r.amount, r.method, r.status]))
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Expenses</h1>
      <form onSubmit={add} className="my-3 flex flex-wrap gap-2">
        <input className={input} name="title" placeholder="Title" required />
        <select className={input} name="category">{categories.map(c => <option key={c}>{c}</option>)}</select>
        <input className={input} name="amount" type="number" min="0.01" step="0.01" placeholder="Amount" required />
        <input className={input} name="date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <select className={input} name="method">{methods.map(c => <option key={c}>{c}</option>)}</select>
        <input className={input} name="description" placeholder="Notes" />
        <button className={button}>Add expense</button>
      </form>
      <Err text={err || error} />
      <div className="flex flex-wrap gap-2 text-sm">
        <input className={input} type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From" />
        <input className={input} type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" />
        <select className={input} value={cat} onChange={e => setCat(e.target.value)}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select>
        <button className={button} onClick={csv}>Export CSV</button>
      </div>
      <p className="mt-2 text-sm">Total {inr(total)}{byCat.map(([c, v]) => ` · ${c} ${inr(v)}`)}</p>
      <Table head={['Date', 'Title', 'Category', 'Amount', 'Status', '']}>
        {shown.map(r => <tr key={r.id} className={r.status === 'void' ? 'text-slate-400 line-through' : ''}><td>{r.date}</td><td>{r.title}</td><td>{r.category}</td><td>{inr(r.amount)}</td><td>{r.status}{r.void_reason ? ` (${r.void_reason})` : ''}</td>
          <td>{r.status === 'active' && <button className={button} onClick={() => voidIt(r.id)}>Cancel</button>}</td></tr>)}
      </Table>
    </>
  )
}

export function Employees() {
  const { rows, error, load } = useRows('profiles', 'name')
  const [err, setErr] = useState('')
  async function change(id: string, values: Row) {
    const { error } = await db().from('profiles').update(values).eq('id', id)
    setErr(error?.message ?? ''); load()
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Employees</h1>
      <p className="my-2 text-sm">New people: add them under Authentication → Users in Supabase, then activate them here. They cannot log in to anything until you do.</p>
      <Err text={err || error} />
      <Table head={['Email / name', 'Phone', 'Job title', 'Role', 'Active']}>
        {rows.map(r => <tr key={r.id}><td>{r.name}</td>
          <td><input className={input} defaultValue={r.phone ?? ''} onBlur={e => e.target.value !== (r.phone ?? '') && change(r.id, { phone: e.target.value || null })} /></td>
          <td><input className={input} defaultValue={r.job_title ?? ''} onBlur={e => e.target.value !== (r.job_title ?? '') && change(r.id, { job_title: e.target.value || null })} /></td>
          <td><select className={input} value={r.role} onChange={e => change(r.id, { role: e.target.value })}><option>employee</option><option>admin</option></select></td>
          <td><input type="checkbox" checked={r.active} onChange={e => change(r.id, { active: e.target.checked })} /></td></tr>)}
      </Table>
    </>
  )
}

type Field = { key: string; label: string; kind?: 'text' | 'date' | 'number' | 'customer' | 'invoice' | 'employee' | 'select'; options?: string[]; required?: boolean }

function Records({ title, table, fields, statuses, extra }: { title: string; table: string; fields: Field[]; statuses?: string[]; extra?: (r: Row) => string }) {
  const admin = useContext(Role) === 'admin'
  const { rows, error, load } = useRows(table, 'created_at')
  const customers = useRows('customers', 'name').rows
  const invoices = useRows('invoices', 'created_at').rows
  const staff = useRows('profiles', 'name').rows
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState('')
  const visible = fields.filter(f => f.kind !== 'employee' || admin)
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const values: Row = {}
    for (const f of visible) { const v = String(data.get(f.key) ?? '').trim(); if (v) values[f.key] = f.kind === 'number' ? Number(v) : v }
    const { error } = await db().from(table).insert(values)
    setErr(error?.message ?? '')
    if (!error) { form.reset(); load() }
  }
  async function setStatus(id: string, status: string) {
    const { data, error } = await db().from(table).update({ status }).eq('id', id).select()
    setErr(error?.message ?? (data?.length ? '' : 'Not saved: you can only update records assigned to you or created by you.'))
    load()
  }
  const name = (list: Row[], id: string, k: string) => list.find(x => x.id === id)?.[k] ?? ''
  const cell = (r: Row, f: Field) => f.kind === 'customer' ? name(customers, r.customer_id, 'name') : f.kind === 'invoice' ? name(invoices, r.invoice_id, 'number') : f.kind === 'employee' ? name(staff, r.assigned_to, 'name') : r[f.key]
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">{title}</h1>
      <form onSubmit={add} className="my-3 flex flex-wrap items-end gap-2">
        {visible.map(f => <label key={f.key} className="text-xs">{f.label}<br />
          {f.kind === 'customer' || f.kind === 'invoice' || f.kind === 'employee' || f.kind === 'select' ? (
            <select className={input} name={f.key} required={f.kind === 'customer' || f.required}><option value="">—</option>
              {(f.kind === 'customer' ? customers.map(c => [c.id, c.name]) : f.kind === 'invoice' ? invoices.map(i => [i.id, i.number]) : f.kind === 'employee' ? staff.filter(p => p.active).map(p => [p.id, p.name]) : f.options!.map(o => [o, o])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          ) : <input className={input} name={f.key} type={f.kind ?? 'text'} min={f.kind === 'number' ? 1 : undefined} step={f.kind === 'number' ? 1 : undefined} required={f.required} />}</label>)}
        <button className={button}>Add</button>
      </form>
      <Err text={err || error} />
      {statuses && <select className={input} value={filter} onChange={e => setFilter(e.target.value)}><option value="">All statuses</option>{statuses.map(x => <option key={x}>{x}</option>)}</select>}
      <Table head={[...fields.map(f => f.label), ...(statuses ? ['Status'] : []), ...(extra ? ['Note'] : [])]}>
        {rows.filter(r => !filter || r.status === filter).map(r => <tr key={r.id}>{fields.map(f => <td key={f.key}>{cell(r, f)}</td>)}
          {statuses && <td><select className={input} value={r.status} onChange={e => setStatus(r.id, e.target.value)}>{statuses.map(x => <option key={x}>{x}</option>)}</select></td>}
          {extra && <td>{extra(r)}</td>}</tr>)}
      </Table>
    </>
  )
}
const today = () => new Date().toISOString().slice(0, 10)
const soon = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)
export const Installations = () => <Records key="in" title="Installations" table="installations" statuses={['not_scheduled', 'scheduled', 'in_progress', 'completed', 'delayed', 'cancelled']}
  fields={[{ key: 'customer_id', label: 'Customer', kind: 'customer' }, { key: 'invoice_id', label: 'Invoice', kind: 'invoice' }, { key: 'address', label: 'Address' }, { key: 'assigned_to', label: 'Assigned to', kind: 'employee' }, { key: 'scheduled_on', label: 'Scheduled', kind: 'date' }, { key: 'completed_on', label: 'Completed' }, { key: 'notes', label: 'Notes' }]} />
export const Warranty = () => <Records key="wa" title="Warranty" table="warranties"
  extra={r => r.end_date < today() ? 'Expired' : r.end_date <= soon(30) ? 'Expiring soon' : 'Active'}
  fields={[{ key: 'customer_id', label: 'Customer', kind: 'customer' }, { key: 'invoice_id', label: 'Invoice', kind: 'invoice' }, { key: 'product_name', label: 'Product', required: true }, { key: 'project', label: 'Project' }, { key: 'start_date', label: 'Start', kind: 'date', required: true }, { key: 'months', label: 'Months', kind: 'number', required: true }, { key: 'end_date', label: 'Ends' }]} />
export const Service = () => <Records key="sv" title="Service & complaints" table="service_requests" statuses={['open', 'assigned', 'in_progress', 'resolved', 'closed']}
  fields={[{ key: 'customer_id', label: 'Customer', kind: 'customer' }, { key: 'invoice_id', label: 'Invoice', kind: 'invoice' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Description', required: true }, { key: 'priority', label: 'Priority', kind: 'select', options: ['low', 'medium', 'high'] }, { key: 'assigned_to', label: 'Assigned to', kind: 'employee' }, { key: 'resolved_on', label: 'Resolved' }]} />

function Alerts() {
  const inst = useRows('installations', 'scheduled_on').rows.filter(r => ['scheduled', 'in_progress', 'delayed'].includes(r.status) && r.scheduled_on && r.scheduled_on <= soon(14))
  const war = useRows('warranties', 'end_date').rows.filter(r => r.end_date >= today() && r.end_date <= soon(30))
  const open = useRows('service_requests', 'created_at').rows.filter(r => !['resolved', 'closed'].includes(r.status))
  return (
    <div className="my-3 text-sm">
      <p>Installations due in 14 days: {inst.length}{inst.slice(0, 5).map(r => ` · ${r.scheduled_on}`)}</p>
      <p>Warranties expiring in 30 days: {war.length}{war.slice(0, 5).map(r => ` · ${r.product_name} (${r.end_date})`)}</p>
      <p className={open.length ? 'text-amber-700' : ''}>Unresolved complaints: {open.length}</p>
    </div>
  )
}

type Report = { head: string[]; rows: (string | number)[][] }
const reportKinds: [string, string][] = [['sales', 'Sales (invoices)'], ['outstanding', 'Customer outstanding'], ['products', 'Product-wise sales'], ['methods', 'Payments by method'], ['expenses', 'Expenses by category'], ['stock', 'Stock valuation (at selling rate)']]

export function Reports() {
  const [kind, setKind] = useState('sales')
  const [from, setFrom] = useState(rangeFor('month')[0])
  const [to, setTo] = useState(rangeFor('month')[1])
  const [res, setRes] = useState<Report | null>(null)
  const [err, setErr] = useState('')
  const sumBy = (rows: Row[], k: string, v: string): [string, number][] => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r[k] ?? '—', (m.get(r[k] ?? '—') ?? 0) + Number(r[v]))
    return [...m.entries()].map(([n, t]) => [n, Math.round(t * 100) / 100])
  }
  async function run() {
    setErr(''); setRes(null)
    const r = (q: any, col: string) => q.gte(col, from || '0000-01-01').lte(col, to || '9999-12-31')
    const get = async (q: any) => { const { data, error } = await q; if (error) throw new Error(error.message); return data as Row[] }
    try {
      const cust = await get(db().from('customers').select('id,name'))
      const cn = (id: string) => cust.find(c => c.id === id)?.name ?? ''
      if (kind === 'sales') { const d = await get(r(db().from('invoice_summary').select('*').eq('status', 'final').order('date'), 'date')); setRes({ head: ['Invoice', 'Date', 'Customer', 'Total', 'Paid', 'Outstanding', 'Status'], rows: d.map(x => [x.number, x.date, cn(x.customer_id), x.total, x.paid, x.outstanding, x.payment_status]) }) }
      if (kind === 'outstanding') { const d = await get(db().from('invoice_summary').select('customer_id,outstanding').eq('status', 'final').gt('outstanding', 0)); setRes({ head: ['Customer', 'Outstanding'], rows: sumBy(d.map(x => ({ ...x, c: cn(x.customer_id) })), 'c', 'outstanding') }) }
      if (kind === 'products') { const d = await get(r(db().from('invoice_items').select('name,total_sft,amount,invoices!inner(status,date)').eq('invoices.status', 'final'), 'invoices.date')); const m = sumBy(d, 'name', 'total_sft'); setRes({ head: ['Product', 'SFT sold', 'Amount'], rows: m.map(([n, q]) => [n, Math.round(q * 100) / 100, d.filter(x => x.name === n).reduce((t, x) => t + Number(x.amount), 0)]) }) }
      if (kind === 'methods') { const d = await get(r(db().from('payments').select('method,amount,paid_on'), 'paid_on')); setRes({ head: ['Method', 'Net received'], rows: sumBy(d, 'method', 'amount') }) }
      if (kind === 'expenses') { const d = await get(r(db().from('expenses').select('category,amount,date').eq('status', 'active'), 'date')); setRes({ head: ['Category', 'Amount'], rows: sumBy(d, 'category', 'amount') }) }
      if (kind === 'stock') { const d = await get(db().from('products').select('code,name,stock,rate').order('name')); setRes({ head: ['Code', 'Product', 'Stock (SFT)', 'Rate', 'Value'], rows: d.map(x => [x.code, x.name, x.stock, x.rate, Math.round(x.stock * x.rate * 100) / 100]) }) }
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Reports</h1>
      <div className="my-3 flex flex-wrap gap-2">
        <select className={input} value={kind} onChange={e => { setKind(e.target.value); setRes(null) }}>{reportKinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input className={input} type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From" />
        <input className={input} type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" />
        <button className={button} onClick={run}>Show</button>
        {res && <><button className={button} onClick={() => saveCsv(kind, res.head, res.rows)}>CSV</button><button className={button} onClick={() => saveXlsx(kind, res.head, res.rows)}>Excel</button></>}
      </div>
      <Err text={err} />
      {res && (res.rows.length === 0 ? <p>No records in this period.</p> : <Table head={res.head}>{res.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</Table>)}
    </>
  )
}
