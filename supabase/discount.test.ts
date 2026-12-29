import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('discount reduces the taxable amount', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of ['0001_core', '0003_update_document', '0004_stock', '0005_purchases', '0006_expenses_employees', '0007_operations', '0008_legacy_import', '0009_discount', '0010_hardening', '0011_reference_format']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001'
  await db.exec(`insert into auth.users values('${a}','a'); update profiles set active=true, role='admin'; update business_settings set tax_percent=18; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('T') returning id`)).id
  const items = JSON.stringify([{ name: 'W', width_mm: 1630, height_mm: 1420, units: 1, rate: 510 }, { name: 'X', width_mm: 1240, height_mm: 970, units: 1, rate: 510 }, { name: 'Y', width_mm: 630, height_mm: 525, units: 1, rate: 510 }])
  const q = (await one(`select create_document('quotation','{"customer_id":"${c}","transport":500,"details":{"discount":"1125"}}','${items}') id`)).id
  expect(await one(`select subtotal,cgst,total from quotations`)).toEqual({ subtotal: '21125.00', cgst: '1800.00', total: '24100.00' })
  await expect(one(`select update_document('quotation','${q}','{"customer_id":"${c}","details":{"discount":"99999"}}','${items}')`)).rejects.toThrow('invalid discount')
  await one(`select set_quotation_status('${q}','approved')`)
  const inv = (await one(`select convert_quotation('${q}') id`)).id
  expect((await one(`select total from invoices where id='${inv}'`)).total).toBe('24100.00')
}, 30000)
