import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('invoices move stock automatically, exactly once', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001', e = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${a}','a'),('${e}','e'); update profiles set active=true; update profiles set role='admin' where id='${a}'; update business_settings set tax_percent=18; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('T') returning id`)).id
  const p = (await one(`insert into products(code,name,rate) values('P1','Window',500) returning id`)).id
  await expect(one(`update products set stock=999`)).rejects.toThrow('permission')
  await one(`select adjust_stock('${p}',30,'opening count')`)
  const items = (units: number) => JSON.stringify([{ product_id: p, name: 'W', code: 'SW', width_mm: 1000, height_mm: 1000, units, rate: 500 }])
  const stock = async () => Number((await one(`select stock from products`)).stock)
  const mk = async (units: number) => (await one(`select create_document('invoice','{"customer_id":"${c}"}','${items(units)}') id`)).id
  const i1 = await mk(2) // 21.53 SFT
  expect((await one(`select status from invoices`)).status).toBe('final')
  expect(await stock()).toBeCloseTo(8.47, 2)
  await expect(mk(2)).rejects.toThrow('insufficient')
  expect(Number((await one(`select count(*) n from invoices`)).n)).toBe(1) // nothing half-created
  expect(await stock()).toBeCloseTo(8.47, 2)
  await one(`select update_document('invoice','${i1}','{"customer_id":"${c}"}','${items(1)}')`) // 10.76 SFT
  expect(await stock()).toBeCloseTo(19.24, 2)
  await expect(one(`select update_document('invoice','${i1}','{"customer_id":"${c}"}','${items(3)}')`)).rejects.toThrow('insufficient')
  expect(await stock()).toBeCloseTo(19.24, 2)
  const q = (await one(`select create_document('quotation','{"customer_id":"${c}"}','${items(1)}') id`)).id
  expect(await stock()).toBeCloseTo(19.24, 2) // quotations never touch stock
  await one(`select set_quotation_status('${q}','approved')`)
  const inv = (await one(`select convert_quotation('${q}') id`)).id
  expect(await stock()).toBeCloseTo(8.48, 2)
  expect((await one(`select convert_quotation('${q}') id`)).id).toBe(inv)
  expect(await stock()).toBeCloseTo(8.48, 2)
  expect((await one(`select code,floor,pos from invoice_items where doc_id='${inv}'`)).code).toBe('SW')
  await one(`select cancel_invoice('${i1}')`)
  await expect(one(`select cancel_invoice('${i1}')`)).rejects.toThrow('already')
  expect(await stock()).toBeCloseTo(19.24, 2)
  expect(Number((await one(`select count(*) n from stock_movements`)).n)).toBe(5)
  await db.exec(`set app.uid='${e}'`)
  await expect(one(`select adjust_stock('${p}',5,'x')`)).rejects.toThrow('not allowed')
}, 60000)
