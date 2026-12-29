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
