create table stock_movements(id uuid primary key default gen_random_uuid(), product_id uuid not null references products, type text not null check(type in('adjustment','invoice_deduction','invoice_reversal')), qty numeric(12,2) not null check(qty<>0), prev_stock numeric(12,2) not null, new_stock numeric(12,2) not null check(new_stock>=0), ref_id uuid, reason text, created_by uuid not null references profiles, created_at timestamptz not null default now());
create unique index on stock_movements(product_id,type,ref_id) where ref_id is not null;
create index on stock_movements(product_id,created_at);
alter table stock_movements enable row level security;
create policy r on stock_movements for select using(is_staff());
grant select on stock_movements to authenticated;
-- Stock can only change through the functions below.
revoke insert,update on products from authenticated;
grant insert(code,name,profile,series,category,glass,spec,rate,min_stock), update(code,name,profile,series,category,glass,spec,rate,min_stock) on products to authenticated;

create function move_stock(p uuid, delta numeric, t text, ref uuid, why text) returns void language plpgsql security definer set search_path=public as $$
declare cur numeric; begin
  select stock into cur from products where id=p for update; if cur is null then raise exception 'unknown product'; end if;
  if cur+delta<0 then raise exception 'insufficient stock for %',(select name from products where id=p); end if;
  update products set stock=cur+delta where id=p;
  insert into stock_movements(product_id,type,qty,prev_stock,new_stock,ref_id,reason,created_by) values(p,t,delta,cur,cur+delta,ref,why,auth.uid()); end$$;
revoke execute on function move_stock(uuid,numeric,text,uuid,text) from public, anon, authenticated;
create function adjust_stock(p uuid, delta numeric, why text) returns void language plpgsql security definer set search_path=public as $$
begin if not is_admin() then raise exception 'not allowed'; end if;
  if delta is null or delta=0 or btrim(coalesce(why,''))='' then raise exception 'quantity and reason are required'; end if;
  perform move_stock(p,delta,'adjustment',null,why); end$$;
create or replace function finalize_invoice(i uuid) returns void language plpgsql security definer set search_path=public as $$
declare v invoices:=owned_invoice(i); r record; begin
  if v.status<>'draft' then raise exception 'only a draft can be finalized'; end if;
  for r in select product_id,sum(total_sft) q from invoice_items where doc_id=i and product_id is not null group by 1 order by 1 loop
    perform move_stock(r.product_id,-r.q,'invoice_deduction',i,'Invoice '||v.number); end loop;
  update invoices set status='final' where id=i; end$$;
create or replace function cancel_invoice(i uuid) returns void language plpgsql security definer set search_path=public as $$
declare v invoices; r record; begin if not is_admin() then raise exception 'not allowed'; end if; v:=owned_invoice(i);
  if v.status='cancelled' then raise exception 'already cancelled'; end if;
  if (select coalesce(sum(amount),0) from payments where invoice_id=i)<>0 then raise exception 'reverse payments first'; end if;
  if v.status='final' then
    for r in select product_id,sum(total_sft) q from invoice_items where doc_id=i and product_id is not null group by 1 order by 1 loop
      perform move_stock(r.product_id,r.q,'invoice_reversal',i,'Cancelled '||v.number); end loop; end if;
  update invoices set status='cancelled' where id=i; end$$;
revoke execute on function adjust_stock(uuid,numeric,text) from public, anon;
grant execute on function adjust_stock(uuid,numeric,text) to authenticated;
