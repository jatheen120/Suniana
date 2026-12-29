import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('legacy import keeps values, is repeatable and does not touch stock', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of ['0001_core', '0003_update_document', '0004_stock', '0005_purchases', '0006_expenses_employees', '0007_operations', '0008_legacy_import']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001', e = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${a}','a'),('${e}','e'); update profiles set active=true; update profiles set role='admin' where id='${a}'; update business_settings set tax_percent=18; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('T') returning id`)).id
  const p = (await one(`insert into products(code,name,rate) values('P1','W',500) returning id`)).id
  await one(`select adjust_stock('${p}',100,'count')`)
  const items = [{ product_id: p, name: 'W', width_mm: 1630, height_mm: 1420, units: 1, rate: 510, area: 24.91, total_sft: 24.91, amount: 12704 }, { name: 'X', width_mm: 1240, height_mm: 970, units: 1, rate: 510, area: 12.95, total_sft: 12.95, amount: 6605 }, { name: 'Y', width_mm: 630, height_mm: 525, units: 1, rate: 510, area: 3.56, total_sft: 3.56, amount: 1816 }]
  const doc = (n: string, status: string, extra: object = {}) => JSON.stringify({ number: n, customer_id: c, date: '2025-03-10', due: '2025-03-25', transport: 500, subtotal: 21125, cgst: 1901.25, sgst: 1901.25, total: 25427.5, status, paid_on: '2025-03-20', items, ...extra })
  const imp = (kind: string, d: string) => one(`select import_legacy_document('${kind}','${d}') r`)
  expect((await imp('invoice', doc('INV-005', 'paid'))).r).toBe('imported')
  expect((await imp('invoice', doc('INV-005', 'paid'))).r).toBe('duplicate')
  expect((await one(`select paid,payment_status,date::text d from invoice_summary`))).toEqual({ paid: '25427.50', payment_status: 'paid', d: '2025-03-10' })
  expect((await imp('invoice', doc('INV-006', 'pending'))).r).toBe('imported')
  expect((await one(`select payment_status from invoice_summary where number='INV-006'`)).payment_status).toBe('overdue')
  await expect(imp('invoice', doc('INV-007', 'pending', { total: 30000 }))).rejects.toThrow('totals')
  expect((await imp('quotation', doc('EST-001', 'approved'))).r).toBe('imported')
  expect(Number((await one(`select stock from products`)).stock)).toBe(100)
  const next = (await one(`select create_document('invoice','{"customer_id":"${c}"}','[{"name":"W","width_mm":1000,"height_mm":1000,"units":1,"rate":1}]') id`)).id
  expect((await one(`select number from invoices where id='${next}'`)).number).toBe('INV-007')
  await db.exec(`set app.uid='${e}'`)
  await expect(imp('invoice', doc('INV-099', 'paid'))).rejects.toThrow('not allowed')
}, 30000)
