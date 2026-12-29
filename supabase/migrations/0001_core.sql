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
