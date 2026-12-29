import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('money rules and permissions', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  const admin = '00000000-0000-0000-0000-000000000001', emp = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${admin}','a'),('${emp}','e'); update profiles set active=true; update profiles set role='admin' where id='${admin}';
    update business_settings set tax_percent=18; set role authenticated; set app.uid='${admin}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('Test') returning id`)).id
  const item = (w: number, h: number) => ({ name: 'W', width_mm: w, height_mm: h, units: 1, rate: 510 })
  const q = (await one(`select create_document('quotation','{"customer_id":"${c}","transport":500}','${JSON.stringify([item(1630, 1420), item(1240, 970), item(630, 525)])}') id`)).id
  await one(`select update_document('quotation','${q}','{"customer_id":"${c}","transport":0}','${JSON.stringify([item(1000, 1000)])}')`)
  expect((await one(`select total from quotations`)).total).toBe('6478.20')
  await one(`select update_document('quotation','${q}','{"customer_id":"${c}","transport":500}','${JSON.stringify([item(1630, 1420), item(1240, 970), item(630, 525)])}')`)
  await expect(one(`select convert_quotation('${q}')`)).rejects.toThrow('approve')
  await one(`select set_quotation_status('${q}','approved')`)
  const inv = (await one(`select convert_quotation('${q}') id`)).id
  expect((await one(`select convert_quotation('${q}') id`)).id).toBe(inv)
  expect((await one(`select total from invoices`)).total).toBe('25427.50')
  const pay = (amt: number, k: number) => one(`select record_payment('${inv}',${amt},'upi','00000000-0000-0000-0000-00000000010${k}') id`)
  const p = (await pay(10000, 1)).id
  await expect(one(`select update_document('invoice','${inv}','{"customer_id":"${c}"}','${JSON.stringify([item(1000, 1000)])}')`)).rejects.toThrow('lower than')
  await pay(10000, 1) // retry must not double count
  expect((await one(`select paid,payment_status from invoice_summary`))).toEqual({ paid: '10000.00', payment_status: 'partially_paid' })
  await expect(pay(20000, 2)).rejects.toThrow('invalid')
  await expect(one(`select cancel_invoice('${inv}')`)).rejects.toThrow('reverse')
  await one(`select reverse_payment('${p}')`)
  await expect(one(`select reverse_payment('${p}')`)).rejects.toThrow()

  await db.exec(`set app.uid='${emp}'`)
  expect((await db.query(`select * from invoices`)).rows).toHaveLength(0)
  await expect(one(`select cancel_invoice('${inv}')`)).rejects.toThrow('not allowed')
  await db.exec(`update profiles set role='admin'`)
  expect((await one(`select role from profiles`)).role).toBe('employee')
  await expect(one(`insert into payments default values`)).rejects.toThrow('permission')
  await db.exec(`set role anon`)
  await expect(one(`select * from customers`)).rejects.toThrow('permission')
}, 30000)
