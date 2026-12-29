create table profiles(id uuid primary key references auth.users on delete cascade, name text, role text not null default 'employee' check(role in('admin','employee')), active boolean not null default false, created_at timestamptz not null default now());
create function new_user() returns trigger language plpgsql security definer set search_path=public as $$begin insert into profiles(id,name) values(new.id,new.email); return new; end$$;
create trigger on_user after insert on auth.users for each row execute function new_user();
create function is_staff() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and active)$$;
create function is_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and active and role='admin')$$;

create table business_settings(id int primary key default 1 check(id=1), name text, gst_number text, phone text, address text, upi_id text, tax_percent numeric(5,2) check(tax_percent between 0 and 100));
insert into business_settings default values;
create table customers(id uuid primary key default gen_random_uuid(), name text not null check(btrim(name)<>''), phone text, email text, address text, city text, state text, gst_number text, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table products(id uuid primary key default gen_random_uuid(), code text not null, name text not null, profile text, series text, category text, glass text, spec text, rate numeric(14,2) not null check(rate>=0), stock numeric(12,2) not null default 0 check(stock>=0), min_stock numeric(12,2) not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create function touch() returns trigger language plpgsql as $$begin new.updated_at=now(); return new; end$$;
create trigger t before update on customers for each row execute function touch();
create trigger t before update on products for each row execute function touch();

create table counters(kind text primary key, last int not null default 0);
insert into counters values('invoice',0),('quotation',0);
create table quotations(id uuid primary key default gen_random_uuid(), number text not null unique, customer_id uuid not null references customers, date date not null default current_date, due date, details jsonb not null default '{}', status text not null default 'draft' check(status in('draft','sent','approved','rejected','expired','converted')), subtotal numeric(14,2) not null, transport numeric(14,2) not null check(transport>=0), tax_percent numeric(5,2) not null, inter_state boolean not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null, igst numeric(14,2) not null, total numeric(14,2) not null, created_by uuid not null references profiles, created_at timestamptz not null default now());
create table invoices(like quotations including defaults including constraints including indexes);
alter table invoices drop constraint quotations_status_check, add check(status in('draft','final','cancelled')), add quotation_id uuid unique references quotations, add foreign key(customer_id) references customers, add foreign key(created_by) references profiles;
create table quotation_items(id uuid primary key default gen_random_uuid(), doc_id uuid not null references quotations on delete cascade, product_id uuid references products on delete set null, name text not null, spec text, width_mm numeric(10,2) not null check(width_mm>0), height_mm numeric(10,2) not null check(height_mm>0), units int not null check(units>0), rate numeric(14,2) not null check(rate>=0), area numeric(12,2) not null, total_sft numeric(12,2) not null, amount numeric(14,2) not null);
create table invoice_items(like quotation_items including all);
alter table invoice_items add foreign key(doc_id) references invoices on delete cascade, add foreign key(product_id) references products on delete set null;
create table payments(id uuid primary key default gen_random_uuid(), invoice_id uuid not null references invoices, amount numeric(14,2) not null check(amount<>0), paid_on date not null default current_date, method text not null check(method in('cash','upi','bank','cheque','other')), reference text, key uuid not null unique, reverses uuid unique references payments, recorded_by uuid not null references profiles, created_at timestamptz not null default now());
create index on invoices(customer_id); create index on quotations(customer_id); create index on payments(invoice_id); create index on invoice_items(doc_id); create index on quotation_items(doc_id);

-- h: customer_id, date, due, transport, inter_state, details. All money is computed here.
create function create_document(kind text, h jsonb, items jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare d uuid:=gen_random_uuid(); n int; tax numeric; sub numeric:=0; it jsonb; a numeric; s numeric; amt numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); inter boolean:=coalesce((h->>'inter_state')::boolean,false); c numeric; ig numeric; pre text; tbl text;
begin
  if not is_staff() then raise exception 'not allowed'; end if;
  if kind not in('invoice','quotation') then raise exception 'bad kind'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  select tax_percent into tax from business_settings; if tax is null then raise exception 'set the tax rate in settings first'; end if;
  update counters set last=last+1 where counters.kind=create_document.kind returning last into n;
  pre:=case kind when 'invoice' then 'INV-' else 'EST-' end; tbl:=kind||'s';
  execute format('insert into %I(id,number,customer_id,date,due,details,transport,tax_percent,inter_state,subtotal,cgst,sgst,igst,total,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,0,0,0,$10)',tbl)
    using d,pre||lpad(n::text,greatest(3,length(n::text)),'0'),(h->>'customer_id')::uuid,coalesce((h->>'date')::date,current_date),(h->>'due')::date,coalesce(h->'details','{}'),tr,tax,inter,auth.uid();
  for it in select * from jsonb_array_elements(items) loop
    a:=round((it->>'width_mm')::numeric*(it->>'height_mm')::numeric/92903.04,2); s:=round(a*(it->>'units')::int,2); amt:=round(round(s*(it->>'rate')::numeric,2)); sub:=sub+amt;
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',kind||'_items')
      using d,(it->>'product_id')::uuid,it->>'name',it->>'spec',(it->>'width_mm')::numeric,(it->>'height_mm')::numeric,(it->>'units')::int,(it->>'rate')::numeric,a,s,amt;
  end loop;
  c:=case when inter then 0 else round(sub*tax/200,2) end; ig:=case when inter then round(sub*tax/100,2) else 0 end;
  execute format('update %I set subtotal=$1,cgst=$2,sgst=$2,igst=$3,total=$4 where id=$5',tbl) using sub,c,ig,sub+tr+2*c+ig,d;
  return d;
end$$;

create function owned_invoice(i uuid) returns invoices language plpgsql security definer set search_path=public as $$
declare v invoices; begin
  select * into v from invoices where id=i for update;
  if v.id is null or not is_staff() or not(is_admin() or v.created_by=auth.uid()) then raise exception 'not allowed'; end if; return v; end$$;
create function finalize_invoice(i uuid) returns void language plpgsql security definer set search_path=public as $$
declare v invoices:=owned_invoice(i); begin
  if v.status='cancelled' then raise exception 'cancelled'; end if; update invoices set status='final' where id=i; end$$;
create function record_payment(i uuid, amt numeric, how text, k uuid, ref text default null, on_date date default current_date) returns uuid language plpgsql security definer set search_path=public as $$
declare v invoices:=owned_invoice(i); paid numeric; p uuid; begin
  select id into p from payments where key=k and invoice_id=i; if p is not null then return p; end if;
  if v.status<>'final' then raise exception 'finalize the invoice first'; end if;
  select coalesce(sum(amount),0) into paid from payments where invoice_id=i;
  if amt is null or amt<=0 or amt<>round(amt,2) or paid+amt>v.total then raise exception 'invalid amount'; end if;
  insert into payments(invoice_id,amount,method,key,reference,paid_on,recorded_by) values(i,amt,how,k,ref,on_date,auth.uid()) returning id into p; return p; end$$;
create function reverse_payment(p uuid) returns void language plpgsql security definer set search_path=public as $$
declare o payments; begin
  if not is_admin() then raise exception 'not allowed'; end if;
  select * into o from payments where id=p; if o.id is null or o.amount<0 then raise exception 'cannot reverse'; end if;
  perform owned_invoice(o.invoice_id);
  insert into payments(invoice_id,amount,method,key,reverses,recorded_by) values(o.invoice_id,-o.amount,o.method,gen_random_uuid(),p,auth.uid()); end$$;
create function cancel_invoice(i uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not is_admin() then raise exception 'not allowed'; end if; perform owned_invoice(i);
  if (select coalesce(sum(amount),0) from payments where invoice_id=i)<>0 then raise exception 'reverse payments first'; end if;
  update invoices set status='cancelled' where id=i; end$$;
create function convert_quotation(q uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare x quotations; d uuid; n int; begin
  select * into x from quotations where id=q for update;
  if x.id is null or not is_staff() or not(is_admin() or x.created_by=auth.uid()) then raise exception 'not allowed'; end if;
  select id into d from invoices where quotation_id=q; if d is not null then return d; end if;
  if x.status<>'approved' then raise exception 'approve the quotation first'; end if;
  update counters set last=last+1 where kind='invoice' returning last into n;
  insert into invoices(number,customer_id,details,subtotal,transport,tax_percent,inter_state,cgst,sgst,igst,total,created_by,quotation_id)
   values('INV-'||lpad(n::text,greatest(3,length(n::text)),'0'),x.customer_id,x.details,x.subtotal,x.transport,x.tax_percent,x.inter_state,x.cgst,x.sgst,x.igst,x.total,auth.uid(),q) returning id into d;
  insert into invoice_items(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) select d,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount from quotation_items where doc_id=q;
  update quotations set status='converted' where id=q; return d; end$$;
create function set_quotation_status(q uuid, s text) returns void language plpgsql security definer set search_path=public as $$
begin update quotations set status=s where id=q and status<>'converted' and s<>'converted' and is_staff() and (is_admin() or created_by=auth.uid()); if not found then raise exception 'not allowed'; end if; end$$;

create view invoice_summary with (security_invoker=true) as select i.*, coalesce(p.paid,0) paid, i.total-coalesce(p.paid,0) outstanding,
  case when i.status<>'final' then i.status when coalesce(p.paid,0)>=i.total then 'paid' when i.due<current_date then 'overdue' when p.paid>0 then 'partially_paid' else 'pending' end payment_status
  from invoices i left join (select invoice_id,sum(amount) paid from payments group by 1) p on p.invoice_id=i.id;

do $$declare t text; begin foreach t in array array['profiles','business_settings','customers','products','counters','quotations','invoices','quotation_items','invoice_items','payments'] loop execute format('alter table %I enable row level security',t); end loop; end$$;
create policy r on profiles for select using(id=auth.uid() or is_admin());
create policy w on profiles for update using(is_admin()) with check(is_admin());
create policy r on business_settings for select using(is_staff());
create policy w on business_settings for update using(is_admin()) with check(is_admin());
create policy r on customers for select using(is_staff());
create policy i on customers for insert with check(is_staff());
create policy u on customers for update using(is_staff()) with check(is_staff());
create policy d on customers for delete using(is_admin());
create policy r on products for select using(is_staff());
create policy w on products for all using(is_admin()) with check(is_admin());
create policy r on quotations for select using(is_staff() and (is_admin() or created_by=auth.uid()));
create policy r on invoices for select using(is_staff() and (is_admin() or created_by=auth.uid()));
create policy r on quotation_items for select using(exists(select 1 from quotations d where d.id=doc_id));
create policy r on invoice_items for select using(exists(select 1 from invoices d where d.id=doc_id));
create policy r on payments for select using(exists(select 1 from invoices d where d.id=invoice_id));
revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert,update,delete on customers,products to authenticated;
grant update on profiles,business_settings to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on function is_staff(),is_admin(),create_document(text,jsonb,jsonb),finalize_invoice(uuid),record_payment(uuid,numeric,text,uuid,text,date),reverse_payment(uuid),cancel_invoice(uuid),convert_quotation(uuid),set_quotation_status(uuid,text) to authenticated;
alter table business_settings add column if not exists terms text;
-- Replace the contents of a draft invoice or an unconverted quotation. Totals are recomputed here.
create function update_document(kind text, doc uuid, h jsonb, items jsonb) returns void language plpgsql security definer set search_path=public as $$
declare tax numeric; sub numeric:=0; it jsonb; a numeric; s numeric; amt numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); inter boolean:=coalesce((h->>'inter_state')::boolean,false); c numeric; ig numeric; tbl text:=kind||'s'; st text; own uuid;
begin
  if not is_staff() or kind not in('invoice','quotation') then raise exception 'not allowed'; end if;
  execute format('select status,created_by from %I where id=$1 for update',tbl) into st,own using doc;
  if st is null or not(is_admin() or own=auth.uid()) then raise exception 'not allowed'; end if;
  if st not in('draft','sent','approved','rejected') then raise exception 'this document can no longer be edited'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  select tax_percent into tax from business_settings; if tax is null then raise exception 'set the tax rate in settings first'; end if;
  execute format('delete from %I where doc_id=$1',kind||'_items') using doc;
  for it in select * from jsonb_array_elements(items) loop
    a:=round((it->>'width_mm')::numeric*(it->>'height_mm')::numeric/92903.04,2); s:=round(a*(it->>'units')::int,2); amt:=round(round(s*(it->>'rate')::numeric,2)); sub:=sub+amt;
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',kind||'_items')
      using doc,(it->>'product_id')::uuid,it->>'name',it->>'spec',(it->>'width_mm')::numeric,(it->>'height_mm')::numeric,(it->>'units')::int,(it->>'rate')::numeric,a,s,amt;
  end loop;
  c:=case when inter then 0 else round(sub*tax/200,2) end; ig:=case when inter then round(sub*tax/100,2) else 0 end;
  execute format('update %I set customer_id=$1,due=$2,details=$3,transport=$4,tax_percent=$5,inter_state=$6,subtotal=$7,cgst=$8,sgst=$8,igst=$9,total=$10 where id=$11',tbl)
    using (h->>'customer_id')::uuid,(h->>'due')::date,coalesce(h->'details','{}'),tr,tax,inter,sub,c,ig,sub+tr+2*c+ig,doc;
end$$;
revoke execute on function update_document(text,uuid,jsonb,jsonb) from public, anon;
grant execute on function update_document(text,uuid,jsonb,jsonb) to authenticated;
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
create table expenses(id uuid primary key default gen_random_uuid(), title text not null check(btrim(title)<>''), category text not null check(category in('Salary','Rent','Electricity','Transport','Maintenance','Office','Marketing','Installation','Other')), amount numeric(14,2) not null check(amount>0), date date not null default current_date, method text not null default 'cash' check(method in('cash','upi','bank','cheque','other')), description text, status text not null default 'active' check(status in('active','void')), void_reason text, voided_by uuid references profiles, voided_at timestamptz, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create index on expenses(date);
alter table expenses enable row level security;
create policy r on expenses for select using(is_admin());
create policy i on expenses for insert with check(is_admin());
create policy u on expenses for update using(is_admin() and status='active') with check(is_admin() and status='active');
grant select on expenses to authenticated;
grant insert(title,category,amount,date,method,description), update(title,category,amount,date,method,description) on expenses to authenticated;
create function void_expense(x uuid, why text) returns void language plpgsql security definer set search_path=public as $$
begin if not is_admin() then raise exception 'not allowed'; end if;
  if btrim(coalesce(why,''))='' then raise exception 'a reason is required'; end if;
  update expenses set status='void',void_reason=why,voided_by=auth.uid(),voided_at=now() where id=x and status='active'; if not found then raise exception 'not found or already void'; end if; end$$;
revoke execute on function void_expense(uuid,text) from public, anon;
grant execute on function void_expense(uuid,text) to authenticated;

alter table profiles add column phone text, add column job_title text;
create function keep_one_admin() returns trigger language plpgsql as $$
begin if old.role='admin' and old.active and (new.role<>'admin' or not new.active) and not exists(select 1 from profiles where id<>old.id and role='admin' and active) then raise exception 'there must be at least one active admin'; end if; return new; end$$;
create trigger keep_admin before update on profiles for each row execute function keep_one_admin();
create table installations(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, address text, assigned_to uuid references profiles, scheduled_on date, completed_on date, status text not null default 'not_scheduled' check(status in('not_scheduled','scheduled','in_progress','completed','delayed','cancelled')), notes text, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create table warranties(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, product_name text not null, project text, start_date date not null, months int not null check(months>0), end_date date not null, notes text, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create table service_requests(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, project text, category text, description text not null check(btrim(description)<>''), priority text not null default 'medium' check(priority in('low','medium','high')), assigned_to uuid references profiles, status text not null default 'open' check(status in('open','assigned','in_progress','resolved','closed')), resolved_on date, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create index on installations(scheduled_on); create index on warranties(end_date); create index on service_requests(status);

create function ops_guard() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and not is_admin() and (new.assigned_to is distinct from old.assigned_to or new.customer_id<>old.customer_id) then raise exception 'only an admin can change the customer or assignment'; end if;
  if tg_op='INSERT' and not is_admin() and new.assigned_to is not null then raise exception 'only an admin can assign work'; end if;
  if tg_table_name='installations' then
    if new.status='completed' and new.completed_on is null then new.completed_on:=current_date; end if;
  else
    if new.status in('resolved','closed') and new.resolved_on is null then new.resolved_on:=current_date; end if;
  end if;
  return new; end$$;
create trigger g before insert or update on installations for each row execute function ops_guard();
create trigger g before insert or update on service_requests for each row execute function ops_guard();
create function warranty_end() returns trigger language plpgsql as $$begin new.end_date:=(new.start_date+make_interval(months=>new.months))::date; return new; end$$;
create trigger e before insert or update on warranties for each row execute function warranty_end();

alter table installations enable row level security; alter table warranties enable row level security; alter table service_requests enable row level security;
create policy r on installations for select using(is_staff());
create policy i on installations for insert with check(is_staff());
create policy u on installations for update using(is_admin() or (is_staff() and (assigned_to=auth.uid() or created_by=auth.uid()))) with check(is_staff());
create policy r on service_requests for select using(is_staff());
create policy i on service_requests for insert with check(is_staff());
create policy u on service_requests for update using(is_admin() or (is_staff() and (assigned_to=auth.uid() or created_by=auth.uid()))) with check(is_staff());
create policy r on warranties for select using(is_staff());
create policy i on warranties for insert with check(is_staff());
create policy u on warranties for update using(is_admin()) with check(is_admin());
grant select,insert,update on installations,warranties,service_requests to authenticated;
-- Admin-only. Keeps the old numbers, dates and amounts. Does not move stock. Safe to repeat (existing numbers are skipped).
create function import_legacy_document(kind text, d jsonb) returns text language plpgsql security definer set search_path=public as $$
declare docid uuid:=gen_random_uuid(); num text:=d->>'number'; sub numeric:=(d->>'subtotal')::numeric; cg numeric:=coalesce((d->>'cgst')::numeric,0); sg numeric:=coalesce((d->>'sgst')::numeric,0); tr numeric:=coalesce((d->>'transport')::numeric,0); tot numeric:=(d->>'total')::numeric; its jsonb:=d->'items'; it jsonb; isum numeric:=0; st text; n int; tbl text:=kind||'s'; ex boolean; lstat text:=lower(coalesce(d->>'status',''));
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  if kind not in('invoice','quotation') then raise exception 'bad kind'; end if;
  if num is null or num !~ '^(INV|EST)-[0-9]+$' then raise exception 'unexpected number %',num; end if;
  execute format('select exists(select 1 from %I where number=$1)',tbl) into ex using num; if ex then return 'duplicate'; end if;
  if coalesce(jsonb_array_length(its),0)=0 then raise exception 'no items'; end if;
  for it in select * from jsonb_array_elements(its) loop isum:=isum+(it->>'amount')::numeric; end loop;
  if abs(sub-isum)>1 or abs(tot-(sub+tr+cg+sg))>1 then raise exception 'totals do not match the items'; end if;
  st:=case when kind='invoice' then 'final' when lstat='approved' then 'approved' when lstat='rejected' then 'rejected' else 'sent' end;
  execute format('insert into %I(id,number,customer_id,date,due,details,status,subtotal,transport,tax_percent,inter_state,cgst,sgst,igst,total,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12,0,$13,$14)',tbl)
    using docid,num,(d->>'customer_id')::uuid,(d->>'date')::date,(d->>'due')::date,coalesce(d->'details','{}'),st,sub,tr,case when sub>0 then round((cg+sg)*100/sub,2) else 0 end,cg,sg,tot,auth.uid();
  for it in select * from jsonb_array_elements(its) loop
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',kind||'_items')
      using docid,(it->>'product_id')::uuid,it->>'name',it->>'spec',(it->>'width_mm')::numeric,(it->>'height_mm')::numeric,(it->>'units')::int,(it->>'rate')::numeric,(it->>'area')::numeric,(it->>'total_sft')::numeric,(it->>'amount')::numeric;
  end loop;
  if kind='invoice' and lstat='paid' then
    insert into payments(invoice_id,amount,paid_on,method,reference,key,recorded_by) values(docid,tot,coalesce((d->>'paid_on')::date,(d->>'date')::date),'other','Imported from old app',md5('legacy-pay-'||num)::uuid,auth.uid()); end if;
  n:=substring(num from '[0-9]+')::int;
  update counters set last=greatest(last,n) where counters.kind=import_legacy_document.kind;
  return 'imported';
end$$;
revoke execute on function import_legacy_document(text,jsonb) from public, anon;
grant execute on function import_legacy_document(text,jsonb) to authenticated;
-- Invoice-level discount, read from details->>'discount'. Tax is charged on the amount after discount; transport is not taxed.
-- Imported legacy documents keep their original figures.
create function apply_discount() returns trigger language plpgsql as $$
declare dsc numeric:=coalesce(nullif(new.details->>'discount','')::numeric,0); base numeric; c numeric; ig numeric;
begin
  if coalesce(new.details->>'imported','')='true' then return new; end if;
  if tg_op='INSERT' and new.subtotal=0 then return new; end if;
  if dsc<0 or dsc>new.subtotal then raise exception 'invalid discount'; end if;
  base:=new.subtotal-dsc;
  if new.inter_state then ig:=round(base*new.tax_percent/100,2); c:=0; else c:=round(base*new.tax_percent/200,2); ig:=0; end if;
  new.cgst:=c; new.sgst:=c; new.igst:=ig; new.total:=base+new.transport+2*c+ig; return new;
end$$;
create trigger discount before insert or update of subtotal,transport,tax_percent,inter_state,details on invoices for each row execute function apply_discount();
create trigger discount before insert or update of subtotal,transport,tax_percent,inter_state,details on quotations for each row execute function apply_discount();
-- Supabase grants new tables and functions to anon/authenticated by default. Reset to an explicit allow-list.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant select on profiles,business_settings,customers,products,quotations,invoices,quotation_items,invoice_items,payments,stock_movements,suppliers,purchases,purchase_items,supplier_payments,expenses,installations,warranties,service_requests,invoice_summary,purchase_summary to authenticated;
grant insert,update,delete on customers to authenticated;
grant update on profiles,business_settings to authenticated;
grant insert(code,name,profile,series,category,glass,spec,rate,min_stock), update(code,name,profile,series,category,glass,spec,rate,min_stock) on products to authenticated;
grant insert,update on suppliers,installations,warranties,service_requests to authenticated;
grant insert(title,category,amount,date,method,description), update(title,category,amount,date,method,description) on expenses to authenticated;
grant execute on function is_staff(),is_admin(),create_document(text,jsonb,jsonb),update_document(text,uuid,jsonb,jsonb),finalize_invoice(uuid),record_payment(uuid,numeric,text,uuid,text,date),reverse_payment(uuid),cancel_invoice(uuid),convert_quotation(uuid),set_quotation_status(uuid,text),adjust_stock(uuid,numeric,text),create_purchase(jsonb,jsonb),confirm_purchase(uuid),cancel_purchase(uuid),record_supplier_payment(uuid,numeric,text,uuid,text),void_expense(uuid,text),import_legacy_document(text,jsonb) to authenticated;
-- Reference-sheet format, automatic stock on invoices, editable final invoices.
alter table business_settings add column website text, add column email text, add column branches text;
update business_settings set name='Sunaina Traders' where name is null or name ilike '%wento%';
alter table quotation_items add column code text, add column glass text, add column floor text, add column pos int;
alter table invoice_items add column code text, add column glass text, add column floor text, add column pos int;
alter table stock_movements drop constraint stock_movements_type_check, add check(type in('adjustment','invoice_deduction','invoice_reversal','purchase','purchase_reversal','invoice_edit'));

-- Item maths as on the reference sheet: area and total SFT are shown to 2 decimals, but the value is
-- calculated from the exact area (width x height / 304.8 / 304.8) x units x rate, rounded to whole rupees.
create function fill_items(kind text, doc uuid, items jsonb) returns numeric language plpgsql security definer set search_path=public as $$
declare it jsonb; w numeric; h numeric; u int; r numeric; amt numeric; sub numeric:=0; n int:=0;
begin
  for it in select * from jsonb_array_elements(items) loop
    n:=n+1; w:=(it->>'width_mm')::numeric; h:=(it->>'height_mm')::numeric; u:=(it->>'units')::int; r:=(it->>'rate')::numeric;
    amt:=round(w*h*u*r/92903.04); sub:=sub+amt;
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount,code,glass,floor,pos) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',kind||'_items')
      using doc,(it->>'product_id')::uuid,it->>'name',it->>'spec',w,h,u,r,round(w*h/92903.04,2),round(w*h*u/92903.04,2),amt,it->>'code',it->>'glass',it->>'floor',n;
  end loop;
  return sub;
end$$;
revoke execute on function fill_items(text,uuid,jsonb) from public, anon, authenticated;

-- An invoice is final as soon as it is created, so stock is deducted at once (all or nothing).
create or replace function create_document(kind text, h jsonb, items jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare d uuid:=gen_random_uuid(); n int; tax numeric; sub numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); inter boolean:=coalesce((h->>'inter_state')::boolean,false); c numeric; ig numeric; pre text; tbl text;
begin
  if not is_staff() then raise exception 'not allowed'; end if;
  if kind not in('invoice','quotation') then raise exception 'bad kind'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  select tax_percent into tax from business_settings; if tax is null then raise exception 'set the tax rate in settings first'; end if;
  update counters set last=last+1 where counters.kind=create_document.kind returning last into n;
  pre:=case kind when 'invoice' then 'INV-' else 'EST-' end; tbl:=kind||'s';
  execute format('insert into %I(id,number,customer_id,date,due,details,transport,tax_percent,inter_state,subtotal,cgst,sgst,igst,total,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,0,0,0,$10)',tbl)
    using d,pre||lpad(n::text,greatest(3,length(n::text)),'0'),(h->>'customer_id')::uuid,coalesce((h->>'date')::date,current_date),(h->>'due')::date,coalesce(h->'details','{}'),tr,tax,inter,auth.uid();
  sub:=fill_items(kind,d,items);
  c:=case when inter then 0 else round(sub*tax/200,2) end; ig:=case when inter then round(sub*tax/100,2) else 0 end;
  execute format('update %I set subtotal=$1,cgst=$2,sgst=$2,igst=$3,total=$4 where id=$5',tbl) using sub,c,ig,sub+tr+2*c+ig,d;
  if kind='invoice' then perform finalize_invoice(d); end if;
  return d;
end$$;

-- Invoices stay editable after they are final: stock is reconciled and the total cannot drop below payments received.
create or replace function update_document(kind text, doc uuid, h jsonb, items jsonb) returns void language plpgsql security definer set search_path=public as $$
declare tax numeric; sub numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); inter boolean:=coalesce((h->>'inter_state')::boolean,false); c numeric; ig numeric; tbl text:=kind||'s'; st text; own uuid; num text; oldj jsonb:='{}'; newj jsonb:='{}'; r record;
begin
  if not is_staff() or kind not in('invoice','quotation') then raise exception 'not allowed'; end if;
  execute format('select status,created_by,number from %I where id=$1 for update',tbl) into st,own,num using doc;
  if st is null or not(is_admin() or own=auth.uid()) then raise exception 'not allowed'; end if;
  if st not in('draft','final','sent','approved','rejected') then raise exception 'this document can no longer be edited'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  select tax_percent into tax from business_settings; if tax is null then raise exception 'set the tax rate in settings first'; end if;
  if kind='invoice' and st='final' then
    select coalesce(jsonb_object_agg(product_id::text,q),'{}') into oldj from (select product_id,sum(total_sft) q from invoice_items where doc_id=doc and product_id is not null group by 1) x; end if;
  execute format('delete from %I where doc_id=$1',kind||'_items') using doc;
  sub:=fill_items(kind,doc,items);
  c:=case when inter then 0 else round(sub*tax/200,2) end; ig:=case when inter then round(sub*tax/100,2) else 0 end;
  execute format('update %I set customer_id=$1,due=$2,details=$3,transport=$4,tax_percent=$5,inter_state=$6,subtotal=$7,cgst=$8,sgst=$8,igst=$9,total=$10 where id=$11',tbl)
    using (h->>'customer_id')::uuid,(h->>'due')::date,coalesce(h->'details','{}'),tr,tax,inter,sub,c,ig,sub+tr+2*c+ig,doc;
  if kind='invoice' and st='final' then
    select coalesce(jsonb_object_agg(product_id::text,q),'{}') into newj from (select product_id,sum(total_sft) q from invoice_items where doc_id=doc and product_id is not null group by 1) x;
    for r in select k, coalesce((newj->>k)::numeric,0)-coalesce((oldj->>k)::numeric,0) as delta from (select jsonb_object_keys(oldj) k union select jsonb_object_keys(newj)) u order by k loop
      if r.delta<>0 then perform move_stock(r.k::uuid,-r.delta,'invoice_edit',null,'Edited '||num); end if; end loop;
    if (select coalesce(sum(amount),0) from payments where invoice_id=doc)>(select total from invoices where id=doc) then raise exception 'the total cannot be lower than the payments already received'; end if;
  end if;
end$$;

-- Converting an approved quotation creates a final invoice and deducts stock in the same step.
create or replace function convert_quotation(q uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare x quotations; d uuid; n int; begin
  select * into x from quotations where id=q for update;
  if x.id is null or not is_staff() or not(is_admin() or x.created_by=auth.uid()) then raise exception 'not allowed'; end if;
  select id into d from invoices where quotation_id=q; if d is not null then return d; end if;
  if x.status<>'approved' then raise exception 'approve the quotation first'; end if;
  update counters set last=last+1 where kind='invoice' returning last into n;
  insert into invoices(number,customer_id,details,subtotal,transport,tax_percent,inter_state,cgst,sgst,igst,total,created_by,quotation_id)
   values('INV-'||lpad(n::text,greatest(3,length(n::text)),'0'),x.customer_id,x.details,x.subtotal,x.transport,x.tax_percent,x.inter_state,x.cgst,x.sgst,x.igst,x.total,auth.uid(),q) returning id into d;
  insert into invoice_items(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount,code,glass,floor,pos)
   select d,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount,code,glass,floor,pos from quotation_items where doc_id=q;
  update quotations set status='converted' where id=q;
  perform finalize_invoice(d);
  return d; end$$;
