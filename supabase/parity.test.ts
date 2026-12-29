import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { calcItem, calcTotals } from '../src/utils/billing'

test('screen maths equals database maths on random documents', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001'
  await db.exec(`insert into auth.users values('${a}','a'); update profiles set active=true, role='admin'; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('T') returning id`)).id
  let seed = 12345
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const bad: string[] = []
  for (let d = 0; d < 25; d++) {
    const tax = [0, 5, 12, 12.5, 18, 28, 2.5][d % 7], inter = d % 3 === 0, transport = Math.floor(rnd() * 200000) / 100
    const items = Array.from({ length: 40 }, (_, i) => ({ name: String(i), width_mm: (Math.floor(rnd() * 50000) + 100) / 10, height_mm: (Math.floor(rnd() * 50000) + 100) / 10, units: Math.floor(rnd() * 9) + 1, rate: (Math.floor(rnd() * 200000) + 1) / 100 }))
    const lines = items.map(i => calcItem(i.width_mm, i.height_mm, i.units, i.rate))
    const sub = calcTotals(lines.map(l => l.amount), 0, 0).subtotal
    const discount = d % 2 ? Math.floor(rnd() * sub * 50) / 100 : 0
    await db.exec(`update business_settings set tax_percent=${tax}`)
    const id = (await one(`select create_document('invoice','${JSON.stringify({ customer_id: c, transport, inter_state: inter, details: { discount: String(discount) } })}','${JSON.stringify(items)}') id`)).id
    const rows = (await db.query<any>(`select name,area,total_sft,amount from invoice_items where doc_id='${id}' order by name::int`)).rows
    rows.forEach((r, i) => { if (Number(r.area) !== lines[i].area || Number(r.total_sft) !== lines[i].totalSft || Number(r.amount) !== lines[i].amount) bad.push(`item ${JSON.stringify(items[i])} db=${JSON.stringify(r)} js=${JSON.stringify(lines[i])}`) })
    const t = calcTotals(lines.map(l => l.amount), transport, tax, inter, discount)
    const inv = await one(`select subtotal,cgst,sgst,igst,total from invoices where id='${id}'`)
    for (const k of ['subtotal', 'cgst', 'sgst', 'igst', 'total'] as const) if (Number(inv[k]) !== t[k]) bad.push(`doc ${d} ${k} db=${inv[k]} js=${t[k]}`)
  }
  expect(bad.slice(0, 5)).toEqual([])
}, 120000)
