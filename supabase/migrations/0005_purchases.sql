create table suppliers(id uuid primary key default gen_random_uuid(), name text not null check(btrim(name)<>''), phone text, address text, gst_number text, created_at timestamptz not null default now());
create table purchases(id uuid primary key default gen_random_uuid(), number text not null unique, supplier_id uuid not null references suppliers, date date not null default current_date, status text not null default 'draft' check(status in('draft','confirmed','cancelled')), subtotal numeric(14,2) not null default 0, transport numeric(14,2) not null default 0 check(transport>=0), tax numeric(14,2) not null default 0 check(tax>=0), total numeric(14,2) not null default 0, created_by uuid not null references profiles, created_at timestamptz not null default now());
create table purchase_items(id uuid primary key default gen_random_uuid(), purchase_id uuid not null references purchases on delete cascade, product_id uuid not null references products, qty numeric(12,2) not null check(qty>0), rate numeric(14,2) not null check(rate>=0), amount numeric(14,2) not null);
create table supplier_payments(id uuid primary key default gen_random_uuid(), purchase_id uuid not null references purchases, amount numeric(14,2) not null check(amount>0), paid_on date not null default current_date, method text not null check(method in('cash','upi','bank','cheque','other')), reference text, key uuid not null unique, recorded_by uuid not null references profiles, created_at timestamptz not null default now());
create index on purchases(supplier_id); create index on purchase_items(purchase_id); create index on supplier_payments(purchase_id);
insert into counters values('purchase',0);
alter table stock_movements drop constraint stock_movements_type_check, add check(type in('adjustment','invoice_deduction','invoice_reversal','purchase','purchase_reversal'));
alter table suppliers enable row level security; alter table purchases enable row level security; alter table purchase_items enable row level security; alter table supplier_payments enable row level security;
create policy a on suppliers for all using(is_admin()) with check(is_admin());
create policy r on purchases for select using(is_admin());
create policy r on purchase_items for select using(is_admin());
create policy r on supplier_payments for select using(is_admin());
grant select,insert,update on suppliers to authenticated;
grant select on purchases,purchase_items,supplier_payments to authenticated;

create function create_purchase(h jsonb, items jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare d uuid:=gen_random_uuid(); n int; it jsonb; sub numeric:=0; amt numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); tx numeric:=coalesce((h->>'tax')::numeric,0);
begin if not is_admin() then raise exception 'not allowed'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  update counters set last=last+1 where kind='purchase' returning last into n;
  insert into purchases(id,number,supplier_id,date,transport,tax,created_by) values(d,'PUR-'||lpad(n::text,greatest(3,length(n::text)),'0'),(h->>'supplier_id')::uuid,coalesce((h->>'date')::date,current_date),tr,tx,auth.uid());
  for it in select * from jsonb_array_elements(items) loop
    amt:=round((it->>'qty')::numeric*(it->>'rate')::numeric,2); sub:=sub+amt;
    insert into purchase_items(purchase_id,product_id,qty,rate,amount) values(d,(it->>'product_id')::uuid,(it->>'qty')::numeric,(it->>'rate')::numeric,amt); end loop;
  update purchases set subtotal=sub,total=sub+tr+tx where id=d; return d; end$$;
create function confirm_purchase(p uuid) returns void language plpgsql security definer set search_path=public as $$
declare v purchases; r record; begin if not is_admin() then raise exception 'not allowed'; end if;
  select * into v from purchases where id=p for update; if v.id is null or v.status<>'draft' then raise exception 'only a draft can be confirmed'; end if;
  for r in select product_id,sum(qty) q from purchase_items where purchase_id=p group by 1 order by 1 loop perform move_stock(r.product_id,r.q,'purchase',p,'Purchase '||v.number); end loop;
  update purchases set status='confirmed' where id=p; end$$;
create function cancel_purchase(p uuid) returns void language plpgsql security definer set search_path=public as $$
declare v purchases; r record; begin if not is_admin() then raise exception 'not allowed'; end if;
  select * into v from purchases where id=p for update; if v.id is null or v.status='cancelled' then raise exception 'already cancelled'; end if;
  if exists(select 1 from supplier_payments where purchase_id=p) then raise exception 'supplier payments exist; cannot cancel'; end if;
  if v.status='confirmed' then for r in select product_id,sum(qty) q from purchase_items where purchase_id=p group by 1 order by 1 loop perform move_stock(r.product_id,-r.q,'purchase_reversal',p,'Cancelled '||v.number); end loop; end if;
  update purchases set status='cancelled' where id=p; end$$;
create function record_supplier_payment(p uuid, amt numeric, how text, k uuid, ref text default null) returns uuid language plpgsql security definer set search_path=public as $$
declare v purchases; paid numeric; x uuid; begin if not is_admin() then raise exception 'not allowed'; end if;
  select * into v from purchases where id=p for update; select id into x from supplier_payments where key=k and purchase_id=p; if x is not null then return x; end if;
  if v.id is null or v.status<>'confirmed' then raise exception 'confirm the purchase first'; end if;
  select coalesce(sum(amount),0) into paid from supplier_payments where purchase_id=p;
  if amt is null or amt<=0 or amt<>round(amt,2) or paid+amt>v.total then raise exception 'invalid amount'; end if;
  insert into supplier_payments(purchase_id,amount,method,key,reference,recorded_by) values(p,amt,how,k,ref,auth.uid()) returning id into x; return x; end$$;
create view purchase_summary with (security_invoker=true) as select p.*, coalesce(s.paid,0) paid, p.total-coalesce(s.paid,0) outstanding from purchases p left join (select purchase_id,sum(amount) paid from supplier_payments group by 1) s on s.purchase_id=p.id;
grant select on purchase_summary to authenticated;
revoke execute on function create_purchase(jsonb,jsonb),confirm_purchase(uuid),cancel_purchase(uuid),record_supplier_payment(uuid,numeric,text,uuid,text) from public, anon;
grant execute on function create_purchase(jsonb,jsonb),confirm_purchase(uuid),cancel_purchase(uuid),record_supplier_payment(uuid,numeric,text,uuid,text) to authenticated;
