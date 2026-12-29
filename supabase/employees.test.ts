import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('expenses are voided not deleted; admin rules', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of ['0001_core', '0003_update_document', '0004_stock', '0005_purchases', '0006_expenses_employees']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001', e = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${a}','a'),('${e}','e'); update profiles set active=true; update profiles set role='admin' where id='${a}'; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const x = (await one(`insert into expenses(title,category,amount) values('Rent','Rent',5000) returning id`)).id
  await expect(one(`insert into expenses(title,category,amount) values('Bad','Rent',-1)`)).rejects.toThrow()
  await expect(one(`delete from expenses`)).rejects.toThrow('permission')
  await expect(one(`select void_expense('${x}','')`)).rejects.toThrow('reason')
  await one(`select void_expense('${x}','entered twice')`)
  await expect(one(`select void_expense('${x}','again')`)).rejects.toThrow('already void')
  expect((await db.query(`update expenses set amount=1 returning id`)).rows).toHaveLength(0)
  await expect(one(`update profiles set role='employee' where id='${a}'`)).rejects.toThrow('at least one')
  await one(`update profiles set active=false where id='${e}'`)
  await db.exec(`set app.uid='${e}'`)
  expect((await db.query(`select * from expenses`)).rows).toHaveLength(0)
}, 30000)
