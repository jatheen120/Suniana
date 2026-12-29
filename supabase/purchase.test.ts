import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('purchases add and remove stock once; supplier payments are checked', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;`)
  for (const f of ['0001_core', '0003_update_document', '0004_stock', '0005_purchases']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  const a = '00000000-0000-0000-0000-000000000001', e = '00000000-0000-0000-0000-000000000002'
  await db.exec(`insert into auth.users values('${a}','a'),('${e}','e'); update profiles set active=true; update profiles set role='admin' where id='${a}'; set role authenticated; set app.uid='${a}'`)
  const one = async (q: string) => (await db.query<any>(q)).rows[0]
  const s = (await one(`insert into suppliers(name) values('S') returning id`)).id
  const p = (await one(`insert into products(code,name,rate) values('P1','W',500) returning id`)).id
  const pur = (await one(`select create_purchase('{"supplier_id":"${s}","transport":100,"tax":50}','[{"product_id":"${p}","qty":10,"rate":20.5},{"product_id":"${p}","qty":5,"rate":20}]') id`)).id
  expect((await one(`select total from purchases`)).total).toBe('455.00')
  const stock = async () => Number((await one(`select stock from products`)).stock)
  expect(await stock()).toBe(0)
  await one(`select confirm_purchase('${pur}')`)
  await expect(one(`select confirm_purchase('${pur}')`)).rejects.toThrow('draft')
  expect(await stock()).toBe(15)
  const pay = (amt: number, k: number) => one(`select record_supplier_payment('${pur}',${amt},'bank','00000000-0000-0000-0000-00000000020${k}') id`)
  await pay(200, 1); await pay(200, 1)
  expect((await one(`select paid,outstanding from purchase_summary`))).toEqual({ paid: '200.00', outstanding: '255.00' })
  await expect(pay(300, 2)).rejects.toThrow('invalid')
  await expect(one(`select cancel_purchase('${pur}')`)).rejects.toThrow('payments')
  const p2 = (await one(`select create_purchase('{"supplier_id":"${s}"}','[{"product_id":"${p}","qty":4,"rate":10}]') id`)).id
  await one(`select confirm_purchase('${p2}')`)
  await one(`select cancel_purchase('${p2}')`)
  await expect(one(`select cancel_purchase('${p2}')`)).rejects.toThrow('already')
  expect(await stock()).toBe(15)
  await db.exec(`set app.uid='${e}'`)
  await expect(one(`select confirm_purchase('${p2}')`)).rejects.toThrow('not allowed')
  expect((await db.query(`select * from purchases`)).rows).toHaveLength(0)
}, 30000)
