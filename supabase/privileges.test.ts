import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('only the intended functions and tables are reachable', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select null::uuid$$; grant usage on schema auth to authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  const q = async (sql: string) => (await db.query<any>(sql)).rows.map(r => r.n)
  expect(await q(`select p.proname n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and has_function_privilege('anon',p.oid,'execute')`)).toEqual([])
  const callable = await q(`select p.proname n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and has_function_privilege('authenticated',p.oid,'execute') order by 1`)
  expect(callable).not.toContain('move_stock'); expect(callable).not.toContain('owned_invoice'); expect(callable).not.toContain('fill_items'); expect(callable).toContain('record_payment')
  expect(await q(`select c.relname n from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='public' and c.relkind in('r','v') and has_table_privilege('anon',c.oid,'select,insert,update,delete')`)).toEqual([])
  expect(await q(`select 'x' n where has_table_privilege('authenticated','payments','insert') or has_table_privilege('authenticated','stock_movements','insert') or has_table_privilege('authenticated','counters','select') or has_column_privilege('authenticated','products','stock','update')`)).toEqual([])
}, 30000)
