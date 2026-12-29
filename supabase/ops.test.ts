import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('operations rules', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of ['0001_core', '0003_update_document', '0004_stock', '0005_purchases', '0006_expenses_employees', '0007_operations']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001', e = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${a}','a'),('${e}','e'); update profiles set active=true; update profiles set role='admin' where id='${a}'; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const c = (await one(`insert into customers(name) values('T') returning id`)).id
  const w = await one(`insert into warranties(customer_id,product_name,start_date,months,end_date) values('${c}','Window','2026-01-31',12,'2000-01-01') returning end_date::text`)
  expect(w.end_date).toBe('2027-01-31')
  const inst = (await one(`insert into installations(customer_id,assigned_to,status) values('${c}','${e}','scheduled') returning id`)).id
  const sr = (await one(`insert into service_requests(customer_id,description,assigned_to) values('${c}','Leak','${e}') returning id`)).id
  await db.exec(`set app.uid='${e}'`)
  await one(`update installations set status='completed' where id='${inst}'`)
  expect((await one(`select completed_on is not null ok from installations`)).ok).toBe(true)
  await one(`update service_requests set status='resolved' where id='${sr}'`)
  expect((await one(`select resolved_on is not null ok from service_requests`)).ok).toBe(true)
  await expect(one(`update service_requests set assigned_to=null where id='${sr}'`)).rejects.toThrow('admin')
  await expect(one(`insert into installations(customer_id,assigned_to) values('${c}','${e}')`)).rejects.toThrow('admin')
  const other = await one(`insert into service_requests(customer_id,description) values('${c}','Own') returning id`)
  expect(other.id).toBeTruthy()
  await expect(one(`update warranties set months=99`)).resolves.toBeUndefined()
  expect((await one(`select months from warranties`)).months).toBe(12)
}, 30000)
